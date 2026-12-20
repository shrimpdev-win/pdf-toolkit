import { useEffect, useState } from 'react';
import { L } from '../i18n';
import {
  closeWindow,
  isTauriRuntime,
  isWindowMaximized,
  minimizeWindow,
  onWindowResized,
  toggleMaximizeWindow,
} from '../lib/backend';
import { BrandMark, Icon } from './Icons';
import { toolTitle, type UI } from './shared';

function WinGlyph({ kind }: { kind: 'min' | 'max' | 'restore' | 'close' }) {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.15" aria-hidden="true" focusable="false">
      {kind === 'min' && <path d="M1 5h8" />}
      {kind === 'max' && <rect x="1.5" y="1.5" width="7" height="7" rx="0.5" />}
      {kind === 'restore' && (
        <>
          <rect x="1.5" y="3" width="5.5" height="5.5" rx="0.5" />
          <path d="M3 3V1.5h5.5V7H7" />
        </>
      )}
      {kind === 'close' && <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" />}
    </svg>
  );
}

export function TopBar({ state, actions }: UI) {
  const desktop = isTauriRuntime();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.shell = desktop ? 'tauri' : 'web';
    if (!desktop) {
      delete document.documentElement.dataset.maximized;
      return;
    }
    let alive = true;
    const sync = () => {
      isWindowMaximized().then((on) => {
        if (!alive) return;
        setMaximized(on);
        document.documentElement.dataset.maximized = String(on);
      }).catch(() => {});
    };
    sync();
    const unlisten = onWindowResized(sync);
    return () => {
      alive = false;
      unlisten.then((fn) => fn()).catch(() => {});
    };
  }, [desktop]);

  const working = state.screen === 'work';
  const undo = L({ ko: '되돌리기', en: 'Undo' });
  const commands = L({ ko: '명령 검색', en: 'Commands' });
  const settings = L({ ko: '설정', en: 'Settings' });
  const shortcuts = L({ ko: '단축키', en: 'Shortcuts' });
  const minLabel = L({ ko: '최소화', en: 'Minimize' });
  const maxLabel = maximized ? L({ ko: '이전 크기로', en: 'Restore' }) : L({ ko: '최대화', en: 'Maximize' });
  const closeLabel = L({ ko: '닫기', en: 'Close' });

  const handleToggleMax = () => {
    toggleMaximizeWindow()
      .then(() => isWindowMaximized())
      .then((on) => {
        setMaximized(on);
        document.documentElement.dataset.maximized = String(on);
      })
      .catch(() => {});
  };

  return (
    <header className={'topbar' + (desktop ? ' has-win' : '')} data-tauri-drag-region>
      <button className="brand" title={L({ ko: '홈으로 이동', en: 'Go to home' })} onClick={() => actions.setScreen('hub')}>
        <BrandMark size={20} />
        <span>{L({ ko: 'PDF 툴킷', en: 'PDF Toolkit' })}</span>
      </button>
      {working && (
        <span className="topbar-chip" data-tauri-drag-region>
          {toolTitle(state.tool)}
        </span>
      )}
      <div
        className="sp topbar-drag"
        data-tauri-drag-region
        onDoubleClick={() => { if (desktop) handleToggleMax(); }}
      />
      <div className="top-actions">
        {working && (
          <>
            <button
              className="btn sm quiet"
              aria-label={undo}
              title={undo + ' (Ctrl+Z)'}
              disabled={!state.canUndo || state.isBusy}
              onClick={actions.undo}
            >
              <Icon name="undo" size={16} /><span className="btn-label">{undo}</span>
            </button>
            <button className="btn sm" disabled={state.isBusy} onClick={() => actions.pickAndAddFiles()}>
              <Icon name="plus" size={15} />{L({ ko: '파일 추가', en: 'Add files' })}
            </button>
          </>
        )}
        <button
          className="topbar-search"
          aria-label={commands}
          title={commands + ' (Ctrl+K)'}
          onClick={() => actions.setPaletteOpen(true)}
        >
          <span className="topbar-search-main">
            <Icon name="search" size={15} />
            <span className="btn-label">{commands}</span>
          </span>
          <kbd className="btn-label">Ctrl K</kbd>
        </button>
        <span className="topbar-vline" aria-hidden="true" />
        <button
          className="topbar-icon"
          aria-haspopup="dialog"
          aria-expanded={state.settingsOpen}
          aria-label={settings}
          title={settings + ' (Ctrl+,)'}
          onClick={() => actions.setSettingsOpen(true)}
        >
          <Icon name="settings" size={17} />
        </button>
        <button
          className="topbar-icon"
          aria-haspopup="dialog"
          aria-expanded={state.kbdHelpOpen}
          aria-label={shortcuts}
          title={shortcuts + ' (F1)'}
          onClick={() => actions.setKbdHelpOpen(true)}
        >
          <Icon name="keyboard" size={17} />
        </button>
      </div>
      {desktop && (
        <div className="win-controls" role="group" aria-label={L({ ko: '창 제어', en: 'Window controls' })}>
          <button type="button" className="win-btn" aria-label={minLabel} title={minLabel} onClick={() => minimizeWindow().catch(() => {})}>
            <WinGlyph kind="min" />
          </button>
          <button type="button" className="win-btn" aria-label={maxLabel} title={maxLabel} onClick={handleToggleMax}>
            <WinGlyph kind={maximized ? 'restore' : 'max'} />
          </button>
          <button type="button" className="win-btn win-close" aria-label={closeLabel} title={closeLabel} onClick={() => closeWindow().catch(() => {})}>
            <WinGlyph kind="close" />
          </button>
        </div>
      )}
    </header>
  );
}
