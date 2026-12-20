import { useEffect, useRef, type ReactNode } from 'react';
import { L } from '../i18n';
import { LIGHTBOX_THUMB_W } from '../state/thumbCache';
import { Icon } from './Icons';
import { Sheet, type UI } from './shared';

export function Modal({
  className,
  label,
  close,
  children
}: {
  className: string;
  label: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      {children}
    </dialog>
  );
}

export function LightboxModal({ state, stats, actions }: UI) {
  const index = state.pages.findIndex(p => p.uid === state.lightboxUid);
  const page = state.pages[index];
  if (!page) return null;
  const n = stats.activePages.findIndex(p => p.uid === page.uid) + 1;
  // The long side of the page is 600px at 100%, whatever its ratio or rotation.
  const box = 600 * state.lightboxScale;
  return (
    <Modal className="modal-bg" label={L({ ko: '페이지 크게 보기', en: 'Page view' })} close={actions.closeLightbox}>
      <div className="modal-box">
        <div className="between">
          <b className="ell num">{n ? '#' + n : L({ ko: '제외됨', en: 'Excluded' })} · {page.docName} p.{page.pageInDoc}</b>
          <div className="button-row tight">
            <button className="btn num" aria-label={L({ ko: '확대 {pct}%', en: 'Zoom {pct}%' }, { pct: Math.round(state.lightboxScale * 100) })} onClick={actions.cycleLightboxZoom}>
              <Icon name="zoom" size={18} />{Math.round(state.lightboxScale * 100)}%</button>
            <button className="btn" title="Esc" onClick={actions.closeLightbox}>{L({ ko: '닫기', en: 'Close' })}</button>
          </div>
        </div>
        <div className="lb-stage"><Sheet page={page} boxW={box} boxH={box} imageWidth={LIGHTBOX_THUMB_W} /></div>
        <div className="between wrap">
          <div className="button-row tight">
            <button className="btn" onClick={() => actions.rotatePage(page.uid, -90)}><Icon name="rotateLeft" size={18} />{L({ ko: '왼쪽 90°', en: 'Left 90°' })}</button>
            <button className="btn" onClick={() => actions.rotatePage(page.uid, 90)}><Icon name="rotateRight" size={18} />{L({ ko: '오른쪽 90°', en: 'Right 90°' })}</button>
            <button className="btn" onClick={() => actions.toggleExcludePage(page.uid)}><Icon name={page.excluded ? 'restore' : 'exclude'} size={18} />
              {page.excluded ? L({ ko: '복원', en: 'Restore' }) : L({ ko: '제외', en: 'Exclude' })}</button>
            <button className="btn" onClick={() => actions.exportSinglePage(page.uid, 'png')}>{L({ ko: 'PNG로 저장', en: 'Save as PNG' })}</button>
            <button className="btn" onClick={() => actions.exportSinglePage(page.uid, 'jpg')}>{L({ ko: 'JPG로 저장', en: 'Save as JPG' })}</button>
          </div>
          <div className="button-row tight">
            <button className="btn" disabled={index === 0} onClick={() => actions.stepLightbox(-1)}><Icon name="left" size={16} />{L({ ko: '이전 쪽', en: 'Previous' })}</button>
            <button className="btn" disabled={index === state.pages.length - 1} onClick={() => actions.stepLightbox(1)}>{L({ ko: '다음 쪽', en: 'Next' })}<Icon name="right" size={16} /></button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
