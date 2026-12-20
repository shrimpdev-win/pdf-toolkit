import { afterEach, describe, expect, it, vi } from 'vitest';
import * as backend from '../lib/backend';
import { computeStats } from '../lib/pdfMath';
import { MB } from '../lib/samples';
import { candidateSignature, makeRequest, targetBytesOf } from './model';
import { compressOutlook } from './outlook';
import { createStore, type ToolkitStore } from './store';

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });
function open() {
  const store = createStore();
  store.actions.loadSampleScenario('default');
  return { a: store.actions, s: store.getState, store };
}
const request = (store: ToolkitStore) => makeRequest(store.getState(), computeStats(store.getState()), 'job');
const order = (store: ToolkitStore, n = 5) => store.getState().pages.slice(0, n).map(p => p.uid);

describe('adding files', () => {
  it('adds PDFs and images, names the rejected file and starts the tool it was dropped on', async () => {
    const { actions: a, getState: s } = createStore();
    expect(await a.addFiles(['C:\\a.pdf', 'C:\\사진.PNG', 'C:\\메모.txt'])).toBe(true);
    expect(s().screen).toBe('hub');
    expect(s().docs.map(d => d.sourceType)).toEqual(['pdf', 'image']);
    expect(s().toast).toBe('파일 2개를 추가했습니다. 메모.txt은(는) 열 수 없는 형식입니다.');
    expect(await a.addFiles(['C:\\b.pdf'], { tool: 'split' })).toBe(true);
    expect(s()).toMatchObject({ screen: 'work', tool: 'split', viewMode: 'board' });
    expect(await a.addFiles(['C:\\b.docx'])).toBe(false);
    expect(s().docs).toHaveLength(3);
  });
  it('stays home when the file dialog of a tile is cancelled', async () => {
    const pick = vi.spyOn(backend, 'pickFiles').mockResolvedValueOnce([]).mockResolvedValueOnce(['C:\\a.pdf']);
    const { actions: a, getState: s } = createStore();
    await a.openTool('protect');
    expect(s()).toMatchObject({ screen: 'hub', docs: [] });
    await a.openTool('compress');
    expect(pick).toHaveBeenLastCalledWith('compress', false);
    expect(s()).toMatchObject({ screen: 'work', tool: 'compress', viewMode: 'compare' });
  });
});

describe('page selection and moves', () => {
  it('selects with click, Ctrl and Shift and moves the group as one undo step', () => {
    const { a, s, store } = open();
    a.selectTool('organize');
    a.selectPage('d1_p1'); a.selectPage('d1_p3', 'toggle');
    expect(s().selectedUids).toEqual(['d1_p1', 'd1_p3']);
    a.movePages(s().selectedUids, 'd2_p1');
    expect(order(store)).toEqual(['d1_p2', 'd1_p4', 'd1_p1', 'd1_p3', 'd2_p1']);
    expect(s().announce).toBe('2쪽을 옮겼습니다. 이제 3번째입니다.');
    a.undo();
    expect(order(store)).toEqual(['d1_p1', 'd1_p2', 'd1_p3', 'd1_p4', 'd2_p1']);
    expect(s().canUndo).toBe(false);
    a.selectPage('d1_p2'); a.selectPage('d1_p4', 'range');
    expect(s().selectedUids).toEqual(['d1_p2', 'd1_p3', 'd1_p4']);
    a.selectPage('d1_p3', 'toggle');
    expect(s().selectedUids).toEqual(['d1_p2', 'd1_p4']);
  });
  it('steps and jumps by position without recording moves that change nothing', () => {
    const { a, s, store } = open();
    a.selectTool('organize'); a.selectPage('d1_p1');
    a.moveSelectionBy(-1);
    expect(s().canUndo).toBe(false);
    a.moveSelectionBy(1);
    expect(order(store, 2)).toEqual(['d1_p2', 'd1_p1']);
    a.moveSelectionTo(1);
    expect(order(store, 2)).toEqual(['d1_p1', 'd1_p2']);
    a.moveSelectionTo(999);
    expect(s().pages.at(-1)?.uid).toBe('d1_p1');
  });
  it('rotates and excludes the whole selection at once', () => {
    const { a, s } = open();
    a.selectTool('organize'); a.selectPage('d2_p1'); a.selectPage('d2_p2', 'toggle');
    a.rotateSelection(90); a.toggleExcludeSelection();
    const pages = () => s().pages.filter(p => p.docId === 'd2').map(p => [p.rot, p.excluded]);
    expect(pages()).toEqual([[90, true], [90, true]]);
    a.undo(); a.undo();
    expect(pages()).toEqual([[0, false], [0, false]]);
  });
  it('locks document moves while pages are mixed until the order is restored', () => {
    const { a, s } = open();
    a.movePages(['d1_p1'], null);
    a.moveDoc(0, 1); a.applySort('size');
    expect(s().docs.map(d => d.id)).toEqual(['d1', 'd2', 'd3', 'd4']);
    expect(s().toast).toContain('문서 순서로');
    a.restoreDocOrder(); a.moveDoc(0, 1);
    expect(s().docs.map(d => d.id)).toEqual(['d2', 'd1', 'd3', 'd4']);
  });
  it('never stores thumbnails in pages', () => {
    expect(Object.keys(open().s().pages[0]).filter(k => /thumb|url/i.test(k))).toEqual([]);
  });
});

