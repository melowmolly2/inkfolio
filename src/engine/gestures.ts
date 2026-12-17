import type { BBox, Page, PenTool, SelectionState, Stroke, StrokePoint } from '../types/note';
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

function countAxisReversals(values: number[]): number {
  if (values.length < 3) return 0;
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (const v of values) {
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }
  const span = maxVal - minVal;
  if (span < 6) return 0;
  const minSwing = Math.max(5, span * 0.14);

  let dir = 0;
  let extreme = values[0];
  let reversals = 0;

  for (let i = 1; i < values.length; i++) {
    const v = values[i];
    if (dir === 0) {
      if (v - extreme >= minSwing) {
        dir = 1;
        extreme = v;
      } else if (extreme - v >= minSwing) {
        dir = -1;
        extreme = v;
      }
    } else if (dir === 1) {
      if (v > extreme) {
        extreme = v;
      } else if (extreme - v >= minSwing) {
        reversals++;
        dir = -1;
        extreme = v;
      }
    } else if (v < extreme) {
      extreme = v;
    } else if (v - extreme >= minSwing) {
      reversals++;
      dir = 1;
      extreme = v;
    }
  }

  return reversals;
}

/**
 * Detects MS Journal-style scratch-out gestures:
 * back-and-forth scribbling (sharp zig-zags, smooth U-loops, or diagonal scribbles)
 * with compact overlap directly over at least 1 existing stroke.
 */
export function isScratchOutGesture(
  candidatePoints: StrokePoint[],
  existingStrokes: Stroke[],
  tool: PenTool = 'ballpoint'
): ScratchOutResult {
  // Never erase existing notes when scrubbing back and forth with a highlighter
  if (tool === 'highlighter') {
    return { triggered: false, erasedIds: [] };
  }

  if (candidatePoints.length < 6 || existingStrokes.length === 0) {
    return { triggered: false, erasedIds: [] };
  }

  // Tilted pencil strokes (> 18 deg) are typically shading rather than scratch-out erasures
  if (tool === 'pencil') {
    let tiltSum = 0;
    for (const p of candidatePoints) {
      tiltSum += Math.hypot(p.tiltX, p.tiltY);
    }
    if (tiltSum / candidatePoints.length > 18) {
      return { triggered: false, erasedIds: [] };
    }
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

  if (pathLen < 40 || diag < 10) {
    return { triggered: false, erasedIds: [] };
  }

  // Must fold back over itself rather than progressing monotonically forward
  const foldRatio = pathLen / diag;
  if (foldRatio < 1.85) {
    return { triggered: false, erasedIds: [] };
  }

  const simplified = resampleMinDist(candidatePoints, 5);
  if (simplified.length < 5) {
    return { triggered: false, erasedIds: [] };
  }

  let sharpReversals = 0;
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
    if (angleDeg >= 110) {
      sharpReversals++;
    }
  }

  // Principal axis projection counts smooth U-turn and diagonal scribbles cleanly
  let meanX = 0;
  let meanY = 0;
  for (const p of simplified) {
    meanX += p.x;
    meanY += p.y;
  }
  meanX /= simplified.length;
  meanY /= simplified.length;

  let cxx = 0;
  let cyy = 0;
  let cxy = 0;
  for (const p of simplified) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    cxx += dx * dx;
    cyy += dy * dy;
    cxy += dx * dy;
  }
  const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  const ux = Math.cos(theta);
  const uy = Math.sin(theta);

  const majorProj = simplified.map((p) => (p.x - meanX) * ux + (p.y - meanY) * uy);
  const minorProj = simplified.map((p) => -(p.x - meanX) * uy + (p.y - meanY) * ux);
  const bestAxisReversals = Math.max(
    countAxisReversals(majorProj),
    countAxisReversals(minorProj)
  );

  const triggeredGesture =
    bestAxisReversals >= 3 ||
    (bestAxisReversals >= 2 && foldRatio >= 2.15) ||
    (sharpReversals >= 3 && foldRatio >= 2.0);

  if (!triggeredGesture) {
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
      stroke.bbox.maxX < minX - 10 ||
      stroke.bbox.minX > maxX + 10 ||
      stroke.bbox.maxY < minY - 10 ||
      stroke.bbox.minY > maxY + 10
    ) {
      continue;
    }

    for (const pt of hitSamples) {
      if (hitTestStroke(stroke, pt.x, pt.y, 12)) {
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
