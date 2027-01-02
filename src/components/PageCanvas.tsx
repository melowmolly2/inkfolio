import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { translate } from '../i18n';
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
import {
  useActivePreviewRenderer,
  createInitialDrawingState,
  type DrawingSessionState,
} from './canvas/useActivePreviewRenderer';
import {
  useCanvasSelectionAndSpaceDrag,
  type AddSpaceBarState,
} from './canvas/useCanvasSelectionAndSpaceDrag';
import { useCanvasViewportAndRecovery } from './canvas/useCanvasViewportAndRecovery';
import {
  useCommittedCanvasLayer,
  type CommittedCanvasState,
} from './canvas/useCommittedCanvasLayer';
import { useEraserSession } from './canvas/useEraserSession';
import { useLaserPointer } from './canvas/useLaserPointer';
import { usePdfBackgroundLayer } from './canvas/usePdfBackgroundLayer';
import { isPointInImageBlock, usePointerEngine } from './canvas/usePointerEngine';
import { useSnipSession } from './canvas/useSnipSession';
import { buildPastedTextBlock, pasteClipboardAtPosition } from './canvas/canvasClipboard';
import {
  computeAlignmentGuides,
  type AlignmentGuideLine,
  type RectBox,
} from '../engine/alignmentGuides';
import { computeReplayCutoffSignature } from '../engine/audioInkSync';
import { getTheme } from '../engine/themes';
import { useT } from '../i18n';
import { setPointerDrawingActive, useAppStore } from '../store/useAppStore';
import type { Page, Stroke } from '../types/note';
import { RulerOverlay } from './RulerOverlay';
import { TextBlockItem } from './TextBlockItem';
import { ZoomBoxFrameOverlay } from './ZoomBoxFrameOverlay';

