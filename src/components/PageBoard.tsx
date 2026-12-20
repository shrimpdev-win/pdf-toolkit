import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { L } from '../i18n';
import { AUTO_SCROLL_EDGE, BOARD_PAD, boardGeometry, CAPTION_H, cellPosition, DRAG_THRESHOLD, dropTarget, scrollToReveal, visibleRows, type DropTarget } from '../lib/boardLayout';
import { isPicking } from '../lib/pdfMath';
import type { PdfPageItem } from '../types/pdf';
import { Icon } from './Icons';
import { Sheet, type UI } from './shared';

interface Drag { uids: string[]; lead: PdfPageItem; target: DropTarget }

interface CardProps {
  page: PdfPageItem; index: number; total: number; number?: number; colorIndex: number; tabbable: boolean;
  focused: boolean; selected: boolean; picked: boolean; lifted: boolean; joins: boolean; draggable: boolean;
  x: number; y: number; width: number; paperH: number; gap: number; actions: UI['actions'];
}
/** Paper first: the sheet, its spine line and one caption. Every other control lives in the context bar. */
const PageCard = memo(function PageCard({ page, index, total, number, colorIndex, tabbable, focused, selected, picked, lifted, joins,
  draggable, x, y, width, paperH, gap, actions }: CardProps) {
  const marks = [
    page.rot ? page.rot + '°' : '',
    page.isBlank ? L({ ko: '빈 쪽 같음', en: 'Blank?' }) : '',
  ].filter(Boolean).join(' · ');
  return (
    <div role="option" aria-selected={selected || picked} aria-posinset={index + 1} aria-setsize={total} tabIndex={tabbable ? 0 : -1}
      data-pgcard={page.uid} data-index={index}
      className={'pg-card' + (focused ? ' focus' : '') + (selected ? ' selected' : '') + (picked ? ' picked' : '') +
        (page.excluded ? ' excluded' : '') + (lifted ? ' lifted' : '')}
      style={{ transform: `translate(${x}px, ${y}px)`, width, height: paperH + CAPTION_H }}
      aria-label={L({ ko: '{name} {n}쪽', en: '{name} page {n}' }, { name: page.docName, n: page.pageInDoc }) +
        (page.excluded ? L({ ko: ', 제외됨', en: ', excluded' }) : '') + (marks ? ', ' + marks : '')}>
      <div className="pg-stage" style={{ height: paperH }}>
        <div className="pg-sheet">
          <Sheet page={page} boxW={width} boxH={paperH} />
          {marks && <span className="pg-flag num">{marks}</span>}
          {picked && <span className="pg-pick"><Icon name="check" size={16} /></span>}
          {draggable && <span className="pg-grip" data-grip="" title={L({ ko: '끌어서 옮기기', en: 'Drag to move' })}><Icon name="grip" size={18} /></span>}
          {/* Space and double-click do the same for keyboard users, so this stays out of the tab order. */}
          <button className="pg-zoom-btn" tabIndex={-1} title={L({ ko: '크게 보기 (Space)', en: 'View large (Space)' })}
            aria-label={L({ ko: '{name} {n}쪽 크게 보기', en: 'View {name} page {n} large' }, { name: page.docName, n: page.pageInDoc })}
            onClick={() => actions.openLightbox(page.uid)}><Icon name="zoom" size={18} /></button>
        </div>
      </div>
      <span className="pg-spine" style={{ background: `var(--doc-${colorIndex})`, width: joins ? width + gap : width }} />
      <div className="pg-meta">
        <b className="num">{number ? '#' + number : L({ ko: '제외', en: 'Excluded' })}</b>
        <span className="ell" title={page.docName}>{page.docName.replace(/\.[^.]+$/, '')}</span>
        <span className="num">p.{page.pageInDoc}</span>
      </div>
    </div>
  );
});

