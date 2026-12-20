use super::{fit_rgb, jpeg_bytes};
use crate::pdf_engine::Outcome;
use fast_image_resize::{FilterType, ResizeAlg, ResizeOptions, Resizer};
use flate2::{Compression, write::ZlibEncoder};
use image::{DynamicImage, GrayImage, RgbImage};
use jpeg_decoder::{ColorTransform, Decoder, PixelFormat};
use jpeg_encoder::{ColorType, Encoder};
use lopdf::{Dictionary, Document, Object, Stream};
use std::{collections::HashMap, io::Write};

pub(super) struct Replacement {
    pub(super) image: Stream,
    pub(super) mask: Option<Stream>,
}

fn resolve<'a>(doc: &'a Document, value: &'a Object) -> Option<&'a Object> {
    doc.dereference(value).ok().map(|(_, obj)| obj)
}

fn field<'a>(doc: &'a Document, dict: &'a Dictionary, key: &[u8]) -> Option<&'a Object> {
    resolve(doc, dict.get(key).ok()?)
}

fn integer(doc: &Document, dict: &Dictionary, key: &[u8]) -> Option<u32> {
    u32::try_from(field(doc, dict, key)?.as_i64().ok()?).ok()
}

#[derive(Clone, Copy, PartialEq)]
enum Filter {
    Raw,
    Flate,
    Jpeg,
    Jpx,
}

fn single<'a>(doc: &'a Document, object: &'a Object) -> Option<&'a Object> {
    match resolve(doc, object)? {
        Object::Array(a) if a.len() == 1 => resolve(doc, &a[0]),
        other => Some(other),
    }
}

fn filter(doc: &Document, dict: &Dictionary) -> Option<Filter> {
    let Ok(entry) = dict.get(b"Filter") else {
        return Some(Filter::Raw);
    };
    match single(doc, entry)? {
        Object::Null => Some(Filter::Raw),
        obj => match obj.as_name().ok()? {
            b"FlateDecode" | b"Fl" => Some(Filter::Flate),
            b"JPXDecode" => Some(Filter::Jpx),
            b"DCTDecode" | b"DCT" => Some(Filter::Jpeg),
            _ => None,
        },
    }
}

// An Indexed image keeps the base colour space after its indices are expanded.
// Retaining ICC/Cal profiles lets the PDF viewer colour-manage the JPEG samples.
pub(super) struct Aliases<'a> {
    definitions: HashMap<&'a [u8], Option<&'a Object>>,
}

impl<'a> Aliases<'a> {
    pub(super) fn new(doc: &'a Document) -> Self {
        let mut definitions = HashMap::new();
        let mut pending: Vec<_> = doc.objects.values().collect();
        while let Some(obj) = pending.pop() {
            let dict = match obj {
                Object::Dictionary(d) => d,
                Object::Stream(s) => &s.dict,
                Object::Array(a) => {
                    pending.extend(a);
                    continue;
                }
                _ => continue,
            };
            // The pending list covers each stored object and its direct children.
            // Indirect children already occur at top level, including shared forms.
            pending.extend(dict.iter().map(|(_, value)| value));
            let Some(Object::Dictionary(map)) = field(doc, dict, b"ColorSpace") else {
                continue;
            };
            for (name, value) in map {
                let resolved = resolve(doc, value);
                definitions
                    .entry(name.as_slice())
                    .and_modify(|prior| {
                        if *prior != resolved {
                            *prior = None;
                        }
                    })
                    .or_insert(resolved);
            }
        }
        Self { definitions }
    }
    fn lookup(&self, doc: &'a Document, mut value: &'a Object) -> Option<&'a Object> {
        for _ in 0..32 {
            match resolve(doc, value)? {
                Object::Name(name) if device_channels(name).is_none() => {
                    value = (*self.definitions.get(name.as_slice())?)?
                }
                _ => return Some(value),
            }
        }
        None
    }
}

fn device_channels(name: &[u8]) -> Option<usize> {
    match name {
        b"DeviceRGB" | b"RGB" => Some(3),
        b"DeviceGray" | b"G" => Some(1),
        b"DeviceCMYK" | b"CMYK" => Some(4),
        _ => None,
    }
}

