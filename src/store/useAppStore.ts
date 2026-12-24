import { create } from 'zustand';
import {
  clampLineSpacing,
  findExactSpacingPreset,
  getSpacingForTemplate,
} from '../engine/paperRenderer';
import { wouldCreateFolderCycle } from '../engine/folders';
import { createStampStrokes, type StampKind } from '../engine/stamps';
import {
  computeBBox,
  computeShapeBBox,
  hitTestStroke,
  splitStrokeByEraser,
} from '../engine/strokeRenderer';
import { getTheme, resolveSystemTheme, type ThemeId } from '../engine/themes';
import {
  LANGUAGE_STORAGE_KEY,
  detectInitialLanguage,
  getLocaleCode,
  isSupportedLanguage,
  translate,
  type Language,
  type TranslationKey,
} from '../i18n/translations';
import {
  INFINITE_BOTTOM_MARGIN,
  INFINITE_BOTTOM_PAD,
  INFINITE_EDGE_MARGIN,
  INFINITE_EXPAND_PAD,
  INFINITE_MAX_HEIGHT,
  INFINITE_MAX_WIDTH,
  INFINITE_STEP,
  computeInfiniteExpansion,
  shiftPageContent,
} from '../engine/infiniteCanvas';
import { clampZoom } from '../engine/zoom';
import {
  deleteAssetsBatch,
  deleteFolderFromDB,
  deleteNotebookFromDB,
  getAllFolders,
  getAllNotebooks,
  getAsset,
  getMeta,
  pruneOrphanAssets,
  saveAsset,
  saveFolder,
  saveNotebook,
  setMeta,
} from '../storage/db';
import {
  buildConflictCopy,
  clearNotebookTombstone,
  computeNotebookContentHash,
  getLocalServerSyncStatus,
  importNotebookBackupJSON,
  importNotebooksFromFolder,
  importNotebooksViaLocalServer,
  isDirectoryPickerSupported,
  loadLocalTombstones,
  pickFolderViaLocalServer,
  pickSyncFolder,
  recordNotebookTombstone,
  syncNotebookToFolder,
  syncNotebookViaLocalServer,
} from '../storage/localSync';
import { createSeedData } from '../storage/seed';
import type {
  ActiveTool,
  AudioRecording,
  BBox,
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
  SelectionState,
  Stroke,
  TapeBlock,
  TextBlock,
  ToolConfig,
} from '../types/note';
import { PAGE_DIMENSIONS } from '../types/note';
import {
  DEFAULT_PEN_PRESETS,
  DEFAULT_RULER_STATE,
  DEFAULT_TOOL_CONFIGS,
  FOLDER_SYNC_DEBOUNCE_MS,
  MAX_HISTORY,
  clonePages,
  collectNotebookAssetIds,
  collectReferencedAssetIds,
  computeUnionBBox,
  fitImageDimensions,
} from './storeHelpers';

export { fitImageDimensions };

interface HistoryStack {
  past: Page[][];
  future: Page[][];
}

interface ClipboardData {
  strokes: Stroke[];
  textBlocks: TextBlock[];
  imageBlocks: ImageBlock[];
  copiedAt: number;
  markerSynced: boolean;
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: number;
  message: string;
  action?: ToastAction;
}

interface AppState {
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
  toolConfigs: Record<PenTool, ToolConfig>;
  penPresets: PenPreset[];
  ruler: RulerState;
  eraserMode: EraserMode;
  palmRejection: boolean;
  pressureEnabled: boolean;
  scratchOutEnabled: boolean;
  instantLassoEnabled: boolean;
  holdToShapeEnabled: boolean;
  zoom: number;
  themeId: ThemeId;
  followSystemTheme: boolean;
  colorblindSafePalette: boolean;
  language: Language;
  darkMode: boolean;
  focusMode: boolean;
  alwaysOnTop: boolean;
  stylusDetected: boolean;
  tapeColor: string;
  audioPlaybackTime: number | null;
  audioSeekRequest: { pageId: string; timestamp: number; seq: number } | null;

  sidebarOpen: boolean;
  searchOpen: boolean;
  exportOpen: boolean;
  newNotebookOpen: boolean;
  pageOverviewOpen: boolean;
  pdfOutlineOpen: boolean;
  webdavModalOpen: boolean;
  ocrModalOpen: boolean;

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
  updateToolConfig: (tool: PenTool, patch: Partial<ToolConfig>) => void;
  applyPenPreset: (id: string) => void;
  saveCurrentAsPreset: (name?: string) => void;
  deletePenPreset: (id: string) => void;
  toggleRuler: () => void;
  updateRuler: (patch: Partial<RulerState>) => void;
  setEraserMode: (mode: EraserMode) => void;
  togglePalmRejection: () => void;
  togglePressureEnabled: () => void;
  toggleScratchOut: () => void;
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
  toggleAlwaysOnTop: () => Promise<void>;
  setTapeColor: (color: string) => void;
  addTapeBlock: (pageId: string, block: Omit<TapeBlock, 'id'>) => string;
  toggleTapeRevealed: (pageId: string, tapeId: string) => void;
  setAllTapesRevealed: (pageId: string, revealed: boolean) => void;
  deleteTapeBlock: (pageId: string, tapeId: string) => void;
  setAudioPlaybackTime: (ts: number | null) => void;
  requestAudioSeek: (pageId: string, timestamp: number) => void;
  markStylusDetected: () => void;

  setSidebarOpen: (open: boolean) => void;
  setSearchOpen: (open: boolean) => void;
  setExportOpen: (open: boolean) => void;
  setNewNotebookOpen: (open: boolean) => void;
  setPageOverviewOpen: (open: boolean) => void;
  setPdfOutlineOpen: (open: boolean) => void;
  setWebdavModalOpen: (open: boolean) => void;
  setOcrModalOpen: (open: boolean) => void;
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
  }) => void;
  renameNotebook: (notebookId: string, title: string) => void;
  toggleStarNotebook: (notebookId: string) => void;
  moveNotebookToFolder: (notebookId: string, folderId: string | null) => void;
  deleteNotebook: (notebookId: string) => void;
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
  addAudioRecording: (pageId: string, recording: AudioRecording) => void;
  deleteAudioRecording: (pageId: string, recordingId: string) => void;
  reorderPage: (pageId: string, toIndex: number) => void;
  setPageTemplate: (pageId: string, template: PaperTemplate) => void;
  setPageLineSpacing: (pageId: string, lineSpacing: number, recordHistory?: boolean) => void;

  addStroke: (pageId: string, stroke: Stroke) => void;
  addStrokes: (pageId: string, strokes: Stroke[]) => void;
  insertStamp: (pageId: string, kind: StampKind, cx?: number, cy?: number) => void;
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
  scaleSelection: (scaleX: number, scaleY: number, anchorX: number, anchorY: number, recordHistory?: boolean) => void;
  recolorSelection: (color: string) => void;
  resizeSelectionStrokes: (deltaSize: number) => void;
  duplicateSelection: () => void;
  deleteSelection: () => void;
  copySelection: () => void;
  pasteClipboard: (pageId?: string, anchor?: { x: number; y: number }) => void;
  selectImageBlock: (pageId: string, imageId: string) => void;
  copyImageBlock: (pageId: string, imageId: string) => Promise<void>;
  addSpaceAt: (
    pageId: string,
    splitY: number,
    deltaY?: number,
    opts?: {
      recordHistory?: boolean;
      silent?: boolean;
      targetIds?: { strokeIds: Set<string>; textIds: Set<string>; imageIds: Set<string> };
    }
  ) => void;
  splitPageAt: (pageId: string, splitY: number) => string | null;
  clearPage: (pageId: string) => void;

  addTextBlock: (pageId: string, block: Omit<TextBlock, 'id'>) => string;
  updateTextBlock: (pageId: string, blockId: string, patch: Partial<TextBlock>, recordHistory?: boolean) => void;
  deleteTextBlock: (pageId: string, blockId: string) => void;

  addImageFromFile: (pageId: string, file: File, x?: number, y?: number) => Promise<void>;
  updateImageBlock: (pageId: string, blockId: string, patch: Partial<ImageBlock>, recordHistory?: boolean) => void;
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

const saveTimers = new Map<string, number>();
const saveIdleHandles = new Map<string, number>();
const folderSyncTimers = new Map<string, number>();
let pointerDrawingActive = false;
let getStoreRef: (() => AppState) | null = null;
let toastTimer: number | null = null;
let toastSeq = 1;

export function setPointerDrawingActive(active: boolean): void {
  pointerDrawingActive = active;
}

export function isPointerDrawingActive(): boolean {
  return pointerDrawingActive;
}

export function flushPendingNotebookSaves(opts?: { includeFolderSync?: boolean }): void {
  const includeFolderSync = opts?.includeFolderSync !== false;
  if (
    !getStoreRef ||
    (saveTimers.size === 0 &&
      saveIdleHandles.size === 0 &&
      (!includeFolderSync || folderSyncTimers.size === 0))
  ) {
    return;
  }
  const state = getStoreRef();
  const notebooks = state.notebooks;
  const pendingIds = new Set<string>([
    ...saveTimers.keys(),
    ...saveIdleHandles.keys(),
    ...(includeFolderSync ? folderSyncTimers.keys() : []),
  ]);

  for (const nbId of pendingIds) {
    const hadDbSave = saveTimers.has(nbId) || saveIdleHandles.has(nbId);
    const timer = saveTimers.get(nbId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      saveTimers.delete(nbId);
    }
    const idleHandle = saveIdleHandles.get(nbId);
    if (idleHandle !== undefined) {
      if (typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleHandle);
      }
      saveIdleHandles.delete(nbId);
    }
    let hadFolderSync = false;
    if (includeFolderSync) {
      hadFolderSync = folderSyncTimers.has(nbId);
      const folderTimer = folderSyncTimers.get(nbId);
      if (folderTimer !== undefined) {
        window.clearTimeout(folderTimer);
        folderSyncTimers.delete(nbId);
      }
    }
    const latest = notebooks.find((n) => n.id === nbId);
    if (latest) {
      if (hadDbSave) {
        void saveNotebook(latest);
      }
      if (includeFolderSync && (hadFolderSync || hadDbSave)) {
        if (state.syncDirPath) {
          void syncNotebookViaLocalServer(latest, state.folders).catch(() => undefined);
        } else if (state.syncDirHandle) {
          void syncNotebookToFolder(state.syncDirHandle, latest, state.folders).catch(() => undefined);
        }
      } else if (!includeFolderSync && hadDbSave && (state.syncDirPath || state.syncDirHandle) && !folderSyncTimers.has(nbId)) {
        const ft = window.setTimeout(() => {
          folderSyncTimers.delete(nbId);
          if (!getStoreRef) return;
          const s = getStoreRef();
          const nb = s.notebooks.find((n) => n.id === nbId);
          if (!nb) return;
          if (s.syncDirPath) {
            void syncNotebookViaLocalServer(nb, s.folders).catch(() => undefined);
          } else if (s.syncDirHandle) {
            void syncNotebookToFolder(s.syncDirHandle, nb, s.folders).catch(() => undefined);
          }
        }, FOLDER_SYNC_DEBOUNCE_MS);
        folderSyncTimers.set(nbId, ft);
      }
    }
  }
}

function scheduleNotebookSave(notebook: Notebook, getState: () => AppState, setState: (p: Partial<AppState>) => void) {
  const existingTimer = saveTimers.get(notebook.id);
  if (existingTimer !== undefined) {
    window.clearTimeout(existingTimer);
    saveTimers.delete(notebook.id);
  }
  const existingIdle = saveIdleHandles.get(notebook.id);
  if (existingIdle !== undefined) {
    if (typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(existingIdle);
    }
    saveIdleHandles.delete(notebook.id);
  }

  const runFolderSync = async () => {
    if (pointerDrawingActive) {
      scheduleFolderSync();
      return;
    }
    const latest = getState().notebooks.find((n) => n.id === notebook.id);
    if (!latest) return;
    const dirPath = getState().syncDirPath;
    const dir = getState().syncDirHandle;
    if (dirPath) {
      setState({ syncStatus: 'syncing' });
      try {
        await syncNotebookViaLocalServer(latest, getState().folders);
        setState({ syncStatus: 'synced' });
      } catch {
        setState({ syncStatus: 'error' });
      }
    } else if (dir) {
      setState({ syncStatus: 'syncing' });
      try {
        await syncNotebookToFolder(dir, latest, getState().folders);
        setState({ syncStatus: 'synced' });
      } catch {
        setState({ syncStatus: 'error' });
      }
    }
  };

  const scheduleFolderSync = () => {
    const existingFolderTimer = folderSyncTimers.get(notebook.id);
    if (existingFolderTimer !== undefined) {
      window.clearTimeout(existingFolderTimer);
      folderSyncTimers.delete(notebook.id);
    }
    const dirPath = getState().syncDirPath;
    const dir = getState().syncDirHandle;
    if (!dirPath && !dir) return;
    const ft = window.setTimeout(() => {
      folderSyncTimers.delete(notebook.id);
      void runFolderSync();
    }, FOLDER_SYNC_DEBOUNCE_MS);
    folderSyncTimers.set(notebook.id, ft);
  };

  const runPersist = async () => {
    if (pointerDrawingActive) {
      scheduleNotebookSave(notebook, getState, setState);
      return;
    }
    const latest = getState().notebooks.find((n) => n.id === notebook.id);
    if (!latest) return;
    await saveNotebook(latest);
    scheduleFolderSync();
  };

  const timer = window.setTimeout(() => {
    saveTimers.delete(notebook.id);
    if (pointerDrawingActive) {
      scheduleNotebookSave(notebook, getState, setState);
      return;
    }
    if (typeof window.requestIdleCallback === 'function') {
      const idleHandle = window.requestIdleCallback(
        () => {
          saveIdleHandles.delete(notebook.id);
          void runPersist();
        },
        { timeout: 1500 }
      );
      saveIdleHandles.set(notebook.id, idleHandle);
    } else {
      void runPersist();
    }
  }, 1500);

  saveTimers.set(notebook.id, timer);
}

