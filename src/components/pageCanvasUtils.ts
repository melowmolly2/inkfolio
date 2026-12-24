import { getAsset } from '../storage/db';
import type { StrokePoint } from '../types/note';

export const PEN_TOOLS = new Set<string>(['ballpoint', 'fountain', 'pencil', 'highlighter']);

export interface ActiveDirtyRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MAX_DECODED_IMAGE_CACHE = 32;
export const decodedImageCache = new Map<string, HTMLImageElement>();

export async function loadCachedAssetImage(assetId: string): Promise<HTMLImageElement | null> {
  const cached = decodedImageCache.get(assetId);
  if (cached) {
    decodedImageCache.delete(assetId);
    decodedImageCache.set(assetId, cached);
    return cached;
  }

  const asset = await getAsset(assetId);
  if (!asset) return null;

  return new Promise<HTMLImageElement | null>((resolve) => {
    const url = URL.createObjectURL(asset.blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      if (decodedImageCache.size >= MAX_DECODED_IMAGE_CACHE) {
        const oldestKey = decodedImageCache.keys().next().value;
        if (oldestKey) decodedImageCache.delete(oldestKey);
      }
      decodedImageCache.set(assetId, img);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

export function toLogicalPoint(
  e: PointerEvent,
  rect: DOMRect,
  zoom: number,
  pressureEnabled: boolean
): StrokePoint {
  const epochMs =
    typeof e.timeStamp === 'number' && e.timeStamp > 0
      ? e.timeStamp < 1e12 &&
        typeof performance !== 'undefined' &&
        typeof performance.timeOrigin === 'number'
        ? Math.round(performance.timeOrigin + e.timeStamp)
        : e.timeStamp
      : Date.now();
  return {
    x: (e.clientX - rect.left) / zoom,
    y: (e.clientY - rect.top) / zoom,
    pressure: !pressureEnabled ? 0.5 : e.pressure > 0 ? e.pressure : 0.5,
    tiltX: e.tiltX || 0,
    tiltY: e.tiltY || 0,
    t: epochMs,
  };
}

/**
 * Converts a logical-space bounding box into a clamped integer pixel rect
 * on the active canvas so live previews can clear only the dirty region.
 */
export function logicalBoxToCanvasDirtyRect(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  padLogical: number,
  tileOffsetX: number,
  tileOffsetY: number,
  scale: number,
  canvasWidth: number,
  canvasHeight: number
): ActiveDirtyRect | null {
  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(maxY) ||
    canvasWidth <= 0 ||
    canvasHeight <= 0
  ) {
    return null;
  }
  const px0 = Math.max(0, Math.floor((minX - padLogical - tileOffsetX) * scale) - 2);
  const py0 = Math.max(0, Math.floor((minY - padLogical - tileOffsetY) * scale) - 2);
  const px1 = Math.min(canvasWidth, Math.ceil((maxX + padLogical - tileOffsetX) * scale) + 2);
  const py1 = Math.min(canvasHeight, Math.ceil((maxY + padLogical - tileOffsetY) * scale) + 2);
  const w = px1 - px0;
  const h = py1 - py0;
  if (w <= 0 || h <= 0) return null;
  return { x: px0, y: py0, w, h };
}

export function clearActiveDirtyRect(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  dirtyRect: ActiveDirtyRect | null
): void {
  if (dirtyRect) {
    ctx.clearRect(dirtyRect.x, dirtyRect.y, dirtyRect.w, dirtyRect.h);
  } else {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
}

export function computePointsLogicalBounds(
  points: readonly { x: number; y: number }[]
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Adaptive point spacing threshold that relaxes slightly under high CPU load
 * (> 18ms main-thread frame delta) to prevent pointer queue backlogs.
 */
export function computeAdaptiveMinDist(
  pointCount: number,
  zoom: number,
  highCpuContention: boolean
): number {
  const invZoom = 1 / Math.max(0.25, Math.min(8, zoom));
  const baseMinDist = pointCount > 400 ? 3.5 : pointCount > 150 ? 2.5 : 1.5;
  const loadFactor = highCpuContention ? 1.6 : 1;
  return Math.max(0.45, baseMinDist * loadFactor * invZoom);
}

/**
 * Skips transient SVG predicted-tip DOM updates during brief CPU contention spikes
 * (18ms < frameDeltaMs < 250ms) so the main thread stays focused on committed ink.
 */
export function shouldSkipPredictedTip(frameDeltaMs: number): boolean {
  return frameDeltaMs > 18 && frameDeltaMs < 250;
}
