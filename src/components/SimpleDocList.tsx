import { useMemo } from 'react';
import { L } from '../i18n';
import { Icon } from './Icons';
import { formatMB, MoveDocButtons, openDocBoard, Sheet, summarizeDocumentPages, type UI } from './shared';
import { viewsForTool } from '../lib/pdfMath';

export function SimpleDocList(ui: UI) {
  const { state, actions } = ui;
  const summaries = useMemo(() => summarizeDocumentPages(state.pages), [state.pages]);
  const hasBoard = viewsForTool(state.tool).includes('board');
  const remove = L({ ko: '목록에서 빼기', en: 'Remove from list' });
  return (
    <div className="canvas-scroll">
      <ul className="doc-list" aria-label={L({ ko: '파일 목록', en: 'Files' })}>
        {state.docs.map((doc, index) => {
          const summary = summaries.get(doc.id), first = summary?.previewPages[0];
          const ok = doc.status === 'ok';
          return (
            <li key={doc.id} data-sdoc={doc.id} tabIndex={0} aria-label={doc.name}
              className={'doc-row sdoc-card' + (doc.id === state.focusDocId ? ' focus' : '') + (!ok ? ' err' : !doc.checked ? ' unchecked' : '')}
              onFocus={e => { if (e.target === e.currentTarget) actions.focusDoc(doc.id); }}
              onClick={e => { if (!(e.target as Element).closest('button,input')) actions.focusDoc(doc.id); }}>
              <input type="checkbox" checked={doc.checked} disabled={!ok}
                aria-label={L({ ko: '{name} 포함', en: 'Include {name}' }, { name: doc.name })} onChange={() => actions.toggleDocChecked(doc.id)} />
              <span className="doc-no num" style={{ borderColor: `var(--doc-${doc.colorIndex})` }}>{index + 1}</span>
              <button className="sdoc-thumb" disabled={!first} title={L({ ko: '크게 보기', en: 'View large' })}
                aria-label={L({ ko: '{name} 크게 보기', en: 'View {name} large' }, { name: doc.name })}
                onClick={() => first && actions.openLightbox(first.uid)}>
                {first ? <Sheet page={first} boxW={44} boxH={60} /> : <Icon name={doc.status === 'locked' ? 'lock' : 'warn'} size={24} />}
              </button>
              <div className="doc-info">
                <b className="doc-name" title={doc.name}>{doc.name}</b>
                <span className="doc-meta num">
                  {doc.sourceType === 'image' ? L({ ko: '사진', en: 'Image' })
                    : ok ? L({ ko: '{n}쪽', en: doc.pages === 1 ? '{n} page' : '{n} pages' }, { n: doc.pages }) : L({ ko: '열 수 없음', en: 'Can’t open' })}
                  {' · '}{formatMB(doc.sizeBytes)}
                  {ok && !doc.checked && <span className="tag">{L({ ko: '미포함', en: 'Not included' })}</span>}
                  {ok && doc.checked && summary?.hasRotation && <span className="tag warn">{L({ ko: '누운 쪽 있음', en: 'Rotated pages' })}</span>}
                  {ok && doc.checked && summary?.hasBlankPage && <span className="tag warn">{L({ ko: '빈 쪽 같음', en: 'Blank page?' })}</span>}
                  {!ok && <span className="tag err">{doc.status === 'locked' ? L({ ko: '비밀번호 필요', en: 'Password needed' }) : L({ ko: '파일 손상', en: 'Damaged file' })}</span>}
                </span>
              </div>
              <div className="doc-acts">
                {ok && hasBoard && <button className="btn sm" onClick={() => openDocBoard(ui, doc.id)}>{L({ ko: '쪽 보기', en: 'Pages' })}</button>}
                <MoveDocButtons ui={ui} index={index} />
                <button className="btn xs icon-only" title={remove} aria-label={L({ ko: '{name} 빼기', en: 'Remove {name}' }, { name: doc.name })}
                  onClick={() => actions.removeDoc(doc.id)}><Icon name="close" size={14} /></button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
