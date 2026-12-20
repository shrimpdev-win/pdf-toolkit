import type {
  AppState, ComputedStats, DocKind, ImageScope, PdfDoc, PdfPageItem,
  RangeInfo, ToolMode, ViewMode,
} from '../types/pdf';
import { L } from '../i18n';

export function parseRangeInfo(str: string, maxN: number): RangeInfo {
  const set = new Set<number>();
  let valid = true;
  for (const segment of str.split(',')) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(segment.trim());
    const first = Number(match?.[1]);
    const last = Number(match?.[2] ?? first);
    if (!match || first < 1 || last < first || last > maxN || !Number.isSafeInteger(maxN)) {
      valid = false;
      continue;
    }
    for (let page = first; page <= last; page++) set.add(page);
  }
  return { valid: valid && set.size > 0, set };
}

export function resolvedOutName(state: AppState, st: ComputedStats): string {
  if (state.outNameCustom.trim()) return state.outNameCustom.trim();
  const base = (st.checkedOk[0]?.name || L({ ko: '문서', en: 'document' })).replace(/\.(pdf|jpe?g|png|webp|bmp)$/i, '');
  const compressed = L({ ko: '_압축', en: '_compressed' });
  switch (state.tool) {
    case 'merge': return base + L({ ko: '_합침', en: '_merged' }) + (state.mergeAlsoCompress ? compressed : '') + '.pdf';
    case 'compress': return base + compressed + '.pdf';
    case 'organize': return base + L({ ko: '_정리', en: '_organized' }) + '.pdf';
    case 'split': return state.splitMode === 'every' || state.splitMode === 'cut'
      ? base + L({ ko: '_분할', en: '_split' }) + '_01.pdf'
      : base + L({ ko: '_추출_{n}쪽', en: '_extract_{n}p' }, { n: st.splitOutPages }) + '.pdf';
    case 'image': return base + L({ ko: '_이미지', en: '_images' }) + '\\' + base + '_001.' + state.imgFmt;
    case 'protect': {
      const first = protectTargets(state)[0]?.name.replace(/\.pdf$/i, '') ?? base;
      return first + (state.protectMode === 'lock' ? L({ ko: '_잠금', en: '_locked' }) : L({ ko: '_해제', en: '_unlocked' })) + '.pdf';
    }
  }
}

/** Files the password tool will write. It works on whole PDFs, so images and damaged files never qualify. */
export function protectTargets(state: Pick<AppState, 'docs' | 'protectMode'>): PdfDoc[] {
  return state.docs.filter(d => d.checked && d.sourceType === 'pdf' && (state.protectMode === 'lock'
    ? d.status === 'ok' && d.unlockSession === undefined
    : d.status === 'locked' || (d.status === 'ok' && d.unlockSession !== undefined)));
}

export function imagePageMB(format: 'jpg' | 'png', dpi: 150 | 300): number {
  return format === 'png' ? (dpi === 300 ? 1.12 : 0.48) : (dpi === 300 ? 0.45 : 0.21);
}

export function isAutoFixRotTarget(page: PdfPageItem): boolean {
  return !page.userRotated && (page.intrinsicRot ?? page.rot) !== 0 && page.rot !== 0;
}

export function planSplitForTarget(effectivePages: number, estimatedMB: number, targetMB: number | null) {
  const requestedParts = targetMB && targetMB > 0 ? Math.max(2, Math.ceil(estimatedMB / targetMB)) : 2;
  const pagesPerFile = Math.max(1, Math.ceil(effectivePages / requestedParts));
  return { pagesPerFile, fileCount: Math.ceil(effectivePages / pagesPerFile) };
}

/** True when pages of different documents are interleaved, i.e. no longer grouped in document order. */
export function arePagesMixed(docs: PdfDoc[], pages: PdfPageItem[]): boolean {
  const order = new Map(docs.map((d, i) => [d.id, i]));
  return pages.some((p, i) => i > 0 && order.get(p.docId)! < order.get(pages[i - 1].docId)!);
}

