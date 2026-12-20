import { useEffect, useRef } from 'react';
import { usePdfToolkit } from './state/usePdfToolkit';
import { useFileDrop } from './state/useFileDrop';
import { Banners } from './components/Banners';
import { CommandPalette } from './components/CommandPalette';
import { CompareCard } from './components/CompareCard';
import { DocTable } from './components/DocTable';
import { HubView } from './components/HubView';
import { Icon } from './components/Icons';
import { Inspector } from './components/Inspector';
import { KbdHelp } from './components/KbdHelp';
import { LightboxModal } from './components/LightboxModal';
import { PageBoard } from './components/PageBoard';
import { ProtectView } from './components/ProtectView';
import { ResultRibbon } from './components/ResultRibbon';
import { SettingsDialog } from './components/SettingsDialog';
import { SimpleDocList } from './components/SimpleDocList';
import { SubRibbon } from './components/SubRibbon';
import { ToolRail } from './components/ToolRail';
import { TopBar } from './components/TopBar';
import { useProtect, type ProtectSession } from './components/useProtect';
import type { UI } from './components/shared';
import { L, useLocale } from './i18n';

function EmptyWork({ actions }: UI) {
  return (
    <div className="canvas-scroll">
      <section className="empty-note">
        <h2>{L({ ko: '아직 파일이 없습니다', en: 'No files yet' })}</h2>
        <p>{L({ ko: 'PDF나 사진을 여기에 놓거나 파일을 골라 주세요.', en: 'Drop PDFs or images here, or choose files.' })}</p>
        <button className="btn lg" onClick={() => actions.pickAndAddFiles()}><Icon name="plus" size={18} />{L({ ko: '파일 선택', en: 'Choose files' })}</button>
      </section>
    </div>
  );
}

function Canvas({ ui, protect }: { ui: UI; protect: ProtectSession }) {
  const { state } = ui;
  if (!state.docs.length) return <EmptyWork {...ui} />;
  if (state.tool === 'protect') return <ProtectView ui={ui} protect={protect} />;
  switch (state.viewMode) {
    case 'compare': return <CompareCard {...ui} />;
    case 'board': return <PageBoard {...ui} />;
    case 'table': return <DocTable {...ui} />;
    case 'list': return <SimpleDocList {...ui} />;
  }
}

function WorkView(ui: UI) {
  const protect = useProtect(ui);
  return (
    <div className="workspace">
      <ToolRail {...ui} />
      <main className="work">
        <SubRibbon {...ui} />
        <Banners {...ui} />
        <Canvas ui={ui} protect={protect} />
        <ResultRibbon {...ui} />
      </main>
      <Inspector ui={ui} protect={protect} />
    </div>
  );
}

export default function App() {
  const locale = useLocale();
  const ui = usePdfToolkit();
  const { state } = ui;
  const { hover, handlers } = useFileDrop(ui);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    document.title = L({ ko: 'PDF 툴킷 — 로컬 PDF 간편 도구', en: 'PDF Toolkit — simple local PDF tools' });
  }, [locale]);
  return (
    <div className="app-shell" {...handlers}>
      <TopBar {...ui} />
      {state.screen === 'hub' ? <HubView ui={ui} drop={hover} /> : <WorkView {...ui} />}
      {state.kbdHelpOpen && <KbdHelp {...ui} />}
      {state.lightboxUid && <LightboxModal {...ui} />}
      {state.paletteOpen && <CommandPalette {...ui} />}
      {state.settingsOpen && <SettingsDialog {...ui} />}
      <div className={'toast' + (state.toast ? ' on' : '')} role="status" aria-live="polite">{state.toast}</div>
      <div className="sr-only" aria-live="polite">{state.announce}</div>
      {hover.active && state.screen === 'work' && (
        <div className="drop-overlay"><span>{L({ ko: '놓으면 파일을 추가합니다', en: 'Release to add files' })}</span></div>
      )}
    </div>
  );
}
