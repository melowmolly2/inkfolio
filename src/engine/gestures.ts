import type { BBox, Page, SelectionState, Stroke, StrokePoint } from '../types/note';
import { hitTestStroke } from './strokeRenderer';

function resampleMinDist(points: StrokePoint[], minDist = 6): { x: number; y: number }[] {
  if (points.length === 0) return [];
  const res: { x: number; y: number }[] = [{ x: points[0].x, y: points[0].y }];
  let last = res[0];
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (Math.hypot(p.x - last.x, p.y - last.y) >= minDist) {
      last = { x: p.x, y: p.y };
      res.push(last);
    }
  }
  return res;
}

export interface ScratchOutResult {
  triggered: boolean;
  erasedIds: string[];
}

/**
 * Detects MS Journal-style scratch-out gestures:
 * rapid back-and-forth scribbling (>= 3 sharp direction reversals, compact overlap)
 * directly over at least 1 existing stroke.
 */
export function isScratchOutGesture(
  candidatePoints: StrokePoint[],
  existingStrokes: Stroke[]
): ScratchOutResult {
  if (candidatePoints.length < 10 || existingStrokes.length === 0) {
    return { triggered: false, erasedIds: [] };
  }

  let pathLen = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < candidatePoints.length; i++) {
    const p = candidatePoints[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) {
      pathLen += Math.hypot(p.x - candidatePoints[i - 1].x, p.y - candidatePoints[i - 1].y);
    }
  }

  const w = maxX - minX;
  const h = maxY - minY;
  const diag = Math.hypot(w, h);

  if (pathLen < 55 || w < 14 || h < 8 || diag < 14) {
    return { triggered: false, erasedIds: [] };
  }

  // Must overlap itself significantly (path length much longer than bounding diagonal)
  if (pathLen / diag < 2.2) {
    return { triggered: false, erasedIds: [] };
  }

  const simplified = resampleMinDist(candidatePoints, 6);
  if (simplified.length < 5) {
    return { triggered: false, erasedIds: [] };
  }

  let reversals = 0;
  for (let i = 1; i < simplified.length - 1; i++) {
    const v1x = simplified[i].x - simplified[i - 1].x;
    const v1y = simplified[i].y - simplified[i - 1].y;
    const v2x = simplified[i + 1].x - simplified[i].x;
    const v2y = simplified[i + 1].y - simplified[i].y;
    const m1 = Math.hypot(v1x, v1y);
    const m2 = Math.hypot(v2x, v2y);
    if (m1 < 1e-3 || m2 < 1e-3) continue;
    const cosTheta = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
    const angleDeg = (Math.acos(cosTheta) * 180) / Math.PI;
    if (angleDeg >= 115) {
      reversals++;
    }
  }

  if (reversals < 3) {
    return { triggered: false, erasedIds: [] };
  }

  const erasedSet = new Set<string>();
  const hitSamples = resampleMinDist(candidatePoints, 9);
  const lastCandidate = candidatePoints[candidatePoints.length - 1];
  const lastHit = hitSamples[hitSamples.length - 1];
  if (lastCandidate && (!lastHit || lastHit.x !== lastCandidate.x || lastHit.y !== lastCandidate.y)) {
    hitSamples.push({ x: lastCandidate.x, y: lastCandidate.y });
  }

  for (const stroke of existingStrokes) {
    // Fast bbox overlap check
    if (
      stroke.bbox.maxX < minX - 8 ||
      stroke.bbox.minX > maxX + 8 ||
      stroke.bbox.maxY < minY - 8 ||
      stroke.bbox.minY > maxY + 8
    ) {
      continue;
    }

    for (const pt of hitSamples) {
      if (hitTestStroke(stroke, pt.x, pt.y, 10)) {
        erasedSet.add(stroke.id);
        break;
      }
    }
  }

  if (erasedSet.size === 0) {
    return { triggered: false, erasedIds: [] };
  }

  return {
    triggered: true,
    erasedIds: Array.from(erasedSet),
  };
}

