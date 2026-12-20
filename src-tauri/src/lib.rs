mod os_synergy;
mod thumbnails;
use models::*;
use pdf_engine::Outcome;
use pdf_toolkit_core::{
    compression, i18n, jobs, models, next_estimate_guard, pdf_engine, renderer,
};
use std::{
    collections::{HashMap, hash_map::Entry},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
};
use tauri::{AppHandle, Emitter, Manager, State};

type JobMap = Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>;
struct Registration {
    id: String,
    token: Arc<AtomicBool>,
    registry: JobMap,
}

impl Registration {
    fn check(&self) -> Outcome<()> {
        if self.token.load(Ordering::Acquire) {
            Err(crate::i18n::tr("작업이 취소되었습니다.", "The task was cancelled.").into())
        } else {
            Ok(())
        }
    }
    fn begin_commit(&self) -> Outcome<()> {
        let mut active = self.registry.lock().map_err(|_| {
            crate::i18n::tr(
                "작업 목록을 읽을 수 없습니다.",
                "Could not read the task list.",
            )
        })?;
        self.check()?;
        active.remove(&self.id);
        Ok(())
    }
}
impl Drop for Registration {
    fn drop(&mut self) {
        if let Ok(mut active) = self.registry.lock()
            && active
                .get(&self.id)
                .is_some_and(|t| Arc::ptr_eq(t, &self.token))
        {
            active.remove(&self.id);
        }
    }
}

async fn worker<T: Send + 'static>(f: impl FnOnce() -> Outcome<T> + Send + 'static) -> Outcome<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| {
        crate::i18n::tr_fmt!("로컬 작업 실행 실패: {e}", "Local task failed to run: {e}")
    })?
}

#[tauri::command]
async fn inspect_pdfs(paths: Vec<String>) -> Outcome<Vec<InspectPdfResult>> {
    worker(move || {
        compression::parallel_map(&paths, |path| {
            Ok(pdf_engine::inspect_pdf(path.clone(), None))
        })
    })
    .await
}
#[tauri::command]
async fn unlock_pdf(path: String, password: String) -> Outcome<InspectPdfResult> {
    worker(move || {
        let info = pdf_engine::inspect_pdf(path, Some(&password));
        if info.status == DocStatus::Ok {
            Ok(info)
        } else {
            Err(info.error_message.unwrap_or_else(|| {
                crate::i18n::tr("PDF를 열 수 없습니다.", "Could not open the PDF.").into()
            }))
        }
    })
    .await
}
#[tauri::command]
async fn render_page_preview(req: RenderPageRequest) -> Outcome<RenderPageResult> {
    worker(move || thumbnails::preview(req)).await
}
#[tauri::command]
async fn render_compress_compare(req: CompressCompareRequest) -> Outcome<CompressCompareResult> {
    worker(move || renderer::compare(req)).await
}
#[tauri::command]
async fn estimate_compression(
    req: EstimateCompressionRequest,
) -> Outcome<EstimateCompressionResult> {
    static GENERATION: AtomicU64 = AtomicU64::new(0);
    let check = next_estimate_guard(&GENERATION);
    worker(move || compression::estimate(req, &check)).await
}
#[tauri::command]
async fn export_single_page(req: ExportSinglePageRequest) -> Outcome<ExportSinglePageResult> {
    worker(move || jobs::export_single(req)).await
}

#[tauri::command]
async fn execute_job(
    app: AppHandle,
    registry: State<'_, JobMap>,
    req: ExecuteJobRequest,
) -> Outcome<ExecuteJobResult> {
    let registration = Registration {
        id: req.job_id.clone(),
        registry: registry.inner().clone(),
        token: Arc::new(AtomicBool::new(false)),
    };
    {
        let mut active = registry.lock().map_err(|_| {
            crate::i18n::tr(
                "작업 목록을 읽을 수 없습니다.",
                "Could not read the task list.",
            )
        })?;
        match active.entry(req.job_id.clone()) {
            Entry::Occupied(_) => {
                return Err(crate::i18n::tr(
                    "같은 작업이 이미 실행 중입니다.",
                    "The same task is already running.",
                )
                .into());
            }
            Entry::Vacant(slot) => {
                slot.insert(registration.token.clone());
            }
        }
    }
    worker(move || {
        let open = req.auto_open_folder;
        let result = jobs::execute(
            req,
            &|| registration.check(),
            &|| registration.begin_commit(),
            &|percent, step| {
                let _ = app.emit(
                    "job-progress",
                    JobProgressEvent {
                        job_id: registration.id.clone(),
                        percent,
                        current_step: step.to_owned(),
                    },
                );
            },
        );
        if open && result.ok {
            let _ = os_synergy::open_folder(&result.primary_output_path);
        }
        Ok(result)
    })
    .await
}
#[tauri::command]
fn cancel_job(job_id: String, registry: State<'_, JobMap>) -> bool {
    registry.lock().ok().is_some_and(|active| {
        if let Some(token) = active.get(&job_id) {
            token.store(true, Ordering::Release);
            true
        } else {
            false
        }
    })
}
#[tauri::command]
fn open_folder(path: String) -> Outcome<()> {
    os_synergy::open_folder(&path)
}
#[tauri::command]
fn open_file(path: String) -> Outcome<()> {
    os_synergy::open_file(&path)
}
/// Sets the language of Rust-generated messages ("ko" | "en"; anything else is
/// Korean) and retitles the main window to match.
#[tauri::command]
fn set_locale(app: AppHandle, locale: String) -> Outcome<()> {
    i18n::set_locale(&locale);
    if let Some(window) = app.get_webview_window("main") {
        window.set_title(i18n::window_title()).map_err(|e| {
            i18n::tr_fmt!(
                "창 제목을 바꿀 수 없습니다: {e}",
                "Could not change the window title: {e}"
            )
        })?;
    }
    Ok(())
}
#[tauri::command]
fn get_app_info() -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION").to_owned(),
    }
}

pub fn run() {
    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("thumb", |_, request, responder| {
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(thumbnails::response(request.uri()))
            });
        })
        .manage(JobMap::default())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            inspect_pdfs,
            unlock_pdf,
            render_page_preview,
            render_compress_compare,
            estimate_compression,
            execute_job,
            export_single_page,
            cancel_job,
            open_folder,
            open_file,
            get_app_info,
            set_locale,
            thumbnails::register_thumb_source,
            thumbnails::release_thumb_sources,
            os_synergy::get_explorer_menu_status,
            os_synergy::set_explorer_menu_enabled,
            os_synergy::get_launch_args
        ])
        .run(tauri::generate_context!())
        .expect("PDF 툴킷을 시작할 수 없습니다.");
}
