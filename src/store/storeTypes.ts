import type { StampKind } from '../engine/stamps';
import type { ThemeId } from '../engine/themes';
import type { Language } from '../i18n/translations';
import type { CollabSessionInfo, RemotePeerState } from '../storage/collabTypes';
import type {
  ActiveTool,
  AudioRecording,
  BBox,
  CustomPaperTemplate,
  CustomStamp,
  EraserMode,
  Folder,
  ImageBlock,
  Notebook,
  Page,
  PageSize,
  PaperTemplate,
  PenPreset,
  PenTool,
  RulerState,
  ScratchOutSensitivity,
  SelectionState,
  ShapePresetKind,
  Stroke,
  TapeBlock,
  TextBlock,
  ToolConfig,
} from '../types/note';
import type { SelectionClipboard } from './selectionActions';

export interface HistoryStack {
  past: Page[][];
  future: Page[][];
}

export type ClipboardData = SelectionClipboard;

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: number;
  message: string;
  action?: ToastAction;
}

export interface ZoomBoxState {
  visible: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  marginX: number;
  autoAdvance: boolean;
}

export interface AppState {
  initialized: boolean;
  folders: Folder[];
  notebooks: Notebook[];
  activeNotebookId: string | null;
  activePageId: string | null;
  openTabIds: string[];
  splitNotebookId: string | null;
  splitRatio: number;
  historyByNotebook: Record<string, HistoryStack>;

  activeTool: ActiveTool;
  lastPenTool: PenTool;
  shapePreset: ShapePresetKind;
  shapeDashed: boolean;
  shapeFilled: boolean;
  toolConfigs: Record<PenTool, ToolConfig>;
  penPresets: PenPreset[];
  customStamps: CustomStamp[];
  customPaperTemplates: CustomPaperTemplate[];
  ruler: RulerState;
  zoomBox: ZoomBoxState;
  eraserMode: EraserMode;
  eraserSize: number;
  palmRejection: boolean;
  pressureEnabled: boolean;
  scratchOutEnabled: boolean;
  scratchOutSensitivity: ScratchOutSensitivity;
  instantLassoEnabled: boolean;
  holdToShapeEnabled: boolean;
  zoom: number;
  themeId: ThemeId;
  followSystemTheme: boolean;
  colorblindSafePalette: boolean;
  language: Language;
  darkMode: boolean;
  focusMode: boolean;
  zenMode: boolean;
  alwaysOnTop: boolean;
  stylusDetected: boolean;
  tapeColor: string;
  audioPlaybackTime: number | null;
  audioPlaybackRecordingId: string | null;
  audioReplayInkEnabled: boolean;
  activeAudioRecording: { id: string; pageId: string; startedAt: number } | null;
  audioSeekRequest: {
    pageId: string;
    timestamp: number;
    recordingId?: string;
    offsetMs?: number;
    seq: number;
  } | null;

  sidebarOpen: boolean;
  searchOpen: boolean;
  searchInitialQuery: string;
  trashModalOpen: boolean;
  exportOpen: boolean;
  activeRecallOpen: boolean;
  newNotebookOpen: boolean;
  pageOverviewOpen: boolean;
  pdfOutlineOpen: boolean;
  webdavModalOpen: boolean;
  ocrModalOpen: boolean;
  helpModalOpen: boolean;
  collabModalOpen: boolean;
  collabInfo: CollabSessionInfo | null;
  remotePeers: RemotePeerState[];
  onboardingOpen: boolean;

  selection: SelectionState | null;
  clipboard: ClipboardData | null;

  syncDirHandle: FileSystemDirectoryHandle | null;
  syncDirPath: string | null;
  localServerSyncAvailable: boolean;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  toast: ToastItem | null;

  init: () => Promise<void>;
  showToast: (message: string, action?: ToastAction) => void;
  dismissToast: () => void;

