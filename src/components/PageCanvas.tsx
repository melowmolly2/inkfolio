import { Suspense, lazy, memo, useCallback, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ImageBlockOverlay } from './canvas/ImageBlockOverlay';
import { PageContextMenu, type PageContextMenuState } from './canvas/PageContextMenu';
import { PageHeaderBar } from './canvas/PageHeaderBar';
import {
  AddSpaceBarOverlay,
  AudioInkHighlightOverlay,
  ScratchOutGhostOverlay,
  StudyTapeOverlay,
} from './canvas/PageOverlays';
import { RemotePeersOverlay } from './canvas/RemotePeersOverlay';
import { SelectionOverlay } from './canvas/SelectionOverlay';
import { SnipOverlay } from './canvas/SnipOverlay';
import { computeClampedSnipRect, type SnipRect } from './canvas/snipRect';
import {
  useCanvasSelectionAndSpaceDrag,
  type AddSpaceBarState,
} from './canvas/useCanvasSelectionAndSpaceDrag';
import { useCanvasViewportAndRecovery } from './canvas/useCanvasViewportAndRecovery';
import { useLaserPointer } from './canvas/useLaserPointer';
import { pasteClipboardAtPosition } from './canvas/canvasClipboard';
import { emitCollabCursor } from '../storage/collabTypes';
import {
  computePdfClipRenderScale,
  drawImageBlockOnContext,
  drawMissingImagePlaceholder,
  getCachedImageBlockDrawable,
  getImageBlockDrawable,
} from '../engine/imageRender';
import { startSnipCaptureWithClipboard } from '../engine/osClipboard';
import {
  detectInstantLassoGesture,
  isLeftMarginSwipe,
  isScratchOutGesture,
  selectByLasso,
} from '../engine/gestures';
import {
  renderPaperBackground,
} from '../engine/paperRenderer';
import { detectRulerEdgeLock, projectPointOntoRulerEdge } from '../engine/ruler';
import { buildShapeFromDrag } from '../engine/shapeBuilder';
import { recognizeShape } from '../engine/shapeRecognition';
import { adaptInkColor, getHighlighterComposite } from '../engine/smartColor';
import {
  computeBBox,
  computeShapeBBox,
  hitTestStroke,
  renderShape,
  renderStroke,
} from '../engine/strokeRenderer';
import { getTheme } from '../engine/themes';
import { useT } from '../i18n';
import { setPointerDrawingActive, useAppStore } from '../store/useAppStore';
import type { ImageBlock, Page, PenTool, ShapeData, Stroke, StrokePoint } from '../types/note';
import { RulerOverlay } from './RulerOverlay';
import { TextBlockItem } from './TextBlockItem';
import { TextBlockEditorModal } from './TextBlockEditorModal';
import {
  PEN_TOOLS,
  clearActiveDirtyRect,
  computeAdaptiveMinDist,
  computePointsLogicalBounds,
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

let globalLastPenTime = 0;

function isPointInImageBlock(px: number, py: number, ib: ImageBlock): boolean {
  const rot = ib.rotation ?? 0;
  if (!rot) {
    return px >= ib.x && px <= ib.x + ib.width && py >= ib.y && py <= ib.y + ib.height;
  }
  const cx = ib.x + ib.width / 2;
  const cy = ib.y + ib.height / 2;
  const rad = (-rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = px - cx;
  const dy = py - cy;
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  return Math.abs(lx) <= ib.width / 2 && Math.abs(ly) <= ib.height / 2;
}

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
    lastPenTool,
    shapePreset,
    shapeDashed,
    shapeFilled,
    toolConfigs,
    eraserMode,
    palmRejection,
    pressureEnabled,
    scratchOutEnabled,
    scratchOutSensitivity,
    instantLassoEnabled,
    holdToShapeEnabled,
    zoom,
    themeId,
    darkMode,
    zenMode,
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
    copySnipBlock,
    pasteSnipToPageBelow,
    selectTextBlock,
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
    deleteTextBlock,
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
      lastPenTool: s.lastPenTool,
      shapePreset: s.shapePreset,
      shapeDashed: s.shapeDashed,
      shapeFilled: s.shapeFilled,
      toolConfigs: s.toolConfigs,
      eraserMode: s.eraserMode,
      palmRejection: s.palmRejection,
      pressureEnabled: s.pressureEnabled,
      scratchOutEnabled: s.scratchOutEnabled,
      scratchOutSensitivity: s.scratchOutSensitivity,
      instantLassoEnabled: s.instantLassoEnabled,
      holdToShapeEnabled: s.holdToShapeEnabled,
      zoom: s.zoom,
      themeId: s.themeId,
      darkMode: s.darkMode,
      zenMode: s.zenMode,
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
      copySnipBlock: s.copySnipBlock,
      pasteSnipToPageBelow: s.pasteSnipToPageBelow,
      selectTextBlock: s.selectTextBlock,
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
      deleteTextBlock: s.deleteTextBlock,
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

  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [expandedTextId, setExpandedTextId] = useState<string | null>(null);
  const expandedTextBlock = expandedTextId
    ? (page.textBlocks.find((tb) => tb.id === expandedTextId) ?? null)
    : null;
  const [contextMenu, setContextMenu] = useState<PageContextMenuState | null>(null);
  const [addSpaceBar, setAddSpaceBar] = useState<AddSpaceBarState | null>(null);
  const [erasingGhost, setErasingGhost] = useState<{ key: string; strokes: Stroke[] } | null>(null);
  const [snipRect, setSnipRect] = useState<SnipRect | null>(null);
  const activeSnipRect = activeTool === 'snip' && isActivePage ? snipRect : null;
  const [snipBusy, setSnipBusy] = useState(false);
  const activeNotebookId = useAppStore((s) => s.activeNotebookId);
  const collabActive = useAppStore((s) => Boolean(s.collabInfo));
  const erasingGhostTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (erasingGhostTimerRef.current !== null) {
        window.clearTimeout(erasingGhostTimerRef.current);
        erasingGhostTimerRef.current = null;
      }
    };
  }, []);
  const contextAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextContextMenuRef = useRef(false);
  const suppressContextMenuTimerRef = useRef<number | null>(null);
  const activeDirtyRectRef = useRef<ActiveDirtyRect | null>(null);
  useEffect(() => {
    return () => {
      if (suppressContextMenuTimerRef.current !== null) {
        window.clearTimeout(suppressContextMenuTimerRef.current);
        suppressContextMenuTimerRef.current = null;
      }
    };
  }, []);
  const lastMovePerfRef = useRef<number>(0);

  const handleCopySnip = useCallback(() => {
    const target = activeSnipRect;
    if (!target || snipBusy) return;
    setSnipBusy(true);
    const { capturePromise, browserWritePromise, copiedAt } = startSnipCaptureWithClipboard(
      page,
      target
    );
    void capturePromise
      .then(({ block, pngBlob }) => {
        copySnipBlock(block, target.x, target.y, {
          preRenderedPngBlob: pngBlob,
          browserWritePromise,
          copiedAt,
        });
        setSnipRect(null);
      })
      .catch((err) => {
        showToast(err instanceof Error ? err.message : String(err));
      })
      .finally(() => setSnipBusy(false));
  }, [activeSnipRect, snipBusy, page, copySnipBlock, showToast]);

  const handlePasteSnipBelow = useCallback(() => {
    const target = activeSnipRect;
    if (!target || snipBusy) return;
    setSnipBusy(true);
    const { capturePromise, browserWritePromise, copiedAt } = startSnipCaptureWithClipboard(
      page,
      target
    );
    void capturePromise
      .then(({ block, pngBlob }) => {
        copySnipBlock(block, target.x, target.y, {
          preRenderedPngBlob: pngBlob,
          browserWritePromise,
          copiedAt,
          silentToast: true,
        });
        useAppStore.getState().setActiveTool('ballpoint');
        const destPageId = pasteSnipToPageBelow(page.id, block);
        setSnipRect(null);
        if (destPageId) {
          window.setTimeout(() => {
            document
              .getElementById(`page-${destPageId}`)
              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 80);
        }
      })
      .catch((err) => {
        showToast(err instanceof Error ? err.message : String(err));
      })
      .finally(() => setSnipBusy(false));
  }, [activeSnipRect, snipBusy, page, copySnipBlock, pasteSnipToPageBelow, showToast]);

  useEffect(() => {
    if (!activeSnipRect) return;
    const onKey = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setSnipRect(null);
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'c') {
        ev.preventDefault();
        ev.stopPropagation();
        handleCopySnip();
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        ev.stopPropagation();
        handlePasteSnipBelow();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [activeSnipRect, handleCopySnip, handlePasteSnipBelow]);

  useEffect(() => {
    if (!addSpaceBar) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setAddSpaceBar(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [addSpaceBar]);

  useEffect(() => {
    if (!contextMenu) return;
    const onDismiss = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (target && target.closest('[data-inkfolio-context-menu="true"]')) return;
      setContextMenu(null);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setContextMenu(null);
      }
    };
    window.addEventListener('pointerdown', onDismiss, { capture: true });
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDismiss, { capture: true });
      window.removeEventListener('keydown', onKey, true);
    };
  }, [contextMenu]);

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
  const pinchScrollRafRef = useRef<number | null>(null);
  const pinchScrollAnchorRef = useRef<{
    worldX: number;
    worldY: number;
    midX: number;
    midY: number;
  } | null>(null);
  const liveRafRef = useRef<number | null>(null);
  const liveDrawnCountRef = useRef<number>(0);
  const pendingErasePtsRef = useRef<{ x: number; y: number }[]>([]);
  const eraseRafRef = useRef<number | null>(null);

  // Mutable live-drawing refs (zero React re-renders during pen strokes)
  const drawingRef = useRef<{
    active: boolean;
    pointerId: number | null;
    mode: 'draw' | 'shape' | 'erase' | 'lasso' | 'snip' | 'pan' | 'laser' | 'tape' | null;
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

  const activeSelection = selection && selection.pageId === page.id ? selection : null;

  const {
    cancelActiveWindowDrag,
    handleSelectionMovePointerDown,
    handleSelectionScalePointerDown,
    handleAddSpaceDragPointerDown,
  } = useCanvasSelectionAndSpaceDrag({
    page,
    zoom,
    activeSelection,
    addSpaceBar,
    setAddSpaceBar,
    snapshotHistory,
    moveSelection,
    scaleSelection,
    addSpaceAt,
  });

  const handleInvalidateContexts = useCallback(() => {
    committedStateRef.current = null;
    activeCtxRef.current = null;
  }, []);

  const handleViewportHide = useCallback(() => {
    committedStateRef.current = null;
    activeCtxRef.current = null;
    cancelActiveWindowDrag();
    touchPointersRef.current.clear();
    pinchDistRef.current = null;
    if (drawingRef.current.dwellTimer !== null) {
      window.clearTimeout(drawingRef.current.dwellTimer);
      drawingRef.current.dwellTimer = null;
    }
    if (drawingRef.current.active) {
      drawingRef.current.active = false;
      setPointerDrawingActive(false);
    }
  }, [cancelActiveWindowDrag]);

  const {
    isVisible,
    canvasEpoch,
    effectiveTile,
    tileRef,
    getPixelScale,
    triggerCanvasRemount,
    flushPendingTileUpdate,
    canvasRecoveryRetriesRef,
  } = useCanvasViewportAndRecovery({
    pageIndex,
    pageWidth: page.width,
    pageHeight: page.height,
    zoom,
    containerRef,
    scrollContainerRef,
    bgCanvasRef,
    committedCanvasRef,
    activeCanvasRef,
    isDrawingActive: () => drawingRef.current.active && drawingRef.current.mode !== 'pan',
    onHide: handleViewportHide,
    onInvalidateContexts: handleInvalidateContexts,
  });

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

  const { pushLaserPoint, startLaser } = useLaserPointer({
    activeCanvasRef,
    tileRef,
    getActiveCtx,
    getPixelScale,
    isLaserDrawingActive: () => drawingRef.current.active && drawingRef.current.mode === 'laser',
    canClearActiveCanvas: () => !drawingRef.current.active || drawingRef.current.mode === 'laser',
  });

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
      if (effectiveTile.tiled) {
        pdfCanvas.width = canvas.width;
        pdfCanvas.height = canvas.height;
      } else {
        pdfCanvas.width = Math.max(1, Math.round(page.width * scale));
        pdfCanvas.height = Math.max(1, Math.round(page.height * scale));
      }
      const tileOffX = effectiveTile.tiled ? effectiveTile.x : 0;
      const tileOffY = effectiveTile.tiled ? effectiveTile.y : 0;
      const isTiled = effectiveTile.tiled;
      void import('../engine/pdfImport')
        .then(({ renderPdfPageRegionToCanvas, renderPdfPageToCanvas }) =>
          isTiled
            ? renderPdfPageRegionToCanvas(
                pdfAssetId,
                pdfPageIndex,
                pdfCanvas,
                page.width,
                scale,
                { sx: Math.round(tileOffX * scale), sy: Math.round(tileOffY * scale) },
                () => cancelled,
                abortController.signal
              )
            : renderPdfPageToCanvas(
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
          ctx.drawImage(pdfCanvas, 0, 0);
          ctx.restore();
        })
        .catch(() => {
          // PDF page render failed silently
        })
        .finally(() => {
          pdfCanvas.width = 0;
          pdfCanvas.height = 0;
        });
    }

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [isVisible, canvasEpoch, page.width, page.height, page.template, page.lineSpacing, page.pdfAssetId, page.pdfPageIndex, themeId, darkMode, getPixelScale, triggerCanvasRemount, canvasRecoveryRetriesRef, effectiveTile.tiled, effectiveTile.x, effectiveTile.y, effectiveTile.w, effectiveTile.h]);

  // 2. Render Committed Canvas (Cached Images + Incremental & Chunked Strokes)
  useEffect(() => {
    if (!isVisible) return;
    const canvas = committedCanvasRef.current;
    if (!canvas) return;

    const tile = {
      x: effectiveTile.x,
      y: effectiveTile.y,
      w: effectiveTile.w,
      h: effectiveTile.h,
      tiled: effectiveTile.tiled,
    };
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
      prev.strokes.every((s, i) => page.strokes[i] === s);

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
    let retryTimer: number | null = null;

    const paintSynchronouslyOrChunked = (
      imgs: (HTMLImageElement | HTMLCanvasElement | null)[],
      opts?: { commitState?: boolean; drawMissingPlaceholder?: boolean }
    ) => {
      if (cancelled) return;
      const shouldCommit = opts?.commitState !== false;
      const showMissing = Boolean(opts?.drawMissingPlaceholder);
      if (committedRafRef.current !== null) {
        window.cancelAnimationFrame(committedRafRef.current);
        committedRafRef.current = null;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (imgs.length > 0) {
        ctx.save();
        ctx.scale(scale, scale);
        if (tile.tiled) {
          ctx.translate(-tile.x, -tile.y);
        }
        page.imageBlocks.forEach((ib, idx) => {
          const drawable = imgs[idx];
          if (!drawable) {
            if (showMissing) {
              drawMissingImagePlaceholder(ctx, ib, darkMode);
            }
            return;
          }
          drawImageBlockOnContext(ctx, ib, drawable, darkMode);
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
        if (shouldCommit) {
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
        if (shouldCommit) {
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
        return;
      }

      const stepChunk = () => {
        if (cancelled) return;
        paintSlice(12);
        if (idx < strokes.length) {
          committedRafRef.current = window.requestAnimationFrame(stepChunk);
        } else {
          committedRafRef.current = null;
          if (shouldCommit) {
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
        }
      };
      committedRafRef.current = window.requestAnimationFrame(stepChunk);
    };

    if (page.imageBlocks.length === 0) {
      paintSynchronouslyOrChunked([], { commitState: true, drawMissingPlaceholder: false });
    } else {
      const scales = page.imageBlocks.map((ib) =>
        ib.pdfClip ? computePdfClipRenderScale(ib, scale) : 2
      );
      const cached = page.imageBlocks.map((ib, idx) =>
        getCachedImageBlockDrawable(ib, scales[idx])
      );
      if (cached.every((d) => d !== null)) {
        paintSynchronouslyOrChunked(cached, { commitState: true, drawMissingPlaceholder: false });
      } else {
        // Paint cached images + strokes immediately so pending PDF clips never blank the page
        paintSynchronouslyOrChunked(cached, { commitState: false, drawMissingPlaceholder: false });
        const RETRY_DELAYS_MS = [350, 1200, 2800];
        const handleResolved = (
          currentImgs: (HTMLImageElement | HTMLCanvasElement | null)[],
          prevImgs: (HTMLImageElement | HTMLCanvasElement | null)[],
          retryIdx: number
        ) => {
          if (cancelled) return;
          if (currentImgs.every((d) => d !== null)) {
            paintSynchronouslyOrChunked(currentImgs, {
              commitState: true,
              drawMissingPlaceholder: false,
            });
            return;
          }
          if (retryIdx >= RETRY_DELAYS_MS.length) {
            paintSynchronouslyOrChunked(currentImgs, {
              commitState: true,
              drawMissingPlaceholder: true,
            });
            return;
          }
          const newlyResolved = currentImgs.some(
            (img, idx) => img !== null && prevImgs[idx] === null
          );
          if (newlyResolved) {
            paintSynchronouslyOrChunked(currentImgs, {
              commitState: false,
              drawMissingPlaceholder: false,
            });
          }
          retryTimer = window.setTimeout(() => {
            retryTimer = null;
            if (cancelled) return;
            void Promise.all(
              page.imageBlocks.map(
                (ib, idx) => currentImgs[idx] ?? getImageBlockDrawable(ib, scales[idx])
              )
            ).then((nextImgs) => handleResolved(nextImgs, currentImgs, retryIdx + 1));
          }, RETRY_DELAYS_MS[retryIdx]);
        };

        void Promise.all(
          page.imageBlocks.map((ib, idx) => cached[idx] ?? getImageBlockDrawable(ib, scales[idx]))
        ).then((imgs) => handleResolved(imgs, cached, 0));
      }
    }

    return () => {
      cancelled = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (committedRafRef.current !== null) {
        window.cancelAnimationFrame(committedRafRef.current);
        committedRafRef.current = null;
      }
    };
  }, [isVisible, canvasEpoch, page.width, page.height, page.strokes, page.imageBlocks, darkMode, getPixelScale, effectiveTile.tiled, effectiveTile.x, effectiveTile.y, effectiveTile.w, effectiveTile.h]);

  // 3. Size Active Canvas only on the active page (saves ~33% GPU VRAM on idle pages)
  const ensureActiveCanvasSized = useCallback(() => {
    const canvas = activeCanvasRef.current;
    if (!canvas) return;
    const scale = getPixelScale();
    const targetW = Math.max(1, Math.round(effectiveTile.w * scale));
    const targetH = Math.max(1, Math.round(effectiveTile.h * scale));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      activeCtxRef.current = null;
    }
    getActiveCtx();
  }, [effectiveTile.w, effectiveTile.h, getPixelScale, getActiveCtx]);

  useEffect(() => {
    const canvas = activeCanvasRef.current;
    if (!isVisible || !isActivePage) {
      activeCtxRef.current = null;
      if (canvas && !drawingRef.current.active) {
        canvas.width = 0;
        canvas.height = 0;
      }
      return;
    }
    ensureActiveCanvasSized();
  }, [isVisible, isActivePage, canvasEpoch, ensureActiveCanvasSized]);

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
    [darkMode, getActiveCtx, getPixelScale, pressureEnabled, tileRef, toolConfigs]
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

    if (d.mode === 'snip') {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      activeDirtyRectRef.current = null;
      liveDrawnCountRef.current = 0;
      if (d.points.length >= 2) {
        const p0 = d.points[0];
        const p1 = d.points[d.points.length - 1];
        const { x: rx, y: ry, width: rw, height: rh } = computeClampedSnipRect(
          p0,
          p1,
          page.width,
          page.height
        );
        ctx.save();
        ctx.scale(scale, scale);
        if (tileRef.current.tiled) {
          ctx.translate(-tileOffX, -tileOffY);
        }
        // Spotlight scrim outside the snip region so the selected content stays 100% bright
        ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
        ctx.beginPath();
        ctx.rect(0, 0, page.width, page.height);
        ctx.rect(rx, ry, rw, rh);
        ctx.fill('evenodd');

        // Crisp solid selection border
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 2;
        ctx.setLineDash([]);
        ctx.strokeRect(rx, ry, rw, rh);

        // Corner handle squares
        const hs = 6;
        const corners = [
          [rx, ry],
          [rx + rw, ry],
          [rx, ry + rh],
          [rx + rw, ry + rh],
        ];
        ctx.fillStyle = '#ffffff';
        for (const [cx, cy] of corners) {
          ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
          ctx.strokeRect(cx - hs / 2, cy - hs / 2, hs, hs);
        }

        // Live dimension badge
        const label = `${Math.round(rw)} × ${Math.round(rh)}`;
        ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        const metrics = ctx.measureText(label);
        const pillW = metrics.width + 12;
        const pillH = 20;
        const pillX = Math.max(2, Math.min(page.width - pillW - 2, rx));
        const pillY = ry >= 26 ? ry - 24 : Math.min(page.height - pillH - 2, ry + 6);
        ctx.fillStyle = '#2563eb';
        ctx.fillRect(pillX, pillY, pillW, pillH);
        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, pillX + 6, pillY + pillH / 2 + 0.5);
        ctx.restore();

        activeDirtyRectRef.current = { x: 0, y: 0, w: canvas.width, h: canvas.height };
      }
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

    if (d.mode !== 'draw' && d.mode !== 'shape') return;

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
      let dirtyRect = logicalBoxToCanvasDirtyRect(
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
      if (d.mode === 'shape') {
        const s = d.snappedShape;
        const label =
          s.kind === 'line' || s.kind === 'arrow' || s.kind === 'doubleArrow'
            ? (() => {
                const p0 = s.points[0];
                const p1 = s.points[s.points.length - 1];
                const len = Math.round(Math.hypot(p1.x - p0.x, p1.y - p0.y));
                const deg = Math.round((Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180) / Math.PI);
                return `${len}px · ${deg}°`;
              })()
            : s.kind === 'circle' || s.kind === 'ellipse'
              ? `${Math.round((s.rx ?? 0) * 2)} × ${Math.round((s.ry ?? 0) * 2)}`
              : (() => {
                  const sb = computeShapeBBox(s, 0);
                  return `${Math.round(sb.maxX - sb.minX)} × ${Math.round(sb.maxY - sb.minY)}`;
                })();
        const pillBox = computeShapeBBox(s, 6);
        ctx.save();
        ctx.scale(scale, scale);
        if (tileRef.current.tiled) {
          ctx.translate(-tileOffX, -tileOffY);
        }
        ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        const metrics = ctx.measureText(label);
        const pillW = metrics.width + 10;
        const pillH = 18;
        const pillX = Math.max(2, Math.min(page.width - pillW - 2, pillBox.minX));
        const pillY =
          pillBox.minY >= 24
            ? pillBox.minY - 22
            : Math.min(page.height - pillH - 2, pillBox.maxY + 4);
        ctx.fillStyle = '#2563eb';
        ctx.fillRect(pillX, pillY, pillW, pillH);
        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, pillX + 5, pillY + pillH / 2 + 0.5);
        ctx.restore();
        dirtyRect = { x: 0, y: 0, w: canvas.width, h: canvas.height };
      }
      activeDirtyRectRef.current = dirtyRect;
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
  }, [darkMode, getActiveCtx, getPixelScale, page.height, page.width, tapeColor, tileRef, toolConfigs]);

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
          d.pathLen += Math.hypot(dx, dy);
          scrollContainerRef.current.scrollLeft -= dx;
          scrollContainerRef.current.scrollTop -= dy;
          d.panLast = { x: nativeEv.clientX, y: nativeEv.clientY };
        }
        return;
      }

      const rect = d.rect ?? containerRef.current?.getBoundingClientRect() ?? canvas.getBoundingClientRect();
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
          pushLaserPoint(rawPt.x, rawPt.y);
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

        if (d.mode === 'shape' && d.points.length > 0) {
          d.points = [d.points[0], pt];
          d.snappedShape = buildShapeFromDrag(shapePreset, d.points[0], pt, {
            constrain: nativeEv.shiftKey,
            fromCenter: nativeEv.altKey,
            dashed: shapeDashed,
            filled: shapeFilled,
          });
          addedPoint = true;
          continue;
        }

        if (d.mode === 'draw' && !d.lockedRulerEdge && nativeEv.shiftKey && d.points.length >= 1) {
          clearDwellTimer();
          d.snappedShape = buildShapeFromDrag('line', d.points[0], pt, {
            constrain: true,
          });
          addedPoint = true;
          continue;
        }

        if (d.mode === 'draw' && d.snappedShape) {
          if (d.snappedShape.kind === 'line' || d.snappedShape.kind === 'arrow') {
            d.snappedShape = {
              ...d.snappedShape,
              points: [d.snappedShape.points[0], { x: pt.x, y: pt.y }],
            };
          } else if (d.snappedShape.kind === 'circle') {
            const cx = d.snappedShape.cx ?? pt.x;
            const cy = d.snappedShape.cy ?? pt.y;
            const r = Math.max(10, Math.hypot(pt.x - cx, pt.y - cy));
            d.snappedShape = { ...d.snappedShape, rx: r, ry: r };
          } else if (d.snappedShape.kind === 'ellipse') {
            const cx = d.snappedShape.cx ?? pt.x;
            const cy = d.snappedShape.cy ?? pt.y;
            const rx = Math.max(10, Math.abs(pt.x - cx));
            const ry = Math.max(10, Math.abs(pt.y - cy));
            d.snappedShape = { ...d.snappedShape, rx, ry };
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
      } else if (d.mode === 'shape') {
        scheduleLivePreview();
      } else if (d.mode === 'draw' && d.snappedShape) {
        scheduleLivePreview();
      } else if (d.mode === 'draw' && !d.snappedShape && d.tool !== 'highlighter') {
        if (collabActive && activeNotebookId && d.points.length > 0) {
          const tip = d.points[d.points.length - 1];
          emitCollabCursor(activeNotebookId, page.id, tip.x, tip.y, d.points);
        }
        drawIncrementalPenPoints(false);
        // Transient 1-2 point predicted stroke tip updated only on pointermove (never pointerrawupdate)
        // and skipped during brief CPU contention spikes (> 18ms frame delta) to keep main thread fluid
        const predEl = predictedPathRef.current;
        const predSvg = predictedSvgRef.current;
        if (!fromRawUpdate && predEl && predSvg) {
          const predictedRaw =
            !highCpuContention && typeof nativeEv.getPredictedEvents === 'function'
              ? nativeEv.getPredictedEvents().slice(0, 3)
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
            const maxPredDist = 28;
            for (const pev of predictedRaw) {
              const rawP = toLogicalPoint(pev, rect, zoom, pressureEnabled);
              let px = rawP.x;
              let py = rawP.y;
              const pdx = px - lastPt.x;
              const pdy = py - lastPt.y;
              const pDist = Math.hypot(pdx, pdy);
              if (pDist > maxPredDist) {
                const clampScale = maxPredDist / pDist;
                px = lastPt.x + pdx * clampScale;
                py = lastPt.y + pdy * clampScale;
              }
              const clampedP = { ...rawP, x: px, y: py };
              const projected =
                d.lockedRulerEdge && ruler && isActivePage
                  ? {
                      ...clampedP,
                      ...projectPointOntoRulerEdge(
                        clampedP,
                        ruler,
                        d.lockedRulerEdge,
                        Math.max(1, cfg.size * 0.4)
                      ),
                    }
                  : clampedP;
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
      } else if (d.mode === 'draw' || d.mode === 'lasso' || d.mode === 'tape' || d.mode === 'snip') {
        predictedPathRef.current?.setAttribute('d', '');
        if (predictedSvgRef.current) predictedSvgRef.current.style.display = 'none';
        scheduleLivePreview();
      }
    },
    [
      activeNotebookId,
      clearDwellTimer,
      collabActive,
      darkMode,
      drawIncrementalPenPoints,
      isActivePage,
      page.id,
      pressureEnabled,
      pushLaserPoint,
      ruler,
      scheduleDwellCheck,
      scheduleEraseFlush,
      scheduleLivePreview,
      scrollContainerRef,
      shapeDashed,
      shapeFilled,
      shapePreset,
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
    const drawing = drawingRef.current;
    return () => {
      if (liveRafRef.current !== null) {
        window.cancelAnimationFrame(liveRafRef.current);
        liveRafRef.current = null;
      }
      if (eraseRafRef.current !== null) {
        window.cancelAnimationFrame(eraseRafRef.current);
        eraseRafRef.current = null;
      }
      if (pinchScrollRafRef.current !== null) {
        window.cancelAnimationFrame(pinchScrollRafRef.current);
        pinchScrollRafRef.current = null;
      }
      pinchScrollAnchorRef.current = null;
      if (drawing.dwellTimer !== null) {
        window.clearTimeout(drawing.dwellTimer);
        drawing.dwellTimer = null;
      }
      if (drawing.active) {
        drawing.active = false;
        setPointerDrawingActive(false);
      }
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
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failures
      }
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
    if (drawingRef.current.active) return;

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
      setEditingTextId(id);
      return;
    }

    // If editing a text block (e.g. opened via right-click while holding Pen/Eraser),
    // clicking outside on the canvas finishes editing without drawing a stray mark.
    if (editingTextId !== null) {
      e.preventDefault();
      setEditingTextId(null);
      return;
    }

    if (canvas.width === 0 || canvas.height === 0) {
      ensureActiveCanvasSized();
    }

    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture failures
    }

    // Stylus eraser barrel/tail button & stylus side-button lasso check
    const isStylusEraser =
      e.pointerType === 'pen' && ((e.buttons & 32) === 32 || e.button === 5);
    const isStylusBarrelLasso =
      e.pointerType === 'pen' && !isStylusEraser && ((e.buttons & 2) === 2 || e.button === 2);
    if (isStylusBarrelLasso) {
      suppressNextContextMenuRef.current = true;
      if (suppressContextMenuTimerRef.current !== null) {
        window.clearTimeout(suppressContextMenuTimerRef.current);
      }
      suppressContextMenuTimerRef.current = window.setTimeout(() => {
        suppressNextContextMenuRef.current = false;
        suppressContextMenuTimerRef.current = null;
      }, 500);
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

    if (isStylusBarrelLasso) {
      clearSelection();
      d.mode = 'lasso';
      drawLivePreview();
      return;
    }

    if (activeTool === 'pan') {
      d.mode = 'pan';
      d.panLast = { x: e.clientX, y: e.clientY };
      return;
    }

    if (activeTool === 'laser') {
      d.mode = 'laser';
      startLaser(pt.x, pt.y);
      return;
    }

    if (activeTool === 'eraser' || isStylusEraser) {
      d.mode = 'erase';
      setPointerDrawingActive(true);
      pendingErasePtsRef.current.push({ x: pt.x, y: pt.y });
      flushPendingErase();
      return;
    }

    if (activeTool === 'snip') {
      clearSelection();
      setSnipRect(null);
      d.mode = 'snip';
      drawLivePreview();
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

    if (activeTool === 'shape') {
      if (selection) clearSelection();
      d.mode = 'shape';
      d.tool = lastPenTool;
      setPointerDrawingActive(true);
      d.snappedShape = buildShapeFromDrag(shapePreset, pt, pt, {
        constrain: e.shiftKey,
        fromCenter: e.altKey,
        dashed: shapeDashed,
        filled: shapeFilled,
      });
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
            const prevZoom = useAppStore.getState().zoom;
            const nextZoom = Math.max(0.5, Math.min(5, prevZoom * ratio));
            const sc = scrollContainerRef.current;
            if (sc && nextZoom !== prevZoom) {
              const sRect = sc.getBoundingClientRect();
              const midX = (pts[0].x + pts[1].x) / 2 - sRect.left;
              const midY = (pts[0].y + pts[1].y) / 2 - sRect.top;
              if (!pinchScrollAnchorRef.current) {
                pinchScrollAnchorRef.current = {
                  worldX: (sc.scrollLeft + midX) / prevZoom,
                  worldY: (sc.scrollTop + midY) / prevZoom,
                  midX,
                  midY,
                };
              } else {
                pinchScrollAnchorRef.current.midX = midX;
                pinchScrollAnchorRef.current.midY = midY;
              }
              setZoom(nextZoom);
              if (pinchScrollRafRef.current === null) {
                pinchScrollRafRef.current = window.requestAnimationFrame(() => {
                  pinchScrollRafRef.current = null;
                  const anchor = pinchScrollAnchorRef.current;
                  pinchScrollAnchorRef.current = null;
                  const targetSc = scrollContainerRef.current;
                  if (!anchor || !targetSc) return;
                  const latestZoom = useAppStore.getState().zoom;
                  targetSc.scrollLeft = Math.max(0, anchor.worldX * latestZoom - anchor.midX);
                  targetSc.scrollTop = Math.max(0, anchor.worldY * latestZoom - anchor.midY);
                });
              }
            } else {
              setZoom(nextZoom);
            }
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
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release failures
      }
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
    flushPendingTileUpdate();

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

    if (mode === 'snip') {
      clearActiveOverlay();
      if (points.length >= 2) {
        const p0 = points[0];
        const p1 = points[points.length - 1];
        const clamped = computeClampedSnipRect(p0, p1, page.width, page.height);
        if (clamped.width >= 24 && clamped.height >= 24) {
          setSnipRect(clamped);
        } else {
          setSnipRect(null);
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
            if (isPointInImageBlock(tap.x, tap.y, ib)) {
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
              textId: null,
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

    if (mode === 'draw' || mode === 'shape') {
      // Left-margin swipe gesture -> interactive Add Space / Split bar
      if (mode === 'draw' && tool !== 'highlighter' && !snappedShape && !lockedRulerEdge) {
        const marginSwipe = isLeftMarginSwipe(points, page.strokes);
        if (marginSwipe.triggered) {
          clearActiveOverlay();
          setAddSpaceBar({ originY: marginSwipe.y, currentY: marginSwipe.y });
          showToast(t('toast.addSpaceHint'));
          return;
        }
      }

      // Scratch-out gesture check (MS Journal signature feature)
      if (mode === 'draw' && scratchOutEnabled && !snappedShape && !lockedRulerEdge) {
        const scratch = isScratchOutGesture(
          points,
          page.strokes,
          tool,
          zoom,
          scratchOutSensitivity
        );
        if (scratch.triggered) {
          clearActiveOverlay();
          const targetNotebookId = useAppStore.getState().activeNotebookId;
          const erasedIdSet = new Set(scratch.erasedIds);
          const ghostStrokes = page.strokes.filter((s) => erasedIdSet.has(s.id));
          if (ghostStrokes.length > 0) {
            if (erasingGhostTimerRef.current !== null) {
              window.clearTimeout(erasingGhostTimerRef.current);
            }
            setErasingGhost({ key: crypto.randomUUID(), strokes: ghostStrokes });
            erasingGhostTimerRef.current = window.setTimeout(() => {
              setErasingGhost(null);
              erasingGhostTimerRef.current = null;
            }, 260);
          }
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
      if (
        mode === 'draw' &&
        instantLassoEnabled &&
        tool !== 'highlighter' &&
        !snappedShape &&
        !lockedRulerEdge
      ) {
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

      if (mode === 'shape') {
        if (
          points.length < 2 ||
          Math.hypot(points[points.length - 1].x - points[0].x, points[points.length - 1].y - points[0].y) < 6
        ) {
          clearActiveOverlay();
          return;
        }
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
      const shapePad = finalShape
        ? Math.max(
            12,
            cfg.size * (tool === 'highlighter' ? 2.6 : 1.5),
            finalShape.kind === 'arrow' || finalShape.kind === 'doubleArrow'
              ? Math.max(14, cfg.size * 3.8)
              : 12
          )
        : 10;
      const bbox = finalShape
        ? computeShapeBBox(finalShape, shapePad)
        : computeBBox(points, Math.max(8, cfg.size * 2));

      const strokePoints = finalShape
        ? finalShape.points.length >= 2
          ? [
              { ...points[0], x: finalShape.points[0].x, y: finalShape.points[0].y },
              {
                ...points[points.length - 1],
                x: finalShape.points[finalShape.points.length - 1].x,
                y: finalShape.points[finalShape.points.length - 1].y,
                t: Math.max(points[0].t + 1, points[points.length - 1].t),
              },
            ]
          : [points[0], points[points.length - 1]]
        : points;

      const stroke: Stroke = {
        id: `stroke-${crypto.randomUUID()}`,
        tool,
        color: cfg.color,
        size: cfg.size,
        opacity: cfg.opacity,
        points: strokePoints,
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
      if (suppressContextMenuTimerRef.current !== null) {
        window.clearTimeout(suppressContextMenuTimerRef.current);
        suppressContextMenuTimerRef.current = null;
      }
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

    // Hit-test text boxes first (works even while holding Pen/Eraser/Pan tools where TextBlockItem is pointer-events-none)
    // Skip in Snip mode so right-clicking a snip region keeps Snip + Paste/Page options accessible.
    let hitTextId: string | null = null;
    if (activeTool !== 'snip') {
      const textEls = containerRef.current.querySelectorAll<HTMLElement>('[data-text-block-id]');
      for (let i = textEls.length - 1; i >= 0; i--) {
        const el = textEls[i];
        const tr = el.getBoundingClientRect();
        if (e.clientX >= tr.left && e.clientX <= tr.right && e.clientY >= tr.top && e.clientY <= tr.bottom) {
          hitTextId = el.dataset.textBlockId ?? null;
          break;
        }
      }
      if (!hitTextId) {
        for (let i = page.textBlocks.length - 1; i >= 0; i--) {
          const tb = page.textBlocks[i];
          if (pageX >= tb.x && pageX <= tb.x + tb.width && pageY >= tb.y && pageY <= tb.y + tb.height) {
            hitTextId = tb.id;
            break;
          }
        }
      }
    }

    let hitImageId: string | null = null;
    if (!hitTextId && activeTool !== 'snip') {
      for (let i = page.imageBlocks.length - 1; i >= 0; i--) {
        const ib = page.imageBlocks[i];
        if (isPointInImageBlock(pageX, pageY, ib)) {
          hitImageId = ib.id;
          break;
        }
      }
    }

    if (hitImageId) {
      selectImageBlock(page.id, hitImageId);
    }

    const menuW = 248;
    const snipExtraH = activeSnipRect ? 115 : 0;
    const menuH = (hitTextId ? 220 : hitImageId ? 230 : 480) + snipExtraH;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 820;
    const clampedX = Math.max(8, Math.min(e.clientX, vw - menuW - 8));
    const clampedY = Math.max(8, Math.min(e.clientY, vh - menuH - 8));

    setContextMenu({
      clientX: clampedX,
      clientY: clampedY,
      pageX,
      pageY,
      textId: hitTextId,
      imageId: hitImageId,
      showTemplates: false,
    });
  };

  const handlePasteAtPosition = async (anchorX: number, anchorY: number) => {
    await pasteClipboardAtPosition({
      pageId: page.id,
      anchorX,
      anchorY,
      getInternalClip: () => useAppStore.getState().clipboard,
      pasteClipboard,
      addImageFromFile,
      showToast,
      emptyMessage: t('toast.clipboardEmpty'),
    });
    setContextMenu(null);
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
      {!zenMode && (
        <PageHeaderBar
          page={page}
          pageIndex={pageIndex}
          totalPages={totalPages}
          zoom={zoom}
          setPageTemplate={setPageTemplate}
          setPageLineSpacing={setPageLineSpacing}
          togglePageBookmark={togglePageBookmark}
          addPageBefore={addPageBefore}
          addPage={addPage}
          duplicatePage={duplicatePage}
          deletePage={deletePage}
        />
      )}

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
                  onLostPointerCapture={(ev) => {
                    if (touchPointersRef.current.has(ev.pointerId)) {
                      touchPointersRef.current.delete(ev.pointerId);
                      if (touchPointersRef.current.size < 2) {
                        pinchDistRef.current = null;
                      }
                    }
                  }}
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
              <AudioInkHighlightOverlay
                pageWidth={page.width}
                pageHeight={page.height}
                strokes={page.strokes}
                audioPlaybackTime={audioPlaybackTime}
              />
            )}

            {/* Scratch-out visual fade-out feedback */}
            <RemotePeersOverlay
              pageId={page.id}
              pageWidth={page.width}
              pageHeight={page.height}
              zoom={zoom}
            />

            {erasingGhost && (
              <ScratchOutGhostOverlay
                pageWidth={page.width}
                pageHeight={page.height}
                ghost={erasingGhost}
              />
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
                pageWidth={page.width}
                pageHeight={page.height}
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
                pageWidth={page.width}
                block={tb}
                zoom={zoom}
                darkMode={darkMode}
                isSelected={Boolean(activeSelection?.textIds.includes(tb.id))}
                isEditing={editingTextId === tb.id}
                onRequestEdit={() => setEditingTextId(tb.id)}
                onRequestExpand={() => {
                  setEditingTextId(null);
                  setExpandedTextId(tb.id);
                }}
                onFinishEdit={() => setEditingTextId((cur) => (cur === tb.id ? null : cur))}
                interactive={
                  activeTool === 'text' ||
                  activeTool === 'lasso' ||
                  Boolean(activeSelection?.textIds.includes(tb.id))
                }
              />
            ))}

            {/* Study Tape / Flashcard revision masks */}
            {page.tapeBlocks && page.tapeBlocks.length > 0 && (
              <StudyTapeOverlay
                pageId={page.id}
                tapeBlocks={page.tapeBlocks}
                zoom={zoom}
                toggleTapeRevealed={toggleTapeRevealed}
                deleteTapeBlock={deleteTapeBlock}
              />
            )}

            {ruler && isActivePage && (
              <RulerOverlay zoom={zoom} pageWidth={page.width} pageHeight={page.height} />
            )}

            {/* Native Region Snip marquee (resizable 4-corner/4-edge/move) & quick actions */}
            {activeSnipRect && (
              <SnipOverlay
                rect={activeSnipRect}
                pageWidth={page.width}
                pageHeight={page.height}
                zoom={zoom}
                busy={snipBusy}
                primaryLabel={t('snip.pasteBelow')}
                primaryTestId="snip-to-page-below-btn"
                onChangeRect={setSnipRect}
                onCopy={handleCopySnip}
                onPrimary={handlePasteSnipBelow}
                onCancel={() => setSnipRect(null)}
              />
            )}

            {/* Lasso Selection Box & Floating Action Pill */}
            {activeSelection && (
              <SelectionOverlay
                selection={activeSelection}
                pageWidth={page.width}
                pageHeight={page.height}
                zoom={zoom}
                colorblindSafePalette={colorblindSafePalette}
                onMovePointerDown={handleSelectionMovePointerDown}
                onScalePointerDown={handleSelectionScalePointerDown}
                recolorSelection={recolorSelection}
                resizeSelectionStrokes={resizeSelectionStrokes}
                openOcrModal={() => setOcrModalOpen(true)}
                copySelection={copySelection}
                duplicateSelection={duplicateSelection}
                deleteSelection={deleteSelection}
              />
            )}

            {/* Interactive Add Space Horizontal Bar */}
            {addSpaceBar && (
              <AddSpaceBarOverlay
                addSpaceBar={addSpaceBar}
                zoom={zoom}
                onDragPointerDown={handleAddSpaceDragPointerDown}
                onSplit={() => {
                  splitPageAt(page.id, addSpaceBar.currentY);
                  setAddSpaceBar(null);
                }}
                onDone={() => setAddSpaceBar(null)}
              />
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
              <div data-inkfolio-context-menu="true">
                <PageContextMenu
                  contextMenu={contextMenu}
                  setContextMenu={setContextMenu}
                  page={page}
                  pageIndex={pageIndex}
                  totalPages={totalPages}
                  themeId={themeId}
                  activeSelection={activeSelection}
                  clipboard={clipboard}
                  selectTextBlock={selectTextBlock}
                  onEditTextBlock={(id) => setEditingTextId(id)}
                  onExpandTextBlock={(id) => {
                    setEditingTextId(null);
                    setExpandedTextId(id);
                  }}
                  deleteTextBlock={deleteTextBlock}
                  selectImageBlock={selectImageBlock}
                  copyImageBlock={copyImageBlock}
                  updateImageBlock={updateImageBlock}
                  deleteImageBlock={deleteImageBlock}
                  copySelection={copySelection}
                  duplicateSelection={duplicateSelection}
                  onPasteAtPosition={(x, y) => void handlePasteAtPosition(x, y)}
                  onOpenAddSpaceBar={(y) => setAddSpaceBar({ originY: y, currentY: y })}
                  splitPageAt={splitPageAt}
                  addTextBlock={addTextBlock}
                  onTextBlockCreated={setEditingTextId}
                  onPickImageAt={(x, y) => {
                    contextAnchorRef.current = { x, y };
                    contextImageInputRef.current?.click();
                  }}
                  duplicatePage={duplicatePage}
                  addPageBefore={addPageBefore}
                  addPage={addPage}
                  setPageTemplate={setPageTemplate}
                  setExportOpen={setExportOpen}
                  clearPage={clearPage}
                  deletePage={deletePage}
                  showToast={showToast}
                  hasSnipRect={Boolean(activeSnipRect)}
                  onCopySnip={handleCopySnip}
                  onPasteSnipBelow={handlePasteSnipBelow}
                  onCancelSnip={() => setSnipRect(null)}
                />
              </div>
            )}
          </>
        )}
      </div>
      {expandedTextBlock && (
        <TextBlockEditorModal
          pageId={page.id}
          block={expandedTextBlock}
          darkMode={darkMode}
          onClose={() => setExpandedTextId(null)}
        />
      )}
    </div>
  );
});
