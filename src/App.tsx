import { lazy, Suspense, useCallback, useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  CornersIn,
  Plus,
} from '@phosphor-icons/react';
import { FloatingToolbar } from './components/FloatingToolbar';
import { PageCanvas } from './components/PageCanvas';
import { Sidebar } from './components/Sidebar';
import { TabBar } from './components/TabBar';
import { ToastHost } from './components/ToastHost';
import { TopBar } from './components/TopBar';
import {
  OCR_CONFIG_CHANGED_EVENT,
  OCR_CONFIG_STORAGE_KEY,
  computeStrokesFingerprint,
  getHandwritingStrokesForOcr,
  isOcrConfigReady,
  loadOcrConfig,
  renderStrokesToPngDataUrl,
  runHandwritingOcr,
} from './engine/handwritingOcr';
import { getTheme } from './engine/themes';
import { clampZoom, computeWheelZoom } from './engine/zoom';
import { parseCollabInviteLink } from './storage/collabCrypto';
import { computeNotebookContentHash, isTauriRuntime } from './storage/localSync';
import { checkForAppUpdate } from './storage/updater';
import { loadGitHubConfig, syncAllWithGitHub } from './storage/githubSync';
import { loadWebDavConfig, syncAllWithWebDav } from './storage/webdavSync';
import {
  flushPendingNotebookSaves,
  isPointerDrawingActive,
  useAppStore,
} from './store/useAppStore';
import { useT } from './i18n';

const ConflictDiffModal = lazy(() =>
  import('./components/ConflictDiffModal').then((m) => ({ default: m.ConflictDiffModal }))
);
const InfiniteCanvasHud = lazy(() => import('./components/InfiniteCanvasHud'));
const ExportModal = lazy(() =>
  import('./components/ExportModal').then((m) => ({ default: m.ExportModal }))
);
const NewNotebookModal = lazy(() =>
  import('./components/NewNotebookModal').then((m) => ({ default: m.NewNotebookModal }))
);
const OcrModal = lazy(() =>
  import('./components/OcrModal').then((m) => ({ default: m.OcrModal }))
);
const PageOverviewModal = lazy(() =>
  import('./components/PageOverviewModal').then((m) => ({ default: m.PageOverviewModal }))
);
const PdfOutlinePanel = lazy(() =>
  import('./components/PdfOutlinePanel').then((m) => ({ default: m.PdfOutlinePanel }))
);
const SearchModal = lazy(() =>
  import('./components/SearchModal').then((m) => ({ default: m.SearchModal }))
);
const SplitViewPane = lazy(() =>
  import('./components/SplitViewPane').then((m) => ({ default: m.SplitViewPane }))
);
const WebDavSyncModal = lazy(() =>
  import('./components/WebDavSyncModal').then((m) => ({ default: m.WebDavSyncModal }))
);
const HelpModal = lazy(() =>
  import('./components/HelpModal').then((m) => ({ default: m.HelpModal }))
);
const CollabModal = lazy(() =>
  import('./components/CollabModal').then((m) => ({ default: m.CollabModal }))
);
const OnboardingTour = lazy(() =>
  import('./components/OnboardingTour').then((m) => ({ default: m.OnboardingTour }))
);

interface WebKitGestureEvent extends UIEvent {
  scale: number;
  clientX?: number;
  clientY?: number;
}

