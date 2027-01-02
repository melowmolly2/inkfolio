import type { Stroke } from '../types/note';

export const SPATIAL_CELL_SIZE = 160;
export const SPATIAL_INDEX_THRESHOLD = 48;
const MAX_CELLS_PER_STROKE = 256;
const MAX_QUERY_CELLS = 1024;

function cellKey(cx: number, cy: number): number {
  // Cantor/offset packing safe for logical coordinates within [-500_000, +500_000]
  return (cx + 32768) * 65536 + (cy + 32768);
}

/**
 * Uniform spatial grid over an immutable Stroke[] snapshot.
 * Cached via WeakMap so repeated eraser/lasso/hit-test queries run in O(1) local cells.
 */
export class StrokeSpatialIndex {
  private readonly strokes: readonly Stroke[];
  private readonly cellSize: number;
  private readonly cells = new Map<number, number[]>();
  private readonly overflow: number[] = [];
  private readonly seenStamp: Uint32Array;
  private currentStamp = 0;

  constructor(strokes: readonly Stroke[], cellSize = SPATIAL_CELL_SIZE) {
    this.strokes = strokes;
    this.cellSize = cellSize;
    this.seenStamp = new Uint32Array(strokes.length);

    for (let i = 0; i < strokes.length; i++) {
      const s = strokes[i];
      const pad = s.size * (s.tool === 'highlighter' ? 1.6 : 0.65);
      const minCx = Math.floor((s.bbox.minX - pad) / cellSize);
      const maxCx = Math.floor((s.bbox.maxX + pad) / cellSize);
      const minCy = Math.floor((s.bbox.minY - pad) / cellSize);
      const maxCy = Math.floor((s.bbox.maxY + pad) / cellSize);

      if (
        !Number.isFinite(minCx) ||
        !Number.isFinite(maxCx) ||
        !Number.isFinite(minCy) ||
        !Number.isFinite(maxCy) ||
        (maxCx - minCx + 1) * (maxCy - minCy + 1) > MAX_CELLS_PER_STROKE
      ) {
        this.overflow.push(i);
        continue;
      }

      for (let cy = minCy; cy <= maxCy; cy++) {
        for (let cx = minCx; cx <= maxCx; cx++) {
          const key = cellKey(cx, cy);
          let bucket = this.cells.get(key);
          if (!bucket) {
            bucket = [];
            this.cells.set(key, bucket);
          }
          bucket.push(i);
        }
      }
    }
  }

  private nextStamp(): number {
    this.currentStamp += 1;
    if (this.currentStamp >= 0xffffffff) {
      this.seenStamp.fill(0);
      this.currentStamp = 1;
    }
    return this.currentStamp;
  }

