import type { CustomStamp, ShapeData, Stroke, StrokePoint } from '../types/note';
import { computeBBox, computeShapeBBox } from './strokeRenderer';

export const MAX_CUSTOM_STAMPS = 40;

export type StampKind =
  | 'oxy'
  | 'numberline'
  | 'oxyz'
  | 'unit-circle'
  | 'matrix-3x3'
  | 'binary-tree'
  | 'flowchart'
  | 'parabola'
  | 'sine-wave';

function makePoint(x: number, y: number): StrokePoint {
  return { x, y, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 };
}

function makeFreehandStroke(pts: StrokePoint[], color: string, size = 2): Stroke {
  return {
    id: `stamp-${crypto.randomUUID()}`,
    tool: 'ballpoint',
    color,
    size,
    opacity: 1,
    points: pts,
    bbox: computeBBox(pts, 10),
    usePressure: false,
  };
}

function makeRectStroke(x: number, y: number, w: number, h: number, color: string, size = 1.8): Stroke {
  const pts = [
    makePoint(x, y),
    makePoint(x + w, y),
    makePoint(x + w, y + h),
    makePoint(x, y + h),
    makePoint(x, y),
  ];
  const shape: ShapeData = {
    kind: 'rectangle',
    points: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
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

  if (kind === 'unit-circle') {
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

  if (kind === 'matrix-3x3') {
    const w = 156;
    const h = 132;
    const hook = 16;
    const xL = cx - w / 2;
    const xR = cx + w / 2;
    const yT = cy - h / 2;
    const yB = cy + h / 2;
    // Left bracket [
    strokes.push(makeLineStroke(xL + hook, yT, xL, yT, color, 2.2));
    strokes.push(makeLineStroke(xL, yT, xL, yB, color, 2.2));
    strokes.push(makeLineStroke(xL, yB, xL + hook, yB, color, 2.2));
    // Right bracket ]
    strokes.push(makeLineStroke(xR - hook, yT, xR, yT, color, 2.2));
    strokes.push(makeLineStroke(xR, yT, xR, yB, color, 2.2));
    strokes.push(makeLineStroke(xR, yB, xR - hook, yB, color, 2.2));
    // Subtle slot dots for 3x3 entries
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const px = xL + 30 + c * 48;
        const py = yT + 26 + r * 40;
        strokes.push(makeLineStroke(px - 2, py, px + 2, py, color, 1.6));
      }
    }
    return strokes;
  }

  if (kind === 'binary-tree') {
    const r = 18;
    const nodes = [
      { x: cx, y: cy - 82 },
      { x: cx - 76, y: cy - 6 },
      { x: cx + 76, y: cy - 6 },
      { x: cx - 114, y: cy + 72 },
      { x: cx - 38, y: cy + 72 },
      { x: cx + 38, y: cy + 72 },
      { x: cx + 114, y: cy + 72 },
    ];
    const edges: [number, number][] = [
      [0, 1],
      [0, 2],
      [1, 3],
      [1, 4],
      [2, 5],
      [2, 6],
    ];
    for (const n of nodes) {
      strokes.push(makeCircleStroke(n.x, n.y, r, color, 1.9));
    }
    for (const [u, v] of edges) {
      const a = nodes[u];
      const b = nodes[v];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      strokes.push(
        makeLineStroke(
          a.x + (dx / len) * r,
          a.y + (dy / len) * r,
          b.x - (dx / len) * r,
          b.y - (dy / len) * r,
          color,
          1.7
        )
      );
    }
    return strokes;
  }

  if (kind === 'flowchart') {
    // Start box -> Decision diamond -> Yes/No process boxes
    strokes.push(makeRectStroke(cx - 56, cy - 118, 112, 38, color, 1.8));
    strokes.push(makeLineStroke(cx, cy - 80, cx, cy - 48, color, 1.7, true));
    // Diamond
    const dTop = { x: cx, y: cy - 46 };
    const dRight = { x: cx + 56, y: cy };
    const dBottom = { x: cx, y: cy + 46 };
    const dLeft = { x: cx - 56, y: cy };
    strokes.push(makeLineStroke(dTop.x, dTop.y, dRight.x, dRight.y, color, 1.8));
    strokes.push(makeLineStroke(dRight.x, dRight.y, dBottom.x, dBottom.y, color, 1.8));
    strokes.push(makeLineStroke(dBottom.x, dBottom.y, dLeft.x, dLeft.y, color, 1.8));
    strokes.push(makeLineStroke(dLeft.x, dLeft.y, dTop.x, dTop.y, color, 1.8));
    // Bottom branch & right branch
    strokes.push(makeLineStroke(cx, cy + 46, cx, cy + 82, color, 1.7, true));
    strokes.push(makeRectStroke(cx - 56, cy + 84, 112, 38, color, 1.8));
    strokes.push(makeLineStroke(cx + 56, cy, cx + 104, cy, color, 1.7, true));
    strokes.push(makeRectStroke(cx + 106, cy - 19, 88, 38, color, 1.8));
    return strokes;
  }

  if (kind === 'parabola') {
    const span = 140;
    strokes.push(makeLineStroke(cx - span, cy + 40, cx + span, cy + 40, color, 1.6, true));
    strokes.push(makeLineStroke(cx, cy + 95, cx, cy - 115, color, 1.6, true));
    const pts: StrokePoint[] = [];
    const halfW = 105;
    for (let i = -24; i <= 24; i++) {
      const u = i / 24;
      const x = cx + u * halfW;
      const y = cy + 40 - u * u * 130;
      pts.push(makePoint(x, y));
    }
    strokes.push(makeFreehandStroke(pts, color, 2.2));
    return strokes;
  }

  // sine-wave: y = sin(x) over [-2pi, 2pi]
  const span = 160;
  strokes.push(makeLineStroke(cx - span, cy, cx + span, cy, color, 1.6, true));
  strokes.push(makeLineStroke(cx, cy + 88, cx, cy - 88, color, 1.6, true));
  const wavePts: StrokePoint[] = [];
  const amp = 56;
  const halfSpan = 144;
  for (let i = 0; i <= 72; i++) {
    const t = -Math.PI * 2 + (i / 72) * Math.PI * 4;
    const x = cx + (t / (Math.PI * 2)) * halfSpan;
    const y = cy - Math.sin(t) * amp;
    wavePts.push(makePoint(x, y));
  }
  strokes.push(makeFreehandStroke(wavePts, color, 2.2));
  return strokes;
}

