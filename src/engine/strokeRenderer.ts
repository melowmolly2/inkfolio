import getStroke from 'perfect-freehand';
import type { BBox, PenTool, ShapeData, Stroke, StrokePoint } from '../types/note';
import { adaptInkColor, getHighlighterComposite } from './smartColor';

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

  let avgTilt = 0;
  if (tool === 'pencil') {
    let sum = 0;
    for (const p of points) {
      sum += Math.hypot(p.tiltX, p.tiltY);
    }
    avgTilt = Math.min(45, sum / points.length);
  }

  const input = points.map((p) => [p.x, p.y, usePressure ? p.pressure : 0.5]);

  if (!usePressure) {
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
        size: size * 1.15,
        thinning: 0.72,
        smoothing: 0.65,
        streamline: 0.38,
        easing: (t) => t,
        simulatePressure: !hasRealPressure,
        last: true,
        start: { taper: 12, cap: true },
        end: { taper: 16, cap: true },
      });
    case 'pencil':
      return getStroke(input, {
        size: size * (1 + avgTilt / 42),
        thinning: 0.25,
        smoothing: 0.45,
        streamline: 0.22,
        simulatePressure: !hasRealPressure,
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
  ctx.globalAlpha = tool === 'highlighter' ? Math.min(opacity, 0.38) : opacity;
  if (tool === 'highlighter') {
    ctx.globalCompositeOperation = getHighlighterComposite(darkMode);
  }

  if (shape.kind === 'circle' || shape.kind === 'ellipse') {
    const cx = shape.cx ?? 0;
    const cy = shape.cy ?? 0;
    const rx = Math.max(2, shape.rx ?? 10);
    const ry = Math.max(2, shape.ry ?? rx);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, shape.rotation ?? 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const pts = shape.points;
  if (pts.length < 2) {
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  if (shape.kind === 'rectangle' || shape.kind === 'triangle') {
    ctx.closePath();
  }
  ctx.stroke();

  if (shape.kind === 'arrow') {
    const p1 = pts[pts.length - 2];
    const p2 = pts[pts.length - 1];
    const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    const headLen = Math.max(11, ctx.lineWidth * 4.2);
    const spread = Math.PI / 6.5;
    ctx.beginPath();
    ctx.moveTo(p2.x, p2.y);
    ctx.lineTo(p2.x - headLen * Math.cos(angle - spread), p2.y - headLen * Math.sin(angle - spread));
    ctx.moveTo(p2.x, p2.y);
    ctx.lineTo(p2.x - headLen * Math.cos(angle + spread), p2.y - headLen * Math.sin(angle + spread));
    ctx.stroke();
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
      avgTilt += Math.hypot(p.tiltX, p.tiltY);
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
    const tiltFade = Math.max(0.48, 0.85 - cached.avgTilt / 90);
    ctx.globalAlpha = stroke.opacity * tiltFade;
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

  // Subtle graphite grain overlay for pencil strokes
  if (stroke.tool === 'pencil' && stroke.points.length > 3) {
    ctx.globalAlpha = ctx.globalAlpha * 0.32;
    ctx.fillStyle = darkMode ? '#1a1c21' : '#ffffff';
    for (let i = 1; i < stroke.points.length; i += 3) {
      const pt = stroke.points[i];
      ctx.fillRect(pt.x - 0.6, pt.y - 0.6, 1.1, 1.1);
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
      const avgR = (rx + ry) / 2;
      return Math.abs(norm - 1) * avgR <= pad;
    }
    const pts = s.points;
    const closed = s.kind === 'rectangle' || s.kind === 'triangle';
    const count = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < count; i++) {
      const a = pts[i];
      const bPt = pts[(i + 1) % pts.length];
      if (pointToSegmentDistSq(x, y, a.x, a.y, bPt.x, bPt.y) <= rSq) {
        return true;
      }
    }
    if (s.kind === 'arrow' && pts.length >= 2) {
      const p1 = pts[pts.length - 2];
      const p2 = pts[pts.length - 1];
      const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      const sw = Math.max(1.2, stroke.size * 0.72);
      const headLen = Math.max(11, sw * 4.2);
      const spread = Math.PI / 6.5;
      const w1x = p2.x - headLen * Math.cos(angle - spread);
      const w1y = p2.y - headLen * Math.sin(angle - spread);
      const w2x = p2.x - headLen * Math.cos(angle + spread);
      const w2y = p2.y - headLen * Math.sin(angle + spread);
      if (
        pointToSegmentDistSq(x, y, p2.x, p2.y, w1x, w1y) <= rSq ||
        pointToSegmentDistSq(x, y, p2.x, p2.y, w2x, w2y) <= rSq
      ) {
        return true;
      }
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

  const pts = stroke.points;
  if (pts.length === 0) return null;

  const padSq = pad * pad;
  const hitMask = new Array<boolean>(pts.length).fill(false);
  let anyHit = false;

  if (pts.length === 1) {
    for (const ep of eraserPoints) {
      const dx = pts[0].x - ep.x;
      const dy = pts[0].y - ep.y;
      if (dx * dx + dy * dy <= padSq) {
        hitMask[0] = true;
        anyHit = true;
        break;
      }
    }
    return anyHit ? [] : null;
  }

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
