import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as backend from '../lib/backend';
import { computeStats } from '../lib/pdfMath';
import { MB, mockInspect } from '../lib/samples';
import type { CompressCompareResult, ExecuteJobResult, InspectPdfResult } from '../types/pdf';
import { makeRequest } from './model';
import { createStore, type ToolkitStore } from './store';
import { usePdfToolkit } from './usePdfToolkit';

const SECRET = 'S3cret-비밀';
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear(); });

function later<T>() {
  let resolve!: (value: T) => void, reject!: (e: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
const result = (change: Partial<ExecuteJobResult> = {}): ExecuteJobResult => ({
  jobId: '', ok: true, cancelled: false, outputPaths: ['C:\\out.pdf'], primaryOutputPath: 'C:\\out.pdf', outputDir: 'C:\\',
  beforeBytes: 10 * MB, afterBytes: 5 * MB, durationMs: 1, pageCount: 1, fileCount: 1, autoFixedRotCount: 0, ...change,
});

describe('password session of unlocked files', () => {
  async function unlocked() {
    const store = createStore();
    store.actions.loadSampleScenario('error');
    await store.actions.unlockLockedDoc('d5', SECRET);
    expect(store.passwordOf('d5')).toBe(SECRET);
    return { store, a: store.actions, s: store.getState };
  }
  function expectForgotten(store: ToolkitStore) {
    const s = store.getState();
    expect(store.passwordOf('d5')).toBeUndefined();
    expect(s.docs.find(d => d.id === 'd5')).toMatchObject({ status: 'locked' });
    expect(s.docs.some(d => d.unlockSession !== undefined)).toBe(false);
    expect(s.pages.some(p => p.docId === 'd5')).toBe(false);
    expect(s.pages.some(p => p.uid === s.focusPageUid)).toBe(true);
    expect(JSON.stringify(s)).not.toContain(SECRET);
  }

  it('sends the password with the job but never keeps it in the state', async () => {
    const { store, a, s } = await unlocked();
    expect(JSON.stringify(s())).not.toContain(SECRET);
    const execute = vi.spyOn(backend, 'executeJob').mockResolvedValue(result());
    await a.executeJob();
    const sent = execute.mock.calls[0][0].pages.filter(p => p.docPath.includes('급여명세서'));
    expect(sent.map(p => p.password)).toEqual([SECRET, SECRET, SECRET]);
    expect(s().done).not.toBeNull();
    expectForgotten(store);
  });
  it.each([
    ['cancelled', () => Promise.resolve(result({ ok: false, cancelled: true }))],
    ['failed', () => Promise.reject(new Error('disk full'))],
  ])('forgets it when the job is %s', async (_, outcome) => {
    const { store, a, s } = await unlocked();
    vi.spyOn(backend, 'executeJob').mockImplementation(outcome);
    await a.executeJob();
    expect(s().done).toBeNull();
    expectForgotten(store);
  });
  it.each(['tool', 'home'] as const)('forgets it when leaving (%s), also after coming back and undoing', async leave => {
    const { store, a } = await unlocked();
    a.rotateDoc('d5');
    a.focusDoc('d5');
    if (leave === 'tool') a.selectTool('organize'); else a.setScreen('hub');
    expectForgotten(store);
    a.setScreen('work'); a.selectTool('merge');
    expectForgotten(store);
    a.undo(); // Back to "unlocked, not rotated": the snapshot must not reopen the file.
    expect(store.passwordOf('d5')).toBeUndefined();
    expect(store.getState().docs.find(d => d.id === 'd5')?.status).toBe('locked');
    expect(store.getState().pages.some(p => p.docId === 'd5')).toBe(false);
  });
  it('keeps the session while the same tool is chosen again', async () => {
    const { store, a, s } = await unlocked();
    a.selectTool('merge');
    expect(store.passwordOf('d5')).toBe(SECRET);
    expect(s().docs.find(d => d.id === 'd5')?.status).toBe('ok');
  });
  it('moves split cuts along when the pages of a locked-again file disappear', async () => {
    const { a, s } = await unlocked();
    for (const index of [4, 3, 2, 1]) a.moveDoc(index, -1);
    expect(s().docs[0].id).toBe('d5');
    a.cutAtDocumentBoundaries();
    expect(s().splitCuts).toEqual([2, 6, 8, 14]);
    a.selectTool('split');
    expect(s().splitCuts).toEqual([3, 5, 11]);
  });
  it.each(['accepted', 'refused'])('ignores an answer that is %s after the tool changed', async outcome => {
    const store = createStore(), a = store.actions;
    a.loadSampleScenario('error');
    const answer = later<InspectPdfResult>();
    vi.spyOn(backend, 'unlockPdf').mockReturnValue(answer.promise);
    const pending = a.unlockLockedDoc('d5', SECRET);
    a.selectTool('organize');
    if (outcome === 'accepted') answer.resolve(mockInspect(store.getState().docs[4].path, true));
    else answer.reject(new Error('wrong'));
    await pending;
    expectForgotten(store);
    expect(store.getState()).toMatchObject({ pwErrId: '', toast: null });
  });
  it('asks for estimates with the password but keys them by document and session only', async () => {
    vi.useFakeTimers();
    const estimate = vi.spyOn(backend, 'estimateCompression');
    const stringify = vi.spyOn(JSON, 'stringify');
    const { result: hook } = renderHook(() => usePdfToolkit());
    const a = hook.current.actions;
    act(() => a.loadSampleScenario('error'));
    await act(() => a.unlockLockedDoc('d5', SECRET));
    act(() => a.setMergeAlsoCompress(true));
    await act(async () => { await vi.advanceTimersByTimeAsync(120); });
    expect(estimate.mock.calls[0][0].docs.map(d => d.password)).toContain(SECRET);
    expect(stringify).toHaveBeenCalled();
    expect(stringify.mock.results.map(r => String(r.value)).join()).not.toContain(SECRET);
    act(() => a.setScreen('hub'));
    act(() => a.setScreen('work'));
    await act(async () => { await vi.advanceTimersByTimeAsync(120); });
    expect(estimate).toHaveBeenCalledTimes(2);
    expect(estimate.mock.calls[1][0].docs).toHaveLength(4);
    expect(estimate.mock.calls[1][0].docs.every(d => d.password === undefined)).toBe(true);
  });
});

describe('pages that commands act on', () => {
  function board() {
    const store = createStore(), a = store.actions;
    a.loadSampleScenario('default'); a.selectTool('organize');
    const page = (uid: string) => store.getState().pages.find(p => p.uid === uid)!;
    return { a, s: store.getState, page };
  }
  it('leaves a deselected page alone: rotate, exclude and move only touch the selection', () => {
    const { a, s, page } = board();
    a.selectPage('d1_p1'); a.selectPage('d1_p3', 'toggle'); a.selectPage('d1_p3', 'toggle');
    expect(s()).toMatchObject({ selectedUids: ['d1_p1'], focusPageUid: 'd1_p1', selectAnchor: 'd1_p1' });
    a.toggleExcludeSelection();
    expect([page('d1_p1').excluded, page('d1_p3').excluded]).toEqual([true, false]);
    a.undo();
    expect(s().pages.some(p => p.excluded)).toBe(false);
    expect(s().canUndo).toBe(false);
    a.rotateSelection(90);
    expect([page('d1_p1').rot, page('d1_p3').rot]).toEqual([90, 0]);
    a.moveSelectionTo(4);
    expect(s().pages.slice(0, 4).map(p => p.uid)).toEqual(['d1_p2', 'd1_p3', 'd1_p4', 'd1_p1']);
  });
  it('uses the focused page only when it is visible and nothing is selected', () => {
    const { a, s, page } = board();
    a.selectPage('d1_p1'); a.focusPage('d2_p1');
    a.rotateSelection(90);
    expect([page('d1_p1').rot, page('d2_p1').rot]).toEqual([90, 0]);
    a.clearSelection();
    a.rotateSelection(90);
    expect(page('d2_p1').rot).toBe(90);
    a.toggleDocChecked('d2');
    const before = s().pages;
    a.rotateSelection(90);
    expect(s().pages).toBe(before);
  });
  it('forgets the range start when the last selected page is deselected', () => {
    const { a, s } = board();
    a.selectPage('d1_p2'); a.selectPage('d1_p2', 'toggle');
    expect(s()).toMatchObject({ selectedUids: [], selectAnchor: null });
    a.selectPage('d1_p4', 'range');
    expect(s().selectedUids).toEqual(['d1_p4']);
  });
});

describe('comparison and saved file', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(200); });
  /** One checked PDF in the comparison view, with a native side that names its candidates c1, c2, … */
  function comparing() {
    const native = { version: 1, size: 12 * MB, rasterized: false };
    const answer = (): CompressCompareResult => ({ beforeDataUrl: 'data:,b', afterDataUrl: 'data:,a', dpiLabel: '', beforeBytes: 31.6 * MB,
      estimatedAfterBytes: native.size, actualAfterBytes: native.size, candidateId: 'c' + native.version, rasterized: native.rasterized, targetMissed: true });
    const compare = vi.spyOn(backend, 'renderCompressCompare').mockImplementation(async () => answer());
    const execute = vi.spyOn(backend, 'executeJob').mockImplementation(async () => result({ afterBytes: native.size }));
    const { result: hook } = renderHook(() => usePdfToolkit());
    const a = hook.current.actions;
    act(() => {
      a.loadSampleScenario('default');
      for (const id of ['d1', 'd2', 'd4']) a.toggleDocChecked(id);
      a.selectTool('compress'); a.setCompressPreset('5mb');
    });
    return { ui: () => hook.current, a, native, answer, compare, execute, ids: () => execute.mock.calls.map(([r]) => r.candidateId) };
  }

  it('saves the same compared file twice in a row', async () => {
    const { ui, a, ids } = comparing();
    await settle();
    expect(ui().outlook).toMatchObject({ measured: true, bytes: 12 * MB });
    await act(() => a.executeJob());
    act(() => a.dismissDone());
    await settle();
    expect(ui().outlook?.measured).toBe(true);
    await act(() => a.executeJob());
    expect(ids()).toEqual(['c1', 'c1']);
  });
  it('drops the measured size together with the candidate on edit and undo, then compares again', async () => {
    const { ui, a, compare, native } = comparing();
    await settle();
    act(() => a.rotateDoc('d3'));
    expect(ui().outlook?.measured ?? false).toBe(false);
    expect(ui().comparePreview.loading).toBe(true);
    expect(ui().comparePreview.result).toBeUndefined();
    act(() => a.undo());
    expect(ui().outlook?.measured ?? false).toBe(false);
    const calls = compare.mock.calls.length;
    native.version = 2; native.size = 11 * MB;
    await settle();
    expect(compare).toHaveBeenCalledTimes(calls + 1);
    expect(ui().outlook).toMatchObject({ measured: true, bytes: 11 * MB });
    expect(makeRequest(ui().state, computeStats(ui().state), 'j').candidateId).toBe('c2');
  });
  it('drops an answer for pages that were edited meanwhile', async () => {
    const { ui, a, compare, answer } = comparing();
    const slow = later<CompressCompareResult>();
    compare.mockReturnValueOnce(slow.promise);
    await settle();
    expect(compare).toHaveBeenCalledTimes(1);
    await act(async () => { a.rotateDoc('d3'); slow.resolve(answer()); });
    expect(ui().state.compareCandidate).toBeNull();
    expect(ui().comparePreview.loading).toBe(true);
  });
  it('does not save when the native side no longer has the compared file, and shows the new size first', async () => {
    const { ui, a, native, execute, ids } = comparing();
    await settle();
    native.version = 2; native.size = 13 * MB; // Expired cache or changed source file.
    await act(() => a.executeJob());
    expect(execute).not.toHaveBeenCalled();
    expect(ui().state).toMatchObject({ isBusy: false, done: null, compareCandidate: null });
    expect(ui().state.toast).toContain('저장하지 않았습니다');
    await settle();
    expect(ui().outlook).toMatchObject({ measured: true, bytes: 13 * MB });
    await act(() => a.executeJob());
    expect(ids()).toEqual(['c2']);
  });
  it('can be cancelled while the compared file is being checked', async () => {
    const { ui, a, compare, answer, execute } = comparing();
    await settle();
    const check = later<CompressCompareResult>();
    compare.mockReturnValueOnce(check.promise);
    let running!: Promise<void>;
    act(() => { running = a.executeJob(); });
    await act(async () => { await a.cancelJob(); check.resolve(answer()); await running; });
    expect(execute).not.toHaveBeenCalled();
    expect(ui().state).toMatchObject({ isBusy: false, toast: '작업을 취소했습니다.' });
  });
});

