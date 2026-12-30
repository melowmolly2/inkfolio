import type {
  BBox,
  Page,
  PenTool,
  ScratchOutSensitivity,
  SelectionState,
  Stroke,
  StrokePoint,
} from '../types/note';
import { computeShapeBBox, hitTestStroke } from './strokeRenderer';
import { queryStrokesInRect } from './spatialIndex';

function getStrokeHalfWidth(stroke: Stroke): number {
  const mult = stroke.tool === 'highlighter' ? 1.55 : 0.5;
  return Math.max(1.5, (stroke.size || 2) * mult);
}

function getTightStrokeBounds(stroke: Stroke): BBox {
  const halfWidth = getStrokeHalfWidth(stroke);
  if (stroke.shape) {
    return computeShapeBBox(stroke.shape, halfWidth);
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of stroke.points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  if (!Number.isFinite(minX)) {
    return stroke.bbox;
  }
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
  s: BBox,
  invZoom = 1
): number {
  const pad = 2 * invZoom;
  const cMinX = candMinX - pad;
  const cMaxX = candMaxX + pad;
  const cMinY = candMinY - pad;
  const cMaxY = candMaxY + pad;

  const interW = Math.max(0, Math.min(cMaxX, s.maxX) - Math.max(cMinX, s.minX));
  const interH = Math.max(0, Math.min(cMaxY, s.maxY) - Math.max(cMinY, s.minY));
  if (interW <= 0 || interH <= 0) return 0;

  const sW = s.maxX - s.minX;
  const sH = s.maxY - s.minY;
  const cW = Math.max(1e-3, cMaxX - cMinX);
  const cH = Math.max(1e-3, cMaxY - cMinY);

  // Thin 1D strokes (lines/dashes) should match when crossed locally across their full thickness
  const thinThresh = 6 * invZoom;
  const strokeCovX = sW < thinThresh ? (interW > 0 ? 1 : 0) : interW / sW;
  const strokeCovY = sH < thinThresh ? (interH > 0 ? 1 : 0) : interH / sH;
  const candCovX = interW / cW;
  const candCovY = interH / cH;

  if (sH < thinThresh && interH >= sH * 0.8 && candCovX >= 0.35) {
    return Math.max(strokeCovX * strokeCovY, candCovX);
  }
  if (sW < thinThresh && interW >= sW * 0.8 && candCovY >= 0.35) {
    return Math.max(strokeCovX * strokeCovY, candCovY);
  }

  return Math.max(strokeCovX * strokeCovY, candCovX * candCovY);
}

function resampleMinDist(
  points: StrokePoint[],
  minDist = 6,
  invZoom = 1
): { x: number; y: number }[] {
  if (points.length === 0) return [];
  const res: { x: number; y: number }[] = [{ x: points[0].x, y: points[0].y }];
  let last = res[0];
  let maxDistSinceLast = 0;
  const minPullback = 1.5 * invZoom;

  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    const d = Math.hypot(p.x - last.x, p.y - last.y);
    // Preserve sharp turnaround apexes only on meaningful pullback (ignores 120-240Hz pen jitter)
    if (maxDistSinceLast - d >= minPullback && maxDistSinceLast >= minDist * 0.45) {
      const prev = points[i - 1];
      last = { x: prev.x, y: prev.y };
      res.push(last);
      maxDistSinceLast = Math.hypot(p.x - last.x, p.y - last.y);
      if (maxDistSinceLast >= minDist) {
        last = { x: p.x, y: p.y };
        res.push(last);
        maxDistSinceLast = 0;
      }
      continue;
    }

    if (d > maxDistSinceLast) {
      maxDistSinceLast = d;
    }
    if (d >= minDist) {
      last = { x: p.x, y: p.y };
      res.push(last);
      maxDistSinceLast = 0;
    }
  }

  const tail = points[points.length - 1];
  if (tail && Math.hypot(tail.x - last.x, tail.y - last.y) >= minPullback) {
    res.push({ x: tail.x, y: tail.y });
  }
  return res;
}

