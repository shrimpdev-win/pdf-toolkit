/**
 * PDF 툴킷 (PDF Toolkit) — 동결된 공통 타입 및 Tauri IPC 계약 (v0.4.0)
 * IPC 구조체는 output/CONTRACT_V04.md 3절과 1:1로 일치해야 합니다.
 */

export type ScreenMode = 'hub' | 'work';
export type ToolMode = 'merge' | 'compress' | 'organize' | 'split' | 'image' | 'protect';
export type ViewMode = 'list' | 'board' | 'table' | 'compare';
export type ThemeMode = 'light' | 'dark';
export type DocKind = 'contract' | 'cert' | 'portfolio' | 'worksheet' | 'general' | 'photo';
export type SourceType = 'pdf' | 'image';
export type DocStatus = 'ok' | 'locked' | 'corrupt';
export type CompressPreset = '5mb' | '10mb' | 'balanced' | 'high' | 'ultra' | 'custom';
export type TextPolicy = 'preserve' | 'allowRaster';
export type ImagePageFit = 'a4' | 'original';
export type ProtectMode = 'lock' | 'unlock';
export type SplitMode = 'pick' | 'cut' | 'range' | 'every';
export type ImageFormat = 'jpg' | 'png';
export type ImageDpi = 150 | 300;
export type ImageScope = 'all' | 'picked';
export type SortMode = 'manual' | 'name' | 'size' | 'pages';
export type OutputDirPolicy = 'sameAsSource' | 'customFolder';
export type CompareZoom = 'fit' | 1 | 2;

export interface PdfDoc {
  id: string;
  path: string;
  name: string;
  pages: number;
  range: string;
  sizeBytes: number;
  sizeMB: number;
  color: string;
  /** 1~8. 책등 선과 결과 띠에 쓰는 문서 구분색 번호 (--doc-N). */
  colorIndex: number;
  kind: DocKind;
  sourceType: SourceType;
  status: DocStatus;
  errorMessage?: string;
  checked: boolean;
  /** 비밀번호로 푼 문서에만 있는 인증 세션 번호. 비밀번호 자체는 상태에 두지 않는다 (store의 세션 메모리). */
  unlockSession?: number;
}

export interface PdfPageItem {
  uid: string;
  docId: string;
  docName: string;
  color: string;
  kind: DocKind;
  pageInDoc: number; // 1-based
  rot: number; // 0 | 90 | 180 | 270
  intrinsicRot?: number; // 자동 교정 대상 판단용 /Rotate (0 | 90 | 180 | 270)
  sourceRot: number; // 원본 파일의 /Rotate. 편집해도 바뀌지 않음
  widthPt: number; // 회전 전 실제 쪽 크기
  heightPt: number;
  userRotated?: boolean; // 사용자가 수동으로 회전한 페이지 여부
  isBlank: boolean;
  picked: boolean;
  excluded: boolean;
}

export interface InspectPageMeta {
  pageNumber: number; // 1-based
  rotation: number; // 0 | 90 | 180 | 270
  widthPt: number;
  heightPt: number;
  isBlankSuspect: boolean;
}

export interface InspectPdfResult {
  path: string;
  name: string;
  sizeBytes: number;
  pages: number;
  status: DocStatus;
  sourceType: SourceType;
  errorMessage?: string | null;
  pageMeta: InspectPageMeta[];
}

export interface RenderPageRequest {
  path: string;
  pageNumber: number; // 1-based
  maxWidthPx: number;
  password?: string | null;
}

export interface RenderPageResult {
  dataUrl: string;
  widthPx: number;
  heightPx: number;
}

export interface CompressCompareRequest {
  path: string;
  pageNumber: number; // 1-based
  preset: CompressPreset;
  textPolicy?: TextPolicy;
  targetBytes?: number | null;
  password?: string | null;
  maxWidthPx?: number | null;
}

