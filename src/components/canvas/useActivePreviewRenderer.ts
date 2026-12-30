import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { adaptInkColor, getHighlighterComposite } from '../../engine/smartColor';
import { computeShapeBBox, renderShape } from '../../engine/strokeRenderer';
import type { PenTool, ShapeData, StrokePoint } from '../../types/note';
import {
  clearActiveDirtyRect,
  computePointsLogicalBounds,
  logicalBoxToCanvasDirtyRect,
  type ActiveDirtyRect,
} from '../pageCanvasUtils';
import { computeClampedSnipRect } from './snipRect';
import type { CanvasTileRect } from './usePdfBackgroundLayer';

export interface DrawingSessionState {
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
}

export function createInitialDrawingState(): DrawingSessionState {
  return {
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
  };
}

export interface UseActivePreviewRendererParams {
  activeCanvasRef: RefObject<HTMLCanvasElement | null>;
  predictedSvgRef: RefObject<SVGSVGElement | null>;
  predictedPathRef: RefObject<SVGPathElement | null>;
  drawingRef: RefObject<DrawingSessionState>;
  tileRef: RefObject<CanvasTileRect>;
  pageWidth: number;
  pageHeight: number;
  darkMode: boolean;
  pressureEnabled: boolean;
  tapeColor: string;
  toolConfigs: Record<PenTool, { color: string; size: number; opacity: number }>;
  getActiveCtx: () => CanvasRenderingContext2D | null;
  getPixelScale: (maxDimOverride?: number) => number;
}

/**
 * Renders incremental low-latency pen strokes and transient active-canvas overlays
 * (highlighter polyline, snapped shapes, lasso, tape, snip spotlight) with dirty-rect clearing.
 */
export function useActivePreviewRenderer({
  activeCanvasRef,
  predictedSvgRef,
  predictedPathRef,
  drawingRef,
  tileRef,
  pageWidth,
  pageHeight,
  darkMode,
  pressureEnabled,
  tapeColor,
  toolConfigs,
  getActiveCtx,
  getPixelScale,
}: UseActivePreviewRendererParams) {
  const liveRafRef = useRef<number | null>(null);
  const liveDrawnCountRef = useRef<number>(0);
  const activeDirtyRectRef = useRef<ActiveDirtyRect | null>(null);

  useEffect(() => {
    return () => {
      if (liveRafRef.current !== null) {
        window.cancelAnimationFrame(liveRafRef.current);
        liveRafRef.current = null;
      }
    };
  }, []);

  const resetLivePreviewState = useCallback(() => {
    activeDirtyRectRef.current = null;
    liveDrawnCountRef.current = 0;
  }, []);

  const cancelLivePreview = useCallback(() => {
    if (liveRafRef.current !== null) {
      window.cancelAnimationFrame(liveRafRef.current);
      liveRafRef.current = null;
    }
  }, []);

  const clearActiveOverlay = useCallback(() => {
    predictedPathRef.current?.setAttribute('d', '');
    if (predictedSvgRef.current) predictedSvgRef.current.style.display = 'none';
    const canvas = activeCanvasRef.current;
    if (canvas) {
      const ctx = getActiveCtx();
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
    activeDirtyRectRef.current = null;
    liveDrawnCountRef.current = 0;
  }, [activeCanvasRef, getActiveCtx, predictedPathRef, predictedSvgRef]);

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
    [activeCanvasRef, darkMode, drawingRef, getActiveCtx, getPixelScale, pressureEnabled, tileRef, toolConfigs]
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
          pageWidth,
          pageHeight
        );
        ctx.save();
        ctx.scale(scale, scale);
        if (tileRef.current.tiled) {
          ctx.translate(-tileOffX, -tileOffY);
        }
        // Spotlight scrim outside the snip region so the selected content stays 100% bright
        ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
        ctx.beginPath();
        ctx.rect(0, 0, pageWidth, pageHeight);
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
        const pillX = Math.max(2, Math.min(pageWidth - pillW - 2, rx));
        const pillY = ry >= 26 ? ry - 24 : Math.min(pageHeight - pillH - 2, ry + 6);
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
        const pillX = Math.max(2, Math.min(pageWidth - pillW - 2, pillBox.minX));
        const pillY =
          pillBox.minY >= 24
            ? pillBox.minY - 22
            : Math.min(pageHeight - pillH - 2, pillBox.maxY + 4);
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
  }, [
    activeCanvasRef,
    darkMode,
    drawingRef,
    getActiveCtx,
    getPixelScale,
    pageHeight,
    pageWidth,
    predictedPathRef,
    predictedSvgRef,
    tapeColor,
    tileRef,
    toolConfigs,
  ]);

  const scheduleLivePreview = useCallback(() => {
    if (liveRafRef.current !== null) return;
    liveRafRef.current = window.requestAnimationFrame(() => {
      liveRafRef.current = null;
      drawLivePreview();
    });
  }, [drawLivePreview]);

  return {
    drawIncrementalPenPoints,
    drawLivePreview,
    scheduleLivePreview,
    cancelLivePreview,
    resetLivePreviewState,
    clearActiveOverlay,
  };
}
