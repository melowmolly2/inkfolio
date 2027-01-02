import { useCallback, useEffect, useRef, type Dispatch, type PointerEvent as ReactPointerEvent, type RefObject, type SetStateAction } from 'react';
import { findMatchingRecordingForStroke } from '../../engine/audioInkSync';
import {
  detectInstantLassoGesture,
  isLeftMarginSwipe,
  isScratchOutGesture,
  selectByLasso,
} from '../../engine/gestures';
import { detectRulerEdgeLock, projectPointOntoRulerEdge } from '../../engine/ruler';
import { buildShapeFromDrag } from '../../engine/shapeBuilder';
import { recognizeShape } from '../../engine/shapeRecognition';
import { adaptInkColor } from '../../engine/smartColor';
import { findTopmostHitStroke } from '../../engine/spatialIndex';
import {
  computeBBox,
  computeShapeBBox,
  hitTestStroke,
  renderStroke,
} from '../../engine/strokeRenderer';
import {
  isStylusBarrelButtonEvent,
  isStylusTailEraserEvent,
} from '../../engine/stylusDynamics';
import {
  LONG_PRESS_DELAY_MS,
  hasExceededLongPressTolerance,
} from '../../engine/touchUx';
import { useT } from '../../i18n';
import { emitCollabCursor } from '../../storage/collabTypes';
import { setPointerDrawingActive, useAppStore } from '../../store/useAppStore';
import type { ImageBlock, Page, PenTool, ShapeData, Stroke, StrokePoint } from '../../types/note';
import {
  PEN_TOOLS,
  computeAdaptiveMinDist,
  shouldSkipPredictedTip,
  toLogicalPoint,
} from '../pageCanvasUtils';
import type { PageContextMenuState } from './PageContextMenu';
import { computeClampedSnipRect, type SnipRect } from './snipRect';
import type { DrawingSessionState } from './useActivePreviewRenderer';
import type { AddSpaceBarState } from './useCanvasSelectionAndSpaceDrag';
import type { CommittedCanvasState } from './useCommittedCanvasLayer';
import type { CanvasTileRect } from './usePdfBackgroundLayer';

let globalLastPenTime = 0;

