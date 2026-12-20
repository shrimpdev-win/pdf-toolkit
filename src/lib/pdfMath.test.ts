import { describe, expect, it } from 'vitest';
import { initialState, scenarioState } from '../state/model';
import { computeStats, defaultViewForTool, getVisibleBoardPages, pageFallbackSvg, parseRangeInfo, planSplitForTarget, resolvedOutName } from './pdfMath';
import { MB } from './samples';
import type { DocKind } from '../types/pdf';

describe('range grammar', () => {
  it('deduplicates overlapping inclusive ranges', () => {
    const { valid, set } = parseRangeInfo(' 1 - 3, 5, 2-3 ', 5);
    expect(valid).toBe(true);
    expect([...set]).toEqual([1, 2, 3, 5]);
  });
  it.each(['', '1-6', '1-3,', 'abc', '0', '4-2', '1.5', '2,,3'])('rejects %j', range => {
    expect(parseRangeInfo(range, 5).valid).toBe(false);
  });
});

describe('output estimates', () => {
  it('uses decimal submission thresholds and reports the actual number of page groups', () => {
    expect(5 * MB).toBe(5_000_000);
    expect(planSplitForTarget(6, 15.1, 5)).toEqual({ pagesPerFile: 2, fileCount: 3 });
    expect(planSplitForTarget(1, 15.1, 5)).toEqual({ pagesPerFile: 1, fileCount: 1 });
    expect(planSplitForTarget(0, 15.1, 5)).toEqual({ pagesPerFile: 1, fileCount: 0 });
  });
  it('subtracts an excluded page once and keeps unchecked row sizes', () => {
    const s = scenarioState(initialState(), 'default');
    s.docs[0].range = '1-4,2';
    const before = computeStats(s);
    expect(before.effectivePages).toBe(14);
    expect(before.totalMB).toBeCloseTo(42.8);
    s.pages[1].excluded = true;
    const after = computeStats(s);
    expect(after.totalMB).toBeCloseTo(before.totalMB - 0.8);
    s.docs[0].checked = false;
    const unchecked = computeStats(s);
    expect(unchecked.docOwnActiveCounts.get('d1')).toBe(3);
    expect(unchecked.docActiveCounts.get('d1')).toBe(0);
    expect(unchecked.totalMB).toBeCloseTo(39.6);
  });
  it('calculates extraction by the size of the source pages in active order', () => {
    const s = scenarioState(initialState(), 'default');
    s.tool = 'split'; s.splitMode = 'range'; s.splitRange = '1,4';
    s.pages[0].excluded = true;
    const st = computeStats(s);
    expect(st.splitSelectedPages.map(p => p.uid)).toEqual(['d1_p2', 'd2_p1']);
    expect(st.splitOutPages).toBe(2);
    expect(st.splitEstMB).toBeCloseTo(3.5);
    expect(resolvedOutName(s, st)).toBe('2026_근로계약서_최종_추출_2쪽.pdf');
  });
  it('blocks the whole job for an invalid checked range and hides those pages', () => {
    const s = scenarioState(initialState(), 'default');
    s.docs[0].range = 'bad';
    const st = computeStats(s);
    expect(st.hasInvalidRange).toBe(true);
    expect(st.runnableCount).toBe(0);
    expect(getVisibleBoardPages(s, st).some(p => p.docId === 'd1')).toBe(false);
    s.docs[0].checked = false;
    expect(computeStats(s).runnableCount).toBe(10);
  });
  it('counts selected images and resolves generated and custom names', () => {
    const s = scenarioState(initialState(), 'default');
    s.tool = 'image'; s.imgScope = 'picked'; s.pages[0].picked = true;
    expect(computeStats(s).imgOutCount).toBe(1);
    s.imgDpi = 300;
    s.imgFmt = 'png';
    expect(resolvedOutName(s, computeStats(s))).toBe('2026_근로계약서_최종_이미지\\2026_근로계약서_최종_001.png');
    s.outNameCustom = '내문서.png';
    expect(resolvedOutName(s, computeStats(s))).toBe(s.outNameCustom);
  });
  it('only exposes a goal during compression and supplies exactly 186 stress pages', () => {
    const s = scenarioState(initialState(), 'stress');
    s.compressGoalLimit = 5; s.compressPreset = '5mb'; s.mergeAlsoCompress = true;
    const st = computeStats(s);
    expect(s.docs).toHaveLength(24);
    expect(st.effectivePages).toBe(186);
    expect(st.targetLimit).toBe(5);
    s.mergeAlsoCompress = false;
    expect(computeStats(s).targetLimit).toBeNull();
  });
  it('uses the table threshold and renders distinct SVG fallback documents', () => {
    expect(defaultViewForTool('merge', 6, 'all')).toBe('table');
    expect(defaultViewForTool('split', 6, 'all')).toBe('board');
    expect(defaultViewForTool('image', 2, 'picked')).toBe('board');
    expect(defaultViewForTool('merge', 2, 'all')).toBe('list');
    expect(defaultViewForTool('compress', 24, 'all')).toBe('compare');
    const kinds: DocKind[] = ['contract', 'cert', 'portfolio', 'worksheet', 'general'];
    const images = kinds.map(kind => pageFallbackSvg(kind, '#112233', 5, false));
    expect(new Set(images).size).toBe(5);
    expect(pageFallbackSvg('contract', '#112233', 5, true)).toContain('빈 페이지');
  });
});
