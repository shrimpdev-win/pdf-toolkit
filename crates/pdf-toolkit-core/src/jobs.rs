use crate::{
    adaptive::compressed_bytes,
    candidate,
    models::*,
    pdf_engine::{self, Outcome},
    picture, protect,
    renderer::{self, Apartment, NativePdf},
    storage::{StagedFile, output_directory, safe_component, unique_directory},
};
use std::{
    collections::{HashMap, HashSet},
    fs,
    ops::Range,
    path::{Path, PathBuf},
    time::Instant,
};

pub type JobProgressSink<'a> = dyn Fn(u8, &str) + 'a;

fn groups(req: &ExecuteJobRequest) -> Outcome<Vec<Range<usize>>> {
    let len = req.pages.len();
    let mut ends = Vec::new();
    if req.tool == ToolMode::Split {
        match req.split_mode {
            SplitMode::Every => {
                if req.split_every == 0 {
                    return Err(crate::i18n::tr(
                        "분할할 쪽 수는 1 이상이어야 합니다.",
                        "Pages per split must be at least 1.",
                    )
                    .into());
                }
                ends.extend((req.split_every..len).step_by(req.split_every));
            }
            SplitMode::Cut => {
                for &i in &req.split_cut_after_indices {
                    if i >= len - 1 {
                        return Err(crate::i18n::tr(
                            "분할 지점이 페이지 범위를 벗어났습니다.",
                            "A split point is outside the page range.",
                        )
                        .into());
                    }
                    ends.push(i + 1);
                }
                ends.sort_unstable();
                ends.dedup();
            }
            _ => {}
        }
    }
    ends.push(len);
    let mut start = 0;
    Ok(ends
        .into_iter()
        .map(|end| {
            let group = start..end;
            start = end;
            group
        })
        .collect())
}

fn name_stem<'a>(name: &'a str, ext: &str) -> Outcome<&'a str> {
    safe_component(name)?;
    let path = Path::new(name);
    let stem = if path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case(ext))
    {
        path.file_stem().and_then(|s| s.to_str()).ok_or_else(|| {
            crate::i18n::tr("저장 이름이 비어 있습니다.", "The output name is empty.")
        })?
    } else {
        name
    };
    safe_component(stem)
}

struct Outputs {
    dir: PathBuf,
    created_dir: bool,
    rasterized: bool,
    target_missed: bool,
    unchanged_kept: bool,
    staged: Vec<StagedFile>,
    published: Vec<PathBuf>,
    finished: bool,
}
impl Drop for Outputs {
    fn drop(&mut self) {
        if self.finished {
            return;
        }
        self.staged.clear();
        for path in &self.published {
            let _ = fs::remove_file(path);
        }
        if self.created_dir {
            let _ = fs::remove_dir(&self.dir);
        }
    }
}

