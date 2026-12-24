import { Suspense, lazy, memo, useCallback, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  ArrowClockwise,
  ArrowsDownUp,
  BookmarkSimple,
  Copy,
  Eraser,
  Export,
  Eye,
  Image as ImageIcon,
  Lasso,
  Lock,
  LockOpen,
  MagicWand,
  Palette,
  Plus,
  Printer,
  Scissors,
  TextT,
  Trash,
  X,
} from '@phosphor-icons/react';
import {
  computeCanvasTileRect,
  type CanvasTileRect,
} from '../engine/infiniteCanvas';
import {
  detectInstantLassoGesture,
  isLeftMarginSwipe,
  isScratchOutGesture,
  selectByLasso,
} from '../engine/gestures';
import {
  LINE_SPACING_STEP,
  MAX_LINE_SPACING,
  MIN_LINE_SPACING,
  PAPER_TEMPLATES,
  SPACING_PRESET_LABELS,
  clampLineSpacing,
  findExactSpacingPreset,
  getSpacingForTemplate,
  renderPaperBackground,
} from '../engine/paperRenderer';
import { detectRulerEdgeLock, projectPointOntoRulerEdge } from '../engine/ruler';
import { recognizeShape } from '../engine/shapeRecognition';
import { adaptInkColor, getHighlighterComposite, getInkSwatches } from '../engine/smartColor';
import {
  computeBBox,
  computeShapeBBox,
  hitTestStroke,
  renderShape,
  renderStroke,
} from '../engine/strokeRenderer';
import { getTheme } from '../engine/themes';
import { useT, type TranslationKey } from '../i18n';
import { setPointerDrawingActive, useAppStore } from '../store/useAppStore';
import type { ImageBlock, Page, PaperTemplate, PenTool, ShapeData, Stroke, StrokePoint } from '../types/note';
import { RulerOverlay } from './RulerOverlay';
import { TextBlockItem } from './TextBlockItem';
import {
  PEN_TOOLS,
  clearActiveDirtyRect,
  computeAdaptiveMinDist,
  computePointsLogicalBounds,
  decodedImageCache,
  loadCachedAssetImage,
  logicalBoxToCanvasDirtyRect,
  shouldSkipPredictedTip,
  toLogicalPoint,
  type ActiveDirtyRect,
} from './pageCanvasUtils';

const PdfTextLayer = lazy(() =>
  import('./PdfTextLayer').then((m) => ({ default: m.PdfTextLayer }))
);

interface Props {
  page: Page;
  pageIndex: number;
  isLastPage: boolean;
  totalPages: number;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
}

