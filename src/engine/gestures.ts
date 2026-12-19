import type { BBox, Page, PenTool, SelectionState, Stroke, StrokePoint } from '../types/note';
import { hitTestStroke } from './strokeRenderer';

function getTightStrokeBounds(stroke: Stroke): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  if (stroke.shape) {
    const s = stroke.shape;
    if (s.cx !== undefined && s.cy !== undefined && s.rx !== undefined && s.ry !== undefined) {
      minX = s.cx - s.rx;
      maxX = s.cx + s.rx;
      minY = s.cy - s.ry;
      maxY = s.cy + s.ry;
    } else if (s.points.length > 0) {
      for (const p of s.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
    }
  } else {
    for (const p of stroke.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }

  if (!Number.isFinite(minX)) {
    return stroke.bbox;
  }
  const halfWidth = Math.max(1.5, (stroke.size || 2) * 0.5);
  return {
    minX: minX - halfWidth,
    minY: minY - halfWidth,
    maxX: maxX + halfWidth,
    maxY: maxY + halfWidth,
  };
}

function computeOverlapCoverage(
  candMinX: number,
  candMinY: number,
  candMaxX: number,
  candMaxY: number,
  s: BBox
): number {
  const cMinX = candMinX - 2;
  const cMaxX = candMaxX + 2;
  const cMinY = candMinY - 2;
  const cMaxY = candMaxY + 2;

  const interW = Math.max(0, Math.min(cMaxX, s.maxX) - Math.max(cMinX, s.minX));
  const interH = Math.max(0, Math.min(cMaxY, s.maxY) - Math.max(cMinY, s.minY));
  if (interW <= 0 || interH <= 0) return 0;

  const sW = s.maxX - s.minX;
  const sH = s.maxY - s.minY;
  const cW = Math.max(1, cMaxX - cMinX);
  const cH = Math.max(1, cMaxY - cMinY);

  // Thin 1D strokes (lines/dashes) should match when crossed across their full thickness
  const strokeCovX = sW < 6 ? (interW > 0 ? 1 : 0) : interW / sW;
  const strokeCovY = sH < 6 ? (interH > 0 ? 1 : 0) : interH / sH;
  const candCovX = interW / cW;
  const candCovY = interH / cH;

  return Math.max(strokeCovX * strokeCovY, candCovX * candCovY);
}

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

function samplePathUniform(points: StrokePoint[], step = 10): { x: number; y: number }[] {
  if (points.length === 0) return [];
  const out: { x: number; y: number }[] = [{ x: points[0].x, y: points[0].y }];
  const safeStep = Math.max(2, step);

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy);
    if (dist > safeStep) {
      const steps = Math.floor(dist / safeStep);
      for (let s = 1; s < steps; s++) {
        const t = (s * safeStep) / dist;
        out.push({ x: a.x + dx * t, y: a.y + dy * t });
      }
    }
    const lastOut = out[out.length - 1];
    if (!lastOut || Math.hypot(b.x - lastOut.x, b.y - lastOut.y) >= safeStep * 0.45) {
      out.push({ x: b.x, y: b.y });
    }
  }

  const tail = points[points.length - 1];
  const last = out[out.length - 1];
  if (tail && (!last || last.x !== tail.x || last.y !== tail.y)) {
    out.push({ x: tail.x, y: tail.y });
  }
  return out;
}

export interface ScratchOutResult {
  triggered: boolean;
  erasedIds: string[];
}

function analyzeAxis(values: number[]): { span: number; reversals: number } {
  if (values.length < 3) return { span: 0, reversals: 0 };
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (const v of values) {
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }
  const span = maxVal - minVal;
  if (span < 6) return { span, reversals: 0 };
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

  return { span, reversals };
}

/**
 * Detects MS Journal-style scratch-out gestures:
 * back-and-forth scribbling (sharp zig-zags, smooth U-loops, or diagonal scribbles)
 * with compact overlap directly over at least 1 existing stroke.
 */
function countSharpCorners(simplified: { x: number; y: number }[], minAngleDeg = 120): number {
  let sharpCorners = 0;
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
    if (angleDeg >= minAngleDeg) {
      sharpCorners++;
    }
  }
  return sharpCorners;
}

