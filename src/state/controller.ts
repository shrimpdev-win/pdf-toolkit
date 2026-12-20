import type {
  AppState, CommandItem, CompareZoom, CompressCompareResult, CompressPreset, ComputedStats, ImageDpi, ImageFormat, ImagePageFit, ImageScope,
  EstimateCompressionResult, OutputDirPolicy, PdfDoc, PdfPageItem, ProtectMode, ProtectPayload, ScreenMode, SortMode, SplitMode, TextPolicy, ThemeMode, ToolMode, ViewMode,
} from '../types/pdf';
import type { Scenario } from '../lib/samples';
import type { CompressOutlook } from './outlook';

export interface PdfToolkitController {
  state: AppState;
  stats: ComputedStats;
  visibleTableDocs: PdfDoc[];
  visibleBoardPages: PdfPageItem[];
  resolvedOutputFileName: string;
  commands: CommandItem[];
  compressEstimate: {
    loading: boolean;
    result?: EstimateCompressionResult;
  };
  comparePreview: {
    loading: boolean;
    page?: PdfPageItem;
    result?: CompressCompareResult;
    failed?: boolean;
  };
  /** What the compression will weigh: measured when a whole-file candidate exists, otherwise estimated. */
  outlook: CompressOutlook | null;
  actions: {
    // Navigation & Theme
    setScreen: (screen: ScreenMode) => void;
    selectTool: (tool: ToolMode) => void;
    setViewMode: (vm: ViewMode, pin?: boolean) => void;
    toggleTheme: () => void;
    setTheme: (theme: ThemeMode) => void;
    setThumbW: (w: number) => void;
    setBoardCols: (cols: number) => void;
    setPaletteOpen: (open: boolean) => void;
    setKbdHelpOpen: (open: boolean) => void;
    setSettingsOpen: (open: boolean) => void;
    showToast: (msg: string) => void;

    // Files & Scenarios
    /** Opens the file dialog; with `tool`, a successful pick also enters that tool. */
    pickAndAddFiles: (tool?: ToolMode) => Promise<void>;
    /** Home tile: enter the tool when files are open, otherwise ask for files first. */
    openTool: (tool: ToolMode) => Promise<void>;
    /** Adds files. Stays on the current screen unless `tool` or `enter` asks for the workspace. */
    addFiles: (paths: string[], options?: { tool?: ToolMode; enter?: boolean }) => Promise<boolean>;
    loadSampleScenario: (scenario: Scenario) => void;
    pickOutputFolder: () => Promise<void>;

    // Doc actions
    setFilterDoc: (docId: string) => void;
    focusDoc: (docId: string) => void;
    toggleDocChecked: (docId: string, visibleIdx?: number, shiftKey?: boolean) => void;
    toggleAllVisibleChecked: (checked: boolean) => void;
    removeUncheckedDocs: () => void;
    moveDoc: (docIdx: number, dir: -1 | 1) => void;
    restoreDocOrder: () => void;
    removeDoc: (docId: string) => void;
    setDocRange: (docId: string, range: string) => void;
    rotateDoc: (docId: string, deg?: number) => void;
    setSearch: (q: string) => void;
    applySort: (sort: SortMode) => void;
    skipErrorDocs: () => void;
    unlockLockedDoc: (docId: string, password: string) => Promise<void>;

    // Page actions
    focusPage: (uid: string) => void;
    rotatePage: (uid: string, deg: number) => void;
    selectPage: (uid: string, mode?: 'replace' | 'toggle' | 'range') => void;
    selectAllPages: () => void;
    clearSelection: () => void;
    /** One undo step, whatever the number of pages. `beforeUid: null` moves to the end. */
    movePages: (uids: string[], beforeUid: string | null) => void;
    moveSelectionBy: (dir: -1 | 1) => void;
    moveSelectionTo: (position: number) => void;
    rotateSelection: (deg: number) => void;
    toggleExcludeSelection: () => void;
    toggleExcludePage: (uid: string) => void;
    togglePickPage: (uid: string) => void;
    pickScopedAll: () => void;
    pickScopedNone: () => void;
    pickScopedInvert: () => void;
    fixAllRotatedPages: () => void;
    excludeBlankSuspectPages: () => void;
    toggleSplitCut: (cutAfterActiveIdx: number) => void;
    cutAtDocumentBoundaries: () => void;

    // Tool options
    setMergeAlsoCompress: (v: boolean) => void;
    setMergeAutoFixRot: (v: boolean) => void;
    setCompressPreset: (p: CompressPreset) => void;
    setCustomTargetMB: (mb: number) => void;
    setTextPolicy: (policy: TextPolicy) => void;
    setCompareZoom: (zoom: CompareZoom) => void;
    setImagePageFit: (fit: ImagePageFit) => void;
    setProtectMode: (mode: ProtectMode) => void;
    switchToSplitForTarget: () => void;
    setSplitMode: (m: SplitMode) => void;
    setSplitRange: (r: string) => void;
    setSplitEvery: (n: number) => void;
    setImgFmt: (f: ImageFormat) => void;
    setImgDpi: (d: ImageDpi) => void;
    setImgScope: (s: ImageScope) => void;
    setOutNameCustom: (name: string) => void;
    setOutputDirPolicy: (policy: OutputDirPolicy) => void;
    setAutoOpenFolder: (v: boolean) => void;

    // Lightbox & Single-page export
    openLightbox: (uid: string, keepScale?: boolean) => void;
    closeLightbox: () => void;
    cycleLightboxZoom: () => void;
    stepLightbox: (dir: -1 | 1) => void;
    exportSinglePage: (uid: string, fmt: ImageFormat) => Promise<void>;

    // Undo, Execute & Post-actions
    undo: () => void;
    executeJob: (protect?: ProtectPayload) => Promise<void>;
    cancelJob: () => Promise<void>;
    openResultFolder: (path?: string) => Promise<void>;
    openOutputFile: (path?: string) => Promise<void>;
    continueWithCompress: () => Promise<void>;
    dismissDone: () => void;
  };
}
