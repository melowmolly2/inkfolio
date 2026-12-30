import type { Notebook, Page, Stroke, StrokePoint, TextBlock } from '../../types/note';
import { PAGE_DIMENSIONS } from '../../types/note';
import { computeBBox, computeShapeBBox } from '../strokeRenderer';

const NAMED_COLORS: Record<string, string> = {
  black: '#18181b',
  white: '#ffffff',
  red: '#dc2626',
  blue: '#2563eb',
  green: '#16a34a',
  yellow: '#ca8a04',
  orange: '#ea580c',
  purple: '#7c3aed',
  gray: '#52525b',
  grey: '#52525b',
  currentcolor: '#18181b',
};

function normalizeSvgColor(raw: string | undefined, fallback = '#18181b'): string {
  if (!raw) return fallback;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'none' || trimmed === 'transparent') return '';
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  const rgbMatch = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(trimmed);
  if (rgbMatch) {
    const hex = (n: string) =>
      Math.max(0, Math.min(255, Number.parseInt(n, 10)))
        .toString(16)
        .padStart(2, '0');
    return `#${hex(rgbMatch[1])}${hex(rgbMatch[2])}${hex(rgbMatch[3])}`;
  }
  return Object.hasOwn(NAMED_COLORS, trimmed) ? NAMED_COLORS[trimmed] : fallback;
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = Object.create(null) as Record<string, string>;
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? '';
  }
  return attrs;
}

interface TransformState {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

function multiplyTransform(p: TransformState, l: TransformState): TransformState {
  return {
    a: p.a * l.a + p.c * l.b,
    b: p.b * l.a + p.d * l.b,
    c: p.a * l.c + p.c * l.d,
    d: p.b * l.c + p.d * l.d,
    e: p.a * l.e + p.c * l.f + p.e,
    f: p.b * l.e + p.d * l.f + p.f,
  };
}

function parseTransform(raw: string | undefined, parent: TransformState): TransformState {
  if (!raw) return parent;
  let current = parent;

  const opRe = /(translate|scale|rotate|matrix)\(\s*([^)]+)\)/gi;
  let m: RegExpExecArray | null;
  while ((m = opRe.exec(raw)) !== null) {
    const op = m[1].toLowerCase();
    const nums = m[2].trim().split(/[\s,]+/).map(Number);
    if (op === 'translate') {
      const tx = Number.isFinite(nums[0]) ? nums[0] : 0;
      const ty = Number.isFinite(nums[1]) ? nums[1] : 0;
      current = multiplyTransform(current, { a: 1, b: 0, c: 0, d: 1, e: tx, f: ty });
    } else if (op === 'scale') {
      const sx = Number.isFinite(nums[0]) ? nums[0] : 1;
      const sy = Number.isFinite(nums[1]) ? nums[1] : sx;
      current = multiplyTransform(current, { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 });
    } else if (op === 'rotate' && Number.isFinite(nums[0])) {
      const rad = (nums[0] * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const rot: TransformState = { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
      if (Number.isFinite(nums[1]) && Number.isFinite(nums[2])) {
        const cx = nums[1];
        const cy = nums[2];
        current = multiplyTransform(current, { a: 1, b: 0, c: 0, d: 1, e: cx, f: cy });
        current = multiplyTransform(current, rot);
        current = multiplyTransform(current, { a: 1, b: 0, c: 0, d: 1, e: -cx, f: -cy });
      } else {
        current = multiplyTransform(current, rot);
      }
    } else if (op === 'matrix' && nums.length >= 6 && nums.every(Number.isFinite)) {
      const [a, b, c, d, e, f] = nums;
      current = multiplyTransform(current, { a, b, c, d, e, f });
    }
  }

  return current;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function sampleSvgPath(d: string): { x: number; y: number }[][] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return [];

  const subpaths: { x: number; y: number }[][] = [];
  let current: { x: number; y: number }[] = [];
  let cmd = '';
  let i = 0;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;

  const nextNum = (): number => {
    const v = Number.parseFloat(tokens[i++] ?? '0');
    return Number.isFinite(v) ? v : 0;
  };
  const isNumber = (): boolean => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);

  const flushSubpath = () => {
    if (current.length > 0) {
      subpaths.push(current);
      current = [];
    }
  };

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
      if (cmd === 'Z' || cmd === 'z') {
        if (current.length > 0) {
          current.push({ x: sx, y: sy });
          flushSubpath();
        }
        cx = sx;
        cy = sy;
        continue;
      }
    }

