mod v2;
use super::{jobs, models::*, pdf_engine::inspect_pdf, renderer, storage::StagedFile};
use lopdf::{Document, Object, Stream, dictionary};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};
use tempfile::tempdir;

pub(crate) fn fixture(path: &Path, bitmap: bool) {
    let mut d = Document::with_version("1.7");
    let pages = d.new_object_id();
    let font =
        d.add_object(dictionary! {"Type"=>"Font","Subtype"=>"Type1","BaseFont"=>"Helvetica"});
    let resources = d.add_object(dictionary! {"Font"=>dictionary!{"F1"=>font}});
    let media = d.add_object(vec![0.into(), 0.into(), 144.into(), 216.into()]);
    let text = d.add_object(Stream::new(
        dictionary! {},
        b"BT /F1 14 Tf 10 50 Td (Hello PDF) Tj ET".to_vec(),
    ));
    let first = d.add_object(dictionary! {"Type"=>"Page","Parent"=>pages,"Contents"=>text});
    let blank = d.add_object(dictionary! {"Type"=>"Page","Parent"=>pages,"Rotate"=>0});
    let third = if bitmap {
        let (w, h) = (1240, 940);
        let mut random = 0x12345678u32;
        let pixels: Vec<_> = (0..w * h * 3)
            .map(|_| {
                random ^= random << 13;
                random ^= random >> 17;
                random ^= random << 5;
                random as u8
            })
            .collect();
        let img=d.add_object(Stream::new(dictionary!{"Type"=>"XObject","Subtype"=>"Image","Width"=>w,"Height"=>h,"ColorSpace"=>"DeviceRGB","BitsPerComponent"=>8},pixels));
        let content = d.add_object(Stream::new(
            dictionary! {},
            b"q 125 0 0 180 0 0 cm /Scan Do Q".to_vec(),
        ));
        d.add_object(dictionary!{"Type"=>"Page","Parent"=>pages,"Resources"=>dictionary!{"XObject"=>dictionary!{"Scan"=>img}},"Contents"=>content,"Rotate"=>0})
    } else {
        d.add_object(dictionary! {"Type"=>"Page","Parent"=>pages,"Contents"=>text,"Rotate"=>180})
    };
    d.objects.insert(pages,dictionary!{"Type"=>"Pages","Kids"=>vec![first.into(),blank.into(),third.into()],"Count"=>3,"MediaBox"=>media,"CropBox"=>vec![0.into(),0.into(),144.into(),216.into()],"Resources"=>resources,"Rotate"=>90}.into());
    let root = d.add_object(dictionary! {"Type"=>"Catalog","Pages"=>pages});
    d.trailer.set("Root", root);
    d.trailer.set(
        "ID",
        vec![
            Object::string_literal("sample-source-id"),
            Object::string_literal("sample-source-id"),
        ],
    );
    d.save(path).unwrap();
}
pub(crate) fn spec(path: &Path, page_number: u32, rotation: i32) -> PageSpecInput {
    PageSpecInput {
        doc_path: path.to_str().unwrap().into(),
        page_number,
        rotation,
        password: None,
    }
}
pub(crate) fn request(tool: ToolMode, pages: Vec<PageSpecInput>) -> ExecuteJobRequest {
    ExecuteJobRequest {
        job_id: uuid::Uuid::new_v4().to_string(),
        tool,
        pages,
        output_dir_policy: OutputDirPolicy::SameAsSource,
        custom_output_dir: None,
        output_file_name: "결과.pdf".into(),
        merge_also_compress: false,
        merge_auto_fix_rot: false,
        compress_preset: CompressPreset::Ultra,
        text_policy: TextPolicy::Preserve,
        target_bytes: None,
        candidate_id: None,
        image_page_fit: ImagePageFit::A4,
        protect: None,
        split_mode: SplitMode::Pick,
        split_cut_after_indices: vec![],
        split_every: 2,
        image_format: ImageFormat::Png,
        image_dpi: ImageDpi::Standard,
        auto_open_folder: false,
    }
}
pub(crate) fn run(req: ExecuteJobRequest) -> ExecuteJobResult {
    let result = jobs::execute(req, &|| Ok(()), &|| Ok(()), &|_, _| {});
    assert!(result.ok, "{:?}", result.error_message);
    result
}

