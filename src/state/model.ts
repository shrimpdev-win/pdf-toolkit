import type { AppState, CompareCandidate, ComputedStats, DoneSummary, ExecuteJobRequest, ExecuteJobResult, PdfDoc, PdfPageItem, ProtectPayload, ToolMode } from '../types/pdf';
import { computeStats, defaultViewForTool, isAutoFixRotTarget, resolvedOutName, viewsForTool } from '../lib/pdfMath';
import { initialTheme } from '../lib/theme';
import { L } from '../i18n';
import { isTauriRuntime } from '../lib/backend';
import { fromInspection, MB, mockInspect, samplePaths, type Scenario } from '../lib/samples';

export function initialState(): AppState {
  return {
    theme: initialTheme(), screen: 'hub', tool: 'merge', viewMode: 'list', userPinnedView: false, docs: [], pages: [],
    filterDoc: 'all', focusDocId: null, focusPageUid: null, lastCheckedIdx: -1, search: '', sortBy: 'manual',
    selectedUids: [], selectAnchor: null, boardCols: 1, thumbW: 132, mergeAlsoCompress: false, mergeAutoFixRot: false,
    compressPreset: '10mb', compressGoalLimit: 10, customTargetMB: 3, textPolicy: 'preserve', compareZoom: 'fit', compareCandidate: null, compareEpoch: 0, authSession: 1,
    imagePageFit: 'a4', protectMode: 'lock',
    splitMode: 'pick', splitCuts: [], splitRange: '', splitEvery: 2,
    imgFmt: 'jpg', imgDpi: 150, imgScope: 'all', outNameCustom: '', outputDirPolicy: 'sameAsSource',
    customOutputDir: '', autoOpenFolder: true, isBusy: false, busyPct: 0,
    busyStep: '', activeJobId: null, done: null, canUndo: false, pwErrId: '', toast: null, announce: '',
    lightboxUid: null, lightboxScale: 1, paletteOpen: false, kbdHelpOpen: false, settingsOpen: false, isTauriRuntime: isTauriRuntime(),
  };
}

export function docFocus(pages: PdfPageItem[], docId: string | null) {
  const page = pages.find(p => p.docId === docId && !p.excluded) ?? pages.find(p => p.docId === docId);
  return { focusDocId: docId, focusPageUid: page?.uid ?? null };
}

export function toolSettings(state: AppState, tool: ToolMode): Partial<AppState> {
  // Agreeing to turn pages into pictures is per task: every tool change goes back to keeping text.
  const result: Partial<AppState> = { screen: 'work', tool, done: null, outNameCustom: '', textPolicy: 'preserve',
    selectedUids: [], selectAnchor: null };
  const keepView = state.userPinnedView && viewsForTool(tool).includes(state.viewMode) && (tool !== 'compress' || state.tool === tool);
  if (!keepView) result.viewMode = defaultViewForTool(tool, state.docs.length, state.imgScope);
  if (tool === 'protect') {
    const pdfs = state.docs.filter(d => d.sourceType === 'pdf' && d.status !== 'corrupt');
    result.protectMode = pdfs.length && pdfs.every(d => d.status === 'locked') ? 'unlock' : 'lock';
  }
  if (tool === 'compress') {
    const largest = state.docs.filter(d => d.checked && d.status === 'ok').sort((a, b) => b.sizeBytes - a.sizeBytes)[0];
    if (largest) Object.assign(result, docFocus(state.pages, largest.id));
  }
  return result;
}