function isFigureEightStroke(
  sharpCorners: number,
  first: StrokePoint,
  last: StrokePoint,
  diag: number,
  foldRatio: number,
  majorAxis: { span: number; reversals: number },
  minorAxis: { span: number; reversals: number }
): boolean {
  // Single compact/medium closed two-loop figure ("8"), not a zig-zag or dense scribble
  if (majorAxis.reversals < 3 || majorAxis.reversals > 4) return false;
  if (minorAxis.reversals < 2 || minorAxis.reversals > 4) return false;
  if (foldRatio < 2.0 || foldRatio > 4.6) return false;

  const startEndDist = Math.hypot(last.x - first.x, last.y - first.y);
  if (startEndDist > Math.max(24, diag * 0.42)) return false;

  return sharpCorners <= 1;
}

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

  if (pathLen < 65 || diag < 16) {
    return { triggered: false, erasedIds: [] };
  }

  // Must fold or oscillate noticeably rather than being a straight/gentle line
  const foldRatio = pathLen / diag;
  if (foldRatio < 1.15) {
    return { triggered: false, erasedIds: [] };
  }

  const durationMs = candidatePoints[candidatePoints.length - 1].t - candidatePoints[0].t;
  const avgSpeed = durationMs >= 30 ? (pathLen / durationMs) * 1000 : 0;

  const simplified = resampleMinDist(candidatePoints, 5);
  if (simplified.length < 5) {
    return { triggered: false, erasedIds: [] };
  }

  // Principal axis projection distinguishes true back-and-forth scribbles from left-to-right cursive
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
  const majorAxis = analyzeAxis(majorProj);
  const minorAxis = analyzeAxis(minorProj);

  const sharpCorners = countSharpCorners(simplified, 120);

  if (
    isFigureEightStroke(
      sharpCorners,
      candidatePoints[0],
      candidatePoints[candidatePoints.length - 1],
      diag,
      foldRatio,
      majorAxis,
      minorAxis
    )
  ) {
    return { triggered: false, erasedIds: [] };
  }

  // Require stronger evidence for 3-reversal strokes so looped single letters (a, d, g, o, 8)
  // written directly on top of existing strokes don't trigger accidental erasure
  const isClassicScribble =
    foldRatio >= 2.0 &&
    (majorAxis.reversals >= 4 ||
      (majorAxis.reversals === 3 && (sharpCorners >= 2 || minorAxis.reversals === 0)));

  const isCandidateLongWave =
    !isClassicScribble &&
    majorAxis.span >= 140 &&
    minorAxis.span >= 22 &&
    minorAxis.reversals >= 3 &&
    foldRatio >= 1.18;

  if (!isClassicScribble && !isCandidateLongWave) {
    return { triggered: false, erasedIds: [] };
  }

  const DETECT_RADIUS = 8;
  const overlappingStrokes = existingStrokes.filter((stroke) => {
    if (
      stroke.bbox.maxX < minX - DETECT_RADIUS ||
      stroke.bbox.minX > maxX + DETECT_RADIUS ||
      stroke.bbox.maxY < minY - DETECT_RADIUS ||
      stroke.bbox.minY > maxY + DETECT_RADIUS
    ) {
      return false;
    }
    const tight = getTightStrokeBounds(stroke);
    return computeOverlapCoverage(minX, minY, maxX, maxY, tight) >= 0.28;
  });
  if (overlappingStrokes.length === 0) {
    return { triggered: false, erasedIds: [] };
  }

  const hitStep = Math.max(8, Math.min(14, pathLen / 160));
  const hitSamples = samplePathUniform(candidatePoints, hitStep);

  const erasedSet = new Set<string>();
  let matchedSamples = 0;
  let minHitProj = Infinity;
  let maxHitProj = -Infinity;

  for (const pt of hitSamples) {
    let hitAny = false;
    for (const stroke of overlappingStrokes) {
      if (hitTestStroke(stroke, pt.x, pt.y, DETECT_RADIUS)) {
        erasedSet.add(stroke.id);
        hitAny = true;
      }
    }
    if (hitAny) {
      matchedSamples++;
      const proj = (pt.x - meanX) * ux + (pt.y - meanY) * uy;
      if (proj < minHitProj) minHitProj = proj;
      if (proj > maxHitProj) maxHitProj = proj;
    }
  }

  if (erasedSet.size === 0 || matchedSamples < 3) {
    return { triggered: false, erasedIds: [] };
  }

  if (!isClassicScribble) {
    const hitSpanRatio =
      majorAxis.span > 1 && Number.isFinite(minHitProj)
        ? (maxHitProj - minHitProj) / majorAxis.span
        : 0;
    const confirmedLongWave =
      hitSpanRatio >= 0.35 &&
      (erasedSet.size >= 3 ||
        (erasedSet.size >= 2 && (avgSpeed >= 380 || minorAxis.reversals >= 5)) ||
        (minorAxis.reversals >= 5 &&
          (avgSpeed >= 750 ||
            (minorAxis.reversals >= 7 &&
              minorAxis.span >= 26 &&
              foldRatio >= 1.32 &&
              matchedSamples >= 5))));
    if (!confirmedLongWave) {
      return { triggered: false, erasedIds: [] };
    }
  }

  // Band enclosure consistency: when a multi-stroke scratch-out or dense scribble spans across a word/row,
  // also erase untouched characters/strokes strictly enclosed inside the scratch-out band.
  if (erasedSet.size >= 2 || (isClassicScribble && foldRatio >= 2.2)) {
    const pad = 2;
    const absUx = Math.abs(ux);
    const absUy = Math.abs(uy);
    for (const stroke of overlappingStrokes) {
      if (erasedSet.has(stroke.id)) continue;
      const tight = getTightStrokeBounds(stroke);
      const sW = Math.max(1, tight.maxX - tight.minX);
      const sH = Math.max(1, tight.maxY - tight.minY);
      const encX =
        Math.max(0, Math.min(maxX + pad, tight.maxX) - Math.max(minX - pad, tight.minX)) / sW;
      const encY =
        Math.max(0, Math.min(maxY + pad, tight.maxY) - Math.max(minY - pad, tight.minY)) / sH;
      const sMajorSpan = sW * absUx + sH * absUy;

      if (encX >= 0.75 && encY >= 0.75 && sMajorSpan <= majorAxis.span * 0.85) {
        erasedSet.add(stroke.id);
      }
    }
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

/**
 * Microsoft Journal-style Instant Lasso:
 * Drawing a closed loop with a normal pen over mature content (>= ~0.9s old)
 * selects the enclosed strokes/text/images without switching tools.
 */
export function detectInstantLassoGesture(
  candidatePoints: StrokePoint[],
  page: Page,
  nowMs = Date.now()
): SelectionState | null {
  if (candidatePoints.length < 12) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let pathLen = 0;

  for (let i = 0; i < candidatePoints.length; i++) {
    const p = candidatePoints[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) {
      const prev = candidatePoints[i - 1];
      pathLen += Math.hypot(p.x - prev.x, p.y - prev.y);
    }
  }

  const width = maxX - minX;
  const height = maxY - minY;
  const diag = Math.hypot(width, height);
  if (diag < 38 || width < 26 || height < 26 || pathLen < 110) {
    return null;
  }

  if (Math.min(width, height) / Math.max(width, height) < 0.28) {
    return null;
  }

  const first = candidatePoints[0];
  const last = candidatePoints[candidatePoints.length - 1];
  const startEndDist = Math.hypot(last.x - first.x, last.y - first.y);
  if (startEndDist > Math.max(36, diag * 0.36)) {
    return null;
  }

  const foldRatio = pathLen / diag;
  if (foldRatio < 1.75 || foldRatio > 4.6) {
    return null;
  }

  const hit = selectByLasso(candidatePoints, page);
  if (!hit) return null;

  // Journal 1-second safety rule: avoid turning fresh handwriting ("o", "0", circled digits) into lasso
  let hasMatureTarget = hit.textIds.length > 0 || hit.imageIds.length > 0;
  if (!hasMatureTarget) {
    const strokeById = new Map(page.strokes.map((s) => [s.id, s]));
    for (const id of hit.strokeIds) {
      const st = strokeById.get(id);
      if (!st || st.points.length === 0) continue;
      const lastT = st.points[st.points.length - 1].t;
      if (nowMs - lastT >= 900 || Math.abs(nowMs - lastT) > 60_000) {
        hasMatureTarget = true;
        break;
      }
    }
  }

  return hasMatureTarget ? hit : null;
}

/**
 * Microsoft Journal-style Left-Margin Swipe:
 * Swiping horizontally right from the empty left page edge opens the Add Space / Split Page bar.
 */
export function isLeftMarginSwipe(
  candidatePoints: StrokePoint[],
  existingStrokes: Stroke[]
): { triggered: boolean; y: number } {
  if (candidatePoints.length < 2) return { triggered: false, y: 0 };

  const first = candidatePoints[0];
  if (first.x > 36) return { triggered: false, y: 0 };

  const last = candidatePoints[candidatePoints.length - 1];
  const dx = last.x - first.x;
  const dy = Math.abs(last.y - first.y);
  if (dx < 56 || dy > 28) return { triggered: false, y: 0 };

  let pathLen = 0;
  for (let i = 1; i < candidatePoints.length; i++) {
    const prev = candidatePoints[i - 1];
    const curr = candidatePoints[i];
    pathLen += Math.hypot(curr.x - prev.x, curr.y - prev.y);
  }
  if (pathLen > dx * 1.25) return { triggered: false, y: 0 };

  if (existingStrokes.some((s) => hitTestStroke(s, first.x, first.y, 14))) {
    return { triggered: false, y: 0 };
  }

  return { triggered: true, y: (first.y + last.y) / 2 };
}
