import { describe, expect, it } from 'vitest';
import { initialState, scenarioState } from '../state/model';
import { arePagesMixed, computeStats, protectTargets, recommendTool, resolvedOutName, viewsForTool } from './pdfMath';
import type { Scenario } from './samples';

const state = (scenario: Scenario) => scenarioState(initialState(), scenario);

describe('six tools', () => {
  it('offers the comparison only for compression and a single list for passwords', () => {
    expect(viewsForTool('compress')).toEqual(['compare', 'list', 'table']);
    expect(viewsForTool('protect')).toEqual(['list']);
    for (const tool of ['merge', 'organize', 'split', 'image'] as const) expect(viewsForTool(tool)).toEqual(['list', 'board', 'table']);
  });
  it('locks only open PDFs and unlocks only PDFs that have a password', () => {
    const s = state('error');
    s.docs[1].unlockSession = 1;
    expect(protectTargets(s).map(d => d.id)).toEqual(['d1', 'd3', 'd4']);
    s.protectMode = 'unlock';
    expect(protectTargets(s).map(d => d.id)).toEqual(['d2', 'd5']);
    s.tool = 'protect';
    expect(resolvedOutName(s, computeStats(s))).toBe('사업자등록증_통장사본_해제.pdf');
    expect(protectTargets(state('mixed')).map(d => d.sourceType)).toEqual(['pdf', 'pdf']);
  });
  it('does not let a bad page range block the password tool, which copies whole files', () => {
    const s = state('default');
    s.docs[0].range = 'bad';
    expect(computeStats(s).runnableCount).toBe(0);
    s.tool = 'protect';
    expect(computeStats(s).runnableCount).toBe(4);
  });
  it('makes at most one factual suggestion for the open files', () => {
    const suggest = (scenario: Scenario, ids?: string[]) => {
      const s = state(scenario), docs = s.docs.filter(d => !ids || ids.includes(d.id));
      return recommendTool(docs, s.pages.filter(p => docs.some(d => d.id === p.docId)));
    };
    expect(suggest('empty')).toBeNull();
    expect(suggest('default')).toEqual({ tool: 'merge', reason: '파일 4개를 하나로' });
    expect(suggest('default', ['d3'])).toEqual({ tool: 'compress', reason: '지금 31.6 MB' });
    expect(suggest('default', ['d1'])).toEqual({ tool: 'organize', reason: '손볼 쪽 2개' });
    expect(suggest('default', ['d2'])).toBeNull();
    expect(suggest('error', ['d5'])?.tool).toBe('protect');
    expect(suggest('error', ['d6'])).toBeNull();
    expect(suggest('mixed', ['d2'])?.tool).toBe('merge');
  });
  it('detects pages of different documents that no longer follow the document order', () => {
    const s = state('default');
    expect(arePagesMixed(s.docs, s.pages)).toBe(false);
    expect(arePagesMixed(s.docs, [s.pages[1], s.pages[0], ...s.pages.slice(2)])).toBe(false);
    expect(arePagesMixed(s.docs, [...s.pages.slice(1), s.pages[0]])).toBe(true);
  });
});