  setActiveTool: (tool: ActiveTool) => void;
  togglePenEraser: () => void;
  setShapePreset: (preset: ShapePresetKind) => void;
  toggleShapeDashed: () => void;
  toggleShapeFilled: () => void;
  updateToolConfig: (tool: PenTool, patch: Partial<ToolConfig>) => void;
  applyPenPreset: (id: string) => void;
  saveCurrentAsPreset: (name?: string) => void;
  deletePenPreset: (id: string) => void;
  saveSelectionAsCustomStamp: (name?: string) => CustomStamp | null;
  deleteCustomStamp: (id: string) => void;
  addCustomPaperTemplate: (template: CustomPaperTemplate) => void;
  deleteCustomPaperTemplate: (id: string) => void;
  applyCustomPaperTemplate: (pageId: string, templateId: string) => void;
  toggleRuler: (anchor?: { pageId?: string; x: number; y: number }) => void;
  updateRuler: (patch: Partial<RulerState>) => void;
  toggleZoomBox: (anchor?: { pageId?: string; x: number; y: number }) => void;
  updateZoomBox: (patch: Partial<ZoomBoxState>) => void;
  setEraserMode: (mode: EraserMode) => void;
  setEraserSize: (size: number) => void;
  togglePalmRejection: () => void;
  togglePressureEnabled: () => void;
  toggleScratchOut: () => void;
  setScratchOutSensitivity: (level: ScratchOutSensitivity) => void;
  toggleInstantLasso: () => void;
  toggleHoldToShape: () => void;
  setZoom: (zoom: number) => void;
  setTheme: (themeId: ThemeId) => void;
  setFollowSystemTheme: (enabled: boolean) => void;
  syncSystemTheme: () => void;
  toggleColorblindSafePalette: () => void;
  setLanguage: (language: Language) => void;
  toggleDarkMode: () => void;
  setFocusMode: (enabled: boolean) => void;
  setZenMode: (enabled: boolean) => void;
  toggleZenMode: () => void;
  toggleAlwaysOnTop: () => Promise<void>;
  setTapeColor: (color: string) => void;
  addTapeBlock: (pageId: string, block: Omit<TapeBlock, 'id'>) => string;
  toggleTapeRevealed: (pageId: string, tapeId: string) => void;
  setAllTapesRevealed: (pageId: string, revealed: boolean) => void;
  deleteTapeBlock: (pageId: string, tapeId: string) => void;
  setAudioPlaybackTime: (ts: number | null) => void;
  setAudioPlaybackRecordingId: (recId: string | null) => void;
  setAudioReplayInkEnabled: (enabled: boolean) => void;
  setActiveAudioRecording: (
    rec: { id: string; pageId: string; startedAt: number } | null
  ) => void;
  requestAudioSeek: (
    pageId: string,
    timestamp: number,
    recordingId?: string,
    offsetMs?: number
  ) => void;
  markStylusDetected: () => void;

  setSidebarOpen: (open: boolean) => void;
  setSearchOpen: (open: boolean, initialQuery?: string) => void;
  setTrashModalOpen: (open: boolean) => void;
  setExportOpen: (open: boolean) => void;
  setActiveRecallOpen: (open: boolean) => void;
  setNewNotebookOpen: (open: boolean) => void;
  setPageOverviewOpen: (open: boolean) => void;
  setPdfOutlineOpen: (open: boolean) => void;
  setWebdavModalOpen: (open: boolean) => void;
  setOcrModalOpen: (open: boolean) => void;
  setHelpModalOpen: (open: boolean) => void;
  setCollabModalOpen: (open: boolean) => void;
  setCollabInfo: (info: CollabSessionInfo | null) => void;
  setRemotePeers: (peers: RemotePeerState[]) => void;
  applyCollabNotebookUpdate: (
    notebookId: string,
    pages: Page[],
    title?: string,
    metaPatch?: Partial<Pick<Notebook, 'defaultTemplate' | 'defaultPageSize' | 'defaultLineSpacing'>>
  ) => void;
  setOnboardingOpen: (open: boolean) => void;
  createWelcomeNotebook: () => void;
  conflictModalNotebookId: string | null;
  setConflictModalNotebookId: (id: string | null) => void;
  resolveConflictNotebook: (
    conflictId: string,
    opts: {
      mode: 'keep-original' | 'use-conflict' | 'keep-both' | 'merge';
      targetNotebookId?: string;
      mergedPages?: Page[];
    }
  ) => void;

