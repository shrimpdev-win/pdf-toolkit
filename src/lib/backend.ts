import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open } from '@tauri-apps/plugin-dialog';
import type {
  CompressCompareRequest, CompressCompareResult, EstimateCompressionRequest, EstimateCompressionResult, ExecuteJobRequest, ExecuteJobResult, ExportSinglePageRequest,
  ExportSinglePageResult, ExplorerMenuStatus, InspectPdfResult, JobProgressEvent, RenderPageRequest, RenderPageResult,
  ThumbSourceRegistration, ToolMode,
} from '../types/pdf';
import { L, type Locale, type Msg } from '../i18n';
import { imagePageMB, pageFallbackSvg } from './pdfMath';
import {
  fromInspection, imageExtensions, MB, mockCompressionEstimate, mockCompressOutcome, mockInspect, presetTargetBytes,
  registerMockOutput, samplePaths, samplePrefix,
} from './samples';

declare global {
  interface Window {
    /** Browser preview only: lets tests answer the next file dialog (an empty list means "cancelled"). */
    __PDF_TOOLKIT_NEXT_PICK__?: string[];
    /** Browser preview only: pretend Explorer launched the app with these files. */
    __PDF_TOOLKIT_LAUNCH_ARGS__?: string[];
  }
}

export const isTauriRuntime = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const isNativeFile = (path: string) => isTauriRuntime() && !path.startsWith(samplePrefix);
/** Switches native (Rust) error/progress messages and the window title to `locale`. No-op in the browser preview. */
export async function syncNativeLocale(locale: Locale): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invoke('set_locale', { locale });
  } catch {
    /* Older backends lack set_locale; native messages then stay in their default language. */
  }
}
let added = 0;
/** Opens the file dialog. Merging starts with PDFs and images together; other tools start with PDFs. */
export async function pickFiles(tool: ToolMode = 'merge', hasDocs = false): Promise<string[]> {
  if (!isTauriRuntime()) {
    const next = window.__PDF_TOOLKIT_NEXT_PICK__;
    if (next) { delete window.__PDF_TOOLKIT_NEXT_PICK__; return next; }
    if (!hasDocs) return samplePaths('default');
    added++;
    const pdf = samplePrefix + '추가서류_견적서_' + added + '.pdf';
    return tool === 'merge' ? [pdf, samplePrefix + '추가사진_' + added + '.jpg'] : [pdf];
  }
  const pdf = { name: L({ ko: 'PDF 문서', en: 'PDF documents' }), extensions: ['pdf'] };
  const all = { name: L({ ko: 'PDF와 사진', en: 'PDFs and images' }), extensions: ['pdf', ...imageExtensions] };
  return await open({ multiple: true, filters: tool === 'merge' ? [all, pdf] : [pdf, all] }) ?? [];
}
export async function pickFolder(): Promise<string | null> {
  return isTauriRuntime() ? open({ directory: true }) : 'C:\\PDF 툴킷\\미리보기';
}
export async function inspectPdfs(paths: string[]): Promise<InspectPdfResult[]> {
  const nativePaths = paths.filter(isNativeFile);
  if (!nativePaths.length) return paths.map(path => mockInspect(path));
  const inspected = await invoke<InspectPdfResult[]>('inspect_pdfs', { paths: nativePaths });
  let nativeIndex = 0;
  return paths.map(path => isNativeFile(path) ? inspected[nativeIndex++] : mockInspect(path));
}
export async function unlockPdf(path: string, password: string): Promise<InspectPdfResult> {
  if (isNativeFile(path)) return invoke('unlock_pdf', { path, password });
  if (!password.trim()) throw new Error(L({ ko: '비밀번호를 입력해 주세요.', en: 'Please enter the password.' }));
  return mockInspect(path, true);
}

/** Maps a document to an anonymous token so that thumb:// URLs never carry a path or password. */
export async function registerThumbSource(path: string, password?: string | null): Promise<ThumbSourceRegistration> {
  return isNativeFile(path) ? invoke('register_thumb_source', { path, password: password ?? null }) : { sourceToken: '' };
}
export async function releaseThumbSources(tokens: string[]): Promise<void> {
  if (isTauriRuntime() && tokens.length) await invoke('release_thumb_sources', { tokens });
}
/** Zero-copy thumbnail address. Null without a token and in the browser preview, where callers use `renderPagePreview` instead. */
export function getThumbUrl(sourceToken: string, pageNumber: number, widthPx: number): string | null {
  return sourceToken && isTauriRuntime() ? `http://thumb.localhost/p/${sourceToken}/${pageNumber}?w=${widthPx}` : null;
}