struct Space<'a> {
    base: &'a Object,
    channels: usize,
    device: bool,
    palette: Option<(u8, &'a Object)>,
}
fn space<'a>(doc: &'a Document, aliases: &Aliases<'a>, entry: &'a Object) -> Option<Space<'a>> {
    let mut base = aliases.lookup(doc, entry)?;
    let mut palette = None;
    if let Object::Array(a) = resolve(doc, base)?
        && matches!(resolve(doc, a.first()?)?.as_name().ok()?, b"Indexed" | b"I")
    {
        let high = u8::try_from(resolve(doc, a.get(2)?)?.as_i64().ok()?).ok()?;
        palette = Some((high, resolve(doc, a.get(3)?)?));
        base = aliases.lookup(doc, a.get(1)?)?;
    }
    let (channels, device) = match resolve(doc, base)? {
        Object::Name(n) => (device_channels(n)?, true),
        Object::Array(a) => (
            match resolve(doc, a.first()?)?.as_name().ok()? {
                b"CalRGB" => 3,
                b"CalGray" => 1,
                b"ICCBased" => {
                    let profile = resolve(doc, a.get(1)?)?.as_stream().ok()?;
                    let n = integer(doc, &profile.dict, b"N")?;
                    if !matches!(n, 1 | 3 | 4) {
                        return None;
                    }
                    n as usize
                }
                _ => return None,
            },
            false,
        ),
        _ => return None,
    };
    Some(Space {
        base,
        channels,
        device,
        palette,
    })
}

struct ImageSpec<'a> {
    width: u32,
    height: u32,
    filter: Filter,
    space: Space<'a>,
    mask: Option<&'a Stream>,
}
impl<'a> ImageSpec<'a> {
    fn parse(doc: &'a Document, aliases: &Aliases<'a>, s: &'a Stream) -> Option<Self> {
        let dict = &s.dict;
        if field(doc, dict, b"Subtype")?.as_name().ok()? != b"Image"
            || [b"Mask".as_slice(), b"Alternates", b"F"]
                .iter()
                .any(|k| dict.has(k))
            || integer(doc, dict, b"SMaskInData").unwrap_or(0) != 0
            || field(doc, dict, b"ImageMask").is_some_and(|o| o.as_bool().unwrap_or(true))
            || integer(doc, dict, b"BitsPerComponent")? != 8
        {
            return None;
        }
        let width = integer(doc, dict, b"Width")?;
        let height = integer(doc, dict, b"Height")?;
        if width == 0 || height == 0 || u64::from(width) * u64::from(height) > 48_000_000 {
            return None;
        }
        let mask = match dict.get(b"SMask") {
            Ok(value) => match resolve(doc, value)? {
                Object::Null => None,
                Object::Name(n) if n == b"None" => None,
                Object::Stream(s) => Some(s),
                _ => return None,
            },
            Err(_) => None,
        };
        Some(Self {
            width,
            height,
            filter: filter(doc, dict)?,
            space: space(doc, aliases, dict.get(b"ColorSpace").ok()?)?,
            mask,
        })
    }
}

pub(super) fn eligible(doc: &Document, aliases: &Aliases<'_>, stream: &Stream) -> bool {
    ImageSpec::parse(doc, aliases, stream).is_some()
}

fn params<'a>(doc: &'a Document, dict: &'a Dictionary) -> Option<Option<&'a Dictionary>> {
    match dict.get(b"DecodeParms") {
        Err(_) => Some(None),
        Ok(o) => match single(doc, o)? {
            Object::Null => Some(None),
            other => Some(Some(other.as_dict().ok()?)),
        },
    }
}

fn unpack(doc: &Document, s: &Stream, filter: Filter, limit: usize) -> Option<Vec<u8>> {
    if filter == Filter::Raw {
        return (s.content.len() <= limit).then(|| s.content.clone());
    }
    if filter != Filter::Flate {
        return None;
    }
    let mut dictionary = Dictionary::new();
    dictionary.set("Filter", "FlateDecode");
    if let Some(p) = params(doc, &s.dict)? {
        let mut normalized = Dictionary::new();
        for key in [
            b"Predictor".as_slice(),
            b"Colors",
            b"BitsPerComponent",
            b"Columns",
        ] {
            if let Ok(v) = p.get(key) {
                normalized.set(key, resolve(doc, v)?.as_i64().ok()?);
            }
        }
        dictionary.set("DecodeParms", normalized);
    }
    Stream::new(dictionary, s.content.clone())
        .decompressed_content_with_limit(limit)
        .ok()
}

