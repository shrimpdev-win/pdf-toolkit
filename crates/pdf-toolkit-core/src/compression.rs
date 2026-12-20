mod images;
mod lossless;
mod structure;

use crate::{
    models::*,
    pdf_engine::{Outcome, read_document},
};
use fast_image_resize::{FilterType, ResizeAlg, ResizeOptions, Resizer};
use image::{DynamicImage, RgbImage};
use jpeg_encoder::{ColorType, Encoder, PixelDensity};
use lopdf::{Document, Object, ObjectId, Stream};
use std::{collections::HashSet, thread};

impl CompressPreset {
    pub fn settings(self) -> (u32, u8) {
        match self {
            Self::High => (2200, 86),
            Self::Balanced | Self::Custom => (1600, 72),
            Self::TenMb => (1280, 58),
            Self::FiveMb => (1024, 46),
            Self::Ultra => (960, 36),
        }
    }
}

pub fn fit_rgb(input: DynamicImage, limit: u32) -> Outcome<RgbImage> {
    let rgb = input.into_rgb8();
    let (width, height) = rgb.dimensions();
    let longest = width.max(height);
    if longest <= limit {
        return Ok(rgb);
    }
    let scaled = |n| ((u64::from(n) * u64::from(limit) / u64::from(longest)) as u32).max(1);
    let mut small = RgbImage::new(scaled(width), scaled(height));
    let opts = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::CatmullRom));
    Resizer::new()
        .resize(&rgb, &mut small, &opts)
        .map_err(|e| {
            crate::i18n::tr_fmt!(
                "이미지 축소 실패: {e}",
                "Failed to downscale the image: {e}"
            )
        })?;
    Ok(small)
}

pub fn jpeg_bytes(img: &RgbImage, quality: u8, dpi: Option<u16>) -> Outcome<Vec<u8>> {
    let mut dest = Vec::new();
    let mut enc = Encoder::new(&mut dest, quality);
    if let Some(n) = dpi {
        enc.set_density(PixelDensity::dpi(n));
    }
    enc.encode(
        img.as_raw(),
        img.width()
            .try_into()
            .map_err(|_| crate::i18n::tr("이미지 너비 초과", "Image width is too large"))?,
        img.height()
            .try_into()
            .map_err(|_| crate::i18n::tr("이미지 높이 초과", "Image height is too large"))?,
        ColorType::Rgb,
    )
    .map_err(|e| crate::i18n::tr_fmt!("JPEG 저장 실패: {e}", "Failed to encode JPEG: {e}"))?;
    Ok(dest)
}

// Scoped workers borrow the loaded document. The result order follows the inputs,
// independently of which worker finishes first.
pub fn parallel_map<T: Sync, R: Send>(
    items: &[T],
    f: impl Fn(&T) -> Outcome<R> + Sync,
) -> Outcome<Vec<R>> {
    map_with_workers(items, 8, f)
}

fn map_with_workers<T: Sync, R: Send>(
    items: &[T],
    cap: usize,
    f: impl Fn(&T) -> Outcome<R> + Sync,
) -> Outcome<Vec<R>> {
    let count = thread::available_parallelism()
        .map(usize::from)
        .unwrap_or(1)
        .min(cap)
        .min(items.len());
    if count <= 1 {
        return items.iter().map(f).collect();
    }
    thread::scope(|scope| {
        let mut handles = Vec::new();
        let chunk_size = items.len().div_ceil(count);
        for chunk in items.chunks(chunk_size) {
            let work = &f;
            handles.push(scope.spawn(move || chunk.iter().map(work).collect::<Outcome<Vec<_>>>()));
        }
        let mut results = Vec::with_capacity(items.len());
        for handle in handles {
            results.extend(handle.join().map_err(|_| {
                crate::i18n::tr(
                    "PDF 처리 스레드가 종료되었습니다.",
                    "A PDF processing thread stopped unexpectedly.",
                )
            })??);
        }
        Ok(results)
    })
}

