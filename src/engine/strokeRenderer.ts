import getStroke from 'perfect-freehand';
import type { BBox, PenTool, ShapeData, Stroke, StrokePoint } from '../types/note';
import { isClosedShapeKind } from './shapeBuilder';
import { adaptInkColor, getHighlighterComposite } from './smartColor';
import {
  PENCIL_SHADING_TILT_START_DEG,
  computeCalligraphyNibFactor,
  computePencilTiltShading,
  computeTiltMagnitude,
  hasStylusTiltOrTwist,
} from './stylusDynamics';

export function computeBBox(points: { x: number; y: number }[], padding = 8): BBox {
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX: minX - padding,
    minY: minY - padding,
    maxX: maxX + padding,
    maxY: maxY + padding,
  };
}

export function computeShapeBBox(shape: ShapeData, padding = 10): BBox {
  if (shape.kind === 'circle' || shape.kind === 'ellipse') {
    const cx = shape.cx ?? 0;
    const cy = shape.cy ?? 0;
    const rx = shape.rx ?? 10;
    const ry = shape.ry ?? rx;
    const rot = shape.rotation ?? 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const halfW = rot !== 0 ? Math.hypot(rx * cos, ry * sin) : rx;
    const halfH = rot !== 0 ? Math.hypot(rx * sin, ry * cos) : ry;
    return {
      minX: cx - halfW - padding,
      minY: cy - halfH - padding,
      maxX: cx + halfW + padding,
      maxY: cy + halfH + padding,
    };
  }
  return computeBBox(shape.points, padding);
}

export function getSvgPathFromStrokeOutline(outline: number[][]): string {
  if (outline.length === 0) return '';
  const d: string[] = [];
  const [firstX, firstY] = outline[0];
  d.push(`M ${firstX.toFixed(2)} ${firstY.toFixed(2)}`);

  for (let i = 0; i < outline.length; i++) {
    const [x0, y0] = outline[i];
    const [x1, y1] = outline[(i + 1) % outline.length];
    const mx = ((x0 + x1) / 2).toFixed(2);
    const my = ((y0 + y1) / 2).toFixed(2);
    d.push(`Q ${x0.toFixed(2)} ${y0.toFixed(2)} ${mx} ${my}`);
  }
  d.push('Z');
  return d.join(' ');
}