export function scenarioState(state: AppState, scenario: Scenario): AppState {
  const groups = samplePaths(scenario).map((path, i) => fromInspection(mockInspect(path),
    scenario === 'stress' ? 's' + i : 'd' + (i + 1), i));
  const docs = groups.map(g => g.doc);
  const pages = groups.flatMap(g => g.pages);
  const next: AppState = {
    ...state, docs, pages, screen: 'work', sortBy: 'manual', search: '', filterDoc: 'all', selectedUids: [], selectAnchor: null, compareCandidate: null,
    compareEpoch: state.compareEpoch + 1, authSession: state.authSession + 1,
    focusDocId: docs[0]?.id ?? null, focusPageUid: pages[0]?.uid ?? null, lastCheckedIdx: -1,
    splitCuts: docs.length > 1 ? [docs[0].pages - 1] : [], canUndo: false, done: null, pwErrId: '',
    userPinnedView: false, lightboxUid: null, paletteOpen: false, kbdHelpOpen: false, isBusy: false,
    busyPct: 0, busyStep: '', activeJobId: null, toast: null,
  };
  Object.assign(next, toolSettings(next, state.tool));
  if (scenario === 'empty') next.screen = 'hub';
  if (scenario === 'error') { next.viewMode = 'list'; next.focusDocId = 'd5'; }
  return next;
}

export function pagesInDocOrder(docs: PdfDoc[], pages: PdfPageItem[]) {
  const order = new Map(docs.map((d, i) => [d.id, i]));
  return [...pages].sort((a, b) => order.get(a.docId)! - order.get(b.docId)!);
}

/** Identifies the document, edits, settings and password session a comparison was made for. */
export function candidateSignature(s: AppState, docId: string): string {
  return JSON.stringify([docId, s.compareEpoch, s.authSession, s.compressPreset, effectiveTextPolicy(s), targetBytesOf(s)]);
}
/** Only presets with a size goal can miss it, so only they offer (and send) the choice to turn pages into pictures. */
export const policyApplies = (s: Pick<AppState, 'compressPreset'>) => ['5mb', '10mb', 'custom'].includes(s.compressPreset);
export const effectiveTextPolicy = (s: AppState) => policyApplies(s) ? s.textPolicy : 'preserve';
export const targetBytesOf = (s: AppState) => s.compressPreset === 'custom' ? Math.round(s.customTargetMB * MB) : null;

/** The one document this job would copy page by page, unedited. Only then may a candidate stand in for the result. */
export function wholeDocument(s: AppState, st: ComputedStats): PdfDoc | null {
  const doc = st.checkedOk[0];
  if (s.tool !== 'compress' || st.checkedOk.length !== 1 || doc.sourceType !== 'pdf') return null;
  return st.activePages.length === doc.pages
    && st.activePages.every((p, i) => p.pageInDoc === i + 1 && p.rot === p.sourceRot) ? doc : null;
}
/** The compared file, as long as saving now would write exactly that file. Its size and id are never used apart. */
export function usableCandidate(s: AppState, st: ComputedStats): CompareCandidate | null {
  const doc = wholeDocument(s, st), c = s.compareCandidate;
  return doc && c && c.docId === doc.id && c.signature === candidateSignature(s, doc.id) ? c : null;
}

const noPasswords: ReadonlyMap<string, string> = new Map();
/** `passwords` (by document id) are only combined with the request here, never stored in the state. */
export function makeRequest(s: AppState, st: ComputedStats, jobId: string, protect?: ProtectPayload, passwords = noPasswords): ExecuteJobRequest {
  let selected = st.activePages;
  if (s.tool === 'split') selected = st.splitSelectedPages;
  if (s.tool === 'image' && s.imgScope === 'picked') selected = st.pickedPages;
  return {
    jobId, tool: s.tool, pages: protect ? protect.docs.flatMap(d => Array.from({ length: d.pages }, (_, i) =>
      ({ docPath: d.path, pageNumber: i + 1, rotation: d.rotations[i] ?? 0, password: d.password ?? passwords.get(d.docId) ?? null }))) : selected.map(p => {
      const d = st.docMap.get(p.docId)!;
      const rotation = s.tool === 'merge' && s.mergeAutoFixRot && isAutoFixRotTarget(p) ? 0 : p.rot;
      return { docPath: d.path, pageNumber: p.pageInDoc, rotation, password: passwords.get(d.id) ?? null };
    }),
    outputDirPolicy: s.outputDirPolicy, customOutputDir: s.customOutputDir || null, outputFileName: resolvedOutName(s, st),
    mergeAlsoCompress: s.mergeAlsoCompress, mergeAutoFixRot: s.mergeAutoFixRot, compressPreset: s.compressPreset,
    textPolicy: effectiveTextPolicy(s), targetBytes: targetBytesOf(s), candidateId: usableCandidate(s, st)?.id ?? null, imagePageFit: s.imagePageFit,
    protect: protect ? { mode: protect.mode, newPassword: protect.newPassword ?? null } : null,
    splitMode: s.splitMode, splitEvery: s.splitEvery,
    splitCutAfterIndices: s.splitCuts.filter(i => i >= 0 && i < selected.length - 1),
    imageFormat: s.imgFmt, imageDpi: s.imgDpi, autoOpenFolder: s.autoOpenFolder,
  };
}