#[test]
fn inspect_inherited_rotation_blank_and_corrupt() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("검사.pdf");
    fixture(&path, false);
    let info = inspect_pdf(path.to_str().unwrap().into(), None);
    assert_eq!(info.status, DocStatus::Ok);
    assert_eq!(info.pages, 3);
    assert_eq!(
        (info.page_meta[0].width_pt, info.page_meta[0].height_pt),
        (144., 216.)
    );
    assert_eq!(
        info.page_meta
            .iter()
            .map(|p| p.rotation)
            .collect::<Vec<_>>(),
        [90, 0, 180]
    );
    assert_eq!(
        info.page_meta
            .iter()
            .map(|p| p.is_blank_suspect)
            .collect::<Vec<_>>(),
        [false, true, false]
    );
    fs::write(&path, b"broken file").unwrap();
    assert_eq!(
        inspect_pdf(path.to_str().unwrap().into(), None).status,
        DocStatus::Corrupt
    );
}

fn encrypted_fixture(path: &Path, user_password: &str) {
    use lopdf::{EncryptionState, EncryptionVersion, Permissions};
    fixture(path, false);
    let mut doc = Document::load(path).unwrap();
    let encryption = EncryptionState::try_from(EncryptionVersion::V2 {
        document: &doc,
        owner_password: "owner",
        user_password,
        key_length: 128,
        permissions: Permissions::all(),
    })
    .unwrap();
    doc.encrypt(&encryption).unwrap();
    doc.save(path).unwrap();
}

#[test]
fn parallel_inspection_preserves_order_and_per_file_status() {
    let dir = tempdir().unwrap();
    let locked = dir.path().join("locked.pdf");
    encrypted_fixture(&locked, "secret");
    let plain = dir.path().join("plain.pdf");
    fixture(&plain, false);
    let missing = dir.path().join("missing.pdf");
    let paths = [&locked, &missing, &plain, &locked].map(|p| p.to_str().unwrap().to_owned());
    let results =
        super::compression::parallel_map(&paths, |p| Ok(inspect_pdf(p.clone(), None))).unwrap();
    assert_eq!(
        results.iter().map(|r| r.path.as_str()).collect::<Vec<_>>(),
        paths.iter().map(String::as_str).collect::<Vec<_>>()
    );
    assert_eq!(
        results.into_iter().map(|r| r.status).collect::<Vec<_>>(),
        [
            DocStatus::Locked,
            DocStatus::Corrupt,
            DocStatus::Ok,
            DocStatus::Locked
        ]
    );
}

#[test]
fn encrypted_source_requires_password_and_exports_readable_pdf() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("잠금.pdf");
    encrypted_fixture(&path, "secret");
    let p = path.to_str().unwrap();
    assert_eq!(inspect_pdf(p.into(), None).status, DocStatus::Locked);
    assert_eq!(
        inspect_pdf(p.into(), Some("wrong")).status,
        DocStatus::Locked
    );
    assert_eq!(inspect_pdf(p.into(), Some("secret")).pages, 3);
    let mut selected = spec(&path, 1, 90);
    selected.password = Some("secret".into());
    let output = run(request(ToolMode::Organize, vec![selected]));
    let out = Document::load(output.primary_output_path).unwrap();
    assert!(!out.is_encrypted());
    assert!(out.extract_text(&[1]).unwrap().contains("Hello PDF"));
}

#[test]
fn owner_only_pdf_opens_merges_and_extracts_without_password() {
    let dir = tempdir().unwrap();
    let protected = dir.path().join("소유자.pdf");
    let other = dir.path().join("일반.pdf");
    encrypted_fixture(&protected, "");
    fixture(&other, false);
    let info = inspect_pdf(protected.to_str().unwrap().into(), None);
    assert_eq!(info.status, DocStatus::Ok);
    assert_eq!(info.pages, 3);

    let merged = run(request(
        ToolMode::Merge,
        vec![spec(&other, 2, 0), spec(&protected, 1, 90)],
    ));
    let merged = Document::load(merged.primary_output_path).unwrap();
    assert_eq!(merged.get_pages().len(), 2);
    assert!(merged.extract_text(&[2]).unwrap().contains("Hello PDF"));

    let extracted = run(request(ToolMode::Split, vec![spec(&protected, 3, 180)]));
    let extracted = Document::load(extracted.primary_output_path).unwrap();
    assert_eq!(extracted.get_pages().len(), 1);
    assert!(extracted.extract_text(&[1]).unwrap().contains("Hello PDF"));
}

