use super::{fixture, request, run, spec};
use crate::{compression, models::*};
use base64::{Engine, engine::general_purpose::STANDARD};
use lopdf::{Dictionary, Document, Object, ObjectId, Stream, dictionary};
use std::{fs, path::Path};

const WIDTH: usize = 2048;
const HEIGHT: usize = 256;

// LittleCMS built-in sRGB matrix/TRC profile, generated once for this fixture.
const SRGB_PROFILE: &str = concat!(
    "AAACTGxjbXMEQAAAbW50clJHQiBYWVogB+oADAAFAAYAGwAaYWNzcE1TRlQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "APbWAAEAAAAA0y1sY21zAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAALZGVzYwAAAQgA",
    "AAA2Y3BydAAAAUAAAABMd3RwdAAAAYwAAAAUY2hhZAAAAaAAAAAsclhZWgAAAcwAAAAUYlhZWgAAAeAAAAAUZ1hZWgAA",
    "AfQAAAAUclRSQwAAAggAAAAgZ1RSQwAAAggAAAAgYlRSQwAAAggAAAAgY2hybQAAAigAAAAkbWx1YwAAAAAAAAABAAAA",
    "DGVuVVMAAAAaAAAAHABzAFIARwBCACAAYgB1AGkAbAB0AC0AaQBuAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAADAAAAAc",
    "AE4AbwAgAGMAbwBwAHkAcgBpAGcAaAB0ACwAIAB1AHMAZQAgAGYAcgBlAGUAbAB5WFlaIAAAAAAAAPbWAAEAAAAA",
    "0y1zZjMyAAAAAAABDEIAAAXe///zJQAAB5MAAP2Q///7of///aIAAAPcAADAblhZWiAAAAAAAABvoAAAOPUAAAOQWFla",
    "IAAAAAAAACSfAAAPhAAAtsNYWVogAAAAAAAAYpcAALeHAAAY2XBhcmEAAAAAAAMAAAACZmYAAPKnAAANWQAAE9AAAApb",
    "Y2hybQAAAAAAAwAAAACj1wAAVHsAAEzNAACZmgAAJmYAAA9c",
);

fn noise(len: usize) -> Vec<u8> {
    let mut seed = 0xb17a53u32;
    (0..len)
        .map(|_| {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            (seed >> 8) as u8
        })
        .collect()
}

fn image_stream(dict: &Dictionary, space: Object, pixels: Vec<u8>) -> Stream {
    let mut image = Stream::new(dict.clone(), pixels);
    image.dict.set("ColorSpace", space);
    image
}

