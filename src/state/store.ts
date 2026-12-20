import type { AppState, ExecuteJobRequest, PdfDoc, PdfPageItem, ToolMode } from '../types/pdf';
import * as backend from '../lib/backend';
import { reorderPages } from '../lib/boardLayout';
import { arePagesMixed, computeStats, defaultViewForTool, getVisibleBoardPages, getVisibleTableDocs, isAutoFixRotTarget, planSplitForTarget } from '../lib/pdfMath';
import { saveManualTheme } from '../lib/theme';
import { fromInspection, isSupportedPath, MB, samplePrefix } from '../lib/samples';
import type { PdfToolkitController } from './controller';
import { getLocaleTag, L } from '../i18n';
import { docFocus, doneSummary, initialState, makeRequest, pagesInDocOrder, policyApplies, scenarioState, toolSettings } from './model';

type Snapshot = Pick<AppState, 'docs' | 'pages' | 'splitCuts' | 'filterDoc' | 'focusDocId' | 'focusPageUid'>;
type PageSet = Pick<AppState, 'docs' | 'pages'>;
type Actions = PdfToolkitController['actions'];
const rotate = (angle: number, deg: number) => ((angle + deg) % 360 + 360) % 360;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(n)));
const reason = (e: unknown) => e instanceof Error ? e.message : String(e);
const relocked = ({ unlockSession: _, ...doc }: PdfDoc): PdfDoc => ({ ...doc, status: 'locked' });
/** Everything a comparison depends on. Changing any of it makes the compared file and its size outdated. */
const compareInputs = ['docs', 'pages', 'compressPreset', 'textPolicy', 'customTargetMB', 'tool', 'authSession'] as const;
const correctedRotation = { rot: 0, intrinsicRot: 0, userRotated: false };

