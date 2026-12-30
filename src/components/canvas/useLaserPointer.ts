import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { CanvasTileRect } from '../../engine/infiniteCanvas';

export interface UseLaserPointerOptions {
  activeCanvasRef: RefObject<HTMLCanvasElement | null>;
  tileRef: RefObject<CanvasTileRect>;
  getActiveCtx: () => CanvasRenderingContext2D | null;
  getPixelScale: (maxDimension?: number) => number;
  isLaserDrawingActive: () => boolean;
  canClearActiveCanvas: () => boolean;
}

export function useLaserPointer({
  activeCanvasRef,
  tileRef,
  getActiveCtx,
  getPixelScale,
  isLaserDrawingActive,
  canClearActiveCanvas,
}: UseLaserPointerOptions) {
  const laserPointsRef = useRef<{ x: number; y: number; t: number; strokeId: number }[]>([]);
  const strokeIdRef = useRef(0);
  const laserRafRef = useRef<number | null>(null);
  const isLaserDrawingActiveRef = useRef(isLaserDrawingActive);
  const canClearActiveCanvasRef = useRef(canClearActiveCanvas);
  const getActiveCtxRef = useRef(getActiveCtx);
  const getPixelScaleRef = useRef(getPixelScale);

  useEffect(() => {
    isLaserDrawingActiveRef.current = isLaserDrawingActive;
    canClearActiveCanvasRef.current = canClearActiveCanvas;
    getActiveCtxRef.current = getActiveCtx;
    getPixelScaleRef.current = getPixelScale;
  });

  const renderLaserLoop = useCallback(
    function tick() {
      if (!canClearActiveCanvasRef.current()) {
        laserPointsRef.current = [];
        laserRafRef.current = null;
        return;
      }

      const canvas = activeCanvasRef.current;
      const ctx = getActiveCtxRef.current();
      if (!canvas || !ctx) {
        laserRafRef.current = null;
        return;
      }

      const now = performance.now();
      const LIFETIME = 900;
      laserPointsRef.current = laserPointsRef.current.filter((p) => now - p.t < LIFETIME);

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const pts = laserPointsRef.current;
      if (pts.length >= 1) {
        const scale = getPixelScaleRef.current();
        ctx.save();
        ctx.scale(scale, scale);
        if (tileRef.current.tiled) {
          ctx.translate(-tileRef.current.x, -tileRef.current.y);
        }
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 1; i < pts.length; i++) {
          if (pts[i].strokeId !== pts[i - 1].strokeId) continue;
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
        const headAlpha = Math.max(0, 1 - (now - head.t) / LIFETIME);
        ctx.fillStyle = `rgba(239, 68, 68, ${headAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(head.x, head.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (pts.length > 0 || isLaserDrawingActiveRef.current()) {
        laserRafRef.current = window.requestAnimationFrame(tick);
      } else {
        laserRafRef.current = null;
      }
    },
    [activeCanvasRef, tileRef]
  );

  const pushLaserPoint = useCallback((x: number, y: number) => {
    laserPointsRef.current.push({
      x,
      y,
      t: performance.now(),
      strokeId: strokeIdRef.current,
    });
  }, []);

  const startLaser = useCallback(
    (x: number, y: number) => {
      strokeIdRef.current += 1;
      laserPointsRef.current.push({
        x,
        y,
        t: performance.now(),
        strokeId: strokeIdRef.current,
      });
      if (laserRafRef.current === null) {
        laserRafRef.current = window.requestAnimationFrame(renderLaserLoop);
      }
    },
    [renderLaserLoop]
  );

  useEffect(() => {
    return () => {
      if (laserRafRef.current !== null) {
        window.cancelAnimationFrame(laserRafRef.current);
        laserRafRef.current = null;
      }
      laserPointsRef.current = [];
    };
  }, []);

  return { pushLaserPoint, startLaser };
}