function computeActiveScreenSpeed(
  points: StrokePoint[],
  totalPathLen: number,
  safeZoom: number,
  invZoom: number
): number {
  if (points.length < 2) return 0;
  const totalDurationMs = points[points.length - 1].t - points[0].t;
  if (totalDurationMs < 30) return 0;

  const minSegDist = 0.25 * invZoom;
  const minActiveSpeedWorld = 40 * invZoom;

  let startIdx = 0;
  while (startIdx < points.length - 2) {
    const a = points[startIdx];
    const b = points[startIdx + 1];
    const dt = b.t - a.t;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const segSpeed = dt > 0 ? (dist / dt) * 1000 : Infinity;
    if (dist < minSegDist || segSpeed < minActiveSpeedWorld) {
      startIdx++;
    } else {
      break;
    }
  }

  let endIdx = points.length - 1;
  while (endIdx > startIdx + 1) {
    const a = points[endIdx - 1];
    const b = points[endIdx];
    const dt = b.t - a.t;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const segSpeed = dt > 0 ? (dist / dt) * 1000 : Infinity;
    if (dist < minSegDist || segSpeed < minActiveSpeedWorld) {
      endIdx--;
    } else {
      break;
    }
  }

  const activeDurationMs = points[endIdx].t - points[startIdx].t;
  if (activeDurationMs >= 20 && (startIdx > 0 || endIdx < points.length - 1)) {
    let activePathLen = 0;
    for (let i = startIdx + 1; i <= endIdx; i++) {
      activePathLen += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }
    if (activePathLen > 0) {
      return (activePathLen / activeDurationMs) * 1000 * safeZoom;
    }
  }

  return (totalPathLen / totalDurationMs) * 1000 * safeZoom;
}

function getStrokeProjectedBounds(
  stroke: Stroke,
  meanX: number,
  meanY: number,
  ux: number,
  uy: number
): { minU: number; maxU: number; minV: number; maxV: number } {
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;

  const project = (x: number, y: number) => {
    const dx = x - meanX;
    const dy = y - meanY;
    const u = dx * ux + dy * uy;
    const v = -dx * uy + dy * ux;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  };

  if (stroke.shape) {
    const tight = getTightStrokeBounds(stroke);
    project(tight.minX, tight.minY);
    project(tight.maxX, tight.minY);
    project(tight.minX, tight.maxY);
    project(tight.maxX, tight.maxY);
    return { minU, maxU, minV, maxV };
  }

  if (stroke.points.length === 0) {
    const tight = getTightStrokeBounds(stroke);
    project(tight.minX, tight.minY);
    project(tight.maxX, tight.minY);
    project(tight.minX, tight.maxY);
    project(tight.maxX, tight.maxY);
    return { minU, maxU, minV, maxV };
  }

  for (const p of stroke.points) {
    project(p.x, p.y);
  }
  const halfWidth = getStrokeHalfWidth(stroke);
  return {
    minU: minU - halfWidth,
    maxU: maxU + halfWidth,
    minV: minV - halfWidth,
    maxV: maxV + halfWidth,
  };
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
      const steps = Math.ceil(dist / safeStep);
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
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

function analyzeAxis(
  values: number[],
  invZoom = 1
): { span: number; reversals: number; wideSwings: number } {
  if (values.length < 3) return { span: 0, reversals: 0, wideSwings: 0 };
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (const v of values) {
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }
  const span = maxVal - minVal;
  if (span < 6 * invZoom) return { span, reversals: 0, wideSwings: 0 };
  const minSwing = Math.max(5 * invZoom, span * 0.14);

  let dir = 0;
  let extreme = values[0];
  let reversals = 0;
  const extrema: number[] = [values[0]];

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
        extrema.push(extreme);
        reversals++;
        dir = -1;
        extreme = v;
      }
    } else if (v < extreme) {
      extreme = v;
    } else if (v - extreme >= minSwing) {
      extrema.push(extreme);
      reversals++;
      dir = 1;
      extreme = v;
    }
  }

  if (dir !== 0) {
    extrema.push(extreme);
  }
  const lastVal = values[values.length - 1];
  if (Math.abs(lastVal - extrema[extrema.length - 1]) >= minSwing) {
    extrema.push(lastVal);
  }

  const wideThresh = span * 0.55;
  let wideSwings = 0;
  for (let i = 1; i < extrema.length; i++) {
    if (Math.abs(extrema[i] - extrema[i - 1]) >= wideThresh) {
      wideSwings++;
    }
  }

  return { span, reversals, wideSwings };
}

