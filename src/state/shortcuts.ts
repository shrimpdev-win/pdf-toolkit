import { computeStats, getVisibleBoardPages, getVisibleTableDocs, isPicking, viewsForTool } from '../lib/pdfMath';
import type { CommandItem } from '../types/pdf';
import type { ToolkitStore } from './store';
import { L, type Msg } from '../i18n';

/** The password tool keeps its secrets in the form, so it can only be started through its own button. */
function execute(store: ToolkitStore) {
  if (store.getState().tool === 'protect') document.getElementById('btnExec')?.click();
  else void store.actions.executeJob();
}

function search(store: ToolkitStore) {
  if (!viewsForTool(store.getState().tool).includes('table')) store.actions.selectTool('merge');
  store.actions.setScreen('work');
  store.actions.setViewMode('table');
  requestAnimationFrame(() => document.getElementById('inpSearch')?.focus());
}

type CommandDef = [id: string, label: Msg, kbd: string | Msg, run: () => void];

/** Builds the palette commands with labels resolved in the current language — call at use time. */
export function commandsFor(store: ToolkitStore): CommandItem[] {
  const a = store.actions;
  const items: CommandDef[] = [
    ['merge', { ko: 'PDF와 사진 합치기', en: 'Merge PDFs and images' }, { ko: '도구', en: 'Tool' }, () => a.selectTool('merge')],
    ['compress', { ko: '용량 줄이기', en: 'Reduce file size' }, { ko: '도구', en: 'Tool' }, () => a.selectTool('compress')],
    ['organize', { ko: '페이지 정리', en: 'Organize pages' }, { ko: '도구', en: 'Tool' }, () => a.selectTool('organize')],
    ['split', { ko: '나누기 · 쪽 번호로 추출', en: 'Split · extract by page number' }, { ko: '도구', en: 'Tool' }, () => { a.selectTool('split'); a.setSplitMode('range'); }],
    ['image', { ko: '쪽을 PNG · JPG 이미지로 저장', en: 'Save pages as PNG · JPG images' }, { ko: '도구', en: 'Tool' }, () => a.selectTool('image')],
    ['protect', { ko: '비밀번호 걸기 · 풀기', en: 'Lock or unlock with a password' }, { ko: '도구', en: 'Tool' }, () => a.selectTool('protect')],
    ['singlePng', { ko: '현재 선택한 1쪽만 PNG 즉시 저장', en: 'Save only the selected page as PNG now' }, { ko: '1쪽 PNG', en: '1-page PNG' }, () => {
      const s = store.getState();
      void a.exportSinglePage(s.focusPageUid ?? s.pages[0]?.uid ?? '', 'png');
    }],
    ['fixRotation', { ko: '기울어진 스캔 페이지 모두 바로 세우기', en: 'Straighten all rotated scan pages' }, { ko: '회전 교정', en: 'Fix rotation' }, a.fixAllRotatedPages],
    ['skipBlank', { ko: '빈 페이지 의심 항목 일괄 제외', en: 'Exclude all suspected blank pages' }, { ko: '빈 쪽', en: 'Blank' }, a.excludeBlankSuspectPages],
    ['search', { ko: '파일명 검색 (표 모드로 이동)', en: 'Search file names (switches to table view)' }, 'Ctrl+F', () => search(store)],
    ['view', { ko: '보기 방식 바꾸기', en: 'Cycle view' }, { ko: '보기', en: 'View' }, () => {
      const { tool, viewMode } = store.getState(), order = viewsForTool(tool);
      a.setScreen('work'); a.setViewMode(order[(order.indexOf(viewMode) + 1) % order.length]);
    }],
    ['undo', { ko: '마지막 편집 되돌리기', en: 'Undo last edit' }, 'Ctrl+Z', a.undo],
    ['home', { ko: '홈으로 이동', en: 'Go to home' }, { ko: '홈', en: 'Home' }, () => a.setScreen('hub')],
    ['execute', { ko: '지금 바로 저장 실행하기', en: 'Run and save now' }, 'Ctrl+Enter', () => { a.setScreen('work'); execute(store); }],
    ['theme', { ko: '라이트 / 다크 테마 전환', en: 'Toggle light / dark theme' }, { ko: '테마', en: 'Theme' }, a.toggleTheme],
    ['settings', { ko: '설정 열기', en: 'Open settings' }, 'Ctrl+,', () => a.setSettingsOpen(true)],
    ['shortcuts', { ko: '단축키 보기', en: 'Show keyboard shortcuts' }, 'F1', () => a.setKbdHelpOpen(true)],
  ];
  return items.map(([id, msg, rawKbd, run]) => {
    const label = L(msg), kbd = typeof rawKbd === 'string' ? rawKbd : L(rawKbd);
    // Keywords carry every language so a search typed in either language still matches.
    const keywords = [id, label, kbd, ...Object.values(msg), ...(typeof rawKbd === 'string' ? [] : Object.values(rawKbd))].join(' ');
    return { id, label, kbd, keywords, run: () => { a.setPaletteOpen(false); run(); } };
  });
}

