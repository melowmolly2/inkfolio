import { useCallback, useEffect, useRef } from 'react';
import { INFINITE_MAX_HEIGHT } from '../../engine/infiniteCanvas';
import { useAppStore } from '../../store/useAppStore';
import type { Page, SelectionState } from '../../types/note';
import {
  createDragEdgeAutoScroller,
  findCrossPageDropTarget,
  setCrossPageDropHighlight,
} from './crossPageDrop';

export interface AddSpaceBarState {
  originY: number;
  currentY: number;
}

export function computeSelectionMinScales(
  origW: number,
  origH: number,
  activeSelection: Pick<SelectionState, 'textIds' | 'imageIds'>,
  textBlocks: Pick<Page['textBlocks'][number], 'id' | 'width' | 'height'>[],
  imageBlocks: Pick<Page['imageBlocks'][number], 'id' | 'width' | 'height'>[]
): { minScaleX: number; minScaleY: number; minUniformScale: number } {
  const safeW = Math.max(1, origW);
  const safeH = Math.max(1, origH);
  const minDim = activeSelection.imageIds.length > 0 ? 48 : 24;
  let minScaleX = minDim / safeW;
  let minScaleY = minDim / safeH;
  for (const tb of textBlocks) {
    if (activeSelection.textIds.includes(tb.id)) {
      minScaleX = Math.max(minScaleX, 120 / Math.max(1, tb.width));
      minScaleY = Math.max(minScaleY, 50 / Math.max(1, tb.height));
    }
  }
  for (const ib of imageBlocks) {
    if (activeSelection.imageIds.includes(ib.id)) {
      minScaleX = Math.max(minScaleX, 48 / Math.max(1, ib.width));
      minScaleY = Math.max(minScaleY, 48 / Math.max(1, ib.height));
    }
  }
  return {
    minScaleX,
    minScaleY,
    minUniformScale: Math.max(minScaleX, minScaleY),
  };
}

export interface UseCanvasSelectionAndSpaceDragOptions {
  page: Page;
  zoom: number;
  activeSelection: SelectionState | null;
  addSpaceBar: AddSpaceBarState | null;
  setAddSpaceBar: React.Dispatch<React.SetStateAction<AddSpaceBarState | null>>;
  snapshotHistory: () => void;
  moveSelection: (dx: number, dy: number, recordHistory?: boolean) => void;
  scaleSelection: (
    scaleX: number,
    scaleY: number,
    anchorX: number,
    anchorY: number,
    recordHistory?: boolean
  ) => void;
  addSpaceAt: (
    pageId: string,
    splitY: number,
    deltaY?: number,
    opts?: {
      recordHistory?: boolean;
      silent?: boolean;
      targetIds?: {
        strokeIds: Set<string>;
        textIds: Set<string>;
        imageIds: Set<string>;
        tapeIds?: Set<string>;
      };
    }
  ) => void;
}