// The Adobe APP14 marker takes precedence over the PDF ColorTransform parameter.
fn adobe_transform(mut bytes: &[u8]) -> Option<u8> {
    bytes = bytes.strip_prefix(&[0xff, 0xd8])?;
    while bytes.first() == Some(&0xff) {
        while bytes.first() == Some(&0xff) {
            bytes = &bytes[1..];
        }
        let (&marker, rest) = bytes.split_first()?;
        if marker == 0xda || marker == 0xd9 {
            break;
        }
        if marker == 0x01 || (0xd0..=0xd7).contains(&marker) {
            bytes = rest;
            continue;
        }
        let len = u16::from_be_bytes(rest.get(..2)?.try_into().ok()?) as usize;
        let payload = rest.get(2..len)?;
        if marker == 0xee && payload.starts_with(b"Adobe") {
            return payload.get(11).copied();
        }
        bytes = rest.get(len..)?;
    }
    None
}

fn jpeg_samples(doc: &Document, s: &Stream, w: u32, h: u32, channels: usize) -> Option<Vec<u8>> {
    let mut dec = Decoder::new(s.content.as_slice());
    let count = w as usize * h as usize * channels;
    dec.set_max_decoding_buffer_size(count);
    dec.read_info().ok()?;
    let info = dec.info()?;
    if (u32::from(info.width), u32::from(info.height)) != (w, h)
        || !matches!(
            (channels, info.pixel_format),
            (1, PixelFormat::L8) | (3, PixelFormat::RGB24) | (4, PixelFormat::CMYK32)
        )
    {
        return None;
    }
    let pdf_transform = params(doc, &s.dict)?.and_then(|p| integer(doc, p, b"ColorTransform"));
    let transform = adobe_transform(&s.content)
        .map(u32::from)
        .or(pdf_transform)
        .unwrap_or(u32::from(channels == 3));
    dec.set_color_transform(match (channels, transform) {
        (1, _) => ColorTransform::Grayscale,
        (3, 0) => ColorTransform::RGB,
        (3, 1) => ColorTransform::YCbCr,
        (4, 0) => ColorTransform::CMYK,
        (4, 1 | 2) => ColorTransform::YCCK,
        _ => return None,
    });
    let mut bytes = dec.decode().ok()?;
    if bytes.len() != count {
        return None;
    }
    if channels == 4 {
        // jpeg-decoder returns conventional ink values for inverted Adobe JPEGs.
        // A PDF Decode array operates on the DCT filter's original polarity.
        bytes.iter_mut().for_each(|v| *v = 255 - *v);
    }
    Some(bytes)
}

fn samples(doc: &Document, s: &Stream, spec: &ImageSpec<'_>) -> Option<Vec<u8>> {
    let channels = if spec.space.palette.is_some() {
        1
    } else {
        spec.space.channels
    };
    if spec.filter == Filter::Jpeg {
        return jpeg_samples(doc, s, spec.width, spec.height, channels);
    }
    let expected = spec.width as usize * spec.height as usize * channels;
    if spec.filter == Filter::Jpx {
        use hayro_jpeg2000::{ColorSpace, DecodeSettings, DecoderContext, Image};
        if spec.space.palette.is_some() || s.dict.has(b"DecodeParms") || s.dict.has(b"Decode") {
            return None;
        }
        let img = Image::new(
            &s.content,
            &DecodeSettings {
                strict: true,
                ..Default::default()
            },
        )
        .ok()?;
        if img.has_alpha()
            || img.original_bit_depth() != 8
            || (img.width(), img.height()) != (spec.width, spec.height)
            || !matches!(
                (img.color_space(), channels),
                (ColorSpace::RGB, 3) | (ColorSpace::Gray, 1)
            )
        {
            return None;
        }
        let mut ctx = DecoderContext::default();
        let data = img.decode(&mut ctx).ok()?.data_u8().ok()?;
        return (data.len() == expected).then_some(data);
    }
    let bytes = unpack(doc, s, spec.filter, expected + spec.height as usize)?;
    (bytes.len() == expected).then_some(bytes)
}