/**
 * Detects MS Journal-style scratch-out gestures:
 * back-and-forth scribbling (sharp zig-zags, smooth U-loops, or diagonal scribbles)
 * with compact overlap directly over at least 1 existing stroke.
 */
function countSharpCorners(
  simplified: { x: number; y: number }[],
  minAngleDeg = 120,
  invZoom = 1
): number {
  let sharpCorners = 0;
  const minSegLen = 3 * invZoom;
  for (let i = 1; i < simplified.length - 1; i++) {
    const v1x = simplified[i].x - simplified[i - 1].x;
    const v1y = simplified[i].y - simplified[i - 1].y;
    const v2x = simplified[i + 1].x - simplified[i].x;
    const v2y = simplified[i + 1].y - simplified[i].y;
    const m1 = Math.hypot(v1x, v1y);
    const m2 = Math.hypot(v2x, v2y);
    if (m1 < minSegLen || m2 < minSegLen) continue;
    const cosTheta = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
    const angleDeg = (Math.acos(cosTheta) * 180) / Math.PI;
    if (angleDeg >= minAngleDeg) {
      sharpCorners++;
    }
  }
  return sharpCorners;
}

function computeWindingMetrics(
  simplified: { x: number; y: number }[],
  invZoom = 1
): { absTurnDeg: number; windingRatio: number } {
  let signedTurn = 0;
  let absTurn = 0;
  const minSegLen = 2 * invZoom;
  for (let i = 1; i < simplified.length - 1; i++) {
    const v1x = simplified[i].x - simplified[i - 1].x;
    const v1y = simplified[i].y - simplified[i - 1].y;
    const v2x = simplified[i + 1].x - simplified[i].x;
    const v2y = simplified[i + 1].y - simplified[i].y;
    const m1 = Math.hypot(v1x, v1y);
    const m2 = Math.hypot(v2x, v2y);
    if (m1 < minSegLen || m2 < minSegLen) continue;
    const cross = v1x * v2y - v1y * v2x;
    const dot = v1x * v2x + v1y * v2y;
    const ang = Math.atan2(cross, dot);
    signedTurn += ang;
    absTurn += Math.abs(ang);
  }
  return {
    absTurnDeg: (absTurn * 180) / Math.PI,
    windingRatio: absTurn > 1e-6 ? Math.abs(signedTurn) / absTurn : 0,
  };
}

function doesCandidateCrossTargetInterior(
  overlappingStrokes: Stroke[],
  erasedSet: Set<string>,
  meanX: number,
  meanY: number,
  ux: number,
  uy: number,
  candMinU: number,
  candMaxU: number,
  candMinV: number,
  candMaxV: number,
  invZoom: number,
  minCrossMargin = 4 * invZoom
): boolean {
  const crossMargin = minCrossMargin;
  const uPad = 6 * invZoom;

  for (const stroke of overlappingStrokes) {
    if (!erasedSet.has(stroke.id)) continue;
    const proj = getStrokeProjectedBounds(stroke, meanX, meanY, ux, uy);
    const fullCenterV = (proj.minV + proj.maxV) * 0.5;
    if (candMinV <= fullCenterV - crossMargin && candMaxV >= fullCenterV + crossMargin) {
      return true;
    }

    if (!stroke.shape && stroke.points.length >= 2) {
      let inBandSumV = 0;
      let inBandCount = 0;
      for (const p of stroke.points) {
        const dx = p.x - meanX;
        const dy = p.y - meanY;
        const u = dx * ux + dy * uy;
        if (u >= candMinU - uPad && u <= candMaxU + uPad) {
          const v = -dx * uy + dy * ux;
          if (v >= candMinV - uPad && v <= candMaxV + uPad) {
            inBandSumV += v;
            inBandCount++;
          }
        }
      }
      if (inBandCount > 0) {
        const avgInBandV = inBandSumV / inBandCount;
        if (candMinV <= avgInBandV - crossMargin && candMaxV >= avgInBandV + crossMargin) {
          return true;
        }
      }
    }
  }
  return false;
}

