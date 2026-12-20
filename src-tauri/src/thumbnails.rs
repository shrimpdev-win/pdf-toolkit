use crate::{
    models::*,
    pdf_engine::Outcome,
    renderer::{self, Apartment, NativePdf, Resolution},
};
use lru::LruCache;
use pdf_toolkit_core::{compression::jpeg_bytes, picture};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    num::NonZeroUsize,
    sync::{Arc, LazyLock, Mutex, OnceLock},
    time::SystemTime,
};
use tauri::http::{Response, Uri};

struct Source {
    path: String,
    password: Option<String>,
}
#[derive(Clone, Hash, Eq, PartialEq)]
struct Key {
    path: String,
    modified: SystemTime,
    size: u64,
    password: Option<[u8; 32]>,
}

static SOURCES: LazyLock<Mutex<HashMap<String, Arc<Source>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
type HandleSlot = Arc<OnceLock<Outcome<Arc<NativePdf>>>>;
static HANDLES: LazyLock<Mutex<LruCache<Key, HandleSlot>>> =
    LazyLock::new(|| Mutex::new(LruCache::new(NonZeroUsize::new(8).unwrap())));

fn handle(req: &RenderPageRequest) -> Outcome<Arc<NativePdf>> {
    let meta = std::fs::metadata(&req.path).map_err(|e| e.to_string())?;
    let key = Key {
        path: req.path.clone(),
        modified: meta.modified().map_err(|e| e.to_string())?,
        size: meta.len(),
        password: req.password.as_ref().map(|p| Sha256::digest(p).into()),
    };
    // Share a single in-flight open for this document. Other documents
    // and token releases don't wait for WinRT while holding the LRU lock.
    let slot = {
        let mut cache = HANDLES.lock().map_err(|_| "Cache unavailable")?;
        cache
            .get_or_insert(key.clone(), HandleSlot::default)
            .clone()
    };
    let result = slot
        .get_or_init(|| NativePdf::open(&req.path, req.password.as_deref()).map(Arc::new))
        .clone();
    if result.is_err()
        && let Ok(mut cache) = HANDLES.lock()
        && cache.peek(&key).is_some_and(|s| Arc::ptr_eq(s, &slot))
    {
        cache.pop(&key);
    }
    result
}

pub fn preview(req: RenderPageRequest) -> Outcome<RenderPageResult> {
    if picture::is_image(&req.path) {
        return renderer::image_preview(&req);
    }
    let _apt = Apartment::new()?;
    renderer::preview_pdf(handle(&req)?.as_ref(), &req)
}

#[tauri::command]
pub fn register_thumb_source(
    path: String,
    password: Option<String>,
) -> Outcome<ThumbSourceRegistration> {
    if !std::path::Path::new(&path).is_file() {
        return Err(crate::i18n::tr("파일이 없습니다.", "File not found.").into());
    }
    let source_token = uuid::Uuid::new_v4().to_string();
    SOURCES
        .lock()
        .map_err(|_| "Registry unavailable")?
        .insert(source_token.clone(), Arc::new(Source { path, password }));
    Ok(ThumbSourceRegistration { source_token })
}

fn evict(path: &str) {
    if let Ok(mut cache) = HANDLES.lock() {
        let keys: Vec<_> = cache
            .iter()
            .filter(|(k, _)| k.path == path)
            .map(|(k, _)| k.clone())
            .collect();
        for k in keys {
            cache.pop(&k);
        }
    }
    pdf_toolkit_core::renderer::release_candidates(path);
}

#[tauri::command]
pub async fn release_thumb_sources(tokens: Vec<String>) {
    let _ = tauri::async_runtime::spawn_blocking(move || release(tokens)).await;
}

fn release(tokens: Vec<String>) {
    for token in tokens {
        let source = SOURCES
            .lock()
            .ok()
            .and_then(|mut sources| sources.remove(&token));
        if let Some(source) = source {
            evict(&source.path);
        }
    }
}