describe('agreement to turn pages into pictures', () => {
  const allowed = () => {
    const store = createStore(), a = store.actions;
    a.loadSampleScenario('default'); a.selectTool('compress'); a.setCompressPreset('5mb'); a.setTextPolicy('allowRaster');
    const next = () => makeRequest(store.getState(), computeStats(store.getState()), 'next').textPolicy;
    expect(next()).toBe('allowRaster');
    return { store, a, next };
  };
  it.each([
    ['finished', () => Promise.resolve(result({ rasterized: true }))],
    ['was cancelled', () => Promise.resolve(result({ ok: false, cancelled: true }))],
    ['was refused', () => Promise.resolve(result({ ok: false, errorMessage: 'no' }))],
    ['failed', () => Promise.reject(new Error('disk full'))],
  ])('ends with a job that %s', async (_, outcome) => {
    const { a, next } = allowed();
    const execute = vi.spyOn(backend, 'executeJob').mockImplementation(outcome);
    await a.executeJob();
    expect(execute.mock.calls[0][0].textPolicy).toBe('allowRaster');
    expect(next()).toBe('preserve');
  });
  it.each(['ultra', 'high', 'balanced'] as const)('is neither accepted nor carried over by "%s", which has no target', preset => {
    const { store, a, next } = allowed();
    a.setCompressPreset(preset);
    a.setTextPolicy('allowRaster');
    expect(store.getState().textPolicy).toBe('preserve');
    a.setCompressPreset('5mb');
    expect(next()).toBe('preserve');
  });
});