function isFigureEightStroke(
  sharpCorners: number,
  first: StrokePoint,
  last: StrokePoint,
  diag: number,
  foldRatio: number,
  majorAxis: { span: number; reversals: number },
  minorAxis: { span: number; reversals: number },
  invZoom = 1
): boolean {
  // Single compact/medium closed two-loop figure ("8"), not a zig-zag or dense scribble
  const domRev = Math.max(majorAxis.reversals, minorAxis.reversals);
  const subRev = Math.min(majorAxis.reversals, minorAxis.reversals);
  if (domRev < 3 || domRev > 4) return false;
  if (subRev < 2 || subRev > 4) return false;
  if (foldRatio < 2.0 || foldRatio > 4.6) return false;
  if (majorAxis.span <= 1e-3 || minorAxis.span / majorAxis.span < 0.45) return false;

  const startEndDist = Math.hypot(last.x - first.x, last.y - first.y);
  if (startEndDist > Math.max(24 * invZoom, diag * 0.42)) return false;

  return sharpCorners <= 1;
}

export function isScratchOutGesture(
  candidatePoints: StrokePoint[],
  existingStrokes: Stroke[],
  tool: PenTool = 'ballpoint',
  zoom = 1,
  sensitivity: ScratchOutSensitivity = 'balanced'
): ScratchOutResult {
  // Never erase existing notes when scrubbing back and forth with a highlighter
  if (tool === 'highlighter') {
    return { triggered: false, erasedIds: [] };
  }

  if (candidatePoints.length < 6 || existingStrokes.length === 0) {
    return { triggered: false, erasedIds: [] };
  }

  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? Math.max(0.25, Math.min(8, zoom)) : 1;
  const invZoom = 1 / safeZoom;

  const profile =
    sensitivity === 'strict'
      ? {
          foldScale: 1.12,
          allowRoundedZ: false,
          allowSingleStrokeSmoothWave: false,
          shortZigSpan: 72 * invZoom,
          longWaveSpan: 125 * invZoom,
          quickZFold: 2.4,
        }
      : sensitivity === 'sensitive'
        ? {
            foldScale: 0.9,
            allowRoundedZ: true,
            allowSingleStrokeSmoothWave: true,
            shortZigSpan: 38 * invZoom,
            longWaveSpan: 90 * invZoom,
            quickZFold: 1.9,
          }
        : {
            foldScale: 1.0,
            allowRoundedZ: true,
            allowSingleStrokeSmoothWave: true,
            shortZigSpan: 45 * invZoom,
            longWaveSpan: 105 * invZoom,
            quickZFold: 2.15,
          };

  // Steeply tilted pencil strokes (> 28 deg) are typically shading rather than scratch-out erasures
  if (tool === 'pencil') {
    let tiltSum = 0;
    for (const p of candidatePoints) {
      tiltSum += Math.hypot(p.tiltX, p.tiltY);
    }
    if (tiltSum / candidatePoints.length > 28) {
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
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      return { triggered: false, erasedIds: [] };
    }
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

  if (
    !Number.isFinite(pathLen) ||
    !Number.isFinite(diag) ||
    pathLen < 65 * invZoom ||
    diag < 16 * invZoom
  ) {
    return { triggered: false, erasedIds: [] };
  }

  // Must fold or oscillate noticeably rather than being a straight/gentle line
  const foldRatio = pathLen / diag;
  if (!Number.isFinite(foldRatio) || foldRatio < 1.15) {
    return { triggered: false, erasedIds: [] };
  }

  const avgSpeed = computeActiveScreenSpeed(candidatePoints, pathLen, safeZoom, invZoom);

  const simplified = resampleMinDist(candidatePoints, 5 * invZoom, invZoom);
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
  const majorAxis = analyzeAxis(majorProj, invZoom);
  const minorAxis = analyzeAxis(minorProj, invZoom);

  const sharpCorners = countSharpCorners(simplified, 120, invZoom);
  const zigZagCorners = countSharpCorners(simplified, 98, invZoom);

  // Reject progressive looped cursive (e.g. "ello") and smooth 2-loop emphasis circles
  // around a word while preserving dense 3+ loop spirals, wobbleLoops, and sharp back-and-forth scribbles.
  const { absTurnDeg, windingRatio } = computeWindingMetrics(simplified, invZoom);
  const isProgressiveLoopedCursive =
    majorAxis.reversals <= 1 && absTurnDeg >= 540 && windingRatio >= 0.78;
  const isDoubleCircleEmphasis =
    sharpCorners <= 1 &&
    windingRatio >= 0.8 &&
    absTurnDeg >= 620 &&
    absTurnDeg <= 980 &&
    foldRatio < 5.8 &&
    majorAxis.reversals >= 3 &&
    minorAxis.reversals >= 3;
  if (isProgressiveLoopedCursive || isDoubleCircleEmphasis) {
    return { triggered: false, erasedIds: [] };
  }

  if (
    isFigureEightStroke(
      sharpCorners,
      candidatePoints[0],
      candidatePoints[candidatePoints.length - 1],
      diag,
      foldRatio,
      majorAxis,
      minorAxis,
      invZoom
    )
  ) {
    return { triggered: false, erasedIds: [] };
  }

  // When a scribble is nearly square, PCA major/minor axes can swap on small endpoint noise.
  // Only promote minorAxis reversals when the stroke actually oscillates on majorAxis too
  // (or has dense sharp reversals), so unidirectional letters/symbols (M, W, 3, E, xi) don't swap.
  const isNearSquare = majorAxis.span > 1e-3 && minorAxis.span / majorAxis.span >= 0.65;
  const allowAxisSwap =
    isNearSquare &&
    (majorAxis.reversals >= 2 || (minorAxis.reversals >= 5 && sharpCorners >= 3));
  const primaryReversals = allowAxisSwap
    ? Math.max(majorAxis.reversals, minorAxis.reversals)
    : majorAxis.reversals;
  const secondaryReversals = allowAxisSwap
    ? Math.min(majorAxis.reversals, minorAxis.reversals)
    : minorAxis.reversals;

  // Reject progressive 2D looped cursive pairs (e.g. "ao", "oa", "oo", "aa", "cao") or over-closed
  // ovals ("o", "a") that oscillate in both axes side-by-side instead of sweeping back-and-forth
  // across the full stroke span.
  const primaryWideSwings = allowAxisSwap
    ? Math.max(majorAxis.wideSwings, minorAxis.wideSwings)
    : majorAxis.wideSwings;
  const minorToMajorRatio =
    majorAxis.span > 1e-3 ? minorAxis.span / majorAxis.span : 1;
  const isSmoothLoopedHandwriting =
    secondaryReversals >= 2 &&
    ((sharpCorners <= 4 && primaryWideSwings < 3 && primaryReversals <= 6) ||
      (sharpCorners <= 1 &&
        primaryReversals <= 4 &&
        (primaryWideSwings < 3 || minorToMajorRatio >= 0.52)));

  // Require stronger evidence for 3-reversal strokes so looped single letters (a, d, g, o, 8)
  // written directly on top of existing strokes don't trigger accidental erasure
  const isClassicScribble =
    !isSmoothLoopedHandwriting &&
    foldRatio >= 2.0 * profile.foldScale &&
    (primaryReversals >= 4 ||
      (primaryReversals === 3 &&
        (sharpCorners >= 2 ||
          secondaryReversals === 0 ||
          (primaryWideSwings >= 3 && foldRatio >= 2.5 * profile.foldScale))));

  // Quick 3-pass Z-scratch (-> <- ->) directly across a target (sharp corners or tight natural U-turns)
  const isQuickZScratch =
    !isClassicScribble &&
    !isSmoothLoopedHandwriting &&
    primaryReversals === 2 &&
    primaryWideSwings >= 2 &&
    ((sharpCorners >= 2 && foldRatio >= profile.quickZFold) ||
      (profile.allowRoundedZ &&
        primaryWideSwings >= 3 &&
        secondaryReversals === 0 &&
        foldRatio >= 2.35 * profile.foldScale &&
        minorToMajorRatio <= 0.35 &&
        windingRatio <= 0.45));

  // Short/medium sharp vertical zig-zags (\/\/\/ across a short word < 140px) have majorAxis.reversals <= 1
  // but strong minorAxis reversals + V-corners + high fold ratio (unlike smooth cursive "m" or looped "ao"/"oa").
  // Kept separate from isClassicScribble so it must also satisfy span-coverage & interior-crossing checks below.
  const isShortSharpZigZag =
    !isClassicScribble &&
    !isQuickZScratch &&
    majorAxis.reversals <= 1 &&
    minorAxis.reversals >= 4 &&
    minorAxis.span >= 18 * invZoom &&
    ((foldRatio >= 1.75 * profile.foldScale && sharpCorners >= 3) ||
      (foldRatio >= 1.55 * profile.foldScale &&
        zigZagCorners >= 3 &&
        majorAxis.span >= profile.shortZigSpan));

  const isCandidateLongWave =
    !isClassicScribble &&
    !isQuickZScratch &&
    !isShortSharpZigZag &&
    majorAxis.span >= profile.longWaveSpan &&
    minorAxis.span >= 22 * invZoom &&
    minorAxis.reversals >= 3 &&
    foldRatio >= 1.18 * profile.foldScale;

  if (!isClassicScribble && !isQuickZScratch && !isShortSharpZigZag && !isCandidateLongWave) {
    return { triggered: false, erasedIds: [] };
  }

  const DETECT_RADIUS = 8 * invZoom;
  const overlappingStrokes = existingStrokes.filter((stroke) => {
    const prePad = DETECT_RADIUS + getStrokeHalfWidth(stroke);
    const sb = stroke.bbox;
    if (
      sb.maxX < minX - prePad ||
      sb.minX > maxX + prePad ||
      sb.maxY < minY - prePad ||
      sb.minY > maxY + prePad
    ) {
      return false;
    }
    const tight = getTightStrokeBounds(stroke);
    if (
      tight.maxX < minX - DETECT_RADIUS ||
      tight.minX > maxX + DETECT_RADIUS ||
      tight.maxY < minY - DETECT_RADIUS ||
      tight.minY > maxY + DETECT_RADIUS
    ) {
      return false;
    }
    // Shapes have hollow interiors, so scratching a corner/edge has low area overlap; defer to hitTestStroke
    if (stroke.shape) {
      return true;
    }
    return computeOverlapCoverage(minX, minY, maxX, maxY, tight, invZoom) >= 0.28;
  });
  if (overlappingStrokes.length === 0) {
    return { triggered: false, erasedIds: [] };
  }

  const hitStep = Math.max(8 * invZoom, Math.min(14 * invZoom, pathLen / 160));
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

  // Writing normal letters/cursive on top of wide highlighter bands must not accidentally erase the highlight
  const hasNonHighlighterTarget = overlappingStrokes.some(
    (s) => erasedSet.has(s.id) && s.tool !== 'highlighter'
  );
  if (!hasNonHighlighterTarget && !isClassicScribble) {
    return { triggered: false, erasedIds: [] };
  }

  let candMinU = Infinity;
  let candMaxU = -Infinity;
  let candMinV = Infinity;
  let candMaxV = -Infinity;
  for (const p of candidatePoints) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    const u = dx * ux + dy * uy;
    const v = -dx * uy + dy * ux;
    if (u < candMinU) candMinU = u;
    if (u > candMaxU) candMaxU = u;
    if (v < candMinV) candMinV = v;
    if (v > candMaxV) candMaxV = v;
  }

  const hitSpanRatio =
    majorAxis.span > 1e-3 && Number.isFinite(minHitProj)
      ? (maxHitProj - minHitProj) / majorAxis.span
      : 0;
  const matchedRatio = matchedSamples / Math.max(1, hitSamples.length);

  const hasCenteredEnclosedTarget =
    (isClassicScribble || isQuickZScratch) &&
    Number.isFinite(minHitProj) &&
    candMaxU - candMinU > 1e-3 &&
    (() => {
      const hitCenterNorm = ((minHitProj + maxHitProj) * 0.5 - candMinU) / (candMaxU - candMinU);
      if (hitCenterNorm < 0.15 || hitCenterNorm > 0.85) return false;
      const pad = 2 * invZoom;
      const thinThresh = 6 * invZoom;
      for (const stroke of overlappingStrokes) {
        if (!erasedSet.has(stroke.id)) continue;
        const tight = getTightStrokeBounds(stroke);
        const sW = tight.maxX - tight.minX;
        const sH = tight.maxY - tight.minY;
        const interW = Math.max(0, Math.min(maxX + pad, tight.maxX) - Math.max(minX - pad, tight.minX));
        const interH = Math.max(0, Math.min(maxY + pad, tight.maxY) - Math.max(minY - pad, tight.minY));
        const covX = sW < thinThresh ? (interW > 0 ? 1 : 0) : interW / sW;
        const covY = sH < thinThresh ? (interH > 0 ? 1 : 0) : interH / sH;
        if (covX >= 0.8 && covY >= 0.5) return true;
      }
      return false;
    })();

  const crossesTargetInterior =
    !isClassicScribble &&
    doesCandidateCrossTargetInterior(
      overlappingStrokes,
      erasedSet,
      meanX,
      meanY,
      ux,
      uy,
      candMinU,
      candMaxU,
      candMinV,
      candMaxV,
      invZoom
    );

  if (isClassicScribble) {
    // Reject edge-grazes (e.g. a looped letter/word whose start or tail barely brushes a neighbor)
    if (hitSpanRatio < 0.25 && matchedRatio < 0.2 && !hasCenteredEnclosedTarget) {
      return { triggered: false, erasedIds: [] };
    }
  } else if (isQuickZScratch) {
    // Quick 3-pass Z-scratch must cut solidly across the target's interior or enclose a narrow character
    const confirmedZ =
      (crossesTargetInterior && hitSpanRatio >= 0.45 && matchedRatio >= 0.25 && matchedSamples >= 4) ||
      (hasCenteredEnclosedTarget && matchedSamples >= 3);
    if (!confirmedZ) {
      return { triggered: false, erasedIds: [] };
    }
  } else if (isShortSharpZigZag) {
    // A real short/medium zig-zag scratch-out (\/\/\/) cuts across the middle of the target,
    // unlike pointy handwriting letters (m, w, M, W, nh) grazing one side of a neighbor.
    if (!crossesTargetInterior || hitSpanRatio < 0.4 || matchedSamples < 4) {
      return { triggered: false, erasedIds: [] };
    }
  } else {
    if (erasedSet.size === 1) {
      if (!profile.allowSingleStrokeSmoothWave && sharpCorners < 2 && zigZagCorners < 3) {
        return { triggered: false, erasedIds: [] };
      }
      if (sharpCorners < 2 && zigZagCorners < 3) {
        const candVSpan = Math.max(1e-3, candMaxV - candMinV);
        const symmetricCross = doesCandidateCrossTargetInterior(
          overlappingStrokes,
          erasedSet,
          meanX,
          meanY,
          ux,
          uy,
          candMinU,
          candMaxU,
          candMinV,
          candMaxV,
          invZoom,
          Math.max(5 * invZoom, candVSpan * 0.38)
        );
        if (!symmetricCross) {
          return { triggered: false, erasedIds: [] };
        }
      }
    }
    const confirmedLongWave =
      crossesTargetInterior &&
      hitSpanRatio >= 0.35 &&
      ((erasedSet.size >= 3 &&
        (avgSpeed >= 300 ||
          (minorAxis.reversals >= 6 && minorAxis.span >= 30 * invZoom && foldRatio >= 1.35))) ||
        (erasedSet.size >= 2 &&
          (avgSpeed >= 380 ||
            (minorAxis.reversals >= 6 && minorAxis.span >= 28 * invZoom && avgSpeed >= 260))) ||
        (minorAxis.reversals >= 5 &&
          (avgSpeed >= 750 ||
            (minorAxis.span >= 28 * invZoom &&
              foldRatio >= 1.22 &&
              matchedSamples >= 5 &&
              (avgSpeed >= 150 || sharpCorners >= 3)))));
    if (!confirmedLongWave) {
      return { triggered: false, erasedIds: [] };
    }
  }

  // Band enclosure consistency (in PCA-oriented OBB frame): when a multi-stroke scratch-out
  // or dense scribble spans across a word/row, also erase untouched characters/strokes strictly
  // enclosed inside the hit-bounded scratch-out band without clipping neighbors or trailing punctuation.
  if (
    erasedSet.size >= 2 ||
    ((isClassicScribble || isQuickZScratch || isShortSharpZigZag) && foldRatio >= 2.2)
  ) {
    const pad = 2 * invZoom;
    const hitUMargin = Math.max(24 * invZoom, majorAxis.span * 0.12);
    const bandMinU = Number.isFinite(minHitProj)
      ? Math.max(candMinU, minHitProj - hitUMargin)
      : candMinU;
    const bandMaxU = Number.isFinite(maxHitProj)
      ? Math.min(candMaxU, maxHitProj + hitUMargin)
      : candMaxU;

    for (const stroke of overlappingStrokes) {
      if (erasedSet.has(stroke.id)) continue;
      const proj = getStrokeProjectedBounds(stroke, meanX, meanY, ux, uy);
      const sSpanU = Math.max(1e-3, proj.maxU - proj.minU);
      const sSpanV = Math.max(1e-3, proj.maxV - proj.minV);
      const encU =
        Math.max(0, Math.min(bandMaxU + pad, proj.maxU) - Math.max(bandMinU - pad, proj.minU)) /
        sSpanU;
      const encV =
        Math.max(0, Math.min(candMaxV + pad, proj.maxV) - Math.max(candMinV - pad, proj.minV)) /
        sSpanV;

      if (encU >= 0.75 && encV >= 0.75 && sSpanU <= majorAxis.span * 0.85) {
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
  const bbox: BBox = {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  };
  const includeBBox = (minX: number, minY: number, maxX: number, maxY: number) => {
    if (minX < bbox.minX) bbox.minX = minX;
    if (minY < bbox.minY) bbox.minY = minY;
    if (maxX > bbox.maxX) bbox.maxX = maxX;
    if (maxY > bbox.maxY) bbox.maxY = maxY;
  };

  const candidateStrokes = queryStrokesInRect(page.strokes, pMinX, pMinY, pMaxX, pMaxY);
  for (const stroke of candidateStrokes) {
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
        includeBBox(stroke.bbox.minX, stroke.bbox.minY, stroke.bbox.maxX, stroke.bbox.maxY);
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
      includeBBox(stroke.bbox.minX, stroke.bbox.minY, stroke.bbox.maxX, stroke.bbox.maxY);
    }
  }

  for (const tb of page.textBlocks) {
    const cx = tb.x + tb.width / 2;
    const cy = tb.y + tb.height / 2;
    if (pointInPolygon(cx, cy, polygon)) {
      textIds.push(tb.id);
      includeBBox(tb.x, tb.y, tb.x + tb.width, tb.y + tb.height);
    }
  }

  for (const ib of page.imageBlocks) {
    if (ib.locked) continue;
    const cx = ib.x + ib.width / 2;
    const cy = ib.y + ib.height / 2;
    if (pointInPolygon(cx, cy, polygon)) {
      imageIds.push(ib.id);
      includeBBox(ib.x, ib.y, ib.x + ib.width, ib.y + ib.height);
    }
  }

  if (strokeIds.length === 0 && textIds.length === 0 && imageIds.length === 0) {
    return null;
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