  /**
   * Returns indices of strokes whose padded bounding box overlaps the given query rectangle.
   */
  queryIndices(minX: number, minY: number, maxX: number, maxY: number): number[] {
    if (
      !Number.isFinite(minX) ||
      !Number.isFinite(minY) ||
      !Number.isFinite(maxX) ||
      !Number.isFinite(maxY) ||
      maxX < minX ||
      maxY < minY
    ) {
      const linear: number[] = [];
      for (let i = 0; i < this.strokes.length; i++) {
        const s = this.strokes[i];
        const pad = s.size * (s.tool === 'highlighter' ? 1.6 : 0.65);
        if (
          s.bbox.maxX + pad >= minX &&
          s.bbox.minX - pad <= maxX &&
          s.bbox.maxY + pad >= minY &&
          s.bbox.minY - pad <= maxY
        ) {
          linear.push(i);
        }
      }
      return linear;
    }

    const minCx = Math.floor(minX / this.cellSize);
    const maxCx = Math.floor(maxX / this.cellSize);
    const minCy = Math.floor(minY / this.cellSize);
    const maxCy = Math.floor(maxY / this.cellSize);

    const cellSpan = (maxCx - minCx + 1) * (maxCy - minCy + 1);
    if (!Number.isFinite(cellSpan) || cellSpan > MAX_QUERY_CELLS) {
      const linear: number[] = [];
      for (let i = 0; i < this.strokes.length; i++) {
        const s = this.strokes[i];
        const pad = s.size * (s.tool === 'highlighter' ? 1.6 : 0.65);
        if (
          s.bbox.maxX + pad >= minX &&
          s.bbox.minX - pad <= maxX &&
          s.bbox.maxY + pad >= minY &&
          s.bbox.minY - pad <= maxY
        ) {
          linear.push(i);
        }
      }
      return linear;
    }

    const stamp = this.nextStamp();
    const out: number[] = [];

    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this.cells.get(cellKey(cx, cy));
        if (!bucket) continue;
        for (let j = 0; j < bucket.length; j++) {
          const idx = bucket[j];
          if (this.seenStamp[idx] !== stamp) {
            this.seenStamp[idx] = stamp;
            out.push(idx);
          }
        }
      }
    }

    for (let j = 0; j < this.overflow.length; j++) {
      const idx = this.overflow[j];
      if (this.seenStamp[idx] !== stamp) {
        const s = this.strokes[idx];
        const pad = s.size * (s.tool === 'highlighter' ? 1.6 : 0.65);
        if (
          s.bbox.maxX + pad >= minX &&
          s.bbox.minX - pad <= maxX &&
          s.bbox.maxY + pad >= minY &&
          s.bbox.minY - pad <= maxY
        ) {
          this.seenStamp[idx] = stamp;
          out.push(idx);
        }
      }
    }

    return out;
  }

  queryStrokes(minX: number, minY: number, maxX: number, maxY: number): Stroke[] {
    const indices = this.queryIndices(minX, minY, maxX, maxY);
    if (indices.length > 1) {
      indices.sort((a, b) => a - b);
    }
    const result: Stroke[] = new Array(indices.length);
    for (let i = 0; i < indices.length; i++) {
      result[i] = this.strokes[indices[i]];
    }
    return result;
  }
}

const indexCache = new WeakMap<readonly Stroke[], StrokeSpatialIndex>();

export function getStrokeSpatialIndex(strokes: readonly Stroke[]): StrokeSpatialIndex {
  let index = indexCache.get(strokes);
  if (!index) {
    index = new StrokeSpatialIndex(strokes);
    indexCache.set(strokes, index);
  }
  return index;
}

/**
 * Returns candidate strokes overlapping the query rect (in original z-order).
 * Below SPATIAL_INDEX_THRESHOLD, returns the original array directly with zero allocation.
 */
export function queryStrokesInRect(
  strokes: readonly Stroke[],
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): readonly Stroke[] {
  if (strokes.length < SPATIAL_INDEX_THRESHOLD) {
    return strokes;
  }
  return getStrokeSpatialIndex(strokes).queryStrokes(minX, minY, maxX, maxY);
}

/**
 * Returns a Set of candidate stroke indices overlapping the query rect,
 * or `null` when below SPATIAL_INDEX_THRESHOLD (caller should scan all strokes directly).
 */
export function queryStrokeIndexSetInRect(
  strokes: readonly Stroke[],
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): Set<number> | null {
  if (strokes.length < SPATIAL_INDEX_THRESHOLD) {
    return null;
  }
  const indices = getStrokeSpatialIndex(strokes).queryIndices(minX, minY, maxX, maxY);
  return new Set(indices);
}

/**
 * Finds the topmost (highest z-order) stroke matching `hitTest` at `(x, y)`.
 */
export function findTopmostHitStroke(
  strokes: readonly Stroke[],
  x: number,
  y: number,
  radius: number,
  hitTest: (stroke: Stroke, x: number, y: number, radius: number) => boolean
): Stroke | null {
  const candidates = queryStrokesInRect(strokes, x - radius, y - radius, x + radius, y + radius);
  for (let i = candidates.length - 1; i >= 0; i--) {
    const s = candidates[i];
    if (hitTest(s, x, y, radius)) {
      return s;
    }
  }
  return null;
}