function getStrokeOutlinePoints(
  points: StrokePoint[],
  tool: PenTool,
  size: number,
  usePressure = true
): number[][] {
  if (points.length === 0) return [];

  const hasRealPressure =
    usePressure && points.some((p) => p.pressure > 0 && Math.abs(p.pressure - 0.5) > 0.02);
  const hasRealTilt = hasStylusTiltOrTwist(points);

  let maxPencilWidthFactor = 1;
  let pencilHasTiltShading = false;
  if (tool === 'pencil' && hasRealTilt) {
    for (const p of points) {
      const m = computePencilTiltShading(p, size);
      if (m.widthFactor > maxPencilWidthFactor) maxPencilWidthFactor = m.widthFactor;
      if (m.shadeRatio > 0.02) pencilHasTiltShading = true;
    }
  }

  const input = points.map((p, idx) => {
    const basePressure = usePressure ? p.pressure : 0.5;
    if (tool === 'pencil' && pencilHasTiltShading) {
      // Modulate per-point radius dynamically with tilt shading while preserving pressure feel
      const m = computePencilTiltShading(p, size);
      const normWidth = m.widthFactor / maxPencilWidthFactor;
      const modulated = Math.max(0.12, Math.min(1, (0.35 + 0.65 * basePressure) * normWidth));
      return [p.x + m.shadeOffsetX, p.y + m.shadeOffsetY, modulated];
    }
    if (tool === 'fountain' && usePressure) {
      const nib = computeCalligraphyNibFactor(points[idx - 1], p, points[idx + 1]);
      // Combine real/default pressure with calligraphic chisel-nib cross-section
      const pWeight = hasRealPressure ? 0.45 + 0.55 * basePressure : 0.85;
      const modulated = Math.max(0.14, Math.min(1, pWeight * nib.widthFactor));
      return [p.x, p.y, modulated];
    }
    return [p.x, p.y, basePressure];
  });

  if (!usePressure && !pencilHasTiltShading) {
    return getStroke(input, {
      size: tool === 'highlighter' ? size * 3.1 : tool === 'fountain' ? size * 1.05 : size,
      thinning: 0,
      smoothing: 0.55,
      streamline: 0.3,
      simulatePressure: false,
      last: true,
      start: { taper: 0, cap: tool !== 'highlighter' },
      end: { taper: 0, cap: tool !== 'highlighter' },
    });
  }

  switch (tool) {
    case 'fountain':
      return getStroke(input, {
        size: size * 1.25,
        thinning: 0.78,
        smoothing: 0.62,
        streamline: 0.36,
        easing: (t) => t,
        // Disable velocity pressure simulation because input already carries nib-angle dynamics
        simulatePressure: false,
        last: true,
        start: { taper: 10, cap: true },
        end: { taper: 14, cap: true },
      });
    case 'pencil':
      return getStroke(input, {
        size: size * maxPencilWidthFactor,
        thinning: pencilHasTiltShading ? 0.68 : 0.25,
        smoothing: 0.45,
        streamline: 0.22,
        simulatePressure: !hasRealPressure && !pencilHasTiltShading,
        last: true,
        start: { taper: 4, cap: true },
        end: { taper: 4, cap: true },
      });
    case 'highlighter':
      return getStroke(input, {
        size: size * 3.1,
        thinning: 0,
        smoothing: 0.6,
        streamline: 0.45,
        simulatePressure: false,
        last: true,
        start: { taper: 0, cap: false },
        end: { taper: 0, cap: false },
      });
    case 'ballpoint':
    default:
      return getStroke(input, {
        size,
        thinning: 0.35,
        smoothing: 0.55,
        streamline: 0.28,
        simulatePressure: !hasRealPressure,
        last: true,
        start: { taper: 3, cap: true },
        end: { taper: 3, cap: true },
      });
  }
}

export function buildStrokeOutline(stroke: Stroke): number[][] {
  return getStrokeOutlinePoints(
    stroke.points,
    stroke.tool,
    stroke.size,
    stroke.usePressure ?? true
  );
}

export function renderShape(
  ctx: CanvasRenderingContext2D,
  shape: ShapeData,
  color: string,
  size: number,
  opacity: number,
  tool: PenTool,
  darkMode: boolean
): void {
  const adaptedColor = tool === 'highlighter' ? color : adaptInkColor(color, darkMode);
  ctx.save();
  ctx.strokeStyle = adaptedColor;
  ctx.fillStyle = adaptedColor;
  ctx.lineWidth = tool === 'highlighter' ? size * 2.6 : Math.max(1.2, size * 0.72);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const strokeAlpha = tool === 'highlighter' ? Math.min(opacity, 0.38) : opacity;
  if (tool === 'highlighter') {
    ctx.globalCompositeOperation = getHighlighterComposite(darkMode);
  }
  const hasDash = Boolean(shape.dashed);
  const dashPattern = hasDash
    ? [Math.max(5, ctx.lineWidth * 3), Math.max(4, ctx.lineWidth * 2.2)]
    : [];

  if (shape.kind === 'circle' || shape.kind === 'ellipse') {
    const cx = shape.cx ?? 0;
    const cy = shape.cy ?? 0;
    const rx = Math.max(2, shape.rx ?? 10);
    const ry = Math.max(2, shape.ry ?? rx);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, shape.rotation ?? 0, 0, Math.PI * 2);
    if (shape.fillOpacity && shape.fillOpacity > 0) {
      ctx.globalAlpha = shape.fillOpacity;
      ctx.fill();
    }
    ctx.globalAlpha = strokeAlpha;
    if (hasDash) ctx.setLineDash(dashPattern);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const pts = shape.points;
  if (pts.length < 2) {
    ctx.restore();
    return;
  }

  const closed = isClosedShapeKind(shape.kind);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  if (closed) {
    ctx.closePath();
    if (shape.fillOpacity && shape.fillOpacity > 0) {
      ctx.globalAlpha = shape.fillOpacity;
      ctx.fill();
    }
  }
  ctx.globalAlpha = strokeAlpha;
  if (hasDash) ctx.setLineDash(dashPattern);
  ctx.stroke();

  if (shape.kind === 'arrow' || shape.kind === 'doubleArrow') {
    ctx.setLineDash([]);
    const headLen = Math.max(11, ctx.lineWidth * 4.2);
    const spread = Math.PI / 6.5;
    const drawHead = (fromPt: { x: number; y: number }, tipPt: { x: number; y: number }) => {
      const angle = Math.atan2(tipPt.y - fromPt.y, tipPt.x - fromPt.x);
      ctx.beginPath();
      ctx.moveTo(tipPt.x, tipPt.y);
      ctx.lineTo(
        tipPt.x - headLen * Math.cos(angle - spread),
        tipPt.y - headLen * Math.sin(angle - spread)
      );
      ctx.moveTo(tipPt.x, tipPt.y);
      ctx.lineTo(
        tipPt.x - headLen * Math.cos(angle + spread),
        tipPt.y - headLen * Math.sin(angle + spread)
      );
      ctx.stroke();
    };
    drawHead(pts[pts.length - 2], pts[pts.length - 1]);
    if (shape.kind === 'doubleArrow') {
      drawHead(pts[1], pts[0]);
    }
  }

  ctx.restore();
}

