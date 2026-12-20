import { act, cleanup, fireEvent, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as backend from '../lib/backend';
import { createStore } from './store';
import { usePdfToolkit } from './usePdfToolkit';
import { MB, type Scenario } from '../lib/samples';
import type { EstimateCompressionResult } from '../types/pdf';
import { setLocalePref } from '../i18n';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });
function setup(scenario: Scenario = 'default') {
  const { result } = renderHook(() => usePdfToolkit());
  act(() => result.current.actions.loadSampleScenario(scenario));
  return { current: () => result.current, a: result.current.actions };
}

describe('document and page editing', () => {
  it('starts on the hub and removes the browser scenario hook on unmount', () => {
    const { result, unmount } = renderHook(() => usePdfToolkit());
    expect(result.current.state.screen).toBe('hub');
    act(() => window.__PDF_TOOLKIT_LOAD_SCENARIO__?.('error'));
    expect(result.current.stats.errDocs).toHaveLength(2);
    expect(result.current.commands.map(c => c.id)).toEqual(expect.arrayContaining(['merge', 'compress', 'organize', 'split', 'image', 'protect']));
    expect(result.current.commands.map(c => c.id)).not.toContain('allviewer');
    expect(result.current.commands.map(c => c.id)).not.toContain('inspector');
    unmount();
    expect(window.__PDF_TOOLKIT_LOAD_SCENARIO__).toBeUndefined();
  });
  it('keeps select-all, shift-click, arrow navigation and undo within the filtered table', () => {
    const { a, current } = setup('stress');
    act(() => { a.setViewMode('table'); a.setSearch('첨부자료'); a.toggleAllVisibleChecked(false); });
    expect(current().stats.checkedOk.map(d => d.id)).toEqual(['s0', 's1', 's2']);
    act(() => { a.toggleDocChecked('s3', 0); a.toggleDocChecked('s6', 3, true); });
    expect(current().visibleTableDocs.filter(d => d.checked).map(d => d.id)).toEqual(['s3', 's4', 's5', 's6']);
    act(() => { fireEvent.keyDown(window, { key: 'z', ctrlKey: true }); });
    expect(current().visibleTableDocs.filter(d => d.checked).map(d => d.id)).toEqual(['s3']);
    act(() => { fireEvent.keyDown(window, { key: 'ArrowDown' }); });
    expect(current().state.focusDocId).toBe('s3');
    act(() => a.setSearch('24_'));
    expect(current().state.lastCheckedIdx).toBe(-1);
    act(() => { fireEvent.keyDown(window, { key: 'ArrowUp' }); });
    expect(current().state.focusDocId).toBe('s23');
  });
  it('opens the selected tool on an empty hub in one state change', () => {
    const store = createStore();
    const changed = vi.fn();
    store.subscribe(changed);
    store.actions.selectTool('split');
    expect(store.getState()).toMatchObject({ screen: 'work', tool: 'split', docs: [], pages: [] });
    expect(changed).toHaveBeenCalledTimes(1);
  });
  it('defaults to unmodified merge output and requires a range before range extraction', () => {
    const { a, current } = setup();
    expect(current().state).toMatchObject({ mergeAlsoCompress: false, mergeAutoFixRot: false, splitRange: '' });
    expect(current().stats.willCompress).toBe(false);
    act(() => { a.selectTool('split'); a.setSplitMode('range'); });
    expect(current().stats.runnableCount).toBe(0);
    act(() => a.setSplitRange('2-3'));
    expect(current().stats.runnableCount).toBe(2);
    act(() => a.setSplitRange(''));
    expect(current().stats.runnableCount).toBe(0);
  });
  it('compares the first active page after the focused document is unchecked or its page excluded', async () => {
    vi.useFakeTimers();
    try {
      const compare = vi.spyOn(backend, 'renderCompressCompare');
      const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(120); });
      const { a, current } = setup();
      const [first, , largest] = current().state.docs;
      act(() => a.selectTool('compress'));
      expect(current().state.viewMode).toBe('compare');
      expect(current().comparePreview.loading).toBe(true);
      await settle();
      expect(compare).toHaveBeenLastCalledWith(expect.objectContaining({ path: largest.path, pageNumber: 1, textPolicy: 'preserve' }));
      act(() => a.toggleDocChecked(largest.id));
      await settle();
      expect(compare).toHaveBeenLastCalledWith(expect.objectContaining({ path: first.path, pageNumber: 1 }));
      act(() => { a.focusPage('d1_p1'); a.toggleExcludePage('d1_p1'); });
      await settle();
      expect(compare).toHaveBeenLastCalledWith(expect.objectContaining({ path: first.path, pageNumber: 2 }));
      act(() => a.toggleAllVisibleChecked(false));
      await settle();
      expect(current().comparePreview).toEqual({ loading: false });
      expect(compare).toHaveBeenCalledTimes(3);
    } finally { vi.useRealTimers(); }
  });
  it('builds one candidate for a burst of setting changes and none outside the comparison', async () => {
    vi.useFakeTimers();
    try {
      const compare = vi.spyOn(backend, 'renderCompressCompare');
      const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(200); });
      const { a } = setup();
      act(() => a.selectTool('compress'));
      act(() => a.setCompressPreset('balanced'));
      act(() => a.setCompressPreset('5mb'));
      await settle();
      expect(compare).toHaveBeenCalledTimes(1);
      act(() => { a.setViewMode('list'); a.setCompressPreset('high'); });
      await settle();
      expect(compare).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
  it('coalesces consecutive range edits by document and starts a fresh group after other edits and undo', () => {
    const store = createStore(), a = store.actions;
    const range = (id: string) => store.getState().docs.find(d => d.id === id)?.range;
    a.loadSampleScenario('default');
    a.rotatePage('d1_p1', 90);
    for (let length = 1; length <= 32; length++) a.setDocRange('d1', '1' + ' '.repeat(length));
    a.setDocRange('d1', '1-4, 2');
    expect(store.getState().splitCuts).toEqual([3]);
    a.setDocRange('d2', '1');
    a.setDocRange('d1', '1-3');
    a.rotatePage('d1_p1', 90);
    a.setDocRange('d1', '2');
    a.undo();
    expect(range('d1')).toBe('1-3');
    a.undo();
    expect(store.getState().pages[0].rot).toBe(90);
    a.undo();
    expect(range('d1')).toBe('1-4, 2');
    a.undo();
    expect(range('d2')).toBe('1-2');
    a.setDocRange('d1', '3');
    a.undo();
    expect(range('d1')).toBe('1-4, 2');
    a.undo();
    expect(range('d1')).toBe('1-4');
    a.undo();
    expect(store.getState().pages[0].rot).toBe(0);
    expect(store.getState().canUndo).toBe(false);
  });
  it('picks only visible board pages and refuses to move pages while one document is shown', () => {
    const { a, current } = setup();
    act(() => { a.setViewMode('board'); a.setDocRange('d1', '1,3'); a.setFilterDoc('d1'); a.pickScopedAll(); });
    expect(current().stats.pickedPages.map(p => p.uid)).toEqual(['d1_p1', 'd1_p3']);
    const before = current().state.pages;
    act(() => a.movePages(['d1_p1'], null));
    expect(current().state.pages).toBe(before);
    expect(current().state.toast).toContain('전체 보기');
    act(() => { a.setFilterDoc('d2'); a.pickScopedInvert(); a.pickScopedNone(); });
    expect(current().stats.pickedPages.map(p => p.uid)).toEqual(['d1_p1', 'd1_p3']);
  });
  it('preserves rotations, exclusions and undo when importing, unlocking and moving documents', async () => {
    const { a, current } = setup('error');
    act(() => { a.rotatePage('d1_p1', -90); a.toggleExcludePage('d1_p2'); });
    await act(() => a.addFiles(['C:\\local\\추가.pdf']));
    await act(() => a.unlockLockedDoc('d5', ''));
    expect(current().state.pwErrId).toBe('d5');
    await act(() => a.unlockLockedDoc('d5', 'demo'));
    expect(current().state.docs.find(d => d.id === 'd5')?.status).toBe('ok');
    act(() => a.moveDoc(0, 1));
    expect(current().state.pages.find(p => p.uid === 'd1_p1')?.rot).toBe(270);
    expect(current().state.pages.find(p => p.uid === 'd1_p2')?.excluded).toBe(true);
    act(() => { a.undo(); a.undo(); });
    expect(current().state.docs.find(d => d.id === 'd5')?.status).toBe('locked');
    expect(current().state.pages.some(p => p.docId === 'd5')).toBe(false);
  });
  it('caps history at 25 edits and restores cut positions and sorting', () => {
    const store = createStore(), a = store.actions;
    a.loadSampleScenario('default'); a.cutAtDocumentBoundaries();
    expect(store.getState().splitCuts).toEqual([3, 5, 11]);
    a.applySort('size'); expect(store.getState().docs[0].id).toBe('d3');
    a.undo(); expect(store.getState().docs[0].id).toBe('d1');
    a.undo(); expect(store.getState().splitCuts).toEqual([3]);
    for (let i = 0; i < 26; i++) a.rotatePage('d1_p1', 90);
    for (let i = 0; i < 26; i++) a.undo();
    expect(store.getState().pages[0].rot).toBe(90);
    expect(store.getState().canUndo).toBe(false);
  });
  it('keeps the password across rotation undo and forgets it when undo restores a locked document', async () => {
    const store = createStore(), a = store.actions;
    a.loadSampleScenario('error');
    const doc = () => store.getState().docs.find(d => d.id === 'd5');
    await a.unlockLockedDoc('d5', 'sample-password');
    a.rotateDoc('d5');
    a.undo();
    expect(doc()).toMatchObject({ status: 'ok', unlockSession: store.getState().authSession });
    expect(store.passwordOf('d5')).toBe('sample-password');
    expect(store.getState().pages.find(p => p.docId === 'd5')?.rot).toBe(0);
    a.undo();
    expect(doc()?.status).toBe('locked');
    expect(doc()).not.toHaveProperty('unlockSession');
    expect(store.passwordOf('d5')).toBeUndefined();
  });
  it('requires a fresh password after undoing removal of an encrypted document', async () => {
    const store = createStore(), a = store.actions;
    const doc = () => store.getState().docs.find(d => d.id === 'd5');
    a.loadSampleScenario('error');
    await a.unlockLockedDoc('d5', 'old-password');
    a.rotateDoc('d5');
    a.removeDoc('d5');
    expect(doc()).toBeUndefined();
    a.undo();
    expect(doc()?.status).toBe('locked');
    expect(doc()).not.toHaveProperty('unlockSession');
    expect(store.passwordOf('d5')).toBeUndefined();
    expect(store.getState().pages.some(p => p.docId === 'd5')).toBe(false);
    a.undo();
    expect(doc()).not.toHaveProperty('unlockSession');
    expect(store.passwordOf('d5')).toBeUndefined();
    await a.unlockLockedDoc('d5', 'new-password');
    expect(store.passwordOf('d5')).toBe('new-password');
    a.loadSampleScenario('error');
    a.undo();
    expect(doc()?.status).toBe('locked');
    expect(doc()).not.toHaveProperty('unlockSession');
    expect(store.passwordOf('d5')).toBeUndefined();
  });
  it('follows system theme changes until the user saves a manual choice and removes the listener on unmount', () => {
    const media = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal('matchMedia', vi.fn(() => media));
    const remove = vi.spyOn(media, 'removeEventListener');
    const systemTheme = (matches: boolean) => {
      media.matches = matches;
      act(() => { media.dispatchEvent(Object.assign(new Event('change'), { matches })); });
    };
    const { result, unmount } = renderHook(() => usePdfToolkit());
    expect(document.documentElement.dataset.theme).toBe('dark');
    systemTheme(false);
    expect(result.current.state.theme).toBe('light');
    expect(localStorage.getItem('pdf-toolkit-theme')).toBeNull();
    act(() => result.current.actions.toggleTheme());
    expect(localStorage.getItem('pdf-toolkit-theme')).toBe('dark');
    systemTheme(true);
    systemTheme(false);
    expect(document.documentElement.dataset.theme).toBe('dark');
    unmount();
    expect(remove).toHaveBeenCalledWith('change', expect.any(Function));
  });
  it.each(['checkbox', 'radio', 'range', 'text'])('routes modified shortcuts with focus on a %s input', type => {
    const { a, current } = setup();
    const execute = vi.spyOn(a, 'executeJob').mockResolvedValue();
    const input = document.createElement('input');
    input.type = type;
    document.body.append(input);
    input.focus();
    const press = (key: string, ctrlKey = false) => act(() => { fireEvent.keyDown(input, { key, ctrlKey }); });
    try {
      act(() => a.rotatePage('d1_p1', 90));
      press('z', true);
      expect(current().state.pages[0].rot).toBe(type === 'text' ? 90 : 0);
      press('Enter', true);
      expect(execute).toHaveBeenCalledTimes(type === 'text' ? 0 : 1);
      press('Delete');
      press(' ');
      press('ArrowDown');
      expect(current().stats.checkedOk).toHaveLength(4);
      expect(current().state.lightboxUid).toBeNull();
      expect(current().state.focusDocId).toBe('d1');
    } finally { input.remove(); }
  });
  it('preserves manual page and document rotations during bulk correction', () => {
    const store = createStore(), a = store.actions;
    a.loadSampleScenario('stress');
    a.rotateDoc('s0');
    a.fixAllRotatedPages();
    expect(store.getState().pages.find(p => p.uid === 's0_p2')).toMatchObject({ rot: 180, intrinsicRot: 90, userRotated: true });
    a.loadSampleScenario('default');
    a.rotatePage('d1_p1', 90);
    a.fixAllRotatedPages();
    expect(store.getState().pages[0]).toMatchObject({ rot: 90, userRotated: true });
    expect(store.getState().pages[1]).toMatchObject({ rot: 0, intrinsicRot: 0, userRotated: false });
  });
  it('focuses the largest document, sets only explicit preset targets and persists theme', async () => {
    const { a, current } = setup('stress');
    act(() => { a.selectTool('compress'); a.setCompressPreset('5mb'); a.setTheme('dark'); });
    expect(current().state.focusDocId).toBe('s0');
    expect(current().stats.targetLimit).toBe(5);
    act(() => a.setCompressPreset('ultra'));
    expect(current().stats.targetLimit).toBeNull();
    await waitFor(() => expect(current().comparePreview.result?.beforeDataUrl).toMatch(/^data:image/));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem('pdf-toolkit-theme')).toBe('dark');
  });
  it('keeps editing shortcuts out of text fields and lightbox zoom through rotation', () => {
    const { a, current } = setup();
    const input = document.createElement('textarea');
    document.body.append(input);
    act(() => { fireEvent.keyDown(input, { key: 'Delete' }); });
    input.remove();
    expect(current().stats.checkedOk).toHaveLength(4);
    act(() => { a.openLightbox('d1_p1'); a.cycleLightboxZoom(); a.cycleLightboxZoom();
      fireEvent.keyDown(window, { key: 'R', shiftKey: true }); });
    expect(current().state.lightboxScale).toBe(2);
    expect(current().state.pages[0].rot).toBe(270);
  });
});

