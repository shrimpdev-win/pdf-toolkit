use crate::{models::ImagePageFit, pdf_engine::Outcome};
use image::{DynamicImage, ImageDecoder, ImageReader, RgbImage, imageops};
use lopdf::{Document, Object, Stream, dictionary};
use std::io::{Cursor, Read};

pub fn is_image(path: &str) -> bool {
    let mut header = [0; 16];
    let n = std::fs::File::open(path)
        .and_then(|mut f| f.read(&mut header))
        .unwrap_or(0);
    if header.starts_with(b"%PDF-") {
        return false;
    }
    image::guess_format(&header[..n]).is_ok()
        || std::path::Path::new(path).extension().is_some_and(|ext| {
            matches!(
                ext.to_string_lossy().to_ascii_lowercase().as_str(),
                "jpg" | "jpeg" | "png" | "bmp" | "webp"
            )
        })
}

pub fn decode(data: &[u8]) -> Outcome<RgbImage> {
    let mut decoder = ImageReader::new(Cursor::new(data))
        .with_guessed_format()
        .map_err(|e| e.to_string())?
        .into_decoder()
        .map_err(|e| e.to_string())?;
    let (w, h) = decoder.dimensions();
    if w == 0 || h == 0 || u64::from(w) * u64::from(h) > 64_000_000 {
        return Err(crate::i18n::tr(
            "이미지 크기가 범위를 벗어났습니다.",
            "Image dimensions exceed the limit.",
        )
        .into());
    }
    let orientation = decoder
        .orientation()
        .unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut img = DynamicImage::from_decoder(decoder).map_err(|e| e.to_string())?;
    img.apply_orientation(orientation);
    if !img.color().has_alpha() {
        return Ok(img.into_rgb8());
    }
    let mut rgba = img.into_rgba8();
    for px in rgba.pixels_mut() {
        let alpha = u16::from(px[3]);
        for c in &mut px.0[..3] {
            *c = (255 - ((255 - u16::from(*c)) * alpha + 127) / 255) as u8;
        }
    }
    Ok(DynamicImage::ImageRgba8(rgba).into_rgb8())
}

pub fn read(path: &str) -> Outcome<RgbImage> {
    decode(&std::fs::read(path).map_err(|e| e.to_string())?)
}

fn geometry(img: &RgbImage, fit: ImagePageFit) -> (f32, f32, f32, f32) {
    let (w, h) = (img.width() as f32, img.height() as f32);
    let (pw, ph) = match fit {
        ImagePageFit::Original => (w * 0.75, h * 0.75),
        ImagePageFit::A4 if w > h => (841.89, 595.28),
        ImagePageFit::A4 => (595.28, 841.89),
    };
    let scale = (pw / w).min(ph / h);
    (pw, ph, w * scale, h * scale)
}

pub fn canvas(img: RgbImage, fit: ImagePageFit, dpi: u16) -> Outcome<RgbImage> {
    let (pw, ph, w, h) = geometry(&img, fit);
    let px = |n: f32| (n * f32::from(dpi) / 72.).round().max(1.) as u32;
    if u64::from(px(pw)) * u64::from(px(ph)) > 48_000_000 {
        return Err("Image export too large".into());
    }
    let mut page = RgbImage::from_pixel(px(pw), px(ph), image::Rgb([255; 3]));
    let scaled = imageops::resize(&img, px(w), px(h), imageops::FilterType::CatmullRom);
    imageops::replace(
        &mut page,
        &scaled,
        i64::from(px(pw).saturating_sub(px(w)) / 2),
        i64::from(px(ph).saturating_sub(px(h)) / 2),
    );
    Ok(page)
}

pub fn document(img: RgbImage, fit: ImagePageFit) -> Document {
    let (pw, ph, w, h) = geometry(&img, fit);
    let (x, y) = ((pw - w) / 2., (ph - h) / 2.);
    let mut doc = Document::with_version("1.7");
    let parent = doc.new_object_id();
    let image=doc.add_object(Stream::new(dictionary!{
        "Type"=>"XObject","Subtype"=>"Image","Width"=>i64::from(img.width()),"Height"=>i64::from(img.height()),
        "ColorSpace"=>"DeviceRGB","BitsPerComponent"=>8
    },img.into_raw()));
    let content = doc.add_object(Stream::new(
        dictionary! {},
        format!("q {w:.6} 0 0 {h:.6} {x:.6} {y:.6} cm /Im Do Q").into_bytes(),
    ));
    let page = doc.add_object(dictionary! {
        "Type"=>"Page","Parent"=>parent,"MediaBox"=>vec![0.into(),0.into(),pw.into(),ph.into()],
        "Resources"=>dictionary!{"XObject"=>dictionary!{"Im"=>image}},"Contents"=>content
    });
    doc.objects.insert(
        parent,
        dictionary! {"Type"=>"Pages","Kids"=>vec![Object::Reference(page)],"Count"=>1}.into(),
    );
    let root = doc.add_object(dictionary! {"Type"=>"Catalog","Pages"=>parent});
    doc.trailer.set("Root", root);
    doc
}