interface CachedStrokeRender {
  outline: number[][];
  path: Path2D | null;
  avgTilt: number;
}

const strokeRenderCache = new WeakMap<Stroke, CachedStrokeRender>();

function getCachedStrokeRender(stroke: Stroke): CachedStrokeRender {
  const cached = strokeRenderCache.get(stroke);
  if (cached) return cached;

  const outline = buildStrokeOutline(stroke);
  let avgTilt = 0;
  if (stroke.tool === 'pencil' && stroke.points.length > 0) {
    for (const p of stroke.points) {
      avgTilt += computeTiltMagnitude(p.tiltX, p.tiltY);
    }
    avgTilt = avgTilt / stroke.points.length;
  }

  let path: Path2D | null = null;
  if (outline.length > 0 && typeof Path2D !== 'undefined') {
    const p2d = new Path2D();
    const [fx, fy] = outline[0];
    p2d.moveTo(fx, fy);
    for (let i = 0; i < outline.length; i++) {
      const [x0, y0] = outline[i];
      const [x1, y1] = outline[(i + 1) % outline.length];
      p2d.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    p2d.closePath();
    path = p2d;
  }

  const entry: CachedStrokeRender = { outline, path, avgTilt };
  if (stroke.id !== 'preview') {
    strokeRenderCache.set(stroke, entry);
  }
  return entry;
}

export function renderStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  darkMode: boolean
): void {
  if (stroke.shape) {
    renderShape(ctx, stroke.shape, stroke.color, stroke.size, stroke.opacity, stroke.tool, darkMode);
    return;
  }

  if (stroke.points.length === 0) return;

  const cached = getCachedStrokeRender(stroke);
  if (cached.outline.length === 0) return;

  const adapted = stroke.tool === 'highlighter' ? stroke.color : adaptInkColor(stroke.color, darkMode);
  ctx.save();

  if (stroke.tool === 'highlighter') {
    ctx.globalCompositeOperation = getHighlighterComposite(darkMode);
    ctx.globalAlpha = darkMode ? 0.34 : 0.42;
  } else if (stroke.tool === 'pencil') {
    const shade = computePencilTiltShading({ tiltX: cached.avgTilt, tiltY: 0 }, stroke.size);
    ctx.globalAlpha = stroke.opacity * shade.opacityFactor;
  } else {
    ctx.globalAlpha = stroke.opacity;
  }

  ctx.fillStyle = adapted;
  if (cached.path) {
    ctx.fill(cached.path);
  } else {
    ctx.beginPath();
    const [fx, fy] = cached.outline[0];
    ctx.moveTo(fx, fy);
    for (let i = 0; i < cached.outline.length; i++) {
      const [x0, y0] = cached.outline[i];
      const [x1, y1] = cached.outline[(i + 1) % cached.outline.length];
      ctx.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    ctx.closePath();
    ctx.fill();
  }

  // Deterministic paper-tooth graphite grain overlay for pencil strokes (wider & richer when tilted)
  if (stroke.tool === 'pencil' && stroke.points.length > 3) {
    const isShading = cached.avgTilt >= PENCIL_SHADING_TILT_START_DEG;
    ctx.globalAlpha = ctx.globalAlpha * (isShading ? 0.42 : 0.32);
    ctx.fillStyle = darkMode ? '#1a1c21' : '#ffffff';
    const step = isShading ? 2 : 3;
    for (let i = 1; i < stroke.points.length; i += step) {
      const pt = stroke.points[i];
      if (!isShading) {
        ctx.fillRect(pt.x - 0.6, pt.y - 0.6, 1.1, 1.1);
      } else {
        const m = computePencilTiltShading(pt, stroke.size);
        const spread = Math.max(1.2, stroke.size * m.widthFactor * 0.42);
        // Deterministic pseudo-random offsets from point index so shading grain never flickers
        const h1 = Math.sin(i * 12.9898 + pt.x * 0.13) * 43758.5453;
        const h2 = Math.sin(i * 78.233 + pt.y * 0.17) * 43758.5453;
        const ox = ((h1 - Math.floor(h1)) - 0.5) * 2 * spread;
        const oy = ((h2 - Math.floor(h2)) - 0.5) * 2 * spread;
        ctx.fillRect(pt.x + m.shadeOffsetX + ox, pt.y + m.shadeOffsetY + oy, 1.3, 1.3);
        ctx.fillRect(pt.x + m.shadeOffsetX - ox * 0.6, pt.y + m.shadeOffsetY - oy * 0.6, 1.1, 1.1);
      }
    }
  }

  ctx.restore();
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
}

function distancePointToEllipseBoundary(rx: number, ry: number, lx: number, ly: number): number {
  let a = rx;
  let b = ry;
  let px = Math.abs(lx);
  let py = Math.abs(ly);
  if (b > a) {
    a = ry;
    b = rx;
    px = Math.abs(ly);
    py = Math.abs(lx);
  }
  if (py === 0) {
    const denom = a * a - b * b;
    if (denom > 1e-9 && px < denom / a) {
      const x0 = (a * a * px) / denom;
      const y0 = b * Math.sqrt(Math.max(0, 1 - (x0 / a) * (x0 / a)));
      return Math.hypot(x0 - px, y0);
    }
    return Math.abs(px - a);
  }
  if (px === 0) {
    return Math.abs(py - b);
  }

  const z0 = px / a;
  const z1 = py / b;
  const g = z0 * z0 + z1 * z1 - 1;
  if (Math.abs(g) < 1e-9) return 0;

  const r0 = (a / b) * (a / b);
  const t0 = r0 * z0;
  let s0 = z1 - 1;
  let s1 = g < 0 ? 0 : Math.hypot(t0, z1) - 1;
  let s = 0;
  for (let i = 0; i < 24; i++) {
    s = 0.5 * (s0 + s1);
    const n0 = t0 / (s + r0);
    const n1 = z1 / (s + 1);
    const val = n0 * n0 + n1 * n1 - 1;
    if (val > 0) {
      s0 = s;
    } else if (val < 0) {
      s1 = s;
    } else {
      break;
    }
  }
  const x0 = (r0 * px) / (s + r0);
  const y0 = py / (s + 1);
  return Math.hypot(x0 - px, y0 - py);
}

export function hitTestStroke(stroke: Stroke, x: number, y: number, radius = 10): boolean {
  const pad = radius + stroke.size * (stroke.tool === 'highlighter' ? 1.55 : 0.6);
  const b = stroke.bbox;
  if (x < b.minX - pad || x > b.maxX + pad || y < b.minY - pad || y > b.maxY + pad) {
    return false;
  }

  const rSq = pad * pad;

  if (stroke.shape) {
    const s = stroke.shape;
    if (s.kind === 'circle' || s.kind === 'ellipse') {
      const cx = s.cx ?? 0;
      const cy = s.cy ?? 0;
      const rx = Math.max(1, s.rx ?? 1);
      const ry = Math.max(1, s.ry ?? rx);
      const dx = x - cx;
      const dy = y - cy;
      const rot = s.rotation ?? 0;
      const cos = rot !== 0 ? Math.cos(-rot) : 1;
      const sin = rot !== 0 ? Math.sin(-rot) : 0;
      const lx = dx * cos - dy * sin;
      const ly = dx * sin + dy * cos;
      const norm = Math.hypot(lx / rx, ly / ry);
      if (s.fillOpacity && s.fillOpacity > 0 && norm <= 1) return true;
      return distancePointToEllipseBoundary(rx, ry, lx, ly) <= pad;
    }
    const pts = s.points;
    const closed = isClosedShapeKind(s.kind);
    const count = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < count; i++) {
      const a = pts[i];
      const bPt = pts[(i + 1) % pts.length];
      if (pointToSegmentDistSq(x, y, a.x, a.y, bPt.x, bPt.y) <= rSq) {
        return true;
      }
    }
    if (closed && s.fillOpacity && s.fillOpacity > 0 && pts.length >= 3) {
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i].x;
        const yi = pts[i].y;
        const xj = pts[j].x;
        const yj = pts[j].y;
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi) {
          inside = !inside;
        }
      }
      if (inside) return true;
    }
    if ((s.kind === 'arrow' || s.kind === 'doubleArrow') && pts.length >= 2) {
      const sw = stroke.tool === 'highlighter' ? stroke.size * 2.6 : Math.max(1.2, stroke.size * 0.72);
      const headLen = Math.max(11, sw * 4.2);
      const spread = Math.PI / 6.5;
      const hitHead = (p1: { x: number; y: number }, p2: { x: number; y: number }) => {
        const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
        const w1x = p2.x - headLen * Math.cos(angle - spread);
        const w1y = p2.y - headLen * Math.sin(angle - spread);
        const w2x = p2.x - headLen * Math.cos(angle + spread);
        const w2y = p2.y - headLen * Math.sin(angle + spread);
        return (
          pointToSegmentDistSq(x, y, p2.x, p2.y, w1x, w1y) <= rSq ||
          pointToSegmentDistSq(x, y, p2.x, p2.y, w2x, w2y) <= rSq
        );
      };
      if (hitHead(pts[pts.length - 2], pts[pts.length - 1])) return true;
      if (s.kind === 'doubleArrow' && hitHead(pts[1], pts[0])) return true;
    }
    return false;
  }

  const pts = stroke.points;
  if (pts.length === 1) {
    const dx = x - pts[0].x;
    const dy = y - pts[0].y;
    return dx * dx + dy * dy <= rSq;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    if (pointToSegmentDistSq(x, y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y) <= rSq) {
      return true;
    }
  }
  return false;
}

