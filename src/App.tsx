import { lazy, Suspense, useCallback, useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  Broadcast,
  CornersIn,
  Eraser,
  Eye,
  Feather,
  NavigationArrow,
  Pen,
  Plus,
  Shapes,
} from '@phosphor-icons/react';
import { FloatingToolbar } from './components/FloatingToolbar';
import { PageCanvas } from './components/PageCanvas';
import { Sidebar } from './components/Sidebar';
import { TabBar } from './components/TabBar';
import { ToastHost } from './components/ToastHost';
import { TopBar } from './components/TopBar';
import {
  buildPastedTextBlock,
  handleWindowPasteEvent,
} from './components/canvas/canvasClipboard';
import { findViewportCenterPageAnchor } from './components/canvas/crossPageDrop';
import { getTheme } from './engine/themes';
import { computeVirtualKeyboardInset } from './engine/touchUx';
import { clampZoom, computeWheelZoom, stepZoom } from './engine/zoom';
import { parseCollabInviteLink } from './storage/collabCrypto';
import { emitCollabViewport } from './storage/collabTypes';
import {
  computeNotebookContentHash,
  isTauriRuntime,
  pullObsidianMarkdownChangesFromFolder,
} from './storage/localSync';
import { checkForAppUpdate } from './storage/updater';
import { loadGitHubConfig, syncAllWithGitHub } from './storage/githubSync';
import { hydrateSecureSecrets } from './storage/secureSecrets';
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
const ZoomBoxPanel = lazy(() =>
  import('./components/ZoomBoxPanel').then((m) => ({ default: m.ZoomBoxPanel }))
);
const InfiniteCanvasHud = lazy(() => import('./components/InfiniteCanvasHud'));
const ExportModal = lazy(() =>
  import('./components/ExportModal').then((m) => ({ default: m.ExportModal }))
);
const ActiveRecallModal = lazy(() =>
  import('./components/ActiveRecallModal').then((m) => ({ default: m.ActiveRecallModal }))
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
const TrashModal = lazy(() =>
  import('./components/TrashModal').then((m) => ({ default: m.TrashModal }))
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
    activeTool,
    setActiveTool,
    togglePenEraser,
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
    zenMode,
    setZenMode,
    toggleZenMode,
    clearSelection,
    deleteSelection,
    copySelection,
    pasteClipboard,
    duplicateSelection,
    addImageFromFile,
    addTextBlock,
    addPage,
    setNewNotebookOpen,
    toggleRuler,
    setPageOverviewOpen,
    splitNotebookId,
    splitRatio,
    setSplitRatio,
    searchOpen,
    trashModalOpen,
    pageOverviewOpen,
    newNotebookOpen,
    exportOpen,
    activeRecallOpen,
    webdavModalOpen,
    ocrModalOpen,
    helpModalOpen,
    collabModalOpen,
    onboardingOpen,
    setHelpModalOpen,
    conflictModalNotebookId,
    pdfOutlineOpen,
    zoomBoxVisible,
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
        activeTool: s.activeTool,
        setActiveTool: s.setActiveTool,
        togglePenEraser: s.togglePenEraser,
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
        zenMode: s.zenMode,
        setZenMode: s.setZenMode,
        toggleZenMode: s.toggleZenMode,
        clearSelection: s.clearSelection,
        deleteSelection: s.deleteSelection,
        copySelection: s.copySelection,
        pasteClipboard: s.pasteClipboard,
        duplicateSelection: s.duplicateSelection,
        addImageFromFile: s.addImageFromFile,
        addTextBlock: s.addTextBlock,
        addPage: s.addPage,
        setNewNotebookOpen: s.setNewNotebookOpen,
        toggleRuler: s.toggleRuler,
        setPageOverviewOpen: s.setPageOverviewOpen,
        splitNotebookId: s.splitNotebookId,
        splitRatio: s.splitRatio,
        setSplitRatio: s.setSplitRatio,
        searchOpen: s.searchOpen,
        trashModalOpen: s.trashModalOpen,
        pageOverviewOpen: s.pageOverviewOpen,
        newNotebookOpen: s.newNotebookOpen,
        exportOpen: s.exportOpen,
        activeRecallOpen: s.activeRecallOpen,
        webdavModalOpen: s.webdavModalOpen,
        ocrModalOpen: s.ocrModalOpen,
        helpModalOpen: s.helpModalOpen,
        collabModalOpen: s.collabModalOpen,
        onboardingOpen: s.onboardingOpen,
        setHelpModalOpen: s.setHelpModalOpen,
        conflictModalNotebookId: s.conflictModalNotebookId,
        pdfOutlineOpen: s.pdfOutlineOpen,
        zoomBoxVisible: s.zoomBox.visible,
      };
    })
  );

  const workspaceRowRef = useRef<HTMLDivElement>(null);
  const cleanupSplitDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!splitNotebookId || focusMode || zenMode) {
      cleanupSplitDragRef.current?.();
    }
    return () => {
      cleanupSplitDragRef.current?.();
    };
  }, [splitNotebookId, focusMode, zenMode]);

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
      const version = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.4.0';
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
      const collabNotebookId = `collab-${parsed.roomId}`;
      const existingNb = st.notebooks.find((n) => n.id === collabNotebookId);
      let targetNb = existingNb;
      if (!targetNb) {
        const now = Date.now();
        targetNb = {
          id: collabNotebookId,
          title: `Shared Room ${parsed.roomId.slice(0, 8)}`,
          folderId: null,
          tags: ['collab'],
          coverColor: '#2563eb',
          defaultTemplate: 'blank',
          defaultPageSize: 'a4',
          starred: false,
          createdAt: now,
          updatedAt: now,
          pages: [
            {
              id: `page-${crypto.randomUUID()}`,
              width: 794,
              height: 1123,
              template: 'blank',
              lineSpacing: 28,
              strokes: [],
              textBlocks: [],
              imageBlocks: [],
            },
          ],
        };
        useAppStore.setState((s) => ({
          notebooks: [targetNb!, ...s.notebooks],
          openTabIds: s.openTabIds.includes(targetNb!.id)
            ? s.openTabIds
            : [...s.openTabIds, targetNb!.id],
          activeNotebookId: targetNb!.id,
          activePageId: targetNb!.pages[0]?.id ?? null,
          selection: null,
        }));
      } else {
        st.selectNotebook(targetNb.id);
      }
      const boundId = targetNb.id;
      const session = startCollabSession({
        roomId: parsed.roomId,
        key: parsed.key,
        role: parsed.role,
        notebookId: boundId,
        relayUrl: parsed.relayUrl,
        callbacks: {
          onRemoteUpdate: (pages, title, metaPatch) => {
            useAppStore.getState().applyCollabNotebookUpdate(boundId, pages, title, metaPatch);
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
  const collabInfo = useAppStore((s) => s.collabInfo);
  const remotePeers = useAppStore((s) => s.remotePeers);
  const setCollabInfo = useAppStore((s) => s.setCollabInfo);
  const activeNbId = activeNb?.id ?? null;
  const collabNotebookId = collabInfo?.notebookId ?? null;
  const collabIsPresenter = Boolean(collabInfo?.isPresenter);
  const collabFollowingId = collabInfo?.followingPresenterId ?? null;
  const collabReadOnly = Boolean(
    collabInfo && collabNotebookId === activeNbId && collabInfo.role === 'view'
  );
  const activeRemotePresenter =
    collabInfo && collabNotebookId === activeNbId
      ? (remotePeers.find((p) => p.isPresenter) ?? null)
      : null;
  const programmaticScrollUntilRef = useRef(0);

  // Broadcast viewport when acting as Follow Presenter host
  useEffect(() => {
    if (!collabIsPresenter || !collabNotebookId || collabNotebookId !== activeNbId) return;
    const container = scrollRef.current;
    if (!container) return;

    const emitNow = () => {
      const st = useAppStore.getState();
      const nb = st.notebooks.find((n) => n.id === collabNotebookId);
      const targetPageId = st.activePageId ?? nb?.pages[0]?.id ?? '';
      if (!targetPageId) return;
      const pageEl = document.getElementById(`page-${targetPageId}`);
      const scrollRatioY = pageEl
        ? Math.max(
            0,
            Math.min(
              1,
              (container.scrollTop - pageEl.offsetTop) / Math.max(1, pageEl.offsetHeight)
            )
          )
        : 0;
      emitCollabViewport(collabNotebookId, {
        pageId: targetPageId,
        scrollRatioY,
        zoom: st.zoom,
      });
    };

    emitNow();
    container.addEventListener('scroll', emitNow, { passive: true });
    return () => {
      container.removeEventListener('scroll', emitNow);
    };
  }, [collabIsPresenter, collabNotebookId, activeNbId, activePageId, zoom]);

  // Follow Presenter viewport sync (zoom + scroll) and auto-disengage on manual user scroll
  useEffect(() => {
    if (collabFollowingId === null || !collabInfo || collabNotebookId !== activeNbId) return;
    const presenter = remotePeers.find((p) => p.clientId === collabFollowingId && p.isPresenter);
    if (!presenter) {
      setCollabInfo({ ...collabInfo, followingPresenterId: null });
      return;
    }
    const vp = presenter.viewport;
    if (!vp) return;
    const container = scrollRef.current;
    if (!container) return;

    const targetZoom = clampZoom(vp.zoom);
    if (Math.abs(useAppStore.getState().zoom - targetZoom) > 0.01) {
      setZoom(targetZoom);
    }

    const pageEl = document.getElementById(`page-${vp.pageId}`);
    if (pageEl) {
      const ratio = Math.max(0, Math.min(1, vp.scrollRatioY));
      const targetTop = Math.max(0, pageEl.offsetTop + ratio * pageEl.offsetHeight);
      if (Math.abs(container.scrollTop - targetTop) > 4) {
        programmaticScrollUntilRef.current = performance.now() + 450;
        container.scrollTo({ top: targetTop, behavior: 'smooth' });
      }
    }
  }, [collabFollowingId, collabInfo, collabNotebookId, remotePeers, activeNbId, setCollabInfo, setZoom]);

  useEffect(() => {
    if (collabFollowingId === null || !collabNotebookId || collabNotebookId !== activeNbId) return;
    const container = scrollRef.current;
    if (!container) return;
    const breakFollow = () => {
      if (performance.now() < programmaticScrollUntilRef.current) return;
      const cur = useAppStore.getState().collabInfo;
      if (cur && cur.followingPresenterId !== null) {
        useAppStore.getState().setCollabInfo({ ...cur, followingPresenterId: null });
      }
    };
    container.addEventListener('wheel', breakFollow, { passive: true });
    container.addEventListener('pointerdown', breakFollow, { passive: true });
    return () => {
      container.removeEventListener('wheel', breakFollow);
      container.removeEventListener('pointerdown', breakFollow);
    };
  }, [collabFollowingId, collabNotebookId, activeNbId]);
  useEffect(() => {
    if (!collabNotebookId) return;
    let unsub: (() => void) | null = null;
    let cancelled = false;
    void import('./storage/collabSession').then(({ getActiveCollabSession }) => {
      if (cancelled) return;
      const initialNb = useAppStore
        .getState()
        .notebooks.find((n) => n.id === collabNotebookId);
      let lastPagesRef: unknown = initialNb ? initialNb.pages : null;
      let lastTitle: string | null = initialNb ? initialNb.title : null;
      let lastMetaKey: string | null = initialNb
        ? `${initialNb.defaultTemplate}|${initialNb.defaultPageSize}|${initialNb.defaultLineSpacing ?? ''}`
        : null;
      unsub = useAppStore.subscribe((state) => {
        const session = getActiveCollabSession();
        if (!session || session.notebookId !== collabNotebookId) return;
        const nb = state.notebooks.find((n) => n.id === collabNotebookId);
        if (!nb) return;
        const metaKey = `${nb.defaultTemplate}|${nb.defaultPageSize}|${nb.defaultLineSpacing ?? ''}`;
        if (nb.pages === lastPagesRef && nb.title === lastTitle && metaKey === lastMetaKey) return;
        lastPagesRef = nb.pages;
        lastTitle = nb.title;
        lastMetaKey = metaKey;
        session.syncFromLocalNotebook(nb);
      });
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [collabNotebookId]);

  // Track mobile/tablet virtual keyboard inset via VisualViewport so canvas & editors stay scrollable above keyboard
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const syncKbInset = () => {
      const inset = computeVirtualKeyboardInset(window.innerHeight, vv.height, vv.offsetTop);
      document.documentElement.style.setProperty('--inkfolio-kb-inset', `${inset}px`);
    };
    syncKbInset();
    vv.addEventListener('resize', syncKbInset);
    vv.addEventListener('scroll', syncKbInset);
    return () => {
      vv.removeEventListener('resize', syncKbInset);
      vv.removeEventListener('scroll', syncKbInset);
      document.documentElement.style.setProperty('--inkfolio-kb-inset', '0px');
    };
  }, []);

  // Watch connected local/Obsidian folder for external .md edits (two-way Obsidian sync)
  const syncDirHandle = useAppStore((s) => s.syncDirHandle);
  useEffect(() => {
    if (!syncDirHandle) return;
    let busy = false;
    const pollObsidian = async () => {
      if (busy) return;
      busy = true;
      try {
        const st = useAppStore.getState();
        const map = new Map(st.notebooks.map((n) => [n.id, n]));
        const changed = await pullObsidianMarkdownChangesFromFolder(syncDirHandle, map);
        if (changed.length > 0) {
          const byId = new Map(changed.map((n) => [n.id, n]));
          useAppStore.setState((cur) => ({
            notebooks: cur.notebooks.map((nb) => byId.get(nb.id) ?? nb),
          }));
          st.showToast(t('wikilink.obsidianSynced', { count: changed.length }));
        }
      } catch {
        // Ignore transient folder permission errors
      } finally {
        busy = false;
      }
    };

    const onFocus = () => {
      void pollObsidian();
    };
    window.addEventListener('focus', onFocus);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void pollObsidian();
      }
    }, 15_000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(intervalId);
    };
  }, [syncDirHandle, t]);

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
      if (isPointerDrawingActive()) {
        timers.push(window.setTimeout(() => void runAutoSync(provider, reason), 2000));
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

    void hydrateSecureSecrets();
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
  const autoOcrInFlightRef = useRef(false);
  const autoOcrBackoffUntilRef = useRef(0);
  const activeNbUpdatedAt = activeNb?.updatedAt ?? 0;
  useEffect(() => {
    if (!initialized || typeof window === 'undefined') return;
    let cancelled = false;
    let timerId: number | null = null;

    const OCR_STORAGE_KEY = 'inkfolio:ocr:config';
    const OCR_CHANGED_EVENT = 'inkfolio:ocr-config-changed';

    const hasAutoOcrEnabled = (): boolean => {
      try {
        if (typeof localStorage === 'undefined') return false;
        const raw = localStorage.getItem(OCR_STORAGE_KEY);
        if (!raw) return false;
        const parsed = JSON.parse(raw) as { autoIndex?: unknown };
        return parsed.autoIndex === true;
      } catch {
        return false;
      }
    };

    const scheduleIdleScan = (delayMs = 6000) => {
      if (cancelled) return;
      if (timerId !== null) window.clearTimeout(timerId);
      if (!hasAutoOcrEnabled()) return;
      timerId = window.setTimeout(() => {
        timerId = null;
        void runOnePage();
      }, delayMs);
    };

    const runOnePage = async () => {
      if (cancelled || autoOcrInFlightRef.current) return;
      if (Date.now() < autoOcrBackoffUntilRef.current) return;
      if (isPointerDrawingActive()) {
        scheduleIdleScan(4000);
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!hasAutoOcrEnabled()) return;

      const ocrMod = await import('./engine/handwritingOcr');
      if (cancelled) return;

      const cfg = ocrMod.loadOcrConfig();
      if (!cfg.autoIndex || !ocrMod.isOcrConfigReady(cfg)) return;
      const isRemoteOcrProvider = (): boolean => {
        if (cfg.provider === 'windows' || cfg.provider === 'local-math') return false;
        if (cfg.provider === 'ollama') {
          try {
            const host = new URL(cfg.endpoint).hostname.toLowerCase();
            if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
              return false;
            }
          } catch {
            return false;
          }
        }
        return true;
      };
      if (typeof navigator !== 'undefined' && navigator.onLine === false && isRemoteOcrProvider()) {
        return;
      }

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
        const fp = ocrMod.computeStrokesFingerprint(p.strokes);
        if (!fp) continue;
        if (p.ocrFingerprint === fp) continue;
        targetPage = p;
        targetFp = fp;
        break;
      }
      if (!targetPage) return;

      const hwStrokes = ocrMod.getHandwritingStrokesForOcr(targetPage.strokes);
      const rendered = ocrMod.renderStrokesToPngDataUrl(hwStrokes);
      if (!rendered) return;

      autoOcrInFlightRef.current = true;
      try {
        const text = await ocrMod.runHandwritingOcr(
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
        if (ocrMod.computeStrokesFingerprint(latestPage.strokes) !== targetFp) {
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
        autoOcrBackoffUntilRef.current = Date.now() + 60_000;
        console.warn('[InkFolio auto-ocr]', err);
      } finally {
        autoOcrInFlightRef.current = false;
      }
    };

    const onCfgChanged = () => {
      autoOcrBackoffUntilRef.current = 0;
      scheduleIdleScan(2500);
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === OCR_STORAGE_KEY) {
        autoOcrBackoffUntilRef.current = 0;
        scheduleIdleScan(2500);
      }
    };

    scheduleIdleScan(6000);
    window.addEventListener(OCR_CHANGED_EVENT, onCfgChanged);
    window.addEventListener('storage', onStorage);

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      window.removeEventListener(OCR_CHANGED_EVENT, onCfgChanged);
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
    const page =
      activeNb?.pages.find((p) => p.id === activePageId) ?? activeNb?.pages[0];
    if (!el || !page) return;
    const horizontalInset = focusMode ? 10 : 18;
    const available = Math.max(320, el.clientWidth - horizontalInset);
    setZoom(available / page.width);
  }, [activeNb, activePageId, focusMode, setZoom]);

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
          const st = useAppStore.getState();
          const nb = st.notebooks.find((n) => n.id === st.activeNotebookId);
          const page = nb?.pages.find((p) => p.id === st.activePageId) ?? nb?.pages[0];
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

    const isInteractiveControl = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      return Boolean(
        target.closest('button, a, [role="button"], [role="tab"], [role="menuitem"], summary')
      );
    };

    const hasOpenModal = () => {
      const st = useAppStore.getState();
      if (
        st.collabModalOpen ||
        st.helpModalOpen ||
        Boolean(st.conflictModalNotebookId) ||
        st.ocrModalOpen ||
        st.webdavModalOpen ||
        st.exportOpen ||
        st.activeRecallOpen ||
        st.newNotebookOpen ||
        st.pageOverviewOpen ||
        st.searchOpen ||
        st.trashModalOpen
      ) {
        return true;
      }
      return (
        typeof document !== 'undefined' &&
        Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'))
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;

      if (e.key === 'F11') {
        e.preventDefault();
        void toggleFocusMode();
        return;
      }

      if (mod && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setSearchOpen(true, '> ');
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
        setZoom(stepZoom(useAppStore.getState().zoom, 1));
        return;
      }

      if (mod && (e.key === '-' || e.code === 'NumpadSubtract')) {
        e.preventDefault();
        setZoom(stepZoom(useAppStore.getState().zoom, -1));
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
        if (st.activeRecallOpen) {
          e.preventDefault();
          st.setActiveRecallOpen(false);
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
        if (st.trashModalOpen) {
          e.preventDefault();
          st.setTrashModalOpen(false);
          return;
        }
        if (st.onboardingOpen) {
          e.preventDefault();
          st.setOnboardingOpen(false);
          return;
        }
      }

      if (isEditingText(e.target)) return;
      if (hasOpenModal()) return;

      if (e.code === 'Space' && !e.repeat) {
        if (isInteractiveControl(e.target)) return;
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

      if (
        !mod &&
        !e.altKey &&
        useAppStore.getState().selection &&
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight')
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        useAppStore.getState().moveSelection(dx, dy, !e.repeat);
        return;
      }

      if (e.key === 'Escape' && !e.defaultPrevented && useAppStore.getState().selection) {
        clearSelection();
        return;
      }

      if (e.key === 'Escape' && !e.defaultPrevented && useAppStore.getState().focusMode) {
        void toggleFocusMode(false);
        return;
      }

      if (e.key === 'Escape' && !e.defaultPrevented && useAppStore.getState().zenMode) {
        setZenMode(false);
        return;
      }

      if (e.altKey && !mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        toggleZenMode();
        return;
      }

      if (mod || e.altKey) return;

      if (e.key === '?') {
        e.preventDefault();
        setHelpModalOpen(!useAppStore.getState().helpModalOpen);
        return;
      }

      switch (e.key.toLowerCase()) {
        case 'p':
          setActiveTool('ballpoint');
          break;
        case 'f':
          setActiveTool('fountain');
          break;
        case 'c':
          setActiveTool('pencil');
          break;
        case 'h':
          setActiveTool('highlighter');
          break;
        case 'e':
          setActiveTool('eraser');
          break;
        case 'x':
          togglePenEraser();
          break;
        case 'g':
          setActiveTool('shape');
          break;
        case 'l':
          setActiveTool('lasso');
          break;
        case 's':
          setActiveTool('snip');
          break;
        case 't':
          setActiveTool('text');
          break;
        case 'm':
          setActiveTool('tape');
          break;
        case 'k':
          setActiveTool('laser');
          break;
        case 'r': {
          const st = useAppStore.getState();
          if (!st.ruler.visible && st.activePageId) {
            const anchor = findViewportCenterPageAnchor(st.activePageId, st.zoom);
            toggleRuler(anchor ?? undefined);
          } else {
            toggleRuler();
          }
          break;
        }
        case '1':
        case '2':
        case '3':
        case '4':
        case '5': {
          const idx = Number(e.key) - 1;
          const st = useAppStore.getState();
          const preset = st.penPresets[idx];
          if (preset) st.applyPenPreset(preset.id);
          break;
        }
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
    setZenMode,
    togglePenEraser,
    toggleZenMode,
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

  // Clipboard paste (images, external plain text -> TextBlock, or InkFolio selection)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      handleWindowPasteEvent(e, {
        targetPageId: activePageId ?? activeNb?.pages[0]?.id,
        getInternalClip: () => useAppStore.getState().clipboard,
        pasteClipboard,
        addImageFromFile,
        addTextFromClipboard: (pageId, text) => {
          const targetPage = activeNb?.pages.find((p) => p.id === pageId);
          addTextBlock(
            pageId,
            buildPastedTextBlock(text, targetPage?.width ?? 794, targetPage?.height ?? 1123)
          );
        },
      });
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [activeNb, activePageId, addImageFromFile, addTextBlock, pasteClipboard]);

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
      {!focusMode && !zenMode && (
        <>
          <TopBar onFitWidth={handleFitWidth} onToggleFocusMode={() => void toggleFocusMode()} />
          <TabBar />
        </>
      )}

      {zenMode && !focusMode && (
        <div
          data-testid="zen-exit-pill"
          className="fixed top-3 right-3 z-40 flex items-center gap-1 rounded-full border border-zinc-200/90 bg-white/90 px-2 py-1 shadow-lg backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/90"
        >
          <button
            type="button"
            disabled={!canUndo}
            onClick={undo}
            title={t('topbar.undo')}
            className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ArrowCounterClockwise size={14} />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={redo}
            title={t('topbar.redo')}
            className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ArrowClockwise size={14} />
          </button>
          <span className="h-4 w-px bg-zinc-200 dark:bg-zinc-700" />
          <button
            type="button"
            onClick={togglePenEraser}
            title={t('zen.quickPenEraser')}
            aria-label={t('zen.quickPenEraser')}
            className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
              activeTool === 'eraser'
                ? 'bg-blue-600 text-white'
                : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            {activeTool === 'eraser' ? <Eraser size={14} /> : <Pen size={14} />}
          </button>
          <button
            type="button"
            onClick={() => setActiveTool('shape')}
            title={t('tool.shape')}
            aria-label={t('tool.shape')}
            className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
              activeTool === 'shape'
                ? 'bg-blue-600 text-white'
                : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <Shapes size={14} />
          </button>
          <span className="h-4 w-px bg-zinc-200 dark:bg-zinc-700" />
          <button
            type="button"
            data-testid="zen-exit-btn"
            onClick={() => setZenMode(false)}
            title={t('app.exitZenTitle')}
            className="flex h-7 items-center gap-1 rounded-full bg-blue-600 px-2.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            <Feather size={13} />
            <span>{t('app.exitZen')}</span>
          </button>
        </div>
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
        {!focusMode && !zenMode && <Sidebar />}
        {!focusMode && !zenMode && pdfOutlineOpen && (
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
                style={{ paddingBottom: 'calc(7rem + var(--inkfolio-kb-inset, 0px))' }}
                className={`mx-auto flex min-w-fit flex-col items-center gap-7 pt-6 ${
                  focusMode || zenMode ? 'px-1' : 'px-2'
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

                {!collabReadOnly && (
                  <button
                    type="button"
                    onClick={() => addPage(activeNb.pages[activeNb.pages.length - 1]?.id)}
                    className="flex items-center gap-2 rounded-xl border border-dashed border-zinc-400/80 bg-white/60 px-5 py-2.5 text-xs font-medium text-zinc-600 hover:border-blue-500 hover:text-blue-600 dark:border-zinc-700 dark:bg-zinc-900/60 dark:text-zinc-300 transition-colors"
                    style={{ width: (activeNb.pages[0]?.width ?? 794) * zoom, justifyContent: 'center' }}
                  >
                    <Plus size={15} />
                    <span>{t('app.addPage')}</span>
                  </button>
                )}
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

          {collabInfo &&
            collabInfo.notebookId === activeNbId &&
            (collabReadOnly || collabInfo.isPresenter || activeRemotePresenter) && (
              <div
                data-testid="collab-status-pill"
                className="pointer-events-auto absolute top-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-zinc-200/90 bg-white/95 px-3 py-1.5 text-xs shadow-lg backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/95"
              >
                {collabReadOnly && (
                  <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300">
                    <Eye size={14} weight="fill" />
                    <span>{t('collab.readOnlyBadge')}</span>
                  </span>
                )}
                {collabInfo.isPresenter && (
                  <>
                    <span className="inline-flex items-center gap-1 font-medium text-indigo-600 dark:text-indigo-400">
                      <Broadcast size={14} weight="fill" />
                      <span>{t('collab.presentingLive')}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void import('./storage/collabSession').then(({ getActiveCollabSession }) => {
                          getActiveCollabSession()?.setPresenterMode(false);
                        });
                        setCollabInfo({ ...collabInfo, isPresenter: false });
                      }}
                      className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-200 dark:bg-indigo-950 dark:text-indigo-200"
                    >
                      {t('collab.presentStopShort')}
                    </button>
                  </>
                )}
                {activeRemotePresenter && !collabInfo.isPresenter && (
                  <>
                    {collabReadOnly && (
                      <span className="h-3.5 w-px bg-zinc-200 dark:bg-zinc-700" />
                    )}
                    <span className="text-zinc-700 dark:text-zinc-200">
                      {t('collab.presenterLive', { name: activeRemotePresenter.name })}
                    </span>
                    <button
                      type="button"
                      data-testid="collab-follow-btn"
                      onClick={() => {
                        const isFollowing =
                          collabInfo.followingPresenterId === activeRemotePresenter.clientId;
                        setCollabInfo({
                          ...collabInfo,
                          followingPresenterId: isFollowing
                            ? null
                            : activeRemotePresenter.clientId,
                        });
                      }}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                        collabInfo.followingPresenterId === activeRemotePresenter.clientId
                          ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                          : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200'
                      }`}
                    >
                      <NavigationArrow size={11} weight="fill" />
                      <span>
                        {collabInfo.followingPresenterId === activeRemotePresenter.clientId
                          ? t('collab.stopFollowing')
                          : t('collab.followPresenter')}
                      </span>
                    </button>
                  </>
                )}
              </div>
            )}

          {activeNb?.defaultPageSize === 'infinite' && !focusMode && !zenMode && (() => {
            const activeInfinitePage =
              activeNb.pages.find((p) => p.id === activePageId) ?? activeNb.pages[0];
            return activeInfinitePage ? (
              <Suspense fallback={null}>
                <InfiniteCanvasHud page={activeInfinitePage} scrollContainerRef={scrollRef} />
              </Suspense>
            ) : null;
          })()}
        </div>

        {splitNotebookId && !focusMode && !zenMode && (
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
      {zoomBoxVisible && activeNb && (() => {
        const targetPage =
          activeNb.pages.find((p) => p.id === activePageId) ?? activeNb.pages[0];
        return targetPage ? (
          <Suspense fallback={null}>
            <ZoomBoxPanel page={targetPage} />
          </Suspense>
        ) : null;
      })()}
      <Suspense fallback={null}>
        {searchOpen && <SearchModal />}
        {trashModalOpen && <TrashModal />}
        {pageOverviewOpen && <PageOverviewModal />}
        {newNotebookOpen && <NewNotebookModal />}
        {exportOpen && <ExportModal />}
        {activeRecallOpen && <ActiveRecallModal />}
        {webdavModalOpen && <WebDavSyncModal />}
        {ocrModalOpen && <OcrModal />}
        {helpModalOpen && <HelpModal />}
        {collabModalOpen && <CollabModal />}
        {onboardingOpen && !zenMode && <OnboardingTour />}
        {conflictModalNotebookId && <ConflictDiffModal />}
      </Suspense>
      <ToastHost />
    </div>
  );
}

export default App;
