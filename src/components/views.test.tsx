import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import * as backend from '../lib/backend';
import { MB, mockInspect, samplePrefix } from '../lib/samples';
import type { CompressCompareResult, ExecuteJobResult, InspectPdfResult } from '../types/pdf';
import { Icon } from './Icons';

/** jsdom has no layout: every element is 800×600 and observers only record what they watch. */
const observed = new Set<Element>();
beforeEach(() => {
  observed.clear();
  vi.stubGlobal('ResizeObserver', class {
    private mine = new Set<Element>();
    observe(el: Element) { this.mine.add(el); observed.add(el); }
    disconnect() { this.mine.forEach(el => observed.delete(el)); }
  });
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const $$ = <T extends Element = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)];
const click = (target: Element) => act(async () => { fireEvent.click(target); });
const type = (input: Element, value: string) => fireEvent.change(input, { target: { value } });
const passwords = () => $$<HTMLInputElement>('input[type="password"]').map(i => i.value);
const button = (name: string) => screen.getByRole('button', { name });
async function open(tool: string, paths: string[]) {
  vi.spyOn(backend, 'pickFiles').mockResolvedValue(paths);
  render(<App />);
  await click($(`[data-open-tool="${tool}"]`));
}
const job = (change: Partial<ExecuteJobResult>): ExecuteJobResult => ({
  jobId: '', ok: true, cancelled: false, outputPaths: ['C:\\out.pdf'], primaryOutputPath: 'C:\\out.pdf', outputDir: 'C:\\',
  beforeBytes: 20 * MB, afterBytes: 12 * MB, durationMs: 1, pageCount: 1, fileCount: 1, autoFixedRotCount: 0, ...change,
});

describe('typed passwords leave the fields', () => {
  const locked = ['C:\\a.pdf', 'C:\\b.pdf'];
  const inspect = (path: string, status: 'locked' | 'ok'): InspectPdfResult => ({ ...mockInspect(path, true), status });
  beforeEach(() => {
    vi.spyOn(backend, 'inspectPdfs').mockImplementation(async paths => paths.map(p => inspect(p, 'locked')));
    vi.spyOn(backend, 'unlockPdf').mockImplementation(async (path, password) => {
      if (password !== 'right') throw new Error('wrong');
      return inspect(path, 'ok');
    });
  });
  const field = (i: number) => $$('.protect-row')[i].querySelector<HTMLInputElement>('input[type="password"]')!;
  const check = async (i: number, value: string) => {
    type(field(i), value);
    await act(async () => { fireEvent.submit(field(i).closest('form')!); });
  };

  it.each([
    ['success', () => Promise.resolve(job({}))],
    ['cancel', () => Promise.resolve(job({ ok: false, cancelled: true }))],
    ['error', () => Promise.reject(new Error('disk full'))],
  ])('after saving one of two files (%s)', async (_, outcome) => {
    vi.spyOn(backend, 'executeJob').mockImplementation(outcome);
    await open('protect', locked);
    type($('.try-all input'), 'shared');
    await check(0, 'right');
    await check(1, 'wrong');
    type(field(1), 'not submitted');
    expect(passwords()).toContain('not submitted');
    await click($('#btnExec'));
    expect(passwords()).toEqual(['', '', '']); // The shared field and both files ask again.
  });
  it('after switching the mode back and forth, and after leaving the tool', async () => {
    await open('protect', locked);
    for (const [away, back] of [['[data-protect="lock"]', '[data-protect="unlock"]'], ['[data-tool="merge"]', '[data-tool="protect"]']]) {
      type($('.try-all input'), 'shared'); type(field(0), 'one'); type(field(1), 'two');
      await click($(away)); await click($(back));
      expect(passwords()).toEqual(['', '', '']);
    }
  });
  it('in the unlock form of the other tools after changing tools', async () => {
    await open('merge', locked);
    type($('.banner.err input'), 'typed');
    await click($('[data-tool="organize"]'));
    expect(passwords()).toEqual(['', '']);
  });
});