fn decode_bounds(doc: &Document, dict: &Dictionary, channels: usize) -> Option<Vec<(f32, f32)>> {
    let ary = field(doc, dict, b"Decode")?.as_array().ok()?;
    if ary.len() != channels * 2 {
        return None;
    }
    ary.as_chunks::<2>()
        .0
        .iter()
        .map(|pair| {
            Some((
                resolve(doc, &pair[0])?.as_float().ok()?,
                resolve(doc, &pair[1])?.as_float().ok()?,
            ))
        })
        .collect()
}
fn decoded_byte(value: u8, bounds: (f32, f32), scale: f32) -> u8 {
    ((bounds.0 + (bounds.1 - bounds.0) * f32::from(value) / 255.) * scale)
        .round()
        .clamp(0., 255.) as u8
}
fn apply_decode(doc: &Document, d: &Dictionary, channels: usize, data: &mut [u8]) -> Option<()> {
    if !d.has(b"Decode") {
        return Some(());
    }
    let bounds = decode_bounds(doc, d, channels)?;
    let tables: Vec<[u8; 256]> = bounds
        .into_iter()
        .map(|b| std::array::from_fn(|v| decoded_byte(v as u8, b, 255.)))
        .collect();
    for pixel in data.chunks_exact_mut(channels) {
        for (v, table) in pixel.iter_mut().zip(&tables) {
            *v = table[*v as usize];
        }
    }
    Some(())
}

fn expand_palette(
    doc: &Document,
    d: &Dictionary,
    indices: &[u8],
    high: u8,
    lookup: &Object,
    channels: usize,
) -> Option<Vec<u8>> {
    let expected = (usize::from(high) + 1) * channels;
    let entries = match lookup {
        Object::String(s, _) => s.get(..expected)?.to_vec(),
        Object::Stream(s) => unpack(doc, s, filter(doc, &s.dict)?, expected + 1)?,
        _ => return None,
    };
    if entries.len() != expected {
        return None;
    }
    let bounds = if d.has(b"Decode") {
        decode_bounds(doc, d, 1)?[0]
    } else {
        (0., 255.)
    };
    let table: [usize; 256] = std::array::from_fn(|i| {
        usize::from(decoded_byte(i as u8, bounds, 1.).min(high)) * channels
    });
    let mut pixels = Vec::with_capacity(indices.len() * channels);
    for &index in indices {
        let i = table[index as usize];
        pixels.extend_from_slice(&entries[i..i + channels]);
    }
    Some(pixels)
}

fn dimensions(w: u32, h: u32, limit: u32) -> (u32, u32) {
    let longest = w.max(h);
    if longest <= limit {
        return (w, h);
    }
    let scaled = |n: u32| (u64::from(n) * u64::from(limit) / u64::from(longest)).max(1) as u32;
    (scaled(w), scaled(h))
}
fn resize(img: DynamicImage, w: u32, h: u32) -> Outcome<DynamicImage> {
    if (img.width(), img.height()) == (w, h) {
        return Ok(img);
    }
    let mut dest = DynamicImage::new(w, h, img.color());
    let opts = ResizeOptions::new()
        .resize_alg(ResizeAlg::Convolution(FilterType::CatmullRom))
        .use_alpha(false);
    Resizer::new().resize(&img, &mut dest, &opts).map_err(|e| {
        crate::i18n::tr_fmt!(
            "이미지 크기 조정 실패: {e}",
            "Failed to resize the image: {e}"
        )
    })?;
    Ok(dest)
}

fn resized_mask(
    doc: &Document,
    aliases: &Aliases<'_>,
    mask: &Stream,
    w: u32,
    h: u32,
) -> Outcome<Option<Stream>> {
    let Some(spec) = ImageSpec::parse(doc, aliases, mask) else {
        return Ok(None);
    };
    if spec.space.channels != 1 || spec.space.palette.is_some() || spec.mask.is_some() {
        return Ok(None);
    }
    let Some(data) = samples(doc, mask, &spec) else {
        return Ok(None);
    };
    let Some(gray) = GrayImage::from_raw(spec.width, spec.height, data) else {
        return Ok(None);
    };
    let resized = resize(DynamicImage::ImageLuma8(gray), w, h)?;
    let mut zip = ZlibEncoder::new(Vec::new(), Compression::best());
    zip.write_all(resized.as_bytes())
        .map_err(|e| e.to_string())?;
    let encoded = zip.finish().map_err(|e| e.to_string())?;
    let mut dict = mask.dict.clone();
    dict.remove(b"DecodeParms");
    dict.set("Filter", "FlateDecode");
    dict.set("Width", i64::from(w));
    dict.set("Height", i64::from(h));
    Ok(Some(Stream::new(dict, encoded)))
}