export function computeStats(state: AppState): ComputedStats {
  const okDocs = state.docs.filter(d => d.status === 'ok');
  const checkedOk = okDocs.filter(d => d.checked);
  const errDocs = state.docs.filter(d => d.status !== 'ok');
  const docMap = new Map(state.docs.map(d => [d.id, d]));
  const rangeMap = new Map(okDocs.map(d => [d.id, parseRangeInfo(d.range, d.pages)]));
  const hasInvalidRange = checkedOk.some(d => !rangeMap.get(d.id)?.valid);
  const docOwnActiveCounts = new Map(okDocs.map(d => [d.id, 0]));
  const docActiveCounts = new Map(okDocs.map(d => [d.id, 0]));
  const activePages = state.pages.filter(p => {
    const r = rangeMap.get(p.docId);
    if (p.excluded || !r?.valid || !r.set.has(p.pageInDoc)) return false;
    docOwnActiveCounts.set(p.docId, docOwnActiveCounts.get(p.docId)! + 1);
    if (!docMap.get(p.docId)?.checked) return false;
    docActiveCounts.set(p.docId, docActiveCounts.get(p.docId)! + 1);
    return true;
  });
  const totalMB = checkedOk.reduce((sum, d) =>
    sum + d.sizeMB * (docActiveCounts.get(d.id)! / Math.max(1, d.pages)), 0);
  const effectivePages = activePages.length;
  const pickedPages = activePages.filter(p => p.picked);
  const splitRangeInfo = parseRangeInfo(state.splitRange, effectivePages);
  let splitSelectedPages = activePages;
  if (state.splitMode === 'pick') splitSelectedPages = pickedPages;
  if (state.splitMode === 'range') {
    splitSelectedPages = activePages.filter((_, i) => splitRangeInfo.valid && splitRangeInfo.set.has(i + 1));
  }
  const splitOutPages = splitSelectedPages.length;
  const splitEstMB = splitSelectedPages.reduce((sum, page) => {
    const doc = docMap.get(page.docId)!;
    return sum + doc.sizeMB / doc.pages;
  }, 0);
  let splitParts = effectivePages ? 1 : 0;
  if (state.splitMode === 'every') splitParts = Math.ceil(effectivePages / Math.max(1, state.splitEvery));
  if (state.splitMode === 'cut') splitParts += state.splitCuts.filter(i => i >= 0 && i < effectivePages - 1).length;
  const willCompress = state.tool === 'compress' || (state.tool === 'merge' && state.mergeAlsoCompress);
  const targetLimit = willCompress ? state.compressGoalLimit : null;
  const imgOutCount = state.imgScope === 'picked' ? pickedPages.length : effectivePages;
  const outCount = state.tool === 'protect' ? protectTargets(state).length : state.tool === 'split' ? splitOutPages : state.tool === 'image' ? imgOutCount : effectivePages;
  return {
    okDocs, checkedOk, errDocs, docMap, rangeMap, docActiveCounts, docOwnActiveCounts, hasInvalidRange,
    activePages, effectivePages, totalMB, pagesMixed: arePagesMixed(state.docs, state.pages),
    rotPages: activePages.filter(isAutoFixRotTarget), blankPages: activePages.filter(p => p.isBlank), pickedPages,
    splitRangeInfo, splitSelectedPages, splitOutPages, splitEstMB, splitParts, willCompress, targetLimit,
    imgOutCount, runnableCount: hasInvalidRange && state.tool !== 'protect' ? 0 : outCount,
  };
}

export function getVisibleTableDocs(state: AppState): PdfDoc[] {
  const q = state.search.trim().toLowerCase();
  return state.docs.filter(d => d.name.toLowerCase().includes(q));
}