describe('what happened to the text', () => {
  it.each([
    [{ targetMissed: true, rasterized: false, preservedText: true }, true, true, false],
    [{ targetMissed: true, rasterized: true, preservedText: false }, true, false, true],
    [{ targetMissed: false, rasterized: true, preservedText: false }, false, false, true],
    [{ targetMissed: false, rasterized: false, preservedText: true }, false, false, false],
  ])('%o', async (flags, size, kept, pictures) => {
    vi.spyOn(backend, 'executeJob').mockResolvedValue(job(flags));
    await open('compress', ['C:\\a.pdf']);
    await click($('#btnExec'));
    const text = $('.done-card').textContent!;
    expect(text.includes('MB보다 큽니다')).toBe(size);
    expect(text.includes('글자는 그대로')).toBe(kept);
    expect(text.includes('글자 검색과 복사가 안 됩니다')).toBe(pictures);
  });
  it('offers the choice only for presets with a target, and names the real outcome in the banner', async () => {
    vi.useFakeTimers();
    const answer: CompressCompareResult = { beforeDataUrl: 'data:,', afterDataUrl: 'data:,', dpiLabel: '', beforeBytes: 20 * MB,
      estimatedAfterBytes: 12 * MB, actualAfterBytes: 12 * MB, candidateId: 'c', targetMissed: true };
    vi.spyOn(backend, 'renderCompressCompare').mockImplementation(async req => ({ ...answer, rasterized: req.preset === '5mb' }));
    await open('compress', ['C:\\a.pdf']);
    const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(200); });
    for (const preset of ['ultra', 'high', 'balanced']) {
      await click($(`[data-cp="${preset}"]`));
      expect($$('input[name="text-policy"]')).toHaveLength(0);
    }
    await click($('[data-cp="10mb"]'));
    await click($('input[value="allowRaster"]'));
    await settle();
    expect($('.banner.warn').textContent).toContain('글자를 유지한 12.0 MB');
    await click($('[data-cp="5mb"]'));
    await settle();
    expect($('.banner.warn').textContent).toContain('그림으로 바꿔도 12.0 MB');
  });
});

describe('comparison pane', () => {
  const photo = samplePrefix + '현장사진_가로.jpg', pdf = samplePrefix + '사업자등록증_통장사본.pdf';
  const fitted = () => parseFloat($('.compare-sheet').style.width);
  it('is measured again whenever a PDF page replaces a photo', async () => {
    await open('compress', [photo, pdf]);
    expect(fitted()).toBeGreaterThan(300); // The larger file, here the PDF, comes first.
    await click(button('이전 쪽'));
    expect($('.compare-sheet')).toBeNull();
    expect([...observed].some(el => el.classList.contains('compare-view'))).toBe(false);
    await click(button('다음 쪽'));
    expect(fitted()).toBeGreaterThan(300);
    expect(observed.has($('.compare-view'))).toBe(true);
  });
  it('fits the PDF when a larger photo was shown first', async () => {
    vi.spyOn(backend, 'inspectPdfs').mockImplementation(async paths => paths.map(p => ({ ...mockInspect(p), sizeBytes: p === photo ? 9 * MB : MB })));
    await open('compress', [photo, pdf]);
    expect($('.compare-sheet')).toBeNull();
    await click(button('다음 쪽'));
    expect(fitted()).toBeGreaterThan(300);
  });
  it('pans with arrow keys but leaves Alt+arrow to the system', async () => {
    await open('compress', [pdf]);
    await click(button('200%'));
    const at = () => $('.compare-sheet').style.transform, before = at();
    expect(fireEvent.keyDown($('.compare-panes'), { key: 'ArrowLeft', altKey: true })).toBe(true);
    expect(at()).toBe(before);
    expect(fireEvent.keyDown($('.compare-panes'), { key: 'ArrowLeft' })).toBe(false);
    expect(at()).not.toBe(before);
  });
});

