import { useEffect, useRef, useState } from 'react';
import { L, type Msg } from '../i18n';
import { isPicking, viewsForTool } from '../lib/pdfMath';
import type { CompareZoom, SplitMode, ViewMode } from '../types/pdf';
import { Icon } from './Icons';
import type { UI } from './shared';

const views: Record<ViewMode, Msg> = {
  compare: { ko: '화질 비교', en: 'Compare' },
  list: { ko: '목록', en: 'List' },
  board: { ko: '페이지', en: 'Pages' },
  table: { ko: '표', en: 'Table' },
};

function DocFilter({ state, stats, actions }: UI) {
  return (
    <select className="sel doc-filter" aria-label={L({ ko: '표시할 문서', en: 'Document to show' })}
      value={state.filterDoc} onChange={e => actions.setFilterDoc(e.target.value)}>
      <option value="all">
        {L({ ko: '전체 ({n}쪽)', en: stats.effectivePages === 1 ? 'All ({n} page)' : 'All ({n} pages)' }, { n: stats.effectivePages })}
      </option>
      {state.docs.map(doc => (
        <option key={doc.id} value={doc.id}>
          {doc.name}
          {doc.status === 'locked' ? L({ ko: ' · 잠김', en: ' · Locked' })
            : doc.status === 'corrupt' ? L({ ko: ' · 손상', en: ' · Damaged' })
              : !doc.checked ? L({ ko: ' · 미포함', en: ' · Not included' }) : ''}
        </option>
      ))}
    </select>
  );
}

function SplitControls({ state, stats, actions }: UI) {
  const range = useRef<HTMLInputElement>(null);
  const invalid = !!state.splitRange.trim() && !stats.splitRangeInfo.valid;
  return (
    <>
      <select className="sel" aria-label={L({ ko: '나누기 방식', en: 'Split mode' })} value={state.splitMode}
        onChange={e => actions.setSplitMode(e.target.value as SplitMode)}>
        <option value="pick">{L({ ko: '쪽 고르기', en: 'Pick pages' })}</option>
        <option value="cut">{L({ ko: '자를 곳 찍기', en: 'Cut points' })}</option>
        <option value="range">{L({ ko: '번호 입력', en: 'Page numbers' })}</option>
        <option value="every">{L({ ko: 'N쪽마다', en: 'Every N pages' })}</option>
      </select>
      {state.splitMode === 'range' && (
        <div className="range-field">
          <input ref={range} className={'inp split-range' + (invalid ? ' invalid' : '')} aria-invalid={invalid}
            aria-label={L({ ko: '추출할 쪽 번호', en: 'Pages to extract' })} aria-describedby={invalid ? 'range-error' : undefined}
            placeholder={L({ ko: '예: 1-3, 5, 8-10', en: 'e.g. 1-3, 5, 8-10' })}
            value={state.splitRange} onChange={e => actions.setSplitRange(e.target.value)} />
          {state.splitRange.length > 0 && (
            <button className="clear-range" aria-label={L({ ko: '범위 지우기', en: 'Clear range' })}
              onClick={() => { actions.setSplitRange(''); range.current?.focus(); }}><Icon name="close" size={12} /></button>
          )}
          {/* Floats under the field so an error never changes the height or width of the bar. */}
          {invalid && (
            <span id="range-error" className="field-error" role="alert">
              {L({ ko: '1–{max} 범위로 입력', en: 'Enter 1–{max}' }, { max: stats.effectivePages })}
            </span>
          )}
        </div>
      )}
      {state.splitMode === 'every' && (
        <label className="inline-field">
          <input className="inp every-input" type="number" min={1} aria-label={L({ ko: '분할 간격', en: 'Split interval' })}
            value={state.splitEvery} onChange={e => actions.setSplitEvery(+e.target.value)} />
          {L({ ko: '쪽마다', en: 'pages each' })}
        </label>
      )}
      {state.splitMode === 'cut' && (
        <button className="btn sm" onClick={actions.cutAtDocumentBoundaries}>{L({ ko: '문서 경계마다 자르기', en: 'Between files' })}</button>
      )}
    </>
  );
}

function PickButtons({ actions }: UI) {
  return (
    <div className="button-row tight">
      <button className="btn sm" onClick={actions.pickScopedAll}>{L({ ko: '전체 선택', en: 'Select all' })}</button>
      <button className="btn sm" onClick={actions.pickScopedNone}>{L({ ko: '전체 해제', en: 'Clear' })}</button>
      <button className="btn sm wide-only" onClick={actions.pickScopedInvert}>{L({ ko: '반전', en: 'Invert' })}</button>
    </div>
  );
}

function CompareControls({ state, stats, actions, comparePreview }: UI) {
  const pages = stats.activePages;
  const index = pages.findIndex(p => p.uid === comparePreview.page?.uid);
  const prev = L({ ko: '이전 쪽', en: 'Previous page' }), next = L({ ko: '다음 쪽', en: 'Next page' });
  const zooms: [CompareZoom, string][] = [['fit', L({ ko: '맞춤', en: 'Fit' })], [1, '100%'], [2, '200%']];
  return (
    <>
      <div className="button-row tight">
        <button className="btn sm icon-only" aria-label={prev} title={prev} disabled={index <= 0}
          onClick={() => actions.focusPage(pages[index - 1].uid)}><Icon name="left" size={14} /></button>
        <span className="num page-counter">{index + 1} / {pages.length}</span>
        <button className="btn sm icon-only" aria-label={next} title={next} disabled={index < 0 || index >= pages.length - 1}
          onClick={() => actions.focusPage(pages[index + 1].uid)}><Icon name="right" size={14} /></button>
      </div>
      <div className="sp" />
      <div className="seg" role="group" aria-label={L({ ko: '확대 배율', en: 'Zoom' })}>
        {zooms.map(([zoom, label]) => (
          <button key={zoom} aria-pressed={state.compareZoom === zoom} onClick={() => actions.setCompareZoom(zoom)}>{label}</button>
        ))}
      </div>
    </>
  );
}