function translateStroke(stroke: Stroke, dx: number, dy: number, newId: string): Stroke {
  const points = stroke.points.map((pt) => ({ ...pt, x: pt.x + dx, y: pt.y + dy }));
  const shape = stroke.shape
    ? {
        ...stroke.shape,
        points: stroke.shape.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })),
        cx: stroke.shape.cx !== undefined ? stroke.shape.cx + dx : undefined,
        cy: stroke.shape.cy !== undefined ? stroke.shape.cy + dy : undefined,
      }
    : undefined;
  const bbox = {
    minX: stroke.bbox.minX + dx,
    minY: stroke.bbox.minY + dy,
    maxX: stroke.bbox.maxX + dx,
    maxY: stroke.bbox.maxY + dy,
  };
  return {
    id: newId,
    tool: stroke.tool,
    color: stroke.color,
    size: stroke.size,
    opacity: stroke.opacity,
    points,
    bbox,
    shape,
    usePressure: stroke.usePressure,
  };
}

/**
 * Normalizes a set of selected strokes around (0, 0) center into a reusable CustomStamp.
 * Strips audio-sync metadata so stamped copies stay decoupled from past recordings.
 */
export function createCustomStampFromStrokes(
  strokes: Stroke[],
  name: string
): CustomStamp | null {
  if (strokes.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    if (s.bbox.minX < minX) minX = s.bbox.minX;
    if (s.bbox.minY < minY) minY = s.bbox.minY;
    if (s.bbox.maxX > maxX) maxX = s.bbox.maxX;
    if (s.bbox.maxY > maxY) maxY = s.bbox.maxY;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const width = Math.max(16, maxX - minX);
  const height = Math.max(16, maxY - minY);

  const normalizedStrokes = strokes.map((s, idx) =>
    translateStroke(s, -cx, -cy, `tpl-${idx}`)
  );

  return {
    id: `cstamp-${crypto.randomUUID()}`,
    name: name.trim() || 'Stamp',
    width,
    height,
    strokes: normalizedStrokes,
    createdAt: Date.now(),
  };
}

/**
 * Instantiates a CustomStamp centered at (cx, cy) with fresh stroke IDs.
 */
export function instantiateCustomStampStrokes(
  stamp: CustomStamp,
  cx: number,
  cy: number
): Stroke[] {
  return stamp.strokes.map((s) => translateStroke(s, cx, cy, `stamp-${crypto.randomUUID()}`));
}

export interface CustomStampSvgPath {
  d: string;
  color: string;
  strokeWidth: number;
  opacity: number;
}

/**
 * Builds lightweight SVG path data in viewBox [0, width] x [0, height] for preview thumbnails.
 */
export function buildCustomStampSvgPaths(stamp: CustomStamp): CustomStampSvgPath[] {
  const halfW = stamp.width / 2;
  const halfH = stamp.height / 2;
  const out: CustomStampSvgPath[] = [];

  for (const s of stamp.strokes) {
    if (s.points.length === 0) continue;
    const step = s.points.length > 64 ? Math.ceil(s.points.length / 64) : 1;
    let d = '';
    for (let i = 0; i < s.points.length; i += step) {
      const pt = s.points[i];
      const x = (pt.x + halfW).toFixed(1);
      const y = (pt.y + halfH).toFixed(1);
      d += i === 0 ? `M${x} ${y}` : `L${x} ${y}`;
    }
    const last = s.points[s.points.length - 1];
    if (s.points.length > 1 && (s.points.length - 1) % step !== 0) {
      d += `L${(last.x + halfW).toFixed(1)} ${(last.y + halfH).toFixed(1)}`;
    }
    if (s.points.length === 1) {
      d += `L${(last.x + halfW + 0.5).toFixed(1)} ${(last.y + halfH + 0.5).toFixed(1)}`;
    }
    out.push({
      d,
      color: s.color,
      strokeWidth: Math.max(1.5, s.size),
      opacity: s.opacity,
    });
  }

  return out;
}