fn stage_images(
    req: &ExecuteJobRequest,
    out: &mut Outputs,
    check: &(dyn Fn() -> Outcome<()> + Sync),
    progress: &JobProgressSink<'_>,
) -> Outcome<()> {
    use rayon::prelude::*;
    let mut docs = HashMap::new();
    let ext = req.image_format.ext();
    let parts: Vec<_> = req.output_file_name.split(['\\', '/']).collect();
    let source = Path::new(&req.pages[0].doc_path)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy();
    let (folder, name) = match parts.as_slice() {
        [file] => (None, *file),
        [dir, file] => (Some(safe_component(dir)?), *file),
        _ => {
            return Err(crate::i18n::tr(
                "이미지 저장 이름을 확인해 주세요.",
                "Please check the image output name.",
            )
            .into());
        }
    };
    let stem = name_stem(name, ext)?;
    if folder.is_some() || req.pages.len() > 1 {
        out.dir = unique_directory(
            &out.dir,
            folder.unwrap_or(&crate::i18n::tr_fmt!("{source}_이미지", "{source}_images")),
        )?;
        out.created_dir = true;
    }
    let mut apartment = None;
    for spec in &req.pages {
        check()?;
        if !docs.contains_key(&spec.doc_path) && !picture::is_image(&spec.doc_path) {
            if apartment.is_none() {
                apartment = Some(Apartment::new()?);
            }
            docs.insert(
                spec.doc_path.clone(),
                NativePdf::open(&spec.doc_path, spec.password.as_deref())?,
            );
        }
    }
    let pdfs = docs;
    let dir = &out.dir;
    for (batch, pages) in req.pages.chunks(3).enumerate() {
        let files = pages
            .par_iter()
            .enumerate()
            .map(|(offset, spec)| {
                check()?;
                let i = batch * 3 + offset;
                let bytes = if let Some(pdf) = pdfs.get(&spec.doc_path) {
                    let _apartment = Apartment::new()?;
                    renderer::export_bytes(
                        pdf,
                        spec.page_number,
                        spec.rotation,
                        req.image_format,
                        req.image_dpi,
                    )?
                } else {
                    renderer::export_image(
                        spec,
                        req.image_page_fit,
                        req.image_format,
                        req.image_dpi,
                    )?
                };
                check()?;
                let name = if req.pages.len() > 1 {
                    format!(
                        "{}_{:03}.{ext}",
                        stem.strip_suffix("_001").unwrap_or(stem),
                        i + 1
                    )
                } else {
                    format!("{stem}.{ext}")
                };
                StagedFile::bytes(dir, &name, &bytes)
            })
            .collect::<Outcome<Vec<_>>>()?;
        out.staged.extend(files);
        let i = out.staged.len() - 1;
        progress(
            (10 + 80 * (i + 1) / req.pages.len()) as u8,
            crate::i18n::tr("이미지 저장 준비 중", "Preparing images"),
        );
    }
    Ok(())
}

