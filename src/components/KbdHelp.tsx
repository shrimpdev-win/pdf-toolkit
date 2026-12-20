import { L, type Msg } from '../i18n';
import type { UI } from './shared';

const shortcuts: [Msg, string | Msg][] = [
  [{ ko: '명령 검색', en: 'Search commands' }, 'Ctrl+K'],
  [{ ko: '저장 실행', en: 'Run and save' }, 'Ctrl+Enter'],
  [{ ko: '되돌리기', en: 'Undo' }, 'Ctrl+Z'],
  [{ ko: '파일명 검색', en: 'Search file names' }, 'Ctrl+F'],
  [{ ko: '설정', en: 'Settings' }, 'Ctrl+,'],
  [{ ko: '쪽 이동', en: 'Move between pages' }, { ko: '방향키', en: 'Arrow keys' }],
  [{ ko: '여러 쪽 선택', en: 'Select several pages' }, { ko: 'Shift·Ctrl+클릭', en: 'Shift/Ctrl+click' }],
  [{ ko: '고른 쪽을 한 칸 옮기기', en: 'Move selection one step' }, { ko: 'Ctrl+Shift+좌우', en: 'Ctrl+Shift+Left/Right' }],
  [{ ko: '회전', en: 'Rotate' }, 'R / Shift+R'],
  [{ ko: '제외·복원', en: 'Exclude or restore' }, 'Del'],
  [{ ko: '크게 보기', en: 'View large' }, 'Space'],
];

export function KbdHelp({ actions }: UI) {
  const title = L({ ko: '키보드 단축키', en: 'Keyboard shortcuts' });
  return (
    <section className="kbd-pop" aria-label={title}>
      <div className="between">
        <b>{title}</b>
        <button className="btn sm" onClick={() => actions.setKbdHelpOpen(false)}>{L({ ko: '닫기', en: 'Close' })}</button>
      </div>
      {shortcuts.map(([label, keys]) => (
        <div className="kbd-row" key={label.en}>
          <span>{L(label)}</span>
          <kbd>{typeof keys === 'string' ? keys : L(keys)}</kbd>
        </div>
      ))}
    </section>
  );
}

export function ShortcutsButton({ state, actions }: UI) {
  return (
    <button className="strip-link" aria-expanded={state.kbdHelpOpen} onClick={() => actions.setKbdHelpOpen(!state.kbdHelpOpen)}>
      {L({ ko: '단축키', en: 'Shortcuts' })} <kbd>F1</kbd>
    </button>
  );
}