export function isPointInImageBlock(px: number, py: number, ib: ImageBlock): boolean {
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

type StoreState = ReturnType<typeof useAppStore.getState>;

export interface UsePointerEngineParams {
  page: Page;
  isLastPage: boolean;
  isActivePage: boolean;
  isVisible: boolean;
  canvasEpoch: number;
  activeNotebookId: string | null;
  collabActive: boolean;
  collabReadOnly: boolean;
  isInfiniteNotebook: boolean;
  activeTool: StoreState['activeTool'];
  lastPenTool: StoreState['lastPenTool'];
  shapePreset: StoreState['shapePreset'];
  shapeDashed: StoreState['shapeDashed'];
  shapeFilled: StoreState['shapeFilled'];
  toolConfigs: StoreState['toolConfigs'];
  palmRejection: boolean;
  pressureEnabled: boolean;
  scratchOutEnabled: boolean;
  scratchOutSensitivity: StoreState['scratchOutSensitivity'];
  instantLassoEnabled: boolean;
  holdToShapeEnabled: boolean;
  zoom: number;
  darkMode: boolean;
  ruler: StoreState['ruler'] | null;
  selection: StoreState['selection'];
  tapeColor: string;
  editingTextId: string | null;
  setEditingTextId: Dispatch<SetStateAction<string | null>>;
  setContextMenu: Dispatch<SetStateAction<PageContextMenuState | null>>;
  setAddSpaceBar: Dispatch<SetStateAction<AddSpaceBarState | null>>;
  setSnipRect: Dispatch<SetStateAction<SnipRect | null>>;
  setZoom: StoreState['setZoom'];
  setSelection: StoreState['setSelection'];
  clearSelection: StoreState['clearSelection'];
  setActivePage: StoreState['setActivePage'];
  addStroke: StoreState['addStroke'];
  eraseStrokesByIds: StoreState['eraseStrokesByIds'];
  autoAppendLastPage: StoreState['autoAppendLastPage'];
  expandInfinitePageBounds: StoreState['expandInfinitePageBounds'];
  addTextBlock: StoreState['addTextBlock'];
  selectImageBlock: StoreState['selectImageBlock'];
  addTapeBlock: StoreState['addTapeBlock'];
  requestAudioSeek: StoreState['requestAudioSeek'];
  markStylusDetected: StoreState['markStylusDetected'];
  showToast: StoreState['showToast'];
  containerRef: RefObject<HTMLDivElement | null>;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  committedCanvasRef: RefObject<HTMLCanvasElement | null>;
  activeCanvasRef: RefObject<HTMLCanvasElement | null>;
  predictedSvgRef: RefObject<SVGSVGElement | null>;
  predictedPathRef: RefObject<SVGPathElement | null>;
  committedStateRef: RefObject<CommittedCanvasState | null>;
  prepaintedStrokeRef: RefObject<Stroke | null>;
  drawingRef: RefObject<DrawingSessionState>;
  touchPointersRef: RefObject<Map<number, { x: number; y: number }>>;
  pinchDistRef: RefObject<number | null>;
  tileRef: RefObject<CanvasTileRect>;
  suppressNextContextMenuRef: RefObject<boolean>;
  suppressContextMenuTimerRef: RefObject<number | null>;
  getPixelScale: (maxDimOverride?: number) => number;
  ensureActiveCanvasSized: () => void;
  flushPendingTileUpdate: () => void;
  startLaser: (x: number, y: number) => void;
  pushLaserPoint: (x: number, y: number) => void;
  drawIncrementalPenPoints: (initialDot?: boolean) => void;
  drawLivePreview: () => void;
  scheduleLivePreview: () => void;
  cancelLivePreview: () => void;
  resetLivePreviewState: () => void;
  clearActiveOverlay: () => void;
  queueErasePoint: (x: number, y: number) => void;
  clearPendingErasePoints: () => void;
  flushPendingErase: () => void;
  scheduleEraseFlush: () => void;
  cancelPendingErase: () => void;
  triggerScratchOutGhost: (strokes: Stroke[]) => void;
}

/**
 * Full pointer input state machine for a single PageCanvas:
 * stylus/touch palm rejection, pinch-zoom, pointerrawupdate & predicted tip,
 * dwell shape-snap, ruler edge-lock, barrel-button lasso/eraser, gesture commit,
 * and 0-blink committed-canvas stroke prepainting.
 */
export function usePointerEngine({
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
}: UsePointerEngineParams) {
  const { t } = useT();
  const stylusMarkedRef = useRef(false);
  const processEventsRef = useRef<(ev: PointerEvent, fromRawUpdate: boolean) => void>(() => {});
  const lastMovePerfRef = useRef<number>(0);
  const lastPenTimeRef = useRef<number>(0);
  const pinchScrollRafRef = useRef<number | null>(null);
  const pinchScrollAnchorRef = useRef<{
    worldX: number;
    worldY: number;
    midX: number;
    midY: number;
  } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
    pageX: number;
    pageY: number;
  } | null>(null);

  const cancelLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }, []);

  const scheduleLongPressContextMenu = useCallback(
    (pointerId: number, clientX: number, clientY: number, pageX: number, pageY: number) => {
      cancelLongPress();
      longPressStartRef.current = { pointerId, clientX, clientY, pageX, pageY };
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        const start = longPressStartRef.current;
        longPressStartRef.current = null;
        if (!start || touchPointersRef.current.size > 1) return;

        // Abort any in-progress pan drag before opening context menu
        if (drawingRef.current.active && drawingRef.current.mode === 'pan') {
          drawingRef.current.active = false;
        }
        suppressNextContextMenuRef.current = true;
        if (suppressContextMenuTimerRef.current !== null) {
          window.clearTimeout(suppressContextMenuTimerRef.current);
        }
        suppressContextMenuTimerRef.current = window.setTimeout(() => {
          suppressNextContextMenuRef.current = false;
          suppressContextMenuTimerRef.current = null;
        }, 600);

        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(12);
          } catch {
            // Ignore unsupported vibration
          }
        }

        const hitText =
          [...page.textBlocks]
            .reverse()
            .find(
              (tb) =>
                start.pageX >= tb.x &&
                start.pageX <= tb.x + tb.width &&
                start.pageY >= tb.y &&
                start.pageY <= tb.y + tb.height
            ) ?? null;
        const hitImage = hitText
          ? null
          : ([...page.imageBlocks]
              .reverse()
              .find((ib) => isPointInImageBlock(start.pageX, start.pageY, ib)) ?? null);

        setActivePage(page.id);
        setContextMenu({
          clientX: start.clientX,
          clientY: start.clientY,
          pageX: start.pageX,
          pageY: start.pageY,
          textId: hitText?.id ?? null,
          imageId: hitImage?.id ?? null,
          showTemplates: false,
        });
      }, LONG_PRESS_DELAY_MS);
    },
    [
      cancelLongPress,
      drawingRef,
      page.id,
      page.imageBlocks,
      page.textBlocks,
      setActivePage,
      setContextMenu,
      suppressContextMenuTimerRef,
      suppressNextContextMenuRef,
      touchPointersRef,
    ]
  );

  const clearDwellTimer = useCallback(() => {
    if (drawingRef.current.dwellTimer !== null) {
      window.clearTimeout(drawingRef.current.dwellTimer);
      drawingRef.current.dwellTimer = null;
    }
  }, [drawingRef]);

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
    [clearDwellTimer, drawLivePreview, drawingRef, holdToShapeEnabled, showToast, t]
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

      const rect =
        d.rect ?? containerRef.current?.getBoundingClientRect() ?? canvas.getBoundingClientRect();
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
          queueErasePoint(rawPt.x, rawPt.y);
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
      activeCanvasRef,
      activeNotebookId,
      clearDwellTimer,
      collabActive,
      containerRef,
      darkMode,
      drawIncrementalPenPoints,
      drawingRef,
      isActivePage,
      page.id,
      predictedPathRef,
      predictedSvgRef,
      pressureEnabled,
      pushLaserPoint,
      queueErasePoint,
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
  }, [activeCanvasRef, isVisible, canvasEpoch]);

  useEffect(() => {
    const drawing = drawingRef.current;
    return () => {
      cancelLongPress();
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
  }, [cancelLongPress, drawingRef]);

  const handlePointerEnter = (e: ReactPointerEvent<HTMLCanvasElement>) => {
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

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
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
        cancelLongPress();
        const pts = Array.from(touchPointersRef.current.values());
        pinchDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      } else {
        pinchDistRef.current = null;
        if (touchPointersRef.current.size === 1) {
          const rect = containerRef.current?.getBoundingClientRect() ?? canvas.getBoundingClientRect();
          const pt = toLogicalPoint(e.nativeEvent, rect, zoom, pressureEnabled);
          scheduleLongPressContextMenu(e.pointerId, e.clientX, e.clientY, pt.x, pt.y);
        }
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
    resetLivePreviewState();
    lastMovePerfRef.current = performance.now();

    const rect = containerRef.current?.getBoundingClientRect() ?? canvas.getBoundingClientRect();
    const pt = toLogicalPoint(e.nativeEvent, rect, zoom, pressureEnabled);

    // Alt+Click on any stroke with audio recordings seeks playback directly to that stroke's timestamp
    if (e.altKey && (page.audioRecordings?.length ?? 0) > 0) {
      const hit = findTopmostHitStroke(page.strokes, pt.x, pt.y, 12, hitTestStroke);
      if (hit) {
        const match = findMatchingRecordingForStroke(hit, page.audioRecordings ?? []);
        if (match) {
          e.preventDefault();
          requestAudioSeek(
            page.id,
            match.recording.startedAt + match.offsetMs,
            match.recording.id,
            match.offsetMs
          );
          return;
        }
      }
    }

    // Handle Text tool click directly (disabled in read-only collab sessions)
    if (activeTool === 'text' && !collabReadOnly) {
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
    const isStylusEraser = isStylusTailEraserEvent(e);
    const isStylusBarrelLasso = isStylusBarrelButtonEvent(e);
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
    resetLivePreviewState();
    clearPendingErasePoints();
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

    if (collabReadOnly) {
      d.mode = 'pan';
      d.panLast = { x: e.clientX, y: e.clientY };
      return;
    }

    if (isStylusBarrelLasso) {
      clearSelection();
      d.mode = 'lasso';
      drawLivePreview();
      return;
    }

    if (activeTool === 'pan') {
      d.mode = 'pan';
      d.panLast = { x: e.clientX, y: e.clientY };
      if (e.pointerType === 'touch') {
        scheduleLongPressContextMenu(e.pointerId, e.clientX, e.clientY, pt.x, pt.y);
      }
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
      queueErasePoint(pt.x, pt.y);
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

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (
      longPressStartRef.current &&
      longPressStartRef.current.pointerId === e.pointerId &&
      hasExceededLongPressTolerance(
        longPressStartRef.current.clientX,
        longPressStartRef.current.clientY,
        e.clientX,
        e.clientY
      )
    ) {
      cancelLongPress();
    }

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

  const finishStroke = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch') {
      cancelLongPress();
      touchPointersRef.current.delete(e.pointerId);
      if (touchPointersRef.current.size < 2) {
        pinchDistRef.current = null;
      }
    }

    const d = drawingRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;

    clearDwellTimer();
    cancelLivePreview();
    cancelPendingErase();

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
    resetLivePreviewState();
    setPointerDrawingActive(false);
    flushPendingTileUpdate();

    if (mode === 'laser' || mode === 'erase') {
      return;
    }

    predictedPathRef.current?.setAttribute('d', '');
    if (predictedSvgRef.current) predictedSvgRef.current.style.display = 'none';

    if (mode === 'pan') {
      if (pathLen < 6 && (page.audioRecordings?.length ?? 0) > 0 && points[0]) {
        const tap = points[0];
        const hit = findTopmostHitStroke(page.strokes, tap.x, tap.y, 12, hitTestStroke);
        if (hit) {
          const match = findMatchingRecordingForStroke(hit, page.audioRecordings ?? []);
          if (match) {
            requestAudioSeek(
              page.id,
              match.recording.startedAt + match.offsetMs,
              match.recording.id,
              match.offsetMs
            );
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
          triggerScratchOutGhost(ghostStrokes);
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
          Math.hypot(
            points[points.length - 1].x - points[0].x,
            points[points.length - 1].y - points[0].y
          ) < 6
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

      const activeRec = useAppStore.getState().activeAudioRecording;
      const firstPtTime = strokePoints[0]?.t ?? Date.now();
      const audioSyncMeta =
        activeRec && activeRec.pageId === page.id
          ? {
              audioRecordingId: activeRec.id,
              audioOffsetMs: Math.max(0, Math.round(firstPtTime - activeRec.startedAt)),
            }
          : {};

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
        ...audioSyncMeta,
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

  const handleLostPointerCapture = (ev: ReactPointerEvent<HTMLCanvasElement>) => {
    if (touchPointersRef.current.has(ev.pointerId)) {
      touchPointersRef.current.delete(ev.pointerId);
      if (touchPointersRef.current.size < 2) {
        pinchDistRef.current = null;
      }
    }
    if (drawingRef.current.active && drawingRef.current.pointerId === ev.pointerId) {
      finishStroke(ev);
    }
  };

  return {
    handlePointerEnter,
    handlePointerDown,
    handlePointerMove,
    finishStroke,
    handleLostPointerCapture,
  };
}
