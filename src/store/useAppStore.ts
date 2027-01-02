import { create } from 'zustand';
import { getTheme, resolveSystemTheme, type ThemeId } from '../engine/themes';
import { clampZoom } from '../engine/zoom';
import { MAX_CUSTOM_PAPER_TEMPLATES } from '../engine/customPaperTemplate';
import { createCustomStampFromStrokes, MAX_CUSTOM_STAMPS } from '../engine/stamps';
import {
  ZOOM_BOX_DEFAULT_HEIGHT,
  ZOOM_BOX_DEFAULT_WIDTH,
  clampZoomBoxRect,
} from '../engine/zoomBox';
import {
  LANGUAGE_STORAGE_KEY,
  detectInitialLanguage,
  getLocaleCode,
  isSupportedLanguage,
  loadLocale,
  translate,
  type Language,
  type TranslationKey,
} from '../i18n/translations';
import {
  deleteNotebookFromDB,
  getAllFolders,
  getAllNotebooks,
  getMeta,
  pruneOrphanAssets,
  saveFolder,
  saveNotebook,
  setMeta,
} from '../storage/db';
import {
  getLocalServerSyncStatus,
  importNotebooksViaLocalServer,
  loadLocalTombstones,
  recordNotebookTombstone,
} from '../storage/localSync';
import { createSeedData } from '../storage/seed';
import type {
  ActiveTool,
  CustomPaperTemplate,
  CustomStamp,
  EraserMode,
  Notebook,
  Page,
  PenPreset,
  PenTool,
  ScratchOutSensitivity,
  ToolConfig,
} from '../types/note';
import { createFolderAndNotebookActions } from './folderAndNotebookActions';
import { createImportActions } from './importActions';
import { createPageAndContentActions } from './pageAndContentActions';
import {
  bindSaveSchedulerStore,
  flushPendingNotebookSaves,
  isPointerDrawingActive,
  scheduleNotebookSave,
  setPointerDrawingActive,
} from './saveScheduler';
import { createSelectionActions } from './selectionActions';
import {
  DEFAULT_PEN_PRESETS,
  DEFAULT_RULER_STATE,
  DEFAULT_TOOL_CONFIGS,
  MAX_HISTORY,
  pruneHistoryMap,
  collectReferencedAssetIds,
  fitImageDimensions,
  reconcileSelectionWithPage,
} from './storeHelpers';
import type { AppState, ToastAction, ToastItem } from './storeTypes';

export type { AppState, ToastAction, ToastItem };
export {
  fitImageDimensions,
  flushPendingNotebookSaves,
  isPointerDrawingActive,
  setPointerDrawingActive,
};

let toastTimer: number | null = null;
let toastSeq = 1;
let initInFlight: Promise<void> | null = null;

