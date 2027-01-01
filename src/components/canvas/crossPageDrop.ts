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