  openTab: (notebookId: string) => void;
  closeTab: (notebookId: string) => void;
  openInSplitView: (notebookId: string | null) => void;
  swapSplitView: () => void;
  setSplitRatio: (ratio: number) => void;
  setPageOcrText: (pageId: string, ocrText: string, ocrFingerprint?: string) => void;
  setPageOcrIndex: (
    notebookId: string,
    pageId: string,
    ocrText: string,
    ocrFingerprint: string
  ) => void;
  mergeSyncedNotebooks: (
    incoming: Notebook[],
    snapshotHashes?: Record<string, string>,
    deletedIds?: string[]
  ) => void;

  selectNotebook: (notebookId: string, pageId?: string) => void;
  createNotebook: (opts: {
    title: string;
    folderId: string | null;
    coverColor: string;
    template: PaperTemplate;
    pageSize: PageSize;
    lineSpacing?: number;
    initialPages?: Page[];
  }) => void;
  renameNotebook: (notebookId: string, title: string) => void;
  toggleStarNotebook: (notebookId: string) => void;
  moveNotebookToFolder: (notebookId: string, folderId: string | null) => void;
  deleteNotebook: (notebookId: string) => void;
  trashNotebook: (notebookId: string) => void;
  restoreNotebook: (notebookId: string) => void;
  emptyTrash: () => void;
  addTagToNotebook: (notebookId: string, tag: string) => void;
  removeTagFromNotebook: (notebookId: string, tag: string) => void;

  createFolder: (name: string, color?: string, parentId?: string | null) => void;
  renameFolder: (folderId: string, name: string) => void;
  moveFolder: (folderId: string, newParentId: string | null) => void;
  deleteFolder: (folderId: string) => void;

  setActivePage: (pageId: string) => void;
  addPage: (afterPageId?: string, template?: PaperTemplate) => string | null;
  addPageBefore: (beforePageId: string, template?: PaperTemplate) => string | null;
  autoAppendLastPage: () => void;
  duplicatePage: (pageId: string) => void;
  deletePage: (pageId: string) => void;
  togglePageBookmark: (pageId: string) => void;
  setPageBookmarkTitle: (pageId: string, title: string) => void;
  expandInfinitePage: (pageId: string, minWidth: number, minHeight: number) => void;
  expandInfinitePageBounds: (pageId: string, box: BBox) => { padLeft: number; padTop: number };
  addAudioRecording: (
    pageId: string,
    recording: AudioRecording,
    targetNotebookId?: string
  ) => void;
  deleteAudioRecording: (pageId: string, recordingId: string) => void;
  reorderPage: (pageId: string, toIndex: number) => void;
  setPageTemplate: (pageId: string, template: PaperTemplate) => void;
  setPageLineSpacing: (pageId: string, lineSpacing: number, recordHistory?: boolean) => void;

  addStroke: (pageId: string, stroke: Stroke) => void;
  addStrokes: (pageId: string, strokes: Stroke[]) => void;
  insertStamp: (pageId: string, kind: StampKind, cx?: number, cy?: number) => void;
  insertCustomStamp: (pageId: string, stampId: string, cx?: number, cy?: number) => void;
  eraseStrokesByIds: (pageId: string, strokeIds: string[], recordHistory?: boolean) => void;
  eraseStrokesAtPoint: (
    pageId: string,
    x: number,
    y: number,
    radius?: number,
    mode?: EraserMode,
    recordHistory?: boolean
  ) => boolean;
  eraseStrokesAtPoints: (
    pageId: string,
    points: { x: number; y: number }[],
    radius?: number,
    mode?: EraserMode,
    recordHistory?: boolean
  ) => boolean;