/** Takes over the same 44px while pages are selected, so nothing below moves. */
function SelectionBar({ state, stats, actions }: UI) {
  const [target, setTarget] = useState('');
  const locked = state.filterDoc !== 'all';
  const selected = new Set(state.selectedUids);
  const allExcluded = state.pages.every(p => !selected.has(p.uid) || p.excluded);
  const left = L({ ko: '왼쪽으로 90° 회전', en: 'Rotate left 90°' }), right = L({ ko: '오른쪽으로 90° 회전', en: 'Rotate right 90°' });
  useEffect(() => setTarget(''), [state.selectedUids]);
  return (
    <div className="selection-bar" role="toolbar" aria-label={L({ ko: '고른 쪽 작업', en: 'Selected page actions' })}>
      <b className="num">{L({ ko: '{n}쪽 선택', en: '{n} selected' }, { n: selected.size })}</b>
      <div className="button-row tight">
        <button className="btn sm icon-only" aria-label={left} title={left + ' (Shift+R)'} onClick={() => actions.rotateSelection(-90)}><Icon name="rotateLeft" size={18} /></button>
        <button className="btn sm icon-only" aria-label={right} title={right + ' (R)'} onClick={() => actions.rotateSelection(90)}><Icon name="rotateRight" size={18} /></button>
      </div>
      <form className="move-form" onSubmit={e => { e.preventDefault(); if (target) actions.moveSelectionTo(+target); }}>
        <input className="inp num" type="number" min={1} max={stats.effectivePages} disabled={locked} value={target}
          aria-label={L({ ko: '옮길 자리 번호', en: 'Move to position' })} placeholder={L({ ko: '번호', en: 'No.' })}
          onChange={e => setTarget(e.target.value)} />
        <button className="btn sm" disabled={locked || !target}>{L({ ko: '번째로 이동', en: 'Move here' })}</button>
      </form>
      <button className="btn sm" title="Del" onClick={actions.toggleExcludeSelection}>
        <Icon name={allExcluded ? 'restore' : 'exclude'} size={16} />
        {allExcluded ? L({ ko: '복원', en: 'Restore' }) : L({ ko: '제외', en: 'Exclude' })}
      </button>
      <div className="sp" />
      <button className="btn sm quiet" title="Esc" onClick={actions.clearSelection}>{L({ ko: '선택 해제', en: 'Deselect' })}</button>
    </div>
  );
}

export function SubRibbon(ui: UI) {
  const { state, actions } = ui;
  const available = viewsForTool(state.tool);
  const label = L({ ko: '보기 및 도구 설정', en: 'View and tool settings' });
  if (state.viewMode === 'board' && state.docs.length > 0 && state.selectedUids.length > 0) {
    return <div className="subribbon" aria-label={label}><SelectionBar {...ui} /></div>;
  }
  return (
    <nav className="subribbon" aria-label={label}>
      {available.length > 1 ? (
        <div className="seg" role="group" aria-label={L({ ko: '보기 방식', en: 'View mode' })}>
          {available.map(view => (
            <button key={view} data-vm={view} aria-pressed={state.viewMode === view} onClick={() => actions.setViewMode(view, true)}>
              <Icon name={view} size={16} />{L(views[view])}
            </button>
          ))}
        </div>
      ) : (
        <b>{state.protectMode === 'lock' ? L({ ko: '비밀번호를 걸 파일', en: 'Files to lock' }) : L({ ko: '비밀번호를 풀 파일', en: 'Files to unlock' })}</b>
      )}
      {state.docs.length > 0 && (
        <>
          {state.viewMode === 'board' && <DocFilter {...ui} />}
          {state.tool === 'split' && <SplitControls {...ui} />}
          {state.tool === 'image' && (
            <div className="seg" role="group" aria-label={L({ ko: '이미지로 저장할 쪽', en: 'Pages to save as images' })}>
              <button aria-pressed={state.imgScope === 'all'} onClick={() => actions.setImgScope('all')}>{L({ ko: '전체 쪽', en: 'All pages' })}</button>
              <button aria-pressed={state.imgScope === 'picked'} onClick={() => actions.setImgScope('picked')}>{L({ ko: '고른 쪽만', en: 'Picked only' })}</button>
            </div>
          )}
          {isPicking(state) && state.viewMode === 'board' && <PickButtons {...ui} />}
          {state.viewMode === 'compare' && <CompareControls {...ui} />}
          {state.viewMode === 'board' && (
            <label className="thumb-size">
              {L({ ko: '크기', en: 'Size' })}
              <input type="range" aria-label={L({ ko: '쪽 크기', en: 'Page size' })} min={96} max={240} value={state.thumbW}
                onChange={e => actions.setThumbW(+e.target.value)} />
            </label>
          )}
        </>
      )}
    </nav>
  );
}
