import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useAppStore } from '../../store/useAppStore';
import type { EraserMode, Stroke } from '../../types/note';

export interface ErasingGhostState {
  key: string;
  strokes: Stroke[];
}

export interface UseEraserSessionParams {
  pageId: string;
  eraserMode: EraserMode;
  eraseStrokesAtPoints: (
    pageId: string,
    points: { x: number; y: number }[],
    radius?: number,
    mode?: EraserMode,
    recordHistory?: boolean
  ) => boolean;
  erasedAnythingRef: RefObject<{ erasedAnything: boolean }>;
}

/**
 * Manages batched rAF eraser point flushing and the transient scratch-out
 * fade-out ghost overlay for a page canvas.
 */
export function useEraserSession({
  pageId,
  eraserMode,
  eraseStrokesAtPoints,
  erasedAnythingRef,
}: UseEraserSessionParams) {
  const [erasingGhost, setErasingGhost] = useState<ErasingGhostState | null>(null);
  const erasingGhostTimerRef = useRef<number | null>(null);
  const pendingErasePtsRef = useRef<{ x: number; y: number }[]>([]);
  const eraseRafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (erasingGhostTimerRef.current !== null) {
        window.clearTimeout(erasingGhostTimerRef.current);
        erasingGhostTimerRef.current = null;
      }
      if (eraseRafRef.current !== null) {
        window.cancelAnimationFrame(eraseRafRef.current);
        eraseRafRef.current = null;
      }
    };
  }, []);

  const queueErasePoint = useCallback((x: number, y: number) => {
    pendingErasePtsRef.current.push({ x, y });
  }, []);

  const clearPendingErasePoints = useCallback(() => {
    pendingErasePtsRef.current = [];
  }, []);

  const flushPendingErase = useCallback(() => {
    const pts = pendingErasePtsRef.current;
    if (pts.length === 0) return;
    pendingErasePtsRef.current = [];
    const baseSize = useAppStore.getState().eraserSize;
    const radius = Math.max(4, Math.min(40, baseSize));
    const erased = eraseStrokesAtPoints(
      pageId,
      pts,
      radius,
      eraserMode,
      !erasedAnythingRef.current.erasedAnything
    );
    if (erased) {
      erasedAnythingRef.current.erasedAnything = true;
    }
  }, [eraseStrokesAtPoints, erasedAnythingRef, eraserMode, pageId]);

  const scheduleEraseFlush = useCallback(() => {
    if (eraseRafRef.current !== null) return;
    eraseRafRef.current = window.requestAnimationFrame(() => {
      eraseRafRef.current = null;
      flushPendingErase();
    });
  }, [flushPendingErase]);

  const cancelPendingErase = useCallback(() => {
    if (eraseRafRef.current !== null) {
      window.cancelAnimationFrame(eraseRafRef.current);
      eraseRafRef.current = null;
    }
  }, []);

  const triggerScratchOutGhost = useCallback((ghostStrokes: Stroke[]) => {
    if (ghostStrokes.length === 0) return;
    if (erasingGhostTimerRef.current !== null) {
      window.clearTimeout(erasingGhostTimerRef.current);
    }
    setErasingGhost({ key: crypto.randomUUID(), strokes: ghostStrokes });
    erasingGhostTimerRef.current = window.setTimeout(() => {
      setErasingGhost(null);
      erasingGhostTimerRef.current = null;
    }, 260);
  }, []);

  return {
    erasingGhost,
    queueErasePoint,
    clearPendingErasePoints,
    flushPendingErase,
    scheduleEraseFlush,
    cancelPendingErase,
    triggerScratchOutGhost,
  };
}