    if (!cmd) break;
    const isRel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === 'M') {
      const first = true;
      void first;
      let started = false;
      while (isNumber()) {
        const nx = nextNum() + (isRel ? cx : 0);
        const ny = nextNum() + (isRel ? cy : 0);
        cx = nx;
        cy = ny;
        if (!started) {
          flushSubpath();
          sx = cx;
          sy = cy;
          current.push({ x: cx, y: cy });
          started = true;
        } else {
          current.push({ x: cx, y: cy });
        }
      }
      cmd = isRel ? 'l' : 'L';
    } else if (upper === 'L' || upper === 'T') {
      while (isNumber()) {
        cx = nextNum() + (isRel ? cx : 0);
        cy = nextNum() + (isRel ? cy : 0);
        current.push({ x: cx, y: cy });
      }
    } else if (upper === 'H') {
      while (isNumber()) {
        cx = nextNum() + (isRel ? cx : 0);
        current.push({ x: cx, y: cy });
      }
    } else if (upper === 'V') {
      while (isNumber()) {
        cy = nextNum() + (isRel ? cy : 0);
        current.push({ x: cx, y: cy });
      }
    } else if (upper === 'Q') {
      while (isNumber()) {
        const x1 = nextNum() + (isRel ? cx : 0);
        const y1 = nextNum() + (isRel ? cy : 0);
        const x2 = nextNum() + (isRel ? cx : 0);
        const y2 = nextNum() + (isRel ? cy : 0);
        const p0x = cx;
        const p0y = cy;
        for (const t of [0.35, 0.7, 1.0]) {
          const mt = 1 - t;
          current.push({
            x: mt * mt * p0x + 2 * mt * t * x1 + t * t * x2,
            y: mt * mt * p0y + 2 * mt * t * y1 + t * t * y2,
          });
        }
        cx = x2;
        cy = y2;
      }
    } else if (upper === 'C') {
      while (isNumber()) {
        const x1 = nextNum() + (isRel ? cx : 0);
        const y1 = nextNum() + (isRel ? cy : 0);
        const x2 = nextNum() + (isRel ? cx : 0);
        const y2 = nextNum() + (isRel ? cy : 0);
        const x3 = nextNum() + (isRel ? cx : 0);
        const y3 = nextNum() + (isRel ? cy : 0);
        const p0x = cx;
        const p0y = cy;
        for (const t of [0.25, 0.5, 0.75, 1.0]) {
          const mt = 1 - t;
          current.push({
            x: mt * mt * mt * p0x + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3,
            y: mt * mt * mt * p0y + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3,
          });
        }
        cx = x3;
        cy = y3;
      }
    } else if (upper === 'S') {
      while (isNumber()) {
        const x2 = nextNum() + (isRel ? cx : 0);
        const y2 = nextNum() + (isRel ? cy : 0);
        const x3 = nextNum() + (isRel ? cx : 0);
        const y3 = nextNum() + (isRel ? cy : 0);
        current.push({ x: (cx + x2) / 2, y: (cy + y2) / 2 });
        current.push({ x: x3, y: y3 });
        cx = x3;
        cy = y3;
      }
    } else if (upper === 'A') {
      while (isNumber()) {
        nextNum();
        nextNum();
        nextNum();
        nextNum();
        nextNum();
        cx = nextNum() + (isRel ? cx : 0);
        cy = nextNum() + (isRel ? cy : 0);
        current.push({ x: cx, y: cy });
      }
    } else {
      break;
    }
  }

  flushSubpath();
  return subpaths;
}