export function getVisibleBoardPages(state: AppState, st: ComputedStats): PdfPageItem[] {
  return state.pages.filter(p => {
    const range = st.rangeMap.get(p.docId);
    return st.docMap.get(p.docId)?.checked && range?.valid && range.set.has(p.pageInDoc)
      && (state.filterDoc === 'all' || state.filterDoc === p.docId);
  });
}

const toolViews: Record<ToolMode, ViewMode[]> = {
  merge: ['list', 'board', 'table'],
  compress: ['compare', 'list', 'table'],
  organize: ['list', 'board', 'table'],
  split: ['list', 'board', 'table'],
  image: ['list', 'board', 'table'],
  protect: ['list'],
};
export const viewsForTool = (tool: ToolMode): readonly ViewMode[] => toolViews[tool];

export function defaultViewForTool(tool: ToolMode, docCount: number, imgScope: ImageScope): ViewMode {
  if (tool === 'compress') return 'compare';
  if (tool === 'protect') return 'list';
  if (tool === 'organize' || tool === 'split' || (tool === 'image' && imgScope === 'picked')) return 'board';
  return docCount >= 6 ? 'table' : 'list';
}

/** In these modes a click on a page picks it for the output instead of selecting it for editing. */
export const isPicking = (s: Pick<AppState, 'tool' | 'splitMode' | 'imgScope'>) =>
  (s.tool === 'split' && s.splitMode === 'pick') || (s.tool === 'image' && s.imgScope === 'picked');

export interface Recommendation { tool: ToolMode; reason: string }
/** At most one suggestion, stated as a fact about the opened files. Never switches tools by itself. */
export function recommendTool(docs: PdfDoc[], pages: PdfPageItem[]): Recommendation | null {
  const usable = docs.filter(d => d.status !== 'corrupt');
  if (!usable.length) return null;
  if (usable.length === 1 && usable[0].status === 'locked') {
    return { tool: 'protect', reason: L({ ko: '비밀번호가 걸린 파일', en: 'This file is locked' }) };
  }
  if (usable.length > 1 || usable[0].sourceType === 'image') {
    return { tool: 'merge', reason: L({ ko: '파일 {n}개를 하나로', en: usable.length === 1 ? 'Turn {n} file into a PDF' : 'Combine {n} files' }, { n: usable.length }) };
  }
  const [doc] = usable;
  if (doc.sizeMB > 10) return { tool: 'compress', reason: L({ ko: '지금 {mb} MB', en: 'Now {mb} MB' }, { mb: doc.sizeMB.toFixed(1) }) };
  const fix = pages.filter(p => !p.excluded && (p.isBlank || isAutoFixRotTarget(p))).length;
  return fix ? { tool: 'organize', reason: L({ ko: '손볼 쪽 {n}개', en: fix === 1 ? '{n} page to fix' : '{n} pages to fix' }, { n: fix }) } : null;
}