  setSelection: (selection: SelectionState | null) => void;
  clearSelection: () => void;
  moveSelection: (dx: number, dy: number, recordHistory?: boolean) => void;
  moveSelectionToPage: (
    targetPageId: string,
    targetMinX: number,
    targetMinY: number,
    recordHistory?: boolean
  ) => void;
  scaleSelection: (scaleX: number, scaleY: number, anchorX: number, anchorY: number, recordHistory?: boolean) => void;
  recolorSelection: (color: string) => void;
  resizeSelectionStrokes: (deltaSize: number) => void;
  duplicateSelection: () => void;
  deleteSelection: () => void;
  copySelection: () => void;
  pasteClipboard: (pageId?: string, anchor?: { x: number; y: number }) => void;
  selectTextBlock: (pageId: string, textId: string) => void;
  selectImageBlock: (pageId: string, imageId: string) => void;
  copyImageBlock: (pageId: string, imageId: string) => Promise<void>;
  addSpaceAt: (
    pageId: string,
    splitY: number,
    deltaY?: number,
    opts?: {
      recordHistory?: boolean;
      silent?: boolean;
      targetIds?: {
        strokeIds: Set<string>;
        textIds: Set<string>;
        imageIds: Set<string>;
        tapeIds?: Set<string>;
      };
    }
  ) => void;
  splitPageAt: (pageId: string, splitY: number) => string | null;
  clearPage: (pageId: string) => void;

  addTextBlock: (pageId: string, block: Omit<TextBlock, 'id'>) => string;
  updateTextBlock: (pageId: string, blockId: string, patch: Partial<TextBlock>, recordHistory?: boolean) => void;
  moveTextBlockToPage: (
    fromPageId: string,
    toPageId: string,
    blockId: string,
    x: number,
    y: number,
    recordHistory?: boolean
  ) => void;
  deleteTextBlock: (pageId: string, blockId: string) => void;

  addImageFromFile: (
    pageId: string,
    file: File,
    x?: number,
    y?: number,
    options?: { centerAt?: boolean }
  ) => Promise<void>;
  copySnipBlock: (
    blockDraft: Omit<ImageBlock, 'id' | 'x' | 'y'>,
    x: number,
    y: number,
    options?: {
      preRenderedPngBlob?: Blob | null;
      browserWritePromise?: Promise<{ imageSynced: boolean; customFormatSynced: boolean }>;
      copiedAt?: number;
      silentToast?: boolean;
    }
  ) => void;
  pasteSnipToPageBelow: (
    sourcePageId: string,
    blockDraft: Omit<ImageBlock, 'id' | 'x' | 'y'>
  ) => string | null;
  pasteSnipToPage: (
    targetPageId: string,
    blockDraft: Omit<ImageBlock, 'id' | 'x' | 'y'>
  ) => boolean;
  updateImageBlock: (pageId: string, blockId: string, patch: Partial<ImageBlock>, recordHistory?: boolean) => void;
  moveImageBlockToPage: (
    fromPageId: string,
    toPageId: string,
    blockId: string,
    x: number,
    y: number,
    recordHistory?: boolean
  ) => void;
  deleteImageBlock: (pageId: string, blockId: string) => void;

  importPdfIntoNewNotebook: (file: File) => Promise<void>;
  appendPdfToCurrentNotebook: (file: File) => Promise<void>;
  importJsonBackup: (file: File) => Promise<void>;
  importExternalFile: (file: File) => Promise<void>;
  importExternalFiles: (files: File[]) => Promise<void>;
  importExternalPath: (filePath: string) => Promise<void>;
  importExternalPaths: (paths: string[]) => Promise<void>;
  connectLocalSyncFolder: () => Promise<void>;

  undo: () => void;
  redo: () => void;
  snapshotHistory: () => void;
}

export type StoreGet = () => AppState;
export type StoreSet = (
  partial: Partial<AppState> | ((state: AppState) => Partial<AppState> | AppState)
) => void;
export type MutateActiveNotebookPages = (
  mutator: (pages: Page[], nb: Notebook) => Page[] | null,
  recordHistory?: boolean
) => void;