interface RawSvgStroke {
  points?: { x: number; y: number }[];
  ellipse?: { cx: number; cy: number; rx: number; ry: number; rotation?: number };
  rect?: { x: number; y: number; w: number; h: number };
  color: string;
  size: number;
  opacity: number;
}

interface RawSvgText {
  x: number;
  y: number;
  text: string;
  fontSize: number;
  color: string;
}

interface StyleFrame {
  tag: string;
  transform: TransformState;
  stroke: string;
  fill: string;
  strokeWidth: number;
  opacity: number;
}

function parseFiniteFloat(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseRootLength(raw: string | undefined): number {
  if (!raw) return 0;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.endsWith('%')) return 0;
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Import a standard vector `.svg` file into editable InkFolio strokes and text blocks.
 */
export function importSvgString(svgText: string, fileName = 'vector.svg'): Notebook {
  const cleaned = svgText
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(?:defs|clipPath|mask|style)\b[^>]*\/>/gi, '')
    .replace(/<(defs|clipPath|mask|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

  const svgTagMatch = /<svg\b([^>]*)>/i.exec(cleaned);
  if (!svgTagMatch) {
    throw new Error('Tệp không chứa phần tử <svg> hợp lệ.');
  }

  const rootAttrs = parseAttributes(svgTagMatch[1]);
  let vbMinX = 0;
  let vbMinY = 0;
  let vbW = 0;
  let vbH = 0;

  if (rootAttrs.viewbox) {
    const nums = rootAttrs.viewbox.trim().split(/[\s,]+/).map(Number);
    if (nums.length >= 4 && nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0) {
      [vbMinX, vbMinY, vbW, vbH] = nums;
    }
  }
  if (vbW <= 0) vbW = parseRootLength(rootAttrs.width);
  if (vbH <= 0) vbH = parseRootLength(rootAttrs.height);

  const rawStrokes: RawSvgStroke[] = [];
  const rawTexts: RawSvgText[] = [];

  const stack: StyleFrame[] = [
    {
      tag: 'svg',
      transform: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
      stroke: rootAttrs.stroke ?? '',
      fill: rootAttrs.fill ?? '#18181b',
      strokeWidth: parseFiniteFloat(rootAttrs['stroke-width'], 2.5),
      opacity: parseFiniteFloat(rootAttrs.opacity, 1),
    },
  ];

  const tagRe = /<(\/?)([a-zA-Z0-9:_-]+)([^>]*)>/g;
  let m: RegExpExecArray | null;

  while ((m = tagRe.exec(cleaned)) !== null) {
    const isClosing = m[1] === '/';
    const tag = m[2].toLowerCase();
    const rawAttr = m[3];
    const selfClosing = rawAttr.trimEnd().endsWith('/');

    if (tag === 'svg') continue;

    if (isClosing) {
      if (stack.length > 1 && stack[stack.length - 1].tag === tag) {
        stack.pop();
      }
      continue;
    }

    const parent = stack[stack.length - 1];
    const attrs = parseAttributes(rawAttr);
    const frame: StyleFrame = {
      tag,
      transform: parseTransform(attrs.transform, parent.transform),
      stroke: attrs.stroke ?? parent.stroke,
      fill: attrs.fill ?? parent.fill,
      strokeWidth: parseFiniteFloat(attrs['stroke-width'], parent.strokeWidth),
      opacity: parseFiniteFloat(attrs.opacity, parent.opacity),
    };

    const t = frame.transform;
    const applyPt = (x: number, y: number) => ({
      x: t.a * x + t.c * y + t.e,
      y: t.b * x + t.d * y + t.f,
    });
    const scaleX = Math.hypot(t.a, t.b);
    const scaleY = Math.hypot(t.c, t.d);

    const strokeHex = normalizeSvgColor(frame.stroke, '');
    const fillHex = normalizeSvgColor(frame.fill, '');
    const resolvedColor = strokeHex || fillHex;

    if (resolvedColor && frame.opacity > 0) {
      if (tag === 'path' && attrs.d) {
        for (const sub of sampleSvgPath(attrs.d)) {
          if (sub.length === 0) continue;
          rawStrokes.push({
            points: sub.map((p) => applyPt(p.x, p.y)),
            color: resolvedColor,
            size: Math.max(1.2, frame.strokeWidth),
            opacity: Math.max(0.1, Math.min(1, frame.opacity)),
          });
        }
      } else if ((tag === 'polyline' || tag === 'polygon') && attrs.points) {
        const nums = attrs.points.trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
        const pts: { x: number; y: number }[] = [];
        for (let k = 0; k + 1 < nums.length; k += 2) {
          pts.push(applyPt(nums[k], nums[k + 1]));
        }
        if (tag === 'polygon' && pts.length >= 2) {
          pts.push({ x: pts[0].x, y: pts[0].y });
        }
        if (pts.length >= 2) {
          rawStrokes.push({
            points: pts,
            color: resolvedColor,
            size: Math.max(1.2, frame.strokeWidth),
            opacity: Math.max(0.1, Math.min(1, frame.opacity)),
          });
        }
      } else if (tag === 'line') {
        rawStrokes.push({
          points: [
            applyPt(parseFiniteFloat(attrs.x1, 0), parseFiniteFloat(attrs.y1, 0)),
            applyPt(parseFiniteFloat(attrs.x2, 0), parseFiniteFloat(attrs.y2, 0)),
          ],
          color: resolvedColor,
          size: Math.max(1.2, frame.strokeWidth),
          opacity: Math.max(0.1, Math.min(1, frame.opacity)),
        });
      } else if (tag === 'circle') {
        const rawR = parseFiniteFloat(attrs.r, 10);
        const center = applyPt(parseFiniteFloat(attrs.cx, 0), parseFiniteFloat(attrs.cy, 0));
        rawStrokes.push({
          ellipse: {
            cx: center.x,
            cy: center.y,
            rx: Math.abs(rawR * scaleX),
            ry: Math.abs(rawR * scaleY),
          },
          color: resolvedColor,
          size: Math.max(1.2, frame.strokeWidth),
          opacity: Math.max(0.1, Math.min(1, frame.opacity)),
        });
      } else if (tag === 'ellipse') {
        const center = applyPt(parseFiniteFloat(attrs.cx, 0), parseFiniteFloat(attrs.cy, 0));
        const dot = t.a * t.c + t.b * t.d;
        const isNonSkewed =
          scaleX > 1e-6 && scaleY > 1e-6 && Math.abs(dot) <= 1e-3 * scaleX * scaleY;
        const rot = isNonSkewed ? Math.atan2(t.b, t.a) : 0;
        rawStrokes.push({
          ellipse: {
            cx: center.x,
            cy: center.y,
            rx: Math.abs(parseFiniteFloat(attrs.rx, 10) * scaleX),
            ry: Math.abs(parseFiniteFloat(attrs.ry, 10) * scaleY),
            ...(Math.abs(rot) > 1e-6 ? { rotation: rot } : {}),
          },
          color: resolvedColor,
          size: Math.max(1.2, frame.strokeWidth),
          opacity: Math.max(0.1, Math.min(1, frame.opacity)),
        });
      } else if (tag === 'rect') {
        const rawX = parseFiniteFloat(attrs.x, 0);
        const rawY = parseFiniteFloat(attrs.y, 0);
        const rawW = parseFiniteFloat(attrs.width, 0);
        const rawH = parseFiniteFloat(attrs.height, 0);
        if (Math.abs(t.b) > 1e-6 || Math.abs(t.c) > 1e-6) {
          if (rawW > 0 && rawH > 0) {
            const p0 = applyPt(rawX, rawY);
            const p1 = applyPt(rawX + rawW, rawY);
            const p2 = applyPt(rawX + rawW, rawY + rawH);
            const p3 = applyPt(rawX, rawY + rawH);
            rawStrokes.push({
              points: [p0, p1, p2, p3, { x: p0.x, y: p0.y }],
              color: resolvedColor,
              size: Math.max(1.2, frame.strokeWidth),
              opacity: Math.max(0.1, Math.min(1, frame.opacity)),
            });
          }
        } else {
          const p0 = applyPt(rawX, rawY);
          const p2 = applyPt(rawX + rawW, rawY + rawH);
          const rw = Math.abs(p2.x - p0.x);
          const rh = Math.abs(p2.y - p0.y);
          if (rw > 0 && rh > 0) {
            rawStrokes.push({
              rect: {
                x: Math.min(p0.x, p2.x),
                y: Math.min(p0.y, p2.y),
                w: rw,
                h: rh,
              },
              color: resolvedColor,
              size: Math.max(1.2, frame.strokeWidth),
              opacity: Math.max(0.1, Math.min(1, frame.opacity)),
            });
          }
        }
      }
    }

    if (tag === 'text' && !selfClosing) {
      const rest = cleaned.slice(tagRe.lastIndex);
      const closeMatch = /<\/text>/i.exec(rest);
      if (closeMatch) {
        const textBody = decodeXmlEntities(
          rest.slice(0, closeMatch.index).replace(/<[^>]+>/g, '')
        ).trim();
        if (textBody) {
          const pt = applyPt(
            parseFiniteFloat(attrs.x, 20),
            parseFiniteFloat(attrs.y, 40)
          );
          const rawFontSize = parseFiniteFloat(attrs['font-size'], 15);
          rawTexts.push({
            x: pt.x,
            y: pt.y,
            text: textBody,
            fontSize: rawFontSize > 0 ? rawFontSize : 15,
            color: normalizeSvgColor(attrs.fill ?? frame.fill, '#18181b') || '#18181b',
          });
        }
      }
    }

    if (!selfClosing && tag === 'g') {
      stack.push(frame);
    }
  }

  // Fallback bbox when viewBox/width/height omitted
  if (vbW <= 0 || vbH <= 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const rs of rawStrokes) {
      if (rs.points) {
        for (const p of rs.points) {
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
      } else if (rs.ellipse) {
        const rot = rs.ellipse.rotation ?? 0;
        const ex = rot
          ? Math.hypot(rs.ellipse.rx * Math.cos(rot), rs.ellipse.ry * Math.sin(rot))
          : rs.ellipse.rx;
        const ey = rot
          ? Math.hypot(rs.ellipse.rx * Math.sin(rot), rs.ellipse.ry * Math.cos(rot))
          : rs.ellipse.ry;
        minX = Math.min(minX, rs.ellipse.cx - ex);
        minY = Math.min(minY, rs.ellipse.cy - ey);
        maxX = Math.max(maxX, rs.ellipse.cx + ex);
        maxY = Math.max(maxY, rs.ellipse.cy + ey);
      } else if (rs.rect) {
        minX = Math.min(minX, rs.rect.x);
        minY = Math.min(minY, rs.rect.y);
        maxX = Math.max(maxX, rs.rect.x + rs.rect.w);
        maxY = Math.max(maxY, rs.rect.y + rs.rect.h);
      }
    }
    if (Number.isFinite(minX)) {
      vbMinX = minX;
      vbMinY = minY;
      vbW = Math.max(100, maxX - minX);
      vbH = Math.max(100, maxY - minY);
    } else {
      vbW = PAGE_DIMENSIONS.a4.width;
      vbH = PAGE_DIMENSIONS.a4.height;
    }
  }

  const pageW = PAGE_DIMENSIONS.a4.width;
  const pageH = Math.max(PAGE_DIMENSIONS.a4.height, Math.min(2000, Math.round((vbH / vbW) * pageW)));
  const margin = 24;
  const scale = Math.min((pageW - margin * 2) / vbW, (pageH - margin * 2) / vbH);
  const offsetX = (pageW - vbW * scale) / 2 - vbMinX * scale;
  const offsetY = (pageH - vbH * scale) / 2 - vbMinY * scale;

  const strokes: Stroke[] = [];
  for (const rs of rawStrokes) {
    const size = Math.max(1.4, Math.min(18, rs.size * scale));
    if (rs.ellipse) {
      const shape = {
        kind: rs.ellipse.rx === rs.ellipse.ry ? ('circle' as const) : ('ellipse' as const),
        points: [],
        cx: rs.ellipse.cx * scale + offsetX,
        cy: rs.ellipse.cy * scale + offsetY,
        rx: Math.max(2, rs.ellipse.rx * scale),
        ry: Math.max(2, rs.ellipse.ry * scale),
        ...(rs.ellipse.rotation ? { rotation: rs.ellipse.rotation } : {}),
      };
      strokes.push({
        id: `svg-${crypto.randomUUID()}`,
        tool: 'ballpoint',
        color: rs.color,
        size,
        opacity: rs.opacity,
        points: [],
        shape,
        bbox: computeShapeBBox(shape, 10),
        usePressure: false,
      });
    } else if (rs.rect) {
      const x = rs.rect.x * scale + offsetX;
      const y = rs.rect.y * scale + offsetY;
      const w = rs.rect.w * scale;
      const h = rs.rect.h * scale;
      const shape = {
        kind: 'rectangle' as const,
        points: [
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h },
          { x, y: y + h },
        ],
      };
      strokes.push({
        id: `svg-${crypto.randomUUID()}`,
        tool: 'ballpoint',
        color: rs.color,
        size,
        opacity: rs.opacity,
        points: [],
        shape,
        bbox: computeShapeBBox(shape, 10),
        usePressure: false,
      });
    } else if (rs.points && rs.points.length > 0) {
      const points: StrokePoint[] = rs.points.map((p, idx) => ({
        x: p.x * scale + offsetX,
        y: p.y * scale + offsetY,
        pressure: 0.5,
        tiltX: 0,
        tiltY: 0,
        t: idx * 12,
      }));
      strokes.push({
        id: `svg-${crypto.randomUUID()}`,
        tool: 'ballpoint',
        color: rs.color,
        size,
        opacity: rs.opacity,
        points,
        bbox: computeBBox(points, Math.max(8, size * 2)),
        usePressure: false,
      });
    }
  }

  const textBlocks: TextBlock[] = rawTexts.map((rt) => ({
    id: `svg-txt-${crypto.randomUUID()}`,
    x: rt.x * scale + offsetX,
    y: Math.max(8, rt.y * scale + offsetY - rt.fontSize * scale),
    width: Math.max(120, Math.min(480, rt.text.length * 9 + 40)),
    height: 44,
    content: rt.text,
    fontSize: Math.max(11, Math.min(28, Math.round(rt.fontSize * scale))),
    color: rt.color,
    bgColor: 'transparent',
  }));

  const page: Page = {
    id: `page-${crypto.randomUUID()}`,
    width: pageW,
    height: pageH,
    template: 'blank',
    lineSpacing: 28,
    strokes,
    textBlocks,
    imageBlocks: [],
  };

  const title = fileName.replace(/\.svg$/i, '') || 'Vector SVG';
  const now = Date.now();
  return {
    id: `nb-${crypto.randomUUID()}`,
    title,
    folderId: null,
    tags: ['svg'],
    coverColor: '#16a34a',
    defaultTemplate: 'blank',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: now,
    updatedAt: now,
    pages: [page],
  };
}