export const useAppStore = create<AppState>((set, get) => {
  bindSaveSchedulerStore(get, set);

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
      nextHistory = pruneHistoryMap(state.historyByNotebook, nb.id, { past, future: [] });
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
    lastPenTool: 'ballpoint',
    shapePreset: 'rectangle',
    shapeDashed: false,
    shapeFilled: false,
    toolConfigs: DEFAULT_TOOL_CONFIGS,
    penPresets: DEFAULT_PEN_PRESETS,
    customStamps: [],
    customPaperTemplates: [],
    ruler: DEFAULT_RULER_STATE,
    zoomBox: {
      visible: false,
      x: 56,
      y: 120,
      width: ZOOM_BOX_DEFAULT_WIDTH,
      height: ZOOM_BOX_DEFAULT_HEIGHT,
      marginX: 56,
      autoAdvance: true,
    },
    eraserMode: 'stroke',
    eraserSize: 14,
    palmRejection: true,
    pressureEnabled: true,
    scratchOutEnabled: true,
    scratchOutSensitivity: 'balanced',
    instantLassoEnabled: true,
    holdToShapeEnabled: true,
    zoom: 1,
    themeId: 'light',
    followSystemTheme: false,
    colorblindSafePalette: false,
    language: detectInitialLanguage(),
    darkMode: false,
    focusMode: false,
    zenMode: false,
    alwaysOnTop: false,
    stylusDetected: false,
    tapeColor: '#f59e0b',
    audioPlaybackTime: null,
    audioPlaybackRecordingId: null,
    audioReplayInkEnabled: true,
    activeAudioRecording: null,
    audioSeekRequest: null,

    sidebarOpen: typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
    searchOpen: false,
    searchInitialQuery: '',
    trashModalOpen: false,
    exportOpen: false,
    activeRecallOpen: false,
    newNotebookOpen: false,
    pageOverviewOpen: false,
    pdfOutlineOpen: false,
    webdavModalOpen: false,
    ocrModalOpen: false,
    helpModalOpen: false,
    collabModalOpen: false,
    collabInfo: null,
    remotePeers: [],
    onboardingOpen: false,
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
      toastTimer = window.setTimeout(
        () => {
          if (get().toast?.id === id) set({ toast: null });
        },
        action ? 4200 : 2400
      );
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
            savedScratchSens,
            savedInstantLasso,
            savedShape,
            savedPresets,
            savedCustomStamps,
            savedCustomPaperTemplates,
            savedActiveTool,
            savedToolConfigs,
            savedEraserMode,
            savedEraserSize,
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
            getMeta<ScratchOutSensitivity>('scratchOutSensitivity'),
            getMeta<boolean>('instantLassoEnabled'),
            getMeta<boolean>('holdToShapeEnabled'),
            getMeta<PenPreset[]>('penPresets'),
            getMeta<CustomStamp[]>('customStamps'),
            getMeta<CustomPaperTemplate[]>('customPaperTemplates'),
            getMeta<ActiveTool>('activeTool'),
            getMeta<Partial<Record<PenTool, Partial<ToolConfig>>>>('toolConfigs'),
            getMeta<EraserMode>('eraserMode'),
            getMeta<number>('eraserSize'),
            getAllFolders(),
            getAllNotebooks(),
            getMeta<string>('activeNotebookId'),
            getLocalServerSyncStatus(),
          ]);

          const language: Language = isSupportedLanguage(savedLanguage)
            ? savedLanguage
            : detectInitialLanguage();
          await loadLocale(language).catch(() => undefined);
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
              const imported = await importNotebooksViaLocalServer(
                existingMap,
                loadLocalTombstones()
              );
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

          const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
          const nowMs = Date.now();
          const expiredTrash = notebooks.filter(
            (n) => typeof n.trashedAt === 'number' && nowMs - n.trashedAt > TRASH_RETENTION_MS
          );
          if (expiredTrash.length > 0) {
            const expiredSet = new Set(expiredTrash.map((n) => n.id));
            notebooks = notebooks.filter((n) => !expiredSet.has(n.id));
            for (const exp of expiredTrash) {
              void deleteNotebookFromDB(exp.id);
              recordNotebookTombstone(exp.id);
            }
          }

          const activeNb =
            notebooks.find((n) => n.id === savedActiveId && !n.trashedAt) ??
            notebooks.find((n) => !n.trashedAt) ??
            null;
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
            'snip',
            'text',
            'laser',
            'tape',
            'shape',
          ];
          const restoredTool: ActiveTool =
            savedActiveTool && validTools.includes(savedActiveTool) ? savedActiveTool : 'ballpoint';
          const restoredLastPenTool: PenTool =
            restoredTool === 'ballpoint' ||
            restoredTool === 'fountain' ||
            restoredTool === 'pencil' ||
            restoredTool === 'highlighter'
              ? restoredTool
              : 'ballpoint';

          const restoredToolConfigs: Record<PenTool, ToolConfig> = {
            ballpoint: { ...DEFAULT_TOOL_CONFIGS.ballpoint, ...savedToolConfigs?.ballpoint },
            fountain: { ...DEFAULT_TOOL_CONFIGS.fountain, ...savedToolConfigs?.fountain },
            pencil: { ...DEFAULT_TOOL_CONFIGS.pencil, ...savedToolConfigs?.pencil },
            highlighter: { ...DEFAULT_TOOL_CONFIGS.highlighter, ...savedToolConfigs?.highlighter },
          };

          const validEraserModes: EraserMode[] = ['stroke', 'partial', 'highlighter'];
          const restoredEraserMode: EraserMode =
            savedEraserMode && validEraserModes.includes(savedEraserMode)
              ? savedEraserMode
              : 'stroke';
          const restoredEraserSize =
            typeof savedEraserSize === 'number' && Number.isFinite(savedEraserSize)
              ? Math.max(4, Math.min(40, Math.round(savedEraserSize)))
              : 14;

          let shouldShowOnboarding = false;
          try {
            shouldShowOnboarding =
              typeof localStorage !== 'undefined' &&
              localStorage.getItem('inkfolio:onboarding_done') !== '1';
          } catch {
            // Ignore storage failures in restricted contexts
          }

          if (typeof indexedDB !== 'undefined') {
            await pruneOrphanAssets(collectReferencedAssetIds(notebooks)).catch(() => {});
          }

          set({
            initialized: true,
            onboardingOpen: shouldShowOnboarding,
            folders,
            notebooks,
            activeNotebookId: activeNb?.id ?? null,
            activePageId: activeNb?.pages[0]?.id ?? null,
            openTabIds: activeNb ? [activeNb.id] : [],
            activeTool: restoredTool,
            lastPenTool: restoredLastPenTool,
            toolConfigs: restoredToolConfigs,
            eraserMode: restoredEraserMode,
            eraserSize: restoredEraserSize,
            themeId,
            followSystemTheme,
            colorblindSafePalette,
            language,
            darkMode: dark,
            palmRejection: savedPalm ?? true,
            pressureEnabled: savedPressure ?? true,
            scratchOutEnabled: savedScratch ?? true,
            scratchOutSensitivity:
              savedScratchSens === 'strict' ||
              savedScratchSens === 'balanced' ||
              savedScratchSens === 'sensitive'
                ? savedScratchSens
                : 'balanced',
            instantLassoEnabled: savedInstantLasso ?? true,
            holdToShapeEnabled: savedShape ?? true,
            penPresets:
              savedPresets && savedPresets.length > 0 ? savedPresets : DEFAULT_PEN_PRESETS,
            customStamps: Array.isArray(savedCustomStamps) ? savedCustomStamps : [],
            customPaperTemplates: Array.isArray(savedCustomPaperTemplates)
              ? savedCustomPaperTemplates
              : [],
            localServerSyncAvailable: serverSync.available,
            syncDirPath: serverSync.syncDir,
            syncStatus: serverSync.syncDir ? 'synced' : 'idle',
          });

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
      const isPen =
        tool === 'ballpoint' ||
        tool === 'fountain' ||
        tool === 'pencil' ||
        tool === 'highlighter';
      set((s) => ({
        activeTool: tool,
        lastPenTool: isPen ? tool : s.lastPenTool,
        selection: tool === 'lasso' ? s.selection : null,
      }));
      if (tool !== 'pan') {
        void setMeta('activeTool', tool);
      }
    },

    togglePenEraser: () => {
      const state = get();
      if (state.activeTool === 'eraser') {
        get().setActiveTool(state.lastPenTool);
      } else {
        get().setActiveTool('eraser');
      }
    },

    setShapePreset: (shapePreset) => set({ shapePreset }),
    toggleShapeDashed: () => set((s) => ({ shapeDashed: !s.shapeDashed })),
    toggleShapeFilled: () => set((s) => ({ shapeFilled: !s.shapeFilled })),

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
        lastPenTool: preset.tool,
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

    saveSelectionAsCustomStamp: (name) => {
      const state = get();
      const sel = state.selection;
      if (!sel || sel.strokeIds.length === 0) return null;
      const nb = state.notebooks.find((n) => n.id === state.activeNotebookId);
      const page = nb?.pages.find((p) => p.id === sel.pageId);
      if (!page) return null;
      const idSet = new Set(sel.strokeIds);
      const selectedStrokes = page.strokes.filter((s) => idSet.has(s.id));
      if (selectedStrokes.length === 0) return null;

      const resolvedName =
        name?.trim() ||
        translate(state.language, 'stamp.defaultName', { n: state.customStamps.length + 1 });
      const created = createCustomStampFromStrokes(selectedStrokes, resolvedName);
      if (!created) return null;

      const updated = [created, ...state.customStamps].slice(0, MAX_CUSTOM_STAMPS);
      set({ customStamps: updated });
      void setMeta('customStamps', updated);
      get().showToast(translate(state.language, 'toast.customStampSaved', { name: created.name }));
      return created;
    },

    deleteCustomStamp: (id) => {
      const updated = get().customStamps.filter((st) => st.id !== id);
      set({ customStamps: updated });
      void setMeta('customStamps', updated);
    },

    addCustomPaperTemplate: (template) => {
      const updated = [template, ...get().customPaperTemplates].slice(
        0,
        MAX_CUSTOM_PAPER_TEMPLATES
      );
      set({ customPaperTemplates: updated });
      void setMeta('customPaperTemplates', updated);
      get().showToast(
        translate(get().language, 'toast.customTemplateSaved', { name: template.name })
      );
    },

    deleteCustomPaperTemplate: (id) => {
      const updated = get().customPaperTemplates.filter((tpl) => tpl.id !== id);
      set({ customPaperTemplates: updated });
      void setMeta('customPaperTemplates', updated);
    },

    toggleRuler: (anchor) => {
      const nextVisible = !get().ruler.visible;
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const targetPageId = (nextVisible && anchor?.pageId) || get().activePageId;
      const page = nb?.pages.find((p) => p.id === targetPageId) ?? nb?.pages[0];
      const clampedX =
        nextVisible && page
          ? Math.max(80, Math.min(page.width - 80, anchor?.x ?? page.width / 2))
          : get().ruler.x;
      const clampedY =
        nextVisible && page
          ? Math.max(80, Math.min(page.height - 80, anchor?.y ?? get().ruler.y))
          : get().ruler.y;
      set((s) => ({
        ...(nextVisible && page ? { activePageId: page.id } : {}),
        ruler: {
          ...s.ruler,
          visible: nextVisible,
          x: clampedX,
          y: clampedY,
        },
      }));
    },

    updateRuler: (patch) =>
      set((s) => ({
        ruler: { ...s.ruler, ...patch },
      })),

    toggleZoomBox: (anchor) => {
      const prev = get().zoomBox;
      const nextVisible = !prev.visible;
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const targetPageId = (nextVisible && anchor?.pageId) || get().activePageId;
      const page = nb?.pages.find((p) => p.id === targetPageId) ?? nb?.pages[0];
      if (nextVisible && page) {
        const clamped = clampZoomBoxRect(
          {
            x: anchor ? anchor.x - prev.width / 2 : prev.x,
            y: anchor ? anchor.y - prev.height / 2 : prev.y,
            width: prev.width,
            height: prev.height,
          },
          page.width,
          page.height
        );
        set((s) => ({
          activePageId: page.id,
          zoomBox: {
            ...s.zoomBox,
            visible: true,
            ...clamped,
            marginX: clamped.x,
          },
        }));
      } else {
        set((s) => ({
          zoomBox: { ...s.zoomBox, visible: nextVisible },
        }));
      }
    },

    updateZoomBox: (patch) =>
      set((s) => ({
        zoomBox: { ...s.zoomBox, ...patch },
      })),

    setEraserMode: (mode) => {
      set({ eraserMode: mode });
      void setMeta('eraserMode', mode);
    },

    setEraserSize: (size) => {
      const clamped = Math.max(4, Math.min(40, Math.round(size)));
      set({ eraserSize: clamped });
      void setMeta('eraserSize', clamped);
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

    setScratchOutSensitivity: (level: ScratchOutSensitivity) => {
      set({ scratchOutSensitivity: level });
      void setMeta('scratchOutSensitivity', level);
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
      const applyDocMeta = () => {
        if (typeof document !== 'undefined') {
          document.documentElement.lang = getLocaleCode(language);
          document.title = translate(language, 'app.docTitle');
        }
      };
      applyDocMeta();
      void loadLocale(language)
        .then(() => {
          if (get().language === language) applyDocMeta();
        })
        .catch(() => undefined);
      void setMeta('language', language);
    },

    toggleDarkMode: () => {
      const next: ThemeId = get().darkMode ? 'light' : 'dark';
      get().setTheme(next);
    },

    setFocusMode: (enabled) => set({ focusMode: enabled }),
    setZenMode: (enabled) => set({ zenMode: enabled }),
    toggleZenMode: () => set((s) => ({ zenMode: !s.zenMode })),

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

    markStylusDetected: () => {
      if (!get().stylusDetected) {
        set({ stylusDetected: true });
      }
    },

    setSidebarOpen: (open) => set({ sidebarOpen: open }),
    setSearchOpen: (open, initialQuery) =>
      set({ searchOpen: open, searchInitialQuery: open ? (initialQuery ?? '') : '' }),
    setTrashModalOpen: (open) => set({ trashModalOpen: open }),
    setExportOpen: (open) => set({ exportOpen: open }),
    setActiveRecallOpen: (open) => set({ activeRecallOpen: open }),
    setNewNotebookOpen: (open) => set({ newNotebookOpen: open }),
    setPageOverviewOpen: (open) => set({ pageOverviewOpen: open }),
    setPdfOutlineOpen: (open) => set({ pdfOutlineOpen: open }),
    setWebdavModalOpen: (open) => set({ webdavModalOpen: open }),
    setOcrModalOpen: (open) => set({ ocrModalOpen: open }),
    setHelpModalOpen: (open) => set({ helpModalOpen: open }),
    setCollabModalOpen: (open) => set({ collabModalOpen: open }),
    setCollabInfo: (info) => set({ collabInfo: info }),
    setRemotePeers: (peers) => set({ remotePeers: peers }),
    applyCollabNotebookUpdate: (notebookId, pages, title, metaPatch) => {
      const state = get();
      const target = state.notebooks.find((n) => n.id === notebookId);
      if (!target) return;
      const updatedNb: Notebook = {
        ...target,
        ...(title ? { title } : {}),
        ...(metaPatch?.defaultTemplate ? { defaultTemplate: metaPatch.defaultTemplate } : {}),
        ...(metaPatch?.defaultPageSize ? { defaultPageSize: metaPatch.defaultPageSize } : {}),
        ...(metaPatch?.defaultLineSpacing !== undefined
          ? { defaultLineSpacing: metaPatch.defaultLineSpacing }
          : {}),
        pages,
        updatedAt: Date.now(),
      };
      const nextHistory = { ...state.historyByNotebook };
      delete nextHistory[notebookId];
      const activePageValid =
        state.activeNotebookId !== notebookId ||
        pages.some((p) => p.id === state.activePageId);
      const nextSelection =
        state.selection && state.activeNotebookId === notebookId
          ? reconcileSelectionWithPage(
              state.selection,
              pages.find((p) => p.id === state.selection?.pageId)
            )
          : state.selection;
      set({
        notebooks: state.notebooks.map((n) => (n.id === notebookId ? updatedNb : n)),
        historyByNotebook: nextHistory,
        ...(activePageValid ? {} : { activePageId: pages[0]?.id ?? null }),
        selection: nextSelection,
      });
      scheduleNotebookSave(updatedNb, get, set);
    },
    setOnboardingOpen: (open) => {
      if (!open) {
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem('inkfolio:onboarding_done', '1');
          }
        } catch {
          // Ignore storage failures
        }
      }
      set({ onboardingOpen: open });
    },

    ...createFolderAndNotebookActions(get, set, mutateActiveNotebookPages),
    ...createPageAndContentActions(get, set, mutateActiveNotebookPages),
    ...createSelectionActions(get, set, mutateActiveNotebookPages),
    ...createImportActions(get, set),

    snapshotHistory: () => {
      const state = get();
      const nb = state.notebooks.find((n) => n.id === state.activeNotebookId);
      if (!nb) return;
      const stack = state.historyByNotebook[nb.id] ?? { past: [], future: [] };
      const past = [...stack.past, nb.pages].slice(-MAX_HISTORY);
      set({
        historyByNotebook: pruneHistoryMap(state.historyByNotebook, nb.id, { past, future: [] }),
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
      const currentPageIdx = nb.pages.findIndex((p) => p.id === state.activePageId);
      const nextActivePageId =
        state.activePageId && previousPages.some((p) => p.id === state.activePageId)
          ? state.activePageId
          : (previousPages[Math.min(Math.max(0, currentPageIdx), previousPages.length - 1)]?.id ??
              previousPages[0]?.id ??
              null);

      set({
        notebooks: state.notebooks.map((n) => (n.id === nbId ? updatedNb : n)),
        historyByNotebook: {
          ...state.historyByNotebook,
          [nbId]: { past: nextPast, future: nextFuture },
        },
        activePageId: nextActivePageId,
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
      const currentPageIdx = nb.pages.findIndex((p) => p.id === state.activePageId);
      const nextActivePageId =
        state.activePageId && restoredPages.some((p) => p.id === state.activePageId)
          ? state.activePageId
          : (restoredPages[Math.min(Math.max(0, currentPageIdx), restoredPages.length - 1)]?.id ??
              restoredPages[0]?.id ??
              null);

      set({
        notebooks: state.notebooks.map((n) => (n.id === nbId ? updatedNb : n)),
        historyByNotebook: {
          ...state.historyByNotebook,
          [nbId]: { past: nextPast, future: nextFuture },
        },
        activePageId: nextActivePageId,
        selection: null,
        ...(state.toast?.action ? { toast: null } : {}),
      });
      scheduleNotebookSave(updatedNb, get, set);
    },
  };
});