const TextBlockEditorModal = lazy(() =>
  import('./TextBlockEditorModal').then((m) => ({ default: m.TextBlockEditorModal }))
);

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
    saveSelectionAsCustomStamp,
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
    audioPlaybackRecordingId,
    audioReplayInkEnabled,
    zoomBoxVisible,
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
      saveSelectionAsCustomStamp: s.saveSelectionAsCustomStamp,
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
      audioPlaybackRecordingId: s.audioPlaybackRecordingId,
      audioReplayInkEnabled: s.audioReplayInkEnabled,
      zoomBoxVisible: s.zoomBox.visible,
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
  const contextImageInputRef = useRef<HTMLInputElement>(null);

  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [expandedTextId, setExpandedTextId] = useState<string | null>(null);
  const [alignmentGuides, setAlignmentGuides] = useState<AlignmentGuideLine[]>([]);
  const [quickConvertBusy, setQuickConvertBusy] = useState(false);

  const handleSnapBlockPosition = useCallback(
    (moving: { id: string; x: number; y: number; width: number; height: number }) => {
      const siblings: RectBox[] = [
        ...page.textBlocks
          .filter((tb) => tb.id !== moving.id)
          .map((tb) => ({ id: tb.id, x: tb.x, y: tb.y, width: tb.width, height: tb.height })),
        ...page.imageBlocks
          .filter((ib) => ib.id !== moving.id)
          .map((ib) => ({ id: ib.id, x: ib.x, y: ib.y, width: ib.width, height: ib.height })),
      ];
      const result = computeAlignmentGuides(moving, siblings, page.width, page.height);
      setAlignmentGuides(result.guides);
      return { x: result.x, y: result.y };
    },
    [page.imageBlocks, page.textBlocks, page.width, page.height]
  );

  const handleBlockDragEnd = useCallback(() => {
    setAlignmentGuides([]);
  }, []);

  const handleQuickConvertSelectionToText = useCallback(async () => {
    const sel = useAppStore.getState().selection;
    const currentSelection = sel && sel.pageId === page.id ? sel : null;
    if (!currentSelection || currentSelection.strokeIds.length === 0 || quickConvertBusy) return;
    const lang = useAppStore.getState().language;
    const selectedSet = new Set(currentSelection.strokeIds);
    const strokes = page.strokes.filter((s) => selectedSet.has(s.id));
    if (strokes.length === 0) return;

    setQuickConvertBusy(true);
    try {
      const ocrMod = await import('../engine/handwritingOcr');
      const cfg = ocrMod.loadOcrConfig();
      if (!ocrMod.isOcrConfigReady(cfg)) {
        setOcrModalOpen(true);
        showToast(translate(lang, 'ocr.configureProviderToast'));
        return;
      }
      const rendered = ocrMod.renderStrokesToPngDataUrl(strokes);
      if (!rendered) return;
      const mode = cfg.provider === 'local-math' ? 'math' : (cfg.autoIndexMode ?? 'text');
      const rawText = await ocrMod.runHandwritingOcr(
        rendered.base64,
        cfg,
        mode,
        useAppStore.getState().language
      );
      const trimmed = rawText.trim();
      if (!trimmed) {
        showToast(translate(lang, 'ocr.noTextRecognized'));
        return;
      }
      const content =
        mode === 'math' && !trimmed.includes('$') ? `$$\n${trimmed}\n$$` : trimmed;
      const bbox = currentSelection.bbox;
      const width = Math.max(220, Math.min(page.width - 32, Math.round(bbox.maxX - bbox.minX + 40)));
      const yBelow = bbox.maxY + 12;
      const y = yBelow + 80 <= page.height ? yBelow : Math.max(16, bbox.minY);
      const x = Math.max(16, Math.min(page.width - width - 16, bbox.minX));
      addTextBlock(page.id, {
        x,
        y,
        width,
        height: 90,
        content,
        fontSize: 16,
        fontFamily: 'sans',
        color: '#111827',
        bgColor: 'rgba(255,255,255,0.92)',
      });
      showToast(translate(lang, 'ocr.convertedToTextBox'));
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : translate(lang, 'ocr.quickConvertFailed')
      );
    } finally {
      setQuickConvertBusy(false);
    }
  }, [addTextBlock, page.height, page.id, page.strokes, page.width, quickConvertBusy, setOcrModalOpen, showToast]);
  const expandedTextBlock = expandedTextId
    ? (page.textBlocks.find((tb) => tb.id === expandedTextId) ?? null)
    : null;
  const [contextMenu, setContextMenu] = useState<PageContextMenuState | null>(null);
  const [addSpaceBar, setAddSpaceBar] = useState<AddSpaceBarState | null>(null);
  const { activeSnipRect, snipBusy, setSnipRect, handleCopySnip, handlePasteSnipBelow } =
    useSnipSession({
      page,
      activeTool,
      isActivePage,
      copySnipBlock,
      pasteSnipToPageBelow,
      showToast,
    });
  const activeNotebookId = useAppStore((s) => s.activeNotebookId);
  const collabActive = useAppStore((s) => Boolean(s.collabInfo));
  const collabReadOnly = useAppStore((s) =>
    Boolean(
      s.collabInfo &&
        s.collabInfo.notebookId === s.activeNotebookId &&
        s.collabInfo.role === 'view'
    )
  );
  const contextAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextContextMenuRef = useRef(false);
  const suppressContextMenuTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (suppressContextMenuTimerRef.current !== null) {
        window.clearTimeout(suppressContextMenuTimerRef.current);
        suppressContextMenuTimerRef.current = null;
      }
    };
  }, []);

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

  const committedStateRef = useRef<CommittedCanvasState | null>(null);
  const touchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchDistRef = useRef<number | null>(null);

  // Mutable live-drawing refs (zero React re-renders during pen strokes)
  const drawingRef = useRef<DrawingSessionState>(createInitialDrawingState());

  const {
    erasingGhost,
    queueErasePoint,
    clearPendingErasePoints,
    flushPendingErase,
    scheduleEraseFlush,
    cancelPendingErase,
    triggerScratchOutGhost,
  } = useEraserSession({
    pageId: page.id,
    eraserMode,
    eraseStrokesAtPoints,
    erasedAnythingRef: drawingRef,
  });

  const activeSelection = selection && selection.pageId === page.id ? selection : null;

  const {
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
    if (drawingRef.current.dwellTimer !== null) {
      window.clearTimeout(drawingRef.current.dwellTimer);
      drawingRef.current.dwellTimer = null;
    }
    if (drawingRef.current.active) {
      drawingRef.current.active = false;
      setPointerDrawingActive(false);
    }
  }, []);

  const handleViewportHide = useCallback(() => {
    committedStateRef.current = null;
    activeCtxRef.current = null;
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
  }, []);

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
  usePdfBackgroundLayer({
    bgCanvasRef,
    isVisible,
    canvasEpoch,
    pageWidth: page.width,
    pageHeight: page.height,
    template: page.template,
    lineSpacing: page.lineSpacing,
    customTemplateAssetId: page.customTemplateAssetId,
    pdfAssetId: page.pdfAssetId,
    pdfPageIndex: page.pdfPageIndex,
    themeId,
    darkMode,
    effectiveTile,
    getPixelScale,
    triggerCanvasRemount,
    canvasRecoveryRetriesRef,
  });

  const activeAudioRec =
    audioPlaybackTime !== null && audioPlaybackRecordingId
      ? (page.audioRecordings?.find((r) => r.id === audioPlaybackRecordingId) ?? null)
      : null;
  const audioReplayCurrentOffsetMs =
    activeAudioRec && audioPlaybackTime !== null
      ? Math.max(0, audioPlaybackTime - activeAudioRec.startedAt)
      : 0;
  const audioReplaySignature = computeReplayCutoffSignature(
    page.strokes,
    activeAudioRec,
    audioReplayCurrentOffsetMs,
    audioReplayInkEnabled
  );
  const audioReplayFilter = useMemo(
    () =>
      activeAudioRec && audioReplayInkEnabled && audioReplaySignature
        ? {
            recording: activeAudioRec,
            currentOffsetMs: audioReplayCurrentOffsetMs,
            signature: audioReplaySignature,
          }
        : null,
    // Intentionally keyed on audioReplaySignature so 60fps playback only repaints
    // the committed canvas when a stroke actually crosses the playhead cutoff.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeAudioRec?.id, audioReplayInkEnabled, audioReplaySignature]
  );

  // 2. Render Committed Canvas (Cached Images + Incremental & Chunked Strokes)
  useCommittedCanvasLayer({
    committedCanvasRef,
    committedStateRef,
    prepaintedStrokeRef,
    isVisible,
    canvasEpoch,
    pageWidth: page.width,
    pageHeight: page.height,
    strokes: page.strokes,
    imageBlocks: page.imageBlocks,
    darkMode,
    effectiveTile,
    getPixelScale,
    audioReplayFilter,
  });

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

  const {
    drawIncrementalPenPoints,
    drawLivePreview,
    scheduleLivePreview,
    cancelLivePreview,
    resetLivePreviewState,
    clearActiveOverlay,
  } = useActivePreviewRenderer({
    activeCanvasRef,
    predictedSvgRef,
    predictedPathRef,
    drawingRef,
    tileRef,
    pageWidth: page.width,
    pageHeight: page.height,
    darkMode,
    pressureEnabled,
    tapeColor,
    toolConfigs,
    getActiveCtx,
    getPixelScale,
  });

  const {
    handlePointerEnter,
    handlePointerDown,
    handlePointerMove,
    finishStroke,
    handleLostPointerCapture,
  } = usePointerEngine({
    page,
    isLastPage,
    isActivePage,
    isVisible,
    canvasEpoch,
    activeNotebookId,
    collabActive,
    collabReadOnly,
    isInfiniteNotebook,
    activeTool,
    lastPenTool,
    shapePreset,
    shapeDashed,
    shapeFilled,
    toolConfigs,
    palmRejection,
    pressureEnabled,
    scratchOutEnabled,
    scratchOutSensitivity,
    instantLassoEnabled,
    holdToShapeEnabled,
    zoom,
    darkMode,
    ruler,
    selection,
    tapeColor,
    editingTextId,
    setEditingTextId,
    setContextMenu,
    setAddSpaceBar,
    setSnipRect,
    setZoom,
    setSelection,
    clearSelection,
    setActivePage,
    addStroke,
    eraseStrokesByIds,
    autoAppendLastPage,
    expandInfinitePageBounds,
    addTextBlock,
    selectImageBlock,
    addTapeBlock,
    requestAudioSeek,
    markStylusDetected,
    showToast,
    containerRef,
    scrollContainerRef,
    committedCanvasRef,
    activeCanvasRef,
    predictedSvgRef,
    predictedPathRef,
    committedStateRef,
    prepaintedStrokeRef,
    drawingRef,
    touchPointersRef,
    pinchDistRef,
    tileRef,
    suppressNextContextMenuRef,
    suppressContextMenuTimerRef,
    getPixelScale,
    ensureActiveCanvasSized,
    flushPendingTileUpdate,
    startLaser,
    pushLaserPoint,
    drawIncrementalPenPoints,
    drawLivePreview,
    scheduleLivePreview,
    cancelLivePreview,
    resetLivePreviewState,
    clearActiveOverlay,
    queueErasePoint,
    clearPendingErasePoints,
    flushPendingErase,
    scheduleEraseFlush,
    cancelPendingErase,
    triggerScratchOutGhost,
  });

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
      addTextFromClipboard: (targetPageId, text, x, y) => {
        addTextBlock(
          targetPageId,
          buildPastedTextBlock(text, page.width, page.height, x, y)
        );
      },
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
        data-page-surface-id={page.id}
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
                  onLostPointerCapture={handleLostPointerCapture}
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
                activeRecording={activeAudioRec}
                replayInkEnabled={audioReplayInkEnabled}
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
                onSnapPosition={handleSnapBlockPosition}
                onDragEnd={handleBlockDragEnd}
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
                onSnapPosition={handleSnapBlockPosition}
                onDragEnd={handleBlockDragEnd}
                interactive={
                  activeTool === 'text' ||
                  activeTool === 'lasso' ||
                  Boolean(activeSelection?.textIds.includes(tb.id))
                }
              />
            ))}

            {/* Smart Alignment Guides */}
            {alignmentGuides.length > 0 && (
              <div className="pointer-events-none absolute inset-0 z-30">
                {alignmentGuides.map((g, idx) =>
                  g.orientation === 'vertical' ? (
                    <div
                      key={`v-${idx}-${g.position}`}
                      style={{
                        left: g.position * zoom,
                        top: g.start * zoom,
                        height: Math.max(2, (g.end - g.start) * zoom),
                      }}
                      className="absolute w-px border-l border-dashed border-fuchsia-500/90"
                    />
                  ) : (
                    <div
                      key={`h-${idx}-${g.position}`}
                      style={{
                        top: g.position * zoom,
                        left: g.start * zoom,
                        width: Math.max(2, (g.end - g.start) * zoom),
                      }}
                      className="absolute h-px border-t border-dashed border-fuchsia-500/90"
                    />
                  )
                )}
              </div>
            )}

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

            {zoomBoxVisible && isActivePage && (
              <ZoomBoxFrameOverlay zoom={zoom} pageWidth={page.width} pageHeight={page.height} />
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
                onQuickConvertToText={() => void handleQuickConvertSelectionToText()}
                quickConvertBusy={quickConvertBusy}
                onSaveAsStamp={(name) => saveSelectionAsCustomStamp(name)}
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
        <Suspense fallback={null}>
          <TextBlockEditorModal
            pageId={page.id}
            block={expandedTextBlock}
            darkMode={darkMode}
            onClose={() => setExpandedTextId(null)}
          />
        </Suspense>
      )}
    </div>
  );
});