#[test]
fn merge_writes_null_for_a_dangling_page_reference() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("간접참조.pdf");
    let other = dir.path().join("일반.pdf");
    fixture(&path, false);
    fixture(&other, false);
    let mut source = Document::load(&path).unwrap();
    let page = source.get_pages()[&1];
    let missing = (source.max_id + 50, 0);
    source
        .get_dictionary_mut(page)
        .unwrap()
        .set("Thumb", Object::Reference(missing));
    source.save(&path).unwrap();

    let result = run(request(
        ToolMode::Merge,
        vec![spec(&path, 1, 90), spec(&other, 1, 90)],
    ));
    let merged = Document::load(result.primary_output_path).unwrap();
    let pages = merged.get_pages();
    assert_eq!(pages.len(), 2);
    assert!(matches!(
        merged.get_dictionary(pages[&1]).unwrap().get(b"Thumb"),
        Ok(Object::Null)
    ));
    for n in [1, 2] {
        assert!(merged.extract_text(&[n]).unwrap().contains("Hello PDF"));
    }
}

#[cfg(windows)]
#[test]
fn winrt_guard_preserves_a_callers_single_threaded_apartment() {
    use windows::Win32::System::{
        Com::{APTTYPE, APTTYPE_MAINSTA, APTTYPE_STA, APTTYPEQUALIFIER, CoGetApartmentType},
        WinRT::{RO_INIT_SINGLETHREADED, RoInitialize, RoUninitialize},
    };
    std::thread::spawn(|| {
        unsafe { RoInitialize(RO_INIT_SINGLETHREADED) }.unwrap();
        let guard = renderer::Apartment::new();
        let initialized = guard.is_ok();
        drop(guard);
        let mut apartment = APTTYPE::default();
        let mut qualifier = APTTYPEQUALIFIER::default();
        let queried = unsafe { CoGetApartmentType(&mut apartment, &mut qualifier) };
        unsafe { RoUninitialize() };
        assert!(initialized);
        queried.unwrap();
        assert!(matches!(apartment, APTTYPE_MAINSTA | APTTYPE_STA));
    })
    .join()
    .unwrap();
}

#[test]
fn merge_preserves_order_shared_resources_cropbox_and_originals() {
    let dir = tempdir().unwrap();
    let a = dir.path().join("가.pdf");
    let b = dir.path().join("나.pdf");
    fixture(&a, false);
    fixture(&b, false);
    let originals = (fs::read(&a).unwrap(), fs::read(&b).unwrap());
    let out = run(request(
        ToolMode::Merge,
        vec![
            spec(&b, 2, 180),
            spec(&a, 1, 270),
            spec(&b, 1, 90),
            spec(&a, 1, 0),
        ],
    ));
    let meta = inspect_pdf(out.primary_output_path.clone(), None);
    assert_eq!(
        meta.page_meta
            .iter()
            .map(|p| p.rotation)
            .collect::<Vec<_>>(),
        [180, 270, 90, 0]
    );
    assert!(meta.page_meta[0].is_blank_suspect);
    let doc = Document::load(out.primary_output_path).unwrap();
    for n in [2, 3, 4] {
        assert!(doc.extract_text(&[n]).unwrap().contains("Hello PDF"));
        assert!(
            doc.get_dictionary(doc.get_pages()[&n])
                .unwrap()
                .has(b"CropBox")
        );
    }
    assert_eq!(originals, (fs::read(a).unwrap(), fs::read(b).unwrap()));
}

#[test]
fn merge_preserves_requested_rotations_and_counts_only_straightened_pages() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("회전.pdf");
    fixture(&path, false);
    for (auto_fix, expected_count) in [(true, 1), (false, 0)] {
        let mut req = request(
            ToolMode::Merge,
            vec![
                spec(&path, 2, 90),  // Manual turn from an explicit 0 degrees.
                spec(&path, 1, 0),   // Straightened from an inherited 90 degrees.
                spec(&path, 3, 180), // Keep the original rotation.
                spec(&path, 2, 0),   // Already upright.
            ],
        );
        req.merge_auto_fix_rot = auto_fix;
        let result = run(req);
        let saved = Document::load(result.primary_output_path).unwrap();
        let angles: Vec<_> = saved
            .get_pages()
            .values()
            .map(|&id| {
                saved
                    .get_dictionary(id)
                    .unwrap()
                    .get(b"Rotate")
                    .unwrap()
                    .as_i64()
                    .unwrap()
            })
            .collect();
        assert_eq!(angles, [90, 0, 180, 0]);
        assert_eq!(result.auto_fixed_rot_count, expected_count);
    }
}