/**
 * Splits a freehand stroke (or straight ruler line shape) around eraser contact points,
 * returning surviving sub-strokes, `[]` if erased completely, or `null` if untouched.
 */
export function splitStrokeByEraser(
  stroke: Stroke,
  eraserPoints: { x: number; y: number }[],
  radius = 10
): Stroke[] | null {
  if (eraserPoints.length === 0) return null;

  const halfWidth = stroke.tool === 'highlighter' ? stroke.size * 1.55 : stroke.size * 0.5;
  const pad = radius + halfWidth;
  let eMinX = Infinity;
  let eMinY = Infinity;
  let eMaxX = -Infinity;
  let eMaxY = -Infinity;
  for (const ep of eraserPoints) {
    if (ep.x < eMinX) eMinX = ep.x;
    if (ep.y < eMinY) eMinY = ep.y;
    if (ep.x > eMaxX) eMaxX = ep.x;
    if (ep.y > eMaxY) eMaxY = ep.y;
  }

  const b = stroke.bbox;
  if (
    b.maxX < eMinX - pad ||
    b.minX > eMaxX + pad ||
    b.maxY < eMinY - pad ||
    b.minY > eMaxY + pad
  ) {
    return null;
  }

  if (stroke.shape) {
    if (stroke.shape.kind === 'line' && stroke.shape.points.length >= 2) {
      const p1 = stroke.shape.points[0];
      const p2 = stroke.shape.points[stroke.shape.points.length - 1];
      const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const steps = Math.max(2, Math.ceil(len / 6));
      const densePts: StrokePoint[] = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        densePts.push({
          x: p1.x + (p2.x - p1.x) * t,
          y: p1.y + (p2.y - p1.y) * t,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 8,
        });
      }
      return splitStrokeByEraser(
        { ...stroke, points: densePts, shape: undefined, usePressure: false },
        eraserPoints,
        radius
      );
    }

    for (const ep of eraserPoints) {
      if (hitTestStroke(stroke, ep.x, ep.y, radius)) {
        return [];
      }
    }
    return null;
  }

  const rawPts = stroke.points;
  if (rawPts.length === 0) return null;

  const padSq = pad * pad;

  if (rawPts.length === 1) {
    for (const ep of eraserPoints) {
      const dx = rawPts[0].x - ep.x;
      const dy = rawPts[0].y - ep.y;
      if (dx * dx + dy * dy <= padSq) {
        return [];
      }
    }
    return null;
  }

  // Subdivide long freehand segments (e.g. 2-point PDF highlight strokes) so partial erasure splits cleanly
  const MAX_SEG_LEN = 8;
  let needsSubdivision = false;
  for (let i = 0; i < rawPts.length - 1; i++) {
    if (Math.hypot(rawPts[i + 1].x - rawPts[i].x, rawPts[i + 1].y - rawPts[i].y) > MAX_SEG_LEN) {
      needsSubdivision = true;
      break;
    }
  }
  const pts: StrokePoint[] = needsSubdivision ? [rawPts[0]] : rawPts;
  if (needsSubdivision) {
    for (let i = 0; i < rawPts.length - 1; i++) {
      const a = rawPts[i];
      const bPt = rawPts[i + 1];
      const segLen = Math.hypot(bPt.x - a.x, bPt.y - a.y);
      const steps = segLen > MAX_SEG_LEN ? Math.ceil(segLen / 6) : 1;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        pts.push(
          s === steps
            ? bPt
            : {
                x: a.x + (bPt.x - a.x) * t,
                y: a.y + (bPt.y - a.y) * t,
                pressure: a.pressure + (bPt.pressure - a.pressure) * t,
                tiltX: a.tiltX + (bPt.tiltX - a.tiltX) * t,
                tiltY: a.tiltY + (bPt.tiltY - a.tiltY) * t,
                t: a.t + (bPt.t - a.t) * t,
              }
        );
      }
    }
  }

  const hitMask = new Array<boolean>(pts.length).fill(false);
  let anyHit = false;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const bPt = pts[i + 1];
    for (const ep of eraserPoints) {
      if (pointToSegmentDistSq(ep.x, ep.y, a.x, a.y, bPt.x, bPt.y) <= padSq) {
        hitMask[i] = true;
        hitMask[i + 1] = true;
        anyHit = true;
        break;
      }
    }
  }

  if (!anyHit) return null;

  const surviving: Stroke[] = [];
  let runStart = -1;
  const margin = Math.max(8, stroke.size * 2);

  for (let i = 0; i <= pts.length; i++) {
    const alive = i < pts.length && !hitMask[i];
    if (alive && runStart === -1) {
      runStart = i;
    } else if (!alive && runStart !== -1) {
      const runPts = pts.slice(runStart, i);
      if (runPts.length >= 2) {
        surviving.push({
          id: `stroke-${crypto.randomUUID()}`,
          tool: stroke.tool,
          color: stroke.color,
          size: stroke.size,
          opacity: stroke.opacity,
          points: runPts,
          bbox: computeBBox(runPts, margin),
          usePressure: stroke.usePressure,
        });
      }
      runStart = -1;
    }
  }

  return surviving;
}
