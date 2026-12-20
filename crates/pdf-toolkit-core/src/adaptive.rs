use crate::{
    compression::{jpeg_bytes, lossless_pass, recompress_images},
    models::{CompressPreset, TextPolicy},
    pdf_engine::Outcome,
    renderer::{Apartment, NativePdf, Resolution, oriented},
};
use lopdf::{Document, Object, Stream, dictionary};
use std::io::Write;

type Check<'a> = &'a (dyn Fn() -> Outcome<()> + Sync);

pub(crate) fn serialize(doc: &mut Document) -> Outcome<Vec<u8>> {
    let mut bytes = Vec::new();
    let options = lopdf::SaveOptions::builder()
        .use_object_streams(true)
        .use_xref_streams(true)
        .build();
    let previous = doc.reference_table.cross_reference_type;
    if doc.save_with_options(&mut bytes, options).is_ok() {
        return Ok(bytes);
    }
    bytes.clear();
    doc.reference_table.cross_reference_type = previous;
    doc.save_to(&mut bytes).map_err(|e| {
        crate::i18n::tr_fmt!(
            "압축 PDF 기록 실패: {e}",
            "Failed to write the compressed PDF: {e}"
        )
    })?;
    Ok(bytes)
}

pub struct CompressedPdf {
    pub bytes: Vec<u8>,
    pub rasterized: bool,
    pub target_missed: bool,
    pub unchanged_kept: bool,
}

pub fn compressed_bytes(
    doc: &mut Document,
    preset: CompressPreset,
    policy: TextPolicy,
    custom: Option<u64>,
    original: Option<Vec<u8>>,
    check: Check<'_>,
) -> Outcome<CompressedPdf> {
    let target = match preset {
        CompressPreset::FiveMb => Some(5_000_000),
        CompressPreset::TenMb => Some(10_000_000),
        CompressPreset::Custom => Some(
            custom
                .and_then(|n| usize::try_from(n).ok())
                .filter(|n| *n > 0)
                .ok_or(crate::i18n::tr(
                    "목표 용량을 입력해 주세요.",
                    "Enter a positive target size.",
                ))?,
        ),
        _ => None,
    };
    check()?;
    lossless_pass(doc, check)?;
    let lossless = serialize(doc)?;
    let smaller_original = original.filter(|data| data.len() <= lossless.len());
    let mut best = CompressedPdf {
        unchanged_kept: smaller_original.is_some(),
        bytes: smaller_original.unwrap_or(lossless),
        rasterized: false,
        target_missed: false,
    };
    let (limit, quality) = preset.settings();
    for attempt in 0..2 {
        let (limit, quality) = if attempt == 0 {
            (limit, quality)
        } else {
            let Some(goal) = target.filter(|&goal| best.bytes.len() > goal) else {
                break;
            };
            let scale = (goal as f64 / best.bytes.len() as f64).sqrt().min(0.92);
            (
                ((limit as f64 * scale).round() as u32).max(144),
                ((quality as f64 * scale).round() as u8).clamp(20, quality - 1),
            )
        };
        recompress_images(doc, limit, quality, check)?;
        check()?;
        let bytes = serialize(doc)?;
        if bytes.len() < best.bytes.len() {
            best.bytes = bytes;
            best.unchanged_kept = false;
        }
    }
    if let Some(goal) = target
        && best.bytes.len() > goal
    {
        if policy == TextPolicy::AllowRaster {
            let raster = raster_candidates(&best.bytes, goal, check);
            check()?;
            if let Ok(Some(bytes)) = raster {
                best.bytes = bytes;
                best.rasterized = true;
                best.unchanged_kept = false;
            }
        }
        best.target_missed = best.bytes.len() > goal;
    }
    Ok(best)
}

#[cfg(test)]
pub fn compress_pdf_document(
    doc: &mut Document,
    preset: CompressPreset,
    check: Check<'_>,
) -> Outcome<()> {
    let compressed = compressed_bytes(doc, preset, TextPolicy::Preserve, None, None, check)?;
    *doc = Document::load_mem(&compressed.bytes).map_err(|e| e.to_string())?;
    Ok(())
}

