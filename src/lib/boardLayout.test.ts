import { describe, expect, it } from 'vitest';
import { initialState, scenarioState } from '../state/model';
import { BOARD_PAD, boardGeometry, CAPTION_H, cellPosition, dropTarget, reorderPages, scrollToReveal, sheetSize, visibleRows } from './boardLayout';

describe('virtual board geometry', () => {
  it.each([320, 560, 628, 880, 1200])('keeps every column inside a %ipx board', width => {
    const g = boardGeometry(width, 186, 132, 16);
    expect(cellPosition(g, g.cols - 1).x + g.cellW).toBeLessThanOrEqual(width - BOARD_PAD);
    expect(g.rows).toBe(Math.ceil(186 / g.cols));
  });
  it('mounts only the rows around the viewport', () => {
    const g = boardGeometry(880, 186, 132, 16);
    expect(visibleRows(g, 0, 600)[0]).toBe(0);
    const [first, last] = visibleRows(g, g.rowH * 10, 600);
    expect(first).toBeLessThanOrEqual(8);
    expect((last - first) * g.cols).toBeLessThan(60);
    expect(visibleRows(g, g.totalH, 600)[1]).toBe(g.rows);
    expect(visibleRows(boardGeometry(880, 0, 132, 16), 0, 600)).toEqual([0, 0]);
  });
  it('scrolls only when the page is not fully visible', () => {
    const g = boardGeometry(880, 186, 132, 16);
    expect(scrollToReveal(g, 0, 0, 600)).toBe(0);
    const down = scrollToReveal(g, g.cols * 6, 0, 600);
    const { y } = cellPosition(g, g.cols * 6);
    expect(y + g.paperH + CAPTION_H).toBeLessThanOrEqual(down + 600);
    expect(scrollToReveal(g, g.cols * 6, down, 600)).toBe(down);
    expect(scrollToReveal(g, 0, down, 600)).toBe(0);
  });
  it('maps a pointer to the nearest gap and keeps the line in the pointer row', () => {
    const g = boardGeometry(880, 14, 132, 16);
    const at = (i: number) => cellPosition(g, i);
    expect(dropTarget(g, 14, at(1).x + 4, at(1).y + 20).index).toBe(1);
    expect(dropTarget(g, 14, at(1).x + g.cellW - 4, at(1).y + 20).index).toBe(2);
    const rowEnd = dropTarget(g, 14, 875, at(0).y + 20);
    expect(rowEnd.index).toBe(g.cols);
    expect(rowEnd.y).toBe(at(0).y);
    expect(dropTarget(g, 14, 875, g.totalH + 500).index).toBe(14);
    expect(dropTarget(g, 14, -50, -50).index).toBe(0);
  });
  it('follows the real page ratio and swaps it for a quarter turn', () => {
    const landscape = { widthPt: 1024, heightPt: 768 };
    expect(sheetSize({ ...landscape, rot: 0 }, 100, 140)).toEqual({ width: 100, height: 75, imageW: 100, imageH: 75 });
    const turned = sheetSize({ ...landscape, rot: 270 }, 100, 140);
    expect(turned.width).toBeLessThan(turned.height);
    expect([turned.imageW, turned.imageH]).toEqual([turned.height, turned.width]);
  });
});

describe('reordering', () => {
  const pages = scenarioState(initialState(), 'default').pages.slice(0, 6);
  const order = (uids: string[], before: string | null, last?: string) =>
    reorderPages(pages, new Set(uids), before, last).map(p => p.uid.replace('d', '').replace('_p', '.')).join(' ');
  it('moves a group together in its current order', () => {
    expect(order(['d1_p3', 'd1_p1'], 'd2_p1')).toBe('1.2 1.4 1.1 1.3 2.1 2.2');
    expect(order(['d2_p1'], 'd1_p1')).toBe('2.1 1.1 1.2 1.3 1.4 2.2');
    expect(order(['d1_p1'], null)).toBe('1.2 1.3 1.4 2.1 2.2 1.1');
  });
  it('resolves targets inside the moving group and appends after the last visible page', () => {
    expect(order(['d1_p2', 'd1_p3'], 'd1_p2')).toBe('1.1 1.2 1.3 1.4 2.1 2.2');
    expect(order(['d1_p1'], null, 'd1_p4')).toBe('1.2 1.3 1.4 1.1 2.1 2.2');
  });
  it('returns the same array when nothing moves', () => {
    expect(reorderPages(pages, new Set(['d1_p1']), 'd1_p2')).toBe(pages);
    expect(reorderPages(pages, new Set(), null)).toBe(pages);
    expect(reorderPages(pages, new Set(['d1_p1']), 'missing')).toBe(pages);
  });
});