fn image_stream(doc: &Document, s: &Stream) -> bool {
    s.dict
        .get(b"Subtype")
        .ok()
        .and_then(|o| doc.dereference(o).ok())
        .and_then(|(_, o)| o.as_name().ok())
        == Some(b"Image")
}

fn mask_ids(doc: &Document) -> HashSet<ObjectId> {
    doc.objects
        .values()
        .filter_map(|o| o.as_stream().ok())
        .flat_map(|s| {
            [b"SMask".as_slice(), b"Mask"]
                .into_iter()
                .filter_map(|key| doc.dereference(s.dict.get(key).ok()?).ok()?.0)
        })
        .collect()
}

fn candidates<'a>(doc: &'a Document, aliases: &images::Aliases<'a>) -> Vec<(ObjectId, &'a Stream)> {
    let masks = mask_ids(doc);
    doc.objects
        .iter()
        .filter_map(|(&id, o)| {
            let s = o.as_stream().ok()?;
            (!masks.contains(&id) && image_stream(doc, s) && images::eligible(doc, aliases, s))
                .then_some((id, s))
        })
        .collect()
}

pub fn vector_pass(
    doc: &mut Document,
    limit: u32,
    quality: u8,
    check: &(dyn Fn() -> Outcome<()> + Sync),
) -> Outcome<()> {
    lossless_pass(doc, check)?;
    recompress_images(doc, limit, quality, check)
}

pub(crate) fn lossless_pass(doc: &mut Document, check: &dyn Fn() -> Outcome<()>) -> Outcome<()> {
    check()?;
    structure::strip_and_deduplicate(doc, check)?;
    lossless::recompress(doc, check)?;
    doc.prune_objects();
    check()
}

pub(crate) fn recompress_images(
    doc: &mut Document,
    limit: u32,
    quality: u8,
    check: &(dyn Fn() -> Outcome<()> + Sync),
) -> Outcome<()> {
    let aliases = images::Aliases::new(doc);
    let candidates = candidates(doc, &aliases);
    let largest_pixels = candidates
        .iter()
        .filter_map(|(_, s)| {
            let dim = |k: &[u8]| {
                u64::try_from(doc.dereference(s.dict.get(k).ok()?).ok()?.1.as_i64().ok()?).ok()
            };
            dim(b"Width")?.checked_mul(dim(b"Height")?)
        })
        .max()
        .unwrap_or(1)
        .max(1);
    // Large scans may require several full decoded buffers per worker.
    let workers = (512 * 1024 * 1024 / largest_pixels.saturating_mul(16)).clamp(1, 8) as usize;
    let replacements = map_with_workers(&candidates, workers, |&(id, stream)| {
        check()?;
        Ok((
            id,
            images::replacement(doc, &aliases, stream, limit, quality, check)?,
        ))
    })?;
    for (id, replacement) in replacements {
        check()?;
        if let Some(mut r) = replacement {
            if let Some(mask) = r.mask {
                r.image.dict.set("SMask", doc.add_object(mask));
            }
            doc.objects.insert(id, Object::Stream(r.image));
        }
    }
    doc.prune_objects();
    check()
}

fn stream_bytes(doc: &Document) -> u64 {
    doc.objects
        .values()
        .filter_map(|o| o.as_stream().ok())
        .filter(|s| !s.dict.has_type(b"ObjStm") && !s.dict.has_type(b"XRef"))
        .map(|s| s.content.len() as u64)
        .sum()
}

