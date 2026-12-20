import type {
  CompressPreset, DocKind, DocStatus, EstimateCompressionRequest, EstimateCompressionResult, InspectPdfResult,
  PdfDoc, PdfPageItem, SourceType, TextPolicy,
} from '../types/pdf';
import { L } from '../i18n';

export type Scenario = 'default' | 'empty' | 'error' | 'stress' | 'mixed' | 'large';
export const MB = 1_000_000;
export const samplePrefix = 'sample:///';
export const imageExtensions = ['jpg', 'jpeg', 'png', 'webp', 'bmp'];
export const supportedExtensions = ['pdf', ...imageExtensions];
const extensionOf = (path: string) => /\.([^.\\/]+)$/.exec(path)?.[1].toLowerCase() ?? '';
export const isImagePath = (path: string) => imageExtensions.includes(extensionOf(path));
export const isSupportedPath = (path: string) => supportedExtensions.includes(extensionOf(path));

const A4 = { widthPt: 595, heightPt: 842 };
const colors: Record<DocKind, string> = {
  contract: '#2563EB', cert: '#D97706', portfolio: '#7C3AED', worksheet: '#059669', general: '#0284C7', photo: '#0F766E',
};
interface Sample {
  name: string;
  pages: number;
  size: number;
  kind: DocKind;
  status?: DocStatus;
  marked?: boolean;
  widthPt?: number;
  heightPt?: number;
}

const defaults: Sample[] = [
  { name: '2026_근로계약서_최종.pdf', pages: 4, size: 3.2, kind: 'contract', marked: true },
  { name: '사업자등록증_통장사본.pdf', pages: 2, size: 5.4, kind: 'cert' },
  { name: '신입_포트폴리오_최민아.pdf', pages: 6, size: 31.6, kind: 'portfolio' },
  { name: '3학년_2학기_수학학습지.pdf', pages: 2, size: 2.6, kind: 'worksheet' },
];
const errors: Sample[] = [
  { name: '급여명세서_2026_암호잠금.pdf', pages: 3, size: 1.8, kind: 'contract', status: 'locked' },
  { name: '스캔_손상파일_미완료.pdf', pages: 0, size: 0.4, kind: 'cert', status: 'corrupt' },
];
const photos: Sample[] = [
  { name: '현장사진_가로.jpg', pages: 1, size: 2.4, kind: 'photo', widthPt: 1024, heightPt: 768 },
  { name: '영수증_스캔.png', pages: 1, size: 1.1, kind: 'photo', widthPt: 480, heightPt: 840 },
];
const large: Sample[] = [{ name: '2026_연간보고서_120쪽.pdf', pages: 120, size: 48.6, kind: 'contract' }];
const stress: Sample[] = [
  { name: '[대외비]_2026년도_상반기_공공기관_정보화사업_제안요청서_및_기술평가표_최종수정본_v12_확정.pdf',
    pages: 48, size: 82.4, kind: 'contract', marked: true },
  { name: '2026_입찰서류_통합증빙_사업자등록증_재무제표_납세증명서_원본스캔_고해상도.pdf',
    pages: 32, size: 64.2, kind: 'cert' },
  { name: '신규서비스_브랜드가이드라인_및_인쇄용_카탈로그_CMYK_고용량원본_20261204.pdf',
    pages: 28, size: 78.6, kind: 'portfolio' },
];
const kinds: DocKind[] = ['contract', 'worksheet', 'cert', 'portfolio'];
for (let i = 3; i < 24; i++) {
  stress.push({
    name: '첨부자료_' + String(i + 1).padStart(2, '0') + '_현장점검보고서_및_영수증증빙_2026Q4.pdf',
    pages: 2 + i % 5 - (i < 10 ? 1 : 0), size: Number((1.1 + i % 4 * 1.4).toFixed(1)), kind: kinds[i % 4],
  });
}

const catalog = new Map([...defaults, ...errors, ...photos, ...large, ...stress].map(s => [s.name, s]));
const produced = new Map<string, { pages: number; sizeBytes: number }>();
/** Remembers a simulated output so it can be re-opened ("continue with the result") in the preview. */
export function registerMockOutput(path: string, pages: number, sizeBytes: number) {
  produced.set(path, { pages, sizeBytes });
}