#[test]
fn split_pick_range_cuts_and_every() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("입력.pdf");
    fixture(&path, false);
    for (mode, sequence, counts) in [
        (SplitMode::Pick, vec![3, 1], vec![2]),
        (SplitMode::Range, vec![2, 3], vec![2]),
        (SplitMode::Cut, vec![1, 2, 3], vec![1, 2]),
        (SplitMode::Every, vec![1, 2, 3], vec![2, 1]),
    ] {
        let mut req = request(
            ToolMode::Split,
            sequence.into_iter().map(|n| spec(&path, n, 0)).collect(),
        );
        req.split_mode = mode;
        req.split_cut_after_indices = vec![0];
        let out = run(req);
        assert_eq!(out.file_count, counts.len());
        assert_eq!(
            out.output_paths
                .iter()
                .map(|p| Document::load(p).unwrap().get_pages().len())
                .collect::<Vec<_>>(),
            counts
        );
    }
}

#[test]
fn compress_reduces_bitmap_and_keeps_vector_text() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("스캔.pdf");
    fixture(&path, true);
    let original = fs::read(&path).unwrap();
    let out = run(request(
        ToolMode::Compress,
        vec![spec(&path, 1, 90), spec(&path, 2, 0), spec(&path, 3, 0)],
    ));
    assert!(
        out.after_bytes < out.before_bytes / 4,
        "{} -> {}",
        out.before_bytes,
        out.after_bytes
    );
    println!(
        "bitmap fixture: {} -> {} bytes",
        out.before_bytes, out.after_bytes
    );
    let doc = Document::load(out.primary_output_path).unwrap();
    assert!(doc.extract_text(&[1]).unwrap().contains("Hello PDF"));
    let image = doc
        .objects
        .values()
        .filter_map(|o| o.as_stream().ok())
        .find(|s| {
            s.dict
                .get(b"Subtype")
                .and_then(Object::as_name)
                .is_ok_and(|v| v == b"Image")
        })
        .unwrap();
    assert_eq!(image.dict.get(b"Width").unwrap().as_i64().unwrap(), 960);
    assert_eq!(image.filters().unwrap(), [b"DCTDecode"]);
    assert_eq!(original, fs::read(path).unwrap());
}

#[test]
fn flate_gray_and_jpeg_preserve_colors_and_skip_larger_replacements() {
    use super::{adaptive::compress_pdf_document, compression::jpeg_bytes};
    let mut doc = Document::with_version("1.7");
    let mut seed = 947u32;
    let raw: Vec<_> = (0..960 * 240)
        .map(|_| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            ((seed >> 24) as u8) & 0xfc
        })
        .collect();
    let dictionary = dictionary! {"Type"=>"XObject","Subtype"=>"Image","Width"=>960,"Height"=>240,"ColorSpace"=>"DeviceGray","BitsPerComponent"=>8};
    let mut gray = Stream::new(dictionary.clone(), raw.clone());
    gray.compress().unwrap();
    assert_eq!(gray.filters().unwrap(), [b"FlateDecode"]);
    let gray_id = doc.add_object(gray);
    let rgb = image::DynamicImage::ImageLuma8(image::GrayImage::from_raw(960, 240, raw).unwrap())
        .into_rgb8();
    let mut jpg = Stream::new(dictionary.clone(), jpeg_bytes(&rgb, 98, None).unwrap());
    jpg.dict.set("ColorSpace", "DeviceRGB");
    jpg.dict.set("Filter", "DCTDecode");
    let jpg_id = doc.add_object(jpg);
    let mut tiny = Stream::new(dictionary, vec![127]);
    tiny.dict.set("Width", 1);
    tiny.dict.set("Height", 1);
    let tiny_id = doc.add_object(tiny);
    let root=doc.add_object(dictionary!{"Type"=>"Catalog","Samples"=>vec![gray_id.into(),jpg_id.into(),tiny_id.into()]});
    doc.trailer.set("Root", root);
    compress_pdf_document(&mut doc, CompressPreset::Ultra, &|| Ok(())).unwrap();
    for id in [gray_id, jpg_id] {
        let stream = doc.get_object(id).unwrap().as_stream().unwrap();
        assert_eq!(stream.filters().unwrap(), [b"DCTDecode"]);
        assert_eq!(
            stream.dict.get(b"ColorSpace").unwrap().as_name().unwrap(),
            b"DeviceRGB"
        );
        let decoded = image::load_from_memory(&stream.content)
            .unwrap()
            .into_rgb8();
        assert_eq!(decoded.dimensions(), (960, 240));
        let p = decoded.get_pixel(2, 3);
        assert_eq!(p[0], p[1]);
        assert_eq!(p[1], p[2]);
    }
    assert_eq!(
        doc.get_object(tiny_id)
            .unwrap()
            .as_stream()
            .unwrap()
            .content,
        [127]
    );
}