export function App() {
  const { t } = useT();
  const {
    initialized,
    init,
    activeNb,
    canUndo,
    canRedo,
    activePageId,
    zoom,
    setZoom,
    setActiveTool,
    undo,
    redo,
    setSearchOpen,
    sidebarOpen,
    setSidebarOpen,
    themeId,
    followSystemTheme,
    syncSystemTheme,
    focusMode,
    setFocusMode,
    clearSelection,
    deleteSelection,
    copySelection,
    pasteClipboard,
    duplicateSelection,
    addImageFromFile,
    addPage,
    setNewNotebookOpen,
    toggleRuler,
    setPageOverviewOpen,
    splitNotebookId,
    splitRatio,
    setSplitRatio,
    searchOpen,
    pageOverviewOpen,
    newNotebookOpen,
    exportOpen,
    webdavModalOpen,
    ocrModalOpen,
    helpModalOpen,
    collabModalOpen,
    onboardingOpen,
    setHelpModalOpen,
    conflictModalNotebookId,
    pdfOutlineOpen,
  } = useAppStore(
    useShallow((s) => {
      const activeNb = s.notebooks.find((n) => n.id === s.activeNotebookId) ?? null;
      const stack = activeNb ? s.historyByNotebook[activeNb.id] : undefined;
      return {
        initialized: s.initialized,
        init: s.init,
        activeNb,
        canUndo: Boolean(stack && stack.past.length > 0),
        canRedo: Boolean(stack && stack.future.length > 0),
        activePageId: s.activePageId,
        zoom: s.zoom,
        setZoom: s.setZoom,
        setActiveTool: s.setActiveTool,
        undo: s.undo,
        redo: s.redo,
        setSearchOpen: s.setSearchOpen,
        sidebarOpen: s.sidebarOpen,
        setSidebarOpen: s.setSidebarOpen,
        themeId: s.themeId,
        followSystemTheme: s.followSystemTheme,
        syncSystemTheme: s.syncSystemTheme,
        focusMode: s.focusMode,
        setFocusMode: s.setFocusMode,
        clearSelection: s.clearSelection,
        deleteSelection: s.deleteSelection,
        copySelection: s.copySelection,
        pasteClipboard: s.pasteClipboard,
        duplicateSelection: s.duplicateSelection,
        addImageFromFile: s.addImageFromFile,
        addPage: s.addPage,
        setNewNotebookOpen: s.setNewNotebookOpen,
        toggleRuler: s.toggleRuler,
        setPageOverviewOpen: s.setPageOverviewOpen,
        splitNotebookId: s.splitNotebookId,
        splitRatio: s.splitRatio,
        setSplitRatio: s.setSplitRatio,
        searchOpen: s.searchOpen,
        pageOverviewOpen: s.pageOverviewOpen,
        newNotebookOpen: s.newNotebookOpen,
        exportOpen: s.exportOpen,
        webdavModalOpen: s.webdavModalOpen,
        ocrModalOpen: s.ocrModalOpen,
        helpModalOpen: s.helpModalOpen,
        collabModalOpen: s.collabModalOpen,
        onboardingOpen: s.onboardingOpen,
        setHelpModalOpen: s.setHelpModalOpen,
        conflictModalNotebookId: s.conflictModalNotebookId,
        pdfOutlineOpen: s.pdfOutlineOpen,
      };
    })
  );

  const workspaceRowRef = useRef<HTMLDivElement>(null);
  const cleanupSplitDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!splitNotebookId || focusMode) {
      cleanupSplitDragRef.current?.();
    }
    return () => {
      cleanupSplitDragRef.current?.();
    };
  }, [splitNotebookId, focusMode]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const previousToolRef = useRef(useAppStore.getState().activeTool);
  const spaceHeldRef = useRef(false);
  const preFocusRef = useRef<{ sidebarOpen: boolean; zoom: number } | null>(null);
  const zoomScrollAnchorRef = useRef<{
    contentX: number;
    contentY: number;
    cursorX: number;
    cursorY: number;
  } | null>(null);
  const zoomScrollRafRef = useRef<number | null>(null);
  const gestureStartZoomRef = useRef(1);

  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  useEffect(() => {
    void init();
  }, [init]);

  // Silent non-blocking update check on Tauri desktop after startup
  useEffect(() => {
    if (!initialized || !isTauriRuntime() || typeof window === 'undefined') return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const version = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.3.0';
      void checkForAppUpdate(version).then((res) => {
        if (cancelled || res.status !== 'available') return;
        useAppStore.getState().showToast(
          tRef.current('updater.toastAvailable', { version: res.version }),
          {
            label: tRef.current('updater.checkBtn'),
            onClick: () => useAppStore.getState().setHelpModalOpen(true),
          }
        );
      });
    }, 6000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [initialized]);

  // Auto-join realtime E2EE collaboration session when opened with #collab=... invite fragment
  useEffect(() => {
    if (!initialized || typeof window === 'undefined') return;
    const parsed = parseCollabInviteLink(window.location.hash);
    if (!parsed) return;
    let cancelled = false;
    void import('./storage/collabSession').then(({ startCollabSession }) => {
      if (cancelled) return;
      const st = useAppStore.getState();
      const targetNb =
        st.notebooks.find((n) => n.id === st.activeNotebookId) ?? st.notebooks[0];
      if (!targetNb) return;
      const session = startCollabSession({
        roomId: parsed.roomId,
        key: parsed.key,
        notebookId: targetNb.id,
        relayUrl: parsed.relayUrl,
        callbacks: {
          onRemoteUpdate: (pages, title) => {
            useAppStore.getState().applyCollabNotebookUpdate(targetNb.id, pages, title);
          },
          onPeersChange: (peers) => {
            useAppStore.getState().setRemotePeers(peers);
            const cur = useAppStore.getState().collabInfo;
            if (cur) useAppStore.getState().setCollabInfo({ ...cur, peerCount: peers.length + 1 });
          },
          onStatusChange: (status) => {
            const cur = useAppStore.getState().collabInfo;
            if (cur) useAppStore.getState().setCollabInfo({ ...cur, status });
          },
        },
      });
      useAppStore.getState().setCollabInfo(session.getInfo());
    });
    return () => {
      cancelled = true;
    };
  }, [initialized]);

  // Push local edits of the active collab notebook into Yjs CRDT lazily when a session is active
  const collabNotebookId = useAppStore((s) => s.collabInfo?.notebookId ?? null);
  useEffect(() => {
    if (!collabNotebookId) return;
    let unsub: (() => void) | null = null;
    let cancelled = false;
    void import('./storage/collabSession').then(({ getActiveCollabSession }) => {
      if (cancelled) return;
      let lastRef: unknown = null;
      unsub = useAppStore.subscribe((state) => {
        const session = getActiveCollabSession();
        if (!session || session.notebookId !== collabNotebookId) return;
        const nb = state.notebooks.find((n) => n.id === collabNotebookId);
        if (!nb || nb.pages === lastRef) return;
        lastRef = nb.pages;
        session.syncFromLocalNotebook(nb);
      });
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [collabNotebookId]);

  // Background cloud auto-sync (GitHub & WebDAV) when enabled in Cloud Sync settings
  useEffect(() => {
    if (!initialized || typeof window === 'undefined') return;

    let cancelled = false;
    const timers: number[] = [];
    const lastRunAt: Record<'github' | 'webdav', number> = { github: 0, webdav: 0 };
    const didStartupRun: Record<'github' | 'webdav', boolean> = { github: false, webdav: false };
    const inFlight: Record<'github' | 'webdav', boolean> = { github: false, webdav: false };
    const RESUME_COOLDOWN_MS = 60_000;

    const runAutoSync = async (provider: 'github' | 'webdav', reason: 'startup' | 'interval' | 'resume') => {
      if (cancelled || inFlight[provider]) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (reason === 'interval' && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      const now = Date.now();
      if (reason === 'resume' && now - lastRunAt[provider] < RESUME_COOLDOWN_MS) {
        return;
      }

      const ghCfg = provider === 'github' ? loadGitHubConfig() : null;
      const wdCfg = provider === 'webdav' ? loadWebDavConfig() : null;
      if (provider === 'github' && (!ghCfg?.autoSync || !ghCfg.repo.trim() || !ghCfg.token.trim())) return;
      if (provider === 'webdav' && (!wdCfg?.autoSync || !wdCfg.serverUrl.trim())) return;

      inFlight[provider] = true;
      lastRunAt[provider] = now;
      const state = useAppStore.getState();
      const currentNotebooks = state.notebooks;
      const snapshotHashes: Record<string, string> = {};
      for (const nb of currentNotebooks) {
        snapshotHashes[nb.id] = computeNotebookContentHash(nb);
      }

      try {
        const result =
          provider === 'github'
            ? await syncAllWithGitHub(ghCfg!, currentNotebooks)
            : await syncAllWithWebDav(wdCfg!, currentNotebooks);
        if (cancelled) return;

        if (result.importedNotebooks.length > 0 || result.deletedNotebookIds.length > 0) {
          useAppStore
            .getState()
            .mergeSyncedNotebooks(result.importedNotebooks, snapshotHashes, result.deletedNotebookIds);
        }
        if (result.uploaded > 0 || result.downloaded > 0 || result.warnings.length > 0) {
          const msg = tRef.current('cloud.autoSyncToast', {
            up: result.uploaded,
            down: result.downloaded,
          });
          useAppStore
            .getState()
            .showToast(
              result.warnings.length > 0 ? `${msg} (${result.warnings.length})` : msg
            );
        }
      } catch (err) {
        // Keep background auto-sync quiet on transient offline/mutex errors
        console.warn(`[InkFolio auto-sync:${provider}]`, err);
      } finally {
        inFlight[provider] = false;
      }
    };

    const scheduleAll = () => {
      while (timers.length > 0) {
        const id = timers.pop()!;
        window.clearTimeout(id);
        window.clearInterval(id);
      }

      const ghCfg = loadGitHubConfig();
      if (ghCfg.autoSync && ghCfg.repo.trim() && ghCfg.token.trim()) {
        const ms = Math.max(1, ghCfg.autoSyncIntervalMin ?? 5) * 60_000;
        if (!didStartupRun.github) {
          timers.push(
            window.setTimeout(() => {
              didStartupRun.github = true;
              void runAutoSync('github', 'startup');
            }, 3000)
          );
        }
        timers.push(window.setInterval(() => void runAutoSync('github', 'interval'), ms));
      }

      const wdCfg = loadWebDavConfig();
      if (wdCfg.autoSync && wdCfg.serverUrl.trim()) {
        const ms = Math.max(1, wdCfg.autoSyncIntervalMin ?? 5) * 60_000;
        if (!didStartupRun.webdav) {
          timers.push(
            window.setTimeout(() => {
              didStartupRun.webdav = true;
              void runAutoSync('webdav', 'startup');
            }, 4000)
          );
        }
        timers.push(window.setInterval(() => void runAutoSync('webdav', 'interval'), ms));
      }
    };

    const handleResume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void runAutoSync('github', 'resume');
      void runAutoSync('webdav', 'resume');
    };

    scheduleAll();
    window.addEventListener('inkfolio:cloud:config-changed', scheduleAll);
    window.addEventListener('online', handleResume);
    document.addEventListener('visibilitychange', handleResume);

    return () => {
      cancelled = true;
      while (timers.length > 0) {
        const id = timers.pop()!;
        window.clearTimeout(id);
        window.clearInterval(id);
      }
      window.removeEventListener('inkfolio:cloud:config-changed', scheduleAll);
      window.removeEventListener('online', handleResume);
      document.removeEventListener('visibilitychange', handleResume);
    };
  }, [initialized]);

  // Background handwriting OCR indexer (runs when idle ~6s after stroke edits)
  const activeNbUpdatedAt = activeNb?.updatedAt ?? 0;
  useEffect(() => {
    if (!initialized || typeof window === 'undefined') return;
    let cancelled = false;
    let timerId: number | null = null;
    let inFlight = false;
    let backoffUntil = 0;

    const scheduleIdleScan = (delayMs = 6000) => {
      if (cancelled) return;
      if (timerId !== null) window.clearTimeout(timerId);
      const cfg = loadOcrConfig();
      if (!cfg.autoIndex || !isOcrConfigReady(cfg)) return;
      timerId = window.setTimeout(() => {
        timerId = null;
        void runOnePage();
      }, delayMs);
    };

    const runOnePage = async () => {
      if (cancelled || inFlight) return;
      if (Date.now() < backoffUntil) return;
      if (isPointerDrawingActive()) {
        scheduleIdleScan(4000);
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      const cfg = loadOcrConfig();
      if (!cfg.autoIndex || !isOcrConfigReady(cfg)) return;

      const state = useAppStore.getState();
      const nb = state.notebooks.find((n) => n.id === state.activeNotebookId);
      if (!nb) return;

      const orderedPages = [
        ...nb.pages.filter((p) => p.id === state.activePageId),
        ...nb.pages.filter((p) => p.id !== state.activePageId),
      ];
      let targetPage: (typeof nb.pages)[number] | null = null;
      let targetFp = '';
      for (const p of orderedPages) {
        const fp = computeStrokesFingerprint(p.strokes);
        if (!fp) continue;
        if (p.ocrFingerprint === fp && Boolean(p.ocrText?.trim())) continue;
        targetPage = p;
        targetFp = fp;
        break;
      }
      if (!targetPage) return;

      const hwStrokes = getHandwritingStrokesForOcr(targetPage.strokes);
      const rendered = renderStrokesToPngDataUrl(hwStrokes);
      if (!rendered) return;

      inFlight = true;
      try {
        const text = await runHandwritingOcr(
          rendered.base64,
          cfg,
          cfg.autoIndexMode ?? 'text',
          state.language
        );
        if (cancelled) return;
        const latestNb = useAppStore.getState().notebooks.find((n) => n.id === nb.id);
        const latestPage = latestNb?.pages.find((p) => p.id === targetPage.id);
        if (!latestPage) return;
        // Skip stale result if user edited strokes while OCR was running
        if (computeStrokesFingerprint(latestPage.strokes) !== targetFp) {
          scheduleIdleScan(4000);
          return;
        }
        if (text.trim()) {
          useAppStore.getState().setPageOcrIndex(nb.id, targetPage.id, text.trim(), targetFp);
        } else {
          // Record fingerprint even if empty so we don't spin on non-text drawings
          useAppStore.getState().setPageOcrIndex(nb.id, targetPage.id, latestPage.ocrText ?? '', targetFp);
        }
        scheduleIdleScan(2000);
      } catch (err) {
        backoffUntil = Date.now() + 60_000;
        console.warn('[InkFolio auto-ocr]', err);
      } finally {
        inFlight = false;
      }
    };

    const onCfgChanged = () => scheduleIdleScan(2500);
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === OCR_CONFIG_STORAGE_KEY) scheduleIdleScan(2500);
    };

    scheduleIdleScan(6000);
    window.addEventListener(OCR_CONFIG_CHANGED_EVENT, onCfgChanged);
    window.addEventListener('storage', onStorage);

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      window.removeEventListener(OCR_CONFIG_CHANGED_EVENT, onCfgChanged);
      window.removeEventListener('storage', onStorage);
    };
  }, [initialized, activeNbUpdatedAt, activePageId]);

  useEffect(() => {
    if (!followSystemTheme || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const darkMql = window.matchMedia('(prefers-color-scheme: dark)');
    const contrastMql = window.matchMedia('(prefers-contrast: more)');
    const handleChange = () => syncSystemTheme();
    darkMql.addEventListener('change', handleChange);
    contrastMql.addEventListener('change', handleChange);
    return () => {
      darkMql.removeEventListener('change', handleChange);
      contrastMql.removeEventListener('change', handleChange);
    };
  }, [followSystemTheme, syncSystemTheme]);

  const activeTheme = getTheme(themeId);

  const handleFitWidth = useCallback(() => {
    const el = scrollRef.current;
    const page = activeNb?.pages[0];
    if (!el || !page) return;
    const horizontalInset = focusMode ? 10 : 18;
    const available = Math.max(320, el.clientWidth - horizontalInset);
    setZoom(available / page.width);
  }, [activeNb, focusMode, setZoom]);

  const toggleFocusMode = useCallback(
    async (explicit?: boolean) => {
      const current = useAppStore.getState().focusMode;
      const next = explicit ?? !current;
      if (next === current) return;

      if (next) {
        preFocusRef.current = {
          sidebarOpen: useAppStore.getState().sidebarOpen,
          zoom: useAppStore.getState().zoom,
        };
        setFocusMode(true);
        setSidebarOpen(false);
      } else {
        setFocusMode(false);
        if (preFocusRef.current) {
          setSidebarOpen(preFocusRef.current.sidebarOpen);
          setZoom(preFocusRef.current.zoom);
          preFocusRef.current = null;
        }
      }

      try {
        if (isTauriRuntime()) {
          const { getCurrentWindow } = await import('@tauri-apps/api/window');
          await getCurrentWindow().setFullscreen(next);
        } else if (typeof document !== 'undefined') {
          if (next && !document.fullscreenElement && document.documentElement.requestFullscreen) {
            await document.documentElement.requestFullscreen();
          } else if (!next && document.fullscreenElement && document.exitFullscreen) {
            await document.exitFullscreen();
          }
        }
      } catch {
        // Ignore fullscreen permission errors in headless/embedded contexts
      }

      if (next) {
        setTimeout(() => {
          const page = useAppStore
            .getState()
            .notebooks.find((n) => n.id === useAppStore.getState().activeNotebookId)?.pages[0];
          const el = scrollRef.current;
          if (page && el) {
            setZoom(Math.max(320, el.clientWidth - 24) / page.width);
          }
        }, 120);
      }
    },
    [setFocusMode, setSidebarOpen, setZoom]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const isEditingText = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;

      if (e.key === 'F11') {
        e.preventDefault();
        void toggleFocusMode();
        return;
      }

      if (mod && e.key.toLowerCase() === 'p') {
        const nb = useAppStore
          .getState()
          .notebooks.find((n) => n.id === useAppStore.getState().activeNotebookId);
        if (nb) {
          e.preventDefault();
          void import('./engine/export').then(({ printPages }) => printPages(nb.pages, nb.title));
        }
        return;
      }

      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }

      if (mod && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setPageOverviewOpen(!useAppStore.getState().pageOverviewOpen);
        return;
      }

      if (mod && e.key === '\\') {
        e.preventDefault();
        setSidebarOpen(!sidebarOpen);
        return;
      }

      if (mod && (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd')) {
        e.preventDefault();
        setZoom(useAppStore.getState().zoom + 0.1);
        return;
      }

      if (mod && (e.key === '-' || e.code === 'NumpadSubtract')) {
        e.preventDefault();
        setZoom(useAppStore.getState().zoom - 0.1);
        return;
      }

      if (mod && (e.key === '0' || e.code === 'Numpad0')) {
        e.preventDefault();
        setZoom(1);
        return;
      }

      if (e.key === 'Escape' && !e.defaultPrevented) {
        const st = useAppStore.getState();
        if (st.collabModalOpen) {
          e.preventDefault();
          st.setCollabModalOpen(false);
          return;
        }
        if (st.helpModalOpen) {
          e.preventDefault();
          st.setHelpModalOpen(false);
          return;
        }
        if (st.conflictModalNotebookId) {
          e.preventDefault();
          st.setConflictModalNotebookId(null);
          return;
        }
        if (st.ocrModalOpen) {
          e.preventDefault();
          st.setOcrModalOpen(false);
          return;
        }
        if (st.webdavModalOpen) {
          e.preventDefault();
          st.setWebdavModalOpen(false);
          return;
        }
        if (st.exportOpen) {
          e.preventDefault();
          st.setExportOpen(false);
          return;
        }
        if (st.newNotebookOpen) {
          e.preventDefault();
          st.setNewNotebookOpen(false);
          return;
        }
        if (st.pageOverviewOpen) {
          e.preventDefault();
          st.setPageOverviewOpen(false);
          return;
        }
        if (st.searchOpen) {
          e.preventDefault();
          st.setSearchOpen(false);
          return;
        }
        if (st.onboardingOpen) {
          e.preventDefault();
          st.setOnboardingOpen(false);
          return;
        }
      }

      if (isEditingText(e.target)) return;

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        const currentTool = useAppStore.getState().activeTool;
        if (currentTool !== 'pan') {
          previousToolRef.current = currentTool;
          spaceHeldRef.current = true;
          setActiveTool('pan');
        }
        return;
      }

      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }

      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      if (mod && e.key.toLowerCase() === 'c' && useAppStore.getState().selection) {
        e.preventDefault();
        copySelection();
        return;
      }

      if (mod && e.key.toLowerCase() === 'd' && useAppStore.getState().selection) {
        e.preventDefault();
        duplicateSelection();
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && useAppStore.getState().selection) {
        e.preventDefault();
        deleteSelection();
        return;
      }

      if (e.key === 'Escape' && useAppStore.getState().selection) {
        clearSelection();
        return;
      }

      if (e.key === 'Escape' && useAppStore.getState().focusMode) {
        void toggleFocusMode(false);
        return;
      }

      if (mod) return;

      if (e.key === '?') {
        e.preventDefault();
        setHelpModalOpen(!useAppStore.getState().helpModalOpen);
        return;
      }

      switch (e.key.toLowerCase()) {
        case 'p':
          setActiveTool('ballpoint');
          break;
        case 'h':
          setActiveTool('highlighter');
          break;
        case 'e':
          setActiveTool('eraser');
          break;
        case 'l':
          setActiveTool('lasso');
          break;
        case 't':
          setActiveTool('text');
          break;
        case 'k':
          setActiveTool('laser');
          break;
        case 'r':
          toggleRuler();
          break;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && spaceHeldRef.current) {
        spaceHeldRef.current = false;
        setActiveTool(previousToolRef.current);
      }
    };

    const onWindowBlur = () => {
      if (spaceHeldRef.current) {
        spaceHeldRef.current = false;
        setActiveTool(previousToolRef.current);
      }
    };

    const onFullscreenChange = () => {
      if (!document.fullscreenElement && useAppStore.getState().focusMode) {
        setFocusMode(false);
        if (preFocusRef.current) {
          setSidebarOpen(preFocusRef.current.sidebarOpen);
          setZoom(preFocusRef.current.zoom);
          preFocusRef.current = null;
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, [
    clearSelection,
    copySelection,
    deleteSelection,
    duplicateSelection,
    redo,
    setActiveTool,
    setFocusMode,
    setNewNotebookOpen,
    setPageOverviewOpen,
    setSearchOpen,
    setHelpModalOpen,
    setSidebarOpen,
    setZoom,
    sidebarOpen,
    toggleFocusMode,
    toggleRuler,
    undo,
  ]);

  // Smooth cursor-centered Ctrl+Wheel & Touchpad/Trackpad 2-finger pinch Zoom
  useEffect(() => {
    const scheduleAnchoredScroll = (prevZoom: number, clientX: number, clientY: number) => {
      const el = scrollRef.current;
      if (!el || zoomScrollRafRef.current !== null) return;
      const rect = el.getBoundingClientRect();
      const cursorX = Math.max(0, Math.min(rect.width, clientX - rect.left));
      const cursorY = Math.max(0, Math.min(rect.height, clientY - rect.top));
      zoomScrollAnchorRef.current = {
        contentX: (el.scrollLeft + cursorX) / prevZoom,
        contentY: (el.scrollTop + cursorY) / prevZoom,
        cursorX,
        cursorY,
      };
      zoomScrollRafRef.current = requestAnimationFrame(() => {
        zoomScrollRafRef.current = null;
        const anchor = zoomScrollAnchorRef.current;
        zoomScrollAnchorRef.current = null;
        const targetEl = scrollRef.current;
        if (!anchor || !targetEl) return;
        const latestZoom = useAppStore.getState().zoom;
        targetEl.scrollLeft = anchor.contentX * latestZoom - anchor.cursorX;
        targetEl.scrollTop = anchor.contentY * latestZoom - anchor.cursorY;
      });
    };

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();

      const prevZoom = useAppStore.getState().zoom;
      const nextZoom = computeWheelZoom(prevZoom, e.deltaY, e.deltaMode);
      if (nextZoom === prevZoom) return;

      setZoom(nextZoom);
      scheduleAnchoredScroll(prevZoom, e.clientX, e.clientY);
    };

    const onGestureStart = (rawEv: Event) => {
      const e = rawEv as WebKitGestureEvent;
      e.preventDefault();
      gestureStartZoomRef.current = useAppStore.getState().zoom;
    };

    const onGestureChange = (rawEv: Event) => {
      const e = rawEv as WebKitGestureEvent;
      e.preventDefault();
      if (!Number.isFinite(e.scale) || e.scale <= 0) return;
      const prevZoom = useAppStore.getState().zoom;
      const nextZoom = clampZoom(gestureStartZoomRef.current * e.scale);
      if (nextZoom === prevZoom) return;
      setZoom(nextZoom);
      if (typeof e.clientX === 'number' && typeof e.clientY === 'number') {
        scheduleAnchoredScroll(prevZoom, e.clientX, e.clientY);
      }
    };

    window.addEventListener('wheel', onWheel, { passive: false, capture: true });
    window.addEventListener('gesturestart', onGestureStart, { passive: false });
    window.addEventListener('gesturechange', onGestureChange, { passive: false });
    return () => {
      window.removeEventListener('wheel', onWheel, { capture: true });
      window.removeEventListener('gesturestart', onGestureStart);
      window.removeEventListener('gesturechange', onGestureChange);
      if (zoomScrollRafRef.current !== null) {
        cancelAnimationFrame(zoomScrollRafRef.current);
        zoomScrollRafRef.current = null;
      }
      zoomScrollAnchorRef.current = null;
    };
  }, [setZoom]);

  // Clipboard paste (images or InkFolio selection)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      const items = Array.from(e.clipboardData?.items ?? []);
      const plainText = e.clipboardData?.getData('text/plain') || '';
      const internalClip = useAppStore.getState().clipboard;
      const targetPageId = activePageId ?? activeNb?.pages[0]?.id;
      const shouldPreferInternal =
        internalClip &&
        targetPageId &&
        (plainText.startsWith('inkfolio:selection:') ||
          (!internalClip.markerSynced &&
            Date.now() - internalClip.copiedAt < 8000 &&
            internalClip.imageBlocks.length === 0));
      if (shouldPreferInternal) {
        e.preventDefault();
        pasteClipboard(targetPageId);
        return;
      }

      const imgItem = items.find((it) => it.type.startsWith('image/'));
      if (imgItem && targetPageId) {
        const file = imgItem.getAsFile();
        if (file) {
          e.preventDefault();
          void addImageFromFile(targetPageId, file);
          return;
        }
      }

      if (internalClip && targetPageId) {
        e.preventDefault();
        pasteClipboard(targetPageId);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [activeNb, activePageId, addImageFromFile, pasteClipboard]);

  // Flush debounced notebook writes before tab hide / window close
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        // Alt-Tab / minimize: flush fast IndexedDB saves only; keep 10s folder sync debounce intact
        flushPendingNotebookSaves({ includeFolderSync: false });
      }
    };
    const onUnload = () => {
      flushPendingNotebookSaves({ includeFolderSync: true });
    };
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onUnload);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('pagehide', onUnload);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  if (!initialized) {
    return (
      <div className="flex h-dvh w-full items-center justify-center overflow-hidden bg-zinc-100 text-sm text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400">
        {t('app.loading')}
      </div>
    );
  }

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-zinc-100 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      {!focusMode && (
        <>
          <TopBar onFitWidth={handleFitWidth} onToggleFocusMode={() => void toggleFocusMode()} />
          <TabBar />
        </>
      )}

      {focusMode && (
        <div className="fixed top-3 right-3 z-40 flex items-center gap-1 rounded-xl border border-zinc-200/90 bg-white/90 px-2 py-1 shadow-lg backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/90">
          <button
            type="button"
            disabled={!canUndo}
            onClick={undo}
            title={t('topbar.undo')}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ArrowCounterClockwise size={15} />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={redo}
            title={t('topbar.redo')}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ArrowClockwise size={15} />
          </button>
          <span className="px-1.5 text-xs font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => void toggleFocusMode(false)}
            title={t('app.exitFocusTitle')}
            className="flex h-7 items-center gap-1 rounded-lg bg-blue-600 px-2.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            <CornersIn size={14} />
            <span>{t('app.exitFocus')}</span>
          </button>
        </div>
      )}

      <div ref={workspaceRowRef} className="flex flex-1 min-h-0 overflow-hidden">
        {!focusMode && <Sidebar />}
        {!focusMode && pdfOutlineOpen && (
          <Suspense fallback={null}>
            <PdfOutlinePanel />
          </Suspense>
        )}

        <div className="relative flex flex-1 min-w-0 overflow-hidden">
          <main
            ref={scrollRef}
            data-tour="canvas"
            style={{ backgroundColor: activeTheme.deskBg }}
            className="relative h-full flex-1 min-w-0 overflow-auto inkfolio-scroll"
          >
            {activeNb ? (
              <div
                className={`mx-auto flex min-w-fit flex-col items-center gap-7 pt-6 pb-28 ${
                  focusMode ? 'px-1' : 'px-2'
                }`}
              >
                {activeNb.pages.map((page, idx) => (
                  <div key={page.id} id={`page-${page.id}`}>
                    <PageCanvas
                      page={page}
                      pageIndex={idx}
                      isLastPage={idx === activeNb.pages.length - 1}
                      totalPages={activeNb.pages.length}
                      scrollContainerRef={scrollRef}
                    />
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() => addPage(activeNb.pages[activeNb.pages.length - 1]?.id)}
                  className="flex items-center gap-2 rounded-xl border border-dashed border-zinc-400/80 bg-white/60 px-5 py-2.5 text-xs font-medium text-zinc-600 hover:border-blue-500 hover:text-blue-600 dark:border-zinc-700 dark:bg-zinc-900/60 dark:text-zinc-300 transition-colors"
                  style={{ width: (activeNb.pages[0]?.width ?? 794) * zoom, justifyContent: 'center' }}
                >
                  <Plus size={15} />
                  <span>{t('app.addPage')}</span>
                </button>
              </div>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
                <p className="text-sm text-zinc-500">{t('app.noNotebook')}</p>
                <button
                  type="button"
                  onClick={() => setNewNotebookOpen(true)}
                  className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  {t('app.createNotebook')}
                </button>
              </div>
            )}
          </main>

          {activeNb?.defaultPageSize === 'infinite' && !focusMode && (() => {
            const activeInfinitePage =
              activeNb.pages.find((p) => p.id === activePageId) ?? activeNb.pages[0];
            return activeInfinitePage ? (
              <Suspense fallback={null}>
                <InfiniteCanvasHud page={activeInfinitePage} scrollContainerRef={scrollRef} />
              </Suspense>
            ) : null;
          })()}
        </div>

        {splitNotebookId && !focusMode && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              onPointerDown={(e) => {
                e.preventDefault();
                cleanupSplitDragRef.current?.();
                const rowEl = workspaceRowRef.current;
                if (!rowEl) return;
                const pointerId = e.pointerId;
                const onMove = (ev: PointerEvent) => {
                  if (ev.pointerId !== pointerId) return;
                  const rect = rowEl.getBoundingClientRect();
                  if (rect.width <= 0) return;
                  const rightWidth = rect.right - ev.clientX;
                  setSplitRatio(rightWidth / rect.width);
                };
                const cleanup = () => {
                  window.removeEventListener('pointermove', onMove);
                  window.removeEventListener('pointerup', onUp);
                  window.removeEventListener('pointercancel', onUp);
                  if (cleanupSplitDragRef.current === cleanup) {
                    cleanupSplitDragRef.current = null;
                  }
                };
                const onUp = (up: PointerEvent) => {
                  if (up.pointerId !== pointerId) return;
                  cleanup();
                };
                cleanupSplitDragRef.current = cleanup;
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
                window.addEventListener('pointercancel', onUp);
              }}
              className="w-1.5 shrink-0 cursor-col-resize bg-zinc-200 hover:bg-blue-500 active:bg-blue-600 dark:bg-zinc-800 transition-colors"
            />
            <div
              style={{ width: `${Math.round(splitRatio * 100)}%` }}
              className="h-full min-w-[260px] shrink-0"
            >
              <Suspense fallback={null}>
                <SplitViewPane />
              </Suspense>
            </div>
          </>
        )}
      </div>

      <FloatingToolbar />
      <Suspense fallback={null}>
        {searchOpen && <SearchModal />}
        {pageOverviewOpen && <PageOverviewModal />}
        {newNotebookOpen && <NewNotebookModal />}
        {exportOpen && <ExportModal />}
        {webdavModalOpen && <WebDavSyncModal />}
        {ocrModalOpen && <OcrModal />}
        {helpModalOpen && <HelpModal />}
        {collabModalOpen && <CollabModal />}
        {onboardingOpen && <OnboardingTour />}
        {conflictModalNotebookId && <ConflictDiffModal />}
      </Suspense>
      <ToastHost />
    </div>
  );
}

export default App;