export function pageFallbackSvg(kind: DocKind, rawColor: string, pNo: number, isBlank: boolean): string {
  const color = /^#[a-f0-9]{3,8}$/i.test(rawColor) ? rawColor : '#475569';
  if (isBlank) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 80" width="100%" height="100%" aria-hidden="true">
      <rect x="6" y="6" width="48" height="68" rx="2" fill="none" stroke="#B5BECA" stroke-dasharray="3 3"/>
      <text x="30" y="42" text-anchor="middle" font-size="8" fill="#475569" font-family="sans-serif">${L({ ko: '빈 페이지', en: 'Blank' })}</text>
      <text x="53" y="75" text-anchor="end" font-size="7.5" fill="#475569" font-family="monospace">${pNo}</text>
    </svg>`;
  }
  if (kind === 'portfolio') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 80" width="100%" height="100%" aria-hidden="true">
      <rect width="60" height="20" fill="${color}" opacity=".2"/>
      <rect x="6" y="7" width="32" height="5" rx="2" fill="${color}"/>
      <rect x="6" y="25" width="48" height="24" rx="3" fill="${color}" opacity=".28"/>
      <polygon points="14,45 26,31 38,45" fill="${color}" opacity=".75"/>
      <circle cx="44" cy="33" r="4.5" fill="${color}" opacity=".6"/>
      <rect x="6" y="54" width="44" height="3.5" rx="1" fill="#B5BECA"/>
      <rect x="6" y="61" width="30" height="3.5" rx="1" fill="#B5BECA"/>
      <text x="54" y="75" text-anchor="end" font-size="8" fill="${color}" font-family="monospace">${pNo}</text>
    </svg>`;
  }
  if (kind === 'cert') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 80" width="100%" height="100%" aria-hidden="true">
      <rect x="4" y="4" width="52" height="72" rx="2" fill="none" stroke="${color}" stroke-width="1.4"/>
      <rect x="15" y="10" width="30" height="5" rx="1.5" fill="${color}"/>
      <rect x="9" y="21" width="42" height="27" fill="none" stroke="#B5BECA"/>
      <line x1="9" y1="30" x2="51" y2="30" stroke="#B5BECA"/>
      <line x1="9" y1="39" x2="51" y2="39" stroke="#B5BECA"/>
      <circle cx="43" cy="60" r="6" fill="#DC2626" opacity=".28" stroke="#DC2626" stroke-width="1"/>
      <text x="11" y="69" font-size="7.5" fill="${color}" font-family="monospace">p.${pNo}</text>
    </svg>`;
  }
  if (kind === 'worksheet') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 80" width="100%" height="100%" aria-hidden="true">
      <rect x="6" y="6" width="48" height="9" rx="2" fill="${color}" opacity=".22"/>
      <rect x="9" y="9" width="26" height="3" rx="1" fill="${color}"/>
      <rect x="6" y="20" width="22" height="22" rx="2" fill="none" stroke="#B5BECA"/>
      <rect x="32" y="20" width="22" height="22" rx="2" fill="none" stroke="#B5BECA"/>
      <rect x="6" y="46" width="22" height="22" rx="2" fill="none" stroke="#B5BECA"/>
      <rect x="32" y="46" width="22" height="22" rx="2" fill="none" stroke="#B5BECA"/>
      <text x="54" y="76" text-anchor="end" font-size="7.5" fill="${color}" font-family="monospace">${pNo}</text>
    </svg>`;
  }
  if (kind === 'photo') return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 80" preserveAspectRatio="none" width="100%" height="100%" aria-hidden="true">
    <rect width="60" height="80" fill="#DCE9EE"/><circle cx="44" cy="18" r="7" fill="#F4C95D"/>
    <path d="M0 62l18-24 14 17 10-11 18 20v16H0z" fill="${color}" opacity=".78"/><path d="M0 70l22-12 38 10v12H0z" fill="${color}"/>
  </svg>`;
  if (kind === 'general') return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 80"><path d="M8 10h34M8 24h44M8 32h40M8 40h44M8 48h32" fill="none" stroke="${color}" stroke-width="2"/><text x="46" y="72" font-size="8">${pNo}</text></svg>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 80" width="100%" height="100%" aria-hidden="true">
    <rect x="13" y="9" width="34" height="5" rx="1.5" fill="${color}"/>
    <rect x="8" y="20" width="44" height="3.5" rx="1" fill="#B5BECA"/>
    <rect x="8" y="27" width="38" height="3.5" rx="1" fill="#B5BECA"/>
    <rect x="8" y="34" width="44" height="3.5" rx="1" fill="#B5BECA"/>
    <rect x="8" y="44" width="44" height="14" rx="2" fill="${color}" opacity=".12"/>
    <rect x="8" y="63" width="28" height="3.5" rx="1" fill="#B5BECA"/>
    <text x="52" y="75" text-anchor="end" font-size="7.5" fill="${color}" font-family="monospace">${pNo}</text>
  </svg>`;
}