describe('compression policy and candidates', () => {
  type Actions = ToolkitStore['actions'];
  const only = (a: Actions, keep: string) => ['d1', 'd2', 'd3', 'd4'].filter(id => id !== keep).forEach(id => a.toggleDocChecked(id));
  it('goes back to keeping text after a tool change, a preset without a target, going home and a finished job', async () => {
    const { a, s, store } = open();
    const allow = () => {
      a.selectTool('compress'); a.setCompressPreset('5mb'); a.setTextPolicy('allowRaster');
      expect(request(store).textPolicy).toBe('allowRaster');
    };
    allow(); a.selectTool('merge'); expect(s().textPolicy).toBe('preserve');
    allow(); a.setCompressPreset('balanced'); expect(s().textPolicy).toBe('preserve');
    allow(); a.setScreen('hub'); expect(s().textPolicy).toBe('preserve');
    allow(); await a.executeJob();
    expect(s().done).toMatchObject({ rasterized: true, preservedText: false });
    expect(s().textPolicy).toBe('preserve');
  });
  it('sends a custom target in bytes', () => {
    const { a, s, store } = open();
    a.selectTool('compress'); a.setCustomTargetMB(7.46);
    expect(s()).toMatchObject({ compressPreset: 'custom', customTargetMB: 7.5, compressGoalLimit: 7.5 });
    expect(request(store).targetBytes).toBe(7.5 * MB);
    a.setCustomTargetMB(0);
    expect(s().customTargetMB).toBe(7.5);
    a.setCompressPreset('5mb');
    expect(targetBytesOf(s())).toBeNull();
  });
  it('reuses a candidate only for the same whole, unedited document and settings', () => {
    const { a, s, store } = open();
    const compared = () => {
      store.patch({ compareCandidate: { id: 'c1', docId: 'd3', signature: candidateSignature(s(), 'd3'),
        actualAfterBytes: 12 * MB, rasterized: false, targetMissed: false } });
    };
    only(a, 'd3'); a.selectTool('compress'); compared();
    expect(request(store).candidateId).toBe('c1');
    a.setCompressPreset('5mb');
    expect(request(store).candidateId).toBeNull();
    a.rotatePage('d3_p1', 90); compared();
    expect(request(store).candidateId).toBeNull();
    a.undo(); compared();
    expect(request(store).candidateId).toBe('c1');
    a.toggleDocChecked('d1'); compared();
    expect(request(store).candidateId).toBeNull();
  });
  it('trusts a measured size only when the job is that one document', () => {
    const { a, s, store } = open();
    a.selectTool('compress'); a.setCompressPreset('5mb');
    const estimate = { beforeBytes: 40 * MB, estimatedAfterBytes: 21 * MB, savedPct: 48, imageSharePct: 70, lowPotential: false, note: '' };
    const compared = () => store.patch({ compareCandidate: { id: 'c1', docId: 'd3', signature: candidateSignature(s(), 'd3'),
      actualAfterBytes: 12 * MB, rasterized: false, targetMissed: true } });
    const outlook = () => compressOutlook(s(), computeStats(s()), estimate);
    compared();
    expect(outlook()).toMatchObject({ measured: false, bytes: 21 * MB, missed: true, splitParts: 5 });
    only(a, 'd3');
    // Unchecking the others outdated the measurement: its size and its id go together.
    expect(outlook()).toMatchObject({ measured: false, bytes: 21 * MB });
    expect(request(store).candidateId).toBeNull();
    compared();
    expect(outlook()).toMatchObject({ measured: true, bytes: 12 * MB, missed: true, splitParts: 3 });
    a.setCompressPreset('balanced');
    expect(outlook()).toMatchObject({ targetBytes: null, missed: false, splitParts: 0 });
  });
});
