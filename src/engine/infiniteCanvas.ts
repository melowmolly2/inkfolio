import type { BBox, Page } from '../types/note';

export const INFINITE_MAX_WIDTH = 8000;
export const INFINITE_MAX_HEIGHT = 12000;
export const INFINITE_STEP = 200;
export const INFINITE_EDGE_MARGIN = 180;
export const INFINITE_BOTTOM_MARGIN = 220;
export const INFINITE_EXPAND_PAD = 400;
export const INFINITE_BOTTOM_PAD = 500;
export const INFINITE_ORIGIN_MARGIN = 140;

export interface InfiniteExpansionResult {
  padLeft: number;
  padTop: number;
  nextWidth: number;
  nextHeight: number;
}

export interface FitToContentView {
  zoom: number;
  centerX: number;
  centerY: number;
}

export interface CanvasTileRect {
  x: number;
  y: number;
  w: number;
  h: number;
  tiled: boolean;
}

/**
 * Computes a viewport-clipped, grid-snapped canvas tile rect for large/infinite
 * pages so backing-store resolution stays crisp without allocating massive VRAM.
 */
export function computeCanvasTileRect(
  pageWidth: number,
  pageHeight: number,
  viewportLeft: number,
  viewportTop: number,
  viewportWidth: number,
  viewportHeight: number,
  zoom: number,
  opts?: { threshold?: number; margin?: number; snap?: number }
): CanvasTileRect {
  const threshold = opts?.threshold ?? 2400;
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const margin = opts?.margin ?? (safeZoom > 2 ? Math.max(48, Math.round(256 / safeZoom)) : 256);
  const snap = Math.max(1, opts?.snap ?? (safeZoom > 2 ? Math.max(32, Math.round(128 / safeZoom)) : 128));
  const needsTiling =
    Math.max(pageWidth, pageHeight) > threshold ||
    (safeZoom > 2 && Math.max(pageWidth, pageHeight) * safeZoom > threshold);

  if (
    !needsTiling ||
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    !Number.isFinite(viewportLeft) ||
    !Number.isFinite(viewportTop)
  ) {
    return { x: 0, y: 0, w: pageWidth, h: pageHeight, tiled: false };
  }

  const visLeft = viewportLeft / safeZoom - margin;
  const visTop = viewportTop / safeZoom - margin;
  const visRight = (viewportLeft + viewportWidth) / safeZoom + margin;
  const visBottom = (viewportTop + viewportHeight) / safeZoom + margin;

  const x = Math.max(0, Math.min(pageWidth - 1, Math.floor(visLeft / snap) * snap));
  const y = Math.max(0, Math.min(pageHeight - 1, Math.floor(visTop / snap) * snap));
  const right = Math.max(x + 1, Math.min(pageWidth, Math.ceil(visRight / snap) * snap));
  const bottom = Math.max(y + 1, Math.min(pageHeight, Math.ceil(visBottom / snap) * snap));

  return {
    x,
    y,
    w: right - x,
    h: bottom - y,
    tiled: true,
  };
}

function isFiniteBBox(box: BBox): boolean {
  return (
    Number.isFinite(box.minX) &&
    Number.isFinite(box.minY) &&
    Number.isFinite(box.maxX) &&
    Number.isFinite(box.maxY)
  );
}

/**
 * Computes the union bounding box across all strokes, text blocks, and image
 * blocks on a page. Non-finite coordinates are ignored. Returns null if empty.
 */
export function computePageContentBounds(page: Page): BBox | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const include = (x0: number, y0: number, x1: number, y1: number) => {
    if (
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      !Number.isFinite(x1) ||
      !Number.isFinite(y1)
    ) {
      return;
    }
    const loX = Math.min(x0, x1);
    const hiX = Math.max(x0, x1);
    const loY = Math.min(y0, y1);
    const hiY = Math.max(y0, y1);
    if (loX < minX) minX = loX;
    if (loY < minY) minY = loY;
    if (hiX > maxX) maxX = hiX;
    if (hiY > maxY) maxY = hiY;
  };

  for (const s of page.strokes) {
    if (s.bbox && isFiniteBBox(s.bbox)) {
      include(s.bbox.minX, s.bbox.minY, s.bbox.maxX, s.bbox.maxY);
    }
  }
  for (const tb of page.textBlocks) {
    include(tb.x, tb.y, tb.x + tb.width, tb.y + tb.height);
  }
  for (const ib of page.imageBlocks) {
    include(ib.x, ib.y, ib.x + ib.width, ib.y + ib.height);
  }
  for (const tb of page.tapeBlocks ?? []) {
    include(tb.x, tb.y, tb.x + tb.width, tb.y + tb.height);
  }

  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

/**
 * Computes 4-directional expansion for an infinite canvas page.
 * Left/top growth shifts all existing page content by (padLeft, padTop).
 * Returns null when no expansion is needed or already clamped at max bounds.
 */
