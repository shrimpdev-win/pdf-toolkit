use crate::{
    adaptive::{CompressedPdf, compressed_bytes, serialize},
    models::*,
    pdf_engine::{Outcome, Source},
    picture,
    renderer::{Apartment, NativePdf, Resolution, data_url},
};
use lru::LruCache;
use sha2::{Digest, Sha256};
use std::{
    io::Write,
    num::NonZeroUsize,
    sync::{Arc, LazyLock, Mutex},
    time::{Duration, Instant},
};

struct Candidate {
    path: String,
    digest: [u8; 32],
    password: Option<[u8; 32]>,
    preset: CompressPreset,
    policy: TextPolicy,
    target: Option<u64>,
    image: bool,
    rotations: Vec<i32>,
    created: Instant,
    result: Arc<CompressedPdf>,
}

const TTL: Duration = Duration::from_secs(600);
static CACHE: LazyLock<Mutex<LruCache<String, Candidate>>> =
    LazyLock::new(|| Mutex::new(LruCache::new(NonZeroUsize::new(6).unwrap())));

fn password_hash(password: Option<&str>) -> Option<[u8; 32]> {
    password.map(|p| Sha256::digest(p).into())
}

pub fn lookup(req: &ExecuteJobRequest, bytes: &[u8]) -> Option<Arc<CompressedPdf>> {
    let id = req.candidate_id.as_ref()?;
    let first = req.pages.first()?;
    let digest: [u8; 32] = Sha256::digest(bytes).into();
    let mut cache = CACHE.lock().ok()?;
    let entry = cache.get(id)?;
    if entry.created.elapsed() > TTL {
        cache.pop(id);
        return None;
    }
    (entry.path == first.doc_path
        && entry.digest == digest
        && entry.password == password_hash(first.password.as_deref())
        && entry.preset == req.compress_preset
        && entry.policy == req.text_policy
        && entry.target == req.target_bytes
        && (!entry.image || req.image_page_fit == ImagePageFit::A4)
        && entry.rotations.len() == req.pages.len()
        && req
            .pages
            .iter()
            .zip(&entry.rotations)
            .enumerate()
            .all(|(i, (p, r))| {
                p.doc_path == entry.path
                    && p.page_number as usize == i + 1
                    && p.rotation.rem_euclid(360) == *r
            }))
    .then(|| entry.result.clone())
}

fn render(bytes: &[u8], password: Option<&str>, page: u32, width: u32) -> Outcome<String> {
    let mut tmp = tempfile::Builder::new()
        .suffix(".pdf")
        .tempfile()
        .map_err(|e| e.to_string())?;
    tmp.write_all(bytes)
        .and_then(|()| tmp.flush())
        .map_err(|e| e.to_string())?;
    let path = tmp.into_temp_path();
    let pdf = NativePdf::open(path.to_str().ok_or("Invalid temporary path")?, password)?;
    let bitmap = pdf.render(page, Resolution::Width(width))?;
    Ok(data_url("png", &bitmap.bytes))
}

pub fn compare(req: CompressCompareRequest) -> Outcome<CompressCompareResult> {
    let _apartment = Apartment::new()?;
    let width = req.max_width_px.unwrap_or(1200).clamp(1, 2400);
    let bytes = std::fs::read(&req.path).map_err(|e| e.to_string())?;
    let before_bytes = bytes.len() as u64;
    let digest = Sha256::digest(&bytes).into();
    let password = req.password.as_deref();
    let image = picture::is_image(&req.path);
    // Zoom and page changes only require a new rendering of the same PDF.
    let cached = {
        let mut cache = CACHE.lock().map_err(|_| "Candidate cache unavailable")?;
        let id = cache
            .iter()
            .find(|(_, e)| {
                e.created.elapsed() <= TTL
                    && e.digest == digest
                    && e.path == req.path
                    && e.password == password_hash(password)
                    && e.preset == req.preset
                    && e.policy == req.text_policy
                    && e.target == req.target_bytes
                    && !e.image
            })
            .map(|(id, _)| id.clone());
        id.and_then(|id| cache.get(&id).map(|e| (id, e.result.clone())))
    };
    if let Some((id, result)) = cached {
        let before = render(&bytes, password, req.page_number, width)?;
        let after = render(&result.bytes, None, req.page_number, width)?;
        return Ok(comparison(id, &result, before_bytes, before, after, width));
    }
    let (mut doc, original, rotations, before_data_url) = if image {
        let mut doc = picture::document(picture::decode(&bytes)?, ImagePageFit::A4);
        let preview = render(&serialize(&mut doc)?, None, req.page_number, width)?;
        (doc, None, vec![0], preview)
    } else {
        let source = Source::from_bytes(&bytes, password)?;
        let rotations = (1..=source.page_count() as u32)
            .map(|n| source.page_rotation(n).unwrap_or_default())
            .collect();
        let preview = render(&bytes, password, req.page_number, width)?;
        let original = (!source.was_encrypted()).then_some(bytes);
        (source.into_document(), original, rotations, preview)
    };
    let result = Arc::new(compressed_bytes(
        &mut doc,
        req.preset,
        req.text_policy,
        req.target_bytes,
        original,
        &|| Ok(()),
    )?);
    let after_data_url = render(&result.bytes, None, req.page_number, width)?;
    let id = uuid::Uuid::new_v4().to_string();
    CACHE
        .lock()
        .map_err(|_| "Candidate cache unavailable")?
        .put(
            id.clone(),
            Candidate {
                path: req.path,
                digest,
                password: password_hash(password),
                preset: req.preset,
                policy: req.text_policy,
                target: req.target_bytes,
                image,
                rotations,
                created: Instant::now(),
                result: result.clone(),
            },
        );
    Ok(comparison(
        id,
        &result,
        before_bytes,
        before_data_url,
        after_data_url,
        width,
    ))
}

fn comparison(
    id: String,
    result: &CompressedPdf,
    before_bytes: u64,
    before_data_url: String,
    after_data_url: String,
    width: u32,
) -> CompressCompareResult {
    let size = result.bytes.len() as u64;
    CompressCompareResult {
        before_data_url,
        after_data_url,
        before_bytes,
        estimated_after_bytes: size,
        actual_after_bytes: size,
        dpi_label: format!("{width} px"),
        candidate_id: Some(id),
        rasterized: result.rasterized,
        target_missed: result.target_missed,
        unchanged_kept: result.unchanged_kept,
    }
}

pub fn release_candidates(path: &str) {
    if let Ok(mut cache) = CACHE.lock() {
        let keys: Vec<_> = cache
            .iter()
            .filter(|(_, entry)| entry.path == path)
            .map(|(k, _)| k.clone())
            .collect();
        for k in keys {
            cache.pop(&k);
        }
    }
}