fn mixed_fixture(path: &Path) {
    fixture(path, false);
    let mut doc = Document::load(path).unwrap();
    let page = doc.get_pages()[&1];
    let parent = doc
        .get_dictionary(page)
        .unwrap()
        .get(b"Parent")
        .unwrap()
        .as_reference()
        .unwrap();
    let resources = doc
        .get_dictionary(parent)
        .unwrap()
        .get(b"Resources")
        .unwrap()
        .as_reference()
        .unwrap();
    let width = doc.add_object(WIDTH as i64);
    let height = doc.add_object(HEIGHT as i64);
    let bits = doc.add_object(8);
    let dict = dictionary! {
        "Type" => "XObject", "Subtype" => "Image",
        "Width" => width, "Height" => height, "BitsPerComponent" => bits,
    };

    let alpha: Vec<u8> = (0..WIDTH * HEIGHT)
        .map(|i| if i % WIDTH < WIDTH / 2 { 0 } else { 255 })
        .collect();
    let mut mask = image_stream(&dict, Object::Name(b"DeviceGray".to_vec()), alpha);
    mask.compress().unwrap();
    let mask_id = doc.add_object(mask);

    let profile = doc.add_object(Stream::new(
        dictionary! {"N"=>3, "Alternate"=>"DeviceRGB"},
        STANDARD.decode(SRGB_PROFILE).unwrap(),
    ));
    let icc_space = doc.add_object(vec![Object::Name(b"ICCBased".to_vec()), profile.into()]);
    let mut icc = image_stream(&dict, icc_space.into(), noise(WIDTH * HEIGHT * 3));
    icc.dict.set("SMask", mask_id);
    let mut duplicate = icc.clone();
    duplicate.dict.set("Width", doc.add_object(WIDTH as i64));
    let duplicate_id = doc.add_object(duplicate);
    let icc_id = doc.add_object(icc);

    let mut ink = noise(WIDTH * HEIGHT * 4);
    for (i, pixel) in ink.as_chunks_mut::<4>().0.iter_mut().enumerate() {
        if i % WIDTH < WIDTH / 4 {
            pixel.copy_from_slice(&[0, 255, 0, 0]);
        }
    }
    let cmyk = image_stream(&dict, Object::Name(b"DeviceCMYK".to_vec()), ink);
    let cmyk_id = doc.add_object(cmyk);

    let mut lookup = noise(3 * 256);
    lookup[..3].copy_from_slice(&[250, 5, 0]);
    let lookup = doc.add_object(Stream::new(dictionary! {}, lookup));
    let indexed_space = Object::Array(vec![
        "Indexed".into(),
        icc_space.into(),
        255.into(),
        lookup.into(),
    ]);
    let mut indices = noise(WIDTH * HEIGHT);
    for row in indices.as_chunks_mut::<WIDTH>().0 {
        row[..WIDTH / 4].fill(0);
    }
    let indexed_id = doc.add_object(image_stream(&dict, indexed_space, indices));

    // This already tiny Flate image shares the alpha mask but should keep its own dimensions.
    let mut solid = image_stream(
        &dict,
        Object::Name(b"DeviceRGB".to_vec()),
        vec![255; WIDTH * HEIGHT * 3],
    );
    solid.dict.set("SMask", mask_id);
    solid.compress().unwrap();
    let solid_id = doc.add_object(solid);

    let names = dictionary! {
        "ICC"=>icc_id, "Duplicate"=>duplicate_id, "CMYK"=>cmyk_id, "Palette"=>indexed_id, "Solid"=>solid_id,
    };
    doc.get_dictionary_mut(resources)
        .unwrap()
        .set("XObject", names);
    let painted = ["ICC", "Duplicate", "CMYK", "Palette", "Solid"]
        .iter()
        .enumerate()
        .map(|(i, name)| format!("q 120 0 0 20 6 {} cm /{name} Do Q\n", 70 + 21 * i))
        .collect::<String>();
    doc.add_page_contents(page, painted.into_bytes()).unwrap();

    let thumb = doc.add_object(Stream::new(dictionary!{
        "Type"=>"XObject","Subtype"=>"Image","Width"=>128,"Height"=>16,"BitsPerComponent"=>8,"ColorSpace"=>"DeviceRGB"
    }, noise(128*16*3)));
    let private = doc.add_object(Stream::new(dictionary! {}, noise(500_000)));
    let piece = dictionary! {"Editor"=>dictionary!{"LastModified"=>Object::string_literal("D:20261205000000"),"Private"=>private}};
    let page_dict = doc.get_dictionary_mut(page).unwrap();
    page_dict.set("Thumb", thumb);
    page_dict.set("PieceInfo", piece.clone());
    page_dict.set("TestMetadata", dictionary! {"PieceInfo"=>piece,"Value"=>17});
    doc.save(path).unwrap();
}

fn dimension(doc: &Document, image: &Stream, key: &[u8]) -> usize {
    image.dict.get_deref(key, doc).unwrap().as_i64().unwrap() as usize
}

fn check_mask(doc: &Document, image: &Stream, expected_width: usize) -> ObjectId {
    let mask_id = image.dict.get(b"SMask").unwrap().as_reference().unwrap();
    let mask = doc.get_object(mask_id).unwrap().as_stream().unwrap();
    let w = dimension(doc, mask, b"Width");
    let h = dimension(doc, mask, b"Height");
    assert_eq!((w, h), (expected_width, expected_width * HEIGHT / WIDTH));
    assert_eq!(
        (w, h),
        (
            dimension(doc, image, b"Width"),
            dimension(doc, image, b"Height")
        )
    );
    let alpha = mask.get_plain_content_with_limit(w * h).unwrap();
    assert_eq!(alpha.len(), w * h);
    assert!(alpha[w / 8] <= 2 && alpha[7 * w / 8] >= 253);
    mask_id
}