export function createStore() {
  let s = initialState();
  let generation = 0;
  let nextId = 0;
  let estimatedOutputBytes: number | undefined;
  const listeners = new Set<() => void>();
  const history: Snapshot[] = [];
  let lastRangeDocId: string | undefined;
  /**
   * Passwords of unlocked files by document id. They live only here, for one password session: never in the state,
   * undo history, cache keys or logs. `endSession` drops them and locks the files again.
   */
  const passwords = new Map<string, string>();
  let unlocking = 0;
  let cancelRequested: string | null = null;

  function patch(change: Partial<AppState>) {
    if ((change.docs && change.docs !== s.docs) || (change.compressPreset && change.compressPreset !== s.compressPreset)) {
      estimatedOutputBytes = undefined;
    }
    if (compareInputs.some(key => key in change && change[key] !== s[key])) {
      change = { ...change, compareCandidate: null, compareEpoch: s.compareEpoch + 1 };
    }
    if (change.pages && change.pages !== s.pages && s.selectedUids.length && !change.selectedUids) {
      const open = new Set(change.pages.map(p => p.uid));
      if (s.selectedUids.some(uid => !open.has(uid))) {
        change = { ...change, selectedUids: s.selectedUids.filter(uid => open.has(uid)) };
      }
    }
    if (change.selectedUids?.length === 0) change = { ...change, selectAnchor: null };
    s = { ...s, ...change };
    if (change.docs && passwords.size) {
      const open = new Set(s.docs.filter(d => d.unlockSession !== undefined).map(d => d.id));
      for (const id of passwords.keys()) if (!open.has(id)) passwords.delete(id);
    }
    listeners.forEach(fn => fn());
  }
  /** Moves cut positions along with their pages. Cuts whose page is gone disappear. */
  function keepCuts(cuts: number[], from: PageSet, to: PageSet) {
    const old = computeStats({ ...s, docs: from.docs, pages: from.pages }).activePages;
    const anchors = new Set(cuts.map(i => old[i]?.uid));
    const active = computeStats({ ...s, docs: to.docs, pages: to.pages }).activePages;
    return active.flatMap((p, i) => i < active.length - 1 && anchors.has(p.uid) ? [i] : []);
  }
  /**
   * Ends the password session: forgets every password, locks the files again together with their pages and makes
   * unlock answers that are still on their way worthless. Returns the state change so callers can apply it in one step.
   */
  function endSession(): Partial<AppState> {
    if (!unlocking && !s.docs.some(d => d.status === 'locked' || d.unlockSession !== undefined)) return {};
    passwords.clear();
    const session = { authSession: s.authSession + 1, pwErrId: '' };
    const opened = new Set(s.docs.filter(d => d.unlockSession !== undefined).map(d => d.id));
    if (!opened.size) return session;
    const docs = s.docs.map(d => opened.has(d.id) ? relocked(d) : d);
    const pages = s.pages.filter(p => !opened.has(p.docId));
    const focusDocId = s.focusDocId && !opened.has(s.focusDocId) ? s.focusDocId : docs.find(d => d.status === 'ok')?.id ?? s.focusDocId;
    return { ...session, docs, pages,
      splitCuts: s.splitCuts.length ? keepCuts(s.splitCuts, s, { docs, pages }) : s.splitCuts,
      filterDoc: opened.has(s.filterDoc) ? 'all' : s.filterDoc,
      ...(focusDocId === s.focusDocId && pages.some(p => p.uid === s.focusPageUid) ? {} : docFocus(pages, focusDocId)),
      lightboxUid: pages.some(p => p.uid === s.lightboxUid) ? s.lightboxUid : null };
  }
  /** State change for entering a tool. Another tool is another task, so passwords do not come along. */
  function toolChange(tool: ToolMode): Partial<AppState> {
    const ended = tool === s.tool ? {} : endSession();
    return { ...ended, ...toolSettings({ ...s, ...ended }, tool) };
  }
  function edit(change: Partial<AppState>, rangeDocId?: string) {
    if (s.isBusy) return;
    const { docs, pages, splitCuts, filterDoc, focusDocId, focusPageUid } = s;
    const mergeRange = rangeDocId !== undefined && rangeDocId === lastRangeDocId;
    if (!mergeRange) {
      history.push({ docs, pages, splitCuts, filterDoc, focusDocId, focusPageUid });
      if (history.length > 25) history.shift();
    }
    lastRangeDocId = rangeDocId;
    // Rebase cuts from the start of the edit, even if an intermediate range was empty.
    const base = history[history.length - 1];
    if ((change.pages || change.docs) && base.splitCuts.length && !change.splitCuts) {
      change.splitCuts = keepCuts(base.splitCuts, base, { docs: change.docs ?? s.docs, pages: change.pages ?? s.pages });
    }
    patch({ done: null, canUndo: true, ...change });
  }
  function changePages(match: (p: PdfPageItem) => boolean, update: (p: PdfPageItem) => Partial<PdfPageItem>) {
    if (s.pages.some(match)) edit({ pages: s.pages.map(p => match(p) ? { ...p, ...update(p) } : p) });
  }
  function reorder(docs: PdfDoc[], sortBy: AppState['sortBy']) {
    edit({ docs, pages: pagesInDocOrder(docs, s.pages), sortBy, lastCheckedIdx: -1 });
  }
  /** Moving whole documents would silently undo a hand-made page order, so it waits until that is resolved. */
  function docOrderLocked() {
    if (!arePagesMixed(s.docs, s.pages)) return false;
    patch({ toast: L({ ko: '쪽 순서를 직접 바꾼 상태입니다. 먼저 문서 순서로 되돌려 주세요.',
      en: 'Pages are in a custom order. Restore the document order first.' }) });
    return true;
  }
  function pageMovesLocked() {
    if (s.filterDoc === 'all') return false;
    patch({ toast: L({ ko: '한 문서만 보는 중에는 쪽을 옮길 수 없습니다. 전체 보기로 바꿔 주세요.',
      en: 'Pages can’t be moved while one document is shown. Switch to all documents.' }) });
    return true;
  }
  const boardPages = () => getVisibleBoardPages(s, computeStats(s));
  /** Pages a keyboard or toolbar command acts on: always the selection, or the visible focused page without one. */
  function operands(): string[] {
    if (s.selectedUids.length) return s.selectedUids;
    return boardPages().some(p => p.uid === s.focusPageUid) ? [s.focusPageUid!] : [];
  }
  /** Makes the comparison start over, e.g. because the compared file can no longer be saved as it was shown. */
  function dropComparison(change: Partial<AppState> = {}) {
    patch({ ...change, compareCandidate: null, compareEpoch: s.compareEpoch + 1 });
  }
  /**
   * The native cache forgets candidates after a while and refuses them when the file changed, and would then silently
   * compress again. Asking for the same comparison first returns the same id only if those exact bytes will be written.
   */
  async function candidateStillValid(req: ExecuteJobRequest) {
    const [{ docPath: path, password }] = req.pages;
    const { candidateId } = await backend.renderCompressCompare({ path, pageNumber: 1, password, preset: req.compressPreset,
      textPolicy: req.textPolicy, targetBytes: req.targetBytes, maxWidthPx: 64 });
    return candidateId === req.candidateId;
  }
  function keepDocs(keep: (d: PdfDoc) => boolean) {
    const docs = s.docs.filter(keep);
    if (docs.length === s.docs.length) return;
    const ids = new Set(docs.map(d => d.id));
    const pages = s.pages.filter(p => ids.has(p.docId));
    const focusDocId = s.focusDocId && ids.has(s.focusDocId) ? s.focusDocId : docs.find(d => d.status === 'ok')?.id ?? docs[0]?.id ?? null;
    edit({ docs, pages, ...docFocus(pages, focusDocId),
      focusPageUid: pages.find(p => p.docId === focusDocId && p.uid === s.focusPageUid)?.uid ?? docFocus(pages, focusDocId).focusPageUid,
      filterDoc: ids.has(s.filterDoc) ? s.filterDoc : 'all', lastCheckedIdx: -1, pwErrId: '',
      lightboxUid: pages.some(p => p.uid === s.lightboxUid) ? s.lightboxUid : null });
  }
  function scopedPick(mode: boolean | 'invert') {
    const ids = new Set(getVisibleBoardPages(s, computeStats(s)).filter(p => !p.excluded).map(p => p.uid));
    changePages(p => ids.has(p.uid) && (mode === 'invert' || p.picked !== mode),
      p => ({ picked: mode === 'invert' ? !p.picked : mode }));
  }
  function currentPath() {
    return s.done?.primaryOutputPath || s.docs.find(d => d.id === s.focusDocId)?.path || s.docs[0]?.path;
  }
  function options(change: Partial<AppState>) {
    if (s.isBusy) return;
    lastRangeDocId = undefined;
    patch({ ...change, done: null });
  }
  const actions: Actions = {
    setScreen: screen => patch(screen === 'hub' ? { ...(s.isBusy ? {} : endSession()), screen, textPolicy: 'preserve', selectedUids: [] } : { screen }),
    selectTool: tool => { if (!s.isBusy) options(toolChange(tool)); },
    setViewMode: (viewMode, pin = true) => patch({ viewMode, userPinnedView: pin, selectedUids: [] }),
    toggleTheme: () => actions.setTheme(s.theme === 'dark' ? 'light' : 'dark'),
    setTheme: theme => { saveManualTheme(theme); patch({ theme }); },
    setThumbW: w => patch({ thumbW: clamp(w, 80, 320) }),
    setBoardCols: boardCols => { if (boardCols !== s.boardCols) patch({ boardCols }); },
    setPaletteOpen: paletteOpen => patch({ paletteOpen }),
    setKbdHelpOpen: kbdHelpOpen => patch({ kbdHelpOpen }),
    setSettingsOpen: settingsOpen => patch({ settingsOpen }),
    showToast: toast => patch({ toast }),

    pickAndAddFiles: async tool => {
      const started = generation;
      try {
        const paths = await backend.pickFiles(tool ?? s.tool, !!s.docs.length);
        if (generation === started && paths.length) await actions.addFiles(paths, { tool });
      } catch (e) { patch({ toast: reason(e) }); }
    },
    openTool: async tool => {
      if (s.docs.length) actions.selectTool(tool);
      else await actions.pickAndAddFiles(tool);
    },
    addFiles: async (paths, { tool, enter = false } = {}) => {
      if (!paths.length || s.isBusy) return false;
      const started = generation;
      const files = paths.filter(isSupportedPath);
      const rejected = paths.find(path => !isSupportedPath(path))?.split(/[\\/]/).pop();
      if (!files.length) {
        patch({ toast: L({ ko: 'PDF나 사진(JPG, PNG, WebP, BMP) 파일을 선택해 주세요.', en: 'Please choose PDF or image files (JPG, PNG, WebP, BMP).' }) });
        return false;
      }
      try {
        const results = await backend.inspectPdfs(files);
        if (started !== generation || s.isBusy || !results.length) return false;
        const groups = results.map((d, i) => fromInspection(d, 'file' + ++nextId, s.docs.length + i));
        const docs = [...s.docs, ...groups.map(g => g.doc)];
        const pages = [...s.pages, ...groups.flatMap(g => g.pages)];
        const n = results.length;
        const toast = L({ ko: '파일 {n}개를 추가했습니다.', en: n === 1 ? 'Added {n} file.' : 'Added {n} files.' }, { n })
          + (rejected ? ' ' + L({ ko: '{name}은(는) 열 수 없는 형식입니다.', en: '{name} is not a supported format.' }, { name: rejected }) : '');
        edit({ docs, pages, ...docFocus(pages, groups[0].doc.id), lastCheckedIdx: -1, sortBy: 'manual', toast });
        const entering: ToolMode | undefined = tool ?? (enter ? s.tool : undefined);
        if (entering) patch(toolChange(entering));
        else if (!s.userPinnedView) patch({ viewMode: defaultViewForTool(s.tool, docs.length, s.imgScope) });
        return true;
      } catch (e) { if (started === generation) patch({ toast: reason(e) }); return false; }
    },
    loadSampleScenario: scenario => {
      if (s.isBusy) { patch({ toast: L({ ko: '진행 중인 작업을 먼저 취소해 주세요.', en: 'Please cancel the running job first.' }) }); return; }
      generation++;
      history.length = 0;
      lastRangeDocId = undefined;
      patch(scenarioState(s, scenario));
    },
    pickOutputFolder: async () => {
      try {
        const dir = await backend.pickFolder();
        if (dir) options({ customOutputDir: dir, outputDirPolicy: 'customFolder' });
      } catch (e) { patch({ toast: reason(e) }); }
    },

    setFilterDoc: filterDoc => {
      if (filterDoc === 'all') patch({ filterDoc, selectedUids: [] });
      else if (s.docs.some(d => d.id === filterDoc)) patch({ filterDoc, selectedUids: [], ...docFocus(s.pages, filterDoc) });
    },
    focusDoc: id => { if (s.docs.some(d => d.id === id)) patch(docFocus(s.pages, id)); },
    toggleDocChecked: (id, visibleIdx, shiftKey = false) => {
      const visible = s.viewMode === 'table' ? getVisibleTableDocs(s) : s.docs;
      const idx = visibleIdx !== undefined && visible[visibleIdx]?.id === id ? visibleIdx : visible.findIndex(d => d.id === id);
      if (idx < 0) return;
      const checked = !visible[idx].checked;
      const anchor = shiftKey && s.lastCheckedIdx >= 0 && s.lastCheckedIdx < visible.length ? s.lastCheckedIdx : idx;
      const ids = new Set(visible.slice(Math.min(anchor, idx), Math.max(anchor, idx) + 1)
        .filter(d => d.status === 'ok').map(d => d.id));
      if (!ids.size) return;
      edit({ docs: s.docs.map(d => ids.has(d.id) ? { ...d, checked } : d), lastCheckedIdx: idx });
    },
    toggleAllVisibleChecked: checked => {
      const ids = new Set(getVisibleTableDocs(s).filter(d => d.status === 'ok' && d.checked !== checked).map(d => d.id));
      if (ids.size) edit({ docs: s.docs.map(d => ids.has(d.id) ? { ...d, checked } : d) });
    },
    removeUncheckedDocs: () => keepDocs(d => d.checked),
    moveDoc: (idx, dir) => {
      const docs = [...s.docs];
      if (!docs[idx] || !docs[idx + dir] || docOrderLocked()) return;
      [docs[idx], docs[idx + dir]] = [docs[idx + dir], docs[idx]];
      reorder(docs, 'manual');
    },
    restoreDocOrder: () => { if (arePagesMixed(s.docs, s.pages)) edit({ pages: pagesInDocOrder(s.docs, s.pages) }); },
    removeDoc: id => keepDocs(d => d.id !== id),
    setDocRange: (id, range) => {
      if (s.docs.some(d => d.id === id && d.range !== range)) {
        edit({ docs: s.docs.map(d => d.id === id ? { ...d, range } : d) }, id);
      }
    },
    rotateDoc: (id, deg = 90) => changePages(p => p.docId === id, p => ({ rot: rotate(p.rot, deg), userRotated: true })),
    setSearch: search => patch({ search, lastCheckedIdx: -1 }),
    applySort: sort => {
      if (sort === 'manual') { patch({ sortBy: sort }); return; }
      if (docOrderLocked()) return;
      const sorted = [...s.docs].sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name, getLocaleTag(), { numeric: true }) :
        sort === 'pages' ? b.pages - a.pages : b.sizeBytes - a.sizeBytes);
      reorder(sorted, sort);
    },
    skipErrorDocs: () => keepDocs(d => d.status === 'ok'),
    unlockLockedDoc: async (id, password) => {
      const d = s.docs.find(doc => doc.id === id && doc.status === 'locked');
      if (!d || s.isBusy) return;
      if (!password.trim()) { patch({ pwErrId: id, toast: L({ ko: '비밀번호를 입력해 주세요.', en: 'Please enter the password.' }) }); return; }
      const session = s.authSession;
      unlocking++;
      try {
        const result = await backend.unlockPdf(d.path, password);
        const current = s.docs.find(doc => doc.id === id);
        if (s.authSession !== session || current?.status !== 'locked' || s.isBusy) return;
        if (result.status !== 'ok') throw new Error(result.errorMessage || L({ ko: '비밀번호를 확인해 주세요.', en: 'Please check the password.' }));
        const group = fromInspection(result, id, current.colorIndex - 1);
        const docs = s.docs.map(doc => doc.id === id ? { ...group.doc, checked: current.checked, unlockSession: session } : doc);
        const pages = [...s.pages];
        const following = new Set(docs.slice(docs.findIndex(doc => doc.id === id) + 1).map(doc => doc.id));
        const idx = pages.findIndex(p => following.has(p.docId));
        pages.splice(idx < 0 ? pages.length : idx, 0, ...group.pages);
        passwords.set(id, password);
        edit({ docs, pages, pwErrId: '', ...docFocus(pages, id), toast: L({ ko: '문서 잠금을 해제했습니다.', en: 'Document unlocked.' }) });
      } catch (e) {
        if (s.authSession === session && s.docs.some(doc => doc.id === id && doc.status === 'locked')) patch({ pwErrId: id, toast: reason(e) });
      } finally { unlocking--; }
    },

    focusPage: uid => {
      const page = s.pages.find(p => p.uid === uid);
      if (page) patch({ focusPageUid: uid, focusDocId: page.docId });
    },
    rotatePage: (uid, deg) => changePages(p => p.uid === uid, p => ({ rot: rotate(p.rot, deg), userRotated: true })),
    selectPage: (uid, mode = 'replace') => {
      const page = s.pages.find(p => p.uid === uid);
      if (!page) return;
      const focus = { focusPageUid: uid, focusDocId: page.docId };
      if (mode === 'range' && s.selectAnchor) {
        const uids = boardPages().map(p => p.uid);
        const from = uids.indexOf(s.selectAnchor), to = uids.indexOf(uid);
        if (from >= 0 && to >= 0) { patch({ ...focus, selectedUids: uids.slice(Math.min(from, to), Math.max(from, to) + 1) }); return; }
      }
      if (mode === 'toggle' && s.selectedUids.includes(uid)) {
        const rest = new Set(s.selectedUids.filter(x => x !== uid));
        // Focus and range start move to the nearest page that is still selected, so they never point at a deselected one.
        const list = boardPages(), at = list.findIndex(p => p.uid === uid);
        const near = list.map((p, i) => [p, Math.abs(i - at)] as const).filter(([p]) => rest.has(p.uid)).sort((a, b) => a[1] - b[1])[0]?.[0];
        patch({ selectedUids: [...rest], ...(near ? { focusPageUid: near.uid, focusDocId: near.docId, selectAnchor: near.uid } : focus) });
        return;
      }
      const selectedUids = mode !== 'toggle' ? [uid] : [...s.selectedUids, uid];
      patch({ ...focus, selectedUids, selectAnchor: uid });
    },
    selectAllPages: () => patch({ selectedUids: boardPages().map(p => p.uid) }),
    clearSelection: () => patch({ selectedUids: [], selectAnchor: null }),
    movePages: (uids, beforeUid) => {
      if (s.isBusy || !uids.length || pageMovesLocked()) return;
      const pages = reorderPages(s.pages, new Set(uids), beforeUid, boardPages().at(-1)?.uid);
      if (pages === s.pages) return;
      edit({ pages });
      const at = computeStats(s).activePages.findIndex(p => p.uid === uids[0]) + 1;
      if (at) patch({ announce: L({ ko: '{n}쪽을 옮겼습니다. 이제 {at}번째입니다.', en: uids.length === 1 ? 'Moved {n} page. Now at position {at}.'
        : 'Moved {n} pages. Now at position {at}.' }, { n: uids.length, at }) });
    },
    moveSelectionBy: dir => {
      const visible = boardPages().map(p => p.uid);
      const moving = new Set(operands());
      const uids = visible.filter(uid => moving.has(uid));
      if (!uids.length) return;
      if (dir < 0) actions.movePages(uids, visible[Math.max(0, visible.indexOf(uids[0]) - 1)]);
      else actions.movePages(uids, visible[visible.indexOf(uids[uids.length - 1]) + 2] ?? null);
    },
    moveSelectionTo: position => {
      const moving = new Set(operands());
      const uids = boardPages().filter(p => moving.has(p.uid)).map(p => p.uid);
      const rest = computeStats(s).activePages.filter(p => !moving.has(p.uid));
      if (uids.length && Number.isFinite(position)) actions.movePages(uids, rest[Math.max(1, Math.floor(position)) - 1]?.uid ?? null);
    },
    rotateSelection: deg => {
      const uids = new Set(operands());
      changePages(p => uids.has(p.uid), p => ({ rot: rotate(p.rot, deg), userRotated: true }));
    },
    toggleExcludeSelection: () => {
      const uids = new Set(operands());
      const excluded = s.pages.some(p => uids.has(p.uid) && !p.excluded);
      changePages(p => uids.has(p.uid) && p.excluded !== excluded, () => ({ excluded }));
    },
    toggleExcludePage: uid => changePages(p => p.uid === uid, p => ({ excluded: !p.excluded })),
    togglePickPage: uid => changePages(p => p.uid === uid && !p.excluded, p => ({ picked: !p.picked })),
    pickScopedAll: () => scopedPick(true),
    pickScopedNone: () => scopedPick(false),
    pickScopedInvert: () => scopedPick('invert'),
    fixAllRotatedPages: () => changePages(isAutoFixRotTarget, () => correctedRotation),
    excludeBlankSuspectPages: () => changePages(p => p.isBlank && !p.excluded, () => ({ excluded: true })),
    toggleSplitCut: i => {
      if (!Number.isInteger(i) || i < 0 || i >= computeStats(s).effectivePages - 1) return;
      edit({ splitCuts: s.splitCuts.includes(i) ? s.splitCuts.filter(x => x !== i) : [...s.splitCuts, i].sort((a, b) => a - b) });
    },
    cutAtDocumentBoundaries: () => {
      const pages = computeStats(s).activePages;
      edit({ splitCuts: pages.flatMap((p, i) => pages[i + 1] && pages[i + 1].docId !== p.docId ? [i] : []) });
    },

    setMergeAlsoCompress: mergeAlsoCompress => options({ mergeAlsoCompress }),
    setMergeAutoFixRot: mergeAutoFixRot => options({ mergeAutoFixRot }),
    setCompressPreset: compressPreset => {
      const goals: Partial<Record<AppState['compressPreset'], number>> = { '5mb': 5, '10mb': 10, custom: s.customTargetMB };
      options({ compressPreset, compressGoalLimit: goals[compressPreset] ?? null,
        textPolicy: policyApplies({ compressPreset }) ? s.textPolicy : 'preserve' });
    },
    setCustomTargetMB: mb => {
      if (!Number.isFinite(mb) || mb <= 0) return;
      const customTargetMB = Math.min(2000, Math.max(0.1, Math.round(mb * 10) / 10));
      options({ customTargetMB, compressPreset: 'custom', compressGoalLimit: customTargetMB });
    },
    setTextPolicy: textPolicy => options({ textPolicy: policyApplies(s) ? textPolicy : 'preserve' }),
    setCompareZoom: compareZoom => patch({ compareZoom }),
    setImagePageFit: imagePageFit => options({ imagePageFit }),
    setProtectMode: protectMode => options({ protectMode, outNameCustom: '' }),
    switchToSplitForTarget: () => {
      const st = computeStats(s);
      const outputMB = estimatedOutputBytes === undefined ? st.totalMB : estimatedOutputBytes / MB;
      const { pagesPerFile } = planSplitForTarget(st.effectivePages, outputMB, st.targetLimit);
      if (!s.isBusy) options({ ...toolChange('split'), splitMode: 'every', splitEvery: pagesPerFile, viewMode: 'board', userPinnedView: true });
    },
    setSplitMode: splitMode => options({ splitMode, viewMode: ['pick', 'cut'].includes(splitMode) ? 'board' : s.viewMode }),
    setSplitRange: splitRange => options({ splitRange }),
    setSplitEvery: n => options({ splitEvery: Math.max(1, Number.isFinite(n) ? Math.floor(n) : 1) }),
    setImgFmt: imgFmt => options({ imgFmt }),
    setImgDpi: imgDpi => options({ imgDpi }),
    setImgScope: imgScope => options({ imgScope, viewMode: imgScope === 'picked' ? 'board' : s.viewMode }),
    setOutNameCustom: outNameCustom => options({ outNameCustom }),
    setOutputDirPolicy: outputDirPolicy => options({ outputDirPolicy }),
    setAutoOpenFolder: autoOpenFolder => options({ autoOpenFolder }),

    openLightbox: (uid, keepScale = false) => {
      const p = s.pages.find(page => page.uid === uid);
      if (p) patch({ lightboxUid: uid, lightboxScale: keepScale ? s.lightboxScale : 1, focusPageUid: uid, focusDocId: p.docId });
    },
    closeLightbox: () => patch({ lightboxUid: null }),
    cycleLightboxZoom: () => patch({ lightboxScale: s.lightboxScale === 2 ? 1 : s.lightboxScale + 0.5 }),
    stepLightbox: dir => {
      const i = s.pages.findIndex(p => p.uid === s.lightboxUid);
      if (i >= 0 && s.pages[i + dir]) actions.openLightbox(s.pages[i + dir].uid, true);
    },
    exportSinglePage: async (uid, format) => {
      const p = s.pages.find(page => page.uid === uid);
      const d = s.docs.find(doc => doc.id === p?.docId);
      if (!p || !d) { patch({ toast: L({ ko: '선택한 페이지가 없습니다.', en: 'No page is selected.' }) }); return; }
      if (s.outputDirPolicy === 'customFolder' && !s.customOutputDir) { patch({ toast: L({ ko: '저장 폴더를 선택해 주세요.', en: 'Please choose an output folder.' }) }); return; }
      try {
        const result = await backend.exportSinglePage({ path: d.path, password: passwords.get(d.id), pageNumber: p.pageInDoc, rotation: p.rot,
          dpi: s.tool === 'image' ? s.imgDpi : format === 'png' ? 300 : 150, format, outputDirPolicy: s.outputDirPolicy, customOutputDir: s.customOutputDir || null });
        patch({ toast: (s.isTauriRuntime && !d.path.startsWith(samplePrefix)
          ? L({ ko: '저장 완료 · {path}', en: 'Saved · {path}' }, { path: result.outputPath })
          : L({ ko: '저장 미리보기 · {path}', en: 'Save preview · {path}' }, { path: result.outputPath })) });
      } catch (e) { patch({ toast: reason(e) }); }
    },
    undo: () => {
      if (s.isBusy) return;
      const prev = history.pop();
      if (!prev) return;
      lastRangeDocId = undefined;
      // An undo can't bring a password back: only files that are unlocked right now stay unlocked.
      const closed = new Set<string>();
      const docs = prev.docs.map(doc => {
        if (doc.unlockSession === undefined) return doc;
        if (passwords.has(doc.id)) return { ...doc, unlockSession: s.authSession };
        closed.add(doc.id);
        return relocked(doc);
      });
      const pages = closed.size ? prev.pages.filter(p => !closed.has(p.docId)) : prev.pages;
      const splitCuts = closed.size && prev.splitCuts.length ? keepCuts(prev.splitCuts, prev, { docs, pages }) : prev.splitCuts;
      patch({ ...prev, docs, pages, splitCuts, done: null, pwErrId: '', canUndo: !!history.length, lastCheckedIdx: -1,
        focusPageUid: pages.some(p => p.uid === prev.focusPageUid) ? prev.focusPageUid : null,
        lightboxUid: pages.some(p => p.uid === s.lightboxUid) ? s.lightboxUid : null,
        sortBy: 'manual', toast: L({ ko: '마지막 편집을 되돌렸습니다.', en: 'Undid the last edit.' }) });
    },
    executeJob: async protect => {
      if (s.isBusy) return;
      const before = s;
      const st = computeStats(s);
      if (s.tool === 'protect' && !protect?.docs.length) {
        patch({ toast: L({ ko: '비밀번호를 먼저 입력해 주세요.', en: 'Enter the password first.' }) }); return;
      }
      if (st.hasInvalidRange && s.tool !== 'protect') { patch({ toast: L({ ko: '쪽 범위 오류를 먼저 수정해 주세요.', en: 'Please fix the page range errors first.' }) }); return; }
      if (!st.runnableCount) { patch({ toast: L({ ko: '실행할 페이지를 선택하거나 범위를 확인해 주세요.', en: 'Select pages to process or check the page ranges.' }) }); return; }
      if (s.outputDirPolicy === 'customFolder' && !s.customOutputDir) { patch({ toast: L({ ko: '저장 폴더를 선택해 주세요.', en: 'Please choose an output folder.' }) }); return; }
      const jobId = crypto.randomUUID();
      const req = makeRequest(s, st, jobId, protect, passwords);
      cancelRequested = null;
      patch({ isBusy: true, busyPct: 0, busyStep: L({ ko: '작업 준비 중', en: 'Preparing job' }), activeJobId: jobId, done: null, screen: 'work' });
      try {
        if (req.candidateId && !await candidateStillValid(req)) {
          if (s.activeJobId === jobId) dropComparison({ toast: L({ ko: '비교한 결과가 더 이상 유효하지 않아 저장하지 않았습니다. 다시 비교한 크기를 확인한 뒤 저장해 주세요.',
            en: 'The comparison is out of date, so nothing was saved. Check the new size, then save again.' }) });
          return;
        }
        if (s.activeJobId !== jobId) return;
        if (cancelRequested === jobId) { patch({ toast: L({ ko: '작업을 취소했습니다.', en: 'Job cancelled.' }) }); return; }
        const result = await backend.executeJob(req);
        if (s.activeJobId !== jobId) return;
        if (result.cancelled) { patch({ toast: L({ ko: '작업을 취소했습니다.', en: 'Job cancelled.' }) }); return; }
        if (!result.ok) throw new Error(result.errorMessage || L({ ko: '저장하지 못했습니다.', en: 'Could not save the output.' }));
        if (before.tool === 'merge' && before.mergeAutoFixRot && st.rotPages.length) {
          const fixed = new Set(st.rotPages.map(p => p.uid));
          patch({ isBusy: false });
          changePages(p => fixed.has(p.uid), () => correctedRotation);
        }
        const done = doneSummary(before, result);
        const mock = !s.isTauriRuntime || req.pages.every(p => p.docPath.startsWith(samplePrefix));
        if (mock) done.detail += L({ ko: ' · 미리보기', en: ' · preview' });
        patch({ done, busyPct: 100, selectedUids: [], toast: mock
          ? L({ ko: '{detail} 완료', en: '{detail} complete' }, { detail: done.detail })
          : L({ ko: '저장 완료 · {detail}', en: 'Saved · {detail}' }, { detail: done.detail }) });
      } catch (e) {
        if (req.candidateId && s.activeJobId === jobId) dropComparison({ toast: reason(e) });
        else patch({ toast: reason(e) });
      }
      finally {
        // Success, cancel or error: the agreement to use pictures and the passwords were for this job only.
        if (s.activeJobId === jobId) patch({ ...endSession(), isBusy: false, activeJobId: null, busyStep: '', textPolicy: 'preserve' });
      }
    },
    cancelJob: async () => {
      const id = s.activeJobId;
      if (!id) return;
      cancelRequested = id;
      try {
        if (await backend.cancelJob(id) && s.activeJobId === id) patch({ busyStep: L({ ko: '취소 중', en: 'Cancelling' }) });
      } catch (e) { patch({ toast: reason(e) }); }
    },
    openResultFolder: async path => {
      const target = path || currentPath();
      if (!target) { patch({ toast: L({ ko: '열 파일이 없습니다.', en: 'There is no file to open.' }) }); return; }
      try {
        await backend.openFolder(target);
        patch({ toast: backend.isPreviewPath(target)
          ? L({ ko: '저장 위치 미리보기 · {path}', en: 'Output location preview · {path}' }, { path: target.replace(samplePrefix, '') })
          : L({ ko: '저장 위치를 열었습니다.', en: 'Opened the output location.' }) });
      } catch (e) { patch({ toast: reason(e) }); }
    },
    openOutputFile: async path => {
      const target = path || s.done?.primaryOutputPath;
      if (!target) { patch({ toast: L({ ko: '열 결과 파일이 없습니다.', en: 'There is no output file to open.' }) }); return; }
      try {
        await backend.openOutputFile(target);
        patch({ toast: backend.isPreviewPath(target)
          ? L({ ko: '파일 열기 미리보기 · {name}', en: 'Open file preview · {name}' }, { name: target.split(/[\\/]/).pop() ?? '' })
          : L({ ko: '기본 앱으로 파일을 열었습니다.', en: 'Opened the file in the default app.' }) });
      } catch (e) { patch({ toast: reason(e) }); }
    },
    continueWithCompress: async () => {
      const path = s.done?.primaryOutputPath;
      if (!path || s.isBusy) return;
      const started = generation;
      try {
        const [result] = await backend.inspectPdfs([path]);
        if (started !== generation || s.isBusy || !result) return;
        const group = fromInspection(result, 'file' + ++nextId, s.docs.length);
        const docs = [...s.docs.map(d => ({ ...d, checked: false })), group.doc];
        const pages = [...s.pages, ...group.pages];
        edit({ docs, pages, filterDoc: 'all', ...docFocus(pages, group.doc.id) });
        patch(toolChange('compress'));
      } catch (e) { patch({ toast: reason(e) }); }
    },
    dismissDone: () => patch({ done: null }),
  };
  return {
    getState: () => s, actions, patch,
    /** For the moment a request is sent; never keep the result. */
    passwordOf: (docId: string) => passwords.get(docId),
    /** Command-line files are opened once, even when React mounts effects twice. */
    launched: false,
    setEstimatedOutputBytes: (bytes?: number) => { estimatedOutputBytes = bytes; },
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}
export type ToolkitStore = ReturnType<typeof createStore>;