let mockExplorerMenu = false;
const mockExplorerStatus = (): ExplorerMenuStatus => ({
  enabled: mockExplorerMenu, needsRepair: false, cliPath: null,
  registeredCommands: mockExplorerMenu ? ['PDFToolkitCompress', 'PDFToolkitOpen'] : [],
});
export async function getExplorerMenuStatus(): Promise<ExplorerMenuStatus> {
  return isTauriRuntime() ? invoke('get_explorer_menu_status') : mockExplorerStatus();
}
export async function setExplorerMenuEnabled(enabled: boolean): Promise<ExplorerMenuStatus> {
  if (isTauriRuntime()) return invoke('set_explorer_menu_enabled', { enabled });
  mockExplorerMenu = enabled;
  return mockExplorerStatus();
}
/** Files passed on the command line, e.g. by Explorer's "Open with PDF Toolkit". */
export async function getLaunchArgs(): Promise<string[]> {
  return isTauriRuntime() ? invoke('get_launch_args') : window.__PDF_TOOLKIT_LAUNCH_ARGS__ ?? [];
}

function mockDataUrl(path: string, pageNumber: number, muted = false) {
  const info = mockInspect(path, true);
  const { doc, pages } = fromInspection(info, 'preview');
  const svg = pageFallbackSvg(doc.kind, muted ? '#64748B' : doc.color, pageNumber, !!pages[pageNumber - 1]?.isBlank);
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
export async function renderPagePreview(req: RenderPageRequest): Promise<RenderPageResult> {
  return isNativeFile(req.path) ? invoke('render_page_preview', { req }) :
    { dataUrl: mockDataUrl(req.path, req.pageNumber), widthPx: req.maxWidthPx, heightPx: Math.round(req.maxWidthPx * 4 / 3) };
}
interface MockCandidate { path: string; beforeBytes: number; bytes: number; rasterized: boolean; targetMissed: boolean }
const mockCandidates = new Map<string, MockCandidate>();
export async function renderCompressCompare(req: CompressCompareRequest): Promise<CompressCompareResult> {
  if (isNativeFile(req.path)) return invoke('render_compress_compare', { req });
  const policy = req.textPolicy ?? 'preserve';
  const target = presetTargetBytes(req.preset, req.targetBytes);
  const estimate = mockCompressionEstimate({ docs: [{ path: req.path }], preset: req.preset });
  const outcome = mockCompressOutcome(estimate.estimatedAfterBytes, policy, target);
  const candidateId = 'preview:' + [req.path, req.preset, policy, target ?? 0].join('|');
  mockCandidates.set(candidateId, { path: req.path, beforeBytes: estimate.beforeBytes, ...outcome });
  return {
    beforeDataUrl: mockDataUrl(req.path, req.pageNumber), afterDataUrl: mockDataUrl(req.path, req.pageNumber, true),
    beforeBytes: estimate.beforeBytes, estimatedAfterBytes: outcome.bytes, actualAfterBytes: outcome.bytes,
    dpiLabel: L({ ko: '화질 미리보기', en: 'Quality preview' }), candidateId,
    rasterized: outcome.rasterized, targetMissed: outcome.targetMissed, unchangedKept: false,
  };
}
export async function estimateCompression(req: EstimateCompressionRequest): Promise<EstimateCompressionResult> {
  if (req.docs.some(d => isNativeFile(d.path))) {
    if (req.docs.some(d => !isNativeFile(d.path))) throw new Error(L({ ko: '실제 파일만 선택한 뒤 용량을 분석해 주세요.', en: 'Select only real files before analyzing size.' }));
    return invoke('estimate_compression', { req });
  }
  return mockCompressionEstimate(req);
}

type ProgressListener = (event: JobProgressEvent) => void;
const listeners = new Set<ProgressListener>();
const mockJobs = new Map<string, AbortController>();
export async function onJobProgress(fn: ProgressListener) {
  listeners.add(fn);
  try {
    const unlisten = isTauriRuntime() ? await listen<JobProgressEvent>('job-progress', e => fn(e.payload)) : undefined;
    return () => { listeners.delete(fn); unlisten?.(); };
  } catch (error) { listeners.delete(fn); throw error; }
}
export interface FileDragEvent { type: 'over' | 'leave' | 'drop'; paths: string[]; x: number; y: number }
/** Native file drags with the pointer in CSS pixels, so callers can hit-test with elementFromPoint. */
export async function onFileDrag(fn: (event: FileDragEvent) => void) {
  if (!isTauriRuntime()) return () => {};
  return getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (payload.type === 'leave') { fn({ type: 'leave', paths: [], x: -1, y: -1 }); return; }
    const scale = window.devicePixelRatio || 1;
    fn({ type: payload.type === 'drop' ? 'drop' : 'over', paths: payload.type === 'drop' ? payload.paths : [],
      x: payload.position.x / scale, y: payload.position.y / scale });
  });
}

