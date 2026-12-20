import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeStats } from './pdfMath';
import { initialState, makeRequest, scenarioState } from '../state/model';
import * as backend from './backend';
import { MB, mockInspect, samplePaths } from './samples';

const ipc = vi.hoisted(() => ({
  invoke: vi.fn(), open: vi.fn(), listen: vi.fn(), onDragDropEvent: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: ipc.invoke }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: ipc.open }));
vi.mock('@tauri-apps/api/event', () => ({ listen: ipc.listen }));
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: () => ({ onDragDropEvent: ipc.onDragDropEvent }) }));

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });
describe('Tauri transport', () => {
  it('forwards native commands and camelCase payloads including page passwords', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    expect(backend.isTauriRuntime()).toBe(true);
    const path = 'C:\\문서\\로컬.pdf', password = 'test';
    const preview = { path, pageNumber: 1, maxWidthPx: 360, password };
    const compare = { path, pageNumber: 1, preset: 'balanced', password } as const;
    const single = { path, pageNumber: 1, rotation: 90, format: 'png', dpi: 300, outputDirPolicy: 'sameAsSource', password } as const;
    const s = scenarioState(initialState(), 'default');
    const req = makeRequest(s, computeStats(s), 'native-job');
    req.pages = [{ docPath: path, pageNumber: 1, rotation: 90, password }];
    ipc.invoke.mockResolvedValueOnce([mockInspect(path)]);
    await backend.inspectPdfs([path]);
    await backend.unlockPdf(path, password);
    await backend.renderPagePreview(preview);
    await backend.renderCompressCompare(compare);
    const estimate = { docs: [{ path, password }], preset: 'balanced' } as const;
    await backend.estimateCompression({ ...estimate, docs: [...estimate.docs] });
    await backend.executeJob(req);
    await backend.exportSinglePage(single);
    await backend.cancelJob(req.jobId);
    await backend.openFolder(path);
    await backend.openOutputFile(path);
    await backend.getAppInfo();
    expect(ipc.invoke.mock.calls).toEqual([
      ['inspect_pdfs', { paths: [path] }], ['unlock_pdf', { path, password }], ['render_page_preview', { req: preview }],
      ['render_compress_compare', { req: compare }], ['estimate_compression', { req: estimate }],
      ['execute_job', { req }], ['export_single_page', { req: single }],
      ['cancel_job', { jobId: req.jobId }], ['open_folder', { path }], ['open_file', { path }], ['get_app_info'],
    ]);
  });
  it('inspects only native paths in one batch and preserves interleaved samples and duplicates', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    const [sampleA, sampleB] = samplePaths('default');
    const native = ['C:/docs/a.pdf', 'C:/docs/b.pdf', 'C:/docs/a.pdf'];
    const inspected = native.map((path, i) => ({ ...mockInspect(path), pages: 12 + i }));
    ipc.invoke.mockResolvedValueOnce(inspected);
    const paths = [sampleA, native[0], native[1], sampleB, native[2], sampleA];
    expect(await backend.inspectPdfs(paths)).toEqual([
      mockInspect(sampleA), inspected[0], inspected[1], mockInspect(sampleB), inspected[2], mockInspect(sampleA),
    ]);
    expect(await backend.inspectPdfs([sampleA])).toEqual([mockInspect(sampleA)]);
    expect(await backend.inspectPdfs([])).toEqual([]);
    expect(ipc.invoke.mock.calls).toEqual([['inspect_pdfs', { paths: native }]]);
  });
  it('uses native pickers and unsubscribes progress and native file drops', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    ipc.open.mockResolvedValueOnce(null).mockResolvedValueOnce(['C:\\a.pdf']).mockResolvedValueOnce('C:\\out');
    expect(await backend.pickFiles('merge')).toEqual([]);
    expect(await backend.pickFiles('compress')).toEqual(['C:\\a.pdf']);
    expect(await backend.pickFolder()).toBe('C:\\out');
    const pdf = { name: 'PDF 문서', extensions: ['pdf'] };
    const all = { name: 'PDF와 사진', extensions: ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'bmp'] };
    expect(ipc.open.mock.calls).toEqual([
      [{ multiple: true, filters: [all, pdf] }], [{ multiple: true, filters: [pdf, all] }], [{ directory: true }],
    ]);
    const progress = vi.fn(), drop = vi.fn(), off = vi.fn();
    ipc.listen.mockResolvedValue(off);
    ipc.onDragDropEvent.mockResolvedValue(off);
    const stopProgress = await backend.onJobProgress(progress);
    const stopDrop = await backend.onFileDrag(drop);
    vi.stubGlobal('devicePixelRatio', 2);
    const event = { jobId: 'j', percent: 42, currentStep: '처리 중' };
    expect(ipc.listen.mock.calls[0][0]).toBe('job-progress');
    ipc.listen.mock.calls[0][1]({ payload: event });
    const drag = ipc.onDragDropEvent.mock.calls[0][0];
    drag({ payload: { type: 'enter', paths: ['a.pdf'], position: { x: 100, y: 60 } } });
    drag({ payload: { type: 'leave' } });
    drag({ payload: { type: 'drop', paths: ['a.pdf'], position: { x: 300, y: 80 } } });
    expect(progress).toHaveBeenCalledWith(event);
    // Physical pixels from the window system become CSS pixels, ready for elementFromPoint.
    expect(drop.mock.calls.map(([e]) => e)).toEqual([
      { type: 'over', paths: [], x: 50, y: 30 }, { type: 'leave', paths: [], x: -1, y: -1 }, { type: 'drop', paths: ['a.pdf'], x: 150, y: 40 },
    ]);
    stopProgress(); stopDrop();
    expect(off).toHaveBeenCalledTimes(2);
  });
  it('forwards the v0.4.0 thumbnail, Explorer menu and launch commands', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    const path = 'C:\\문서\\로컬.pdf';
    ipc.invoke.mockResolvedValueOnce({ sourceToken: 'token-1' });
    const { sourceToken } = await backend.registerThumbSource(path, 'secret');
    const url = backend.getThumbUrl(sourceToken, 3, 360);
    expect(url).toBe('http://thumb.localhost/p/token-1/3?w=360');
    expect(url).not.toMatch(/secret|로컬/);
    expect(backend.getThumbUrl('', 1, 360)).toBeNull();
    await backend.registerThumbSource(path);
    await backend.releaseThumbSources([]);
    await backend.releaseThumbSources(['token-1']);
    await backend.getExplorerMenuStatus();
    await backend.setExplorerMenuEnabled(true);
    await backend.getLaunchArgs();
    expect(ipc.invoke.mock.calls).toEqual([
      ['register_thumb_source', { path, password: 'secret' }], ['register_thumb_source', { path, password: null }],
      ['release_thumb_sources', { tokens: ['token-1'] }], ['get_explorer_menu_status'],
      ['set_explorer_menu_enabled', { enabled: true }], ['get_launch_args'],
    ]);
  });
});
describe('browser job transport', () => {
  it('weights simulated compression by document composition and labels it as a mock estimate', async () => {
    const [text, , images] = samplePaths('default');
    const estimate = (paths: string[]) => backend.estimateCompression({ preset: 'balanced', docs: paths.map(path => ({ path })) });
    const [contract, portfolio, combined] = await Promise.all([estimate([text]), estimate([images]), estimate([text, images])]);
    expect(contract.lowPotential).toBe(true);
    expect(portfolio.lowPotential).toBe(false);
    expect(portfolio.savedPct).toBeGreaterThan(contract.savedPct);
    expect(combined.beforeBytes).toBe(contract.beforeBytes + portfolio.beforeBytes);
    expect(Math.abs(combined.estimatedAfterBytes - contract.estimatedAfterBytes - portfolio.estimatedAfterBytes)).toBeLessThanOrEqual(1);
    expect(combined.note).toContain('미리보기');
    expect(await backend.getAppInfo()).toEqual({ version: '0.4.0' });
    await backend.openOutputFile('example.pdf');
    expect(ipc.invoke).not.toHaveBeenCalled();
  });
  it('emits ordered progress for the matching job and creates each split output', async () => {
    const s = scenarioState(initialState(), 'default');
    s.tool = 'split'; s.splitMode = 'every'; s.splitEvery = 5;
    const req = makeRequest(s, computeStats(s), 'split-three');
    const progress = vi.fn();
    const stop = await backend.onJobProgress(progress);
    try {
      const result = await backend.executeJob(req);
      expect(result.fileCount).toBe(3);
      expect(result.rasterized).toBe(false);
      expect(result.outputPaths[2]).toMatch(/_03\.pdf$/);
      expect(progress.mock.calls.map(([e]) => [e.jobId, e.percent])).toEqual([25, 50, 75, 100].map(n => [req.jobId, n]));
    } finally { stop(); }
  });
});

