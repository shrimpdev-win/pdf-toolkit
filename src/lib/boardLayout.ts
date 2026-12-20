/** Pure geometry and ordering for the virtualised page board. No DOM access, so every rule is unit-tested. */
import type { PdfPageItem } from '../types/pdf';

export const A4_RATIO = 842 / 595;
export const BOARD_PAD = 20;
export const ROW_GAP = 18;
/** Spine line + caption under each sheet. */
export const CAPTION_H = 30;
export const DRAG_THRESHOLD = 6;
export const AUTO_SCROLL_EDGE = 44;

export interface BoardGeometry {
  cols: number;
  gap: number;
  cellW: number;
  paperH: number;
  rowH: number;
  rows: number;
  totalH: number;
}

export function boardGeometry(width: number, count: number, thumbW: number, gap: number): BoardGeometry {
  const inner = Math.max(0, width - BOARD_PAD * 2);
  const cols = Math.max(1, Math.floor((inner + gap) / (thumbW + gap)));
  const stretched = (inner - gap * (cols - 1)) / cols;
  const cellW = Math.max(60, Math.floor(Math.min(stretched, thumbW * 1.3)));
  const paperH = Math.round(cellW * A4_RATIO);
  const rowH = paperH + CAPTION_H + ROW_GAP;
  const rows = Math.ceil(count / cols);
  return { cols, gap, cellW, paperH, rowH, rows, totalH: rows * rowH + BOARD_PAD * 2 - (rows ? ROW_GAP : 0) };
}

/** First and last (exclusive) row to render, with `overscan` rows on both sides. */
export function visibleRows(g: BoardGeometry, scrollTop: number, viewportH: number, overscan = 2): [number, number] {
  const first = Math.floor((scrollTop - BOARD_PAD) / g.rowH) - overscan;
  const last = Math.ceil((scrollTop + viewportH - BOARD_PAD) / g.rowH) + overscan;
  return [Math.min(Math.max(0, first), Math.max(0, g.rows - 1)), Math.min(g.rows, Math.max(0, last))];
}

export function cellPosition(g: BoardGeometry, index: number) {
  return {
    x: BOARD_PAD + (index % g.cols) * (g.cellW + g.gap),
    y: BOARD_PAD + Math.floor(index / g.cols) * g.rowH,
  };
}

/** Scroll offset that brings `index` fully into view, or the current offset when it already is. */
export function scrollToReveal(g: BoardGeometry, index: number, scrollTop: number, viewportH: number): number {
  const { y } = cellPosition(g, index);
  const top = y - BOARD_PAD;
  const bottom = y + g.paperH + CAPTION_H + BOARD_PAD;
  if (top < scrollTop) return Math.max(0, top);
  if (bottom > scrollTop + viewportH) return bottom - viewportH;
  return scrollTop;
}

export interface DropTarget {
  /** Insert before this visible index. `count` means the very end. */
  index: number;
  /** Insertion line position in board coordinates. */
  x: number;
  y: number;
}

export function dropTarget(g: BoardGeometry, count: number, x: number, y: number): DropTarget {
  const row = Math.max(0, Math.min(g.rows - 1, Math.floor((y - BOARD_PAD) / g.rowH)));
  const step = g.cellW + g.gap;
  const slot = Math.max(0, Math.min(g.cols, Math.round((x - BOARD_PAD + g.gap / 2) / step)));
  const index = Math.min(count, row * g.cols + slot);
  // Draw the line in the pointer's own row: the end of a row stays there instead of jumping to the next one.
  const column = index - row * g.cols;
  return { index, x: BOARD_PAD + column * step - g.gap / 2, y: BOARD_PAD + row * g.rowH };
}

/**
 * Moves `uids` (kept in their current relative order) in front of `beforeUid`; null appends after `lastVisibleUid`.
 * Returns the same array when nothing would change, so callers can skip the undo snapshot.
 */
export function reorderPages(
  pages: PdfPageItem[], uids: ReadonlySet<string>, beforeUid: string | null, lastVisibleUid?: string | null,
): PdfPageItem[] {
  const moving = pages.filter(p => uids.has(p.uid));
  if (!moving.length) return pages;
  const rest = pages.filter(p => !uids.has(p.uid));
  let at = rest.length;
  if (beforeUid !== null) {
    let i = pages.findIndex(p => p.uid === beforeUid);
    if (i < 0) return pages;
    while (i < pages.length && uids.has(pages[i].uid)) i++;
    if (i < pages.length) at = rest.indexOf(pages[i]);
  } else if (lastVisibleUid) {
    let i = pages.findIndex(p => p.uid === lastVisibleUid);
    while (i >= 0 && uids.has(pages[i].uid)) i--;
    at = i < 0 ? 0 : rest.indexOf(pages[i]) + 1;
  }
  const next = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  return next.every((p, i) => p === pages[i]) ? pages : next;
}

/** Sheet size inside a `boxW × boxH` cell, following the real page ratio after rotation. */
export function sheetSize(page: Pick<PdfPageItem, 'widthPt' | 'heightPt' | 'rot'>, boxW: number, boxH: number) {
  const sideways = page.rot % 180 !== 0;
  const w = (sideways ? page.heightPt : page.widthPt) || 595;
  const h = (sideways ? page.widthPt : page.heightPt) || 842;
  const scale = Math.min(boxW / w, boxH / h);
  const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale));
  // The bitmap itself is unrotated; CSS turns it inside the sheet.
  return { width, height, imageW: sideways ? height : width, imageH: sideways ? width : height };
}