fn stage_pdfs(
    req: &ExecuteJobRequest,
    out: &mut Outputs,
    check: &(dyn Fn() -> Outcome<()> + Sync),
    progress: &JobProgressSink<'_>,
) -> Outcome<usize> {
    let stem = name_stem(&req.output_file_name, "pdf")?;
    let groups = groups(req)?;
    let first = &req.pages[0];
    let mut whole = None;
    let sources = if req.tool == ToolMode::Compress
        && req.pages.iter().all(|p| p.doc_path == first.doc_path)
    {
        check()?;
        let bytes = fs::read(&first.doc_path).map_err(|e| {
            crate::i18n::tr_fmt!(
                "원본 PDF를 읽을 수 없습니다: {e}",
                "Could not read the source PDF: {e}"
            )
        })?;
        if let Some(cached) = candidate::lookup(req, &bytes) {
            out.rasterized = cached.rasterized;
            out.target_missed = cached.target_missed;
            out.unchanged_kept = cached.unchanged_kept;
            check()?;
            out.staged.push(StagedFile::bytes(
                &out.dir,
                &format!("{stem}.pdf"),
                &cached.bytes,
            )?);
            return Ok(0);
        }
        if picture::is_image(&first.doc_path) {
            pdf_engine::load_sources(req.image_page_fit, &req.pages, check)?
        } else {
            let source = pdf_engine::Source::from_bytes(&bytes, first.password.as_deref())?;
            let unchanged = source.page_count() == req.pages.len()
                && req.pages.iter().enumerate().all(|(index, spec)| {
                    spec.page_number as usize == index + 1
                        && source.page_rotation(spec.page_number)
                            == Some(spec.rotation.rem_euclid(360))
                });
            if unchanged {
                // Preserve the original catalog and use exactly this input snapshot as
                // the size baseline. Reopening the path later could pick up another file.
                let original = (!source.was_encrypted()).then_some(bytes);
                whole = Some((source.into_document(), original));
                HashMap::new()
            } else {
                HashMap::from([(first.doc_path.clone(), source)])
            }
        }
    } else {
        pdf_engine::load_sources(req.image_page_fit, &req.pages, check)?
    };
    let compress =
        req.tool == ToolMode::Compress || (req.tool == ToolMode::Merge && req.merge_also_compress);
    progress(15, crate::i18n::tr("페이지 정리 중", "Organizing pages"));
    for (i, group) in groups.iter().enumerate() {
        check()?;
        let (mut doc, original) = match whole.take() {
            Some(pair) => pair,
            None => (
                pdf_engine::build_document_from_pages(&req.pages[group.clone()], &sources, check)?,
                None,
            ),
        };
        let name = if groups.len() == 1 {
            format!("{stem}.pdf")
        } else {
            format!(
                "{}_{:02}.pdf",
                stem.strip_suffix("_01").unwrap_or(stem),
                i + 1
            )
        };
        let staged = if compress {
            progress(
                (20 + 70 * i / groups.len()) as u8,
                crate::i18n::tr("PDF 이미지 압축 중", "Compressing PDF images"),
            );
            let compressed = compressed_bytes(
                &mut doc,
                req.compress_preset,
                req.text_policy,
                req.target_bytes,
                original,
                check,
            )?;
            check()?;
            out.rasterized |= compressed.rasterized;
            out.target_missed |= compressed.target_missed;
            out.unchanged_kept |= compressed.unchanged_kept;
            StagedFile::bytes(&out.dir, &name, &compressed.bytes)?
        } else {
            doc.compress();
            check()?;
            StagedFile::bytes(&out.dir, &name, &crate::adaptive::serialize(&mut doc)?)?
        };
        out.staged.push(staged);
        progress(
            (20 + 70 * (i + 1) / groups.len()) as u8,
            crate::i18n::tr("결과 파일 준비 중", "Preparing output files"),
        );
    }
    if req.tool != ToolMode::Merge || !req.merge_auto_fix_rot {
        return Ok(0);
    }
    let auto_fixed_rot_count = req
        .pages
        .iter()
        .filter(|spec| {
            spec.rotation.rem_euclid(360) == 0
                && sources[&spec.doc_path]
                    .page_rotation(spec.page_number)
                    .is_some_and(|angle| angle != 0)
        })
        .count();
    Ok(auto_fixed_rot_count)
}