export function useCanvasSelectionAndSpaceDrag({
  page,
  zoom,
  activeSelection,
  addSpaceBar,
  setAddSpaceBar,
  snapshotHistory,
  moveSelection,
  scaleSelection,
  addSpaceAt,
}: UseCanvasSelectionAndSpaceDragOptions) {
  const cleanupWindowDragRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupWindowDragRef.current?.(), []);

  const cancelActiveWindowDrag = useCallback(() => {
    cleanupWindowDragRef.current?.();
  }, []);

  const handleSelectionMovePointerDown = useCallback(
    (e: React.PointerEvent) => {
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
      const safeZoom = Math.max(0.1, zoom);
      const targetRect = targetEl.getBoundingClientRect();
      const grabOffsetX = Math.max(0, (e.clientX - targetRect.left) / safeZoom);
      const grabOffsetY = Math.max(0, (e.clientY - targetRect.top) / safeZoom);
      let snapshotted = false;
      let lastX = e.clientX;
      let lastY = e.clientY;
      const startX = e.clientX;
      const startY = e.clientY;
      let highlightedSurface: HTMLElement | null = null;

      const updateHighlight = (clientX: number, clientY: number) => {
        const dropTarget = findCrossPageDropTarget(
          clientX,
          clientY,
          page.id,
          safeZoom,
          grabOffsetX,
          grabOffsetY
        );
        highlightedSurface = setCrossPageDropHighlight(
          highlightedSurface,
          dropTarget?.element ?? null
        );
      };

      const autoScroller = createDragEdgeAutoScroller((dScrollX, dScrollY, cx, cy) => {
        if (!snapshotted) return;
        moveSelection(dScrollX / safeZoom, dScrollY / safeZoom, false);
        updateHighlight(cx, cy);
      });

      const onMove = (mv: PointerEvent) => {
        if (mv.pointerId !== pointerId) return;
        if (!snapshotted) {
          if (Math.hypot(mv.clientX - startX, mv.clientY - startY) < 0.5) return;
          snapshotHistory();
          snapshotted = true;
        }
        const dx = (mv.clientX - lastX) / safeZoom;
        const dy = (mv.clientY - lastY) / safeZoom;
        lastX = mv.clientX;
        lastY = mv.clientY;
        moveSelection(dx, dy, false);
        updateHighlight(mv.clientX, mv.clientY);
        autoScroller.update(mv.clientX, mv.clientY);
      };

      const cleanup = () => {
        autoScroller.stop();
        highlightedSurface = setCrossPageDropHighlight(highlightedSurface, null);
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
        const dropTarget = snapshotted
          ? findCrossPageDropTarget(
              up.clientX,
              up.clientY,
              page.id,
              safeZoom,
              grabOffsetX,
              grabOffsetY
            )
          : null;
        cleanup();
        if (dropTarget) {
          useAppStore
            .getState()
            .moveSelectionToPage(dropTarget.pageId, dropTarget.x, dropTarget.y, false);
        }
      };

      cleanupWindowDragRef.current = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [activeSelection, moveSelection, page.id, snapshotHistory, zoom]
  );

  const handleSelectionScalePointerDown = useCallback(
    (e: React.PointerEvent) => {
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
      const anchorX = activeSelection.bbox.minX;
      const anchorY = activeSelection.bbox.minY;
      const origW = Math.max(24, activeSelection.bbox.maxX - activeSelection.bbox.minX);
      const origH = Math.max(24, activeSelection.bbox.maxY - activeSelection.bbox.minY);
      const { minScaleX, minScaleY, minUniformScale } = computeSelectionMinScales(
        origW,
        origH,
        activeSelection,
        page.textBlocks,
        page.imageBlocks
      );
      const startX = e.clientX;
      const startY = e.clientY;
      let prevW = origW;
      let prevH = origH;
      let snapshotted = false;

      const onMove = (mv: PointerEvent) => {
        if (mv.pointerId !== pointerId) return;
        if (!snapshotted) {
          if (Math.hypot(mv.clientX - startX, mv.clientY - startY) < 0.5) return;
          snapshotHistory();
          snapshotted = true;
        }
        const safeZoom = Math.max(0.1, zoom);
        const dx = (mv.clientX - startX) / safeZoom;
        const dy = (mv.clientY - startY) / safeZoom;
        let targetW: number;
        let targetH: number;
        if (mv.shiftKey) {
          targetW = Math.max(origW * minScaleX, origW + dx);
          targetH = Math.max(origH * minScaleY, origH + dy);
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
    },
    [activeSelection, page.imageBlocks, page.textBlocks, scaleSelection, snapshotHistory, zoom]
  );

  const handleAddSpaceDragPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0 && e.pointerType !== 'pen') return;
      if (!addSpaceBar) return;
      e.stopPropagation();
      e.preventDefault();
      cleanupWindowDragRef.current?.();
      const targetEl = e.currentTarget as HTMLElement;
      const pointerId = e.pointerId;
      try {
        targetEl.setPointerCapture(pointerId);
      } catch {
        // Ignore
      }

      const dragStartY = addSpaceBar.currentY;
      const startClientY = e.clientY;
      let snapshotted = false;

      const nb = useAppStore
        .getState()
        .notebooks.find((n) => n.id === useAppStore.getState().activeNotebookId);
      const latestPage = nb?.pages.find((p) => p.id === page.id) ?? page;
      const maxAllowedY = nb?.defaultPageSize === 'infinite' ? INFINITE_MAX_HEIGHT - 200 : 2600;

      const strokeIds = new Set<string>();
      const textIds = new Set<string>();
      const imageIds = new Set<string>();
      const tapeIds = new Set<string>();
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
      for (const tp of latestPage.tapeBlocks ?? []) {
        if (tp.y >= dragStartY - 4) {
          tapeIds.add(tp.id);
          minTargetStartY = Math.min(minTargetStartY, tp.y);
        }
      }

      const minAllowedY = Number.isFinite(minTargetStartY)
        ? Math.max(12, dragStartY - (minTargetStartY - 12))
        : 12;
      let runningY = dragStartY;
      const targetIds = { strokeIds, textIds, imageIds, tapeIds };

      const onMove = (mv: PointerEvent) => {
        if (mv.pointerId !== pointerId) return;
        const rawDy = (mv.clientY - startClientY) / Math.max(0.1, zoom);
        if (!snapshotted) {
          if (Math.abs(rawDy) < 0.5) return;
          snapshotHistory();
          snapshotted = true;
        }
        const desiredY = Math.max(minAllowedY, Math.min(maxAllowedY, dragStartY + rawDy));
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
    },
    [addSpaceAt, addSpaceBar, page, setAddSpaceBar, snapshotHistory, zoom]
  );

  return {
    cancelActiveWindowDrag,
    handleSelectionMovePointerDown,
    handleSelectionScalePointerDown,
    handleAddSpaceDragPointerDown,
  };
}