const mockOutputs = new Set<string>();
const mockSteps: Msg[] = [
  { ko: '페이지 읽는 중', en: 'Reading pages' }, { ko: '페이지 처리 중', en: 'Processing pages' },
  { ko: '출력 파일 준비 중', en: 'Preparing output files' }, { ko: '저장 중', en: 'Saving' },
];
export function isPreviewPath(path: string) {
  return !isNativeFile(path) || mockOutputs.has(path.toLowerCase());
}
function uniqueOutput(path: string) {
  let candidate = path;
  let suffix = 1;
  while (mockOutputs.has(candidate.toLowerCase())) {
    candidate = path.replace(/(\.[^.\\/]+)?$/, ' (' + ++suffix + ')$1');
  }
  mockOutputs.add(candidate.toLowerCase());
  return candidate;
}
function outputDir(path: string, custom?: string | null) {
  if (custom) return custom;
  if (path.startsWith(samplePrefix)) return 'C:\\PDF 툴킷\\미리보기';
  return path.match(/^(.*)[\\/]/)?.[1] || 'C:\\PDF 툴킷\\미리보기';
}
export async function executeJob(req: ExecuteJobRequest): Promise<ExecuteJobResult> {
  if (!req.pages.length) throw new Error(L({ ko: '실행할 페이지가 없습니다.', en: 'There are no pages to process.' }));
  if (req.pages.some(p => isNativeFile(p.docPath))) {
    if (req.pages.some(p => !isNativeFile(p.docPath))) throw new Error(L({ ko: '미리보기 문서를 제외한 뒤 실제 파일을 저장해 주세요.', en: 'Remove the preview documents before saving real files.' }));
    return invoke('execute_job', { req });
  }
  const controller = new AbortController();
  mockJobs.set(req.jobId, controller);
  const start = Date.now();
  const dir = outputDir(req.pages[0].docPath, req.outputDirPolicy === 'customFolder' ? req.customOutputDir : null);
  const result: ExecuteJobResult = {
    jobId: req.jobId, ok: false, cancelled: false, outputPaths: [], primaryOutputPath: '', outputDir: dir,
    beforeBytes: 0, afterBytes: 0, durationMs: 0, pageCount: req.pages.length, fileCount: 0,
    autoFixedRotCount: 0, rasterized: false, targetMissed: false, preservedText: req.tool !== 'image', unchangedKept: false,
  };
  try {
    for (const [i, step] of mockSteps.entries()) {
      await new Promise(resolve => setTimeout(resolve, 145));
      if (controller.signal.aborted) return { ...result, cancelled: true, durationMs: Date.now() - start };
      for (const fn of listeners) fn({ jobId: req.jobId, percent: (i + 1) * 25, currentStep: L(step) });
    }
    const sources = new Map<string, InspectPdfResult>();
    const files = [...new Set(req.pages.map(p => p.docPath))];
    const compress = req.tool === 'compress' || (req.tool === 'merge' && req.mergeAlsoCompress);
    const autoFix = req.tool === 'merge' && req.mergeAutoFixRot;
    for (const p of req.pages) {
      let source = sources.get(p.docPath);
      if (!source) {
        source = mockInspect(p.docPath, true);
        sources.set(p.docPath, source);
      }
      const share = 1 / Math.max(1, source.pages);
      result.beforeBytes += source.sizeBytes * share;
      result.afterBytes += (compress ? mockCompressionEstimate({ docs: [{ path: p.docPath }], preset: req.compressPreset }).estimatedAfterBytes
        : source.sizeBytes) * share;
      const intrinsicRot = source.pageMeta[p.pageNumber - 1]?.rotation ?? 0;
      if (autoFix && intrinsicRot !== 0 && ((p.rotation % 360) + 360) % 360 === 0) result.autoFixedRotCount++;
    }
    result.beforeBytes = Math.round(result.beforeBytes);
    result.afterBytes = req.tool === 'image' ? Math.round(req.pages.length * imagePageMB(req.imageFormat, req.imageDpi) * MB)
      : Math.round(result.afterBytes);
    if (compress) {
      const candidate = req.tool === 'compress' && req.candidateId ? mockCandidates.get(req.candidateId) : undefined;
      // Like the native engine: a compared candidate is written as-is instead of being computed again.
      const outcome = candidate ?? mockCompressOutcome(result.afterBytes, req.textPolicy ?? 'preserve',
        presetTargetBytes(req.compressPreset, req.targetBytes));
      Object.assign(result, { afterBytes: outcome.bytes, rasterized: outcome.rasterized,
        targetMissed: outcome.targetMissed, preservedText: !outcome.rasterized });
    }
    let count = 1;
    if (req.tool === 'protect') count = files.length;
    if (req.tool === 'image') count = req.pages.length;
    if (req.tool === 'split' && req.splitMode === 'every') count = Math.ceil(req.pages.length / req.splitEvery);
    if (req.tool === 'split' && req.splitMode === 'cut') count = req.splitCutAfterIndices.length + 1;
    const name = req.outputFileName;
    const ext = req.tool === 'image' ? req.imageFormat : 'pdf';
    const base = name.replace(/\.[^\\/.]+$/, '').replace(/_\d+$/, '');
    const paths = Array.from({ length: count }, (_, i) => {
      const suffix = String(i + 1).padStart(req.tool === 'image' ? 3 : 2, '0');
      // Passwords keep the first file's name and number the rest, matching the native engine.
      const file = count === 1 || (req.tool === 'protect' && i === 0) ? name : base + '_' + suffix + '.' + ext;
      return uniqueOutput(dir + '\\' + file);
    });
    if (ext === 'pdf') for (const path of paths) registerMockOutput(path, Math.ceil(req.pages.length / count), Math.round(result.afterBytes / count));
    return { ...result, ok: true, fileCount: count, outputPaths: paths, primaryOutputPath: paths[0],
      durationMs: Date.now() - start };
  } finally { mockJobs.delete(req.jobId); }
}

