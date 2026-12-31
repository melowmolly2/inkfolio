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