pub fn execute(
    req: ExecuteJobRequest,
    check: &(dyn Fn() -> Outcome<()> + Sync),
    begin_commit: &dyn Fn() -> Outcome<()>,
    progress: &JobProgressSink<'_>,
) -> ExecuteJobResult {
    let start = Instant::now();
    let mut result = ExecuteJobResult {
        job_id: req.job_id.clone(),
        ok: false,
        preserved_text: true,
        cancelled: false,
        rasterized: false,
        target_missed: false,
        unchanged_kept: false,
        output_paths: vec![],
        primary_output_path: String::new(),
        output_dir: String::new(),
        before_bytes: 0,
        after_bytes: 0,
        duration_ms: 0,
        page_count: req.pages.len(),
        file_count: 0,
        auto_fixed_rot_count: 0,
        error_message: None,
    };
    let run = (|| -> Outcome<()> {
        let first = req.pages.first().ok_or_else(|| {
            crate::i18n::tr("저장할 페이지가 없습니다.", "There are no pages to save.")
        })?;
        check()?;
        progress(1, crate::i18n::tr("원본 PDF 읽는 중", "Reading source PDF"));
        let dir = output_directory(
            &first.doc_path,
            req.output_dir_policy,
            req.custom_output_dir.as_deref(),
        )?;
        let mut out = Outputs {
            dir,
            created_dir: false,
            rasterized: false,
            target_missed: false,
            unchanged_kept: false,
            staged: vec![],
            published: vec![],
            finished: false,
        };
        let mut seen = HashSet::new();
        for p in &req.pages {
            pdf_engine::rotation(p.rotation)?;
            if seen.insert(&p.doc_path) {
                result.before_bytes += fs::metadata(&p.doc_path)
                    .map_err(|e| {
                        crate::i18n::tr_fmt!(
                            "원본 PDF를 열 수 없습니다: {e}",
                            "Could not open the source PDF: {e}"
                        )
                    })?
                    .len();
            }
        }
        let auto_fixed_rot_count = if req.tool == ToolMode::Protect {
            (out.staged, result.page_count) = protect::stage(
                &req,
                &out.dir,
                name_stem(&req.output_file_name, "pdf")?,
                check,
            )?;
            0
        } else if req.tool == ToolMode::Image {
            stage_images(&req, &mut out, check, progress)?;
            0
        } else {
            stage_pdfs(&req, &mut out, check, progress)?
        };
        check()?;
        begin_commit()?;
        progress(
            95,
            crate::i18n::tr("결과 파일 저장 중", "Saving output files"),
        );
        let size = out.staged.iter().map(|s| s.size).sum();
        for staged in out.staged.drain(..) {
            out.published.push(staged.atomic_unique_save()?);
        }
        result.output_paths = out
            .published
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect();
        result.primary_output_path = result.output_paths[0].clone();
        result.output_dir = out.dir.to_string_lossy().into_owned();
        result.after_bytes = size;
        result.file_count = result.output_paths.len();
        result.auto_fixed_rot_count = auto_fixed_rot_count;
        result.rasterized = out.rasterized;
        result.target_missed = out.target_missed;
        result.unchanged_kept = out.unchanged_kept;
        result.preserved_text = !out.rasterized;
        result.ok = true;
        out.finished = true;
        progress(100, crate::i18n::tr("저장 완료", "Saved"));

        Ok(())
    })();
    if let Err(e) = run {
        result.cancelled = check().is_err();
        result.error_message = Some(e);
    }
    result.duration_ms = start.elapsed().as_millis() as u64;
    result
}

pub fn export_single(req: ExportSinglePageRequest) -> Outcome<ExportSinglePageResult> {
    let dir = output_directory(
        &req.path,
        req.output_dir_policy,
        req.custom_output_dir.as_deref(),
    )?;
    let stem = Path::new(&req.path)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy();
    let name = format!("{stem}_p{:03}.{}", req.page_number, req.format.ext());
    let bytes = if picture::is_image(&req.path) {
        renderer::export_image(
            &PageSpecInput {
                doc_path: req.path,
                page_number: req.page_number,
                rotation: req.rotation,
                password: None,
            },
            ImagePageFit::A4,
            req.format,
            req.dpi,
        )?
    } else {
        let _apartment = Apartment::new()?;
        let pdf = NativePdf::open(&req.path, req.password.as_deref())?;
        renderer::export_bytes(&pdf, req.page_number, req.rotation, req.format, req.dpi)?
    };
    let path = StagedFile::bytes(&dir, &name, &bytes)?.atomic_unique_save()?;
    Ok(ExportSinglePageResult {
        output_path: path.to_string_lossy().into_owned(),
        size_bytes: bytes.len() as u64,
    })
}

pub fn headless_compress(path: &str) -> Outcome<PathBuf> {
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    let source = pdf_engine::Source::from_bytes(&bytes, None)?;
    if source.page_count() == 0 {
        return Err("Empty PDF".into());
    }
    let original = (!source.was_encrypted()).then_some(bytes);
    let result = compressed_bytes(
        &mut source.into_document(),
        CompressPreset::Balanced,
        TextPolicy::Preserve,
        None,
        original,
        &|| Ok(()),
    )?;
    let dir = output_directory(path, OutputDirPolicy::SameAsSource, None)?;
    let stem = Path::new(path)
        .file_stem()
        .ok_or("Invalid PDF path")?
        .to_string_lossy();
    StagedFile::bytes(&dir, &format!("{stem}_압축.pdf"), &result.bytes)?.atomic_unique_save()
}