export async function cancelJob(jobId: string): Promise<boolean> {
  const job = mockJobs.get(jobId);
  if (job) { job.abort(); return true; }
  return isTauriRuntime() ? invoke('cancel_job', { jobId }) : false;
}
export async function exportSinglePage(req: ExportSinglePageRequest): Promise<ExportSinglePageResult> {
  if (isNativeFile(req.path)) return invoke('export_single_page', { req });
  const dir = outputDir(req.path, req.outputDirPolicy === 'customFolder' ? req.customOutputDir : null);
  const name = mockInspect(req.path).name.replace(/\.[^.]+$/, '');
  return { outputPath: uniqueOutput(dir + '\\' + name + L({ ko: '_{n}쪽', en: '_p{n}' }, { n: req.pageNumber }) + '.' + req.format),
    sizeBytes: Math.round(imagePageMB(req.format, req.dpi) * MB) };
}
export async function openFolder(path: string): Promise<void> {
  if (!isPreviewPath(path)) await invoke('open_folder', { path });
}
export async function openOutputFile(path: string): Promise<void> {
  if (!isPreviewPath(path)) await invoke('open_file', { path });
}
export async function getAppInfo(): Promise<{ version: string }> {
  return isTauriRuntime() ? invoke('get_app_info') : { version: '0.4.0' };
}
export async function minimizeWindow(): Promise<void> {
  if (isTauriRuntime()) await getCurrentWindow().minimize();
}
export async function toggleMaximizeWindow(): Promise<void> {
  if (isTauriRuntime()) await getCurrentWindow().toggleMaximize();
}
export async function closeWindow(): Promise<void> {
  if (isTauriRuntime()) await getCurrentWindow().close();
}
export async function isWindowMaximized(): Promise<boolean> {
  return isTauriRuntime() ? getCurrentWindow().isMaximized() : false;
}
export async function onWindowResized(fn: () => void): Promise<() => void> {
  return isTauriRuntime() ? getCurrentWindow().onResized(() => fn()) : () => {};
}
