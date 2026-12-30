import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { computeCanvasTileRect, type CanvasTileRect } from '../../engine/infiniteCanvas';

export interface UseCanvasViewportAndRecoveryOptions {
  pageIndex: number;
  pageWidth: number;
  pageHeight: number;
  zoom: number;
  containerRef: RefObject<HTMLDivElement | null>;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  bgCanvasRef: RefObject<HTMLCanvasElement | null>;
  committedCanvasRef: RefObject<HTMLCanvasElement | null>;
  activeCanvasRef: RefObject<HTMLCanvasElement | null>;
  isDrawingActive: () => boolean;
  onHide: () => void;
  onInvalidateContexts: () => void;
}

export function useCanvasViewportAndRecovery({
  pageIndex,
  pageWidth,
  pageHeight,
  zoom,
  containerRef,
  scrollContainerRef,
  bgCanvasRef,
  committedCanvasRef,
  activeCanvasRef,
  isDrawingActive,
  onHide,
  onInvalidateContexts,
}: UseCanvasViewportAndRecoveryOptions) {
  const [isVisible, setIsVisible] = useState(pageIndex < 2);
  const [canvasEpoch, setCanvasEpoch] = useState(0);
  const [renderZoom, setRenderZoom] = useState(zoom);
  const [tileRect, setTileRect] = useState<CanvasTileRect>(() => ({
    x: 0,
    y: 0,
    w: pageWidth,
    h: pageHeight,
    tiled: false,
  }));

  const onHideRef = useRef(onHide);
  const onInvalidateRef = useRef(onInvalidateContexts);
  const isDrawingActiveRef = useRef(isDrawingActive);
  useEffect(() => {
    onHideRef.current = onHide;
    onInvalidateRef.current = onInvalidateContexts;
    isDrawingActiveRef.current = isDrawingActive;
  });

  useEffect(() => {
    const timer = window.setTimeout(() => setRenderZoom(zoom), 110);
    return () => window.clearTimeout(timer);
  }, [zoom]);

  const isLargeCanvas =
    Math.max(pageWidth, pageHeight) > 2400 ||
    (zoom > 2 && Math.max(pageWidth, pageHeight) * zoom > 2400);

  const clampedTileX = Math.max(0, Math.min(pageWidth - 1, tileRect.x));
  const clampedTileY = Math.max(0, Math.min(pageHeight - 1, tileRect.y));
  const effectiveTile: CanvasTileRect =
    isLargeCanvas && tileRect.tiled
      ? {
          x: clampedTileX,
          y: clampedTileY,
          w: Math.max(1, Math.min(pageWidth - clampedTileX, tileRect.w)),
          h: Math.max(1, Math.min(pageHeight - clampedTileY, tileRect.h)),
          tiled: true,
        }
      : { x: 0, y: 0, w: pageWidth, h: pageHeight, tiled: false };

  const tileRef = useRef<CanvasTileRect>(effectiveTile);
  useEffect(() => {
    tileRef.current = effectiveTile;
  });

  const canvasRecoveryRetriesRef = useRef(0);
  const pendingTileUpdateRef = useRef(false);
  const scheduleTileUpdateRef = useRef<(() => void) | null>(null);

  // Mount/unmount canvases smoothly with IntersectionObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) {
            onHideRef.current();
          }
          setIsVisible(entry.isIntersecting);
        }
      },
      {
        root: scrollContainerRef.current,
        rootMargin: '300px 0px',
      }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [containerRef, scrollContainerRef]);

  // Viewport-clipped tile tracking for large / infinite canvases (> 2400px)
  useEffect(() => {
    if (!isVisible || !isLargeCanvas) return;
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl) return;

    let rafId: number | null = null;
    const updateTile = () => {
      rafId = null;
      if (isDrawingActiveRef.current()) {
        pendingTileUpdateRef.current = true;
        return;
      }
      pendingTileUpdateRef.current = false;
      const pageEl = containerRef.current;
      if (!pageEl) return;
      const sRect = scrollEl.getBoundingClientRect();
      const pRect = pageEl.getBoundingClientRect();
      const vpLeft = sRect.left - pRect.left;
      const vpTop = sRect.top - pRect.top;
      const next = computeCanvasTileRect(
        pageWidth,
        pageHeight,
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

    scheduleTileUpdateRef.current = schedule;
    schedule();
    scrollEl.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      if (scheduleTileUpdateRef.current === schedule) {
        scheduleTileUpdateRef.current = null;
      }
      pendingTileUpdateRef.current = false;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      scrollEl.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [isVisible, isLargeCanvas, pageWidth, pageHeight, zoom, containerRef, scrollContainerRef]);

  const flushPendingTileUpdate = useCallback(() => {
    if (pendingTileUpdateRef.current) {
      scheduleTileUpdateRef.current?.();
    }
  }, []);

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
    onInvalidateRef.current();
    setCanvasEpoch((n) => n + 1);
  }, []);

  // Recover automatically if Chromium/WebView2 evicts or resets a 2D canvas GPU context
  useEffect(() => {
    if (!isVisible) return;
    const canvases = [
      bgCanvasRef.current,
      committedCanvasRef.current,
      activeCanvasRef.current,
    ].filter((c): c is HTMLCanvasElement => Boolean(c));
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
      onInvalidateRef.current();
      clearFallbackTimer();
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
        if (c.width === 0 || c.height === 0) continue;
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
        c.width = 0;
        c.height = 0;
      }
      document.removeEventListener('visibilitychange', checkLostContexts);
      window.removeEventListener('focus', checkLostContexts);
    };
  }, [isVisible, canvasEpoch, bgCanvasRef, committedCanvasRef, activeCanvasRef, triggerCanvasRemount]);

  return {
    isVisible,
    canvasEpoch,
    effectiveTile,
    tileRef,
    getPixelScale,
    triggerCanvasRemount,
    flushPendingTileUpdate,
    canvasRecoveryRetriesRef,
  };
}
