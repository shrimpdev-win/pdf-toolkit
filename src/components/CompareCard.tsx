import { useEffect, useLayoutEffect, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { L } from '../i18n';
import type { UI } from './shared';
import { formatMB, PageImage } from './shared';

/** 72 pt per inch on paper, 96 CSS px per inch on screen. */
const PX_PER_PT = 96 / 72;
interface Pan { x: number; y: number }

/** Original and result side by side. Zoom and position are shared, so both panes always show the same spot. */
export function CompareCard(ui: UI) {
  const { state, actions, comparePreview: { loading, page, result, failed } } = ui;
  // State, not a ref: photos have no pane, so it can appear and disappear while this component stays mounted.
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [pan, setPan] = useState<Pan>({ x: 0, y: 0 });
  const [ratio, setRatio] = useState<number | null>(null);
  const doc = page && ui.stats.docMap.get(page.docId);
  useLayoutEffect(() => {
    if (!pane) return;
    const measure = () => setBox({ w: pane.clientWidth, h: pane.clientHeight });
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(pane);
    return () => observer?.disconnect();
  }, [pane]);
  useEffect(() => { setPan({ x: 0, y: 0 }); setRatio(null); }, [page?.uid, state.compareZoom]);
  useEffect(() => {
    const node = pane?.parentElement?.parentElement;
    if (!node) return;
    // React attaches wheel listeners passively; panning has to stop the canvas from scrolling.
    const wheel = (e: WheelEvent) => {
      if (state.compareZoom === 'fit') return;
      e.preventDefault();
      move(e.shiftKey ? -e.deltaY : -e.deltaX, e.shiftKey ? 0 : -e.deltaY);
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  });

  if (!page || !doc) {
    return <div className="canvas-scroll"><div className="empty-note"><p>{L({ ko: '비교할 쪽이 없습니다. 파일을 포함해 주세요.', en: 'Nothing to compare. Include a file first.' })}</p></div></div>;
  }
  if (doc.sourceType === 'image') {
    return <div className="canvas-scroll"><div className="empty-note"><p>{L({ ko: '사진은 비교 없이 바로 줄입니다. PDF 쪽을 고르면 화질을 비교할 수 있습니다.', en: 'Images are reduced without a preview. Choose a PDF page to compare quality.' })}</p></div></div>;
  }

  const natural = ratio ?? page.heightPt / page.widthPt;
  const sideways = (natural > 1) !== (page.heightPt > page.widthPt);
  const actualW = (sideways ? page.heightPt : page.widthPt) * PX_PER_PT;
  const fitW = Math.max(1, Math.min(box.w - 24, (box.h - 24) / natural));
  const width = state.compareZoom === 'fit' ? fitW : actualW * state.compareZoom;
  const height = width * natural;
  const limit = { x: Math.max(0, (width - box.w) / 2 + 12), y: Math.max(0, (height - box.h) / 2 + 12) };
  const clamp = (p: Pan): Pan => ({ x: Math.max(-limit.x, Math.min(limit.x, p.x)), y: Math.max(-limit.y, Math.min(limit.y, p.y)) });
  function move(dx: number, dy: number) { setPan(p => { const c = clamp(p); return clamp({ x: c.x + dx, y: c.y + dy }); }); }
  const at = clamp(pan);

  function pointerMove(e: PointerEvent<HTMLDivElement>) {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e.movementX, e.movementY);
  }
  function key(e: KeyboardEvent) {
    const step: Record<string, [number, number]> = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] };
    if (e.altKey || !step[e.key] || state.compareZoom === 'fit') return;
    e.preventDefault();
    move(...step[e.key]);
  }
  const afterBytes = result?.actualAfterBytes ?? result?.estimatedAfterBytes;
  const panes = [
    { id: 'before', title: L({ ko: '원본', en: 'Original' }), src: result?.beforeDataUrl, size: formatMB(doc.sizeBytes), badge: null, tone: '' },
    { id: 'after', title: L({ ko: '줄인 뒤', en: 'Reduced' }), src: result?.afterDataUrl, size: afterBytes === undefined ? '' : formatMB(afterBytes),
      badge: !result ? null : result.unchangedKept ? L({ ko: '원본 그대로', en: 'Original kept' })
        : result.rasterized ? L({ ko: '그림 변환', en: 'Turned into pictures' }) : L({ ko: '글자 유지', en: 'Text kept' }),
      tone: result?.rasterized ? 'warn' : 'ok' },
  ];
  return (
    <section className="compare" aria-label={L({ ko: '원본과 줄인 뒤 비교', en: 'Original and reduced, side by side' })}>
      <p className="compare-file ell" title={doc.name}>{doc.name} · <span className="num">{L({ ko: '{n}쪽', en: 'p. {n}' }, { n: page.pageInDoc })}</span></p>
      <div className={'compare-panes' + (state.compareZoom === 'fit' ? '' : ' pannable')} tabIndex={0} role="group"
        aria-label={L({ ko: '끌거나 방향키로 함께 이동', en: 'Drag or use arrow keys to move both' })} onKeyDown={key}
        onDoubleClick={() => actions.setCompareZoom(state.compareZoom === 'fit' ? 2 : 'fit')}>
        {panes.map(({ id, title, src, size, badge, tone }, i) => (
          <figure key={id} className="compare-pane" data-pane={id}>
            <figcaption>
              <b>{title}</b>{badge && <span className={'tag ' + tone}>{badge}</span>}<span className="sp" /><span className="num">{size}</span>
            </figcaption>
            <div className="compare-view" ref={i ? undefined : setPane}
              onPointerDown={e => { if (e.button === 0 && state.compareZoom !== 'fit') e.currentTarget.setPointerCapture(e.pointerId); }}
              onPointerMove={pointerMove}>
              {!failed && (src || i === 0) && (
                <div className="compare-sheet" style={{ width, height, transform: `translate(calc(-50% + ${at.x}px), calc(-50% + ${at.y}px))` }}>
                  {src ? (
                    <img className="page-image" src={src} draggable={false} alt={i ? L({ ko: '줄인 뒤 화면', en: 'Reduced page' }) : L({ ko: '원본 화면', en: 'Original page' })}
                      onLoad={e => {
                        const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                        // Vector stand-ins in the browser preview have no real pixel size.
                        if (i === 0 && w && h && !src.startsWith('data:image/svg')) setRatio(h / w);
                      }} />
                  ) : <PageImage page={page} width={900} />}
                </div>
              )}
              {(failed || (i === 1 && loading)) && (
                <span className="compare-message" role="status">
                  {failed ? L({ ko: '이 쪽을 미리 볼 수 없습니다. 저장은 할 수 있습니다.', en: 'This page can’t be previewed. You can still save.' })
                    : L({ ko: '실제로 줄여 보는 중', en: 'Reducing the file to compare' })}
                </span>
              )}
            </div>
          </figure>
        ))}
      </div>
    </section>
  );
}