pub(super) fn replacement(
    doc: &Document,
    aliases: &Aliases<'_>,
    s: &Stream,
    limit: u32,
    quality: u8,
    check: &(dyn Fn() -> Outcome<()> + Sync),
) -> Outcome<Option<Replacement>> {
    let Some(spec) = ImageSpec::parse(doc, aliases, s) else {
        return Ok(None);
    };
    check()?;
    let Some(mut data) = samples(doc, s, &spec) else {
        return Ok(None);
    };
    let (w, h) = dimensions(spec.width, spec.height, limit);
    if w > 65535 {
        return Err(crate::i18n::tr("이미지 너비 초과", "Image width is too large").into());
    }
    if h > 65535 {
        return Err(crate::i18n::tr("이미지 높이 초과", "Image height is too large").into());
    }
    // Keep flat graphics, small palettes and line art lossless even at low quality.
    if matches!(spec.filter, Filter::Raw | Filter::Flate)
        && spec.width as u64 * spec.height as u64 >= 16384
    {
        let stride = if spec.space.palette.is_some() {
            1
        } else {
            spec.space.channels
        };
        let mut colors = std::collections::HashSet::new();
        for sample in data
            .chunks_exact(stride)
            .step_by((data.len() / stride / 8192).max(1))
        {
            colors.insert(sample);
            if colors.len() > 32 {
                break;
            }
        }
        if colors.len() <= 32 {
            return Ok(None);
        }
    }
    let mut dict = s.dict.clone();
    let matte = spec.mask.is_some_and(|mask| mask.dict.has(b"Matte"));
    if matte && spec.space.palette.is_some() {
        // The matte samples belong to the indexed colour space before expansion.
        return Ok(None);
    }
    if let Some((high, lookup)) = spec.space.palette {
        let Some(expanded) = expand_palette(doc, &dict, &data, high, lookup, spec.space.channels)
        else {
            return Ok(None);
        };
        data = expanded;
        dict.set("ColorSpace", spec.space.base.clone());
        dict.remove(b"Decode");
    }
    let channels = spec.space.channels;
    let default_space = if channels == 4 {
        b"DefaultCMYK".as_slice()
    } else {
        b"DefaultGray".as_slice()
    };
    let to_rgb = spec.space.device
        && !matte
        && channels != 3
        && !aliases.definitions.contains_key(default_space)
        && !aliases.definitions.contains_key(b"DefaultRGB".as_slice());
    let img = if to_rgb {
        if apply_decode(doc, &dict, channels, &mut data).is_none() {
            return Ok(None);
        }
        dict.remove(b"Decode");
        dict.set("ColorSpace", "DeviceRGB");
        match channels {
            1 => DynamicImage::ImageLuma8(
                GrayImage::from_raw(spec.width, spec.height, data).expect("validated sample count"),
            ),
            4 => {
                let mut rgb = Vec::with_capacity(data.len() / 4 * 3);
                for px in data.as_chunks::<4>().0 {
                    let light = u16::from(255 - px[3]);
                    rgb.extend(
                        px[..3]
                            .iter()
                            .map(|&c| ((u16::from(255 - c) * light + 127) / 255) as u8),
                    );
                }
                DynamicImage::ImageRgb8(
                    RgbImage::from_raw(spec.width, spec.height, rgb)
                        .expect("validated sample count"),
                )
            }
            _ => unreachable!(),
        }
    } else {
        match channels {
            1 => DynamicImage::ImageLuma8(
                GrayImage::from_raw(spec.width, spec.height, data).expect("validated sample count"),
            ),
            3 => DynamicImage::ImageRgb8(
                RgbImage::from_raw(spec.width, spec.height, data).expect("validated sample count"),
            ),
            4 => DynamicImage::ImageRgba8(
                image::RgbaImage::from_raw(spec.width, spec.height, data)
                    .expect("validated sample count"),
            ),
            _ => unreachable!(),
        }
    };
    check()?;
    let encoded = if channels == 3 || to_rgb {
        jpeg_bytes(&fit_rgb(img, limit)?, quality, None)?
    } else {
        // Colour-managed gray and four-component profiles keep their native
        // channel count. For four channels RGBA is only a resize buffer for CMYK.
        let resized = resize(img, w, h)?;
        let mut samples = resized.into_bytes();
        let color = if channels == 4 {
            samples.iter_mut().for_each(|v| *v = 255 - *v);
            ColorType::Cmyk
        } else {
            ColorType::Luma
        };
        let mut encoded = Vec::new();
        Encoder::new(&mut encoded, quality)
            .encode(
                &samples,
                u16::try_from(w)
                    .map_err(|_| crate::i18n::tr("이미지 너비 초과", "Image width is too large"))?,
                u16::try_from(h).map_err(|_| {
                    crate::i18n::tr("이미지 높이 초과", "Image height is too large")
                })?,
                color,
            )
            .map_err(|e| e.to_string())?;
        encoded
    };
    if encoded.len() >= s.content.len() {
        return Ok(None);
    }
    check()?;
    let mut new_mask = None;
    if let Some(mask) = spec.mask
        && (spec.width, spec.height) != (w, h)
    {
        let Some(resized) = resized_mask(doc, aliases, mask, w, h)? else {
            return Ok(None);
        };
        // The original mask may still be used by another image. Even if it
        // remains in the PDF, the new pair must yield a net reduction.
        if encoded.len() + resized.content.len() >= s.content.len() {
            return Ok(None);
        }
        new_mask = Some(resized);
    }
    dict.remove(b"DecodeParms");
    dict.set("Filter", "DCTDecode");
    dict.set("Width", i64::from(w));
    dict.set("Height", i64::from(h));
    dict.set("BitsPerComponent", 8);
    Ok(Some(Replacement {
        image: Stream::new(dict, encoded),
        mask: new_mask,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::dictionary;

    #[test]
    fn named_spaces_use_only_unambiguous_resource_definitions() {
        let image = Stream::new(
            dictionary! {"Subtype"=>"Image","ColorSpace"=>"CS0","Width"=>32,"Height"=>32,"BitsPerComponent"=>8},
            [12, 34, 56].repeat(32 * 32),
        );
        let mut doc = Document::with_version("1.7");
        let resources = doc.add_object(dictionary! {"CS0"=>"DeviceRGB","Cycle"=>"Cycle"});
        doc.add_object(dictionary! {"Resources"=>dictionary!{"ColorSpace"=>resources}});
        let aliases = Aliases::new(&doc);
        assert!(eligible(&doc, &aliases, &image));
        let mut cycle = image.clone();
        cycle.dict.set("ColorSpace", "Cycle");
        assert!(!eligible(&doc, &aliases, &cycle));

        doc.add_object(
            dictionary! {"Resources"=>dictionary!{"ColorSpace"=>dictionary!{"CS0"=>"DeviceGray"}}},
        );
        assert!(!eligible(&doc, &Aliases::new(&doc), &image));
    }

    #[test]
    fn calibrated_and_four_channel_icc_images_keep_their_sample_space() {
        let mut doc = Document::with_version("1.7");
        let profile = doc.add_object(Stream::new(dictionary! {"N"=>4}, Vec::new()));
        let white = dictionary! {"WhitePoint"=>vec![Object::Real(0.9505),Object::Real(1.),Object::Real(1.089)]};
        for (space, pixel) in [
            (
                vec![Object::Name(b"CalGray".to_vec()), white.clone().into()],
                vec![73],
            ),
            (
                vec![Object::Name(b"CalRGB".to_vec()), white.into()],
                vec![29, 71, 129],
            ),
            (
                vec![Object::Name(b"ICCBased".to_vec()), profile.into()],
                vec![20, 70, 130, 210],
            ),
        ] {
            let cs = doc.add_object(Object::Array(space));
            let original = Stream::new(
                dictionary! {"Subtype"=>"Image","Width"=>128,"Height"=>64,"BitsPerComponent"=>8,"ColorSpace"=>cs},
                pixel.repeat(128 * 64),
            );
            let output = replacement(&doc, &Aliases::new(&doc), &original, 32, 90, &|| Ok(()))
                .unwrap()
                .unwrap()
                .image;
            assert_eq!(
                output
                    .dict
                    .get(b"ColorSpace")
                    .unwrap()
                    .as_reference()
                    .unwrap(),
                cs
            );
            let bytes = jpeg_samples(&doc, &output, 32, 16, pixel.len()).unwrap();
            for (observed, expected) in bytes.iter().zip(pixel.iter().cycle()) {
                assert!(observed.abs_diff(*expected) <= 3);
            }
        }
    }

    #[test]
    fn indexed_palette_allows_the_png_filter_byte_and_requires_exact_samples() {
        let doc = Document::with_version("1.7");
        let mut zip = ZlibEncoder::new(Vec::new(), Compression::best());
        zip.write_all(&[1, 11, 22, 33, 20, 30, 40]).unwrap();
        let palette = Stream::new(
            dictionary! {"Filter"=>"FlateDecode", "DecodeParms"=>dictionary! {
                "Predictor"=>15, "Colors"=>3, "Columns"=>2, "BitsPerComponent"=>8
            }},
            zip.finish().unwrap(),
        );
        let expand = |lookup| expand_palette(&doc, &dictionary! {}, &[1, 0], 1, &lookup, 3);
        assert_eq!(
            expand(Object::Stream(palette)),
            Some(vec![31, 52, 73, 11, 22, 33])
        );
        assert!(expand(Object::Stream(Stream::new(dictionary! {}, vec![0; 7]))).is_none());
    }

    #[test]
    fn oversized_grayscale_jpeg_dimensions_return_an_error() {
        let mut doc = Document::with_version("1.7");
        let profile = doc.add_object(Stream::new(dictionary! {"N"=>1}, Vec::new()));
        let space = doc.add_object(vec![Object::Name(b"ICCBased".to_vec()), profile.into()]);
        for (w, h, message) in [
            (65536, 1, "이미지 너비 초과"),
            (1, 65536, "이미지 높이 초과"),
        ] {
            let input = Stream::new(
                dictionary! {"Subtype"=>"Image", "Width"=>w, "Height"=>h, "BitsPerComponent"=>8, "ColorSpace"=>space},
                vec![42; 65536],
            );
            assert_eq!(
                replacement(&doc, &Aliases::new(&doc), &input, 65536, 80, &|| Ok(()))
                    .err()
                    .as_deref(),
                Some(message)
            );
        }
    }

    #[test]
    fn indirect_flate_predictors_restore_rgb_samples() {
        let expected = [11, 22, 33, 31, 52, 73];
        for (predictor, row) in [
            (2, vec![11, 22, 33, 20, 30, 40]),
            (15, vec![1, 11, 22, 33, 20, 30, 40]),
        ] {
            let mut doc = Document::with_version("1.7");
            let pred = doc.add_object(i64::from(predictor));
            let columns = doc.add_object(2);
            let channels = doc.add_object(3);
            let bits = doc.add_object(8);
            let parms=doc.add_object(dictionary!{"Predictor"=>pred,"Columns"=>columns,"Colors"=>channels,"BitsPerComponent"=>bits});
            let name = doc.add_object(Object::Name(b"FlateDecode".to_vec()));
            let filter = doc.add_object(vec![Object::Reference(name)]);
            let mut zip = ZlibEncoder::new(Vec::new(), Compression::best());
            zip.write_all(&row).unwrap();
            let stream = Stream::new(
                dictionary! {"Subtype"=>"Image","ColorSpace"=>"DeviceRGB","Width"=>columns,"Height"=>1,"BitsPerComponent"=>bits,"Filter"=>filter,"DecodeParms"=>vec![Object::Reference(parms)]},
                zip.finish().unwrap(),
            );
            let spec = ImageSpec::parse(&doc, &Aliases::new(&doc), &stream).unwrap();
            assert_eq!(samples(&doc, &stream, &spec).unwrap(), expected);
        }
    }

    #[test]
    fn adobe_cmyk_and_ycck_respect_pdf_decode_polarity() {
        let doc = Document::with_version("1.7");
        let ink: [u8; 4] = [9, 80, 155, 64];
        for (color, conflicting_hint) in [(ColorType::Cmyk, 1), (ColorType::CmykAsYcck, 0)] {
            let mut jpeg = Vec::new();
            Encoder::new(&mut jpeg, 100)
                .encode(&ink.repeat(16 * 16), 16, 16, color)
                .unwrap();
            let decode: Vec<Object> = (0..4).flat_map(|_| [1.into(), 0.into()]).collect();
            let stream = Stream::new(
                dictionary! {"ColorSpace"=>"DeviceCMYK","Decode"=>decode,"DecodeParms"=>dictionary!{"ColorTransform"=>conflicting_hint}},
                jpeg,
            );
            let mut pixels = jpeg_samples(&doc, &stream, 16, 16, 4).unwrap();
            apply_decode(&doc, &stream.dict, 4, &mut pixels).unwrap();
            for (observed, expected) in pixels[..4].iter().zip(ink) {
                assert!(observed.abs_diff(expected) <= 3, "{observed} vs {expected}");
            }
        }
    }
}