#[test]
fn five_mb_second_image_pass_meets_budget_without_rasterizing_text() {
    use flate2::{Compression, write::ZlibEncoder};
    use std::io::Write;
    let dir = tempdir().unwrap();
    let path = dir.path().join("목표 압축.pdf");
    fixture(&path, true);
    let mut input = Document::load(&path).unwrap();
    // Measure the default vector pass, then add a real stored attachment so the
    // first pass lands just above 5 MB. Only the painted scan can be reduced.
    let mut first_pass = input.clone();
    let (limit, quality) = CompressPreset::FiveMb.settings();
    super::compression::vector_pass(&mut first_pass, limit, quality, &|| Ok(())).unwrap();
    let mut first_bytes = Vec::new();
    first_pass.save_to(&mut first_bytes).unwrap();
    let padding_length = 5_008_000 - first_bytes.len();
    let mut seed = 0x8bc34a21u32;
    let padding: Vec<u8> = (0..padding_length)
        .map(|_| {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            seed as u8
        })
        .collect();
    let mut zlib = ZlibEncoder::new(Vec::new(), Compression::none());
    zlib.write_all(&padding).unwrap();
    let file = input.add_object(Stream::new(
        dictionary! {"Type"=>"EmbeddedFile","Filter"=>"FlateDecode"},
        zlib.finish().unwrap(),
    ));
    let spec_id=input.add_object(dictionary!{"Type"=>"Filespec","F"=>Object::string_literal("data.bin"),"EF"=>dictionary!{"F"=>file}});
    input.catalog_mut().unwrap().set("Names",dictionary!{"EmbeddedFiles"=>dictionary!{"Names"=>vec![Object::string_literal("data.bin"),spec_id.into()]}});
    input.save(&path).unwrap();

    let mut req = request(
        ToolMode::Compress,
        vec![spec(&path, 1, 90), spec(&path, 2, 0), spec(&path, 3, 0)],
    );
    req.compress_preset = CompressPreset::FiveMb;
    let result = run(req);
    let out = Document::load(&result.primary_output_path).unwrap();
    assert!(result.after_bytes <= 5_000_000);
    assert!(!result.rasterized);
    assert!(out.extract_text(&[1]).unwrap().contains("Hello PDF"));
    assert!(out.catalog().unwrap().has(b"Names"));
    let image = out
        .objects
        .values()
        .filter_map(|o| o.as_stream().ok())
        .find(|s| {
            s.dict
                .get(b"Subtype")
                .and_then(Object::as_name)
                .is_ok_and(|v| v == b"Image")
        })
        .unwrap();
    let width = image.dict.get(b"Width").unwrap().as_i64().unwrap();
    assert!(width < i64::from(limit));
    println!(
        "adaptive vector FiveMb: {} -> {} bytes; scan width {} -> {} px; text and attachment preserved",
        result.before_bytes, result.after_bytes, limit, width
    );
}

#[test]
fn concurrent_atomic_unique_save_keeps_original() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("원본.pdf");
    fs::write(&path, b"original").unwrap();
    let outputs = std::thread::scope(|s| {
        let workers: Vec<_> = b"AB"
            .iter()
            .copied()
            .map(|c| {
                let dir = dir.path();
                s.spawn(move || {
                    StagedFile::bytes(dir, "원본.pdf", &[c])
                        .unwrap()
                        .atomic_unique_save()
                        .unwrap()
                })
            })
            .collect();
        workers
            .into_iter()
            .map(|worker| worker.join().unwrap())
            .collect::<Vec<PathBuf>>()
    });
    assert!(outputs.contains(&dir.path().join("원본 (2).pdf")));
    assert!(outputs.contains(&dir.path().join("원본 (3).pdf")));
    assert_eq!(fs::read(path).unwrap(), b"original");
}