export function handleShortcut(e: KeyboardEvent, store: ToolkitStore) {
  if (e.defaultPrevented || e.isComposing || e.altKey) return;
  const s = store.getState(), a = store.actions;
  const key = e.key.toLowerCase();
  const target = e.target instanceof Element ? e.target : null;
  const editable = target?.closest('input,select,textarea,[contenteditable="true"]');
  if (key === 'escape') {
    if (s.paletteOpen) a.setPaletteOpen(false);
    else if (s.lightboxUid) a.closeLightbox();
    else if (s.kbdHelpOpen) a.setKbdHelpOpen(false);
    else if (s.isBusy) void a.cancelJob();
    else if (s.screen === 'work' && s.selectedUids.length) a.clearSelection();
    else return;
    e.preventDefault(); return;
  }
  if (s.settingsOpen) return;
  if (key === 'f1') { a.setKbdHelpOpen(!s.kbdHelpOpen); e.preventDefault(); return; }
  const onBoard = s.screen === 'work' && s.viewMode === 'board' && !s.isBusy && !s.kbdHelpOpen;
  if (e.ctrlKey || e.metaKey) {
    const textEditable = editable instanceof HTMLInputElement
      ? !['checkbox', 'radio', 'range', 'button', 'submit', 'reset'].includes(editable.type)
      : Boolean(editable);
    if (key === 'k') a.setPaletteOpen(!s.paletteOpen);
    else if (key === ',') a.setSettingsOpen(true);
    else if (s.paletteOpen || textEditable || s.lightboxUid) return;
    else if (key === 'z' && !e.shiftKey) a.undo();
    else if (key === 'f') search(store);
    else if (key === 'enter') execute(store);
    else if (onBoard && key === 'a') a.selectAllPages();
    else if (onBoard && e.shiftKey && (key === 'arrowleft' || key === 'arrowright')) a.moveSelectionBy(key === 'arrowleft' ? -1 : 1);
    else return;
    e.preventDefault(); return;
  }
  if (editable || s.paletteOpen || s.kbdHelpOpen || s.screen !== 'work' || s.isBusy) return;
  if (key === ' ' && target?.closest('button,a')) return;
  if (s.lightboxUid) {
    if (key === 'arrowleft' || key === 'arrowright') a.stepLightbox(key === 'arrowleft' ? -1 : 1);
    else if (key === 'r') a.rotatePage(s.lightboxUid, e.shiftKey ? -90 : 90);
    else if (key === 'delete') a.toggleExcludePage(s.lightboxUid);
    else return;
  } else if (s.viewMode === 'board') {
    const list = getVisibleBoardPages(s, computeStats(s));
    const idx = list.findIndex(p => p.uid === s.focusPageUid);
    const p = list[idx];
    const steps: Record<string, number> = { arrowleft: -1, arrowright: 1, arrowup: -s.boardCols, arrowdown: s.boardCols,
      home: -list.length, end: list.length };
    const picking = isPicking(s);
    if (key in steps) {
      const to = idx < 0 ? 0 : idx + steps[key];
      // Up/down past the edge stays put instead of jumping to the first or last page.
      const vertical = key === 'arrowup' || key === 'arrowdown';
      const next = vertical && (to < 0 || to >= list.length) ? p : list[Math.max(0, Math.min(list.length - 1, to))];
      if (!next) return;
      if (picking) a.focusPage(next.uid);
      else a.selectPage(next.uid, e.shiftKey ? 'range' : 'replace');
    } else if (!p) return;
    else if (key === 'r') a.rotateSelection(e.shiftKey ? -90 : 90);
    else if (key === 'delete') a.toggleExcludeSelection();
    else if (key === ' ') a.openLightbox(p.uid);
    else if (key === 'enter' && picking && !target?.closest('button')) a.togglePickPage(p.uid);
    else return;
  } else {
    const list = s.viewMode === 'table' ? getVisibleTableDocs(s) : s.docs;
    const idx = list.findIndex(d => d.id === s.focusDocId);
    const d = list[idx];
    if (key === 'arrowup' || key === 'arrowdown') {
      const next = list[Math.max(0, Math.min(list.length - 1, idx + (key === 'arrowup' ? -1 : 1)))];
      if (next) a.focusDoc(next.id);
    } else if (!d || d.status !== 'ok') return;
    else if (key === 'r') a.rotateDoc(d.id, e.shiftKey ? -90 : 90);
    else if (key === 'delete') a.toggleDocChecked(d.id);
    else if (key === ' ') {
      const page = s.pages.find(p => p.docId === d.id);
      if (page) a.openLightbox(page.uid);
    } else return;
  }
  e.preventDefault();
}