fn thumbnail(uri: &Uri) -> Result<Vec<u8>, u16> {
    let mut parts = uri.path().split('/');
    let (Some(""), Some("p"), Some(token), Some(page), None) = (
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
    ) else {
        return Err(400);
    };
    let page_number = page.parse::<u32>().ok().filter(|&n| n > 0).ok_or(400u16)?;
    let max_width_px = uri
        .query()
        .unwrap_or_default()
        .split('&')
        .find_map(|q| q.strip_prefix("w="))
        .map(str::parse::<u32>)
        .transpose()
        .map_err(|_| 400u16)?
        .unwrap_or(360)
        .clamp(64, 1600);
    let source = SOURCES
        .lock()
        .map_err(|_| 404u16)?
        .get(token)
        .cloned()
        .ok_or(404u16)?;
    let req = RenderPageRequest {
        path: source.path.clone(),
        password: source.password.clone(),
        page_number,
        max_width_px,
    };
    let rgb = if picture::is_image(&req.path) {
        renderer::image_bitmap(&req).map_err(|_| 400u16)?
    } else {
        let _apt = Apartment::new().map_err(|_| 400u16)?;
        let pdf = handle(&req).map_err(|_| 400u16)?;
        if !SOURCES.lock().map_err(|_| 404u16)?.contains_key(token) {
            evict(&req.path);
            return Err(404);
        }
        let page = pdf
            .render(page_number, Resolution::UnrotatedWidth(max_width_px))
            .map_err(|_| 400u16)?;
        renderer::oriented(&page.bytes, -page.rotation)
            .map_err(|_| 400u16)?
            .into_rgb8()
    };
    jpeg_bytes(&rgb, 82, None).map_err(|_| 400u16)
}

pub fn response(uri: &Uri) -> Response<Vec<u8>> {
    match thumbnail(uri) {
        Ok(bytes) => Response::builder()
            .header("Content-Type", "image/jpeg")
            .header("Cache-Control", "public, max-age=3600")
            .body(bytes),
        Err(status) => Response::builder().status(status).body(Vec::new()),
    }
    .expect("static response headers")
}

#[test]
fn raw_thumbnail_and_token_lifetime() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("image.bmp");
    let mut bmp = vec![0u8; 58];
    bmp[..2].copy_from_slice(b"BM");
    bmp[2] = 58;
    bmp[10] = 54;
    bmp[14] = 40;
    bmp[18] = 1;
    bmp[22] = 1;
    bmp[26] = 1;
    bmp[28] = 24;
    std::fs::write(&path, bmp).unwrap();
    let token = register_thumb_source(path.to_string_lossy().into_owned(), None)
        .unwrap()
        .source_token;
    let uri = |n| {
        format!("http://thumb.localhost/p/{token}/{n}?w=8")
            .parse()
            .unwrap()
    };
    let res = response(&uri(1));
    assert_eq!(res.status(), 200);
    assert_eq!(res.headers()["Content-Type"], "image/jpeg");
    assert!(res.body().starts_with(&[255, 216]));
    assert_eq!(response(&uri(2)).status(), 400);
    release(vec![token.clone()]);
    assert_eq!(response(&uri(1)).status(), 404);
}

#[cfg(windows)]
#[test]
fn pdf_handle_reuse_and_eviction() {
    use lopdf::{Document, dictionary};
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("test.pdf");
    let mut doc = Document::with_version("1.7");
    let pages = doc.new_object_id();
    let kids=(0..50).map(|_|doc.add_object(dictionary!{"Type"=>"Page","Parent"=>pages,"MediaBox"=>vec![0.into(),0.into(),144.into(),216.into()]}).into()).collect::<Vec<lopdf::Object>>();
    doc.objects.insert(
        pages,
        dictionary! {"Type"=>"Pages","Count"=>50,"Kids"=>kids}.into(),
    );
    let root = doc.add_object(dictionary! {"Type"=>"Catalog","Pages"=>pages});
    doc.trailer.set("Root", root);
    doc.save(&path).unwrap();
    let path = path.to_string_lossy().into_owned();
    let token = register_thumb_source(path.clone(), None)
        .unwrap()
        .source_token;
    let _apt = Apartment::new().unwrap();
    let req = RenderPageRequest {
        path: path.clone(),
        page_number: 1,
        max_width_px: 100,
        password: None,
    };
    let first = handle(&req).unwrap();
    for n in 1..=50 {
        let uri = format!("http://thumb.localhost/p/{token}/{n}?w=100")
            .parse()
            .unwrap();
        assert_eq!(response(&uri).status(), 200);
        assert!(Arc::ptr_eq(&first, &handle(&req).unwrap()));
    }
    release(vec![token]);
    assert!(!HANDLES.lock().unwrap().iter().any(|(k, _)| k.path == path));
}