describe('job lifecycle', () => {
  it('debounces checked-document estimates, ignores stale responses, and uses the latest result for splitting', async () => {
    vi.useFakeTimers();
    try {
      const completions: ((value: EstimateCompressionResult) => void)[] = [];
      const estimate = vi.spyOn(backend, 'estimateCompression').mockImplementation(() =>
        new Promise(resolve => completions.push(resolve)));
      const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      const { a, current } = setup();
      expect(current().compressEstimate).toEqual({ loading: false });
      act(() => { a.setMergeAlsoCompress(true); a.setCompressPreset('balanced'); });
      expect(current().compressEstimate).toEqual({ loading: true });
      await advance(119);
      expect(estimate).not.toHaveBeenCalled();
      act(() => a.setCompressPreset('5mb'));
      await advance(120);
      expect(estimate.mock.calls[0][0].docs).toHaveLength(4);
      act(() => a.toggleDocChecked('d2'));
      await advance(120);
      const checked = current().stats.checkedOk.map(d => d.path).sort();
      expect(estimate.mock.calls[1][0].docs.map(d => d.path)).toEqual(checked);
      expect(estimate.mock.calls[1][0].preset).toBe('5mb');
      const measured = { beforeBytes: 37 * MB, estimatedAfterBytes: 8 * MB, savedPct: 78, imageSharePct: 92, lowPotential: false, note: '측정 완료' };
      await act(async () => { completions[1](measured); });
      await act(async () => { completions[0]({ ...measured, estimatedAfterBytes: 28 * MB }); });
      expect(current().compressEstimate).toEqual({ loading: false, result: measured });
      act(() => a.switchToSplitForTarget());
      expect(current().state.splitEvery).toBe(6);
      expect(current().compressEstimate).toEqual({ loading: false });
      await advance(120);
      expect(estimate).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
  it('keeps the document-wide estimate through range edits and document reordering', async () => {
    vi.useFakeTimers();
    try {
      const estimate = vi.spyOn(backend, 'estimateCompression');
      const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      const { a, current } = setup();
      act(() => { a.selectTool('compress'); a.setViewMode('table'); });
      await advance(80);
      act(() => { a.setDocRange('d1', '1-'); a.setDocRange('d1', '1-2'); });
      await advance(40);
      expect(estimate).toHaveBeenCalledTimes(1);
      const result = current().compressEstimate.result;
      expect(result).toBeDefined();
      act(() => { a.applySort('size'); a.moveDoc(0, 1); a.setDocRange('d2', '1'); });
      expect(current().compressEstimate.result).toBe(result);
      await advance(200);
      expect(estimate).toHaveBeenCalledTimes(1);
      act(() => a.setCompressPreset('balanced'));
      await advance(120);
      expect(estimate).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
  it('opens the completed output using its final path', async () => {
    const open = vi.spyOn(backend, 'openOutputFile').mockResolvedValue(undefined);
    const { a, current } = setup();
    await act(() => a.openOutputFile());
    expect(open).not.toHaveBeenCalled();
    await act(() => a.executeJob());
    await act(() => a.openOutputFile());
    expect(open).toHaveBeenCalledWith(current().state.done?.primaryOutputPath);
    expect(current().state.toast).toContain('파일 열기 미리보기');
    expect(current().state.done?.detail).toContain('미리보기');
    expect(current().state.done?.rasterized).toBe(false);
    expect(current().state.done?.outputDir).toContain('미리보기');
    await act(() => a.openResultFolder());
    expect(current().state.toast).toContain('저장 위치 미리보기');
    await act(() => a.exportSinglePage('d1_p1', 'png'));
    expect(current().state.toast).toContain('저장 미리보기');
  });
  it('forwards native rasterization to the completion summary', async () => {
    vi.spyOn(backend, 'executeJob').mockImplementation(async req => ({
      jobId: req.jobId, ok: true, cancelled: false, outputPaths: ['result.pdf'], primaryOutputPath: 'result.pdf',
      outputDir: '.', beforeBytes: 11 * MB, afterBytes: 4 * MB, durationMs: 200, pageCount: req.pages.length,
      fileCount: 1, autoFixedRotCount: 0, rasterized: true,
    }));
    const { a, current } = setup();
    act(() => a.selectTool('compress'));
    await act(() => a.executeJob());
    expect(current().state.done?.rasterized).toBe(true);
  });
  it('blocks invalid jobs at the action entry point', async () => {
    const { a, current } = setup();
    const execute = vi.spyOn(backend, 'executeJob');
    act(() => a.setDocRange('d1', '1-99'));
    await act(() => a.executeJob());
    expect(execute).not.toHaveBeenCalled();
    expect(current().state.done).toBeNull();
  });
  it('cancels the running job without applying a partial rotation fix', async () => {
    const { a, current } = setup();
    let running!: Promise<void>;
    act(() => { running = a.executeJob(); });
    expect(current().state.isBusy).toBe(true);
    await act(async () => { await a.cancelJob(); await running; });
    expect(current().state.done).toBeNull();
    expect(current().state.isBusy).toBe(false);
    expect(current().state.pages[1].rot).toBe(90);
  });
  it('preserves manual rotation in the merge request, completion summary, board and undo', async () => {
    const { a, current } = setup();
    const execute = vi.spyOn(backend, 'executeJob');
    act(() => { a.rotatePage('d1_p1', 90); a.setMergeAutoFixRot(true); });
    expect(current().stats.rotPages.map(p => p.uid)).toEqual(['d1_p2']);
    await act(() => a.executeJob());
    const req = execute.mock.calls[0][0];
    expect(req.mergeAutoFixRot).toBe(true);
    expect(req.pages.slice(0, 2).map(p => [p.pageNumber, p.rotation])).toEqual([[1, 90], [2, 0]]);
    expect(current().state.done?.detail).toContain('기울어짐 1쪽 자동 교정');
    expect(current().state.pages[0]).toMatchObject({ rot: 90, userRotated: true });
    expect(current().state.pages[1]).toMatchObject({ rot: 0, intrinsicRot: 0, userRotated: false });
    act(() => a.undo());
    expect(current().state.pages[0]).toMatchObject({ rot: 90, userRotated: true });
    expect(current().state.pages[1]).toMatchObject({ rot: 90, intrinsicRot: 90, userRotated: false });
  });
  it('serializes only extracted pages in board order with current rotations', async () => {
    const { a, current } = setup();
    const execute = vi.spyOn(backend, 'executeJob');
    act(() => { a.selectTool('split'); a.setSplitMode('range'); a.setSplitRange('1, 3');
      a.movePages(['d1_p1'], 'd1_p3'); });
    await act(() => a.executeJob());
    const req = execute.mock.calls[0][0];
    expect(req.pages.map(p => [p.pageNumber, p.rotation])).toEqual([[2, 90], [3, 0]]);
    expect(current().state.done?.beforeMB).toBe('42.8');
    expect(current().state.done?.afterMB).toBe('1.6');
  });
});

describe('localization', () => {
  afterEach(() => { act(() => setLocalePref('ko')); });
  it('produces English toasts, summaries and output names after switching to English', async () => {
    const { a, current } = setup();
    act(() => setLocalePref('en'));
    await act(() => a.addFiles(['C:\\docs\\notes.txt']));
    expect(current().state.toast).toBe('Please choose PDF or image files (JPG, PNG, WebP, BMP).');
    expect(current().resolvedOutputFileName).toBe('2026_근로계약서_최종_merged.pdf');
    await act(() => a.executeJob());
    expect(current().state.done?.detail).toBe('Merged 14 pages · preview');
    expect(current().state.toast).toBe('Merged 14 pages · preview complete');
    act(() => setLocalePref('ko'));
    act(() => a.rotatePage('d1_p1', 90));
    act(() => a.undo());
    expect(current().state.toast).toBe('마지막 편집을 되돌렸습니다.');
  });
  it('rebuilds command palette labels when the language changes', () => {
    const { current } = setup();
    expect(current().commands.find(c => c.id === 'undo')?.label).toBe('마지막 편집 되돌리기');
    act(() => setLocalePref('en'));
    const undo = current().commands.find(c => c.id === 'undo');
    expect(undo?.label).toBe('Undo last edit');
    expect(undo?.keywords).toContain('마지막 편집 되돌리기');
    expect(current().commands.find(c => c.id === 'skipBlank')?.kbd).toBe('Blank');
  });
});
