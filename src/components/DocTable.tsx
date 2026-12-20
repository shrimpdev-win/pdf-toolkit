import { useMemo } from 'react';
import { L } from '../i18n';
import type { SortMode } from '../types/pdf';
import { viewsForTool } from '../lib/pdfMath';
import { Icon } from './Icons';
import { formatMB, MoveDocButtons, openDocBoard, Sheet, summarizeDocumentPages, type UI } from './shared';

export function DocTable(ui: UI) {
  const { state, actions, stats, visibleTableDocs: rows } = ui;
  const summaries = useMemo(() => summarizeDocumentPages(state.pages), [state.pages]);
  const docIndices = useMemo(() => new Map(state.docs.map((doc, index) => [doc.id, index])), [state.docs]);
  const eligible = rows.filter((d) => d.status === 'ok');
  const checked = eligible.filter((d) => d.checked).length;
  const focus = rows.find((d) => d.id === state.focusDocId) || rows[0];
  return (
    <div className="canvas-scroll">
      <div className="tbl-bar">
        <input
          id="inpSearch"
          type="search"
          className="inp"
          aria-label={L({ ko: '파일명 검색', en: 'Search file names' })}
          placeholder={L({ ko: '파일명 검색 (Ctrl+F)', en: 'Search (Ctrl+F)' })}
          value={state.search}
          onChange={(e) => actions.setSearch(e.target.value)}
        />
        <select
          className="sel"
          aria-label={L({ ko: '정렬', en: 'Sort' })}
          value={state.sortBy}
          disabled={stats.pagesMixed}
          onChange={(e) => actions.applySort(e.target.value as SortMode)}
        >
          <option value="manual">{L({ ko: '현재 순서', en: 'Current order' })}</option>
          <option value="name">{L({ ko: '이름순으로 정렬', en: 'Sort by name' })}</option>
          <option value="size">{L({ ko: '용량 큰 순으로 정렬', en: 'Sort by size (largest)' })}</option>
          <option value="pages">{L({ ko: '쪽수 많은 순으로 정렬', en: 'Sort by pages (most)' })}</option>
        </select>
        <button className="btn" onClick={actions.removeUncheckedDocs}>
          {L({ ko: '체크 안 한 파일 빼기', en: 'Remove unchecked' })}
        </button>
        <div className="sp" />
        <span className="hint num">
          {L(
            {
              ko: '{shown}/{total}개 표시 · {checked}개 체크',
              en: '{shown}/{total} shown · {checked} checked'
            },
            { shown: rows.length, total: state.docs.length, checked: stats.checkedOk.length }
          )}
        </span>
      </div>
      <div className="tbl-card">
        <table aria-label={L({ ko: 'PDF 파일 표', en: 'PDF files' })}>
          <colgroup>
            {[36, 66, undefined, 88, 50, 74, 98, 38].map((width, i) => (
              <col key={i} style={{ width }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  id="chkAll"
                  aria-label={L({ ko: '표시된 항목 전체 체크', en: 'Check all shown items' })}
                  disabled={!eligible.length}
                  checked={!!checked && checked === eligible.length}
                  ref={(el) => {
                    if (el) el.indeterminate = checked > 0 && checked < eligible.length;
                  }}
                  onChange={(e) => actions.toggleAllVisibleChecked(e.target.checked)}
                />
              </th>
              <th>{L({ ko: '순서', en: 'Order' })}</th>
              <th>{L({ ko: '문서명', en: 'Document' })}</th>
              <th>{L({ ko: '쪽 / 범위', en: 'Pages' })}</th>
              <th>{L({ ko: '회전', en: 'Rotate' })}</th>
              <th>{L({ ko: '파일 크기', en: 'Size' })}</th>
              <th>{L({ ko: '상태', en: 'Status' })}</th>
              <th aria-label={L({ ko: '제거', en: 'Remove' })} />
            </tr>
          </thead>
          <tbody>
            {!rows.length && (
              <tr>
                <td colSpan={8} className="empty-row">
                  {L(
                    { ko: '검색어 “{q}”와 일치하는 파일이 없습니다.', en: 'No files match “{q}”.' },
                    { q: state.search }
                  )}
                </td>
              </tr>
            )}
            {rows.map((doc, i) => {
              const ok = doc.status === 'ok';
              const bad = ok && stats.rangeMap.get(doc.id)?.valid === false;
              const rotated = summaries.get(doc.id)?.hasRotation;
              const tag = !ok
                ? doc.status === 'locked'
                  ? L({ ko: '잠김', en: 'Locked' })
                  : L({ ko: '손상', en: 'Damaged' })
                : bad
                  ? L({ ko: '범위 오류', en: 'Bad range' })
                  : !doc.checked
                    ? L({ ko: '미포함', en: 'Not included' })
                    : rotated
                      ? L({ ko: '회전됨', en: 'Rotated' })
                      : L({ ko: '준비됨', en: 'Ready' });
              return (
                <tr
                  key={doc.id}
                  data-trow={doc.id}
                  className={
                    (state.focusDocId === doc.id ? 'focus ' : '') +
                    (!ok ? 'err-row' : !doc.checked ? 'unchecked' : '')
                  }
                  onClick={(e) => {
                    if (!(e.target as Element).closest('input,button')) actions.focusDoc(doc.id);
                  }}
                >
                  <td>
                    <input
                      type="checkbox"
                      checked={doc.checked}
                      disabled={!ok}
                      aria-label={L({ ko: '{name} 포함', en: 'Include {name}' }, { name: doc.name })}
                      onChange={(e) =>
                        actions.toggleDocChecked(doc.id, i, (e.nativeEvent as MouseEvent).shiftKey)
                      }
                    />
                  </td>
                  <td>
                    <MoveDocButtons ui={ui} index={docIndices.get(doc.id)!} />
                  </td>
                  <td>
                    <div className="file-name">
                      <span className="dot" style={{ background: `var(--doc-${doc.colorIndex})` }} />
                      <span className="ell" title={doc.name}>{doc.name}</span>
                    </div>
                  </td>
                  <td>
                    <input
                      className={'inp num doc-range' + (bad ? ' invalid' : '')}
                      disabled={!ok}
                      aria-invalid={bad}
                      aria-label={L({ ko: '{name} 쪽 범위', en: '{name} page range' }, { name: doc.name })}
                      value={doc.range}
                      onChange={(e) => actions.setDocRange(doc.id, e.target.value)}
                    />
                  </td>
                  <td>
                    <button
                      className="btn xs icon-only"
                      title={L({ ko: '문서 전체 90° 회전 (R)', en: 'Rotate whole document 90° (R)' })}
                      aria-label={L({ ko: '{name} 전체 90° 회전', en: 'Rotate {name} 90°' }, { name: doc.name })}
                      disabled={!ok}
                      onClick={() => actions.rotateDoc(doc.id, 90)}
                    >
                      <Icon name="rotateRight" size={16} />
                    </button>
                  </td>
                  <td className="num">{formatMB(doc.sizeBytes)}</td>
                  <td>
                    <span className={'tag ' + (!ok || bad ? 'err' : !doc.checked || rotated ? 'warn' : 'ok')}>
                      {tag}
                    </span>
                  </td>
                  <td>
                    <button
                      className="btn xs icon-only"
                      title={L({ ko: '목록에서 빼기', en: 'Remove from list' })}
                      aria-label={L({ ko: '{name} 빼기', en: 'Remove {name}' }, { name: doc.name })}
                      onClick={() => actions.removeDoc(doc.id)}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {focus?.status === 'ok' && (
        <section className="mini-strip">
          <div className="between">
            <span className="ell">
              <b>{L({ ko: '선택 문서 미리보기', en: 'Selected document preview' })}</b> · {focus.name}
            </span>
            {viewsForTool(state.tool).includes('board') && (
              <button className="btn sm" onClick={() => openDocBoard(ui, focus.id)}>{L({ ko: '쪽 보기', en: 'Pages' })}</button>
            )}
          </div>
          <div className="mini-strip-row">
            {summaries.get(focus.id)?.previewPages.map((p) => (
              <button
                key={p.uid}
                className="ms-pg"
                title={L({ ko: '{n}쪽 크게 보기', en: 'View page {n} larger' }, { n: p.pageInDoc })}
                onClick={() => actions.openLightbox(p.uid)}
              >
                <span className="ms-sheet"><Sheet page={p} boxW={52} boxH={72} /></span>
                <small className="num">p.{p.pageInDoc}{p.rot ? ' · ' + p.rot + '°' : ''}</small>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
