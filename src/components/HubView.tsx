import { L } from '../i18n';
import { recommendTool } from '../lib/pdfMath';
import type { ToolMode } from '../types/pdf';
import { Icon, PaperStack } from './Icons';
import { ShortcutsButton } from './KbdHelp';
import { toolList, type UI } from './shared';

export interface DropHover { active: boolean; tool: ToolMode | null }

export function HubView({ ui, drop }: { ui: UI; drop: DropHover }) {
  const { state, stats, actions } = ui;
  const count = state.docs.length;
  const pages = state.docs.reduce((sum, d) => sum + d.pages, 0);
  const size = state.docs.reduce((sum, d) => sum + d.sizeMB, 0).toFixed(1);
  const suggestion = recommendTool(state.docs, state.pages);
  const summary = L({ ko: '파일 {n}개 · {p}쪽 · {mb} MB', en: (count === 1 ? '{n} file' : '{n} files') + (pages === 1 ? ' · {p} page' : ' · {p} pages') + ' · {mb} MB' },
    { n: count, p: pages, mb: size });
  return (
    <>
      <main className="hub" id="hubView">
        <section className={'hub-mat' + (drop.active && !drop.tool ? ' over' : '')} aria-label={L({ ko: '파일 가져오기', en: 'Add files' })}
          onClick={e => { if (!(e.target as Element).closest('button')) void actions.pickAndAddFiles(); }}>
          <PaperStack />
          <h1>{count ? summary : drop.active ? L({ ko: '놓으면 바로 추가됩니다', en: 'Release to add' }) : L({ ko: 'PDF나 사진을 여기에 놓으세요', en: 'Drop PDFs or images here' })}</h1>
          {count ? (
            <ul className="hub-files">
              {state.docs.slice(0, 3).map(d => <li key={d.id} className="ell" title={d.name}><i style={{ background: `var(--doc-${d.colorIndex})` }} />{d.name}</li>)}
              {count > 3 && <li>{L({ ko: '외 {n}개', en: 'and {n} more' }, { n: count - 3 })}</li>}
            </ul>
          ) : (
            <ul className="format-chips" aria-label={L({ ko: '지원 형식', en: 'Supported formats' })}>
              {['PDF', 'JPG', 'PNG', 'WebP', 'BMP'].map(f => <li key={f}>{f}</li>)}
            </ul>
          )}
          <div className="button-row">
            {count > 0 && <button className="btn ink lg" onClick={() => actions.setScreen('work')}>{L({ ko: '작업 화면으로', en: 'Go to workspace' })}<Icon name="forward" size={18} /></button>}
            <button className={'btn lg' + (count ? '' : ' ink')} onClick={() => actions.pickAndAddFiles()}>
              <Icon name="plus" size={18} />{count ? L({ ko: '파일 더 추가', en: 'Add more files' }) : L({ ko: '파일 선택', en: 'Choose files' })}</button>
          </div>
          {!count && !state.isTauriRuntime && (
            <button className="text-btn" onClick={() => actions.loadSampleScenario('mixed')}>{L({ ko: '예제 파일로 체험하기', en: 'Try with example files' })}</button>
          )}
        </section>
        <section className="hub-tools" aria-labelledby="hub-tools-title">
          <h2 id="hub-tools-title">{drop.active ? L({ ko: '원하는 작업 위에 놓으세요', en: 'Drop onto a task to start' }) : L({ ko: '무엇을 할까요?', en: 'What do you need?' })}</h2>
          <div className="bento">
            {toolList.map(({ id, home, hint }) => {
              const over = drop.tool === id, suggested = !drop.active && suggestion?.tool === id;
              return (
                <button key={id} data-open-tool={id} className={'tile' + (over ? ' over' : '') + (suggested ? ' suggested' : '')} onClick={() => actions.openTool(id)}>
                  <Icon name={id} size={36} />
                  <span className="tile-text">
                    <b>{L(home)}</b>
                    <span>{over ? L({ ko: '여기에 놓으면 바로 시작', en: 'Release here to start' }) : L(hint)}</span>
                  </span>
                  {suggested && <span className="tile-badge num">{L({ ko: '추천', en: 'Suggested' })} · {suggestion.reason}</span>}
                </button>
              );
            })}
          </div>
        </section>
      </main>
      <footer className="trust-strip">
        <Icon name="shield" size={16} />
        <span>{L({ ko: '파일은 이 PC를 벗어나지 않습니다', en: 'Files never leave this PC' })}</span>
        <span id="sbStats" className="num ell">{count ? L({ ko: '파일 {n}개 열림', en: count === 1 ? '{n} file open' : '{n} files open' }, { n: count }) : L({ ko: '준비됨', en: 'Ready' })}
          {stats.errDocs.length > 0 && ' · ' + L({ ko: '확인 필요 {n}개', en: '{n} need attention' }, { n: stats.errDocs.length })}</span>
        <div className="sp" />
        <ShortcutsButton {...ui} />
      </footer>
    </>
  );
}
