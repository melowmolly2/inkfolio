import type { ShapeData, ShapePresetKind } from '../types/note';

export interface Point2D {
  x: number;
  y: number;
}

export interface ShapeBuildOptions {
  constrain?: boolean;
  fromCenter?: boolean;
  dashed?: boolean;
  filled?: boolean;
}

export function isClosedShapeKind(kind: ShapeData['kind']): boolean {
  return (
    kind === 'circle' ||
    kind === 'ellipse' ||
    kind === 'rectangle' ||
    kind === 'triangle' ||
    kind === 'diamond' ||
    kind === 'polygon'
  );
}

/**
 * Snaps the endpoint of a segment to the nearest angle increment (default 15°), preserving length.
 */
export function snapLineEndpoint(
  start: Point2D,
  end: Point2D,
  stepRad = Math.PI / 12
): Point2D {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-4) return { x: start.x, y: start.y };
  const angle = Math.atan2(dy, dx);
  const snapped = Math.round(angle / stepRad) * stepRad;
  return {
    x: start.x + Math.cos(snapped) * dist,
    y: start.y + Math.sin(snapped) * dist,
  };
}

function buildRoundedRectPoints(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): Point2D[] {
  const w = Math.max(2, maxX - minX);
  const h = Math.max(2, maxY - minY);
  const r = Math.min(w, h) * 0.18;
  const pts: Point2D[] = [];
  const stepsPerCorner = 5;
  const corners = [
    { cx: maxX - r, cy: minY + r, startAngle: -Math.PI / 2 },
    { cx: maxX - r, cy: maxY - r, startAngle: 0 },
    { cx: minX + r, cy: maxY - r, startAngle: Math.PI / 2 },
    { cx: minX + r, cy: minY + r, startAngle: Math.PI },
  ];
  for (const c of corners) {
    for (let i = 0; i <= stepsPerCorner; i++) {
      const a = c.startAngle + (Math.PI / 2) * (i / stepsPerCorner);
      pts.push({ x: c.cx + Math.cos(a) * r, y: c.cy + Math.sin(a) * r });
    }
  }
  return pts;
}

function buildStarPoints(cx: number, cy: number, rx: number, ry: number): Point2D[] {
  const pts: Point2D[] = [];
  const innerRatio = 0.42;
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const scale = i % 2 === 0 ? 1 : innerRatio;
    pts.push({
      x: cx + Math.cos(angle) * rx * scale,
      y: cy + Math.sin(angle) * ry * scale,
    });
  }
  return pts;
}

export function buildShapeFromDrag(
  preset: ShapePresetKind,
  start: Point2D,
  end: Point2D,
  opts: ShapeBuildOptions = {}
): ShapeData {
  const { constrain = false, fromCenter = false, dashed = false, filled = false } = opts;

  const finalize = (shape: ShapeData): ShapeData => {
    const out: ShapeData = { ...shape };
    if (dashed) out.dashed = true;
    if (filled && isClosedShapeKind(shape.kind)) out.fillOpacity = 0.14;
    return out;
  };

  if (preset === 'line' || preset === 'arrow' || preset === 'doubleArrow') {
    const pEnd = constrain ? snapLineEndpoint(start, end) : { x: end.x, y: end.y };
    const pStart = fromCenter
      ? { x: start.x - (pEnd.x - start.x), y: start.y - (pEnd.y - start.y) }
      : { x: start.x, y: start.y };
    return finalize({
      kind: preset,
      points: [pStart, pEnd],
    });
  }

  let minX: number;
  let maxX: number;
  let minY: number;
  let maxY: number;

  if (fromCenter) {
    let halfW = Math.max(4, Math.abs(end.x - start.x));
    let halfH = Math.max(4, Math.abs(end.y - start.y));
    if (constrain || preset === 'circle') {
      const r = Math.max(halfW, halfH);
      halfW = r;
      halfH = r;
    }
    minX = start.x - halfW;
    maxX = start.x + halfW;
    minY = start.y - halfH;
    maxY = start.y + halfH;
  } else {
    const rawDx = end.x - start.x;
    const rawDy = end.y - start.y;
    let dx = rawDx;
    let dy = rawDy;
    if (constrain || preset === 'circle') {
      const side = Math.max(8, Math.max(Math.abs(rawDx), Math.abs(rawDy)));
      dx = (rawDx < 0 ? -1 : 1) * side;
      dy = (rawDy < 0 ? -1 : 1) * side;
    }
    minX = Math.min(start.x, start.x + dx);
    maxX = Math.max(start.x, start.x + dx);
    minY = Math.min(start.y, start.y + dy);
    maxY = Math.max(start.y, start.y + dy);
    if (maxX - minX < 8) maxX = minX + 8;
    if (maxY - minY < 8) maxY = minY + 8;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rx = Math.max(4, (maxX - minX) / 2);
  const ry = Math.max(4, (maxY - minY) / 2);

  switch (preset) {
    case 'circle': {
      const r = Math.max(rx, ry);
      return finalize({ kind: 'circle', points: [], cx, cy, rx: r, ry: r });
    }
    case 'ellipse':
      return finalize({ kind: 'ellipse', points: [], cx, cy, rx, ry });
    case 'rectangle':
      return finalize({
        kind: 'rectangle',
        points: [
          { x: minX, y: minY },
          { x: maxX, y: minY },
          { x: maxX, y: maxY },
          { x: minX, y: maxY },
        ],
      });
    case 'roundedRect':
      return finalize({
        kind: 'polygon',
        points: buildRoundedRectPoints(minX, minY, maxX, maxY),
      });
    case 'triangle':
      return finalize({
        kind: 'triangle',
        points: [
          { x: cx, y: minY },
          { x: maxX, y: maxY },
          { x: minX, y: maxY },
        ],
      });
    case 'rightTriangle':
      return finalize({
        kind: 'triangle',
        points: [
          { x: minX, y: minY },
          { x: maxX, y: maxY },
          { x: minX, y: maxY },
        ],
      });
    case 'diamond':
      return finalize({
        kind: 'diamond',
        points: [
          { x: cx, y: minY },
          { x: maxX, y: cy },
          { x: cx, y: maxY },
          { x: minX, y: cy },
        ],
      });
    case 'star':
      return finalize({
        kind: 'polygon',
        points: buildStarPoints(cx, cy, rx, ry),
      });
  }
}