describe('browser stand-ins for v0.4.0', () => {
  const job = (change: Partial<ReturnType<typeof initialState>>, id: string) => {
    const s = { ...scenarioState(initialState(), 'default'), ...change };
    return makeRequest(s, computeStats(s), id);
  };
  it('saves the compared candidate with exactly the compared size', async () => {
    const path = samplePaths('default')[2];
    const compare = (textPolicy: 'preserve' | 'allowRaster') => backend.renderCompressCompare({ path, pageNumber: 1, preset: '5mb', textPolicy });
    const kept = await compare('preserve'), fitted = await compare('allowRaster');
    expect(kept).toMatchObject({ rasterized: false, targetMissed: true });
    expect(fitted).toMatchObject({ rasterized: true, targetMissed: false });
    expect(fitted.actualAfterBytes).toBeLessThanOrEqual(5 * MB);
    expect(fitted.candidateId).not.toBe(kept.candidateId);
    const req = { ...job({ tool: 'compress', compressPreset: '5mb' }, 'candidate'), candidateId: fitted.candidateId };
    expect(await backend.executeJob(req)).toMatchObject({ afterBytes: fitted.actualAfterBytes, rasterized: true, preservedText: false });
  });
  it('keeps text and reports a missed target unless pictures were allowed', async () => {
    const run = (textPolicy: 'preserve' | 'allowRaster') =>
      backend.executeJob(job({ tool: 'compress', compressPreset: '5mb', textPolicy }, 'policy-' + textPolicy));
    expect(await run('preserve')).toMatchObject({ rasterized: false, preservedText: true, targetMissed: true, unchangedKept: false });
    expect(await run('allowRaster')).toMatchObject({ rasterized: true, preservedText: false, targetMissed: false });
  });
  it('remembers the Explorer menu switch and inspects images as one page', async () => {
    expect((await backend.getExplorerMenuStatus()).enabled).toBe(false);
    expect(await backend.setExplorerMenuEnabled(true)).toMatchObject({ enabled: true, registeredCommands: ['PDFToolkitCompress', 'PDFToolkitOpen'] });
    expect((await backend.getExplorerMenuStatus()).enabled).toBe(true);
    await backend.setExplorerMenuEnabled(false);
    expect(await backend.inspectPdfs(['사진.JPG'])).toMatchObject([{ sourceType: 'image', pages: 1, status: 'ok' }]);
    expect(backend.getThumbUrl('token', 1, 360)).toBeNull();
    expect(ipc.invoke).not.toHaveBeenCalled();
  });
});

describe('native locale sync', () => {
  it('forwards the locale to Tauri and tolerates backends without set_locale', async () => {
    await backend.syncNativeLocale('en');
    expect(ipc.invoke).not.toHaveBeenCalled();
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    ipc.invoke.mockResolvedValueOnce(undefined);
    await backend.syncNativeLocale('en');
    expect(ipc.invoke).toHaveBeenCalledWith('set_locale', { locale: 'en' });
    ipc.invoke.mockRejectedValueOnce(new Error('command set_locale not found'));
    await expect(backend.syncNativeLocale('ko')).resolves.toBeUndefined();
  });
});
