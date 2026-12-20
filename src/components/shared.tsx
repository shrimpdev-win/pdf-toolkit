import { memo } from 'react';
import { L, type Msg } from '../i18n';
import type { PdfToolkitController } from '../state/usePdfToolkit';
import { BOARD_THUMB_W, thumbCache, useThumb } from '../state/thumbCache';
import { sheetSize } from '../lib/boardLayout';
import { pageFallbackSvg } from '../lib/pdfMath';
import { MB } from '../lib/samples';
import type { EstimateCompressionResult, PdfPageItem, ToolMode } from '../types/pdf';
import { Icon } from './Icons';

export type UI = PdfToolkitController;
interface ToolInfo { id: ToolMode; home: Msg; rail: Msg; hint: Msg }
/** One name and one order for the home tiles, the rail and the command palette. */
export const toolList: ToolInfo[] = [
  { id: 'merge', home: { ko: '합치기', en: 'Merge' }, rail: { ko: '합치기', en: 'Merge' },
    hint: { ko: 'PDF와 사진을 한 파일로', en: 'Combine PDFs & images into one' } },
  { id: 'compress', home: { ko: '용량 줄이기', en: 'Reduce size' }, rail: { ko: '용량 줄이기', en: 'Reduce' },
    hint: { ko: '5·10MB 제출 기준에 맞추기', en: 'Fit 5–10 MB upload limits' } },
  { id: 'organize', home: { ko: '페이지 정리', en: 'Organize pages' }, rail: { ko: '페이지 정리', en: 'Organize' },
    hint: { ko: '순서·방향·빈 쪽 고치기', en: 'Reorder, rotate, remove pages' } },
  { id: 'split', home: { ko: '나누기', en: 'Split' }, rail: { ko: '나누기', en: 'Split' },
    hint: { ko: '필요한 쪽만 새 파일로', en: 'Extract or split into files' } },
  { id: 'image', home: { ko: '이미지로 저장', en: 'Save as images' }, rail: { ko: '이미지로', en: 'Images' },
    hint: { ko: '쪽마다 JPG·PNG로', en: 'Export pages as JPG or PNG' } },
  { id: 'protect', home: { ko: '비밀번호', en: 'Password' }, rail: { ko: '비밀번호', en: 'Password' },
    hint: { ko: '열기 비밀번호 걸기·풀기', en: 'Lock or unlock with a password' } },
];
export const toolTitle = (tool: ToolMode) => L(toolList.find(t => t.id === tool)!.home);

/** The unrotated page bitmap, or a drawn stand-in until (or unless) the real one arrives. */
export const PageImage = memo(function PageImage({ page, width = BOARD_THUMB_W }: { page: PdfPageItem; width?: number }) {
  const thumb = useThumb(page.docId, page.pageInDoc, width);
  const src = thumb ?? 'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(pageFallbackSvg(page.kind, page.color, page.pageInDoc, page.isBlank));
  return (
    <img className="page-image" src={src} alt="" draggable={false} decoding="async"
      onError={() => { if (thumb) thumbCache.reportError(page.docId, page.pageInDoc, width); }} />
  );
});

/** A sheet of paper with the real page ratio. Only the image turns; the sheet takes the turned outline. */
export function Sheet({ page, boxW, boxH, imageWidth }: { page: PdfPageItem; boxW: number; boxH: number; imageWidth?: number }) {
  const { width, height, imageW, imageH } = sheetSize(page, boxW, boxH);
  return (
    <span className="sheet" data-rotation={page.rot} style={{ width, height }}>
      <span className="sheet-image" style={{ width: imageW, height: imageH, transform: `translate(-50%, -50%) rotate(${page.rot}deg)` }}>
        <PageImage page={page} width={imageWidth} />
      </span>
    </span>
  );
}

interface DocumentPageSummary { previewPages: PdfPageItem[]; hasRotation: boolean; hasBlankPage: boolean }
export function summarizeDocumentPages(pages: PdfPageItem[]) {
  const summaries = new Map<string, DocumentPageSummary>();
  for (const page of pages) {
    let summary = summaries.get(page.docId);
    if (!summary) summaries.set(page.docId, summary = { previewPages: [], hasRotation: false, hasBlankPage: false });
    if (summary.previewPages.length < 12) summary.previewPages.push(page);
    if (!page.excluded) {
      summary.hasRotation ||= page.rot !== 0;
      summary.hasBlankPage ||= page.isBlank;
    }
  }
  return summaries;
}

export function MoveDocButtons({ ui, index }: { ui: UI; index: number }) {
  const locked = ui.stats.pagesMixed;
  const up = L({ ko: '위로', en: 'Move up' }), down = L({ ko: '아래로', en: 'Move down' });
  return (
    <span className="order-cell">
      <button className="btn xs icon-only" title={up} aria-label={up} disabled={locked || index === 0}
        onClick={() => ui.actions.moveDoc(index, -1)}><Icon name="up" size={14} /></button>
      <button className="btn xs icon-only" title={down} aria-label={down} disabled={locked || index === ui.state.docs.length - 1}
        onClick={() => ui.actions.moveDoc(index, 1)}><Icon name="down" size={14} /></button>
    </span>
  );
}

export function openDocBoard(ui: UI, id: string) {
  ui.actions.setViewMode('board', true);
  ui.actions.setFilterDoc(id);
}

export function isExtract(ui: UI) {
  const { tool, splitMode } = ui.state;
  return tool === 'split' && (splitMode === 'pick' || splitMode === 'range');
}

export const formatMB = (bytes: number) => bytes >= MB / 10 || bytes <= 0
  ? (bytes / MB).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1000)) + ' KB';

export function estimatedSize(result: EstimateCompressionResult) {
  return L({ ko: '약 {size}', en: '~{size}' }, { size: formatMB(result.estimatedAfterBytes) }) +
    (result.savedPct > 0 ? ' (-' + Math.round(result.savedPct) + '%)' : '');
}