function EmptyBoard({ state, stats, actions }: UI) {
  const filter = stats.docMap.get(state.filterDoc);
  return (
    <div className="canvas-scroll">
      <div className="empty-note">
        <p>
          {filter?.status === 'locked'
            ? L({ ko: '비밀번호를 입력하면 쪽이 보입니다.', en: 'Enter the password to see its pages.' })
            : filter?.status === 'corrupt'
              ? L({ ko: '손상된 파일이라 쪽을 읽을 수 없습니다.', en: 'This file is damaged, so its pages can’t be read.' })
              : L({ ko: '표시할 쪽이 없습니다. 파일의 포함 여부와 쪽 범위를 확인해 주세요.', en: 'No pages to show. Check which files are included and their page ranges.' })}
        </p>
        {filter && <button className="btn" onClick={() => actions.setFilterDoc('all')}>{L({ ko: '전체 보기', en: 'Show all' })}</button>}
      </div>
    </div>
  );
}

export function PageBoard(ui: UI) {
  return ui.visibleBoardPages.length ? <Board {...ui} /> : <EmptyBoard {...ui} />;
}

function Board(ui: UI) {
  const { state, stats, actions, visibleBoardPages: pages } = ui;
  const scroller = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ width: 0, height: 0, top: 0 });
  const [drag, setDrag] = useState<Drag | null>(null);
  /** The one pointer that may lift and move pages, from its press until it is released or cancelled. */
  const gesture = useRef<{ pointerId: number; stop: () => void } | null>(null);
  const suppressClick = useRef(false);

  const picking = isPicking(state);
  const cutting = state.tool === 'split' && (state.splitMode === 'cut' || state.splitMode === 'every');
  const movable = state.filterDoc === 'all' && !state.isBusy;
  const g = useMemo(() => boardGeometry(view.width, pages.length, state.thumbW, cutting ? 30 : 16), [view.width, pages.length, state.thumbW, cutting]);
  const numbers = useMemo(() => new Map(stats.activePages.map((p, i) => [p.uid, i + 1])), [stats.activePages]);
  const selected = useMemo(() => new Set(state.selectedUids), [state.selectedUids]);
  const lifted = useMemo(() => new Set(drag?.uids), [drag]);
  const focusIndex = pages.findIndex(p => p.uid === state.focusPageUid);
  // Window-level drag handlers read the latest values without being re-attached on every render.
  const live = useRef({ ui, g, picking, selected });
  useLayoutEffect(() => { live.current = { ui, g, picking, selected }; });

  useLayoutEffect(() => {
    const node = scroller.current!;
    const measure = () => setView(v => v.width === node.clientWidth && v.height === node.clientHeight ? v
      : { ...v, width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, []);
  useEffect(() => { if (view.width) actions.setBoardCols(g.cols); }, [actions, g.cols, view.width]);
  // Changing the filter shows another list, so it starts at the top.
  useEffect(() => { scroller.current!.scrollTop = 0; }, [state.filterDoc]);

  // Keep the focused page in view, also after a move or when resizing changes the number of columns.
  useLayoutEffect(() => {
    const node = scroller.current!;
    if (!view.width || focusIndex < 0) return;
    const top = scrollToReveal(g, focusIndex, node.scrollTop, node.clientHeight);
    if (top !== node.scrollTop) node.scrollTop = top;
    setView(v => v.top === node.scrollTop ? v : { ...v, top: node.scrollTop });
  }, [state.focusPageUid, focusIndex, g, view.width]);
  useEffect(() => {
    const node = scroller.current!, active = document.activeElement;
    if (active !== document.body && !node.contains(active)) return;
    node.querySelector<HTMLElement>(`[data-index="${focusIndex}"]`)?.focus({ preventScroll: true });
  }, [state.focusPageUid, focusIndex]);
  useEffect(() => () => gesture.current?.stop(), []);

  const startDrag = useCallback((page: PdfPageItem, pointerId: number, startX: number, startY: number) => {
    const { ui: { state: s, visibleBoardPages: list, actions: a }, picking: pickMode, selected: chosen } = live.current;
    const node = scroller.current!;
    const inGroup = (p: PdfPageItem) => pickMode ? page.picked && p.picked : chosen.has(page.uid) && chosen.has(p.uid);
    const group = list.filter(inGroup).map(p => p.uid);
    const uids = group.length ? group : [page.uid];
    if (!group.length && !pickMode) a.selectPage(page.uid);
    let x = startX, y = startY, frame = 0, target: DropTarget | undefined;
    const update = () => {
      const box = node.getBoundingClientRect();
      const next = dropTarget(live.current.g, list.length, x - box.left, y - box.top + node.scrollTop);
      if (!target || next.index !== target.index || next.x !== target.x || next.y !== target.y) {
        target = next;
        setDrag({ uids, lead: page, target });
      }
      if (ghost.current) ghost.current.style.transform = `translate(${x + 14}px, ${y + 10}px)`;
    };
    const tick = () => {
      const box = node.getBoundingClientRect();
      const up = box.top + AUTO_SCROLL_EDGE - y, down = y - (box.bottom - AUTO_SCROLL_EDGE);
      const speed = up > 0 ? -Math.min(up, AUTO_SCROLL_EDGE) : down > 0 ? Math.min(down, AUTO_SCROLL_EDGE) : 0;
      if (speed) { node.scrollTop += speed * 0.45; update(); }
      frame = requestAnimationFrame(tick);
    };
    const events = new AbortController(), { signal } = events;
    const own = (fn: (e: PointerEvent) => void) => (e: PointerEvent) => { if (e.pointerId === pointerId) fn(e); };
    const finish = (commit: boolean, released = true) => {
      gesture.current = null;
      cancelAnimationFrame(frame);
      events.abort();
      if (node.hasPointerCapture?.(pointerId)) node.releasePointerCapture(pointerId);
      setDrag(null);
      // The browser may still send a click for the released button; it must not change the selection.
      suppressClick.current = true;
      // After Esc the button is still down and that click only comes with the release: the next press allows clicks again.
      if (released) setTimeout(() => { suppressClick.current = false; }, 0);
      if (commit && target && s.filterDoc === 'all') a.movePages(uids, list[target.index]?.uid ?? null);
    };
    const cancel = () => finish(false);
    window.addEventListener('pointermove', own(e => { x = e.clientX; y = e.clientY; update(); }), { signal });
    window.addEventListener('pointerup', own(() => finish(true)), { signal });
    window.addEventListener('pointercancel', own(cancel), { signal });
    window.addEventListener('blur', cancel, { signal });
    window.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); e.stopPropagation();
      finish(false, false);
    }, { signal, capture: true });
    gesture.current = { pointerId, stop: cancel };
    // The board outlives the cards, which unmount while it scrolls, so releases outside the window still arrive here.
    try { node.setPointerCapture?.(pointerId); } catch { /* The pointer is already gone; pointercancel or blur ends the drag. */ }
    update();
    frame = requestAnimationFrame(tick);
  }, []);

  function pointerDown(e: ReactPointerEvent) {
    if (!gesture.current) suppressClick.current = false;
    const origin = e.target as Element;
    const card = origin.closest<HTMLElement>('[data-pgcard]');
    const page = card && pages[Number(card.dataset.index)];
    if (!page || e.button !== 0 || !e.isPrimary || origin.closest('button') || state.isBusy) return;
    // Touch scrolls the board; there only the handle lifts a page.
    if (e.pointerType === 'touch' && !origin.closest('[data-grip]')) return;
    // A mouse and a finger are both "primary": the first one keeps the gesture.
    if (gesture.current && gesture.current.pointerId !== e.pointerId) return;
    gesture.current?.stop();
    const { clientX, clientY, pointerId } = e;
    const events = new AbortController(), { signal } = events;
    const stop = () => { gesture.current = null; events.abort(); };
    const release = (event: PointerEvent) => { if (event.pointerId === pointerId) stop(); };
    gesture.current = { pointerId, stop };
    window.addEventListener('pointermove', event => {
      if (event.pointerId !== pointerId || Math.hypot(event.clientX - clientX, event.clientY - clientY) < DRAG_THRESHOLD) return;
      stop();
      // A filtered board hides neighbours, so a drop position would be ambiguous: movePages explains that.
      if (live.current.ui.state.filterDoc !== 'all') live.current.ui.actions.movePages([page.uid], null);
      else startDrag(page, pointerId, event.clientX, event.clientY);
    }, { signal });
    window.addEventListener('pointerup', release, { signal });
    window.addEventListener('pointercancel', release, { signal });
    window.addEventListener('blur', stop, { signal });
    window.addEventListener('keydown', event => { if (event.key === 'Escape') stop(); }, { signal, capture: true });
  }
  function click(e: MouseEvent) {
    if (suppressClick.current || (e.target as Element).closest('button')) return;
    const card = (e.target as Element).closest<HTMLElement>('[data-pgcard]');
    if (!card) { actions.clearSelection(); return; }
    const uid = card.dataset.pgcard!;
    if (!picking) actions.selectPage(uid, e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'replace');
    else if (e.detail <= 1) { actions.focusPage(uid); actions.togglePickPage(uid); }
  }
  function doubleClick(e: MouseEvent) {
    const card = (e.target as Element).closest<HTMLElement>('[data-pgcard]');
    if (card && !(e.target as Element).closest('button')) actions.openLightbox(card.dataset.pgcard!);
  }

  const rendered: number[] = [];
  if (view.width) {
    const [first, last] = visibleRows(g, view.top, view.height);
    for (let i = first * g.cols; i < Math.min(pages.length, last * g.cols); i++) rendered.push(i);
    // The focused page stays mounted while scrolled away, otherwise the keyboard would lose its place.
    if (focusIndex >= 0 && !rendered.includes(focusIndex)) rendered.push(focusIndex);
  }
  return (
    <div className={'canvas-scroll board-scroll' + (drag ? ' dragging' : '')} ref={scroller} onPointerDown={pointerDown}
      onClick={click} onDoubleClick={doubleClick}
      onScroll={e => { const top = e.currentTarget.scrollTop; setView(v => v.top === top ? v : { ...v, top }); }}>
      <div className="board" role="listbox" aria-multiselectable="true" aria-label={L({ ko: '페이지 보드', en: 'Page board' })}
        style={{ height: g.totalH }}>
        {rendered.map(i => {
          const page = pages[i], n = numbers.get(page.uid), { x, y } = cellPosition(g, i);
          const inRange = state.tool === 'split' && state.splitMode === 'range' && !!n && stats.splitRangeInfo.valid && stats.splitRangeInfo.set.has(n);
          const cut = n !== undefined && (state.splitMode === 'every' ? n % state.splitEvery === 0 : state.splitCuts.includes(n - 1));
          const canCut = cutting && n !== undefined && n < stats.effectivePages;
          return (
            <div key={page.uid} role="presentation">
              <PageCard page={page} index={i} total={pages.length} number={n} x={x} y={y} width={g.cellW} paperH={g.paperH} gap={g.gap}
                colorIndex={stats.docMap.get(page.docId)?.colorIndex ?? 1} actions={actions} draggable={movable}
                tabbable={i === (focusIndex < 0 ? 0 : focusIndex)} focused={i === focusIndex} selected={selected.has(page.uid)}
                picked={!page.excluded && (picking ? page.picked : inRange)} lifted={lifted.has(page.uid)}
                joins={pages[i + 1]?.docId === page.docId && (i + 1) % g.cols !== 0 && !(canCut && cut)} />
              {canCut && (
                <button className={'cut-div' + (cut ? ' on' : '')} disabled={state.splitMode === 'every'} aria-pressed={cut}
                  style={{ transform: `translate(${x + g.cellW}px, ${y}px)`, // The last column only has the board padding beside it.
                    width: (i + 1) % g.cols ? g.gap : Math.min(g.gap, BOARD_PAD), height: g.paperH + 3 }}
                  aria-label={L({ ko: '{n}쪽 다음에서 나누기', en: 'Split after page {n}' }, { n })} onClick={() => actions.toggleSplitCut(n - 1)}>
                  <Icon name="scissors" size={18} />
                </button>
              )}
            </div>
          );
        })}
        {drag && <div className="insert-line" style={{ transform: `translate(${drag.target.x - 2}px, ${drag.target.y - 6}px)`, height: g.paperH + 15 }} />}
      </div>
      {drag && (
        <div className="drag-ghost" ref={ghost} aria-hidden="true">
          <Sheet page={drag.lead} boxW={84} boxH={118} />
          <span className="drag-count num">{L({ ko: '{n}쪽 이동', en: drag.uids.length === 1 ? 'Move {n} page' : 'Move {n} pages' }, { n: drag.uids.length })}</span>
        </div>
      )}
    </div>
  );
}
