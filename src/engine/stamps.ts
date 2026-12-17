import type { ShapeData, Stroke, StrokePoint } from '../types/note';
import { computeBBox, computeShapeBBox } from './strokeRenderer';

export type StampKind = 'oxy' | 'numberline' | 'oxyz' | 'unit-circle';

function makePoint(x: number, y: number): StrokePoint {
  return { x, y, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 };
}

function makeLineStroke(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  size = 1.8,
  arrow = false
): Stroke {
  const pts: StrokePoint[] = [makePoint(x1, y1), makePoint(x2, y2)];
  const shape: ShapeData = {
    kind: arrow ? 'arrow' : 'line',
    points: [
      { x: x1, y: y1 },
      { x: x2, y: y2 },
    ],
  };
  return {
    id: `stamp-${crypto.randomUUID()}`,
    tool: 'ballpoint',
    color,
    size,
    opacity: 1,
    points: pts,
    bbox: computeShapeBBox(shape, 10),
    shape,
    usePressure: false,
  };
}

function makeCircleStroke(
  cx: number,
  cy: number,
  r: number,
  color: string,
  size = 1.8
): Stroke {
  const pts: StrokePoint[] = [];
  const steps = 48;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push(makePoint(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
  }
  const shape: ShapeData = {
    kind: 'circle',
    points: [],
    cx,
    cy,
    rx: r,
    ry: r,
  };
  return {
    id: `stamp-${crypto.randomUUID()}`,
    tool: 'ballpoint',
    color,
    size,
    opacity: 1,
    points: pts,
    bbox: computeBBox(pts, 10),
    shape,
    usePressure: false,
  };
}

export function createStampStrokes(
  kind: StampKind,
  cx: number,
  cy: number,
  color = '#1e40af'
): Stroke[] {
  const strokes: Stroke[] = [];

  if (kind === 'oxy') {
    const span = 140;
    const step = 28;
    // X axis & Y axis with arrows
    strokes.push(makeLineStroke(cx - span, cy, cx + span, cy, color, 2, true));
    strokes.push(makeLineStroke(cx, cy + span, cx, cy - span, color, 2, true));
    // Ticks
    for (let d = -span + step; d <= span - step; d += step) {
      if (d === 0) continue;
      strokes.push(makeLineStroke(cx + d, cy - 4, cx + d, cy + 4, color, 1.3));
      strokes.push(makeLineStroke(cx - 4, cy + d, cx + 4, cy + d, color, 1.3));
    }
    return strokes;
  }

  if (kind === 'numberline') {
    const span = 175;
    const step = 35;
    strokes.push(makeLineStroke(cx - span, cy, cx + span, cy, color, 2, true));
    for (let d = -span + step; d <= span - step; d += step) {
      const h = d === 0 ? 9 : 5;
      strokes.push(makeLineStroke(cx + d, cy - h, cx + d, cy + h, color, d === 0 ? 2 : 1.4));
    }
    return strokes;
  }

  if (kind === 'oxyz') {
    // 3D isometric coordinate axes: Oz vertical, Oy right, Ox front-left
    strokes.push(makeLineStroke(cx, cy + 30, cx, cy - 130, color, 2, true));
    strokes.push(makeLineStroke(cx - 30, cy, cx + 135, cy, color, 2, true));
    strokes.push(makeLineStroke(cx + 22, cy - 22, cx - 98, cy + 98, color, 2, true));
    return strokes;
  }

  // unit-circle
  const radius = 92;
  const span = 132;
  strokes.push(makeLineStroke(cx - span, cy, cx + span, cy, color, 1.8, true));
  strokes.push(makeLineStroke(cx, cy + span, cx, cy - span, color, 1.8, true));
  strokes.push(makeCircleStroke(cx, cy, radius, color, 2));
  // 45-degree radial tick indicators
  const diag = radius * Math.SQRT1_2;
  strokes.push(makeLineStroke(cx - diag, cy - diag, cx - diag + 6, cy - diag + 6, color, 1.4));
  strokes.push(makeLineStroke(cx + diag, cy - diag, cx + diag - 6, cy - diag + 6, color, 1.4));
  strokes.push(makeLineStroke(cx - diag, cy + diag, cx - diag + 6, cy + diag - 6, color, 1.4));
  strokes.push(makeLineStroke(cx + diag, cy + diag, cx + diag - 6, cy + diag - 6, color, 1.4));
  return strokes;
}