export interface CompressCompareResult {
  beforeDataUrl: string;
  afterDataUrl: string;
  beforeBytes: number;
  estimatedAfterBytes: number;
  actualAfterBytes?: number;
  dpiLabel: string;
  candidateId?: string | null;
  rasterized?: boolean;
  targetMissed?: boolean;
  unchangedKept?: boolean;
}

export interface EstimateCompressionDocInput {
  path: string;
  password?: string | null;
}

export interface EstimateCompressionRequest {
  docs: EstimateCompressionDocInput[];
  preset: CompressPreset;
}

export interface EstimateCompressionResult {
  beforeBytes: number;
  estimatedAfterBytes: number;
  savedPct: number;
  imageSharePct: number;
  lowPotential: boolean;
  note: string;
}

export interface PageSpecInput {
  docPath: string;
  pageNumber: number; // 1-based
  rotation: number; // 0 | 90 | 180 | 270
  password?: string | null;
}

export interface ProtectOptions {
  mode: ProtectMode;
  newPassword?: string | null;
}

export interface ExecuteJobRequest {
  jobId: string;
  tool: ToolMode;
  pages: PageSpecInput[];
  outputDirPolicy: OutputDirPolicy;
  customOutputDir?: string | null;
  outputFileName: string;
  // Merge / Compress options
  mergeAlsoCompress: boolean;
  mergeAutoFixRot: boolean;
  compressPreset: CompressPreset;
  textPolicy?: TextPolicy;
  targetBytes?: number | null;
  candidateId?: string | null;
  imagePageFit?: ImagePageFit;
  protect?: ProtectOptions | null;
  // Split options
  splitMode: SplitMode;
  splitCutAfterIndices: number[]; // 0-based indices into `pages`
  splitEvery: number;
  // Image options
  imageFormat: ImageFormat;
  imageDpi: ImageDpi;
  // Post actions
  autoOpenFolder: boolean;
}

export interface ExecuteJobResult {
  jobId: string;
  ok: boolean;
  cancelled: boolean;
  outputPaths: string[];
  primaryOutputPath: string;
  outputDir: string;
  beforeBytes: number;
  afterBytes: number;
  durationMs: number;
  pageCount: number;
  fileCount: number;
  autoFixedRotCount: number;
  rasterized?: boolean;
  targetMissed?: boolean;
  preservedText?: boolean;
  unchangedKept?: boolean;
  errorMessage?: string | null;
}

export interface ExplorerMenuStatus {
  enabled: boolean;
  needsRepair: boolean;
  cliPath: string | null;
  registeredCommands: string[];
}

export interface ThumbSourceRegistration {
  sourceToken: string;
}

export interface JobProgressEvent {
  jobId: string;
  percent: number;
  currentStep: string;
}

export interface ExportSinglePageRequest {
  path: string;
  pageNumber: number; // 1-based
  rotation: number;
  format: ImageFormat;
  dpi: ImageDpi;
  outputDirPolicy: OutputDirPolicy;
  customOutputDir?: string | null;
  password?: string | null;
}

export interface ExportSinglePageResult {
  outputPath: string;
  sizeBytes: number;
}

export interface RangeInfo {
  valid: boolean;
  set: Set<number>;
}

/** 비밀번호 작업에만 쓰는 일회성 입력. 상태·되돌리기 기록·저장소에 넣지 않는다. */
export interface ProtectPayload {
  mode: ProtectMode;
  newPassword?: string;
  docs: { docId: string; path: string; pages: number; password?: string; rotations: number[] }[];
}

/**
 * 비교 화면에서 만든 후보 PDF와 그 실측 크기. 둘은 항상 함께 생기고 함께 사라진다.
 * 설정, 쪽 구성, 인증 세션 중 하나라도 바뀌면 버린다.
 */
export interface CompareCandidate {
  id: string;
  docId: string;
  signature: string;
  actualAfterBytes: number;
  rasterized: boolean;
  targetMissed: boolean;
}

