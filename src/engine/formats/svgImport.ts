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
  return NAMED_COLORS[trimmed] ?? fallback;
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? '';
  }
  return attrs;
}

interface TransformState {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
}

function parseTransform(raw: string | undefined, parent: TransformState): TransformState {
  if (!raw) return parent;
  let { tx, ty, sx, sy } = parent;

  const opRe = /(translate|scale|matrix)\(\s*([^)]+)\)/gi;
  let m: RegExpExecArray | null;
  while ((m = opRe.exec(raw)) !== null) {
    const op = m[1].toLowerCase();
    const nums = m[2].trim().split(/[\s,]+/).map(Number);
    if (op === 'translate') {
      if (Number.isFinite(nums[0])) tx += nums[0] * sx;
      if (Number.isFinite(nums[1])) ty += nums[1] * sy;
    } else if (op === 'scale') {
      if (Number.isFinite(nums[0])) sx *= nums[0];
      if (Number.isFinite(nums[1])) sy *= nums[1];
      else if (Number.isFinite(nums[0])) sy *= nums[0];
    } else if (op === 'matrix' && nums.length >= 6 && nums.every(Number.isFinite)) {
      // Axis-aligned affine matrix(a, b, c, d, e, f)
      const [a, , , d, e, f] = nums;
      tx += e * sx;
      ty += f * sy;
      sx *= a;
      sy *= d;
    }
  }

  return { tx, ty, sx, sy };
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
  ellipse?: { cx: number; cy: number; rx: number; ry: number };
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

/**
 * Import a standard vector `.svg` file into editable InkFolio strokes and text blocks.
 */
export function importSvgString(svgText: string, fileName = 'vector.svg'): Notebook {
  const cleaned = svgText
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(defs|clipPath|mask|style)[\s\S]*?<\/\1>/gi, '');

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
  if (vbW <= 0) vbW = Number.parseFloat(rootAttrs.width ?? '0') || 0;
  if (vbH <= 0) vbH = Number.parseFloat(rootAttrs.height ?? '0') || 0;

  const rawStrokes: RawSvgStroke[] = [];
  const rawTexts: RawSvgText[] = [];

  const stack: StyleFrame[] = [
    {
      tag: 'svg',
      transform: { tx: 0, ty: 0, sx: 1, sy: 1 },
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
    const applyX = (x: number) => t.tx + x * t.sx;
    const applyY = (y: number) => t.ty + y * t.sy;

    const strokeHex = normalizeSvgColor(frame.stroke, '');
    const fillHex = normalizeSvgColor(frame.fill, '');
    const resolvedColor = strokeHex || fillHex;

    if (resolvedColor && frame.opacity > 0) {
      if (tag === 'path' && attrs.d) {
        for (const sub of sampleSvgPath(attrs.d)) {
          if (sub.length === 0) continue;
          rawStrokes.push({
            points: sub.map((p) => ({ x: applyX(p.x), y: applyY(p.y) })),
            color: resolvedColor,
            size: Math.max(1.2, frame.strokeWidth),
            opacity: Math.max(0.1, Math.min(1, frame.opacity)),
          });
        }
      } else if ((tag === 'polyline' || tag === 'polygon') && attrs.points) {
        const nums = attrs.points.trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
        const pts: { x: number; y: number }[] = [];
        for (let k = 0; k + 1 < nums.length; k += 2) {
          pts.push({ x: applyX(nums[k]), y: applyY(nums[k + 1]) });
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
            { x: applyX(Number.parseFloat(attrs.x1 ?? '0') || 0), y: applyY(Number.parseFloat(attrs.y1 ?? '0') || 0) },
            { x: applyX(Number.parseFloat(attrs.x2 ?? '0') || 0), y: applyY(Number.parseFloat(attrs.y2 ?? '0') || 0) },
          ],
          color: resolvedColor,
          size: Math.max(1.2, frame.strokeWidth),
          opacity: Math.max(0.1, Math.min(1, frame.opacity)),
        });
      } else if (tag === 'circle') {
        const rawR = parseFiniteFloat(attrs.r, 10);
        rawStrokes.push({
          ellipse: {
            cx: applyX(parseFiniteFloat(attrs.cx, 0)),
            cy: applyY(parseFiniteFloat(attrs.cy, 0)),
            rx: Math.abs(rawR * t.sx),
            ry: Math.abs(rawR * t.sy),
          },
          color: resolvedColor,
          size: Math.max(1.2, frame.strokeWidth),
          opacity: Math.max(0.1, Math.min(1, frame.opacity)),
        });
      } else if (tag === 'ellipse') {
        rawStrokes.push({
          ellipse: {
            cx: applyX(parseFiniteFloat(attrs.cx, 0)),
            cy: applyY(parseFiniteFloat(attrs.cy, 0)),
            rx: Math.abs(parseFiniteFloat(attrs.rx, 10) * t.sx),
            ry: Math.abs(parseFiniteFloat(attrs.ry, 10) * t.sy),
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
        const x1 = applyX(rawX);
        const x2 = applyX(rawX + rawW);
        const y1 = applyY(rawY);
        const y2 = applyY(rawY + rawH);
        const rw = Math.abs(x2 - x1);
        const rh = Math.abs(y2 - y1);
        if (rw > 0 && rh > 0) {
          rawStrokes.push({
            rect: {
              x: Math.min(x1, x2),
              y: Math.min(y1, y2),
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

    if (tag === 'text' && !selfClosing) {
      const rest = cleaned.slice(tagRe.lastIndex);
      const closeMatch = /<\/text>/i.exec(rest);
      if (closeMatch) {
        const textBody = decodeXmlEntities(
          rest.slice(0, closeMatch.index).replace(/<[^>]+>/g, '')
        ).trim();
        if (textBody) {
          rawTexts.push({
            x: applyX(Number.parseFloat(attrs.x ?? '20') || 20),
            y: applyY(Number.parseFloat(attrs.y ?? '40') || 40),
            text: textBody,
            fontSize: Number.parseFloat(attrs['font-size'] ?? '15') || 15,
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
        minX = Math.min(minX, rs.ellipse.cx - rs.ellipse.rx);
        minY = Math.min(minY, rs.ellipse.cy - rs.ellipse.ry);
        maxX = Math.max(maxX, rs.ellipse.cx + rs.ellipse.rx);
        maxY = Math.max(maxY, rs.ellipse.cy + rs.ellipse.ry);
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