export function computeInfiniteExpansion(
  pageWidth: number,
  pageHeight: number,
  targetBox: BBox
): InfiniteExpansionResult | null {
  if (!isFiniteBBox(targetBox) || !Number.isFinite(pageWidth) || !Number.isFinite(pageHeight)) {
    return null;
  }

  let padLeft = 0;
  let padTop = 0;

  if (targetBox.minX < INFINITE_ORIGIN_MARGIN && pageWidth < INFINITE_MAX_WIDTH) {
    const rawPadLeft =
      Math.ceil((INFINITE_EXPAND_PAD - Math.min(targetBox.minX, 0)) / INFINITE_STEP) *
      INFINITE_STEP;
    const roomLeft = INFINITE_MAX_WIDTH - pageWidth;
    padLeft = Math.max(0, Math.min(rawPadLeft, roomLeft));
  }

  if (targetBox.minY < INFINITE_ORIGIN_MARGIN && pageHeight < INFINITE_MAX_HEIGHT) {
    const rawPadTop =
      Math.ceil((INFINITE_EXPAND_PAD - Math.min(targetBox.minY, 0)) / INFINITE_STEP) *
      INFINITE_STEP;
    const roomTop = INFINITE_MAX_HEIGHT - pageHeight;
    padTop = Math.max(0, Math.min(rawPadTop, roomTop));
  }

  const baseW = Math.min(INFINITE_MAX_WIDTH, pageWidth + padLeft);
  const baseH = Math.min(INFINITE_MAX_HEIGHT, pageHeight + padTop);
  const shiftedMaxX = targetBox.maxX + padLeft;
  const shiftedMaxY = targetBox.maxY + padTop;

  const nextWidth =
    shiftedMaxX >= baseW - INFINITE_EDGE_MARGIN
      ? Math.min(
          INFINITE_MAX_WIDTH,
          Math.max(baseW, Math.ceil((shiftedMaxX + INFINITE_EXPAND_PAD) / INFINITE_STEP) * INFINITE_STEP)
        )
      : baseW;

  const nextHeight =
    shiftedMaxY >= baseH - INFINITE_BOTTOM_MARGIN
      ? Math.min(
          INFINITE_MAX_HEIGHT,
          Math.max(baseH, Math.ceil((shiftedMaxY + INFINITE_BOTTOM_PAD) / INFINITE_STEP) * INFINITE_STEP)
        )
      : baseH;

  if (padLeft === 0 && padTop === 0 && nextWidth === pageWidth && nextHeight === pageHeight) {
    return null;
  }

  return { padLeft, padTop, nextWidth, nextHeight };
}

/**
 * Returns a new Page with all strokes, shapes, text blocks, and image blocks
 * translated by (dx, dy). Returns the original page reference if dx === 0 && dy === 0.
 */
export function shiftPageContent(page: Page, dx: number, dy: number): Page {
  if (dx === 0 && dy === 0) return page;
  return {
    ...page,
    strokes: page.strokes.map((s) => ({
      ...s,
      points: s.points.map((pt) => ({ ...pt, x: pt.x + dx, y: pt.y + dy })),
      shape: s.shape
        ? {
            ...s.shape,
            points: s.shape.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })),
            cx: s.shape.cx !== undefined ? s.shape.cx + dx : undefined,
            cy: s.shape.cy !== undefined ? s.shape.cy + dy : undefined,
          }
        : undefined,
      bbox: {
        minX: s.bbox.minX + dx,
        minY: s.bbox.minY + dy,
        maxX: s.bbox.maxX + dx,
        maxY: s.bbox.maxY + dy,
      },
    })),
    textBlocks: page.textBlocks.map((tb) => ({
      ...tb,
      x: tb.x + dx,
      y: tb.y + dy,
    })),
    imageBlocks: page.imageBlocks.map((ib) => ({
      ...ib,
      x: ib.x + dx,
      y: ib.y + dy,
    })),
    tapeBlocks: page.tapeBlocks?.map((tb) => ({
      ...tb,
      x: tb.x + dx,
      y: tb.y + dy,
    })),
  };
}

/**
 * Computes zoom level and page-space focal center to frame content cleanly
 * inside the given viewport. Zoom is clamped to [0.35, 2.0].
 */
export function computeFitToContentView(
  bounds: BBox | null,
  pageWidth: number,
  pageHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  padding = 72
): FitToContentView {
  if (!bounds || viewportWidth <= 0 || viewportHeight <= 0) {
    return {
      zoom: 1,
      centerX: pageWidth / 2,
      centerY: pageHeight / 2,
    };
  }

  const contentW = Math.max(120, bounds.maxX - bounds.minX);
  const contentH = Math.max(120, bounds.maxY - bounds.minY);
  const availW = Math.max(120, viewportWidth - padding * 2);
  const availH = Math.max(120, viewportHeight - padding * 2);
  const rawZoom = Math.min(availW / contentW, availH / contentH);
  const zoom = Math.max(0.35, Math.min(2.0, rawZoom));

  return {
    zoom,
    centerX: (bounds.minX + bounds.maxX) / 2,
    centerY: (bounds.minY + bounds.maxY) / 2,
  };
}