fn raster_candidates(bytes: &[u8], target: usize, check: Check<'_>) -> Outcome<Option<Vec<u8>>> {
    const BUDGETS: &[(u16, u8)] = &[(140, 64), (110, 56), (88, 48), (72, 42)];
    let wanted_dpi = 140.0 * (target as f64 / bytes.len() as f64).sqrt();
    let start = BUDGETS
        .iter()
        .position(|&(dpi, _)| f64::from(dpi) <= wanted_dpi * 1.10)
        .unwrap_or(BUDGETS.len() - 1);
    let budgets = &BUDGETS[start..];
    let mut tmp = tempfile::Builder::new()
        .suffix(".pdf")
        .tempfile()
        .map_err(|e| e.to_string())?;
    tmp.write_all(bytes)
        .and_then(|()| tmp.flush())
        .map_err(|e| e.to_string())?;
    let path = tmp.into_temp_path();
    let _apartment = Apartment::new()?;
    let pdf = NativePdf::open(
        path.to_str().ok_or_else(|| {
            crate::i18n::tr(
                "임시 PDF 경로를 읽을 수 없습니다.",
                "Could not read the temporary PDF path.",
            )
        })?,
        None,
    )?;
    let mut ceiling = bytes.len();
    let mut best = None;
    for &(dpi, quality) in budgets {
        check()?;
        let candidate = match raster_pdf(&pdf, dpi, quality, ceiling, check) {
            Ok(Some(candidate)) => candidate,
            Ok(None) => continue,
            Err(_) => {
                check()?;
                continue;
            }
        };
        let fits = candidate.len() <= target;
        // Avoid losing selectable text for a negligible size difference.
        if candidate.len() < ceiling
            && (fits || candidate.len() as f64 <= bytes.len() as f64 * 0.98)
        {
            ceiling = candidate.len();
            best = Some(candidate);
            if fits {
                break;
            }
        }
    }
    Ok(best)
}