#[test]
fn cancellation_discards_staged_split_and_rejects_traversal() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("입력.pdf");
    fixture(&path, false);
    let mut req = request(
        ToolMode::Split,
        (1..=3).map(|n| spec(&path, n, 0)).collect(),
    );
    req.split_mode = SplitMode::Every;
    req.split_every = 1;
    let stop = AtomicBool::new(false);
    let check = || {
        if stop.load(Ordering::Acquire) {
            Err("취소".into())
        } else {
            Ok(())
        }
    };
    let result = jobs::execute(req.clone(), &check, &check, &|percent, _| {
        if percent > 30 {
            stop.store(true, Ordering::Release);
        }
    });
    assert!(result.cancelled);
    assert!(!result.ok);
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    req.output_file_name = "../escape.pdf".into();
    let result = jobs::execute(req, &|| Ok(()), &|| Ok(()), &|_, _| {});
    assert!(!result.ok);
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[cfg(windows)]
#[test]
fn winrt_jpeg_thumbnail_png_lightbox_dpi_rotation_and_multi_export() {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let dir = tempdir().unwrap();
    let path = dir.path().join("렌더링.pdf");
    fixture(&path, false);
    let p = path.to_str().unwrap();
    let req = RenderPageRequest {
        path: p.into(),
        page_number: 1,
        max_width_px: 400,
        password: None,
    };
    for (width, format) in [
        (400, image::ImageFormat::Jpeg),
        (900, image::ImageFormat::Png),
    ] {
        let preview = renderer::preview(RenderPageRequest {
            max_width_px: width,
            ..req.clone()
        })
        .unwrap();
        let mime = format!("data:{};base64,", format.to_mime_type());
        let bytes = STANDARD
            .decode(preview.data_url.strip_prefix(&mime).unwrap())
            .unwrap();
        assert_eq!(image::guess_format(&bytes).unwrap(), format);
        assert_eq!(
            (preview.width_px, preview.height_px),
            (width, width * 3 / 2)
        );
    }
    let compare = renderer::compare(CompressCompareRequest {
        path: p.into(),
        page_number: 1,
        preset: CompressPreset::Ultra,
        text_policy: TextPolicy::Preserve,
        target_bytes: None,
        max_width_px: None,
        password: None,
    })
    .unwrap();
    assert!(compare.after_data_url.starts_with("data:image/png;base64,"));
    let mut save = request(
        ToolMode::Compress,
        vec![spec(&path, 1, 90), spec(&path, 2, 0), spec(&path, 3, 180)],
    );
    save.candidate_id = compare.candidate_id;
    let bytes = fs::read(&path).unwrap();
    let cached = crate::candidate::lookup(&save, &bytes).unwrap();
    assert_eq!(compare.actual_after_bytes, cached.bytes.len() as u64);
    assert_eq!(
        fs::read(run(save.clone()).primary_output_path).unwrap(),
        cached.bytes
    );
    save.pages.swap(1, 2);
    assert!(crate::candidate::lookup(&save, &bytes).is_none());
    save.pages.swap(1, 2);
    assert!(crate::candidate::lookup(&save, b"changed").is_none());
    renderer::release_candidates(p);
    assert!(crate::candidate::lookup(&save, &bytes).is_none());
    for (rotation, format, dpi, dimensions) in [
        (0, ImageFormat::Png, ImageDpi::Standard, (300, 450)),
        (90, ImageFormat::Jpg, ImageDpi::High, (900, 600)),
    ] {
        let exported = jobs::export_single(ExportSinglePageRequest {
            path: p.into(),
            page_number: 1,
            rotation,
            format,
            dpi,
            output_dir_policy: OutputDirPolicy::SameAsSource,
            custom_output_dir: None,
            password: None,
        })
        .unwrap();
        assert_eq!(
            image::image_dimensions(exported.output_path).unwrap(),
            dimensions
        );
    }
    let mut req = request(ToolMode::Image, vec![spec(&path, 1, 0), spec(&path, 2, 0)]);
    req.output_file_name = r"렌더링_이미지\렌더링_001.png".into();
    let out = run(req);
    assert_eq!(out.file_count, 2);
    assert_eq!(Path::new(&out.output_dir), dir.path().join("렌더링_이미지"));
    assert!(out.output_paths.iter().all(|p| Path::new(p).is_file()));
}