let initInFlight: Promise<void> | null = null;

export const useAppStore = create<AppState>((set, get) => {
  getStoreRef = get;
  const applyThemeDom = (themeId: ThemeId) => {
    const theme = getTheme(themeId);
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', theme.isDark);
      document.documentElement.dataset.theme = theme.id;
    }
    return theme.isDark;
  };

  const mutateActiveNotebookPages = (
    mutator: (pages: Page[], nb: Notebook) => Page[] | null,
    recordHistory = true
  ) => {
    const state = get();
    const nb = state.notebooks.find((n) => n.id === state.activeNotebookId);
    if (!nb) return;

    const prevSnapshot = recordHistory ? nb.pages : null;
    const nextPages = mutator(nb.pages, nb);
    if (!nextPages) return;

    const updatedNb: Notebook = {
      ...nb,
      pages: nextPages,
      updatedAt: Date.now(),
    };

    const nextNotebooks = state.notebooks.map((n) => (n.id === nb.id ? updatedNb : n));
    let nextHistory = state.historyByNotebook;

    if (recordHistory && prevSnapshot) {
      const stack = state.historyByNotebook[nb.id] ?? { past: [], future: [] };
      const past = [...stack.past, prevSnapshot].slice(-MAX_HISTORY);
      nextHistory = {
        ...state.historyByNotebook,
        [nb.id]: { past, future: [] },
      };
    }

    set({
      notebooks: nextNotebooks,
      historyByNotebook: nextHistory,
      ...(state.toast?.action ? { toast: null } : {}),
    });
    scheduleNotebookSave(updatedNb, get, set);
  };

  return {
    initialized: false,
    folders: [],
    notebooks: [],
    activeNotebookId: null,
    activePageId: null,
    openTabIds: [],
    splitNotebookId: null,
    splitRatio: 0.45,
    historyByNotebook: {},

    activeTool: 'ballpoint',
    toolConfigs: DEFAULT_TOOL_CONFIGS,
    penPresets: DEFAULT_PEN_PRESETS,
    ruler: DEFAULT_RULER_STATE,
    eraserMode: 'stroke',
    palmRejection: true,
    pressureEnabled: true,
    scratchOutEnabled: true,
    instantLassoEnabled: true,
    holdToShapeEnabled: true,
    zoom: 1,
    themeId: 'light',
    followSystemTheme: false,
    colorblindSafePalette: false,
    language: detectInitialLanguage(),
    darkMode: false,
    focusMode: false,
    alwaysOnTop: false,
    stylusDetected: false,
    tapeColor: '#f59e0b',
    audioPlaybackTime: null,
    audioSeekRequest: null,

    sidebarOpen: typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
    searchOpen: false,
    exportOpen: false,
    newNotebookOpen: false,
    pageOverviewOpen: false,
    pdfOutlineOpen: false,
    webdavModalOpen: false,
    ocrModalOpen: false,
    conflictModalNotebookId: null,

    selection: null,
    clipboard: null,

    syncDirHandle: null,
    syncDirPath: null,
    localServerSyncAvailable: false,
    syncStatus: 'idle',
    toast: null,

    showToast: (message, action) => {
      const id = toastSeq++;
      set({ toast: { id, message, ...(action ? { action } : {}) } });
      if (toastTimer) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        if (get().toast?.id === id) set({ toast: null });
      }, action ? 4200 : 2400);
    },

    dismissToast: () => {
      if (toastTimer) {
        window.clearTimeout(toastTimer);
        toastTimer = null;
      }
      set({ toast: null });
    },

    init: async () => {
      if (get().initialized) return;
      if (initInFlight) return initInFlight;

      initInFlight = (async () => {
        try {
          const [
        savedTheme,
        savedFollowSystem,
        savedColorblindSafe,
        savedLanguage,
        savedDark,
        savedPalm,
        savedPressure,
        savedScratch,
        savedInstantLasso,
        savedShape,
        savedPresets,
        savedActiveTool,
        savedToolConfigs,
        savedEraserMode,
        savedFolders,
        savedNotebooks,
        savedActiveId,
        serverSync,
      ] = await Promise.all([
        getMeta<ThemeId>('themeId'),
        getMeta<boolean>('followSystemTheme'),
        getMeta<boolean>('colorblindSafePalette'),
        getMeta<Language>('language'),
        getMeta<boolean>('darkMode'),
        getMeta<boolean>('palmRejection'),
        getMeta<boolean>('pressureEnabled'),
        getMeta<boolean>('scratchOutEnabled'),
        getMeta<boolean>('instantLassoEnabled'),
        getMeta<boolean>('holdToShapeEnabled'),
        getMeta<PenPreset[]>('penPresets'),
        getMeta<ActiveTool>('activeTool'),
        getMeta<Partial<Record<PenTool, Partial<ToolConfig>>>>('toolConfigs'),
        getMeta<EraserMode>('eraserMode'),
        getAllFolders(),
        getAllNotebooks(),
        getMeta<string>('activeNotebookId'),
        getLocalServerSyncStatus(),
      ]);

      const language: Language = isSupportedLanguage(savedLanguage)
        ? savedLanguage
        : detectInitialLanguage();
      if (typeof document !== 'undefined') {
        document.documentElement.lang = getLocaleCode(language);
        document.title = translate(language, 'app.docTitle');
      }

      let folders = savedFolders;
      let notebooks = savedNotebooks;

      if (notebooks.length === 0) {
        const seed = createSeedData(language);
        folders = seed.folders;
        notebooks = seed.notebooks;
        await Promise.all([
          ...folders.map((f) => saveFolder(f)),
          ...notebooks.map((n) => saveNotebook(n)),
        ]);
      }

      if (serverSync.available && serverSync.syncDir) {
        try {
          const existingMap = new Map(notebooks.map((n) => [n.id, n]));
          const imported = await importNotebooksViaLocalServer(existingMap);
          if (imported.length > 0) {
            const importedMap = new Map(imported.map((n) => [n.id, n]));
            const merged = notebooks.map((n) => importedMap.get(n.id) ?? n);
            for (const n of imported) {
              if (!existingMap.has(n.id)) merged.unshift(n);
            }
            notebooks = merged.sort((a, b) => b.updatedAt - a.updatedAt);
          }
        } catch {
          // Ignore transient sync error on startup
        }
      }

      const activeNb =
        notebooks.find((n) => n.id === savedActiveId) ?? notebooks[0] ?? null;
      const followSystemTheme = savedFollowSystem ?? false;
      const colorblindSafePalette = savedColorblindSafe ?? false;
      const themeId: ThemeId = followSystemTheme
        ? resolveSystemTheme()
        : (savedTheme ?? (savedDark ? 'dark' : 'light'));
      const dark = applyThemeDom(themeId);

      const validTools: ActiveTool[] = [
        'ballpoint',
        'fountain',
        'pencil',
        'highlighter',
        'eraser',
        'lasso',
        'text',
        'laser',
      ];
      const restoredTool: ActiveTool =
        savedActiveTool && validTools.includes(savedActiveTool) ? savedActiveTool : 'ballpoint';

      const restoredToolConfigs: Record<PenTool, ToolConfig> = {
        ballpoint: { ...DEFAULT_TOOL_CONFIGS.ballpoint, ...savedToolConfigs?.ballpoint },
        fountain: { ...DEFAULT_TOOL_CONFIGS.fountain, ...savedToolConfigs?.fountain },
        pencil: { ...DEFAULT_TOOL_CONFIGS.pencil, ...savedToolConfigs?.pencil },
        highlighter: { ...DEFAULT_TOOL_CONFIGS.highlighter, ...savedToolConfigs?.highlighter },
      };

      const validEraserModes: EraserMode[] = ['stroke', 'partial', 'highlighter'];
      const restoredEraserMode: EraserMode =
        savedEraserMode && validEraserModes.includes(savedEraserMode) ? savedEraserMode : 'stroke';

      set({
        initialized: true,
        folders,
        notebooks,
        activeNotebookId: activeNb?.id ?? null,
        activePageId: activeNb?.pages[0]?.id ?? null,
        openTabIds: activeNb ? [activeNb.id] : [],
        activeTool: restoredTool,
        toolConfigs: restoredToolConfigs,
        eraserMode: restoredEraserMode,
        themeId,
        followSystemTheme,
        colorblindSafePalette,
        language,
        darkMode: dark,
        palmRejection: savedPalm ?? true,
        pressureEnabled: savedPressure ?? true,
        scratchOutEnabled: savedScratch ?? true,
        instantLassoEnabled: savedInstantLasso ?? true,
        holdToShapeEnabled: savedShape ?? true,
        penPresets: savedPresets && savedPresets.length > 0 ? savedPresets : DEFAULT_PEN_PRESETS,
        localServerSyncAvailable: serverSync.available,
        syncDirPath: serverSync.syncDir,
        syncStatus: serverSync.syncDir ? 'synced' : 'idle',
      });

      if (typeof indexedDB !== 'undefined') {
        void pruneOrphanAssets(collectReferencedAssetIds(notebooks));
      }
      if (typeof navigator !== 'undefined') {
        void navigator.storage?.persist?.().catch(() => {});
      }
        } finally {
          initInFlight = null;
        }
      })();
      return initInFlight;
    },

    setActiveTool: (tool) => {
      set({ activeTool: tool, selection: tool === 'lasso' ? get().selection : null });
      if (tool !== 'pan') {
        void setMeta('activeTool', tool);
      }
    },

    updateToolConfig: (tool, patch) => {
      const prev = get().toolConfigs;
      const nextToolConfigs: Record<PenTool, ToolConfig> = {
        ...prev,
        [tool]: { ...prev[tool], ...patch },
      };
      set({ toolConfigs: nextToolConfigs });
      void setMeta('toolConfigs', nextToolConfigs);
    },

    applyPenPreset: (id) => {
      const preset = get().penPresets.find((p) => p.id === id);
      if (!preset) return;
      const nextToolConfigs: Record<PenTool, ToolConfig> = {
        ...get().toolConfigs,
        [preset.tool]: {
          color: preset.color,
          size: preset.size,
          opacity: preset.opacity,
        },
      };
      set({
        activeTool: preset.tool,
        selection: null,
        toolConfigs: nextToolConfigs,
      });
      void setMeta('activeTool', preset.tool);
      void setMeta('toolConfigs', nextToolConfigs);
    },

    saveCurrentAsPreset: (name) => {
      const state = get();
      const tool: PenTool =
        state.activeTool === 'ballpoint' ||
        state.activeTool === 'fountain' ||
        state.activeTool === 'pencil' ||
        state.activeTool === 'highlighter'
          ? state.activeTool
          : 'ballpoint';
      const cfg = state.toolConfigs[tool];
      const lang = state.language;
      const nextPreset: PenPreset = {
        id: `preset-${crypto.randomUUID()}`,
        name:
          name?.trim() ||
          translate(
            lang,
            tool === 'highlighter' ? 'preset.customHighlighter' : 'preset.customPen',
            { n: state.penPresets.length + 1 }
          ),
        tool,
        color: cfg.color,
        size: cfg.size,
        opacity: cfg.opacity,
      };
      const updated = [...state.penPresets, nextPreset].slice(-8);
      set({ penPresets: updated });
      void setMeta('penPresets', updated);
      get().showToast(translate(lang, 'toast.presetSaved', { name: nextPreset.name }));
    },

    deletePenPreset: (id) => {
      const updated = get().penPresets.filter((p) => p.id !== id);
      set({ penPresets: updated });
      void setMeta('penPresets', updated);
    },

    toggleRuler: () => {
      const nextVisible = !get().ruler.visible;
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === get().activePageId) ?? nb?.pages[0];
      set((s) => ({
        ruler: {
          ...s.ruler,
          visible: nextVisible,
          x: nextVisible && page ? page.width / 2 : s.ruler.x,
          y: nextVisible && page ? Math.min(page.height - 80, Math.max(120, s.ruler.y)) : s.ruler.y,
        },
      }));
    },

    updateRuler: (patch) =>
      set((s) => ({
        ruler: { ...s.ruler, ...patch },
      })),

    setEraserMode: (mode) => {
      set({ eraserMode: mode });
      void setMeta('eraserMode', mode);
    },

    togglePalmRejection: () => {
      const next = !get().palmRejection;
      set({ palmRejection: next });
      void setMeta('palmRejection', next);
      get().showToast(
        translate(get().language, next ? 'toast.palmRejectionOn' : 'toast.palmRejectionOff')
      );
    },

    togglePressureEnabled: () => {
      const next = !get().pressureEnabled;
      set({ pressureEnabled: next });
      void setMeta('pressureEnabled', next);
      get().showToast(
        translate(get().language, next ? 'toast.pressureOn' : 'toast.pressureOff')
      );
    },

    toggleScratchOut: () => {
      const next = !get().scratchOutEnabled;
      set({ scratchOutEnabled: next });
      void setMeta('scratchOutEnabled', next);
    },

    toggleInstantLasso: () => {
      const next = !get().instantLassoEnabled;
      set({ instantLassoEnabled: next });
      void setMeta('instantLassoEnabled', next);
    },

    toggleHoldToShape: () => {
      const next = !get().holdToShapeEnabled;
      set({ holdToShapeEnabled: next });
      void setMeta('holdToShapeEnabled', next);
    },

    setZoom: (zoom) => set({ zoom: clampZoom(zoom) }),

    setTheme: (themeId) => {
      const isDark = applyThemeDom(themeId);
      const lang = get().language;
      set({ themeId, darkMode: isDark, followSystemTheme: false });
      void setMeta('themeId', themeId);
      void setMeta('darkMode', isDark);
      void setMeta('followSystemTheme', false);
      const themeLabel = translate(lang, `theme.${themeId}` as TranslationKey);
      get().showToast(translate(lang, 'topbar.themeTitle', { theme: themeLabel }));
    },

    setFollowSystemTheme: (enabled) => {
      const lang = get().language;
      if (enabled) {
        const resolved = resolveSystemTheme();
        const isDark = applyThemeDom(resolved);
        set({ followSystemTheme: true, themeId: resolved, darkMode: isDark });
        void setMeta('followSystemTheme', true);
        void setMeta('themeId', resolved);
        void setMeta('darkMode', isDark);
        get().showToast(translate(lang, 'theme.system'));
      } else {
        set({ followSystemTheme: false });
        void setMeta('followSystemTheme', false);
      }
    },

    syncSystemTheme: () => {
      if (!get().followSystemTheme) return;
      const resolved = resolveSystemTheme();
      const isDark = applyThemeDom(resolved);
      if (get().themeId !== resolved || get().darkMode !== isDark) {
        set({ themeId: resolved, darkMode: isDark });
      }
    },

    toggleColorblindSafePalette: () => {
      const next = !get().colorblindSafePalette;
      const lang = get().language;
      set({ colorblindSafePalette: next });
      void setMeta('colorblindSafePalette', next);
      get().showToast(
        translate(lang, next ? 'theme.colorblindOnToast' : 'theme.colorblindOffToast')
      );
    },

    setLanguage: (language) => {
      set({ language });
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
        }
      } catch {
        // Ignore storage errors
      }
      if (typeof document !== 'undefined') {
        document.documentElement.lang = getLocaleCode(language);
        document.title = translate(language, 'app.docTitle');
      }
      void setMeta('language', language);
    },

    toggleDarkMode: () => {
      const next: ThemeId = get().darkMode ? 'light' : 'dark';
      get().setTheme(next);
    },

    setFocusMode: (enabled) => set({ focusMode: enabled }),

    toggleAlwaysOnTop: async () => {
      const next = !get().alwaysOnTop;
      const isTauri =
        typeof window !== 'undefined' &&
        ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);
      if (!isTauri) {
        get().showToast(translate(get().language, 'toast.pinDesktopOnly'));
        return;
      }
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        await getCurrentWindow().setAlwaysOnTop(next);
        set({ alwaysOnTop: next });
        get().showToast(translate(get().language, next ? 'toast.pinOn' : 'toast.pinOff'));
      } catch {
        get().showToast(translate(get().language, 'toast.pinError'));
      }
    },

    setTapeColor: (color) => set({ tapeColor: color }),
    addTapeBlock: (pageId, block) => {
      const id = `tape-${crypto.randomUUID()}`;
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId ? { ...p, tapeBlocks: [...(p.tapeBlocks ?? []), { ...block, id }] } : p
        )
      );
      return id;
    },
    toggleTapeRevealed: (pageId, tapeId) => {
      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) =>
            p.id === pageId
              ? {
                  ...p,
                  tapeBlocks: (p.tapeBlocks ?? []).map((tb) =>
                    tb.id === tapeId ? { ...tb, revealed: !tb.revealed } : tb
                  ),
                }
              : p
          ),
        false
      );
    },
    setAllTapesRevealed: (pageId, revealed) => {
      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) =>
            p.id === pageId && (p.tapeBlocks?.length ?? 0) > 0
              ? {
                  ...p,
                  tapeBlocks: (p.tapeBlocks ?? []).map((tb) => ({ ...tb, revealed })),
                }
              : p
          ),
        false
      );
    },
    deleteTapeBlock: (pageId, tapeId) => {
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId
            ? { ...p, tapeBlocks: (p.tapeBlocks ?? []).filter((tb) => tb.id !== tapeId) }
            : p
        )
      );
    },
    setAudioPlaybackTime: (ts) => set({ audioPlaybackTime: ts }),
    requestAudioSeek: (pageId, timestamp) =>
      set((s) => ({
        audioSeekRequest: { pageId, timestamp, seq: (s.audioSeekRequest?.seq ?? 0) + 1 },
      })),

    markStylusDetected: () => {
      if (!get().stylusDetected) {
        set({ stylusDetected: true });
      }
    },

    setSidebarOpen: (open) => set({ sidebarOpen: open }),
    setSearchOpen: (open) => set({ searchOpen: open }),
    setExportOpen: (open) => set({ exportOpen: open }),
    setNewNotebookOpen: (open) => set({ newNotebookOpen: open }),
    setPageOverviewOpen: (open) => set({ pageOverviewOpen: open }),
    setPdfOutlineOpen: (open) => set({ pdfOutlineOpen: open }),
    setWebdavModalOpen: (open) => set({ webdavModalOpen: open }),
    setOcrModalOpen: (open) => set({ ocrModalOpen: open }),
    setConflictModalNotebookId: (id) => set({ conflictModalNotebookId: id }),

    resolveConflictNotebook: (conflictId, opts) => {
      const state = get();
      const conflictNb = state.notebooks.find((n) => n.id === conflictId);
      if (!conflictNb) {
        set({ conflictModalNotebookId: null });
        return;
      }

      const lang = state.language;
      if (opts.mode === 'keep-both') {
        const cleanTitle = conflictNb.title
          .replace(/\s*\((?:WebDAV conflict|GitHub conflict|Deleted remotely|Conflict)[^)]*\)\s*$/i, '')
          .trim();
        const standalone: Notebook = {
          ...conflictNb,
          id: `nb-${crypto.randomUUID()}`,
          title: cleanTitle ? `${cleanTitle} (Copy)` : conflictNb.title,
          updatedAt: Date.now(),
        };
        delete standalone.conflictOfNotebookId;
        clearNotebookTombstone(standalone.id);
        recordNotebookTombstone(conflictId);
        void deleteNotebookFromDB(conflictId);
        void saveNotebook(standalone);
        scheduleNotebookSave(standalone, get, set);
        set((s) => ({
          notebooks: s.notebooks.map((n) => (n.id === conflictId ? standalone : n)),
          openTabIds: s.openTabIds.map((id) => (id === conflictId ? standalone.id : id)),
          activeNotebookId:
            s.activeNotebookId === conflictId ? standalone.id : s.activeNotebookId,
          conflictModalNotebookId: null,
        }));
        get().showToast(translate(lang, 'conflict.resolvedToast', { title: standalone.title }));
        return;
      }

      const targetId = opts.targetNotebookId ?? conflictNb.conflictOfNotebookId;
      const targetNb = targetId ? state.notebooks.find((n) => n.id === targetId) : undefined;

      if (opts.mode === 'keep-original' || !targetNb) {
        get().deleteNotebook(conflictId);
        if (targetNb) {
          get().selectNotebook(targetNb.id);
        }
        set({ conflictModalNotebookId: null });
        get().showToast(
          translate(lang, 'conflict.resolvedToast', { title: targetNb?.title ?? conflictNb.title })
        );
        return;
      }

      const nextPages =
        opts.mode === 'use-conflict'
          ? clonePages(conflictNb.pages)
          : clonePages(opts.mergedPages ?? targetNb.pages);

      const updatedTarget: Notebook = {
        ...targetNb,
        pages: nextPages.length > 0 ? nextPages : targetNb.pages,
        updatedAt: Date.now(),
      };
      delete updatedTarget.conflictOfNotebookId;

      const prevStack = state.historyByNotebook[targetNb.id] ?? { past: [], future: [] };
      const nextHistory = {
        ...state.historyByNotebook,
        [targetNb.id]: {
          past: [...prevStack.past, targetNb.pages].slice(-MAX_HISTORY),
          future: [],
        },
      };
      delete nextHistory[conflictId];

      recordNotebookTombstone(conflictId);
      void deleteNotebookFromDB(conflictId);
      scheduleNotebookSave(updatedTarget, get, set);

      set((s) => {
        const remaining = s.notebooks
          .filter((n) => n.id !== conflictId)
          .map((n) => (n.id === targetNb.id ? updatedTarget : n));
        const nextTabs = s.openTabIds.filter((id) => id !== conflictId);
        const finalTabs = nextTabs.includes(targetNb.id) ? nextTabs : [...nextTabs, targetNb.id];
        return {
          notebooks: remaining,
          openTabIds: finalTabs,
          activeNotebookId: targetNb.id,
          activePageId: updatedTarget.pages[0]?.id ?? null,
          splitNotebookId: s.splitNotebookId === conflictId ? null : s.splitNotebookId,
          historyByNotebook: nextHistory,
          conflictModalNotebookId: null,
          selection: null,
        };
      });
      void setMeta('activeNotebookId', targetNb.id);
      get().showToast(translate(lang, 'conflict.resolvedToast', { title: updatedTarget.title }));
    },

    openTab: (notebookId) => {
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (!nb) return;
      const existing = get().openTabIds;
      const nextTabs = existing.includes(notebookId) ? existing : [...existing, notebookId];
      void setMeta('activeNotebookId', notebookId);
      set({
        openTabIds: nextTabs,
        activeNotebookId: notebookId,
        activePageId: nb.pages[0]?.id ?? null,
        selection: null,
      });
    },

    closeTab: (notebookId) => {
      const state = get();
      const remainingTabs = state.openTabIds.filter((id) => id !== notebookId);
      let nextActiveId = state.activeNotebookId;
      let nextActivePageId = state.activePageId;
      if (state.activeNotebookId === notebookId) {
        const closedIdx = state.openTabIds.indexOf(notebookId);
        const fallbackId =
          remainingTabs[Math.max(0, closedIdx - 1)] ?? remainingTabs[0] ?? null;
        nextActiveId = fallbackId;
        const fallbackNb = state.notebooks.find((n) => n.id === fallbackId) ?? null;
        nextActivePageId = fallbackNb?.pages[0]?.id ?? null;
        if (fallbackId) void setMeta('activeNotebookId', fallbackId);
      }
      set({
        openTabIds: remainingTabs,
        activeNotebookId: nextActiveId,
        activePageId: nextActivePageId,
        selection: null,
      });
    },

    openInSplitView: (notebookId) => {
      if (!notebookId) {
        set({ splitNotebookId: null });
        return;
      }
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (!nb) return;
      set({ splitNotebookId: notebookId });
    },

    swapSplitView: () => {
      const state = get();
      if (!state.splitNotebookId || !state.activeNotebookId) return;
      const nextMainId = state.splitNotebookId;
      const nextSplitId = state.activeNotebookId;
      const nextMainNb = state.notebooks.find((n) => n.id === nextMainId);
      if (!nextMainNb) return;
      const nextTabs = state.openTabIds.includes(nextMainId)
        ? state.openTabIds
        : [...state.openTabIds, nextMainId];
      void setMeta('activeNotebookId', nextMainId);
      set({
        activeNotebookId: nextMainId,
        activePageId: nextMainNb.pages[0]?.id ?? null,
        splitNotebookId: nextSplitId,
        openTabIds: nextTabs,
        selection: null,
      });
    },

    setSplitRatio: (ratio) => {
      const clamped = Math.max(0.25, Math.min(0.7, ratio));
      set({ splitRatio: clamped });
    },

    setPageOcrText: (pageId, ocrText, ocrFingerprint) => {
      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) =>
            p.id === pageId
              ? {
                  ...p,
                  ocrText,
                  ...(ocrFingerprint !== undefined ? { ocrFingerprint } : {}),
                }
              : p
          ),
        false
      );
    },

    setPageOcrIndex: (notebookId, pageId, ocrText, ocrFingerprint) => {
      const target = get().notebooks.find((n) => n.id === notebookId);
      if (!target) return;
      const page = target.pages.find((p) => p.id === pageId);
      if (!page) return;
      if (page.ocrText === ocrText && page.ocrFingerprint === ocrFingerprint) return;
      const updatedNb: Notebook = {
        ...target,
        pages: target.pages.map((p) =>
          p.id === pageId ? { ...p, ocrText, ocrFingerprint } : p
        ),
      };
      set((s) => ({
        notebooks: s.notebooks.map((n) => (n.id === notebookId ? updatedNb : n)),
      }));
      scheduleNotebookSave(updatedNb, get, set);
    },

    mergeSyncedNotebooks: (incoming, snapshotHashes, deletedIds) => {
      const toDelete = deletedIds ?? [];
      if (incoming.length === 0 && toDelete.length === 0) return;
      const localTombstones = loadLocalTombstones();
      set((s) => {
        const byId = new Map(s.notebooks.map((n) => [n.id, n]));
        const nextHistory = { ...s.historyByNotebook };
        const updatedIds = new Set<string>();
        for (const nb of incoming) {
          const current = byId.get(nb.id);
          const snapHash = snapshotHashes?.[nb.id];
          // Do not resurrect a notebook the user deleted while sync was in-flight
          if (!current && ((snapHash !== undefined) || (localTombstones[nb.id] ?? 0) > nb.updatedAt)) {
            continue;
          }
          if (current && snapHash) {
            const currentHash = computeNotebookContentHash(current);
            const incomingHash = computeNotebookContentHash(nb);
            if (currentHash !== snapHash && currentHash !== incomingHash) {
              // User edited this notebook while sync was in-flight: preserve their edits as a conflict copy
              const midSyncCopy = buildConflictCopy(current, 'Mid-sync edit');
              byId.set(midSyncCopy.id, midSyncCopy);
              void saveNotebook(midSyncCopy);
            }
          }
          byId.set(nb.id, nb);
          updatedIds.add(nb.id);
          void saveNotebook(nb);
          // Reset undo/redo history for synced notebooks so Undo cannot revert freshly pulled changes
          if (current) {
            delete nextHistory[nb.id];
          }
        }

        const removedIds = new Set<string>();
        const replacementForDeleted = new Map<string, string>();
        for (const delId of toDelete) {
          const current = byId.get(delId);
          if (!current) continue;
          const snapHash = snapshotHashes?.[delId];
          if (snapHash && computeNotebookContentHash(current) !== snapHash) {
            // User edited this notebook while sync was running: preserve edits under a fresh ID
            // so the remote tombstone for delId does not silently discard them.
            const midSyncCopy = buildConflictCopy(current, 'Mid-sync edit');
            byId.set(midSyncCopy.id, midSyncCopy);
            void saveNotebook(midSyncCopy);
            replacementForDeleted.set(delId, midSyncCopy.id);
          }
          byId.delete(delId);
          delete nextHistory[delId];
          removedIds.add(delId);
          void deleteNotebookFromDB(delId);
        }

        const merged = Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
        const nextOpenTabs = s.openTabIds.filter((id) => !removedIds.has(id));
        const nextSplitId =
          s.splitNotebookId && removedIds.has(s.splitNotebookId) ? null : s.splitNotebookId;
        let nextActiveId = s.activeNotebookId;
        let nextActivePageId = s.activePageId;
        let nextSelection = s.selection;

        if (nextActiveId && removedIds.has(nextActiveId)) {
          const replacementId = replacementForDeleted.get(nextActiveId);
          const fallbackNb =
            (replacementId ? byId.get(replacementId) : undefined) ?? merged[0] ?? null;
          nextActiveId = fallbackNb?.id ?? null;
          nextActivePageId = fallbackNb?.pages[0]?.id ?? null;
          nextSelection = null;
          if (nextActiveId) {
            if (!nextOpenTabs.includes(nextActiveId)) nextOpenTabs.push(nextActiveId);
            void setMeta('activeNotebookId', nextActiveId);
          }
        } else if (nextActiveId && updatedIds.has(nextActiveId)) {
          const activeNb = byId.get(nextActiveId);
          nextSelection = null;
          if (activeNb && !activeNb.pages.some((p) => p.id === nextActivePageId)) {
            nextActivePageId = activeNb.pages[0]?.id ?? null;
          }
        }

        return {
          notebooks: merged,
          historyByNotebook: nextHistory,
          openTabIds: nextOpenTabs,
          splitNotebookId: nextSplitId,
          activeNotebookId: nextActiveId,
          activePageId: nextActivePageId,
          selection: nextSelection,
        };
      });
    },

    selectNotebook: (notebookId, pageId) => {
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (!nb) return;
      void setMeta('activeNotebookId', notebookId);
      const existingTabs = get().openTabIds;
      const nextTabs = existingTabs.includes(notebookId) ? existingTabs : [...existingTabs, notebookId];
      set((s) => ({
        openTabIds: nextTabs,
        activeNotebookId: notebookId,
        activePageId: pageId ?? nb.pages[0]?.id ?? null,
        selection: null,
        ...(s.toast?.action ? { toast: null } : {}),
      }));
    },

    createNotebook: ({ title, folderId, coverColor, template, pageSize }) => {
      const dim = PAGE_DIMENSIONS[pageSize];
      const now = Date.now();
      const firstPage: Page = {
        id: `page-${crypto.randomUUID()}`,
        width: dim.width,
        height: dim.height,
        template,
        lineSpacing: template === 'ruled' || template === 'cornell' ? 32 : 28,
        strokes: [],
        textBlocks: [],
        imageBlocks: [],
      };
      const nb: Notebook = {
        id: `nb-${crypto.randomUUID()}`,
        title: title.trim() || translate(get().language, 'newNb.untitled'),
        folderId,
        tags: [],
        coverColor,
        defaultTemplate: template,
        defaultPageSize: pageSize,
        starred: false,
        createdAt: now,
        updatedAt: now,
        pages: [firstPage],
      };
      set((s) => ({
        notebooks: [nb, ...s.notebooks],
        openTabIds: [...s.openTabIds, nb.id],
        activeNotebookId: nb.id,
        activePageId: firstPage.id,
        selection: null,
        newNotebookOpen: false,
      }));
      scheduleNotebookSave(nb, get, set);
      void setMeta('activeNotebookId', nb.id);
      get().showToast(translate(get().language, 'toast.notebookCreated', { title: nb.title }));
    },

    renameNotebook: (notebookId, title) => {
      const clean = title.trim();
      if (!clean) return;
      set((s) => ({
        notebooks: s.notebooks.map((n) =>
          n.id === notebookId ? { ...n, title: clean, updatedAt: Date.now() } : n
        ),
      }));
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (nb) scheduleNotebookSave(nb, get, set);
    },

    toggleStarNotebook: (notebookId) => {
      set((s) => ({
        notebooks: s.notebooks.map((n) =>
          n.id === notebookId ? { ...n, starred: !n.starred, updatedAt: Date.now() } : n
        ),
      }));
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (nb) scheduleNotebookSave(nb, get, set);
    },

    moveNotebookToFolder: (notebookId, folderId) => {
      set((s) => ({
        notebooks: s.notebooks.map((n) =>
          n.id === notebookId ? { ...n, folderId, updatedAt: Date.now() } : n
        ),
      }));
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (nb) scheduleNotebookSave(nb, get, set);
    },

    deleteNotebook: (notebookId) => {
      const targetNb = get().notebooks.find((n) => n.id === notebookId);
      const remaining = get().notebooks.filter((n) => n.id !== notebookId);
      const activeId =
        get().activeNotebookId === notebookId ? (remaining[0]?.id ?? null) : get().activeNotebookId;
      const activeNb = remaining.find((n) => n.id === activeId);

      // Cancel any pending debounced/idle save for the deleted notebook
      const timer = saveTimers.get(notebookId);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        saveTimers.delete(notebookId);
      }
      const idleHandle = saveIdleHandles.get(notebookId);
      if (idleHandle !== undefined) {
        if (typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(idleHandle);
        }
        saveIdleHandles.delete(notebookId);
      }

      set((s) => {
        const nextHistory = { ...s.historyByNotebook };
        delete nextHistory[notebookId];
        return {
          notebooks: remaining,
          openTabIds: s.openTabIds.filter((id) => id !== notebookId),
          splitNotebookId: s.splitNotebookId === notebookId ? null : s.splitNotebookId,
          activeNotebookId: activeId,
          activePageId: activeNb?.pages[0]?.id ?? null,
          selection: null,
          historyByNotebook: nextHistory,
        };
      });
      void deleteNotebookFromDB(notebookId);
      recordNotebookTombstone(notebookId);
      if (targetNb) {
        const stillUsed = collectReferencedAssetIds(remaining);
        const orphaned = collectNotebookAssetIds(targetNb).filter((id) => !stillUsed.has(id));
        if (orphaned.length > 0) {
          void deleteAssetsBatch(orphaned);
        }
      }
      if (activeId) void setMeta('activeNotebookId', activeId);
    },

    addTagToNotebook: (notebookId, tag) => {
      const clean = tag.trim().replace(/^#/, '');
      if (!clean) return;
      set((s) => ({
        notebooks: s.notebooks.map((n) =>
          n.id === notebookId && !n.tags.includes(clean)
            ? { ...n, tags: [...n.tags, clean], updatedAt: Date.now() }
            : n
        ),
      }));
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (nb) scheduleNotebookSave(nb, get, set);
    },

    removeTagFromNotebook: (notebookId, tag) => {
      set((s) => ({
        notebooks: s.notebooks.map((n) =>
          n.id === notebookId
            ? { ...n, tags: n.tags.filter((t) => t !== tag), updatedAt: Date.now() }
            : n
        ),
      }));
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (nb) scheduleNotebookSave(nb, get, set);
    },

    createFolder: (name, color = '#2563eb', parentId = null) => {
      const clean = name.trim();
      if (!clean) return;
      const validParentId =
        parentId && get().folders.some((f) => f.id === parentId) ? parentId : null;
      const folder: Folder = {
        id: `folder-${crypto.randomUUID()}`,
        name: clean,
        color,
        parentId: validParentId,
        createdAt: Date.now(),
      };
      set((s) => ({ folders: [...s.folders, folder] }));
      void saveFolder(folder);
    },

    renameFolder: (folderId, name) => {
      const clean = name.trim();
      if (!clean) return;
      set((s) => ({
        folders: s.folders.map((f) => (f.id === folderId ? { ...f, name: clean } : f)),
      }));
      const updated = get().folders.find((f) => f.id === folderId);
      if (updated) void saveFolder(updated);
    },

    moveFolder: (folderId, newParentId) => {
      const folders = get().folders;
      const target = folders.find((f) => f.id === folderId);
      if (!target) return;
      const validParentId =
        newParentId && folders.some((f) => f.id === newParentId) ? newParentId : null;
      if ((target.parentId ?? null) === validParentId) return;
      if (wouldCreateFolderCycle(folderId, validParentId, folders)) return;
      set((s) => ({
        folders: s.folders.map((f) =>
          f.id === folderId ? { ...f, parentId: validParentId } : f
        ),
      }));
      const updated = get().folders.find((f) => f.id === folderId);
      if (updated) void saveFolder(updated);
    },

    deleteFolder: (folderId) => {
      const target = get().folders.find((f) => f.id === folderId);
      const fallbackParentId = target?.parentId ?? null;
      const affectedNotebookIds = new Set(
        get()
          .notebooks.filter((n) => n.folderId === folderId)
          .map((n) => n.id)
      );
      const affectedChildFolderIds = new Set(
        get()
          .folders.filter((f) => f.parentId === folderId)
          .map((f) => f.id)
      );
      set((s) => ({
        folders: s.folders
          .filter((f) => f.id !== folderId)
          .map((f) => (f.parentId === folderId ? { ...f, parentId: fallbackParentId } : f)),
        notebooks: s.notebooks.map((n) =>
          n.folderId === folderId ? { ...n, folderId: fallbackParentId } : n
        ),
      }));
      void deleteFolderFromDB(folderId);
      get()
        .folders.filter((f) => affectedChildFolderIds.has(f.id))
        .forEach((f) => void saveFolder(f));
      get()
        .notebooks.filter((n) => affectedNotebookIds.has(n.id))
        .forEach((n) => scheduleNotebookSave(n, get, set));
    },

    setActivePage: (pageId) => set({ activePageId: pageId }),

    addPage: (afterPageId, template) => {
      let createdId: string | null = null;
      mutateActiveNotebookPages((pages, nb) => {
        const refPage = pages.find((p) => p.id === afterPageId) ?? pages[pages.length - 1];
        const dim = PAGE_DIMENSIONS[nb.defaultPageSize];
        const tpl = template ?? refPage?.template ?? nb.defaultTemplate;
        const newPage: Page = {
          id: `page-${crypto.randomUUID()}`,
          width: refPage?.width ?? dim.width,
          height: refPage?.height ?? dim.height,
          template: tpl,
          lineSpacing: refPage?.lineSpacing ?? (tpl === 'ruled' || tpl === 'cornell' ? 32 : 28),
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        };
        createdId = newPage.id;
        if (!afterPageId) return [...pages, newPage];
        const idx = pages.findIndex((p) => p.id === afterPageId);
        if (idx === -1) return [...pages, newPage];
        const next = [...pages];
        next.splice(idx + 1, 0, newPage);
        return next;
      });
      if (createdId) set({ activePageId: createdId });
      return createdId;
    },

    addPageBefore: (beforePageId, template) => {
      let createdId: string | null = null;
      mutateActiveNotebookPages((pages, nb) => {
        const refPage = pages.find((p) => p.id === beforePageId) ?? pages[0];
        const dim = PAGE_DIMENSIONS[nb.defaultPageSize];
        const tpl = template ?? refPage?.template ?? nb.defaultTemplate;
        const newPage: Page = {
          id: `page-${crypto.randomUUID()}`,
          width: refPage?.width ?? dim.width,
          height: refPage?.height ?? dim.height,
          template: tpl,
          lineSpacing: refPage?.lineSpacing ?? (tpl === 'ruled' || tpl === 'cornell' ? 32 : 28),
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        };
        createdId = newPage.id;
        const idx = pages.findIndex((p) => p.id === beforePageId);
        if (idx === -1) return [newPage, ...pages];
        const next = [...pages];
        next.splice(idx, 0, newPage);
        return next;
      });
      if (createdId) set({ activePageId: createdId });
      return createdId;
    },

    autoAppendLastPage: () => {
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      if (!nb || nb.pages.length === 0) return;
      const last = nb.pages[nb.pages.length - 1];
      // Avoid appending if last page is already empty
      if (
        last.strokes.length === 0 &&
        last.textBlocks.length === 0 &&
        last.imageBlocks.length === 0
      ) {
        return;
      }
      const newPageId = get().addPage(last.id, last.template);
      if (newPageId) {
        get().showToast(translate(get().language, 'toast.autoPageAdded'));
      }
    },

    duplicatePage: (pageId) => {
      mutateActiveNotebookPages((pages) => {
        const idx = pages.findIndex((p) => p.id === pageId);
        if (idx === -1) return null;
        const copy: Page = {
          ...clonePages([pages[idx]])[0],
          id: `page-${crypto.randomUUID()}`,
        };
        const next = [...pages];
        next.splice(idx + 1, 0, copy);
        return next;
      });
    },

    deletePage: (pageId) => {
      let nextActive: string | null = get().activePageId;
      mutateActiveNotebookPages((pages) => {
        if (pages.length <= 1) return null;
        const idx = pages.findIndex((p) => p.id === pageId);
        const filtered = pages.filter((p) => p.id !== pageId);
        if (nextActive === pageId) {
          nextActive = filtered[Math.min(idx, filtered.length - 1)]?.id ?? filtered[0]?.id ?? null;
        }
        return filtered;
      });
      set((s) => ({
        activePageId: nextActive,
        selection: s.selection?.pageId === pageId ? null : s.selection,
      }));
    },

    togglePageBookmark: (pageId) => {
      let marked = false;
      mutateActiveNotebookPages((pages) =>
        pages.map((p) => {
          if (p.id !== pageId) return p;
          marked = !p.bookmarked;
          return { ...p, bookmarked: marked };
        })
      );
      get().showToast(
        translate(get().language, marked ? 'toast.pageBookmarked' : 'toast.pageUnbookmarked')
      );
    },

    setPageBookmarkTitle: (pageId, title) => {
      const cleaned = title.trim();
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId
            ? {
                ...p,
                bookmarked: cleaned ? true : p.bookmarked,
                bookmarkTitle: cleaned || undefined,
              }
            : p
        )
      );
    },

    expandInfinitePage: (pageId, minWidth, minHeight) => {
      mutateActiveNotebookPages(
        (pages, nb) => {
          if (nb.defaultPageSize !== 'infinite') return null;
          let changed = false;
          const next = pages.map((p) => {
            if (p.id !== pageId) return p;
            const nextW = Math.min(
              INFINITE_MAX_WIDTH,
              Math.max(p.width, Math.ceil(minWidth / INFINITE_STEP) * INFINITE_STEP)
            );
            const nextH = Math.min(
              INFINITE_MAX_HEIGHT,
              Math.max(p.height, Math.ceil(minHeight / INFINITE_STEP) * INFINITE_STEP)
            );
            if (nextW === p.width && nextH === p.height) return p;
            changed = true;
            return { ...p, width: nextW, height: nextH };
          });
          return changed ? next : null;
        },
        false
      );
    },

    expandInfinitePageBounds: (pageId, box) => {
      let result = { padLeft: 0, padTop: 0 };
      mutateActiveNotebookPages(
        (pages, nb) => {
          if (nb.defaultPageSize !== 'infinite') return null;
          let changed = false;
          const next = pages.map((p) => {
            if (p.id !== pageId) return p;
            const exp = computeInfiniteExpansion(p.width, p.height, box);
            if (!exp) return p;
            changed = true;
            result = { padLeft: exp.padLeft, padTop: exp.padTop };
            const shifted = shiftPageContent(p, exp.padLeft, exp.padTop);
            return { ...shifted, width: exp.nextWidth, height: exp.nextHeight };
          });
          return changed ? next : null;
        },
        false
      );
      if (result.padLeft > 0 || result.padTop > 0) {
        const sel = get().selection;
        if (sel && sel.pageId === pageId) {
          set({
            selection: {
              ...sel,
              bbox: {
                minX: sel.bbox.minX + result.padLeft,
                minY: sel.bbox.minY + result.padTop,
                maxX: sel.bbox.maxX + result.padLeft,
                maxY: sel.bbox.maxY + result.padTop,
              },
            },
          });
        }
      }
      return result;
    },

    addAudioRecording: (pageId, recording) => {
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId
            ? { ...p, audioRecordings: [...(p.audioRecordings ?? []), recording] }
            : p
        )
      );
      get().showToast(translate(get().language, 'toast.audioSaved', { name: recording.name }));
    },

    deleteAudioRecording: (pageId, recordingId) => {
      mutateActiveNotebookPages((pages) =>
        pages.map((p) => {
          if (p.id !== pageId) return p;
          return {
            ...p,
            audioRecordings: (p.audioRecordings ?? []).filter((r) => r.id !== recordingId),
          };
        })
      );
      // Keep the IndexedDB audio blob intact while this deletion remains undoable;
      // unreferenced blobs are cleaned up by pruneOrphanAssets on next startup.
      get().showToast(translate(get().language, 'toast.audioDeleted'));
    },

    reorderPage: (pageId, toIndex) => {
      mutateActiveNotebookPages((pages) => {
        const fromIndex = pages.findIndex((p) => p.id === pageId);
        if (fromIndex === -1 || toIndex < 0 || toIndex >= pages.length || fromIndex === toIndex) {
          return null;
        }
        const next = [...pages];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        return next;
      });
    },

    setPageTemplate: (pageId, template) => {
      mutateActiveNotebookPages((pages) =>
        pages.map((p) => {
          if (p.id !== pageId) return p;
          const isRuledScale = (t: PaperTemplate) => t === 'ruled' || t === 'cornell';
          const isGridScale = (t: PaperTemplate) => t === 'grid' || t === 'dot';
          let nextSpacing: number;
          if (template === 'blank') {
            nextSpacing = p.lineSpacing;
          } else if (p.template === 'blank') {
            nextSpacing = getSpacingForTemplate(template, 'medium');
          } else if (
            (isRuledScale(p.template) && isRuledScale(template)) ||
            (isGridScale(p.template) && isGridScale(template))
          ) {
            nextSpacing = clampLineSpacing(p.lineSpacing || getSpacingForTemplate(template, 'medium'));
          } else {
            const exact = findExactSpacingPreset(p.template, p.lineSpacing);
            if (exact) {
              nextSpacing = getSpacingForTemplate(template, exact);
            } else {
              const ratio = isGridScale(template) ? 28 / 32 : 32 / 28;
              nextSpacing = clampLineSpacing(Math.round((p.lineSpacing || 28) * ratio));
            }
          }
          return {
            ...p,
            template,
            lineSpacing: nextSpacing,
          };
        })
      );
    },

    setPageLineSpacing: (pageId, lineSpacing, recordHistory = true) => {
      const clamped = clampLineSpacing(lineSpacing);
      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) => (p.id === pageId ? { ...p, lineSpacing: clamped } : p)),
        recordHistory
      );
    },

    addStroke: (pageId, stroke) => {
      mutateActiveNotebookPages((pages) =>
        pages.map((p) => (p.id === pageId ? { ...p, strokes: [...p.strokes, stroke] } : p))
      );
    },

    addStrokes: (pageId, strokes) => {
      if (strokes.length === 0) return;
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId ? { ...p, strokes: [...p.strokes, ...strokes] } : p
        )
      );
    },

    insertStamp: (pageId, kind, cx, cy) => {
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === pageId);
      if (!page) return;
      const color = get().toolConfigs.ballpoint.color;
      const strokes = createStampStrokes(
        kind,
        cx ?? page.width / 2,
        cy ?? page.height / 2,
        color
      );
      mutateActiveNotebookPages((pages) =>
        pages.map((p) => (p.id === pageId ? { ...p, strokes: [...p.strokes, ...strokes] } : p))
      );
      get().showToast(translate(get().language, 'toast.stampInserted'));
    },

    eraseStrokesByIds: (pageId, strokeIds, recordHistory = true) => {
      if (strokeIds.length === 0) return;
      const idSet = new Set(strokeIds);
      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) =>
            p.id === pageId
              ? { ...p, strokes: p.strokes.filter((s) => !idSet.has(s.id)) }
              : p
          ),
        recordHistory
      );
    },

    eraseStrokesAtPoints: (
      pageId,
      points,
      radius = 12,
      mode = 'stroke',
      recordHistory = true
    ) => {
      if (points.length === 0) return false;
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === pageId);
      if (!page) return false;

      if (mode === 'partial') {
        let didSplitOrErase = false;
        const nextStrokes: Stroke[] = [];
        for (const s of page.strokes) {
          const split = splitStrokeByEraser(s, points, radius);
          if (split === null) {
            nextStrokes.push(s);
          } else {
            didSplitOrErase = true;
            nextStrokes.push(...split);
          }
        }
        if (!didSplitOrErase) return false;
        mutateActiveNotebookPages(
          (pages) =>
            pages.map((p) => (p.id === pageId ? { ...p, strokes: nextStrokes } : p)),
          recordHistory
        );
        return true;
      }

      let pMinX = Infinity;
      let pMinY = Infinity;
      let pMaxX = -Infinity;
      let pMaxY = -Infinity;
      for (const pt of points) {
        if (pt.x < pMinX) pMinX = pt.x;
        if (pt.y < pMinY) pMinY = pt.y;
        if (pt.x > pMaxX) pMaxX = pt.x;
        if (pt.y > pMaxY) pMaxY = pt.y;
      }

      const onlyHighlighter = mode === 'highlighter';
      const hitIds: string[] = [];
      for (const s of page.strokes) {
        if (onlyHighlighter && s.tool !== 'highlighter') continue;
        const pad = radius + s.size * 0.6;
        if (
          s.bbox.maxX < pMinX - pad ||
          s.bbox.minX > pMaxX + pad ||
          s.bbox.maxY < pMinY - pad ||
          s.bbox.minY > pMaxY + pad
        ) {
          continue;
        }
        for (const pt of points) {
          if (hitTestStroke(s, pt.x, pt.y, radius)) {
            hitIds.push(s.id);
            break;
          }
        }
      }

      if (hitIds.length === 0) return false;
      get().eraseStrokesByIds(pageId, hitIds, recordHistory);
      return true;
    },

    eraseStrokesAtPoint: (
      pageId,
      x,
      y,
      radius = 12,
      mode = 'stroke',
      recordHistory = true
    ) => get().eraseStrokesAtPoints(pageId, [{ x, y }], radius, mode, recordHistory),

    setSelection: (selection) => set({ selection }),
    clearSelection: () => set({ selection: null }),

    moveSelection: (dx, dy, recordHistory = true) => {
      const sel = get().selection;
      if (!sel) return;
      mutateActiveNotebookPages((pages) => {
        return pages.map((p) => {
          if (p.id !== sel.pageId) return p;
          const sSet = new Set(sel.strokeIds);
          const tSet = new Set(sel.textIds);
          const iSet = new Set(sel.imageIds);

          const strokes = p.strokes.map((s) => {
            if (!sSet.has(s.id)) return s;
            const points = s.points.map((pt) => ({ ...pt, x: pt.x + dx, y: pt.y + dy }));
            const shape = s.shape
              ? {
                  ...s.shape,
                  points: s.shape.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })),
                  cx: s.shape.cx !== undefined ? s.shape.cx + dx : undefined,
                  cy: s.shape.cy !== undefined ? s.shape.cy + dy : undefined,
                }
              : undefined;
            return {
              ...s,
              points,
              shape,
              bbox: {
                minX: s.bbox.minX + dx,
                minY: s.bbox.minY + dy,
                maxX: s.bbox.maxX + dx,
                maxY: s.bbox.maxY + dy,
              },
            };
          });

          const textBlocks = p.textBlocks.map((tb) =>
            tSet.has(tb.id) ? { ...tb, x: tb.x + dx, y: tb.y + dy } : tb
          );
          const imageBlocks = p.imageBlocks.map((ib) =>
            iSet.has(ib.id) ? { ...ib, x: ib.x + dx, y: ib.y + dy } : ib
          );
          return { ...p, strokes, textBlocks, imageBlocks };
        });
      }, recordHistory);

      set({
        selection: {
          ...sel,
          bbox: {
            minX: sel.bbox.minX + dx,
            minY: sel.bbox.minY + dy,
            maxX: sel.bbox.maxX + dx,
            maxY: sel.bbox.maxY + dy,
          },
        },
      });
    },

    scaleSelection: (scaleX, scaleY, anchorX, anchorY, recordHistory = true) => {
      const sel = get().selection;
      if (!sel) return;
      let nextBBox: BBox | null = null;
      mutateActiveNotebookPages((pages) => {
        return pages.map((p) => {
          if (p.id !== sel.pageId) return p;
          const sSet = new Set(sel.strokeIds);
          const tSet = new Set(sel.textIds);
          const iSet = new Set(sel.imageIds);

          const tx = (v: number) => anchorX + (v - anchorX) * scaleX;
          const ty = (v: number) => anchorY + (v - anchorY) * scaleY;

          const strokes = p.strokes.map((s) => {
            if (!sSet.has(s.id)) return s;
            const points = s.points.map((pt) => ({ ...pt, x: tx(pt.x), y: ty(pt.y) }));
            const shape = s.shape
              ? {
                  ...s.shape,
                  points: s.shape.points.map((pt) => ({ x: tx(pt.x), y: ty(pt.y) })),
                  cx: s.shape.cx !== undefined ? tx(s.shape.cx) : undefined,
                  cy: s.shape.cy !== undefined ? ty(s.shape.cy) : undefined,
                  rx: s.shape.rx !== undefined ? Math.max(4, s.shape.rx * Math.abs(scaleX)) : undefined,
                  ry: s.shape.ry !== undefined ? Math.max(4, s.shape.ry * Math.abs(scaleY)) : undefined,
                }
              : undefined;
            const bbox = shape ? computeShapeBBox(shape, 10) : computeBBox(points, 8);
            return { ...s, points, shape, bbox };
          });

          const textBlocks = p.textBlocks.map((tb) =>
            tSet.has(tb.id)
              ? {
                  ...tb,
                  x: tx(tb.x),
                  y: ty(tb.y),
                  width: Math.max(120, tb.width * Math.abs(scaleX)),
                  height: Math.max(50, tb.height * Math.abs(scaleY)),
                }
              : tb
          );

          const imageBlocks = p.imageBlocks.map((ib) =>
            iSet.has(ib.id)
              ? {
                  ...ib,
                  x: tx(ib.x),
                  y: ty(ib.y),
                  width: Math.max(48, ib.width * Math.abs(scaleX)),
                  height: Math.max(48, ib.height * Math.abs(scaleY)),
                }
              : ib
          );

          const updatedPage = { ...p, strokes, textBlocks, imageBlocks };
          nextBBox = computeUnionBBox(updatedPage, sel.strokeIds, sel.textIds, sel.imageIds);
          return updatedPage;
        });
      }, recordHistory);

      if (nextBBox) {
        set({ selection: { ...sel, bbox: nextBBox } });
      }
    },

    recolorSelection: (color) => {
      const sel = get().selection;
      if (!sel) return;
      const sSet = new Set(sel.strokeIds);
      const tSet = new Set(sel.textIds);
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id !== sel.pageId
            ? p
            : {
                ...p,
                strokes: p.strokes.map((s) => (sSet.has(s.id) ? { ...s, color } : s)),
                textBlocks: p.textBlocks.map((tb) => (tSet.has(tb.id) ? { ...tb, color } : tb)),
              }
        )
      );
    },

    resizeSelectionStrokes: (deltaSize) => {
      const sel = get().selection;
      if (!sel) return;
      const sSet = new Set(sel.strokeIds);
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id !== sel.pageId
            ? p
            : {
                ...p,
                strokes: p.strokes.map((s) =>
                  sSet.has(s.id)
                    ? { ...s, size: Math.max(1.2, Math.min(24, s.size + deltaSize)) }
                    : s
                ),
              }
        )
      );
    },

    duplicateSelection: () => {
      const sel = get().selection;
      if (!sel) return;
      const newStrokeIds: string[] = [];
      const newTextIds: string[] = [];
      const newImageIds: string[] = [];
      let newBBox: BBox | null = null;
      const offset = 24;

      mutateActiveNotebookPages((pages) =>
        pages.map((p) => {
          if (p.id !== sel.pageId) return p;
          const dupStrokes: Stroke[] = p.strokes
            .filter((s) => sel.strokeIds.includes(s.id))
            .map((s) => {
              const id = `stroke-${crypto.randomUUID()}`;
              newStrokeIds.push(id);
              return {
                ...s,
                id,
                points: s.points.map((pt) => ({ ...pt, x: pt.x + offset, y: pt.y + offset })),
                shape: s.shape
                  ? {
                      ...s.shape,
                      points: s.shape.points.map((pt) => ({ x: pt.x + offset, y: pt.y + offset })),
                      cx: s.shape.cx !== undefined ? s.shape.cx + offset : undefined,
                      cy: s.shape.cy !== undefined ? s.shape.cy + offset : undefined,
                    }
                  : undefined,
                bbox: {
                  minX: s.bbox.minX + offset,
                  minY: s.bbox.minY + offset,
                  maxX: s.bbox.maxX + offset,
                  maxY: s.bbox.maxY + offset,
                },
              };
            });

          const dupTexts: TextBlock[] = p.textBlocks
            .filter((tb) => sel.textIds.includes(tb.id))
            .map((tb) => {
              const id = `txt-${crypto.randomUUID()}`;
              newTextIds.push(id);
              return { ...tb, id, x: tb.x + offset, y: tb.y + offset };
            });

          const dupImages: ImageBlock[] = p.imageBlocks
            .filter((ib) => sel.imageIds.includes(ib.id))
            .map((ib) => {
              const id = `ib-${crypto.randomUUID()}`;
              newImageIds.push(id);
              return { ...ib, id, x: ib.x + offset, y: ib.y + offset };
            });

          const updatedPage = {
            ...p,
            strokes: [...p.strokes, ...dupStrokes],
            textBlocks: [...p.textBlocks, ...dupTexts],
            imageBlocks: [...p.imageBlocks, ...dupImages],
          };
          newBBox = computeUnionBBox(updatedPage, newStrokeIds, newTextIds, newImageIds);
          return updatedPage;
        })
      );

      if (newBBox && (newStrokeIds.length > 0 || newTextIds.length > 0 || newImageIds.length > 0)) {
        set({
          selection: {
            pageId: sel.pageId,
            strokeIds: newStrokeIds,
            textIds: newTextIds,
            imageIds: newImageIds,
            bbox: newBBox,
          },
        });
      }
    },

    deleteSelection: () => {
      const sel = get().selection;
      if (!sel) return;
      const sSet = new Set(sel.strokeIds);
      const tSet = new Set(sel.textIds);
      const iSet = new Set(sel.imageIds);
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id !== sel.pageId
            ? p
            : {
                ...p,
                strokes: p.strokes.filter((s) => !sSet.has(s.id)),
                textBlocks: p.textBlocks.filter((tb) => !tSet.has(tb.id)),
                imageBlocks: p.imageBlocks.filter((ib) => !iSet.has(ib.id)),
              }
        )
      );
      set({ selection: null });
    },

    copySelection: () => {
      const sel = get().selection;
      if (!sel) return;
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === sel.pageId);
      if (!page) return;
      const strokes = structuredClone(page.strokes.filter((s) => sel.strokeIds.includes(s.id)));
      const textBlocks = structuredClone(page.textBlocks.filter((t) => sel.textIds.includes(t.id)));
      const imageBlocks = structuredClone(
        page.imageBlocks.filter((ib) => sel.imageIds.includes(ib.id))
      );
      const copiedAt = Date.now();
      set({ clipboard: { strokes, textBlocks, imageBlocks, copiedAt, markerSynced: false } });

      // Clear stale OS clipboard image so internal Ctrl+C -> Ctrl+V pastes this selection reliably
      if (
        strokes.length + textBlocks.length > 0 &&
        typeof navigator !== 'undefined' &&
        navigator.clipboard?.writeText
      ) {
        void navigator.clipboard
          .writeText(`inkfolio:selection:${copiedAt}`)
          .then(() => {
            set((s) =>
              s.clipboard && s.clipboard.copiedAt === copiedAt
                ? { clipboard: { ...s.clipboard, markerSynced: true } }
                : s
            );
          })
          .catch(() => {});
      }

      get().showToast(translate(get().language, 'toast.selectionCopied'));
    },

    pasteClipboard: (targetPageId, anchor) => {
      const clip = get().clipboard;
      if (
        !clip ||
        (clip.strokes.length === 0 && clip.textBlocks.length === 0 && clip.imageBlocks.length === 0)
      ) {
        return;
      }
      const pageId = targetPageId ?? get().activePageId;
      if (!pageId) return;
      const newStrokeIds: string[] = [];
      const newTextIds: string[] = [];
      const newImageIds: string[] = [];
      let newBBox: BBox | null = null;

      let srcMinX = Infinity;
      let srcMinY = Infinity;
      for (const s of clip.strokes) {
        srcMinX = Math.min(srcMinX, s.bbox.minX);
        srcMinY = Math.min(srcMinY, s.bbox.minY);
      }
      for (const tb of clip.textBlocks) {
        srcMinX = Math.min(srcMinX, tb.x);
        srcMinY = Math.min(srcMinY, tb.y);
      }
      for (const ib of clip.imageBlocks) {
        srcMinX = Math.min(srcMinX, ib.x);
        srcMinY = Math.min(srcMinY, ib.y);
      }

      const dx = anchor && Number.isFinite(srcMinX) ? Math.max(-srcMinX, anchor.x - srcMinX) : 28;
      const dy = anchor && Number.isFinite(srcMinY) ? Math.max(-srcMinY, anchor.y - srcMinY) : 28;

      mutateActiveNotebookPages((pages) =>
        pages.map((p) => {
          if (p.id !== pageId) return p;
          const pastedStrokes = clip.strokes.map((s) => {
            const id = `stroke-${crypto.randomUUID()}`;
            newStrokeIds.push(id);
            return {
              ...s,
              id,
              points: s.points.map((pt) => ({ ...pt, x: pt.x + dx, y: pt.y + dy })),
              shape: s.shape
                ? {
                    ...s.shape,
                    points: s.shape.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })),
                    cx: s.shape.cx !== undefined ? s.shape.cx + dx : undefined,
                    cy: s.shape.cy !== undefined ? s.shape.cy + dy : undefined,
                  }
                : undefined,
              bbox: {
                minX: s.bbox.minX + dx,
                minY: s.bbox.minY + dy,
                maxX: s.bbox.maxX + dx,
                maxY: s.bbox.maxY + dy,
              },
            };
          });
          const pastedTexts = clip.textBlocks.map((tb) => {
            const id = `txt-${crypto.randomUUID()}`;
            newTextIds.push(id);
            return { ...tb, id, x: tb.x + dx, y: tb.y + dy };
          });
          const pastedImages = clip.imageBlocks.map((ib) => {
            const id = `ib-${crypto.randomUUID()}`;
            newImageIds.push(id);
            return { ...ib, id, x: ib.x + dx, y: ib.y + dy };
          });
          const updated = {
            ...p,
            strokes: [...p.strokes, ...pastedStrokes],
            textBlocks: [...p.textBlocks, ...pastedTexts],
            imageBlocks: [...p.imageBlocks, ...pastedImages],
          };
          newBBox = computeUnionBBox(updated, newStrokeIds, newTextIds, newImageIds);
          return updated;
        })
      );

      if (newBBox) {
        set({
          activeTool: 'lasso',
          selection: {
            pageId,
            strokeIds: newStrokeIds,
            textIds: newTextIds,
            imageIds: newImageIds,
            bbox: newBBox,
          },
        });
        const pastedBox: BBox = newBBox;
        const activeNb = get().notebooks.find((n) => n.id === get().activeNotebookId);
        const pastedPage = activeNb?.pages.find((p) => p.id === pageId);
        if (
          activeNb?.defaultPageSize === 'infinite' &&
          pastedPage &&
          (pastedBox.maxX >= pastedPage.width - INFINITE_EDGE_MARGIN ||
            pastedBox.maxY >= pastedPage.height - INFINITE_BOTTOM_MARGIN)
        ) {
          get().expandInfinitePage(
            pageId,
            pastedBox.maxX + INFINITE_EXPAND_PAD,
            pastedBox.maxY + INFINITE_BOTTOM_PAD
          );
        }
      }
    },

    selectImageBlock: (pageId, imageId) => {
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === pageId);
      const img = page?.imageBlocks.find((ib) => ib.id === imageId);
      if (!img) return;
      set({
        activePageId: pageId,
        selection: {
          pageId,
          strokeIds: [],
          textIds: [],
          imageIds: [img.id],
          bbox: {
            minX: img.x,
            minY: img.y,
            maxX: img.x + img.width,
            maxY: img.y + img.height,
          },
        },
      });
    },

    copyImageBlock: async (pageId, imageId) => {
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === pageId);
      const img = page?.imageBlocks.find((ib) => ib.id === imageId);
      if (!img) return;
      const cloned = structuredClone(img);
      const copiedAt = Date.now();
      set({
        clipboard: { strokes: [], textBlocks: [], imageBlocks: [cloned], copiedAt, markerSynced: false },
      });

      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard?.write &&
        typeof ClipboardItem !== 'undefined'
      ) {
        try {
          const asset = await getAsset(img.assetId);
          if (asset?.blob && asset.blob.type.startsWith('image/')) {
            const mime = asset.blob.type === 'image/png' ? 'image/png' : asset.blob.type;
            await navigator.clipboard.write([new ClipboardItem({ [mime]: asset.blob })]);
          }
        } catch {
          // Fallback silently when OS clipboard image write is restricted
        }
      }
      get().showToast(translate(get().language, 'toast.imageCopied'));
    },

    addSpaceAt: (pageId, splitY, deltaY = 120, opts) => {
      const recordHistory = opts?.recordHistory ?? true;
      const silent = opts?.silent ?? false;
      const targetIds = opts?.targetIds;

      mutateActiveNotebookPages((pages) =>
        pages.map((p) => {
          if (p.id !== pageId) return p;

          const shouldMoveStroke = (s: Stroke) =>
            targetIds ? targetIds.strokeIds.has(s.id) : s.bbox.minY >= splitY - 4;
          const shouldMoveText = (tb: TextBlock) =>
            targetIds ? targetIds.textIds.has(tb.id) : tb.y >= splitY - 4;
          const shouldMoveImage = (ib: ImageBlock) =>
            targetIds ? targetIds.imageIds.has(ib.id) : ib.y >= splitY - 4;

          let minMovedY = Infinity;
          for (const s of p.strokes) {
            if (shouldMoveStroke(s)) minMovedY = Math.min(minMovedY, s.bbox.minY);
          }
          for (const tb of p.textBlocks) {
            if (shouldMoveText(tb)) minMovedY = Math.min(minMovedY, tb.y);
          }
          for (const ib of p.imageBlocks) {
            if (shouldMoveImage(ib)) minMovedY = Math.min(minMovedY, ib.y);
          }

          const effectiveDelta =
            deltaY < 0 && Number.isFinite(minMovedY)
              ? Math.max(deltaY, 12 - minMovedY)
              : deltaY;
          if (Math.abs(effectiveDelta) < 0.01) return p;

          let maxContentY = p.height;
          const strokes = p.strokes.map((s) => {
            if (!shouldMoveStroke(s)) {
              maxContentY = Math.max(maxContentY, s.bbox.maxY);
              return s;
            }
            const nextBBox = {
              ...s.bbox,
              minY: s.bbox.minY + effectiveDelta,
              maxY: s.bbox.maxY + effectiveDelta,
            };
            maxContentY = Math.max(maxContentY, nextBBox.maxY + 40);
            return {
              ...s,
              points: s.points.map((pt) => ({ ...pt, y: pt.y + effectiveDelta })),
              shape: s.shape
                ? {
                    ...s.shape,
                    points: s.shape.points.map((pt) => ({ x: pt.x, y: pt.y + effectiveDelta })),
                    cy: s.shape.cy !== undefined ? s.shape.cy + effectiveDelta : undefined,
                  }
                : undefined,
              bbox: nextBBox,
            };
          });
          const textBlocks = p.textBlocks.map((tb) => {
            if (!shouldMoveText(tb)) {
              maxContentY = Math.max(maxContentY, tb.y + tb.height);
              return tb;
            }
            const ny = tb.y + effectiveDelta;
            maxContentY = Math.max(maxContentY, ny + tb.height + 40);
            return { ...tb, y: ny };
          });
          const imageBlocks = p.imageBlocks.map((ib) => {
            if (!shouldMoveImage(ib)) {
              maxContentY = Math.max(maxContentY, ib.y + ib.height);
              return ib;
            }
            const ny = ib.y + effectiveDelta;
            maxContentY = Math.max(maxContentY, ny + ib.height + 40);
            return { ...ib, y: ny };
          });
          return {
            ...p,
            height: Math.min(2800, Math.max(p.height, Math.ceil(maxContentY))),
            strokes,
            textBlocks,
            imageBlocks,
          };
        }), recordHistory
      );
      set({ selection: null });
      if (!silent) {
        get().showToast(translate(get().language, 'toast.spaceInserted'));
      }
    },

    splitPageAt: (pageId, splitY) => {
      let createdPageId: string | null = null;
      mutateActiveNotebookPages((pages, nb) => {
        const idx = pages.findIndex((p) => p.id === pageId);
        if (idx === -1) return null;
        const src = pages[idx];
        const baseHeight = PAGE_DIMENSIONS[nb.defaultPageSize].height;

        const keptStrokes: Stroke[] = [];
        const rawMovedStrokes: Stroke[] = [];
        for (const s of src.strokes) {
          const cy = (s.bbox.minY + s.bbox.maxY) / 2;
          if (cy < splitY) keptStrokes.push(s);
          else rawMovedStrokes.push(s);
        }

        const keptTexts: TextBlock[] = [];
        const rawMovedTexts: TextBlock[] = [];
        for (const tb of src.textBlocks) {
          if (tb.y + tb.height / 2 < splitY) keptTexts.push(tb);
          else rawMovedTexts.push(tb);
        }

        const keptImages: ImageBlock[] = [];
        const rawMovedImages: ImageBlock[] = [];
        for (const ib of src.imageBlocks) {
          if (ib.y + ib.height / 2 < splitY) keptImages.push(ib);
          else rawMovedImages.push(ib);
        }

        let minMovedY = Infinity;
        for (const s of rawMovedStrokes) minMovedY = Math.min(minMovedY, s.bbox.minY);
        for (const tb of rawMovedTexts) minMovedY = Math.min(minMovedY, tb.y);
        for (const ib of rawMovedImages) minMovedY = Math.min(minMovedY, ib.y);

        const shiftUp = Number.isFinite(minMovedY) ? minMovedY - 48 : 0;

        let maxMovedBottom = 0;
        const movedStrokes: Stroke[] = rawMovedStrokes.map((s) => {
          const nextBBox = {
            ...s.bbox,
            minY: s.bbox.minY - shiftUp,
            maxY: s.bbox.maxY - shiftUp,
          };
          maxMovedBottom = Math.max(maxMovedBottom, nextBBox.maxY);
          return {
            ...s,
            points: s.points.map((pt) => ({ ...pt, y: pt.y - shiftUp })),
            shape: s.shape
              ? {
                  ...s.shape,
                  points: s.shape.points.map((pt) => ({ x: pt.x, y: pt.y - shiftUp })),
                  cy: s.shape.cy !== undefined ? s.shape.cy - shiftUp : undefined,
                }
              : undefined,
            bbox: nextBBox,
          };
        });
        const movedTexts: TextBlock[] = rawMovedTexts.map((tb) => {
          const ny = tb.y - shiftUp;
          maxMovedBottom = Math.max(maxMovedBottom, ny + tb.height);
          return { ...tb, y: ny };
        });
        const movedImages: ImageBlock[] = rawMovedImages.map((ib) => {
          const ny = ib.y - shiftUp;
          maxMovedBottom = Math.max(maxMovedBottom, ny + ib.height);
          return { ...ib, y: ny };
        });

        let maxKeptBottom = 0;
        for (const s of keptStrokes) maxKeptBottom = Math.max(maxKeptBottom, s.bbox.maxY);
        for (const tb of keptTexts) maxKeptBottom = Math.max(maxKeptBottom, tb.y + tb.height);
        for (const ib of keptImages) maxKeptBottom = Math.max(maxKeptBottom, ib.y + ib.height);

        const updatedSrc: Page = {
          ...src,
          height: Math.min(2800, Math.max(baseHeight, Math.ceil(maxKeptBottom + 60))),
          strokes: keptStrokes,
          textBlocks: keptTexts,
          imageBlocks: keptImages,
        };

        createdPageId = `page-${crypto.randomUUID()}`;
        const newPage: Page = {
          id: createdPageId,
          width: src.width,
          height: Math.min(2800, Math.max(baseHeight, Math.ceil(maxMovedBottom + 60))),
          template: src.template,
          lineSpacing: src.lineSpacing,
          strokes: movedStrokes,
          textBlocks: movedTexts,
          imageBlocks: movedImages,
        };

        const next = [...pages];
        next.splice(idx, 1, updatedSrc, newPage);
        return next;
      });

      if (createdPageId) {
        set({ selection: null });
        get().showToast(translate(get().language, 'toast.pageSplit'));
      }
      return createdPageId;
    },

    clearPage: (pageId) => {
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId
            ? { ...p, strokes: [], textBlocks: [], imageBlocks: [], tapeBlocks: [] }
            : p
        )
      );
      set((s) => ({ selection: s.selection?.pageId === pageId ? null : s.selection }));
      get().showToast(translate(get().language, 'toast.pageCleared'));
    },

    addTextBlock: (pageId, block) => {
      const id = `txt-${crypto.randomUUID()}`;
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId ? { ...p, textBlocks: [...p.textBlocks, { ...block, id }] } : p
        )
      );
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === pageId);
      if (nb?.defaultPageSize === 'infinite' && page) {
        const right = block.x + block.width;
        const bottom = block.y + block.height;
        if (
          right >= page.width - INFINITE_EDGE_MARGIN ||
          bottom >= page.height - INFINITE_BOTTOM_MARGIN
        ) {
          get().expandInfinitePage(pageId, right + INFINITE_EXPAND_PAD, bottom + INFINITE_BOTTOM_PAD);
        }
      }
      return id;
    },

    updateTextBlock: (pageId, blockId, patch, recordHistory = true) => {
      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) =>
            p.id === pageId
              ? {
                  ...p,
                  textBlocks: p.textBlocks.map((tb) => (tb.id === blockId ? { ...tb, ...patch } : tb)),
                }
              : p
          ),
        recordHistory
      );
      if (
        patch.x !== undefined ||
        patch.y !== undefined ||
        patch.width !== undefined ||
        patch.height !== undefined
      ) {
        const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
        const page = nb?.pages.find((p) => p.id === pageId);
        const updated = page?.textBlocks.find((tb) => tb.id === blockId);
        if (nb?.defaultPageSize === 'infinite' && page && updated) {
          const right = updated.x + updated.width;
          const bottom = updated.y + updated.height;
          if (
            right >= page.width - INFINITE_EDGE_MARGIN ||
            bottom >= page.height - INFINITE_BOTTOM_MARGIN
          ) {
            get().expandInfinitePage(
              pageId,
              right + INFINITE_EXPAND_PAD,
              bottom + INFINITE_BOTTOM_PAD
            );
          }
        }
      }
    },

    deleteTextBlock: (pageId, blockId) => {
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId
            ? { ...p, textBlocks: p.textBlocks.filter((tb) => tb.id !== blockId) }
            : p
        )
      );
    },

    addImageFromFile: async (pageId, file, x = 80, y = 120) => {
      const assetId = `img-${crypto.randomUUID()}`;
      await saveAsset({
        id: assetId,
        mimeType: file.type || 'image/png',
        name: file.name,
        blob: file,
        createdAt: Date.now(),
      });

      const dims = await new Promise<{ w: number; h: number }>((resolve) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          URL.revokeObjectURL(url);
          resolve(fitImageDimensions(img.naturalWidth, img.naturalHeight));
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          resolve({ w: 280, h: 200 });
        };
        img.src = url;
      });

      const block: ImageBlock = {
        id: `ib-${crypto.randomUUID()}`,
        assetId,
        x,
        y,
        width: dims.w,
        height: dims.h,
      };
      mutateActiveNotebookPages((pages) =>
        pages.map((p) => (p.id === pageId ? { ...p, imageBlocks: [...p.imageBlocks, block] } : p))
      );
      set({
        selection: {
          pageId,
          strokeIds: [],
          textIds: [],
          imageIds: [block.id],
          bbox: {
            minX: block.x,
            minY: block.y,
            maxX: block.x + block.width,
            maxY: block.y + block.height,
          },
        },
      });
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === pageId);
      if (nb?.defaultPageSize === 'infinite' && page) {
        const right = block.x + block.width;
        const bottom = block.y + block.height;
        if (
          right >= page.width - INFINITE_EDGE_MARGIN ||
          bottom >= page.height - INFINITE_BOTTOM_MARGIN
        ) {
          get().expandInfinitePage(pageId, right + INFINITE_EXPAND_PAD, bottom + INFINITE_BOTTOM_PAD);
        }
      }
      get().showToast(translate(get().language, 'toast.imageInserted'));
    },

    updateImageBlock: (pageId, blockId, patch, recordHistory = true) => {
      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) =>
            p.id === pageId
              ? {
                  ...p,
                  imageBlocks: p.imageBlocks.map((ib) =>
                    ib.id === blockId ? { ...ib, ...patch } : ib
                  ),
                }
              : p
          ),
        recordHistory
      );
      if (
        patch.x !== undefined ||
        patch.y !== undefined ||
        patch.width !== undefined ||
        patch.height !== undefined
      ) {
        const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
        const page = nb?.pages.find((p) => p.id === pageId);
        const updated = page?.imageBlocks.find((ib) => ib.id === blockId);
        if (nb?.defaultPageSize === 'infinite' && page && updated) {
          const right = updated.x + updated.width;
          const bottom = updated.y + updated.height;
          if (
            right >= page.width - INFINITE_EDGE_MARGIN ||
            bottom >= page.height - INFINITE_BOTTOM_MARGIN
          ) {
            get().expandInfinitePage(
              pageId,
              right + INFINITE_EXPAND_PAD,
              bottom + INFINITE_BOTTOM_PAD
            );
          }
        }
      }
    },

    deleteImageBlock: (pageId, blockId) => {
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId
            ? { ...p, imageBlocks: p.imageBlocks.filter((ib) => ib.id !== blockId) }
            : p
        )
      );
    },

    importPdfIntoNewNotebook: async (file) => {
      const lang = get().language;
      get().showToast(translate(lang, 'toast.pdfReading'));
      const { importPdfFile } = await import('../engine/pdfImport');
      const { pages, title } = await importPdfFile(file);
      const now = Date.now();
      const nb: Notebook = {
        id: `nb-${crypto.randomUUID()}`,
        title,
        folderId: null,
        tags: ['pdf'],
        coverColor: '#dc2626',
        defaultTemplate: 'blank',
        defaultPageSize: 'a4',
        starred: false,
        createdAt: now,
        updatedAt: now,
        pages,
      };
      set((s) => ({
        notebooks: [nb, ...s.notebooks],
        activeNotebookId: nb.id,
        activePageId: nb.pages[0]?.id ?? null,
        selection: null,
      }));
      await saveNotebook(nb);
      scheduleNotebookSave(nb, get, set);
      await setMeta('activeNotebookId', nb.id);
      get().showToast(translate(get().language, 'toast.pdfImported', { count: pages.length }));
    },

    appendPdfToCurrentNotebook: async (file) => {
      if (!get().activeNotebookId) {
        await get().importPdfIntoNewNotebook(file);
        return;
      }
      const lang = get().language;
      get().showToast(translate(lang, 'toast.pdfAppending'));
      const { importPdfFile } = await import('../engine/pdfImport');
      const { pages } = await importPdfFile(file);
      mutateActiveNotebookPages((existing) => [...existing, ...pages]);
      if (pages[0]) set({ activePageId: pages[0].id });
      get().showToast(translate(get().language, 'toast.pdfAppended', { count: pages.length }));
    },

    importJsonBackup: async (file) => {
      const rawNb = await importNotebookBackupJSON(file);
      const nb: Notebook = {
        ...rawNb,
        updatedAt: Math.max(rawNb.updatedAt, Date.now()),
      };
      clearNotebookTombstone(nb.id);
      set((s) => {
        const exists = s.notebooks.some((n) => n.id === nb.id);
        const notebooks = exists
          ? s.notebooks.map((n) => (n.id === nb.id ? nb : n))
          : [nb, ...s.notebooks];
        return {
          notebooks,
          activeNotebookId: nb.id,
          activePageId: nb.pages[0]?.id ?? null,
        };
      });
      await saveNotebook(nb);
      scheduleNotebookSave(nb, get, set);
      get().showToast(translate(get().language, 'toast.notebookImported', { title: nb.title }));
    },

    importExternalFile: async (file) => {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.pdf')) {
        await get().importPdfIntoNewNotebook(file);
        return;
      }

      const addOrFocusNotebook = async (nb: Notebook) => {
        clearNotebookTombstone(nb.id);
        set((s) => {
          const exists = s.notebooks.some((n) => n.id === nb.id);
          const notebooks = exists
            ? s.notebooks.map((n) => (n.id === nb.id ? nb : n))
            : [nb, ...s.notebooks];
          return {
            notebooks,
            activeNotebookId: nb.id,
            activePageId: nb.pages[0]?.id ?? null,
            selection: null,
          };
        });
        await saveNotebook(nb);
        scheduleNotebookSave(nb, get, set);
        await setMeta('activeNotebookId', nb.id);
      };

      if (lower.endsWith('.ink')) {
        if (file.size > 150 * 1024 * 1024) {
          throw new Error(translate(get().language, 'toast.inkTooLargeWeb'));
        }
        get().showToast(
          translate(get().language, 'toast.importingFormat', { format: 'MS Journal', name: file.name })
        );
        const buf = new Uint8Array(await file.arrayBuffer());
        const { importMsJournalInkBuffer } = await import('../engine/formats/msJournalInk');
        const nb = await importMsJournalInkBuffer(buf, file.name);
        await addOrFocusNotebook(nb);
        const totalStrokes = nb.pages.reduce((acc, p) => acc + p.strokes.length, 0);
        get().showToast(
          translate(get().language, 'toast.importedFormatPagesStrokes', {
            format: 'MS Journal',
            title: nb.title,
            pages: nb.pages.length,
            strokes: totalStrokes,
          })
        );
        return;
      }

      if (lower.endsWith('.xopp') || lower.endsWith('.xoj')) {
        const buf = new Uint8Array(await file.arrayBuffer());
        const { importXoppBuffer } = await import('../engine/formats/xournalpp');
        const nb = await importXoppBuffer(buf, file.name);
        await addOrFocusNotebook(nb);
        get().showToast(
          translate(get().language, 'toast.importedFormatPages', {
            format: 'Xournal++',
            title: nb.title,
            pages: nb.pages.length,
          })
        );
        return;
      }

      if (lower.endsWith('.excalidraw')) {
        const { importExcalidrawJson } = await import('../engine/formats/excalidraw');
        const nb = importExcalidrawJson(await file.text(), file.name);
        await addOrFocusNotebook(nb);
        get().showToast(
          translate(get().language, 'toast.importedFormatTitle', {
            format: 'Excalidraw',
            title: nb.title,
          })
        );
        return;
      }

      if (lower.endsWith('.inkml')) {
        const { importInkMLString } = await import('../engine/formats/inkml');
        const nb = importInkMLString(await file.text(), file.name);
        await addOrFocusNotebook(nb);
        get().showToast(
          translate(get().language, 'toast.importedFormatTitle', {
            format: 'InkML',
            title: nb.title,
          })
        );
        return;
      }

      if (lower.endsWith('.note')) {
        get().showToast(
          translate(get().language, 'toast.importingFormat', { format: 'Notability', name: file.name })
        );
        const buf = new Uint8Array(await file.arrayBuffer());
        const { importNotabilityNoteBuffer } = await import('../engine/formats/notability');
        const nb = importNotabilityNoteBuffer(buf, file.name);
        await addOrFocusNotebook(nb);
        const totalStrokes = nb.pages.reduce((acc, p) => acc + p.strokes.length, 0);
        get().showToast(
          translate(get().language, 'toast.importedFormatPagesStrokes', {
            format: 'Notability',
            title: nb.title,
            pages: nb.pages.length,
            strokes: totalStrokes,
          })
        );
        return;
      }

      if (lower.endsWith('.goodnotes')) {
        get().showToast(
          translate(get().language, 'toast.importingFormat', { format: 'GoodNotes', name: file.name })
        );
        const buf = new Uint8Array(await file.arrayBuffer());
        const { importGoodNotesBuffer } = await import('../engine/formats/goodnotes');
        const nb = importGoodNotesBuffer(buf, file.name);
        await addOrFocusNotebook(nb);
        const totalStrokes = nb.pages.reduce((acc, p) => acc + p.strokes.length, 0);
        get().showToast(
          translate(get().language, 'toast.importedFormatPagesStrokes', {
            format: 'GoodNotes',
            title: nb.title,
            pages: nb.pages.length,
            strokes: totalStrokes,
          })
        );
        return;
      }

      if (lower.endsWith('.sdocx')) {
        get().showToast(
          translate(get().language, 'toast.importingFormat', { format: 'Samsung Notes', name: file.name })
        );
        const buf = new Uint8Array(await file.arrayBuffer());
        const { importSamsungNotesBuffer } = await import('../engine/formats/samsungNotes');
        const nb = importSamsungNotesBuffer(buf, file.name);
        await addOrFocusNotebook(nb);
        const totalStrokes = nb.pages.reduce((acc, p) => acc + p.strokes.length, 0);
        get().showToast(
          translate(get().language, 'toast.importedFormatPagesStrokes', {
            format: 'Samsung Notes',
            title: nb.title,
            pages: nb.pages.length,
            strokes: totalStrokes,
          })
        );
        return;
      }

      if (lower.endsWith('.canvas')) {
        const { importObsidianCanvasJson } = await import('../engine/formats/obsidianCanvas');
        const nb = importObsidianCanvasJson(await file.text(), file.name);
        await addOrFocusNotebook(nb);
        const count = (nb.pages[0]?.textBlocks.length ?? 0) + (nb.pages[0]?.strokes.length ?? 0);
        get().showToast(
          translate(get().language, 'toast.importedFormatItems', {
            format: 'Obsidian Canvas',
            title: nb.title,
            count,
          })
        );
        return;
      }

      if (lower.endsWith('.svg')) {
        const { importSvgString } = await import('../engine/formats/svgImport');
        const nb = importSvgString(await file.text(), file.name);
        await addOrFocusNotebook(nb);
        const totalStrokes = nb.pages.reduce((acc, p) => acc + p.strokes.length, 0);
        get().showToast(
          translate(get().language, 'toast.importedFormatVector', {
            format: 'SVG',
            title: nb.title,
            count: totalStrokes,
          })
        );
        return;
      }

      if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
        const { importMarkdownString } = await import('../engine/formats/markdownImport');
        const nb = importMarkdownString(await file.text(), file.name);
        await addOrFocusNotebook(nb);
        get().showToast(
          translate(get().language, 'toast.importedFormatPages', {
            format: 'Markdown',
            title: nb.title,
            pages: nb.pages.length,
          })
        );
        return;
      }

      if (lower.endsWith('.json')) {
        const text = await file.text();
        try {
          const obj = JSON.parse(text) as { type?: string };
          if (obj.type === 'excalidraw') {
            const { importExcalidrawJson } = await import('../engine/formats/excalidraw');
            const nb = importExcalidrawJson(text, file.name);
            await addOrFocusNotebook(nb);
            get().showToast(
              translate(get().language, 'toast.importedFormatTitle', {
                format: 'Excalidraw',
                title: nb.title,
              })
            );
            return;
          }
        } catch {
          // Let importJsonBackup raise clear error if invalid JSON
        }
        await get().importJsonBackup(file);
        return;
      }

      get().showToast(translate(get().language, 'toast.unsupportedFormat', { name: file.name }));
    },

    importExternalFiles: async (files) => {
      if (files.length === 0) return;
      if (files.length === 1) {
        try {
          await get().importExternalFile(files[0]);
        } catch (err) {
          get().showToast(
            translate(get().language, 'toast.importError', {
              name: files[0].name,
              message: (err as Error).message,
            })
          );
        }
        return;
      }

      let success = 0;
      for (const f of files) {
        try {
          await get().importExternalFile(f);
          success++;
        } catch {
          // Continue importing remaining files
        }
      }
      get().showToast(
        translate(get().language, 'toast.importBatchDone', { success, total: files.length })
      );
    },

    importExternalPath: async (filePath) => {
      const name = filePath.split(/[/\\]/).pop() || 'so-tay';
      const lower = name.toLowerCase();
      if (lower.endsWith('.ink')) {
        get().showToast(
          translate(get().language, 'toast.importingFormat', { format: 'SQLite', name })
        );
        const { importMsJournalInkFromTauriPath } = await import('../engine/formats/msJournalInk');
        const { notebook, omittedRasters } = await importMsJournalInkFromTauriPath(filePath);
        set((s) => ({
          notebooks: [notebook, ...s.notebooks],
          activeNotebookId: notebook.id,
          activePageId: notebook.pages[0]?.id ?? null,
          selection: null,
        }));
        await saveNotebook(notebook);
        scheduleNotebookSave(notebook, get, set);
        await setMeta('activeNotebookId', notebook.id);
        const totalStrokes = notebook.pages.reduce((acc, p) => acc + p.strokes.length, 0);
        const lang = get().language;
        const warn =
          omittedRasters > 0
            ? translate(lang, 'toast.importedOmittedRasters', { count: omittedRasters })
            : '';
        get().showToast(
          translate(lang, 'toast.importedFormatPagesStrokes', {
            format: 'MS Journal',
            title: notebook.title,
            pages: notebook.pages.length,
            strokes: totalStrokes,
          }) + warn
        );
        return;
      }

      const { invoke } = await import('@tauri-apps/api/core');
      const rawBytes = await invoke<number[]>('read_local_file_bytes', { path: filePath });
      const file = new File([new Uint8Array(rawBytes)], name);
      await get().importExternalFile(file);
    },

    importExternalPaths: async (paths) => {
      if (paths.length === 0) return;
      if (paths.length === 1) {
        try {
          await get().importExternalPath(paths[0]);
        } catch (err) {
          const name = paths[0].split(/[/\\]/).pop() || paths[0];
          get().showToast(
            translate(get().language, 'toast.importError', {
              name,
              message: (err as Error).message,
            })
          );
        }
        return;
      }
      let success = 0;
      for (const p of paths) {
        try {
          await get().importExternalPath(p);
          success++;
        } catch {
          // Continue remaining paths
        }
      }
      get().showToast(
        translate(get().language, 'toast.importBatchDone', { success, total: paths.length })
      );
    },

    connectLocalSyncFolder: async () => {
      try {
        let useLocalServer = get().localServerSyncAvailable;
        if (!useLocalServer) {
          const probe = await getLocalServerSyncStatus();
          useLocalServer = probe.available;
          if (useLocalServer) {
            set({ localServerSyncAvailable: true });
          }
        }

        if (useLocalServer) {
          const picked = await pickFolderViaLocalServer();
          if (picked.cancelled || !picked.syncDir) return;

          set({ syncDirPath: picked.syncDir, syncStatus: 'syncing' });

          const existingMap = new Map(get().notebooks.map((n) => [n.id, n]));
          const imported = await importNotebooksViaLocalServer(existingMap);
          if (imported.length > 0) {
            const importedMap = new Map(imported.map((n) => [n.id, n]));
            set((s) => {
              const merged = s.notebooks.map((n) => importedMap.get(n.id) ?? n);
              for (const n of imported) {
                if (!existingMap.has(n.id)) merged.unshift(n);
              }
              return { notebooks: merged.sort((a, b) => b.updatedAt - a.updatedAt) };
            });
          }

          for (const nb of get().notebooks) {
            await syncNotebookViaLocalServer(nb, get().folders);
          }

          set({ syncStatus: 'synced' });
          const folderName = picked.syncDir.split(/[\\/]/).filter(Boolean).pop() || picked.syncDir;
          get().showToast(translate(get().language, 'toast.folderLinked', { name: folderName }));
          return;
        }

        if (!isDirectoryPickerSupported()) {
          get().showToast(translate(get().language, 'toast.folderUnsupported'));
          return;
        }

        const dir = await pickSyncFolder();
        set({ syncDirHandle: dir, syncStatus: 'syncing' });

        const existingMap = new Map(get().notebooks.map((n) => [n.id, n]));
        const imported = await importNotebooksFromFolder(dir, existingMap);

        if (imported.length > 0) {
          const importedMap = new Map(imported.map((n) => [n.id, n]));
          set((s) => {
            const merged = s.notebooks.map((n) => importedMap.get(n.id) ?? n);
            for (const n of imported) {
              if (!existingMap.has(n.id)) merged.unshift(n);
            }
            return { notebooks: merged };
          });
        }

        const active = get().notebooks.find((n) => n.id === get().activeNotebookId);
        if (active) {
          await syncNotebookToFolder(dir, active, get().folders);
        }
        set({ syncStatus: 'synced' });
        get().showToast(translate(get().language, 'toast.folderConnected'));
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        set({ syncStatus: 'error' });
        get().showToast(translate(get().language, 'toast.folderConnectError'));
      }
    },

    snapshotHistory: () => {
      const state = get();
      const nb = state.notebooks.find((n) => n.id === state.activeNotebookId);
      if (!nb) return;
      const stack = state.historyByNotebook[nb.id] ?? { past: [], future: [] };
      const past = [...stack.past, nb.pages].slice(-MAX_HISTORY);
      set({
        historyByNotebook: {
          ...state.historyByNotebook,
          [nb.id]: { past, future: [] },
        },
      });
    },

    undo: () => {
      const state = get();
      const nbId = state.activeNotebookId;
      if (!nbId) return;
      const stack = state.historyByNotebook[nbId];
      if (!stack || stack.past.length === 0) return;

      const nb = state.notebooks.find((n) => n.id === nbId);
      if (!nb) return;

      const previousPages = stack.past[stack.past.length - 1];
      const nextPast = stack.past.slice(0, -1);
      const nextFuture = [nb.pages, ...stack.future].slice(0, MAX_HISTORY);

      const updatedNb: Notebook = {
        ...nb,
        pages: previousPages,
        updatedAt: Date.now(),
      };

      set({
        notebooks: state.notebooks.map((n) => (n.id === nbId ? updatedNb : n)),
        historyByNotebook: {
          ...state.historyByNotebook,
          [nbId]: { past: nextPast, future: nextFuture },
        },
        selection: null,
        ...(state.toast?.action ? { toast: null } : {}),
      });
      scheduleNotebookSave(updatedNb, get, set);
    },

    redo: () => {
      const state = get();
      const nbId = state.activeNotebookId;
      if (!nbId) return;
      const stack = state.historyByNotebook[nbId];
      if (!stack || stack.future.length === 0) return;

      const nb = state.notebooks.find((n) => n.id === nbId);
      if (!nb) return;

      const restoredPages = stack.future[0];
      const nextFuture = stack.future.slice(1);
      const nextPast = [...stack.past, nb.pages].slice(-MAX_HISTORY);

      const updatedNb: Notebook = {
        ...nb,
        pages: restoredPages,
        updatedAt: Date.now(),
      };

      set({
        notebooks: state.notebooks.map((n) => (n.id === nbId ? updatedNb : n)),
        historyByNotebook: {
          ...state.historyByNotebook,
          [nbId]: { past: nextPast, future: nextFuture },
        },
        selection: null,
        ...(state.toast?.action ? { toast: null } : {}),
      });
      scheduleNotebookSave(updatedNb, get, set);
    },
  };
});