export function doneSummary(s: AppState, r: ExecuteJobResult): DoneSummary {
  const isSplitExtract = s.tool === 'split' && (s.splitMode === 'pick' || s.splitMode === 'range');
  const before = isSplitExtract ? computeStats(s).totalMB : r.beforeBytes / MB;
  const after = r.afterBytes / MB;
  const pages = r.pageCount, files = r.fileCount;
  const pageWord = (n: number) => n === 1 ? 'page' : 'pages';
  const details: Record<ToolMode, () => string> = {
    merge: () => L({ ko: '{n}쪽 합치기', en: 'Merged {n} {pages}' }, { n: pages, pages: pageWord(pages) }) +
      (s.mergeAlsoCompress ? L({ ko: ' + 압축', en: ' + compressed' }) : '') +
      (r.autoFixedRotCount ? L({ ko: ' + 기울어짐 {n}쪽 자동 교정', en: ' + auto-straightened {n} rotated {pages}' },
        { n: r.autoFixedRotCount, pages: pageWord(r.autoFixedRotCount) }) : ''),
    split: () => isSplitExtract
      ? L({ ko: '{n}쪽 추출 PDF 저장', en: 'Saved {n} extracted {pages} as PDF' }, { n: pages, pages: pageWord(pages) })
      : L({ ko: '{n}개 PDF로 나누기', en: files === 1 ? 'Split into {n} PDF' : 'Split into {n} PDFs' }, { n: files }),
    organize: () => L({ ko: '정리된 {n}쪽 저장', en: 'Saved {n} organized {pages}' }, { n: pages, pages: pageWord(pages) }),
    compress: () => L({ ko: '{n}쪽 용량 줄이기', en: 'Compressed {n} {pages}' }, { n: pages, pages: pageWord(pages) }),
    image: () => L({ ko: '{fmt} ({dpi} DPI) {n}장 저장', en: files === 1 ? 'Saved {n} {fmt} image ({dpi} DPI)' : 'Saved {n} {fmt} images ({dpi} DPI)' },
      { fmt: s.imgFmt.toUpperCase(), dpi: s.imgDpi, n: files }),
    protect: () => s.protectMode === 'lock'
      ? L({ ko: '{n}개 파일에 비밀번호 걸기', en: files === 1 ? 'Locked {n} file' : 'Locked {n} files' }, { n: files })
      : L({ ko: '{n}개 파일 비밀번호 풀기', en: files === 1 ? 'Unlocked {n} file' : 'Unlocked {n} files' }, { n: files }),
  };
  return {
    tool: s.tool, fileCount: files, pageCount: pages,
    primaryOutputPath: r.primaryOutputPath, fileName: r.primaryOutputPath.split(/[\\/]/).pop() || '',
    outputDir: r.outputDir, beforeMB: before.toFixed(1), afterMB: after.toFixed(1),
    savedMB: Math.max(0, before - after).toFixed(1),
    savedPct: before ? Math.max(0, Math.round((1 - after / before) * 100)) : 0,
    durationSec: (r.durationMs / 1000).toFixed(1), isSplitExtract, detail: details[s.tool](),
    openedFolder: s.autoOpenFolder, rasterized: !!r.rasterized, targetMissed: !!r.targetMissed,
    preservedText: r.preservedText ?? !r.rasterized, targetMB: computeStats(s).targetLimit,
  };
}