#[test]
fn protect_aes_roundtrip_modern_pdf_and_multiple_inputs() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("original.pdf");
    fixture(&path, false);
    let merged = run(request(
        ToolMode::Organize,
        vec![spec(&path, 1, 90), spec(&path, 3, 180)],
    ));
    let modern = Path::new(&merged.primary_output_path);
    let bytes = fs::read(modern).unwrap();
    for marker in [b"/ObjStm".as_slice(), b"/XRef"] {
        assert!(bytes.windows(marker.len()).any(|s| s == marker));
    }
    let password = "roundtrip-secret";
    let mut lock = request(
        ToolMode::Protect,
        vec![
            spec(modern, 1, 90),
            spec(modern, 2, 180),
            spec(&path, 1, 90),
        ],
    );
    lock.protect = Some(ProtectOptions {
        mode: ProtectMode::Lock,
        new_password: Some(password.into()),
    });
    assert!(!serde_json::to_string(&lock).unwrap().contains(password));
    let locked = run(lock);
    assert_eq!((locked.file_count, locked.page_count), (2, 5));
    let file = &locked.primary_output_path;
    let encrypted = Document::load(file).unwrap();
    assert!(encrypted.is_encrypted());
    assert_eq!(
        encrypted
            .get_encrypted()
            .unwrap()
            .get(b"V")
            .unwrap()
            .as_i64()
            .unwrap(),
        4
    );
    assert!(!fs::read(file).unwrap().windows(7).any(|s| s == b"/ObjStm"));
    assert_eq!(
        inspect_pdf(file.clone(), Some("bad")).status,
        DocStatus::Locked
    );
    let opened = Document::load_with_password(file, password).unwrap();
    assert_eq!(opened.get_pages().len(), 2);
    assert!(opened.extract_text(&[1]).unwrap().contains("Hello PDF"));
    #[cfg(windows)]
    {
        let _apt = renderer::Apartment::new().unwrap();
        assert!(renderer::NativePdf::open(file, None).is_err());
        let pdf = renderer::NativePdf::open(file, Some(password)).unwrap();
        assert_eq!(pdf.page_count().unwrap(), 2);
        assert!(
            !pdf.render(1, renderer::Resolution::Width(200))
                .unwrap()
                .bytes
                .is_empty()
        );
    }
    let mut unlock = request(
        ToolMode::Protect,
        locked
            .output_paths
            .iter()
            .map(|p| {
                let mut page = spec(Path::new(p), 1, 0);
                page.password = Some(password.into());
                page
            })
            .collect(),
    );
    unlock.protect = Some(ProtectOptions {
        mode: ProtectMode::Unlock,
        new_password: None,
    });
    assert!(!serde_json::to_string(&unlock).unwrap().contains(password));
    let plain = run(unlock);
    assert_eq!(plain.file_count, 2);
    for (out, n) in plain.output_paths.iter().zip([2, 3]) {
        let doc = Document::load(out).unwrap();
        assert!(!doc.is_encrypted() && !doc.trailer.has(b"Encrypt"));
        assert_eq!(doc.get_pages().len(), n);
        assert!(doc.extract_text(&[1]).unwrap().contains("Hello PDF"));
    }
    assert_eq!(fs::read(modern).unwrap(), bytes);
}

#[test]
fn flate_predictors_and_resource_names_survive() {
    use flate2::{Compression, write::ZlibEncoder};
    use std::io::Write;
    let mut doc = Document::with_version("1.7");
    let raw = vec![0; 100_000];
    let mut z = ZlibEncoder::new(Vec::new(), Compression::none());
    z.write_all(&raw).unwrap();
    let stream = doc.add_object(Stream::new(
        dictionary! {"Filter"=>"FlateDecode","DecodeParms"=>dictionary!{"Predictor"=>1}},
        z.finish().unwrap(),
    ));
    let font =
        doc.add_object(dictionary! {"Type"=>"Font","Subtype"=>"Type1","BaseFont"=>"Helvetica"});
    let root = doc.add_object(
        dictionary! {"Type"=>"Catalog","Contents"=>stream,"Font"=>dictionary!{"PieceInfo"=>font}},
    );
    doc.trailer.set("Root", root);
    super::compression::vector_pass(&mut doc, 1200, 60, &|| Ok(())).unwrap();
    let s = doc.get_object(stream).unwrap().as_stream().unwrap();
    assert!(s.content.len() < raw.len() / 10);
    assert!(s.dict.has(b"DecodeParms"));
    assert_eq!(s.decompressed_content().unwrap(), raw);
    assert!(doc.objects.contains_key(&font));
}

#[test]
fn legacy_request_defaults_and_headless_collision() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("first.pdf");
    fixture(&path, false);
    let bytes = fs::read(&path).unwrap();
    let first = jobs::headless_compress(path.to_str().unwrap()).unwrap();
    let second = jobs::headless_compress(path.to_str().unwrap()).unwrap();
    assert_eq!(first.file_name().unwrap(), "first_압축.pdf");
    assert_eq!(second.file_name().unwrap(), "first_압축 (2).pdf");
    assert!(
        Document::load(second)
            .unwrap()
            .extract_text(&[1])
            .unwrap()
            .contains("Hello PDF")
    );
    assert_eq!(fs::read(path).unwrap(), bytes);
    let mut legacy = serde_json::to_value(request(ToolMode::Merge, vec![])).unwrap();
    for key in [
        "textPolicy",
        "targetBytes",
        "candidateId",
        "protect",
        "imagePageFit",
    ] {
        legacy.as_object_mut().unwrap().remove(key);
    }
    let req: ExecuteJobRequest = serde_json::from_value(legacy).unwrap();
    assert_eq!(req.image_page_fit, ImagePageFit::A4);
    assert_eq!(req.text_policy, TextPolicy::Preserve);
}

