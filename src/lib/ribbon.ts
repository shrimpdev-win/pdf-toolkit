/** Turns the current job into the small bar at the bottom of the workspace. Display only. */
import { protectTargets } from './pdfMath';
import type { AppState, ComputedStats, PdfPageItem } from '../types/pdf';

export interface RibbonSegment { colorIndex: number; weight: number }
export type RibbonGroup = RibbonSegment[];
/** Beyond this many output files the gaps would swallow the bar, so it is drawn as one strip. */
const MAX_GROUPS = 48;

function runs(pages: PdfPageItem[], color: (docId: string) => number): RibbonGroup {
  const result: RibbonGroup = [];
  let previous = '';
  for (const page of pages) {
    if (page.docId === previous) result[result.length - 1].weight++;
    else result.push({ colorIndex: color(page.docId), weight: 1 });
    previous = page.docId;
  }
  return result;
}

/** One group per output file; each group lists its pages as runs of the same document. */
export function ribbonGroups(state: AppState, stats: ComputedStats): RibbonGroup[] {
  const color = (id: string) => stats.docMap.get(id)?.colorIndex ?? 1;
  let groups: PdfPageItem[][] = [stats.activePages];
  if (state.tool === 'split') {
    const pages = stats.splitSelectedPages;
    groups = [pages];
    if (state.splitMode === 'every' || state.splitMode === 'cut') {
      const ends = state.splitMode === 'cut' ? new Set(state.splitCuts) : null;
      groups = [[]];
      pages.forEach((page, i) => {
        groups[groups.length - 1].push(page);
        const end = ends ? ends.has(i) : (i + 1) % Math.max(1, state.splitEvery) === 0;
        if (end && i < pages.length - 1) groups.push([]);
      });
    }
  } else if (state.tool === 'image') {
    groups = (state.imgScope === 'picked' ? stats.pickedPages : stats.activePages).map(p => [p]);
  } else if (state.tool === 'protect') {
    return protectTargets(state).slice(0, MAX_GROUPS).map(d => [{ colorIndex: d.colorIndex, weight: Math.max(1, d.pages) }]);
  }
  if (groups.length > MAX_GROUPS) groups = [groups.flat()];
  return groups.filter(g => g.length).map(g => runs(g, color));
}

/** Compression bar: everything is a percentage of the original size (or the target, if that is larger). */
export function compressBar(beforeBytes: number, afterBytes: number, targetBytes: number | null) {
  const scale = Math.max(beforeBytes, afterBytes, (targetBytes ?? 0) * 1.1, 1);
  const pct = (n: number) => Math.min(100, Math.max(0, n / scale * 100));
  return { after: pct(afterBytes), before: pct(beforeBytes), target: targetBytes === null ? null : pct(targetBytes) };
}
