export interface CrossPageDropTarget {
  pageId: string;
  x: number;
  y: number;
  element: HTMLElement;
}

/**
 * Finds the PageCanvas surface element currently under (clientX, clientY)
 * if it belongs to a different page than `sourcePageId`.
 */
export function findCrossPageDropTarget(
  clientX: number,
  clientY: number,
  sourcePageId: string,
  zoom: number,
  grabOffsetX = 0,
  grabOffsetY = 0
): CrossPageDropTarget | null {
  if (typeof document === 'undefined' || typeof document.elementsFromPoint !== 'function') {
    return null;
  }
  const elements = document.elementsFromPoint(clientX, clientY);
  let targetSurface: HTMLElement | null = null;
  for (const el of elements) {
    const surface = (el as HTMLElement).closest?.('[data-page-surface-id]') as HTMLElement | null;
    if (surface) {
      targetSurface = surface;
      break;
    }
  }
  if (!targetSurface) return null;

  const targetPageId = targetSurface.dataset.pageSurfaceId;
  if (!targetPageId || targetPageId === sourcePageId) return null;

  const rect = targetSurface.getBoundingClientRect();
  const safeZoom = Math.max(0.1, zoom);
  const x = Math.max(0, (clientX - rect.left) / safeZoom - grabOffsetX);
  const y = Math.max(0, (clientY - rect.top) / safeZoom - grabOffsetY);
  return { pageId: targetPageId, x, y, element: targetSurface };
}

const DROP_HIGHLIGHT_CLASSES = ['ring-2', 'ring-blue-500/80', 'ring-offset-2'];

export function setCrossPageDropHighlight(
  prevEl: HTMLElement | null,
  nextEl: HTMLElement | null
): HTMLElement | null {
  if (prevEl === nextEl) return prevEl;
  if (prevEl) {
    prevEl.classList.remove(...DROP_HIGHLIGHT_CLASSES);
  }
  if (nextEl) {
    nextEl.classList.add(...DROP_HIGHLIGHT_CLASSES);
  }
  return nextEl;
}

export interface DragEdgeAutoScroller {
  update: (clientX: number, clientY: number) => void;
  stop: () => void;
}

/**
 * Smoothly scrolls the workspace `<main>` container when the user drags an item
 * near the top/bottom (or left/right) viewport edges, allowing effortless
 * cross-page drag-and-drop at 100%+ zoom.
 */
export function createDragEdgeAutoScroller(
  onScrolled?: (dScrollX: number, dScrollY: number, clientX: number, clientY: number) => void
): DragEdgeAutoScroller {
  const EDGE_PX = 72;
  const MAX_SPEED = 18;
  let rafId: number | null = null;
  let lastClientX = 0;
  let lastClientY = 0;
  let active = false;

  const computeVelocity = (scroller: HTMLElement) => {
    const r = scroller.getBoundingClientRect();
    let vx = 0;
    let vy = 0;

    if (lastClientY < r.top + EDGE_PX) {
      const ratio = Math.min(1, Math.max(0, (r.top + EDGE_PX - lastClientY) / EDGE_PX));
      vy = -Math.ceil(ratio * ratio * MAX_SPEED + 2);
    } else if (lastClientY > r.bottom - EDGE_PX) {
      const ratio = Math.min(1, Math.max(0, (lastClientY - (r.bottom - EDGE_PX)) / EDGE_PX));
      vy = Math.ceil(ratio * ratio * MAX_SPEED + 2);
    }

    if (lastClientX < r.left + EDGE_PX) {
      const ratio = Math.min(1, Math.max(0, (r.left + EDGE_PX - lastClientX) / EDGE_PX));
      vx = -Math.ceil(ratio * ratio * MAX_SPEED + 2);
    } else if (lastClientX > r.right - EDGE_PX) {
      const ratio = Math.min(1, Math.max(0, (lastClientX - (r.right - EDGE_PX)) / EDGE_PX));
      vx = Math.ceil(ratio * ratio * MAX_SPEED + 2);
    }

    return { vx, vy };
  };

  const stop = () => {
    active = false;
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    rafId = null;
  };

  const tick = () => {
    rafId = null;
    if (!active || typeof document === 'undefined') return;
    const scroller = document.querySelector<HTMLElement>('main[data-tour="canvas"], main');
    if (!scroller) return;

    const { vx, vy } = computeVelocity(scroller);
    if (vx === 0 && vy === 0) return;

    const prevLeft = scroller.scrollLeft;
    const prevTop = scroller.scrollTop;
    if (vx !== 0) scroller.scrollLeft = prevLeft + vx;
    if (vy !== 0) scroller.scrollTop = prevTop + vy;

    const dScrollX = scroller.scrollLeft - prevLeft;
    const dScrollY = scroller.scrollTop - prevTop;
    if (dScrollX !== 0 || dScrollY !== 0) {
      onScrolled?.(dScrollX, dScrollY, lastClientX, lastClientY);
    }

    if (active && typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(tick);
    }
  };

  const update = (clientX: number, clientY: number) => {
    lastClientX = clientX;
    lastClientY = clientY;
    if (typeof document === 'undefined') return;
    const scroller = document.querySelector<HTMLElement>('main[data-tour="canvas"], main');
    if (!scroller) return;
    const { vx, vy } = computeVelocity(scroller);
    if (vx === 0 && vy === 0) {
      stop();
      return;
    }
    active = true;
    if (rafId === null && typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(tick);
    }
  };

  return { update, stop };
}

export interface ViewportPageAnchor {
  pageId: string;
  x: number;
  y: number;
}

/**
 * Finds the page currently visible at the center of the workspace viewport
 * and returns the corresponding page-local (x, y) coordinates.
 */
export function findViewportCenterPageAnchor(
  fallbackPageId: string,
  zoom: number
): ViewportPageAnchor | null {
  if (typeof document === 'undefined' || typeof window === 'undefined') return null;
  const mainEl = document.querySelector('main');
  const containerRect = mainEl?.getBoundingClientRect();
  const centerX = containerRect
    ? containerRect.left + containerRect.width / 2
    : window.innerWidth / 2;
  const centerY = containerRect
    ? containerRect.top + containerRect.height / 2
    : window.innerHeight / 2;

  const scope = mainEl ?? document;
  const surfaces = Array.from(
    scope.querySelectorAll<HTMLElement>('[data-page-surface-id]')
  );
  if (surfaces.length === 0) return null;

  let bestEl: HTMLElement | null = null;
  let bestDist = Infinity;

  for (const el of surfaces) {
    const pageId = el.dataset.pageSurfaceId;
    if (!pageId) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;

    // Exact hit at viewport center wins immediately
    if (
      centerX >= r.left &&
      centerX <= r.right &&
      centerY >= r.top &&
      centerY <= r.bottom
    ) {
      bestEl = el;
      bestDist = 0;
      break;
    }

    const clampedX = Math.max(r.left, Math.min(r.right, centerX));
    const clampedY = Math.max(r.top, Math.min(r.bottom, centerY));
    const dist = Math.hypot(centerX - clampedX, centerY - clampedY);
    if (dist < bestDist) {
      bestDist = dist;
      bestEl = el;
    }
  }

  if (!bestEl) {
    return null;
  }

  const pageId = bestEl.dataset.pageSurfaceId || fallbackPageId;
  const rect = bestEl.getBoundingClientRect();
  const safeZoom = Math.max(0.1, zoom);
  const rawX = (centerX - rect.left) / safeZoom;
  const rawY = (centerY - rect.top) / safeZoom;
  return { pageId, x: rawX, y: rawY };
}
