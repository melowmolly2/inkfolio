import type { BBox } from '../types/note';

export interface ZoomBoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const ZOOM_BOX_MIN_WIDTH = 140;
export const ZOOM_BOX_MAX_WIDTH = 560;
export const ZOOM_BOX_MIN_HEIGHT = 70;
export const ZOOM_BOX_MAX_HEIGHT = 280;
export const ZOOM_BOX_DEFAULT_WIDTH = 280;
export const ZOOM_BOX_DEFAULT_HEIGHT = 112;

/** Right-side fraction of the Zoom Box that triggers GoodNotes-style Auto-Advance */
export const ZOOM_BOX_AUTO_ADVANCE_RATIO = 0.72;
/** Fraction of box width shifted right on auto-advance (keeps ~42% left context overlap) */
export const ZOOM_BOX_ADVANCE_STEP_RATIO = 0.58;

export function clampZoomBoxRect(
  rect: ZoomBoxRect,
  pageWidth: number,
  pageHeight: number
): ZoomBoxRect {
  const maxW = Math.max(ZOOM_BOX_MIN_WIDTH, Math.min(ZOOM_BOX_MAX_WIDTH, pageWidth));
  const maxH = Math.max(ZOOM_BOX_MIN_HEIGHT, Math.min(ZOOM_BOX_MAX_HEIGHT, pageHeight));
  const width = Math.max(ZOOM_BOX_MIN_WIDTH, Math.min(maxW, Math.round(rect.width)));
  const height = Math.max(ZOOM_BOX_MIN_HEIGHT, Math.min(maxH, Math.round(rect.height)));
  const x = Math.max(0, Math.min(Math.max(0, pageWidth - width), Math.round(rect.x)));
  const y = Math.max(0, Math.min(Math.max(0, pageHeight - height), Math.round(rect.y)));
  return { x, y, width, height };
}

/**
 * Maps a client pointer coordinate inside the Zoom Box canvas element to exact
 * logical page coordinates.
 */
export function mapZoomBoxClientToPage(
  clientX: number,
  clientY: number,
  canvasRect: { left: number; top: number; width: number; height: number },
  boxRect: ZoomBoxRect
): { x: number; y: number } {
  const nx = canvasRect.width > 0 ? (clientX - canvasRect.left) / canvasRect.width : 0;
  const ny = canvasRect.height > 0 ? (clientY - canvasRect.top) / canvasRect.height : 0;
  return {
    x: boxRect.x + nx * boxRect.width,
    y: boxRect.y + ny * boxRect.height,
  };
}

/**
 * GoodNotes-style auto-advance: if the finished stroke reaches into the right-hand
 * auto-advance zone (`x + width * 0.72`), slides the Zoom Box right; if the page's
 * right margin is reached, performs an automatic carriage return to `(marginX, y + lineHeight)`.
 * Returns `null` if no advance is needed.
 */
export function computeAutoAdvanceTarget(
  boxRect: ZoomBoxRect,
  strokeBBox: BBox,
  pageWidth: number,
  pageHeight: number,
  marginX: number,
  lineHeight: number
): ZoomBoxRect | null {
  const triggerX = boxRect.x + boxRect.width * ZOOM_BOX_AUTO_ADVANCE_RATIO;
  if (strokeBBox.maxX < triggerX) return null;

  const rightMargin = Math.max(0, pageWidth - 20);
  const stepX = Math.round(boxRect.width * ZOOM_BOX_ADVANCE_STEP_RATIO);
  const nextX = boxRect.x + stepX;

  if (nextX + boxRect.width <= rightMargin) {
    return clampZoomBoxRect({ ...boxRect, x: nextX }, pageWidth, pageHeight);
  }

  const rightEdgeX = Math.max(0, pageWidth - boxRect.width - 12);
  if (boxRect.x < rightEdgeX - 24) {
    return clampZoomBoxRect({ ...boxRect, x: rightEdgeX }, pageWidth, pageHeight);
  }

  const safeLineHeight = Math.max(20, Math.round(lineHeight));
  return clampZoomBoxRect(
    {
      ...boxRect,
      x: Math.max(0, marginX),
      y: boxRect.y + safeLineHeight,
    },
    pageWidth,
    pageHeight
  );
}

/**
 * Manual navigation step for the Zoom Box toolbar (`left`, `right`, `newline`).
 */
export function computeManualZoomBoxStep(
  boxRect: ZoomBoxRect,
  direction: 'left' | 'right' | 'newline',
  pageWidth: number,
  pageHeight: number,
  marginX: number,
  lineHeight: number
): ZoomBoxRect {
  const stepX = Math.round(boxRect.width * 0.5);
  if (direction === 'left') {
    return clampZoomBoxRect({ ...boxRect, x: boxRect.x - stepX }, pageWidth, pageHeight);
  }
  if (direction === 'right') {
    return clampZoomBoxRect({ ...boxRect, x: boxRect.x + stepX }, pageWidth, pageHeight);
  }
  const safeLineHeight = Math.max(20, Math.round(lineHeight));
  return clampZoomBoxRect(
    {
      ...boxRect,
      x: Math.max(0, marginX),
      y: boxRect.y + safeLineHeight,
    },
    pageWidth,
    pageHeight
  );
}