#[test]
fn office_images_keep_text_colors_transparency_and_deduplicate_streams() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("혼합 색공간.pdf");
    mixed_fixture(&path);
    for preset in [
        CompressPreset::Balanced,
        CompressPreset::TenMb,
        CompressPreset::FiveMb,
    ] {
        let mut req = request(
            ToolMode::Compress,
            vec![spec(&path, 1, 90), spec(&path, 2, 0), spec(&path, 3, 180)],
        );
        req.compress_preset = preset;
        let result = run(req);
        println!(
            "mixed {preset:?}: {} -> {} bytes in {} ms",
            result.before_bytes, result.after_bytes, result.duration_ms
        );
        assert!(result.after_bytes * 10 <= result.before_bytes * 3);
        let doc = Document::load(result.primary_output_path).unwrap();
        assert!(doc.extract_text(&[1]).unwrap().contains("Hello PDF"));
        let first = doc.get_pages()[&1];
        let page = doc.get_dictionary(first).unwrap();
        assert!(!page.has(b"Thumb") && !page.has(b"PieceInfo"));
        let nested = page.get(b"TestMetadata").unwrap().as_dict().unwrap();
        assert!(!nested.has(b"PieceInfo"));
        assert_eq!(nested.get(b"Value").unwrap().as_i64().unwrap(), 17);
        let (direct, ancestors) = doc.get_page_resources(first).unwrap();
        let resources = direct.unwrap_or_else(|| doc.get_dictionary(ancestors[0]).unwrap());
        let xobjects = resources
            .get_deref(b"XObject", &doc)
            .unwrap()
            .as_dict()
            .unwrap();
        assert_eq!(
            xobjects.get(b"ICC").unwrap(),
            xobjects.get(b"Duplicate").unwrap()
        );
        let content = String::from_utf8(doc.get_page_content(first)).unwrap();
        for name in ["ICC", "Duplicate", "CMYK", "Palette", "Solid"] {
            assert!(content.contains(&format!("/{name} Do")));
        }
        let get_image = |key: &[u8]| xobjects.get_deref(key, &doc).unwrap().as_stream().unwrap();
        let limit = preset.settings().0 as usize;
        let color = get_image(b"ICC");
        assert_eq!(color.filters().unwrap(), [b"DCTDecode"]);
        assert_eq!(dimension(&doc, color, b"Width"), limit);
        assert_ne!(
            check_mask(&doc, color, limit),
            check_mask(&doc, get_image(b"Solid"), WIDTH)
        );
        for key in [b"CMYK".as_slice(), b"Palette"] {
            let stream = get_image(key);
            assert_eq!(stream.filters().unwrap(), [b"DCTDecode"]);
            let decoded =
                image::load_from_memory_with_format(&stream.content, image::ImageFormat::Jpeg)
                    .unwrap()
                    .into_rgb8();
            assert_eq!(decoded.width(), limit as u32);
            let [r, g, b] = decoded
                .get_pixel(decoded.width() / 8, decoded.height() / 2)
                .0;
            assert!(
                r >= 230 && g <= 25,
                "{key:?} unexpectedly decoded to {r}, {g}, {b}"
            );
            if key == b"CMYK" {
                assert!(b >= 230);
            } else {
                assert!(b <= 25);
            }
        }
    }
}

#[test]
fn newer_estimate_stops_an_in_progress_estimate() {
    use std::sync::{Once, atomic::AtomicU64};

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("estimate.pdf");
    fixture(&path, false);
    let req = EstimateCompressionRequest {
        docs: vec![EstimateCompressionDocInput {
            path: path.to_str().unwrap().into(),
            password: None,
        }],
        preset: CompressPreset::Balanced,
    };
    let generation = AtomicU64::new(0);
    let earlier = crate::next_estimate_guard(&generation);
    let supersede = Once::new();
    let old = compression::estimate(req.clone(), &|| {
        earlier()?;
        supersede.call_once(|| {
            let latest = crate::next_estimate_guard(&generation);
            assert!(compression::estimate(req.clone(), &latest).is_ok());
        });
        Ok(())
    });
    assert_eq!(
        old.err().as_deref(),
        Some("새 압축 추정 요청이 이전 요청을 대체했습니다.")
    );
}

#[test]
fn estimate_reflects_actual_image_and_text_documents() {
    let dir = tempfile::tempdir().unwrap();
    let text = dir.path().join("텍스트.pdf");
    let mixed = dir.path().join("이미지.pdf");
    fixture(&text, false);
    mixed_fixture(&mixed);
    let estimate = |path: &Path| {
        let req = EstimateCompressionRequest {
            docs: vec![EstimateCompressionDocInput {
                path: path.to_str().unwrap().into(),
                password: None,
            }],
            preset: CompressPreset::FiveMb,
        };
        let value = compression::estimate(req, &|| Ok(())).unwrap();
        assert_eq!(value.before_bytes, fs::metadata(path).unwrap().len());
        assert!(
            value.estimated_after_bytes > 0 && value.estimated_after_bytes <= value.before_bytes
        );
        assert!(!value.note.trim().is_empty());
        println!(
            "estimate {}: {} -> {} bytes, saved {}%, images {}%, low={}",
            path.file_name().unwrap().to_string_lossy(),
            value.before_bytes,
            value.estimated_after_bytes,
            value.saved_pct,
            value.image_share_pct,
            value.low_potential
        );
        value
    };
    let text = estimate(&text);
    let mixed = estimate(&mixed);
    assert!(text.low_potential && !mixed.low_potential);
    assert!(text.image_share_pct < 15 && mixed.image_share_pct >= 15);
    assert!(text.saved_pct < mixed.saved_pct);
}