fn raster_pdf(
    pdf: &NativePdf,
    dpi: u16,
    quality: u8,
    ceiling: usize,
    check: Check<'_>,
) -> Outcome<Option<Vec<u8>>> {
    let mut out = Document::with_version("1.7");
    let parent = out.new_object_id();
    let count = pdf.page_count()?;
    if count == 0 {
        return Err(crate::i18n::tr(
            "래스터 변환할 페이지가 없습니다.",
            "There are no pages to rasterize.",
        )
        .into());
    }
    let mut kids = Vec::with_capacity(count as usize);
    let mut payload = 0usize;
    use rayon::prelude::*;
    for batch in (1..=count).collect::<Vec<_>>().chunks(3) {
        let images = batch
            .par_iter()
            .map(|&number| {
                check()?;
                let _apartment = Apartment::new()?;
                let page = pdf.render(number, Resolution::Dpi(dpi))?;
                check()?;
                let rgb = oriented(&page.bytes, -page.rotation)?.into_rgb8();
                let jpeg = jpeg_bytes(&rgb, quality, Some(dpi))?;
                check()?;
                Ok((page.visible_size_pt, page.rotation, rgb.dimensions(), jpeg))
            })
            .collect::<Outcome<Vec<_>>>()?;
        for (size, rotation, (width, height), jpeg) in images {
            payload = payload.saturating_add(jpeg.len());
            if payload >= ceiling {
                return Ok(None);
            }
            let image = out.add_object(Stream::new(
                dictionary! {
                    "Type" => "XObject", "Subtype" => "Image", "Width" => i64::from(width),
                    "Height" => i64::from(height), "ColorSpace" => "DeviceRGB",
                    "BitsPerComponent" => 8, "Filter" => "DCTDecode",
                },
                jpeg,
            ));
            let (mut w, mut h) = size;
            if rotation.rem_euclid(180) != 0 {
                std::mem::swap(&mut w, &mut h);
            }
            let content = out.add_object(Stream::new(
                dictionary! {},
                format!("q {w:.6} 0 0 {h:.6} 0 0 cm /Im Do Q").into_bytes(),
            ));
            let id = out.add_object(dictionary! {
                "Type" => "Page", "Parent" => parent, "Rotate" => rotation,
                "MediaBox" => vec![0.into(), 0.into(), w.into(), h.into()],
                "Resources" => dictionary! { "XObject" => dictionary! { "Im" => image } },
                "Contents" => content,
            });
            kids.push(Object::Reference(id));
        }
    }
    out.objects.insert(
        parent,
        dictionary! { "Type" => "Pages", "Count" => i64::from(count), "Kids" => kids }.into(),
    );
    let root = out.add_object(dictionary! { "Type" => "Catalog", "Pages" => parent });
    out.trailer.set("Root", root);
    check()?;
    Ok(Some(serialize(&mut out)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unchanged_compact_input_keeps_exact_bytes_and_edited_rotation_survives() {
        use crate::models::ToolMode;
        use crate::tests::{request, run, spec};
        use std::fs;

        // A valid compact ASCII PDF with shorter object syntax than a lopdf rewrite.
        let mut compact = b"%PDF-1.4\n".to_vec();
        let mut offsets = Vec::new();
        for object in [
            "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n",
            "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n",
            "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]/Resources<<>>>>endobj\n",
        ] {
            offsets.push(compact.len());
            compact.extend_from_slice(object.as_bytes());
        }
        let xref = compact.len();
        compact.extend_from_slice(b"xref\n0 4\n0000000000 65535 f \n");
        for offset in offsets {
            writeln!(compact, "{offset:010} 00000 n ").unwrap();
        }
        write!(
            compact,
            "trailer<</Size 4/Root 1 0 R>>\nstartxref\n{xref}\n%%EOF"
        )
        .unwrap();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("compact.pdf");
        fs::write(&path, &compact).unwrap();
        let mut req = request(ToolMode::Compress, vec![spec(&path, 1, 0)]);
        req.compress_preset = CompressPreset::Balanced;
        let unchanged = run(req.clone());
        assert!(!unchanged.rasterized);
        assert_eq!(fs::read(unchanged.primary_output_path).unwrap(), compact);

        req.pages[0].rotation = 90;
        let edited = run(req);
        let result = Document::load(edited.primary_output_path).unwrap();
        let page = result.get_pages()[&1];
        assert_eq!(
            result
                .get_dictionary(page)
                .unwrap()
                .get(b"Rotate")
                .unwrap()
                .as_i64()
                .unwrap(),
            90
        );
        assert_eq!(fs::read(path).unwrap(), compact);
    }

    #[cfg(windows)]
    #[test]
    fn raster_fallback_fits_budget_and_preserves_visible_rotation_and_size() {
        use crate::{
            models::ToolMode,
            tests::{request, run, spec},
        };
        let mut source = Document::with_version("1.7");
        let pages = source.new_object_id();
        // Incompressible bilevel print stencil: the vector passes must preserve
        // its one-bit samples. The red stripe lets us verify the raster orientation.
        let (w, h) = (6528, 6600);
        let mut seed = 0x4587_2341u32;
        let samples: Vec<_> = (0..w * h / 8)
            .map(|_| {
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                seed as u8
            })
            .collect();
        let mask = source.add_object(Stream::new(
            dictionary! {
                "Type"=>"XObject","Subtype"=>"Image","Width"=>w,"Height"=>h,
                "ImageMask"=>true,"BitsPerComponent"=>1,
            },
            samples,
        ));
        let content = source.add_object(Stream::new(
            dictionary! {},
            b"q 144 0 0 216 0 0 cm /Stencil Do Q 1 0 0 rg 0 0 36 216 re f".to_vec(),
        ));
        let page = source.add_object(dictionary! {
            "Type"=>"Page","Parent"=>pages,"Rotate"=>90,
            "MediaBox"=>vec![0.into(), 0.into(), 144.into(), 216.into()],
            "Resources"=>dictionary!{"XObject"=>dictionary!{"Stencil"=>mask}},
            "Contents"=>content,
        });
        source.objects.insert(
            pages,
            dictionary! {"Type"=>"Pages","Count"=>1,"Kids"=>vec![page.into()]}.into(),
        );
        let catalog = source.add_object(dictionary! {"Type"=>"Catalog","Pages"=>pages});
        source.trailer.set("Root", catalog);
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("stencil.pdf");
        source.save(&path).unwrap();
        let mut req = request(ToolMode::Compress, vec![spec(&path, 1, 90)]);
        req.compress_preset = CompressPreset::FiveMb;
        let kept = run(req.clone());
        assert!(kept.target_missed && kept.preserved_text && !kept.rasterized);
        req.text_policy = TextPolicy::AllowRaster;
        let result = run(req);
        assert!(result.rasterized);
        let before = result.before_bytes;
        let after = result.after_bytes;
        assert!(before > 5_000_000);
        assert!(after <= 5_000_000);
        println!("5MB raster fallback: {before} -> {after} bytes");
        let output = Document::load(result.primary_output_path).unwrap();
        let pages = output.get_pages();
        assert_eq!(pages.len(), 1);
        let page = output.get_dictionary(pages[&1]).unwrap();
        assert_eq!(page.get(b"Rotate").unwrap().as_i64().unwrap(), 90);
        let media = page.get(b"MediaBox").unwrap().as_array().unwrap();
        assert_eq!(
            (media[2].as_float().unwrap(), media[3].as_float().unwrap()),
            (144., 216.)
        );
        let bitmap = output
            .objects
            .values()
            .filter_map(|o| o.as_stream().ok())
            .find(|s| s.filters().is_ok_and(|v| v == [b"DCTDecode"]))
            .unwrap();
        let rgb = image::load_from_memory(&bitmap.content)
            .unwrap()
            .into_rgb8();
        let rgb_at_stripe = rgb.get_pixel(rgb.width() / 8, rgb.height() / 2);
        assert!(
            rgb_at_stripe[0] > 180 && rgb_at_stripe[1] < 90 && rgb_at_stripe[2] < 90,
            "stripe color: {rgb_at_stripe:?}"
        );
    }
}
