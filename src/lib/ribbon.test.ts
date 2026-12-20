import { describe, expect, it } from 'vitest';
import { initialState, scenarioState } from '../state/model';
import type { AppState } from '../types/pdf';
import { computeStats } from './pdfMath';
import { compressBar, ribbonGroups } from './ribbon';
import type { Scenario } from './samples';

const groups = (scenario: Scenario, change: Partial<AppState>) => {
  const s = { ...scenarioState(initialState(), scenario), ...change };
  return ribbonGroups(s, computeStats(s));
};
const weights = (list: ReturnType<typeof groups>) => list.map(g => g.map(s => s.weight));

describe('result strip', () => {
  it('draws one strip per output file with one segment per document run', () => {
    expect(weights(groups('default', { tool: 'merge' }))).toEqual([[4, 2, 6, 2]]);
    expect(weights(groups('default', { tool: 'split', splitMode: 'every', splitEvery: 5 }))).toEqual([[4, 1], [1, 4], [2, 2]]);
    expect(weights(groups('default', { tool: 'split', splitMode: 'cut', splitCuts: [3, 5] }))).toEqual([[4], [2], [6, 2]]);
    expect(groups('default', { tool: 'image' })).toHaveLength(14);
    expect(groups('stress', { tool: 'image' })).toHaveLength(1);
    expect(groups('default', { tool: 'split', splitMode: 'pick' })).toEqual([]);
  });
  it('shows exactly the files the password tool will write', () => {
    expect(groups('error', { tool: 'protect', protectMode: 'lock' })).toHaveLength(4);
    expect(groups('error', { tool: 'protect', protectMode: 'unlock' }).map(g => g[0].colorIndex)).toEqual([5]);
  });
  it('keeps the target mark inside the compression bar', () => {
    expect(compressBar(40, 20, 10)).toEqual({ before: 100, after: 50, target: 25 });
    expect(compressBar(4, 3, 10).target).toBeLessThan(100);
    expect(compressBar(0, 0, null)).toEqual({ before: 0, after: 0, target: null });
  });
});