const imageShare: Record<DocKind, number> = {
  portfolio: 0.85, cert: 0.68, contract: 0.04, worksheet: 0.09, general: 0.12, photo: 0.95,
};
const imageSavings: Record<CompressPreset, number> = {
  high: 0.22, balanced: 0.46, '10mb': 0.60, '5mb': 0.70, custom: 0.70, ultra: 0.78,
};
export function mockCompressionEstimate({ docs, preset }: EstimateCompressionRequest): EstimateCompressionResult {
  let beforeBytes = 0;
  let imageBytes = 0;
  for (const { path } of docs) {
    const { sizeBytes, name } = mockInspect(path, true);
    beforeBytes += sizeBytes;
    imageBytes += sizeBytes * imageShare[catalog.get(name)?.kind ?? 'general'];
  }
  const estimatedAfterBytes = Math.round(beforeBytes - imageBytes * imageSavings[preset]);
  const savedPct = beforeBytes ? Math.round(100 * (beforeBytes - estimatedAfterBytes) / beforeBytes) : 0;
  const imageSharePct = beforeBytes ? Math.round(100 * imageBytes / beforeBytes) : 0;
  const lowPotential = imageSharePct < 15;
  const note = L({ ko: '압축 미리보기 · ', en: 'Compression preview · ' }) + (lowPotential
    ? L({ ko: '텍스트 위주 문서는 줄일 수 있는 용량이 작습니다.', en: 'Text-heavy documents have little room to shrink.' })
    : L({ ko: '문서 종류별 이미지 비중을 가정한 값입니다.', en: 'Estimated from typical image share per document type.' }));
  return { beforeBytes, estimatedAfterBytes, savedPct, imageSharePct, lowPotential, note };
}

export const presetTargetBytes = (preset: CompressPreset, targetBytes?: number | null) =>
  preset === '5mb' ? 5 * MB : preset === '10mb' ? 10 * MB : preset === 'custom' ? targetBytes ?? null : null;

/** Applies the text policy the same way for the comparison, its candidate and the saved file. */
export function mockCompressOutcome(textBytes: number, policy: TextPolicy, target: number | null) {
  const misses = target !== null && textBytes > target;
  if (!misses || policy === 'preserve') return { bytes: textBytes, rasterized: false, targetMissed: misses };
  return { bytes: Math.round(target * 0.96), rasterized: true, targetMissed: false };
}

export function samplePaths(scenario: Scenario): string[] {
  const samples: Record<Scenario, Sample[]> = {
    default: defaults, empty: [], error: [...defaults, ...errors], stress, large,
    mixed: [defaults[0], ...photos, defaults[3]],
  };
  return samples[scenario].map(s => samplePrefix + s.name);
}

export function mockInspect(path: string, unlocked = false): InspectPdfResult {
  const name = path.split(/[\\/]/).pop() || L({ ko: '문서.pdf', en: 'document.pdf' });
  const sample = catalog.get(name);
  const output = produced.get(path);
  const sourceType: SourceType = isImagePath(name) ? 'image' : 'pdf';
  const pages = output?.pages ?? sample?.pages ?? (sourceType === 'image' ? 1 : 2);
  const status = unlocked ? 'ok' : sample?.status ?? 'ok';
  const size = { widthPt: sample?.widthPt ?? A4.widthPt, heightPt: sample?.heightPt ?? A4.heightPt };
  return {
    name, path, pages, status, sourceType, sizeBytes: output?.sizeBytes ?? Math.round((sample?.size ?? 2.1) * MB),
    errorMessage: status === 'locked' ? L({ ko: '열기 비밀번호가 필요합니다.', en: 'An open password is required.' })
      : status === 'corrupt' ? L({ ko: 'PDF 문서를 읽을 수 없습니다.', en: 'The PDF document could not be read.' }) : null,
    pageMeta: Array.from({ length: status === 'ok' ? pages : 0 }, (_, i) => ({
      pageNumber: i + 1, rotation: sample?.marked && i === 1 ? 90 : 0, isBlankSuspect: !!sample?.marked && i === 3, ...size,
    })),
  };
}

export function fromInspection(info: InspectPdfResult, id: string, order = 0): { doc: PdfDoc; pages: PdfPageItem[] } {
  const sample = info.path.startsWith(samplePrefix) ? catalog.get(info.name) : undefined;
  const sourceType = info.sourceType ?? (isImagePath(info.name) ? 'image' : 'pdf');
  const kind = sample?.kind ?? (sourceType === 'image' ? 'photo' : 'general');
  const color = info.status === 'ok' ? colors[kind] : '#475569';
  const doc: PdfDoc = {
    id, path: info.path, name: info.name, pages: info.pages, sourceType, colorIndex: order % 8 + 1,
    range: info.pages > 0 ? '1-' + info.pages : '-', sizeBytes: info.sizeBytes, sizeMB: info.sizeBytes / MB,
    color, kind, status: info.status, errorMessage: info.errorMessage ?? undefined, checked: true,
  };
  const meta = new Map(info.pageMeta.map(p => [p.pageNumber, p]));
  const pages = Array.from({ length: doc.status === 'ok' ? doc.pages : 0 }, (_, i): PdfPageItem => {
    const page = meta.get(i + 1);
    const rotation = page?.rotation ?? 0;
    return { uid: id + '_p' + (i + 1), docId: id, docName: doc.name, pageInDoc: i + 1, color, kind,
      picked: false, excluded: false, rot: rotation, intrinsicRot: rotation, sourceRot: rotation, userRotated: false,
      widthPt: page?.widthPt || A4.widthPt, heightPt: page?.heightPt || A4.heightPt, isBlank: page?.isBlankSuspect ?? false };
  });
  return { doc, pages };
}