export function pointInPolygon(x: number, y: number, poly: { x: number; y: number }[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;

    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function selectByLasso(
  polygon: { x: number; y: number }[],
  page: Page
): SelectionState | null {
  if (polygon.length < 3) return null;

  let pMinX = Infinity;
  let pMinY = Infinity;
  let pMaxX = -Infinity;
  let pMaxY = -Infinity;
  for (const p of polygon) {
    if (p.x < pMinX) pMinX = p.x;
    if (p.y < pMinY) pMinY = p.y;
    if (p.x > pMaxX) pMaxX = p.x;
    if (p.y > pMaxY) pMaxY = p.y;
  }

  const strokeIds: string[] = [];
  const textIds: string[] = [];
  const imageIds: string[] = [];

  for (const stroke of page.strokes) {
    if (
      stroke.bbox.maxX < pMinX ||
      stroke.bbox.minX > pMaxX ||
      stroke.bbox.maxY < pMinY ||
      stroke.bbox.minY > pMaxY
    ) {
      continue;
    }

    if (stroke.shape) {
      const cx = (stroke.bbox.minX + stroke.bbox.maxX) / 2;
      const cy = (stroke.bbox.minY + stroke.bbox.maxY) / 2;
      if (pointInPolygon(cx, cy, polygon)) {
        strokeIds.push(stroke.id);
      }
      continue;
    }

    if (stroke.points.length === 0) continue;
    const step = Math.max(1, Math.floor(stroke.points.length / 24));
    let total = 0;
    let inside = 0;
    for (let i = 0; i < stroke.points.length; i += step) {
      total++;
      if (pointInPolygon(stroke.points[i].x, stroke.points[i].y, polygon)) {
        inside++;
      }
    }
    if (total > 0 && inside / total >= 0.5) {
      strokeIds.push(stroke.id);
    }
  }

  for (const tb of page.textBlocks) {
    const cx = tb.x + tb.width / 2;
    const cy = tb.y + tb.height / 2;
    if (pointInPolygon(cx, cy, polygon)) {
      textIds.push(tb.id);
    }
  }

  for (const ib of page.imageBlocks) {
    const cx = ib.x + ib.width / 2;
    const cy = ib.y + ib.height / 2;
    if (pointInPolygon(cx, cy, polygon)) {
      imageIds.push(ib.id);
    }
  }

  if (strokeIds.length === 0 && textIds.length === 0 && imageIds.length === 0) {
    return null;
  }

  const bbox: BBox = {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  };

  for (const s of page.strokes) {
    if (!strokeIds.includes(s.id)) continue;
    bbox.minX = Math.min(bbox.minX, s.bbox.minX);
    bbox.minY = Math.min(bbox.minY, s.bbox.minY);
    bbox.maxX = Math.max(bbox.maxX, s.bbox.maxX);
    bbox.maxY = Math.max(bbox.maxY, s.bbox.maxY);
  }
  for (const tb of page.textBlocks) {
    if (!textIds.includes(tb.id)) continue;
    bbox.minX = Math.min(bbox.minX, tb.x);
    bbox.minY = Math.min(bbox.minY, tb.y);
    bbox.maxX = Math.max(bbox.maxX, tb.x + tb.width);
    bbox.maxY = Math.max(bbox.maxY, tb.y + tb.height);
  }
  for (const ib of page.imageBlocks) {
    if (!imageIds.includes(ib.id)) continue;
    bbox.minX = Math.min(bbox.minX, ib.x);
    bbox.minY = Math.min(bbox.minY, ib.y);
    bbox.maxX = Math.max(bbox.maxX, ib.x + ib.width);
    bbox.maxY = Math.max(bbox.maxY, ib.y + ib.height);
  }

  return {
    pageId: page.id,
    strokeIds,
    textIds,
    imageIds,
    bbox,
  };
}