export interface DoneSummary {
  tool: ToolMode;
  fileName: string;
  primaryOutputPath: string;
  outputDir: string;
  beforeMB: string;
  afterMB: string;
  savedMB: string;
  savedPct: number;
  durationSec: string;
  fileCount: number;
  pageCount: number;
  isSplitExtract: boolean;
  detail: string;
  openedFolder: boolean;
  rasterized: boolean;
  targetMissed: boolean;
  preservedText: boolean;
  targetMB: number | null;
}

export interface ComputedStats {
  okDocs: PdfDoc[];
  checkedOk: PdfDoc[];
  errDocs: PdfDoc[];
  docMap: Map<string, PdfDoc>;
  rangeMap: Map<string, RangeInfo>;
  docActiveCounts: Map<string, number>;
  docOwnActiveCounts: Map<string, number>;
  hasInvalidRange: boolean;
  activePages: PdfPageItem[];
  /** 서로 다른 문서의 쪽이 섞여 있으면 true. 문서 단위 이동을 잠근다. */
  pagesMixed: boolean;
  effectivePages: number;
  totalMB: number;
  rotPages: PdfPageItem[];
  blankPages: PdfPageItem[];
  pickedPages: PdfPageItem[];
  splitRangeInfo: RangeInfo;
  splitSelectedPages: PdfPageItem[];
  splitOutPages: number;
  splitEstMB: number;
  splitParts: number;
  willCompress: boolean;
  targetLimit: number | null;
  imgOutCount: number;
  runnableCount: number;
}

export interface AppState {
  screen: ScreenMode;
  tool: ToolMode;
  viewMode: ViewMode;
  userPinnedView: boolean;
  theme: ThemeMode;
  docs: PdfDoc[];
  pages: PdfPageItem[];
  filterDoc: string;
  focusDocId: string | null;
  focusPageUid: string | null;
  lastCheckedIdx: number;
  search: string;
  sortBy: SortMode;
  /** 보드에서 고른 쪽. 나누기·이미지 출력 대상인 `picked`와는 별개다. */
  selectedUids: string[];
  selectAnchor: string | null;
  boardCols: number;
  thumbW: number;
  mergeAlsoCompress: boolean;
  mergeAutoFixRot: boolean;
  compressPreset: CompressPreset;
  compressGoalLimit: number | null;
  customTargetMB: number;
  /** 이번 작업에만 적용. 완료하거나 도구를 떠나면 'preserve'로 돌아간다. */
  textPolicy: TextPolicy;
  compareZoom: CompareZoom;
  compareCandidate: CompareCandidate | null;
  /** 비교 결과에 영향을 주는 편집·설정이 바뀔 때마다 늘어난다. 늦게 온 비교 응답을 가려낸다. */
  compareEpoch: number;
  /** 잠금 해제 암호의 유효 구간. 작업이 끝나거나 도구·홈으로 옮기면 늘어나고 이전 암호는 버린다. */
  authSession: number;
  imagePageFit: ImagePageFit;
  protectMode: ProtectMode;
  splitMode: SplitMode;
  splitCuts: number[];
  splitRange: string;
  splitEvery: number;
  imgFmt: ImageFormat;
  imgDpi: ImageDpi;
  imgScope: ImageScope;
  outNameCustom: string;
  outputDirPolicy: OutputDirPolicy;
  customOutputDir: string;
  autoOpenFolder: boolean;
  isBusy: boolean;
  busyPct: number;
  busyStep: string;
  activeJobId: string | null;
  done: DoneSummary | null;
  canUndo: boolean;
  pwErrId: string;
  toast: string | null;
  announce: string;
  lightboxUid: string | null;
  lightboxScale: number;
  paletteOpen: boolean;
  kbdHelpOpen: boolean;
  settingsOpen: boolean;
  isTauriRuntime: boolean;
}

export interface CommandItem {
  id: string;
  label: string;
  kbd: string;
  keywords: string;
  run: () => void;
}