#[test]
fn unicode_password_aes256_authenticates_before_render() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("input.pdf");
    fixture(&path, false);
    let secret = "테스트 비밀번호";
    let mut lock = request(ToolMode::Protect, vec![spec(&path, 1, 90)]);
    lock.protect = Some(ProtectOptions {
        mode: ProtectMode::Lock,
        new_password: Some(secret.into()),
    });
    let file = run(lock).primary_output_path;
    assert_eq!(inspect_pdf(file.clone(), None).status, DocStatus::Locked);
    let doc = Document::load_with_password(&file, secret).unwrap();
    assert!(doc.extract_text(&[1]).unwrap().contains("Hello PDF"));
    #[cfg(windows)]
    {
        let _apt = renderer::Apartment::new().unwrap();
        assert!(renderer::NativePdf::open(&file, Some("incorrect")).is_err());
        let pdf = renderer::NativePdf::open(&file, Some(secret)).unwrap();
        assert_eq!(pdf.page_count().unwrap(), 3);
        pdf.render(1, renderer::Resolution::Width(240)).unwrap();
    }
}

#[test]
fn image_magic_orientation_transparency_and_export() {
    let dir = tempdir().unwrap();
    let rgb = image::RgbImage::from_pixel(32, 16, image::Rgb([15, 20, 25]));
    let jpeg = crate::compression::jpeg_bytes(&rgb, 95, None).unwrap();
    // APP1 EXIF: little-endian TIFF IFD with Orientation = 6 (90 degrees).
    let mut bytes = jpeg[..2].to_vec();
    bytes.extend_from_slice(b"\xff\xe1\x00\x22Exif\0\0II\x2a\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0");
    bytes.extend_from_slice(&jpeg[2..]);
    let path = dir.path().join("photo.pdf");
    fs::write(&path, bytes).unwrap();
    let info = inspect_pdf(path.to_string_lossy().into_owned(), None);
    assert_eq!(
        (info.status, info.source_type, info.pages),
        (DocStatus::Ok, SourceType::Image, 1)
    );
    let meta = &info.page_meta[0];
    assert_eq!(
        (meta.width_pt, meta.height_pt, meta.rotation),
        (12., 24., 0)
    );
    let mut req = request(ToolMode::Image, vec![spec(&path, 1, 90)]);
    req.image_page_fit = ImagePageFit::Original;
    req.output_file_name = "oriented.png".into();
    let out = run(req);
    assert_eq!(
        image::image_dimensions(out.primary_output_path).unwrap(),
        (50, 25)
    );
    for ext in ["png", "webp"] {
        let file = dir.path().join(format!("transparent.{ext}"));
        image::RgbaImage::from_pixel(4, 2, image::Rgba([0, 0, 0, 0]))
            .save(&file)
            .unwrap();
        let img = crate::picture::read(file.to_str().unwrap()).unwrap();
        assert_eq!(img.get_pixel(0, 0).0, [255; 3]);
    }
}

#[test]
fn unsupported_filters_unchanged_flat_art_lossless() {
    let mut doc = Document::with_version("1.7");
    let data = [255u8, 0, 0, 0, 0, 255].repeat(128 * 64);
    let dict = dictionary! {"Type"=>"XObject","Subtype"=>"Image","BitsPerComponent"=>8,"ColorSpace"=>"DeviceRGB","Width"=>128,"Height"=>128};
    let flat = doc.add_object(Stream::new(dict.clone(), data.clone()));
    let mut ids = vec![Object::Reference(flat)];
    for filter in ["CCITTFaxDecode", "JBIG2Decode", "JPXDecode", "Unsupported"] {
        let mut unsupported = Stream::new(dict.clone(), vec![42; 4096]);
        unsupported.dict.set("Filter", filter);
        ids.push(doc.add_object(unsupported).into());
    }
    let root = doc.add_object(dictionary! {"Type"=>"Catalog","Objects"=>ids.clone()});
    doc.trailer.set("Root", root);
    crate::compression::vector_pass(&mut doc, 64, 20, &|| Ok(())).unwrap();
    let art = doc.get_object(flat).unwrap().as_stream().unwrap();
    assert_eq!(art.decompressed_content().unwrap(), data);
    for id in &ids[1..] {
        assert_eq!(
            doc.get_object(id.as_reference().unwrap())
                .unwrap()
                .as_stream()
                .unwrap()
                .content,
            vec![42; 4096]
        );
    }
}