// Estimate each document separately. A noisy scan in one file must not determine
// the projected savings in another file containing mostly text or tiny logos.
pub fn estimate(
    req: EstimateCompressionRequest,
    check: &(dyn Fn() -> Outcome<()> + Sync),
) -> Outcome<EstimateCompressionResult> {
    let (limit, quality) = req.preset.settings();
    let mut total = 0u64;
    let mut total_images = 0u64;
    let mut total_bloat = 0u64;
    let mut total_saved = 0u64;
    let mut samples = 0usize;
    let mut seen = HashSet::new();
    for input in &req.docs {
        check()?;
        if !seen.insert(&input.path) {
            continue;
        }
        let size = std::fs::metadata(&input.path)
            .map_err(|e| {
                crate::i18n::tr_fmt!(
                    "원본 PDF 크기를 읽을 수 없습니다: {e}",
                    "Could not read the source PDF size: {e}"
                )
            })?
            .len();
        let mut doc = read_document(&input.path, input.password.as_deref())?;
        check()?;
        let before_streams = stream_bytes(&doc);
        let image_bytes = doc
            .objects
            .values()
            .filter_map(|o| o.as_stream().ok())
            .filter(|s| image_stream(&doc, s))
            .map(|s| s.content.len() as u64)
            .sum::<u64>()
            .min(size);
        structure::strip_and_deduplicate(&mut doc, check)?;
        check()?;
        let bloat = before_streams.saturating_sub(stream_bytes(&doc)).min(size);
        let aliases = images::Aliases::new(&doc);
        let mut images = candidates(&doc, &aliases);
        images.sort_unstable_by_key(|(id, s)| (std::cmp::Reverse(s.content.len()), *id));
        let eligible_bytes = images
            .iter()
            .map(|(_, s)| s.content.len() as u64)
            .sum::<u64>()
            .min(size - bloat);
        let mut sample_input = 0u64;
        let mut sample_saved = 0u64;
        for (_, s) in images.into_iter().take(2) {
            check()?;
            samples += 1;
            sample_input += s.content.len() as u64;
            if let Some(r) = images::replacement(&doc, &aliases, s, limit, quality, check)? {
                let encoded =
                    r.image.content.len() + r.mask.as_ref().map_or(0, |m| m.content.len());
                sample_saved += s.content.len().saturating_sub(encoded) as u64;
            }
        }
        let image_saving = (u128::from(eligible_bytes) * u128::from(sample_saved)
            / u128::from(sample_input.max(1))) as u64;
        total += size;
        total_bloat += bloat;
        total_images += image_bytes;
        total_saved += (bloat + image_saving).min(size);
    }
    let pct = |bytes: u64| {
        if total == 0 {
            0
        } else {
            ((u128::from(bytes) * 100 + u128::from(total) / 2) / u128::from(total)).min(100) as u8
        }
    };
    let image_share_pct = pct(total_images);
    let saved_pct = pct(total_saved);
    let low_potential = total < 128_000
        || (u128::from(total_images) * 100 < u128::from(total) * 15
            && u128::from(total_bloat) * 100 < u128::from(total) * 5)
        || saved_pct < 5;
    let note = if total == 0 {
        crate::i18n::tr("추정할 PDF가 없습니다.", "There is no PDF to estimate.").to_owned()
    } else if total < 128_000 {
        crate::i18n::tr(
            "이미 작은 PDF입니다. 추가로 줄일 수 있는 용량이 제한적입니다.",
            "This PDF is already small, so there is little room to reduce it further.",
        )
        .into()
    } else if samples == 0 && low_potential {
        crate::i18n::tr(
            "재압축할 이미지가 거의 없습니다. 텍스트·벡터 또는 기존 압축 데이터가 대부분입니다.",
            "There are almost no images to recompress. Most of the content is text, vectors, or already-compressed data.",
        )
        .into()
    } else {
        crate::i18n::tr_fmt!(
            "이미지 {samples}개 표본과 제거 가능한 중복·편집 데이터를 분석했습니다. 실제 저장 용량은 페이지 선택 및 목표 용량 처리에 따라 달라집니다.",
            "Analyzed {samples} sample image(s) and removable duplicate or editing data. The actual saved size depends on page selection and target-size processing."
        )
    };
    check()?;
    Ok(EstimateCompressionResult {
        before_bytes: total,
        estimated_after_bytes: total - total_saved,
        saved_pct,
        image_share_pct,
        low_potential,
        note,
    })
}