function ImageBlockOverlay({
  pageId,
  block,
  zoom,
  isSelected,
  interactive,
}: {
  pageId: string;
  block: ImageBlock;
  zoom: number;
  isSelected: boolean;
  interactive: boolean;
}) {
  const { t } = useT();
  const { updateImageBlock, deleteImageBlock, snapshotHistory } = useAppStore();
  const cleanupPointerRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanupPointerRef.current?.(), []);

  const handleDrag = (e: React.PointerEvent) => {
    if (!interactive || block.locked) return;
    if (e.button !== 0 && e.pointerType !== 'pen') return;
    e.preventDefault();
    e.stopPropagation();
    cleanupPointerRef.current?.();
    const targetEl = e.currentTarget as HTMLElement;
    const pointerId = e.pointerId;
    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // Ignore if pointer capture unavailable
    }
    const sx = e.clientX;
    const sy = e.clientY;
    const ox = block.x;
    const oy = block.y;
    let snapshotted = false;
    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      const dx = (mv.clientX - sx) / zoom;
      const dy = (mv.clientY - sy) / zoom;
      if (!snapshotted && (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5)) {
        snapshotHistory();
        snapshotted = true;
      }
      updateImageBlock(
        pageId,
        block.id,
        { x: Math.max(0, ox + dx), y: Math.max(0, oy + dy) },
        false
      );
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try {
        if (targetEl.hasPointerCapture(pointerId)) targetEl.releasePointerCapture(pointerId);
      } catch {
        // Ignore
      }
      if (cleanupPointerRef.current === cleanup) {
        cleanupPointerRef.current = null;
      }
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      cleanup();
      if (snapshotted) {
        updateImageBlock(
          pageId,
          block.id,
          { x: Math.max(0, ox + (up.clientX - sx) / zoom), y: Math.max(0, oy + (up.clientY - sy) / zoom) },
          false
        );
      }
    };
    cleanupPointerRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleResize = (e: React.PointerEvent) => {
    if (block.locked) return;
    if (e.button !== 0 && e.pointerType !== 'pen') return;
    e.preventDefault();
    e.stopPropagation();
    cleanupPointerRef.current?.();
    const targetEl = e.currentTarget as HTMLElement;
    const pointerId = e.pointerId;
    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // Ignore
    }
    const sx = e.clientX;
    const sy = e.clientY;
    const ow = block.width;
    const oh = block.height;
    const ratio = ow / Math.max(1, oh);
    let snapshotted = false;

    const computeSize = (clientX: number, clientY: number, shiftKey: boolean) => {
      const dx = (clientX - sx) / zoom;
      const dy = (clientY - sy) / zoom;
      const minSide = 16;
      if (shiftKey) {
        return {
          width: Math.max(minSide, Math.round(ow + dx)),
          height: Math.max(minSide, Math.round(oh + dy)),
        };
      }
      if (Math.abs(dx) >= Math.abs(dy)) {
        const minW = Math.max(minSide, Math.round(minSide * ratio));
        const nw = Math.max(minW, Math.round(ow + dx));
        return { width: nw, height: Math.max(minSide, Math.round(nw / ratio)) };
      }
      const minH = Math.max(minSide, Math.round(minSide / ratio));
      const nh = Math.max(minH, Math.round(oh + dy));
      return { width: Math.max(minSide, Math.round(nh * ratio)), height: nh };
    };

    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      if (!snapshotted && (Math.abs(mv.clientX - sx) > 0.5 || Math.abs(mv.clientY - sy) > 0.5)) {
        snapshotHistory();
        snapshotted = true;
      }
      updateImageBlock(pageId, block.id, computeSize(mv.clientX, mv.clientY, mv.shiftKey), false);
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try {
        if (targetEl.hasPointerCapture(pointerId)) targetEl.releasePointerCapture(pointerId);
      } catch {
        // Ignore
      }
      if (cleanupPointerRef.current === cleanup) {
        cleanupPointerRef.current = null;
      }
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      cleanup();
      if (snapshotted) {
        updateImageBlock(pageId, block.id, computeSize(up.clientX, up.clientY, up.shiftKey), false);
      }
    };
    cleanupPointerRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const cycleOpacity = () => {
    const cur = block.opacity ?? 1;
    const next = cur > 0.75 ? 0.6 : cur > 0.4 ? 0.3 : 1;
    updateImageBlock(pageId, block.id, { opacity: next });
  };

  const rotate90 = () => {
    const next = ((block.rotation ?? 0) + 90) % 360;
    updateImageBlock(pageId, block.id, { rotation: next });
  };

  const toggleLock = () => {
    updateImageBlock(pageId, block.id, { locked: !block.locked });
  };

  return (
    <div
      onPointerDown={handleDrag}
      style={{
        left: block.x * zoom,
        top: block.y * zoom,
        width: block.width * zoom,
        height: block.height * zoom,
        transform: block.rotation ? `rotate(${block.rotation}deg)` : undefined,
        transformOrigin: 'center center',
        touchAction: 'none',
      }}
      className={`group absolute z-[5] rounded transition-all ${
        !interactive
          ? 'pointer-events-none'
          : block.locked
            ? isSelected
              ? 'pointer-events-auto cursor-default ring-2 ring-amber-500/90'
              : 'pointer-events-none'
            : isSelected
              ? 'pointer-events-auto cursor-move ring-2 ring-blue-500'
              : 'pointer-events-auto cursor-move hover:ring-1 hover:ring-blue-400/70'
      }`}
    >
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className={`absolute -top-9 right-0 items-center gap-1 rounded-lg border border-zinc-200 bg-white/95 px-1.5 py-1 shadow-md backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 ${
          isSelected ? 'flex' : 'hidden group-hover:flex'
        }`}
      >
        <button
          type="button"
          onClick={rotate90}
          title={t('page.rotateImage')}
          className="flex h-6 w-6 items-center justify-center rounded text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <ArrowClockwise size={13} />
        </button>
        <button
          type="button"
          onClick={cycleOpacity}
          title={t('page.imageOpacity', { pct: Math.round((block.opacity ?? 1) * 100) })}
          className="flex h-6 items-center gap-0.5 rounded px-1 text-[10px] font-semibold text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <Eye size={12} />
          <span>{Math.round((block.opacity ?? 1) * 100)}%</span>
        </button>
        <button
          type="button"
          onClick={toggleLock}
          title={block.locked ? t('page.unlockImage') : t('page.lockImage')}
          className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${
            block.locked
              ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
              : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
          }`}
        >
          {block.locked ? <Lock size={13} weight="fill" /> : <LockOpen size={13} />}
        </button>
        <button
          type="button"
          onClick={() => deleteImageBlock(pageId, block.id)}
          title={t('page.deleteImage')}
          className="flex h-6 w-6 items-center justify-center rounded text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50"
        >
          <Trash size={13} />
        </button>
      </div>
      {!block.locked && (
        <div
          onPointerDown={handleResize}
          title={t('page.resizeProportional')}
          className={`absolute bottom-0 right-0 h-3.5 w-3.5 cursor-nwse-resize rounded-tl bg-blue-600 ${
            isSelected ? 'block' : 'hidden group-hover:block'
          }`}
        />
      )}
    </div>
  );
}

let globalLastPenTime = 0;

export const PageCanvas = memo(function PageCanvas({
  page,
  pageIndex,
  isLastPage,
  totalPages,
  scrollContainerRef,
}: Props) {
  const { t } = useT();
  const {
    activeTool,
    toolConfigs,
    eraserMode,
    palmRejection,
    pressureEnabled,
    scratchOutEnabled,
    instantLassoEnabled,
    holdToShapeEnabled,
    zoom,
    themeId,
    darkMode,
    colorblindSafePalette,
    isActivePage,
    ruler,
    selection,
    clipboard,
    setZoom,
    setSelection,
    clearSelection,
    moveSelection,
    scaleSelection,
    recolorSelection,
    resizeSelectionStrokes,
    duplicateSelection,
    deleteSelection,
    copySelection,
    pasteClipboard,
    selectImageBlock,
    copyImageBlock,
    updateImageBlock,
    deleteImageBlock,
    addSpaceAt,
    splitPageAt,
    clearPage,
    setActivePage,
    addStroke,
    eraseStrokesByIds,
    eraseStrokesAtPoints,
    addTextBlock,
    addImageFromFile,
    autoAppendLastPage,
    expandInfinitePageBounds,
    addPage,
    addPageBefore,
    duplicatePage,
    deletePage,
    togglePageBookmark,
    setPageTemplate,
    setPageLineSpacing,
    setExportOpen,
    setOcrModalOpen,
    tapeColor,
    addTapeBlock,
    toggleTapeRevealed,
    deleteTapeBlock,
    requestAudioSeek,
    markStylusDetected,
    snapshotHistory,
    showToast,
    isInfiniteNotebook,
    audioPlaybackTime,
  } = useAppStore(
    useShallow((s) => ({
      activeTool: s.activeTool,
      toolConfigs: s.toolConfigs,
      eraserMode: s.eraserMode,
      palmRejection: s.palmRejection,
      pressureEnabled: s.pressureEnabled,
      scratchOutEnabled: s.scratchOutEnabled,
      instantLassoEnabled: s.instantLassoEnabled,
      holdToShapeEnabled: s.holdToShapeEnabled,
      zoom: s.zoom,
      themeId: s.themeId,
      darkMode: s.darkMode,
      colorblindSafePalette: s.colorblindSafePalette,
      isActivePage: s.activePageId === page.id,
      ruler: s.ruler.visible && s.activePageId === page.id ? s.ruler : null,
      selection: s.selection && s.selection.pageId === page.id ? s.selection : null,
      clipboard: s.clipboard,
      setZoom: s.setZoom,
      setSelection: s.setSelection,
      clearSelection: s.clearSelection,
      moveSelection: s.moveSelection,
      scaleSelection: s.scaleSelection,
      recolorSelection: s.recolorSelection,
      resizeSelectionStrokes: s.resizeSelectionStrokes,
      duplicateSelection: s.duplicateSelection,
      deleteSelection: s.deleteSelection,
      copySelection: s.copySelection,
      pasteClipboard: s.pasteClipboard,
      selectImageBlock: s.selectImageBlock,
      copyImageBlock: s.copyImageBlock,
      updateImageBlock: s.updateImageBlock,
      deleteImageBlock: s.deleteImageBlock,
      addSpaceAt: s.addSpaceAt,
      splitPageAt: s.splitPageAt,
      clearPage: s.clearPage,
      setActivePage: s.setActivePage,
      addStroke: s.addStroke,
      eraseStrokesByIds: s.eraseStrokesByIds,
      eraseStrokesAtPoints: s.eraseStrokesAtPoints,
      addTextBlock: s.addTextBlock,
      addImageFromFile: s.addImageFromFile,
      autoAppendLastPage: s.autoAppendLastPage,
      expandInfinitePageBounds: s.expandInfinitePageBounds,
      addPage: s.addPage,
      addPageBefore: s.addPageBefore,
      duplicatePage: s.duplicatePage,
      deletePage: s.deletePage,
      togglePageBookmark: s.togglePageBookmark,
      setPageTemplate: s.setPageTemplate,
      setPageLineSpacing: s.setPageLineSpacing,
      setExportOpen: s.setExportOpen,
      setOcrModalOpen: s.setOcrModalOpen,
      tapeColor: s.tapeColor,
      addTapeBlock: s.addTapeBlock,
      toggleTapeRevealed: s.toggleTapeRevealed,
      deleteTapeBlock: s.deleteTapeBlock,
      requestAudioSeek: s.requestAudioSeek,
      markStylusDetected: s.markStylusDetected,
      snapshotHistory: s.snapshotHistory,
      showToast: s.showToast,
      isInfiniteNotebook:
        s.notebooks.find((n) => n.id === s.activeNotebookId)?.defaultPageSize === 'infinite',
      audioPlaybackTime: s.audioPlaybackTime,
    }))
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement>(null);
  const committedCanvasRef = useRef<HTMLCanvasElement>(null);
  const activeCanvasRef = useRef<HTMLCanvasElement>(null);
  const predictedSvgRef = useRef<SVGSVGElement>(null);
  const predictedPathRef = useRef<SVGPathElement>(null);
  const activeCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const prepaintedStrokeRef = useRef<Stroke | null>(null);
  const stylusMarkedRef = useRef(false);
  const contextImageInputRef = useRef<HTMLInputElement>(null);
  const processEventsRef = useRef<(ev: PointerEvent, fromRawUpdate: boolean) => void>(() => {});

  const [isVisible, setIsVisible] = useState(pageIndex < 2);
  const [canvasEpoch, setCanvasEpoch] = useState(0);
  const [newlyCreatedTextId, setNewlyCreatedTextId] = useState<string | null>(null);
  const [tileRect, setTileRect] = useState<CanvasTileRect>(() => ({
    x: 0,
    y: 0,
    w: page.width,
    h: page.height,
    tiled: false,
  }));
  const isLargeCanvas = Math.max(page.width, page.height) > 2400;
  const effectiveTile: CanvasTileRect = isLargeCanvas && tileRect.tiled
    ? {
        x: Math.max(0, Math.min(page.width - 1, tileRect.x)),
        y: Math.max(0, Math.min(page.height - 1, tileRect.y)),
        w: Math.max(1, Math.min(page.width - Math.max(0, Math.min(page.width - 1, tileRect.x)), tileRect.w)),
        h: Math.max(1, Math.min(page.height - Math.max(0, Math.min(page.height - 1, tileRect.y)), tileRect.h)),
        tiled: true,
      }
    : { x: 0, y: 0, w: page.width, h: page.height, tiled: false };
  const tileRef = useRef<CanvasTileRect>(effectiveTile);
  useEffect(() => {
    tileRef.current = effectiveTile;
  });
  const [renderZoom, setRenderZoom] = useState(zoom);
  const [contextMenu, setContextMenu] = useState<{
    clientX: number;
    clientY: number;
    pageX: number;
    pageY: number;
    imageId: string | null;
    showTemplates: boolean;
  } | null>(null);
  const [addSpaceBar, setAddSpaceBar] = useState<{
    originY: number;
    currentY: number;
  } | null>(null);
  const contextAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextContextMenuRef = useRef(false);
  const activeDirtyRectRef = useRef<ActiveDirtyRect | null>(null);
  const lastMovePerfRef = useRef<number>(0);

  useEffect(() => {
    if (!addSpaceBar) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setAddSpaceBar(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [addSpaceBar]);

  useEffect(() => {
    if (!contextMenu) return;
    const onDismiss = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (target && target.closest('[data-inkfolio-context-menu="true"]')) return;
      setContextMenu(null);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('pointerdown', onDismiss, { capture: true });
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDismiss, { capture: true });
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  useEffect(() => {
    const timer = window.setTimeout(() => setRenderZoom(zoom), 110);
    return () => window.clearTimeout(timer);
  }, [zoom]);

  const committedStateRef = useRef<{
    scale: number;
    width: number;
    height: number;
    tileX: number;
    tileY: number;
    tileW: number;
    tileH: number;
    darkMode: boolean;
    imageBlocks: ImageBlock[];
    strokes: Stroke[];
  } | null>(null);
  const committedRafRef = useRef<number | null>(null);

  const lastPenTimeRef = useRef<number>(0);
  const touchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchDistRef = useRef<number | null>(null);
  const laserPointsRef = useRef<{ x: number; y: number; t: number }[]>([]);
  const laserRafRef = useRef<number | null>(null);
  const liveRafRef = useRef<number | null>(null);
  const liveDrawnCountRef = useRef<number>(0);
  const pendingErasePtsRef = useRef<{ x: number; y: number }[]>([]);
  const eraseRafRef = useRef<number | null>(null);

  // Mutable live-drawing refs (zero React re-renders during pen strokes)
  const drawingRef = useRef<{
    active: boolean;
    pointerId: number | null;
    mode: 'draw' | 'erase' | 'lasso' | 'pan' | 'laser' | 'tape' | null;
    tool: PenTool;
    points: StrokePoint[];
    snappedShape: ShapeData | null;
    lockedRulerEdge: 'top' | 'bottom' | null;
    dwellTimer: number | null;
    dwellAnchor: { x: number; y: number } | null;
    erasedAnything: boolean;
    panLast: { x: number; y: number } | null;
    rect: DOMRect | null;
    pathLen: number;
    liveAnchorX: number;
    liveAnchorY: number;
    usedRawUpdate: boolean;
    lastRawTime: number;
    isBarrelLasso: boolean;
  }>({
    active: false,
    pointerId: null,
    mode: null,
    tool: 'ballpoint',
    points: [],
    snappedShape: null,
    lockedRulerEdge: null,
    dwellTimer: null,
    dwellAnchor: null,
    erasedAnything: false,
    panLast: null,
    rect: null,
    pathLen: 0,
    liveAnchorX: 0,
    liveAnchorY: 0,
    usedRawUpdate: false,
    lastRawTime: 0,
    isBarrelLasso: false,
  });

  const cleanupWindowDragRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanupWindowDragRef.current?.(), []);

  // Mount/unmount canvases smoothly with IntersectionObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) {
            committedStateRef.current = null;
            activeCtxRef.current = null;
            cleanupWindowDragRef.current?.();
            if (drawingRef.current.active) {
              drawingRef.current.active = false;
              setPointerDrawingActive(false);
            }
          }
          setIsVisible(entry.isIntersecting);
        }
      },
      {
        root: scrollContainerRef.current,
        rootMargin: '600px 0px',
      }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [scrollContainerRef]);

  const canvasRecoveryRetriesRef = useRef(0);

  // Viewport-clipped tile tracking for large / infinite canvases (> 2400px)
  useEffect(() => {
    if (!isVisible || !isLargeCanvas) return;
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl) return;

    let rafId: number | null = null;
    const updateTile = () => {
      rafId = null;
      if (drawingRef.current.active) return;
      const pageEl = containerRef.current;
      if (!pageEl) return;
      const sRect = scrollEl.getBoundingClientRect();
      const pRect = pageEl.getBoundingClientRect();
      const vpLeft = sRect.left - pRect.left;
      const vpTop = sRect.top - pRect.top;
      const next = computeCanvasTileRect(
        page.width,
        page.height,
        vpLeft,
        vpTop,
        scrollEl.clientWidth,
        scrollEl.clientHeight,
        zoom
      );
      setTileRect((prev) =>
        prev.tiled === next.tiled &&
        prev.x === next.x &&
        prev.y === next.y &&
        prev.w === next.w &&
        prev.h === next.h
          ? prev
          : next
      );
    };

    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(updateTile);
    };

    schedule();
    scrollEl.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      scrollEl.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [isVisible, isLargeCanvas, page.width, page.height, zoom, scrollContainerRef]);

  const getPixelScale = useCallback(
    (maxDimension = 2560) => {
      const dpr = window.devicePixelRatio || 1;
      const rawScale = dpr * renderZoom;
      const maxDim = Math.max(effectiveTile.w, effectiveTile.h);
      const maxAllowedScale = maxDimension / Math.max(1, maxDim);
      return Math.max(0.25, Math.min(rawScale, maxAllowedScale));
    },
    [effectiveTile.w, effectiveTile.h, renderZoom]
  );

  const triggerCanvasRemount = useCallback(() => {
    committedStateRef.current = null;
    activeCtxRef.current = null;
    setCanvasEpoch((n) => n + 1);
  }, []);

  const getActiveCtx = useCallback((): CanvasRenderingContext2D | null => {
    const canvas = activeCanvasRef.current;
    if (!canvas) {
      activeCtxRef.current = null;
      return null;
    }
    if (activeCtxRef.current && activeCtxRef.current.canvas === canvas) {
      return activeCtxRef.current;
    }
    // Avoid `{ desynchronized: true }`: on Windows WebView2/DirectComposition,
    // multiple transparent desynchronized canvases exceed the hardware overlay limit
    // and evict to a solid black rectangle until scrolled/re-composited.
    const ctx = canvas.getContext('2d', { alpha: true }) ?? canvas.getContext('2d');
    activeCtxRef.current = ctx;
    return ctx;
  }, []);

  // Recover automatically if Chromium/WebView2 evicts or resets a 2D canvas GPU context
  // (which otherwise renders the white "sad face" broken-canvas placeholder).
  useEffect(() => {
    if (!isVisible) return;
    const canvases = [bgCanvasRef.current, committedCanvasRef.current, activeCanvasRef.current].filter(
      (c): c is HTMLCanvasElement => Boolean(c)
    );
    if (canvases.length === 0) return;

    let fallbackTimer: number | null = null;

    const clearFallbackTimer = () => {
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      committedStateRef.current = null;
      activeCtxRef.current = null;
      clearFallbackTimer();
      // If WebView2 never fires `contextrestored` on the evicted canvas element,
      // remount fresh <canvas> nodes after a short delay.
      fallbackTimer = window.setTimeout(() => {
        fallbackTimer = null;
        triggerCanvasRemount();
      }, 250);
    };

    const onContextRestored = () => {
      clearFallbackTimer();
      canvasRecoveryRetriesRef.current = 0;
      triggerCanvasRemount();
    };

    const checkLostContexts = () => {
      if (document.visibilityState === 'hidden') return;
      for (const c of canvases) {
        const ctx = c.getContext('2d') as
          | (CanvasRenderingContext2D & { isContextLost?: () => boolean })
          | null;
        if (!ctx || ctx.isContextLost?.()) {
          triggerCanvasRemount();
          return;
        }
      }
    };

    for (const c of canvases) {
      c.addEventListener('contextlost', onContextLost);
      c.addEventListener('contextrestored', onContextRestored);
    }
    document.addEventListener('visibilitychange', checkLostContexts);
    window.addEventListener('focus', checkLostContexts);

    return () => {
      clearFallbackTimer();
      for (const c of canvases) {
        c.removeEventListener('contextlost', onContextLost);
        c.removeEventListener('contextrestored', onContextRestored);
        // Explicitly release GPU backing store on unmount/off-screen/remount
        // so Chromium/WebView2 reclaims VRAM immediately instead of waiting for GC.
        c.width = 0;
        c.height = 0;
      }
      document.removeEventListener('visibilitychange', checkLostContexts);
      window.removeEventListener('focus', checkLostContexts);
    };
  }, [isVisible, canvasEpoch, triggerCanvasRemount]);

  // 1. Render Background Canvas (Paper + PDF)
  useEffect(() => {
    if (!isVisible) return;
    const canvas = bgCanvasRef.current;
    if (!canvas) return;

    const hasPdf = Boolean(page.pdfAssetId && page.pdfPageIndex);
    // Paper-only backgrounds do not need full 2560px VRAM backing stores;
    // capping non-PDF paper at 1600px cuts GPU memory ~60-73% per visible page.
    const scale = getPixelScale(hasPdf ? 2560 : 1600);
    canvas.width = Math.max(1, Math.round(effectiveTile.w * scale));
    canvas.height = Math.max(1, Math.round(effectiveTile.h * scale));

    const ctx = canvas.getContext('2d') as
      | (CanvasRenderingContext2D & { isContextLost?: () => boolean })
      | null;
    if (!ctx || ctx.isContextLost?.()) {
      if (canvasRecoveryRetriesRef.current < 3) {
        canvasRecoveryRetriesRef.current += 1;
        const retryTimer = window.setTimeout(() => triggerCanvasRemount(), 200);
        return () => window.clearTimeout(retryTimer);
      }
      return;
    }
    canvasRecoveryRetriesRef.current = 0;

    ctx.save();
    ctx.scale(scale, scale);
    if (effectiveTile.tiled) {
      ctx.translate(-effectiveTile.x, -effectiveTile.y);
    }
    renderPaperBackground(ctx, page.width, page.height, page.template, page.lineSpacing, themeId);
    ctx.restore();

    let cancelled = false;
    const abortController = new AbortController();
    if (page.pdfAssetId && page.pdfPageIndex) {
      const pdfAssetId = page.pdfAssetId;
      const pdfPageIndex = page.pdfPageIndex;
      const pdfCanvas = document.createElement('canvas');
      pdfCanvas.width = Math.max(1, Math.round(page.width * scale));
      pdfCanvas.height = Math.max(1, Math.round(page.height * scale));
      void import('../engine/pdfImport')
        .then(({ renderPdfPageToCanvas }) =>
          renderPdfPageToCanvas(
            pdfAssetId,
            pdfPageIndex,
            pdfCanvas,
            page.width,
            scale,
            () => cancelled,
            abortController.signal
          )
        )
        .then(() => {
          if (cancelled) return;
          ctx.save();
          if (darkMode) {
            ctx.filter = 'invert(0.88) hue-rotate(180deg)';
          }
          if (effectiveTile.tiled) {
            ctx.drawImage(pdfCanvas, -effectiveTile.x * scale, -effectiveTile.y * scale);
          } else {
            ctx.drawImage(pdfCanvas, 0, 0);
          }
          ctx.restore();
        })
        .catch(() => {
          // PDF page render failed silently
        });
    }

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [isVisible, canvasEpoch, page.width, page.height, page.template, page.lineSpacing, page.pdfAssetId, page.pdfPageIndex, themeId, darkMode, getPixelScale, triggerCanvasRemount, effectiveTile.tiled, effectiveTile.x, effectiveTile.y, effectiveTile.w, effectiveTile.h]);

  // 2. Render Committed Canvas (Cached Images + Incremental & Chunked Strokes)
  useEffect(() => {
    if (!isVisible) return;
    const canvas = committedCanvasRef.current;
    if (!canvas) return;

    const tile = tileRef.current;
    const scale = getPixelScale();
    const targetW = Math.max(1, Math.round(tile.w * scale));
    const targetH = Math.max(1, Math.round(tile.h * scale));

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (committedRafRef.current !== null) {
      window.cancelAnimationFrame(committedRafRef.current);
      committedRafRef.current = null;
    }

    const prev = committedStateRef.current;
    const canAppendOnly =
      prev !== null &&
      canvas.width === targetW &&
      canvas.height === targetH &&
      prev.scale === scale &&
      prev.width === page.width &&
      prev.height === page.height &&
      prev.tileX === tile.x &&
      prev.tileY === tile.y &&
      prev.tileW === tile.w &&
      prev.tileH === tile.h &&
      prev.darkMode === darkMode &&
      prev.imageBlocks === page.imageBlocks &&
      page.strokes.length > prev.strokes.length &&
      (prev.strokes.length === 0 ||
        page.strokes[prev.strokes.length - 1] === prev.strokes[prev.strokes.length - 1]);

    if (canAppendOnly) {
      const prepainted = prepaintedStrokeRef.current;
      prepaintedStrokeRef.current = null;
      ctx.save();
      ctx.scale(scale, scale);
      if (tile.tiled) {
        ctx.translate(-tile.x, -tile.y);
      }
      for (let i = prev.strokes.length; i < page.strokes.length; i++) {
        const s = page.strokes[i];
        if (prepainted && s === prepainted) continue;
        if (
          tile.tiled &&
          (s.bbox.maxX < tile.x - 16 ||
            s.bbox.minX > tile.x + tile.w + 16 ||
            s.bbox.maxY < tile.y - 16 ||
            s.bbox.minY > tile.y + tile.h + 16)
        ) {
          continue;
        }
        renderStroke(ctx, s, darkMode);
      }
      ctx.restore();
      committedStateRef.current = {
        scale,
        width: page.width,
        height: page.height,
        tileX: tile.x,
        tileY: tile.y,
        tileW: tile.w,
        tileH: tile.h,
        darkMode,
        imageBlocks: page.imageBlocks,
        strokes: page.strokes,
      };
      return;
    }

    prepaintedStrokeRef.current = null;
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    committedStateRef.current = null;

    let cancelled = false;

    const paintSynchronouslyOrChunked = (imgs: (HTMLImageElement | null)[]) => {
      if (cancelled) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (imgs.length > 0) {
        ctx.save();
        ctx.scale(scale, scale);
        if (tile.tiled) {
          ctx.translate(-tile.x, -tile.y);
        }
        page.imageBlocks.forEach((ib, idx) => {
          const img = imgs[idx];
          if (!img) return;
          ctx.save();
          if (ib.opacity !== undefined && ib.opacity < 1) {
            ctx.globalAlpha = ib.opacity;
          }
          if (ib.rotation) {
            const cx = ib.x + ib.width / 2;
            const cy = ib.y + ib.height / 2;
            ctx.translate(cx, cy);
            ctx.rotate((ib.rotation * Math.PI) / 180);
            ctx.drawImage(img, -ib.width / 2, -ib.height / 2, ib.width, ib.height);
          } else {
            ctx.drawImage(img, ib.x, ib.y, ib.width, ib.height);
          }
          ctx.restore();
        });
        ctx.restore();
      }

      const strokes = page.strokes;
      const shouldDrawStroke = (s: Stroke) =>
        !tile.tiled ||
        !(
          s.bbox.maxX < tile.x - 16 ||
          s.bbox.minX > tile.x + tile.w + 16 ||
          s.bbox.maxY < tile.y - 16 ||
          s.bbox.minY > tile.y + tile.h + 16
        );

      if (strokes.length <= 150) {
        ctx.save();
        ctx.scale(scale, scale);
        if (tile.tiled) {
          ctx.translate(-tile.x, -tile.y);
        }
        for (const stroke of strokes) {
          if (shouldDrawStroke(stroke)) {
            renderStroke(ctx, stroke, darkMode);
          }
        }
        ctx.restore();
        committedStateRef.current = {
          scale,
          width: page.width,
          height: page.height,
          tileX: tile.x,
          tileY: tile.y,
          tileW: tile.w,
          tileH: tile.h,
          darkMode,
          imageBlocks: page.imageBlocks,
          strokes,
        };
        return;
      }

      let idx = 0;
      const paintSlice = (budgetMs: number) => {
        const t0 = performance.now();
        ctx.save();
        ctx.scale(scale, scale);
        if (tile.tiled) {
          ctx.translate(-tile.x, -tile.y);
        }
        while (idx < strokes.length) {
          const s = strokes[idx++];
          if (shouldDrawStroke(s)) {
            renderStroke(ctx, s, darkMode);
          }
          if (idx % 24 === 0 && performance.now() - t0 > budgetMs) {
            break;
          }
        }
        ctx.restore();
      };

      // Paint first 14ms synchronously so cached Path2D pages redraw with zero blank flicker
      paintSlice(14);
      if (idx >= strokes.length) {
        committedStateRef.current = {
          scale,
          width: page.width,
          height: page.height,
          tileX: tile.x,
          tileY: tile.y,
          tileW: tile.w,
          tileH: tile.h,
          darkMode,
          imageBlocks: page.imageBlocks,
          strokes,
        };
        return;
      }

      const stepChunk = () => {
        if (cancelled) return;
        paintSlice(12);
        if (idx < strokes.length) {
          committedRafRef.current = window.requestAnimationFrame(stepChunk);
        } else {
          committedRafRef.current = null;
          committedStateRef.current = {
            scale,
            width: page.width,
            height: page.height,
            tileX: tile.x,
            tileY: tile.y,
            tileW: tile.w,
            tileH: tile.h,
            darkMode,
            imageBlocks: page.imageBlocks,
            strokes,
          };
        }
      };
      committedRafRef.current = window.requestAnimationFrame(stepChunk);
    };

    if (page.imageBlocks.length === 0) {
      paintSynchronouslyOrChunked([]);
    } else if (page.imageBlocks.every((ib) => decodedImageCache.has(ib.assetId))) {
      paintSynchronouslyOrChunked(
        page.imageBlocks.map((ib) => decodedImageCache.get(ib.assetId) ?? null)
      );
    } else {
      void Promise.all(page.imageBlocks.map((ib) => loadCachedAssetImage(ib.assetId))).then(
        (imgs) => {
          paintSynchronouslyOrChunked(imgs);
        }
      );
    }

    return () => {
      cancelled = true;
      if (committedRafRef.current !== null) {
        window.cancelAnimationFrame(committedRafRef.current);
        committedRafRef.current = null;
      }
    };
  }, [isVisible, canvasEpoch, page.width, page.height, page.strokes, page.imageBlocks, darkMode, getPixelScale, effectiveTile.tiled, effectiveTile.x, effectiveTile.y, effectiveTile.w, effectiveTile.h]);

  // 3. Size Active Canvas & initialize context upfront
  useEffect(() => {
    if (!isVisible) {
      activeCtxRef.current = null;
      return;
    }
    const canvas = activeCanvasRef.current;
    if (!canvas) return;
    const scale = getPixelScale();
    const targetW = Math.max(1, Math.round(effectiveTile.w * scale));
    const targetH = Math.max(1, Math.round(effectiveTile.h * scale));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    getActiveCtx();
  }, [isVisible, canvasEpoch, effectiveTile.w, effectiveTile.h, getPixelScale, getActiveCtx]);

  const drawIncrementalPenPoints = useCallback(
    (initialDot = false) => {
      const canvas = activeCanvasRef.current;
      const ctx = getActiveCtx();
      const d = drawingRef.current;
      if (!canvas || !ctx || !d.active || d.mode !== 'draw' || d.snappedShape) return;
      if (d.tool === 'highlighter' || d.points.length === 0) return;

      const scale = getPixelScale();
      const cfg = toolConfigs[d.tool];
      const adapted = adaptInkColor(cfg.color, darkMode);
      const base = d.tool === 'fountain' ? cfg.size * 1.05 : cfg.size;
      const computeLiveWidth = (pressure: number) => {
        if (!pressureEnabled) return Math.max(1, base * 0.9);
        const factor =
          d.tool === 'fountain'
            ? 0.42 + pressure * 0.95
            : d.tool === 'pencil'
              ? 0.65 + pressure * 0.55
              : 0.55 + pressure * 0.72;
        return Math.max(1, base * factor);
      };

      const alpha = d.tool === 'pencil' ? cfg.opacity * 0.78 : cfg.opacity;

      if (initialDot) {
        const p0 = d.points[0];
        ctx.save();
        ctx.scale(scale, scale);
        if (tileRef.current.tiled) {
          ctx.translate(-tileRef.current.x, -tileRef.current.y);
        }
        ctx.fillStyle = adapted;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(p0.x, p0.y, computeLiveWidth(p0.pressure) / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        d.liveAnchorX = p0.x;
        d.liveAnchorY = p0.y;
        liveDrawnCountRef.current = 1;
        return;
      }

      const startIdx = Math.max(1, liveDrawnCountRef.current);
      if (startIdx >= d.points.length) return;

      let ax = d.liveAnchorX;
      let ay = d.liveAnchorY;
      let batchWidth: number | null = null;

      ctx.save();
      ctx.scale(scale, scale);
      if (tileRef.current.tiled) {
        ctx.translate(-tileRef.current.x, -tileRef.current.y);
      }
      ctx.strokeStyle = adapted;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = alpha;

      for (let i = startIdx; i < d.points.length; i++) {
        const pPrev = d.points[i - 1];
        const pCurr = d.points[i];
        const midX = (pPrev.x + pCurr.x) / 2;
        const midY = (pPrev.y + pCurr.y) / 2;
        const qWidth = Math.round(computeLiveWidth(pCurr.pressure) * 3) / 3;

        if (batchWidth === null) {
          batchWidth = qWidth;
          ctx.lineWidth = batchWidth;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
        } else if (qWidth !== batchWidth) {
          ctx.stroke();
          batchWidth = qWidth;
          ctx.lineWidth = batchWidth;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
        }

        ctx.quadraticCurveTo(pPrev.x, pPrev.y, midX, midY);
        ax = midX;
        ay = midY;
      }

      if (batchWidth !== null) {
        ctx.stroke();
      }
      ctx.restore();

      d.liveAnchorX = ax;
      d.liveAnchorY = ay;
      liveDrawnCountRef.current = d.points.length;
    },
    [darkMode, getActiveCtx, getPixelScale, pressureEnabled, toolConfigs]
  );

  const drawLivePreview = useCallback(() => {
    const canvas = activeCanvasRef.current;
    const ctx = getActiveCtx();
    if (!canvas || !ctx) return;

    const scale = getPixelScale();
    const tileOffX = tileRef.current.tiled ? tileRef.current.x : 0;
    const tileOffY = tileRef.current.tiled ? tileRef.current.y : 0;
    const d = drawingRef.current;
    if (!d.active) {
      clearActiveDirtyRect(ctx, canvas, activeDirtyRectRef.current);
      activeDirtyRectRef.current = null;
      liveDrawnCountRef.current = 0;
      return;
    }

    if (d.mode === 'tape') {
      clearActiveDirtyRect(ctx, canvas, activeDirtyRectRef.current);
      activeDirtyRectRef.current = null;
      liveDrawnCountRef.current = 0;
      if (d.points.length >= 2) {
        const p0 = d.points[0];
        const p1 = d.points[d.points.length - 1];
        const rx = Math.min(p0.x, p1.x);
        const ry = Math.min(p0.y, p1.y);
        const rw = Math.abs(p1.x - p0.x);
        const rh = Math.max(20, Math.abs(p1.y - p0.y));
        ctx.save();
        ctx.scale(scale, scale);
        if (tileRef.current.tiled) {
          ctx.translate(-tileOffX, -tileOffY);
        }
        ctx.fillStyle = tapeColor;
        ctx.globalAlpha = 0.72;
        ctx.fillRect(rx, ry, rw, rh);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.restore();
        activeDirtyRectRef.current = logicalBoxToCanvasDirtyRect(
          rx,
          ry,
          rx + rw,
          ry + rh,
          6,
          tileOffX,
          tileOffY,
          scale,
          canvas.width,
          canvas.height
        );
      }
      return;
    }

    if (d.mode === 'lasso') {
      clearActiveDirtyRect(ctx, canvas, activeDirtyRectRef.current);
      activeDirtyRectRef.current = null;
      liveDrawnCountRef.current = 0;
      if (d.points.length >= 2) {
        ctx.save();
        ctx.scale(scale, scale);
        if (tileRef.current.tiled) {
          ctx.translate(-tileOffX, -tileOffY);
        }
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([6, 4]);
        ctx.fillStyle = 'rgba(37, 99, 235, 0.08)';
        ctx.beginPath();
        ctx.moveTo(d.points[0].x, d.points[0].y);
        for (let i = 1; i < d.points.length; i++) {
          ctx.lineTo(d.points[i].x, d.points[i].y);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        const bounds = computePointsLogicalBounds(d.points);
        if (bounds) {
          activeDirtyRectRef.current = logicalBoxToCanvasDirtyRect(
            bounds.minX,
            bounds.minY,
            bounds.maxX,
            bounds.maxY,
            8,
            tileOffX,
            tileOffY,
            scale,
            canvas.width,
            canvas.height
          );
        }
      }
      return;
    }

    if (d.mode !== 'draw') return;

    const cfg = toolConfigs[d.tool];
    if (d.snappedShape) {
      predictedPathRef.current?.setAttribute('d', '');
      if (predictedSvgRef.current) predictedSvgRef.current.style.display = 'none';
      clearActiveDirtyRect(ctx, canvas, activeDirtyRectRef.current);
      activeDirtyRectRef.current = null;
      liveDrawnCountRef.current = 0;
      ctx.save();
      ctx.scale(scale, scale);
      if (tileRef.current.tiled) {
        ctx.translate(-tileOffX, -tileOffY);
      }
      renderShape(ctx, d.snappedShape, cfg.color, cfg.size, cfg.opacity, d.tool, darkMode);
      ctx.restore();
      const sBox = computeShapeBBox(d.snappedShape);
      activeDirtyRectRef.current = logicalBoxToCanvasDirtyRect(
        sBox.minX,
        sBox.minY,
        sBox.maxX,
        sBox.maxY,
        cfg.size * 2 + 12,
        tileOffX,
        tileOffY,
        scale,
        canvas.width,
        canvas.height
      );
      return;
    }

    if (d.points.length === 0) return;

    // Fast GPU polyline preview for highlighter with dirty-rect clearing so long continuous drags keep uniform alpha
    if (d.tool === 'highlighter') {
      clearActiveDirtyRect(ctx, canvas, activeDirtyRectRef.current);
      activeDirtyRectRef.current = null;
      liveDrawnCountRef.current = d.points.length;
      ctx.save();
      ctx.scale(scale, scale);
      if (tileRef.current.tiled) {
        ctx.translate(-tileOffX, -tileOffY);
      }
      ctx.strokeStyle = cfg.color;
      ctx.lineWidth = cfg.size * 3.1;
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = darkMode ? 0.34 : 0.42;
      ctx.globalCompositeOperation = getHighlighterComposite(darkMode);
      ctx.beginPath();
      ctx.moveTo(d.points[0].x, d.points[0].y);
      if (d.points.length === 1) {
        ctx.lineTo(d.points[0].x + 0.01, d.points[0].y);
      } else {
        for (let i = 1; i < d.points.length - 1; i++) {
          const p0 = d.points[i];
          const p1 = d.points[i + 1];
          ctx.quadraticCurveTo(p0.x, p0.y, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
        }
        const last = d.points[d.points.length - 1];
        ctx.lineTo(last.x, last.y);
      }
      ctx.stroke();
      ctx.restore();
      const bounds = computePointsLogicalBounds(d.points);
      if (bounds) {
        activeDirtyRectRef.current = logicalBoxToCanvasDirtyRect(
          bounds.minX,
          bounds.minY,
          bounds.maxX,
          bounds.maxY,
          cfg.size * 3.1 + 10,
          tileOffX,
          tileOffY,
          scale,
          canvas.width,
          canvas.height
        );
      }
    }
  }, [darkMode, getActiveCtx, getPixelScale, tapeColor, toolConfigs]);

  const scheduleLivePreview = useCallback(() => {
    if (liveRafRef.current !== null) return;
    liveRafRef.current = window.requestAnimationFrame(() => {
      liveRafRef.current = null;
      drawLivePreview();
    });
  }, [drawLivePreview]);

  const flushPendingErase = useCallback(() => {
    const pts = pendingErasePtsRef.current;
    if (pts.length === 0) return;
    pendingErasePtsRef.current = [];
    const radius = eraserMode === 'partial' ? 10 : 14;
    const erased = eraseStrokesAtPoints(
      page.id,
      pts,
      radius,
      eraserMode,
      !drawingRef.current.erasedAnything
    );
    if (erased) {
      drawingRef.current.erasedAnything = true;
    }
  }, [eraseStrokesAtPoints, eraserMode, page.id]);

  const scheduleEraseFlush = useCallback(() => {
    if (eraseRafRef.current !== null) return;
    eraseRafRef.current = window.requestAnimationFrame(() => {
      eraseRafRef.current = null;
      flushPendingErase();
    });
  }, [flushPendingErase]);

  const clearDwellTimer = useCallback(() => {
    if (drawingRef.current.dwellTimer !== null) {
      window.clearTimeout(drawingRef.current.dwellTimer);
      drawingRef.current.dwellTimer = null;
    }
  }, []);

  const scheduleDwellCheck = useCallback(
    (pt: StrokePoint) => {
      if (!holdToShapeEnabled || drawingRef.current.lockedRulerEdge) return;
      const d = drawingRef.current;
      if (d.snappedShape) return;

      if (!d.dwellAnchor || Math.hypot(pt.x - d.dwellAnchor.x, pt.y - d.dwellAnchor.y) > 6) {
        clearDwellTimer();
        d.dwellAnchor = { x: pt.x, y: pt.y };
        d.dwellTimer = window.setTimeout(() => {
          if (!d.active || d.mode !== 'draw' || d.snappedShape) return;
          const shape = recognizeShape(d.points);
          if (shape) {
            d.snappedShape = shape;
            drawLivePreview();
            showToast(t('toast.shapeSnapped'));
          }
        }, 420);
      }
    },
    [clearDwellTimer, drawLivePreview, holdToShapeEnabled, showToast, t]
  );

  const renderLaserLoop = useCallback(
    function tick() {
      const canvas = activeCanvasRef.current;
      const ctx = getActiveCtx();
      if (!canvas || !ctx) {
        laserRafRef.current = null;
        return;
      }

    const now = performance.now();
    const LIFETIME = 900;
    laserPointsRef.current = laserPointsRef.current.filter((p) => now - p.t < LIFETIME);

    if (!drawingRef.current.active || drawingRef.current.mode === 'laser') {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    const pts = laserPointsRef.current;
    if (pts.length >= 2) {
      const scale = getPixelScale();
      ctx.save();
      ctx.scale(scale, scale);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 1; i < pts.length; i++) {
        const age = now - pts[i].t;
        const alpha = Math.max(0, 1 - age / LIFETIME);
        ctx.strokeStyle = `rgba(239, 68, 68, ${(alpha * 0.45).toFixed(3)})`;
        ctx.lineWidth = 8 * alpha + 2;
        ctx.beginPath();
        ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
        ctx.lineTo(pts[i].x, pts[i].y);
        ctx.stroke();

        ctx.strokeStyle = `rgba(255, 255, 255, ${(alpha * 0.9).toFixed(3)})`;
        ctx.lineWidth = 2.6 * alpha + 0.8;
        ctx.beginPath();
        ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
        ctx.lineTo(pts[i].x, pts[i].y);
        ctx.stroke();
      }
      const head = pts[pts.length - 1];
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(head.x, head.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (pts.length > 0 || (drawingRef.current.active && drawingRef.current.mode === 'laser')) {
      laserRafRef.current = window.requestAnimationFrame(tick);
    } else {
      laserRafRef.current = null;
    }
  },
  [getActiveCtx, getPixelScale]
  );

  const processPointerEvents = useCallback(
    (nativeEv: PointerEvent, fromRawUpdate: boolean) => {
      const d = drawingRef.current;
      if (!d.active || d.pointerId !== nativeEv.pointerId) return;
      const canvas = activeCanvasRef.current;
      if (!canvas) return;

      if (d.mode === 'pan') {
        if (!fromRawUpdate && d.panLast && scrollContainerRef.current) {
          const dx = nativeEv.clientX - d.panLast.x;
          const dy = nativeEv.clientY - d.panLast.y;
          scrollContainerRef.current.scrollLeft -= dx;
          scrollContainerRef.current.scrollTop -= dy;
          d.panLast = { x: nativeEv.clientX, y: nativeEv.clientY };
        }
        return;
      }

      const rect = d.rect ?? canvas.getBoundingClientRect();
      if (!d.rect) d.rect = rect;

      const coalesced = nativeEv.getCoalescedEvents ? nativeEv.getCoalescedEvents() : [nativeEv];
      const events = coalesced.length > 0 ? coalesced : [nativeEv];
      let addedPoint = false;
      const nowPerf = performance.now();
      const frameDeltaMs = lastMovePerfRef.current > 0 ? nowPerf - lastMovePerfRef.current : 0;
      if (!fromRawUpdate) {
        lastMovePerfRef.current = nowPerf;
      }
      const highCpuContention = shouldSkipPredictedTip(frameDeltaMs);

      for (const ev of events) {
        if (!fromRawUpdate && d.usedRawUpdate && ev.timeStamp > 0 && ev.timeStamp <= d.lastRawTime) {
          continue;
        }
        if (fromRawUpdate) {
          d.usedRawUpdate = true;
          if (ev.timeStamp > d.lastRawTime) {
            d.lastRawTime = ev.timeStamp;
          }
        }

        const rawPt = toLogicalPoint(ev, rect, zoom, pressureEnabled);
        if (d.mode === 'laser') {
          laserPointsRef.current.push({ x: rawPt.x, y: rawPt.y, t: performance.now() });
          continue;
        }
        if (d.mode === 'erase') {
          pendingErasePtsRef.current.push({ x: rawPt.x, y: rawPt.y });
          continue;
        }

        const pt =
          d.mode === 'draw' && d.lockedRulerEdge && ruler && isActivePage
            ? {
                ...rawPt,
                ...projectPointOntoRulerEdge(
                  rawPt,
                  ruler,
                  d.lockedRulerEdge,
                  Math.max(1, toolConfigs[d.tool].size * 0.4)
                ),
              }
            : rawPt;

        if (d.mode === 'draw' && d.snappedShape) {
          if (d.snappedShape.kind === 'line' || d.snappedShape.kind === 'arrow') {
            d.snappedShape = {
              ...d.snappedShape,
              points: [d.snappedShape.points[0], { x: pt.x, y: pt.y }],
            };
          } else if (d.snappedShape.kind === 'circle' || d.snappedShape.kind === 'ellipse') {
            const cx = d.snappedShape.cx ?? pt.x;
            const cy = d.snappedShape.cy ?? pt.y;
            const r = Math.max(10, Math.hypot(pt.x - cx, pt.y - cy));
            d.snappedShape = { ...d.snappedShape, rx: r, ry: r };
          }
          continue;
        }

        const last = d.points[d.points.length - 1];
        const scaledMinDist = computeAdaptiveMinDist(d.points.length, zoom, highCpuContention);
        const minDistSq = scaledMinDist * scaledMinDist;
        const dx = last ? pt.x - last.x : 0;
        const dy = last ? pt.y - last.y : 0;
        const distSq = dx * dx + dy * dy;

        if (!last || distSq >= minDistSq) {
          d.points.push(pt);
          if (last) {
            d.pathLen += Math.sqrt(distSq);
          }
          addedPoint = true;
        }
      }

      if (d.mode === 'draw' && !d.snappedShape) {
        if (d.points.length > 120 || d.pathLen > 650) {
          clearDwellTimer();
        } else if (addedPoint) {
          scheduleDwellCheck(d.points[d.points.length - 1]);
        }
      }

      if (d.mode === 'erase') {
        scheduleEraseFlush();
      } else if (d.mode === 'draw' && !d.snappedShape && d.tool !== 'highlighter') {
        drawIncrementalPenPoints(false);
        // Transient 1-2 point predicted stroke tip updated only on pointermove (never pointerrawupdate)
        // and skipped during brief CPU contention spikes (> 18ms frame delta) to keep main thread fluid
        const predEl = predictedPathRef.current;
        const predSvg = predictedSvgRef.current;
        if (!fromRawUpdate && predEl && predSvg) {
          const predictedRaw =
            !highCpuContention && typeof nativeEv.getPredictedEvents === 'function'
              ? nativeEv.getPredictedEvents().slice(0, 2)
              : [];
          if (predictedRaw.length > 0 && d.points.length > 0) {
            const cfg = toolConfigs[d.tool];
            const adapted = adaptInkColor(cfg.color, darkMode);
            const alpha = d.tool === 'pencil' ? cfg.opacity * 0.78 : cfg.opacity;
            const lastPt = d.points[d.points.length - 1];
            const baseW = d.tool === 'pencil' ? cfg.size * 0.85 : cfg.size;
            const p = Math.min(1, Math.max(0.05, lastPt.pressure));
            const factor = !pressureEnabled
              ? 1
              : d.tool === 'fountain'
                ? 0.4 + p * 1.15
                : d.tool === 'pencil'
                  ? 0.65 + p * 0.65
                  : 0.78 + p * 0.42;
            const width = Math.max(1, baseW * factor);
            // Start strictly at lastPt (not liveAnchor) so translucent/pencil strokes never double-darken
            let pathD = `M ${lastPt.x.toFixed(1)} ${lastPt.y.toFixed(1)}`;
            for (const pev of predictedRaw) {
              const rawP = toLogicalPoint(pev, rect, zoom, pressureEnabled);
              const projected =
                d.lockedRulerEdge && ruler && isActivePage
                  ? {
                      ...rawP,
                      ...projectPointOntoRulerEdge(
                        rawP,
                        ruler,
                        d.lockedRulerEdge,
                        Math.max(1, cfg.size * 0.4)
                      ),
                    }
                  : rawP;
              pathD += ` L ${projected.x.toFixed(1)} ${projected.y.toFixed(1)}`;
            }
            predEl.setAttribute('d', pathD);
            predEl.setAttribute('stroke', adapted);
            predEl.setAttribute('stroke-width', width.toFixed(2));
            predEl.setAttribute('stroke-opacity', alpha.toFixed(2));
            predSvg.style.display = 'block';
          } else {
            predEl.setAttribute('d', '');
            predSvg.style.display = 'none';
          }
        }
      } else if (d.mode === 'draw' || d.mode === 'lasso' || d.mode === 'tape') {
        predictedPathRef.current?.setAttribute('d', '');
        if (predictedSvgRef.current) predictedSvgRef.current.style.display = 'none';
        scheduleLivePreview();
      }
    },
    [
      clearDwellTimer,
      darkMode,
      drawIncrementalPenPoints,
      isActivePage,
      pressureEnabled,
      ruler,
      scheduleDwellCheck,
      scheduleEraseFlush,
      scheduleLivePreview,
      scrollContainerRef,
      toolConfigs,
      zoom,
    ]
  );

  useEffect(() => {
    processEventsRef.current = processPointerEvents;
  }, [processPointerEvents]);

  useEffect(() => {
    if (!isVisible || typeof window === 'undefined' || !('onpointerrawupdate' in window)) {
      return;
    }
    const canvas = activeCanvasRef.current;
    if (!canvas) return;
    const onRawUpdate = (ev: Event) => {
      processEventsRef.current(ev as PointerEvent, true);
    };
    canvas.addEventListener('pointerrawupdate', onRawUpdate);
    return () => {
      canvas.removeEventListener('pointerrawupdate', onRawUpdate);
    };
  }, [isVisible, canvasEpoch]);

  useEffect(() => {
    return () => {
      if (laserRafRef.current !== null) {
        window.cancelAnimationFrame(laserRafRef.current);
      }
      if (liveRafRef.current !== null) {
        window.cancelAnimationFrame(liveRafRef.current);
      }
      if (eraseRafRef.current !== null) {
        window.cancelAnimationFrame(eraseRafRef.current);
      }
      setPointerDrawingActive(false);
    };
  }, []);

  const handlePointerEnter = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'pen') {
      const now = performance.now();
      lastPenTimeRef.current = now;
      globalLastPenTime = now;
      if (!stylusMarkedRef.current) {
        stylusMarkedRef.current = true;
        markStylusDetected();
      }
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = activeCanvasRef.current;
    if (!canvas) return;

    if (e.pointerType === 'pen') {
      const now = performance.now();
      lastPenTimeRef.current = now;
      globalLastPenTime = now;
      if (!stylusMarkedRef.current) {
        stylusMarkedRef.current = true;
        markStylusDetected();
      }
    }

    // Palm rejection: pen draws with touchAction: 'none'; fingers scroll/pinch smoothly unless pen is active/nearby or palm-sized contact
    if (palmRejection && e.pointerType === 'touch' && activeTool !== 'pan') {
      const stylusKnown = stylusMarkedRef.current || useAppStore.getState().stylusDetected;
      const isPalmContact = stylusKnown && (e.width >= 48 || e.height >= 48);
      const lastPen = Math.max(lastPenTimeRef.current, globalLastPenTime);
      if (isPalmContact || drawingRef.current.active || performance.now() - lastPen < 500) {
        return;
      }
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointersRef.current.size === 2) {
        const pts = Array.from(touchPointersRef.current.values());
        pinchDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      } else {
        pinchDistRef.current = null;
      }
      return;
    }

    // Dismiss any pending action toast (e.g. scratch-out Undo) once the user starts a real interaction
    if (useAppStore.getState().toast?.action) {
      useAppStore.getState().dismissToast();
    }

    if (e.button !== 0 && e.button !== 5 && e.pointerType !== 'pen') return;

    setActivePage(page.id);
    activeDirtyRectRef.current = null;
    lastMovePerfRef.current = performance.now();

    const rect = containerRef.current?.getBoundingClientRect() ?? canvas.getBoundingClientRect();
    const pt = toLogicalPoint(e.nativeEvent, rect, zoom, pressureEnabled);

    // Alt+Click on any stroke with audio recordings seeks playback directly to that stroke's timestamp
    if (e.altKey && (page.audioRecordings?.length ?? 0) > 0) {
      for (let i = page.strokes.length - 1; i >= 0; i--) {
        const s = page.strokes[i];
        if (hitTestStroke(s, pt.x, pt.y, 12)) {
          const t0 = s.points[0]?.t;
          if (t0 && t0 > 0) {
            e.preventDefault();
            requestAudioSeek(page.id, t0);
            return;
          }
        }
      }
    }

    // Handle Text tool click directly
    if (activeTool === 'text') {
      e.preventDefault();
      const id = addTextBlock(page.id, {
        x: Math.max(20, Math.min(page.width - 280, pt.x - 20)),
        y: Math.max(20, Math.min(page.height - 100, pt.y - 16)),
        width: 280,
        height: 90,
        content: '',
        fontSize: 15,
        color: '#18181b',
        bgColor: 'transparent',
      });
      setNewlyCreatedTextId(id);
      return;
    }

    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);

    // Stylus eraser barrel/tail button & stylus side-button lasso check
    const isStylusEraser =
      e.pointerType === 'pen' && ((e.buttons & 32) === 32 || e.button === 5);
    const isStylusBarrelLasso =
      e.pointerType === 'pen' && !isStylusEraser && ((e.buttons & 2) === 2 || e.button === 2);
    if (isStylusBarrelLasso) {
      suppressNextContextMenuRef.current = true;
    }

    const d = drawingRef.current;
    clearDwellTimer();
    liveDrawnCountRef.current = 0;
    pendingErasePtsRef.current = [];
    d.active = true;
    d.pointerId = e.pointerId;
    d.points = [pt];
    d.snappedShape = null;
    d.lockedRulerEdge = null;
    d.dwellAnchor = null;
    d.erasedAnything = false;
    d.rect = rect;
    d.pathLen = 0;
    d.liveAnchorX = pt.x;
    d.liveAnchorY = pt.y;
    d.usedRawUpdate = false;
    d.lastRawTime = 0;
    d.isBarrelLasso = isStylusBarrelLasso;

    if (activeTool === 'pan') {
      d.mode = 'pan';
      d.panLast = { x: e.clientX, y: e.clientY };
      return;
    }

    if (activeTool === 'laser') {
      d.mode = 'laser';
      laserPointsRef.current.push({ x: pt.x, y: pt.y, t: performance.now() });
      if (laserRafRef.current === null) {
        laserRafRef.current = window.requestAnimationFrame(renderLaserLoop);
      }
      return;
    }

    if (activeTool === 'eraser' || isStylusEraser) {
      d.mode = 'erase';
      setPointerDrawingActive(true);
      pendingErasePtsRef.current.push({ x: pt.x, y: pt.y });
      flushPendingErase();
      return;
    }

    if (activeTool === 'tape') {
      clearSelection();
      d.mode = 'tape';
      drawLivePreview();
      return;
    }

    if (activeTool === 'lasso' || isStylusBarrelLasso) {
      clearSelection();
      d.mode = 'lasso';
      drawLivePreview();
      return;
    }

    if (PEN_TOOLS.has(activeTool)) {
      if (selection) clearSelection();
      d.mode = 'draw';
      setPointerDrawingActive(true);
      d.tool = activeTool as PenTool;
      if (ruler && isActivePage) {
        const edge = detectRulerEdgeLock(pt, ruler);
        if (edge) {
          d.lockedRulerEdge = edge;
          const proj = projectPointOntoRulerEdge(
            pt,
            ruler,
            edge,
            Math.max(1, toolConfigs[d.tool].size * 0.4)
          );
          d.points = [{ ...pt, x: proj.x, y: proj.y }];
          d.liveAnchorX = proj.x;
          d.liveAnchorY = proj.y;
        }
      }
      scheduleDwellCheck(d.points[0]);
      if (d.tool === 'highlighter') {
        drawLivePreview();
      } else {
        drawIncrementalPenPoints(true);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'pen') {
      const now = performance.now();
      lastPenTimeRef.current = now;
      globalLastPenTime = now;
      if (!stylusMarkedRef.current) {
        stylusMarkedRef.current = true;
        markStylusDetected();
      }
    }

    if (palmRejection && e.pointerType === 'touch' && activeTool !== 'pan') {
      const prev = touchPointersRef.current.get(e.pointerId);
      if (!prev) return;
      const stylusKnown = stylusMarkedRef.current || useAppStore.getState().stylusDetected;
      const lastPen = Math.max(lastPenTimeRef.current, globalLastPenTime);
      if (
        (stylusKnown && (e.width >= 48 || e.height >= 48)) ||
        drawingRef.current.active ||
        performance.now() - lastPen < 500
      ) {
        touchPointersRef.current.clear();
        pinchDistRef.current = null;
        return;
      }
      const nextPt = { x: e.clientX, y: e.clientY };
      if (touchPointersRef.current.size === 1 && scrollContainerRef.current) {
        scrollContainerRef.current.scrollLeft -= nextPt.x - prev.x;
        scrollContainerRef.current.scrollTop -= nextPt.y - prev.y;
      } else if (touchPointersRef.current.size === 2) {
        touchPointersRef.current.set(e.pointerId, nextPt);
        const pts = Array.from(touchPointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (pinchDistRef.current && pinchDistRef.current > 10) {
          const ratio = dist / pinchDistRef.current;
          if (Math.abs(ratio - 1) > 0.02) {
            setZoom(useAppStore.getState().zoom * ratio);
            pinchDistRef.current = dist;
          }
        } else {
          pinchDistRef.current = dist;
        }
        return;
      }
      touchPointersRef.current.set(e.pointerId, nextPt);
      return;
    }

    processPointerEvents(e.nativeEvent, false);
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch') {
      touchPointersRef.current.delete(e.pointerId);
      if (touchPointersRef.current.size < 2) {
        pinchDistRef.current = null;
      }
    }

    const d = drawingRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;

    clearDwellTimer();
    if (liveRafRef.current !== null) {
      window.cancelAnimationFrame(liveRafRef.current);
      liveRafRef.current = null;
    }
    if (eraseRafRef.current !== null) {
      window.cancelAnimationFrame(eraseRafRef.current);
      eraseRafRef.current = null;
    }

    const canvas = activeCanvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    const mode = d.mode;
    const points = d.points;
    const snappedShape = d.snappedShape;
    const lockedRulerEdge = d.lockedRulerEdge;
    const tool = d.tool;
    const pathLen = d.pathLen;
    const wasBarrelLasso = d.isBarrelLasso;

    if (mode === 'erase') {
      flushPendingErase();
    }

    d.active = false;
    d.pointerId = null;
    d.mode = null;
    d.points = [];
    d.snappedShape = null;
    d.lockedRulerEdge = null;
    d.rect = null;
    d.pathLen = 0;
    d.isBarrelLasso = false;
    liveDrawnCountRef.current = 0;
    setPointerDrawingActive(false);

    if (mode === 'laser' || mode === 'erase') {
      return;
    }

    const clearActiveOverlay = () => {
      predictedPathRef.current?.setAttribute('d', '');
      if (predictedSvgRef.current) predictedSvgRef.current.style.display = 'none';
      if (canvas) {
        const ctx = getActiveCtx();
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
    };
    predictedPathRef.current?.setAttribute('d', '');
    if (predictedSvgRef.current) predictedSvgRef.current.style.display = 'none';

    if (mode === 'pan') {
      if (pathLen < 6 && (page.audioRecordings?.length ?? 0) > 0 && points[0]) {
        const tap = points[0];
        for (let i = page.strokes.length - 1; i >= 0; i--) {
          const s = page.strokes[i];
          if (hitTestStroke(s, tap.x, tap.y, 12)) {
            const t0 = s.points[0]?.t;
            if (t0 && t0 > 0) {
              requestAudioSeek(page.id, t0);
              break;
            }
          }
        }
      }
      return;
    }

    if (mode === 'tape') {
      clearActiveOverlay();
      if (points.length >= 2) {
        const p0 = points[0];
        const p1 = points[points.length - 1];
        const rx = Math.min(p0.x, p1.x);
        const ry = Math.min(p0.y, p1.y);
        const rw = Math.abs(p1.x - p0.x);
        const rh = Math.abs(p1.y - p0.y);
        if (rw >= 20 && rh >= 12) {
          addTapeBlock(page.id, {
            x: rx,
            y: ry,
            width: rw,
            height: Math.max(20, rh),
            color: tapeColor,
            revealed: false,
          });
        }
      }
      return;
    }

    if (mode === 'lasso') {
      clearActiveOverlay();
      if (points.length < 3 || pathLen < 14) {
        const tap = points[0];
        if (tap) {
          let hitImageId: string | null = null;
          for (let i = page.imageBlocks.length - 1; i >= 0; i--) {
            const ib = page.imageBlocks[i];
            if (tap.x >= ib.x && tap.x <= ib.x + ib.width && tap.y >= ib.y && tap.y <= ib.y + ib.height) {
              hitImageId = ib.id;
              break;
            }
          }
          if (hitImageId) {
            selectImageBlock(page.id, hitImageId);
          }
          if (wasBarrelLasso) {
            const menuW = 248;
            const menuH = hitImageId ? 310 : 480;
            const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
            const vh = typeof window !== 'undefined' ? window.innerHeight : 820;
            setContextMenu({
              clientX: Math.max(8, Math.min(e.clientX, vw - menuW - 8)),
              clientY: Math.max(8, Math.min(e.clientY, vh - menuH - 8)),
              pageX: Math.max(0, Math.min(page.width - 16, tap.x)),
              pageY: Math.max(0, Math.min(page.height - 16, tap.y)),
              imageId: hitImageId,
              showTemplates: false,
            });
          }
        }
        return;
      }
      const sel = selectByLasso(points, page);
      if (sel) {
        setSelection(sel);
      } else {
        showToast(t('toast.lassoEmpty'));
      }
      return;
    }

    if (mode === 'draw') {
      // Left-margin swipe gesture -> interactive Add Space / Split bar
      if (tool !== 'highlighter' && !snappedShape && !lockedRulerEdge) {
        const marginSwipe = isLeftMarginSwipe(points, page.strokes);
        if (marginSwipe.triggered) {
          clearActiveOverlay();
          setAddSpaceBar({ originY: marginSwipe.y, currentY: marginSwipe.y });
          showToast(t('toast.addSpaceHint'));
          return;
        }
      }

      // Scratch-out gesture check (MS Journal signature feature)
      if (scratchOutEnabled && !snappedShape && !lockedRulerEdge) {
        const scratch = isScratchOutGesture(points, page.strokes, tool, zoom);
        if (scratch.triggered) {
          clearActiveOverlay();
          const targetNotebookId = useAppStore.getState().activeNotebookId;
          eraseStrokesByIds(page.id, scratch.erasedIds);
          showToast(t('toast.scratchOutErased', { count: scratch.erasedIds.length }), {
            label: t('topbar.undo'),
            onClick: () => {
              const st = useAppStore.getState();
              if (st.activeNotebookId === targetNotebookId) {
                st.undo();
              }
            },
          });
          return;
        }
      }

      // Instant Lasso (Circle-to-Select) gesture check
      if (instantLassoEnabled && tool !== 'highlighter' && !snappedShape && !lockedRulerEdge) {
        const nowTs = points[points.length - 1]?.t ?? Date.now();
        const instantSel = detectInstantLassoGesture(points, page, nowTs);
        if (instantSel) {
          clearActiveOverlay();
          setSelection(instantSel);
          showToast(t('toast.instantLasso'));
          return;
        }
      }

      if (points.length === 0) {
        clearActiveOverlay();
        return;
      }

      const cfg = toolConfigs[tool];
      const finalShape: ShapeData | undefined =
        snappedShape ??
        (lockedRulerEdge && points.length >= 2
          ? {
              kind: 'line',
              points: [
                { x: points[0].x, y: points[0].y },
                { x: points[points.length - 1].x, y: points[points.length - 1].y },
              ],
            }
          : undefined);
      const bbox = finalShape
        ? computeShapeBBox(finalShape, 10)
        : computeBBox(points, Math.max(8, cfg.size * 2));

      const stroke: Stroke = {
        id: `stroke-${crypto.randomUUID()}`,
        tool,
        color: cfg.color,
        size: cfg.size,
        opacity: cfg.opacity,
        points: finalShape ? [points[0], points[points.length - 1]] : points,
        bbox,
        shape: finalShape,
        usePressure: lockedRulerEdge ? false : pressureEnabled,
      };

      // Pre-paint onto committedCanvas synchronously before clearing activeCanvas for 0-blink handoff
      const committedCanvas = committedCanvasRef.current;
      const prev = committedStateRef.current;
      const tile = tileRef.current;
      const scale = getPixelScale();
      const targetW = Math.max(1, Math.round(tile.w * scale));
      const targetH = Math.max(1, Math.round(tile.h * scale));
      if (
        committedCanvas &&
        prev !== null &&
        committedCanvas.width === targetW &&
        committedCanvas.height === targetH &&
        prev.scale === scale &&
        prev.width === page.width &&
        prev.height === page.height &&
        prev.tileX === tile.x &&
        prev.tileY === tile.y &&
        prev.tileW === tile.w &&
        prev.tileH === tile.h &&
        prev.darkMode === darkMode &&
        prev.imageBlocks === page.imageBlocks &&
        prev.strokes === page.strokes
      ) {
        const committedCtx = committedCanvas.getContext('2d');
        if (committedCtx) {
          committedCtx.save();
          committedCtx.scale(scale, scale);
          if (tile.tiled) {
            committedCtx.translate(-tile.x, -tile.y);
          }
          renderStroke(committedCtx, stroke, darkMode);
          committedCtx.restore();
          prepaintedStrokeRef.current = stroke;
        }
      }

      clearActiveOverlay();
      addStroke(page.id, stroke);

      // Infinite canvas 4-directional auto-expand vs standard page auto-append
      if (isInfiniteNotebook) {
        const { padLeft, padTop } = expandInfinitePageBounds(page.id, bbox);
        if ((padLeft > 0 || padTop > 0) && scrollContainerRef?.current) {
          const el = scrollContainerRef.current;
          const shiftX = padLeft * zoom;
          const shiftY = padTop * zoom;
          requestAnimationFrame(() => {
            el.scrollLeft += shiftX;
            el.scrollTop += shiftY;
          });
        }
      } else if (isLastPage && bbox.maxY >= page.height * 0.85) {
        autoAppendLastPage();
      }
    }
  };

  // Drag & Drop image onto page
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files);
    const imgFile = files.find((f) => f.type.startsWith('image/'));
    if (!imgFile || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.max(20, (e.clientX - rect.left) / zoom - 80);
    const y = Math.max(20, (e.clientY - rect.top) / zoom - 60);
    void addImageFromFile(page.id, imgFile, x, y);
  };

  const handlePageContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressNextContextMenuRef.current) {
      suppressNextContextMenuRef.current = false;
      e.preventDefault();
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) {
      return;
    }
    if (!containerRef.current) return;
    e.preventDefault();
    e.stopPropagation();

    setActivePage(page.id);
    const rect = containerRef.current.getBoundingClientRect();
    const pageX = Math.max(0, Math.min(page.width - 16, (e.clientX - rect.left) / zoom));
    const pageY = Math.max(0, Math.min(page.height - 16, (e.clientY - rect.top) / zoom));

    let hitImageId: string | null = null;
    for (let i = page.imageBlocks.length - 1; i >= 0; i--) {
      const ib = page.imageBlocks[i];
      if (pageX >= ib.x && pageX <= ib.x + ib.width && pageY >= ib.y && pageY <= ib.y + ib.height) {
        hitImageId = ib.id;
        break;
      }
    }

    if (hitImageId) {
      selectImageBlock(page.id, hitImageId);
    }

    const menuW = 248;
    const menuH = hitImageId ? 230 : 480;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 820;
    const clampedX = Math.max(8, Math.min(e.clientX, vw - menuW - 8));
    const clampedY = Math.max(8, Math.min(e.clientY, vh - menuH - 8));

    setContextMenu({
      clientX: clampedX,
      clientY: clampedY,
      pageX,
      pageY,
      imageId: hitImageId,
      showTemplates: false,
    });
  };

  const handlePasteAtPosition = async (anchorX: number, anchorY: number) => {
    const internalClip = useAppStore.getState().clipboard;

    // 1. Inspect the live system clipboard first so newly copied screenshots/images always win over stale in-app clipboard
    if (typeof navigator !== 'undefined' && navigator.clipboard?.read) {
      try {
        const items = await navigator.clipboard.read();
        let hasInkfolioMarker = false;
        let imageItem: { item: ClipboardItem; type: string } | null = null;

        for (const item of items) {
          if (item.types.includes('text/plain')) {
            try {
              const textBlob = await item.getType('text/plain');
              const text = await textBlob.text();
              if (text.startsWith('inkfolio:selection:')) {
                hasInkfolioMarker = true;
              }
            } catch {
              // Ignore unreadable text flavor
            }
          }
          if (!imageItem) {
            const imgType = item.types.find((t) => t.startsWith('image/'));
            if (imgType) {
              imageItem = { item, type: imgType };
            }
          }
        }

        if (hasInkfolioMarker && internalClip) {
          pasteClipboard(page.id, { x: anchorX, y: anchorY });
          setContextMenu(null);
          return;
        }

        if (imageItem) {
          const blob = await imageItem.item.getType(imageItem.type);
          const ext = imageItem.type.split('/')[1] || 'png';
          const file = new File([blob], `clipboard-${Date.now()}.${ext}`, { type: imageItem.type });
          await addImageFromFile(page.id, file, anchorX, anchorY);
          setContextMenu(null);
          return;
        }
      } catch {
        // Permission denied or ClipboardItem read unsupported; fall back to internal clipboard below
      }
    }

    // 2. Fallback to internal InkFolio clipboard (strokes / text / copied blocks)
    if (internalClip) {
      pasteClipboard(page.id, { x: anchorX, y: anchorY });
    } else {
      showToast(t('toast.clipboardEmpty'));
    }
    setContextMenu(null);
  };

  const activeSelection = selection && selection.pageId === page.id ? selection : null;

  const handleSelectionMovePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType !== 'pen') return;
    e.preventDefault();
    e.stopPropagation();
    if (!activeSelection) return;
    cleanupWindowDragRef.current?.();
    const targetEl = e.currentTarget as HTMLElement;
    const pointerId = e.pointerId;
    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // Ignore
    }
    snapshotHistory();
    let lastX = e.clientX;
    let lastY = e.clientY;

    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      const dx = (mv.clientX - lastX) / zoom;
      const dy = (mv.clientY - lastY) / zoom;
      lastX = mv.clientX;
      lastY = mv.clientY;
      moveSelection(dx, dy, false);
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try {
        if (targetEl.hasPointerCapture(pointerId)) targetEl.releasePointerCapture(pointerId);
      } catch {
        // Ignore
      }
      if (cleanupWindowDragRef.current === cleanup) {
        cleanupWindowDragRef.current = null;
      }
    };

    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      cleanup();
    };

    cleanupWindowDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleSelectionScalePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType !== 'pen') return;
    e.preventDefault();
    e.stopPropagation();
    if (!activeSelection) return;
    cleanupWindowDragRef.current?.();
    const targetEl = e.currentTarget as HTMLElement;
    const pointerId = e.pointerId;
    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // Ignore
    }
    snapshotHistory();
    const anchorX = activeSelection.bbox.minX;
    const anchorY = activeSelection.bbox.minY;
    const origW = Math.max(24, activeSelection.bbox.maxX - activeSelection.bbox.minX);
    const origH = Math.max(24, activeSelection.bbox.maxY - activeSelection.bbox.minY);
    const minDim = activeSelection.imageIds.length > 0 ? 48 : 24;
    const minUniformScale = minDim / Math.min(origW, origH);
    const startX = e.clientX;
    const startY = e.clientY;
    let prevW = origW;
    let prevH = origH;

    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      const dx = (mv.clientX - startX) / zoom;
      const dy = (mv.clientY - startY) / zoom;
      let targetW: number;
      let targetH: number;
      if (mv.shiftKey) {
        targetW = Math.max(minDim, origW + dx);
        targetH = Math.max(minDim, origH + dy);
      } else {
        const sX = (origW + dx) / origW;
        const sY = (origH + dy) / origH;
        const uniformScale = Math.max(
          minUniformScale,
          Math.abs(dx) >= Math.abs(dy) ? sX : sY
        );
        targetW = origW * uniformScale;
        targetH = origH * uniformScale;
      }
      scaleSelection(targetW / prevW, targetH / prevH, anchorX, anchorY, false);
      prevW = targetW;
      prevH = targetH;
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try {
        if (targetEl.hasPointerCapture(pointerId)) targetEl.releasePointerCapture(pointerId);
      } catch {
        // Ignore
      }
      if (cleanupWindowDragRef.current === cleanup) {
        cleanupWindowDragRef.current = null;
      }
    };

    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      cleanup();
    };

    cleanupWindowDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleAddSpaceDragPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType !== 'pen') return;
    if (!addSpaceBar) return;
    e.stopPropagation();
    e.preventDefault();
    cleanupWindowDragRef.current?.();
    const pointerId = e.pointerId;

    snapshotHistory();
    const dragStartY = addSpaceBar.currentY;
    const startClientY = e.clientY;

    const nb = useAppStore.getState().notebooks.find((n) => n.id === useAppStore.getState().activeNotebookId);
    const latestPage = nb?.pages.find((p) => p.id === page.id) ?? page;

    const strokeIds = new Set<string>();
    const textIds = new Set<string>();
    const imageIds = new Set<string>();
    let minTargetStartY = Infinity;

    for (const s of latestPage.strokes) {
      if (s.bbox.minY >= dragStartY - 4) {
        strokeIds.add(s.id);
        minTargetStartY = Math.min(minTargetStartY, s.bbox.minY);
      }
    }
    for (const tb of latestPage.textBlocks) {
      if (tb.y >= dragStartY - 4) {
        textIds.add(tb.id);
        minTargetStartY = Math.min(minTargetStartY, tb.y);
      }
    }
    for (const ib of latestPage.imageBlocks) {
      if (ib.y >= dragStartY - 4) {
        imageIds.add(ib.id);
        minTargetStartY = Math.min(minTargetStartY, ib.y);
      }
    }

    const minAllowedY = Number.isFinite(minTargetStartY)
      ? Math.max(12, dragStartY - (minTargetStartY - 12))
      : 12;
    let runningY = dragStartY;
    const targetIds = { strokeIds, textIds, imageIds };

    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      const rawDy = (mv.clientY - startClientY) / zoom;
      const desiredY = Math.max(minAllowedY, Math.min(2600, dragStartY + rawDy));
      const stepDy = desiredY - runningY;
      if (Math.abs(stepDy) < 0.5) return;
      addSpaceAt(page.id, runningY, stepDy, {
        recordHistory: false,
        silent: true,
        targetIds,
      });
      runningY = desiredY;
      setAddSpaceBar((prev) => (prev ? { ...prev, currentY: desiredY } : null));
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (cleanupWindowDragRef.current === cleanup) {
        cleanupWindowDragRef.current = null;
      }
    };

    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      cleanup();
    };

    cleanupWindowDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const cursorClass =
    activeTool === 'pan'
      ? 'cursor-grab active:cursor-grabbing'
      : activeTool === 'text'
        ? 'cursor-text'
        : activeTool === 'eraser'
          ? 'cursor-cell'
          : 'cursor-crosshair';

  return (
    <div className="group/page relative flex flex-col items-center">
      {/* Subtle Page Header Controls */}
      <div
        style={{ maxWidth: page.width * zoom }}
        className="mb-1.5 flex w-full flex-wrap items-center justify-between gap-y-1 px-1 text-[11px] text-zinc-500 dark:text-zinc-400"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">
            {t('page.of', { current: pageIndex + 1, total: totalPages })}
          </span>
          <select
            value={page.template}
            onChange={(e) => setPageTemplate(page.id, e.target.value as PaperTemplate)}
            className="rounded border border-zinc-200 bg-white/80 px-1.5 py-0.5 text-[11px] text-zinc-600 outline-none hover:border-zinc-300 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
          >
            {PAPER_TEMPLATES.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {t(`paper.${tpl.id}`)}
              </option>
            ))}
          </select>

          {page.template !== 'blank' && (
            <div className="flex items-center gap-1">
              <div className="flex items-center rounded border border-zinc-200 bg-white/80 p-0.5 dark:border-zinc-700 dark:bg-zinc-800">
                {SPACING_PRESET_LABELS.map((preset) => {
                  const active =
                    findExactSpacingPreset(page.template, page.lineSpacing) === preset.id;
                  const presetLabel = t(`spacing.${preset.id}`);
                  const px = getSpacingForTemplate(page.template, preset.id);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setPageLineSpacing(page.id, px)}
                      title={`${t('page.spacingTitle', { label: presetLabel })} (${px}px)`}
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-700'
                      }`}
                    >
                      {presetLabel}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center rounded border border-zinc-200 bg-white/80 p-0.5 dark:border-zinc-700 dark:bg-zinc-800">
                <button
                  type="button"
                  onClick={() =>
                    setPageLineSpacing(
                      page.id,
                      clampLineSpacing(page.lineSpacing - LINE_SPACING_STEP)
                    )
                  }
                  disabled={page.lineSpacing <= MIN_LINE_SPACING}
                  className="rounded px-1 py-0.5 text-[10px] font-semibold text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-700"
                  aria-label="-"
                >
                  −
                </button>
                <span className="px-1 text-[10px] font-medium tabular-nums text-zinc-500 dark:text-zinc-400">
                  {clampLineSpacing(page.lineSpacing)}px
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setPageLineSpacing(
                      page.id,
                      clampLineSpacing(page.lineSpacing + LINE_SPACING_STEP)
                    )
                  }
                  disabled={page.lineSpacing >= MAX_LINE_SPACING}
                  className="rounded px-1 py-0.5 text-[10px] font-semibold text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-700"
                  aria-label="+"
                >
                  +
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 opacity-75 group-hover/page:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={() => togglePageBookmark(page.id)}
            title={t('page.bookmark')}
            className={`rounded p-1 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 ${
              page.bookmarked ? 'text-amber-500 opacity-100' : ''
            }`}
          >
            <BookmarkSimple size={13} weight={page.bookmarked ? 'fill' : 'regular'} />
          </button>
          <button
            type="button"
            onClick={() => addPage(page.id)}
            title={t('page.insertBelow')}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
          >
            <Plus size={12} />
            <span>{t('overview.addPage')}</span>
          </button>
          <button
            type="button"
            onClick={() => duplicatePage(page.id)}
            title={t('page.duplicate')}
            className="rounded p-1 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
          >
            <Copy size={13} />
          </button>
          {totalPages > 1 && (
            <button
              type="button"
              onClick={() => deletePage(page.id)}
              title={t('page.delete')}
              className="rounded p-1 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
            >
              <Trash size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Page Surface */}
      <div
        ref={containerRef}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        onContextMenu={handlePageContextMenu}
        style={{
          width: page.width * zoom,
          height: page.height * zoom,
          backgroundColor: getTheme(themeId).paperBg,
        }}
        className="canvas-container paper-shadow relative overflow-hidden rounded-md"
      >
        {(isVisible || totalPages <= 6) && (
          <>
            {isVisible && (
              <>
                <canvas
                  key={`bg-${canvasEpoch}`}
                  ref={bgCanvasRef}
                  style={
                    effectiveTile.tiled
                      ? {
                          left: effectiveTile.x * zoom,
                          top: effectiveTile.y * zoom,
                          width: effectiveTile.w * zoom,
                          height: effectiveTile.h * zoom,
                        }
                      : undefined
                  }
                  className={
                    effectiveTile.tiled
                      ? 'pointer-events-none absolute'
                      : 'pointer-events-none absolute inset-0 h-full w-full'
                  }
                />
                <canvas
                  key={`committed-${canvasEpoch}`}
                  ref={committedCanvasRef}
                  style={
                    effectiveTile.tiled
                      ? {
                          left: effectiveTile.x * zoom,
                          top: effectiveTile.y * zoom,
                          width: effectiveTile.w * zoom,
                          height: effectiveTile.h * zoom,
                        }
                      : undefined
                  }
                  className={
                    effectiveTile.tiled
                      ? 'pointer-events-none absolute'
                      : 'pointer-events-none absolute inset-0 h-full w-full'
                  }
                />
                <canvas
                  key={`active-${canvasEpoch}`}
                  ref={activeCanvasRef}
                  onPointerEnter={handlePointerEnter}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={finishStroke}
                  onPointerCancel={finishStroke}
                  style={{
                    touchAction: 'none',
                    ...(effectiveTile.tiled
                      ? {
                          left: effectiveTile.x * zoom,
                          top: effectiveTile.y * zoom,
                          width: effectiveTile.w * zoom,
                          height: effectiveTile.h * zoom,
                        }
                      : {}),
                  }}
                  className={
                    effectiveTile.tiled
                      ? `absolute ${cursorClass}`
                      : `absolute inset-0 h-full w-full ${cursorClass}`
                  }
                />
              </>
            )}
            <svg
              ref={predictedSvgRef}
              viewBox={`0 0 ${page.width} ${page.height}`}
              style={{ display: 'none' }}
              className="pointer-events-none absolute inset-0 h-full w-full"
            >
              <path
                ref={predictedPathRef}
                d=""
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>

            {/* Audio-synced ink highlight overlay */}
            {audioPlaybackTime !== null && (
              <svg
                viewBox={`0 0 ${page.width} ${page.height}`}
                className="pointer-events-none absolute inset-0 z-[4] h-full w-full"
              >
                {page.strokes.map((s) => {
                  const t0 = s.points[0]?.t ?? 0;
                  if (t0 <= 0) return null;
                  const diff = Math.abs(audioPlaybackTime - t0);
                  if (diff > 2500) return null;
                  const pts = s.points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
                  return (
                    <polyline
                      key={`aud-${s.id}`}
                      points={pts}
                      fill="none"
                      stroke="#3b82f6"
                      strokeWidth={Math.max(6, s.size * 3)}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      opacity={0.35}
                    />
                  );
                })}
              </svg>
            )}

            {/* Interactive PDF Text Layer & Links (selectable/clickable in Pan or Text mode) */}
            {isVisible && page.pdfAssetId && page.pdfPageIndex && (
              <Suspense fallback={null}>
                <PdfTextLayer
                  assetId={page.pdfAssetId}
                  pdfPageIndex={page.pdfPageIndex}
                  pageId={page.id}
                  pageWidth={page.width}
                  pageHeight={page.height}
                  zoom={zoom}
                  interactive={activeTool === 'pan' || activeTool === 'text'}
                  onNavigateToPdfPage={(targetPdfPageIndex) => {
                    const st = useAppStore.getState();
                    const activeNb = st.notebooks.find((n) => n.id === st.activeNotebookId);
                    const targetPage = activeNb?.pages.find(
                      (p) =>
                        p.pdfAssetId === page.pdfAssetId &&
                        p.pdfPageIndex === targetPdfPageIndex
                    );
                    if (!targetPage) return;
                    setActivePage(targetPage.id);
                    document
                      .getElementById(`page-${targetPage.id}`)
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
              </Suspense>
            )}

            {/* Image interaction overlays */}
            {page.imageBlocks.map((ib) => (
              <ImageBlockOverlay
                key={ib.id}
                pageId={page.id}
                block={ib}
                zoom={zoom}
                isSelected={Boolean(activeSelection?.imageIds.includes(ib.id))}
                interactive={activeTool === 'lasso' || Boolean(activeSelection?.imageIds.includes(ib.id))}
              />
            ))}

            {/* Text / Markdown / KaTeX blocks */}
            {page.textBlocks.map((tb) => (
              <TextBlockItem
                key={tb.id}
                pageId={page.id}
                block={tb}
                zoom={zoom}
                darkMode={darkMode}
                isSelected={Boolean(activeSelection?.textIds.includes(tb.id))}
                initialEditing={tb.id === newlyCreatedTextId}
                interactive={
                  activeTool === 'text' ||
                  activeTool === 'lasso' ||
                  Boolean(activeSelection?.textIds.includes(tb.id))
                }
              />
            ))}

            {/* Study Tape / Flashcard revision masks */}
            {page.tapeBlocks && page.tapeBlocks.length > 0 && (
              <div className="pointer-events-none absolute inset-0 z-[15]">
                {page.tapeBlocks.map((tb) => {
                  const revealed = Boolean(tb.revealed);
                  return (
                    <div
                      key={tb.id}
                      data-testid="study-tape-item"
                      role="button"
                      tabIndex={0}
                      title={revealed ? t('tape.tapToHide') : t('tape.tapToReveal')}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleTapeRevealed(page.id, tb.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          toggleTapeRevealed(page.id, tb.id);
                        }
                      }}
                      style={{
                        left: tb.x * zoom,
                        top: tb.y * zoom,
                        width: tb.width * zoom,
                        height: tb.height * zoom,
                        backgroundColor: tb.color,
                        backgroundImage: revealed
                          ? 'none'
                          : 'repeating-linear-gradient(45deg, rgba(255,255,255,0.18) 0px, rgba(255,255,255,0.18) 6px, transparent 6px, transparent 12px)',
                        opacity: revealed ? 0.2 : 0.95,
                      }}
                      className={`group/tape pointer-events-auto absolute flex cursor-pointer items-center justify-center rounded-md transition-opacity ${
                        revealed
                          ? 'border-2 border-dashed border-zinc-600/70'
                          : 'shadow-sm ring-1 ring-black/15'
                      }`}
                    >
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteTapeBlock(page.id, tb.id);
                        }}
                        title={t('tape.delete')}
                        aria-label={t('tape.delete')}
                        className="absolute -top-2 -right-2 hidden h-5 w-5 items-center justify-center rounded-full bg-zinc-900 text-white shadow hover:bg-red-600 group-hover/tape:flex"
                      >
                        <X size={10} weight="bold" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {ruler && isActivePage && (
              <RulerOverlay zoom={zoom} pageWidth={page.width} pageHeight={page.height} />
            )}

            {/* Lasso Selection Box & Floating Action Pill */}
            {activeSelection && (
              <div
                onPointerDown={handleSelectionMovePointerDown}
                style={{
                  left: activeSelection.bbox.minX * zoom,
                  top: activeSelection.bbox.minY * zoom,
                  width: Math.max(24, (activeSelection.bbox.maxX - activeSelection.bbox.minX) * zoom),
                  height: Math.max(24, (activeSelection.bbox.maxY - activeSelection.bbox.minY) * zoom),
                  touchAction: 'none',
                }}
                className="absolute z-20 cursor-move rounded border-2 border-dashed border-blue-600 bg-blue-500/5"
              >
                {/* Floating action bar */}
                <div
                  onPointerDown={(e) => e.stopPropagation()}
                  className="absolute -top-11 left-0 flex items-center gap-1 rounded-xl border border-zinc-200 bg-white/95 px-2 py-1 shadow-lg backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 whitespace-nowrap"
                >
                  {activeSelection.strokeIds.length > 0 && (
                    <>
                      {getInkSwatches(colorblindSafePalette).slice(0, 5).map((sw) => (
                        <button
                          key={sw.hex}
                          type="button"
                          title={t('page.recolorTo', {
                            color: sw.labelKey ? t(sw.labelKey as TranslationKey) : sw.name,
                          })}
                          onClick={() => recolorSelection(sw.hex)}
                          className="h-4 w-4 rounded-full border border-zinc-300 hover:scale-110 transition-transform"
                          style={{ backgroundColor: sw.hex }}
                        />
                      ))}
                      <div className="h-4 w-px bg-zinc-200 dark:bg-zinc-700 mx-0.5" />
                      <button
                        type="button"
                        onClick={() => resizeSelectionStrokes(-1)}
                        title={t('page.thinner')}
                        className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      >
                        -
                      </button>
                      <button
                        type="button"
                        onClick={() => resizeSelectionStrokes(1)}
                        title={t('page.thicker')}
                        className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      >
                        +
                      </button>
                      <button
                        type="button"
                        data-testid="lasso-ocr-btn"
                        onClick={() => setOcrModalOpen(true)}
                        title={t('lasso.ocr')}
                        aria-label={t('lasso.ocr')}
                        className="rounded p-1 text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/60"
                      >
                        <MagicWand size={13} />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={copySelection}
                    title={t('page.copy')}
                    className="rounded p-1 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    <Copy size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={duplicateSelection}
                    title={t('page.duplicateSelection')}
                    className="rounded p-1 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    <Plus size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={deleteSelection}
                    title={t('page.deleteSelection')}
                    className="rounded p-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50"
                  >
                    <Trash size={13} />
                  </button>
                </div>

                {/* Bottom-right scale handle */}
                <div
                  onPointerDown={handleSelectionScalePointerDown}
                  style={{ touchAction: 'none' }}
                  title={t('page.resizeProportional')}
                  className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-full border-2 border-white bg-blue-600 shadow"
                />
              </div>
            )}

            {/* Interactive Add Space Horizontal Bar */}
            {addSpaceBar && (
              <>
                {Math.abs(addSpaceBar.currentY - addSpaceBar.originY) > 1 && (
                  <div
                    style={{
                      top: Math.min(addSpaceBar.originY, addSpaceBar.currentY) * zoom,
                      height: Math.abs(addSpaceBar.currentY - addSpaceBar.originY) * zoom,
                    }}
                    className={`pointer-events-none absolute inset-x-0 z-[24] border-y border-dashed ${
                      addSpaceBar.currentY >= addSpaceBar.originY
                        ? 'border-blue-400/70 bg-blue-500/10'
                        : 'border-amber-400/70 bg-amber-500/10'
                    }`}
                  />
                )}
                <div
                  data-inkfolio-add-space-bar="true"
                  style={{ top: addSpaceBar.currentY * zoom, touchAction: 'none' }}
                  onPointerDown={handleAddSpaceDragPointerDown}
                  className="absolute inset-x-0 z-25 -translate-y-1/2 cursor-ns-resize select-none"
                >
                  <div className="h-0.5 w-full border-t-2 border-dashed border-blue-500" />
                  <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center gap-2 rounded-full border border-blue-500 bg-white/95 px-3 py-1 text-[11px] font-medium text-blue-700 shadow-lg backdrop-blur-md dark:border-blue-400 dark:bg-zinc-900/95 dark:text-blue-300">
                    <ArrowsDownUp size={13} />
                    <span>
                      {t('page.dragAddSpace', {
                        delta: `${Math.round(addSpaceBar.currentY - addSpaceBar.originY) >= 0 ? '+' : ''}${Math.round(addSpaceBar.currentY - addSpaceBar.originY)}`,
                      })}
                    </span>
                    <button
                      type="button"
                      onPointerDown={(ev) => ev.stopPropagation()}
                      onClick={() => {
                        splitPageAt(page.id, addSpaceBar.currentY);
                        setAddSpaceBar(null);
                      }}
                      title={t('page.splitHere')}
                      className="flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    >
                      <Scissors size={11} />
                      <span>{t('page.splitPage')}</span>
                    </button>
                    <button
                      type="button"
                      onPointerDown={(ev) => ev.stopPropagation()}
                      onClick={() => setAddSpaceBar(null)}
                      className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-blue-700"
                    >
                      {t('text.done')}
                    </button>
                  </div>
                </div>
              </>
            )}

            <input
              ref={contextImageInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(ev) => {
                const file = ev.target.files?.[0];
                const anchor = contextAnchorRef.current;
                if (file) {
                  void addImageFromFile(page.id, file, anchor?.x ?? 80, anchor?.y ?? 120);
                }
                ev.target.value = '';
              }}
            />

            {contextMenu && (
              <div
                data-inkfolio-context-menu="true"
                onContextMenu={(ev) => ev.preventDefault()}
                onPointerDown={(ev) => ev.stopPropagation()}
                style={{ left: contextMenu.clientX, top: contextMenu.clientY }}
                className="fixed z-50 w-60 rounded-xl border border-zinc-200 bg-white/95 p-1.5 text-xs text-zinc-800 shadow-2xl backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-100"
              >
                {contextMenu.imageId ? (
                  <>
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                      {t('page.imageOptions')}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        selectImageBlock(page.id, contextMenu.imageId!);
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-950/60 dark:hover:text-blue-300"
                    >
                      <Lasso size={14} />
                      <span>{t('page.selectDragImage')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void copyImageBlock(page.id, contextMenu.imageId!);
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Copy size={14} />
                      <span>{t('page.copyImage')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        selectImageBlock(page.id, contextMenu.imageId!);
                        duplicateSelection();
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Plus size={14} />
                      <span>{t('page.ctxDuplicateImage')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const ib = page.imageBlocks.find((item) => item.id === contextMenu.imageId);
                        if (ib) {
                          updateImageBlock(page.id, ib.id, { rotation: ((ib.rotation ?? 0) + 90) % 360 });
                        }
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <ArrowClockwise size={14} />
                      <span>{t('page.rotateImage')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const ib = page.imageBlocks.find((item) => item.id === contextMenu.imageId);
                        if (ib) {
                          const cur = ib.opacity ?? 1;
                          const next = cur > 0.75 ? 0.6 : cur > 0.4 ? 0.3 : 1;
                          updateImageBlock(page.id, ib.id, { opacity: next });
                        }
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Eye size={14} />
                      <span>
                        {t('page.ctxImageOpacity', {
                          pct: Math.round(
                            (page.imageBlocks.find((item) => item.id === contextMenu.imageId)?.opacity ?? 1) * 100
                          ),
                        })}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const ib = page.imageBlocks.find((item) => item.id === contextMenu.imageId);
                        if (ib) {
                          updateImageBlock(page.id, ib.id, { locked: !ib.locked });
                        }
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      {page.imageBlocks.find((item) => item.id === contextMenu.imageId)?.locked ? (
                        <>
                          <LockOpen size={14} />
                          <span>{t('page.unlockImage')}</span>
                        </>
                      ) : (
                        <>
                          <Lock size={14} />
                          <span>{t('page.ctxLockBackground')}</span>
                        </>
                      )}
                    </button>
                    <div className="my-1 h-px bg-zinc-200 dark:bg-zinc-700" />
                    <button
                      type="button"
                      onClick={() => {
                        deleteImageBlock(page.id, contextMenu.imageId!);
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50"
                    >
                      <Trash size={14} />
                      <span>{t('page.deleteImage')}</span>
                    </button>
                  </>
                ) : (
                  <>
                    {/* Quick Journal-style Pill Row */}
                    <div className="mb-1 flex items-center gap-1 rounded-lg bg-zinc-100/90 p-1 dark:bg-zinc-800/90">
                      <button
                        type="button"
                        onClick={() => void handlePasteAtPosition(contextMenu.pageX, contextMenu.pageY)}
                        title={t('page.ctxPasteHere')}
                        className="flex flex-1 items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium hover:bg-white dark:hover:bg-zinc-700"
                      >
                        <Copy size={13} />
                        <span>{t('page.ctxPaste')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAddSpaceBar({
                            originY: contextMenu.pageY,
                            currentY: contextMenu.pageY,
                          });
                          setContextMenu(null);
                        }}
                        title={t('page.addSpaceTitle')}
                        className="flex flex-1 items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium hover:bg-white dark:hover:bg-zinc-700"
                      >
                        <ArrowsDownUp size={13} />
                        <span>{t('page.addSpace')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          splitPageAt(page.id, contextMenu.pageY);
                          setContextMenu(null);
                        }}
                        title={t('page.splitPageTitle')}
                        className="flex flex-1 items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium hover:bg-white dark:hover:bg-zinc-700"
                      >
                        <Scissors size={13} />
                        <span>{t('page.splitPage')}</span>
                      </button>
                    </div>

                    {activeSelection && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            copySelection();
                            setContextMenu(null);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          <Copy size={14} />
                          <span>{t('page.ctxCopySelection')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            duplicateSelection();
                            setContextMenu(null);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          <Plus size={14} />
                          <span>{t('page.ctxDuplicateSelection')}</span>
                        </button>
                        <div className="my-1 h-px bg-zinc-200 dark:bg-zinc-700" />
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const id = addTextBlock(page.id, {
                          x: Math.max(20, Math.min(page.width - 280, contextMenu.pageX)),
                          y: Math.max(20, Math.min(page.height - 100, contextMenu.pageY)),
                          width: 280,
                          height: 90,
                          content: '',
                          fontSize: 15,
                          color: '#18181b',
                          bgColor: 'transparent',
                        });
                        setNewlyCreatedTextId(id);
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <TextT size={14} />
                      <span>{t('page.ctxAddTextHere')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        contextAnchorRef.current = { x: contextMenu.pageX, y: contextMenu.pageY };
                        setContextMenu(null);
                        contextImageInputRef.current?.click();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <ImageIcon size={14} />
                      <span>{t('page.ctxInsertImageHere')}</span>
                    </button>

                    <div className="my-1 h-px bg-zinc-200 dark:bg-zinc-700" />

                    <button
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        void import('../engine/export')
                          .then(({ copyPageAsPNG }) => copyPageAsPNG(page, themeId))
                          .then((ok) => {
                            showToast(
                              ok ? t('page.copiedPngToast') : t('page.copyPngFallbackToast')
                            );
                          });
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Copy size={14} />
                      <span>{t('page.ctxCopyPagePng')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        duplicatePage(page.id);
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Copy size={14} />
                      <span>{t('page.duplicate')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        addPageBefore(page.id);
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Plus size={14} />
                      <span>{t('page.ctxInsertAbove')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        addPage(page.id);
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Plus size={14} />
                      <span>{t('page.insertBelow')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setContextMenu((prev) =>
                          prev ? { ...prev, showTemplates: !prev.showTemplates } : null
                        )
                      }
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <span className="flex items-center gap-2.5">
                        <Palette size={14} />
                        <span>{t('page.ctxChangeTemplate')}</span>
                      </span>
                      <span className="text-[10px] text-zinc-400">
                        {contextMenu.showTemplates ? '▲' : '▼'}
                      </span>
                    </button>
                    {contextMenu.showTemplates && (
                      <div className="mx-1 my-1 grid grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-800">
                        {PAPER_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => {
                              setPageTemplate(page.id, tpl.id);
                              setContextMenu(null);
                            }}
                            className={`rounded px-2 py-1 text-left text-[11px] ${
                              page.template === tpl.id
                                ? 'bg-blue-600 text-white'
                                : 'hover:bg-white dark:hover:bg-zinc-700'
                            }`}
                          >
                            {t(`paper.${tpl.id}`)}
                          </button>
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        setExportOpen(true);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Export size={14} />
                      <span>{t('page.ctxExport')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        void import('../engine/export').then(({ printPages }) =>
                          printPages([page], t('page.printTitle', { n: pageIndex + 1 }))
                        );
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Printer size={14} />
                      <span>{t('page.ctxPrint')}</span>
                    </button>

                    <div className="my-1 h-px bg-zinc-200 dark:bg-zinc-700" />
                    <button
                      type="button"
                      onClick={() => {
                        clearPage(page.id);
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50"
                    >
                      <Eraser size={14} />
                      <span>{t('page.ctxClearPage')}</span>
                    </button>
                    {totalPages > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          deletePage(page.id);
                          setContextMenu(null);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50"
                      >
                        <Trash size={14} />
                        <span>{t('page.ctxDeleteThisPage')}</span>
                      </button>
                    )}
                    {clipboard && (
                      <div className="px-2.5 pt-1 text-[10px] text-zinc-400">
                        {t('page.clipboardReady', {
                          count:
                            clipboard.strokes.length +
                            clipboard.textBlocks.length +
                            clipboard.imageBlocks.length,
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
});