describe('board gestures', () => {
  const card = (i: number) => $(`[data-index="${i}"]`);
  const pointer = (name: string, target: Element | Window, pointerId: number, x = 0, y = 0) => act(async () => {
    const event = new MouseEvent(name, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    fireEvent(target, Object.assign(event, { pointerId, isPrimary: true, pointerType: 'mouse' }));
  });
  const order = () => $$('[data-pgcard]').sort((a, b) => +a.dataset.index! - +b.dataset.index!).map(el => el.dataset.pgcard!.split('_p')[1]).join('');
  const start = () => open('organize', [samplePrefix + '2026_근로계약서_최종.pdf']);

  it('follows only the pointer that started the drag', async () => {
    await start();
    await pointer('pointerdown', card(0), 1, 30, 30);
    await pointer('pointermove', window, 2, 700, 100);
    expect($('.drag-ghost')).toBeNull();
    await pointer('pointermove', window, 1, 60, 60);
    const line = $('.insert-line').style.transform;
    await pointer('pointermove', window, 2, 790, 100);
    expect($('.insert-line').style.transform).toBe(line);
    await pointer('pointerdown', card(2), 2, 400, 60);
    await pointer('pointerup', window, 2, 790, 100);
    await pointer('pointercancel', window, 2);
    expect($('.drag-ghost')).not.toBeNull();
    expect(order()).toBe('1234');
    await pointer('pointermove', window, 1, 790, 60);
    await pointer('pointerup', window, 1, 790, 60);
    expect($('.drag-ghost')).toBeNull();
    expect(order()).not.toBe('1234');
  });
  it.each([
    ['blur', () => fireEvent.blur(window)], ['Esc', () => fireEvent.keyDown(window, { key: 'Escape' })],
  ])('%s ends a press before and during the drag', async (_, end) => {
    await start();
    await pointer('pointerdown', card(0), 1, 30, 30);
    await act(async () => { end(); });
    await pointer('pointermove', window, 1, 400, 60);
    expect($('.drag-ghost')).toBeNull();
    await pointer('pointerdown', card(0), 1, 30, 30);
    await pointer('pointermove', window, 1, 790, 60);
    expect($('.drag-ghost')).not.toBeNull();
    await act(async () => { end(); });
    expect($('.drag-ghost')).toBeNull();
    await pointer('pointerup', window, 1, 790, 60);
    expect(order()).toBe('1234');
  });
  it.each([['waiting for the threshold', 0], ['dragging', 400]])('cleans up listeners and frames when the board closes while %s', async (_, distance) => {
    await start();
    const signals = new Set<AbortSignal>(), frames = new Set<number>();
    const add = window.addEventListener.bind(window), request = window.requestAnimationFrame.bind(window), cancel = window.cancelAnimationFrame.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation((name: string, fn: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      if (typeof options === 'object' && options.signal) signals.add(options.signal);
      add(name, fn, options);
    });
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => {
      const id = request(t => { frames.delete(id); fn(t); });
      frames.add(id);
      return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => { frames.delete(id); cancel(id); });
    await pointer('pointerdown', card(0), 1, 30, 30);
    if (distance) await pointer('pointermove', window, 1, 30 + distance, 60);
    expect([...signals].some(s => !s.aborted)).toBe(true);
    expect(frames.size > 0).toBe(distance > 0);
    cleanup();
    expect([...signals].every(s => s.aborted)).toBe(true);
    expect(frames.size).toBe(0);
  });
});

it('draws every icon with a 1.5–1.75px stroke, including the drag handle', () => {
  const { container } = render(<><Icon name="grip" size={18} /><Icon name="zoom" size={18} /><Icon name="close" size={14} /></>);
  expect([...container.querySelectorAll('svg')].map(el => el.getAttribute('stroke-width'))).toEqual(['1.75', '1.5', '1.75']);
});
