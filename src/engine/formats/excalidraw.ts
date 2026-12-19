import type { Notebook, Page, PenTool, Stroke, StrokePoint, TextBlock } from '../../types/note';
import { computeBBox, computeShapeBBox } from '../strokeRenderer';

interface ExcalidrawElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  strokeColor?: string;
  backgroundColor?: string;
  strokeWidth?: number;
  opacity?: number;
  points?: [number, number][];
  pressures?: number[];
  simulatePressure?: boolean;
  text?: string;
  fontSize?: number;
  endArrowhead?: string | null;
  isDeleted?: boolean;
}

interface ExcalidrawDocument {
  type: 'excalidraw';
  version: number;
  source: string;
  elements: ExcalidrawElement[];
  appState?: {
    viewBackgroundColor?: string;
  };
}

function makeBaseElement(
  id: string,
  type: string,
  x: number,
  y: number,
  width: number,
  height: number,
  strokeColor: string,
  strokeWidth: number,
  opacity: number
): ExcalidrawElement {
  return {
    id,
    type,
    x,
    y,
    width,
    height,
    strokeColor,
    backgroundColor: 'transparent',
    strokeWidth,
    opacity: Math.round(opacity * 100),
  };
}

export function exportNotebookToExcalidrawJson(notebook: Notebook, pageOnly?: Page): string {
  const pagesToExport = pageOnly ? [pageOnly] : notebook.pages;
  const elements: ExcalidrawElement[] = [];
  let yOffset = 0;

  for (const page of pagesToExport) {
    for (const s of page.strokes) {
      const opacity = s.tool === 'highlighter' ? 0.4 : s.opacity;
      const strokeWidth = s.tool === 'highlighter' ? Math.max(4, s.size * 1.4) : Math.max(1, s.size * 0.65);

      if (s.shape) {
        const sh = s.shape;
        if (sh.kind === 'circle' || sh.kind === 'ellipse') {
          const rx = sh.rx ?? 20;
          const ry = sh.ry ?? rx;
          elements.push(
            makeBaseElement(
              s.id,
              'ellipse',
              (sh.cx ?? 0) - rx,
              (sh.cy ?? 0) - ry + yOffset,
              rx * 2,
              ry * 2,
              s.color,
              strokeWidth,
              opacity
            )
          );
          continue;
        }
        if (sh.kind === 'rectangle' && sh.points.length >= 3) {
          const xs = sh.points.map((p) => p.x);
          const ys = sh.points.map((p) => p.y);
          const minX = Math.min(...xs);
          const minY = Math.min(...ys);
          elements.push(
            makeBaseElement(
              s.id,
              'rectangle',
              minX,
              minY + yOffset,
              Math.max(4, Math.max(...xs) - minX),
              Math.max(4, Math.max(...ys) - minY),
              s.color,
              strokeWidth,
              opacity
            )
          );
          continue;
        }
        if (sh.kind === 'triangle' && sh.points.length >= 3) {
          const p0 = sh.points[0];
          const rel: [number, number][] = sh.points.map((p) => [p.x - p0.x, p.y - p0.y]);
          rel.push([0, 0]);
          const xs = rel.map((p) => p[0]);
          const ys = rel.map((p) => p[1]);
          elements.push({
            ...makeBaseElement(
              s.id,
              'line',
              p0.x,
              p0.y + yOffset,
              Math.max(4, Math.max(...xs) - Math.min(...xs)),
              Math.max(4, Math.max(...ys) - Math.min(...ys)),
              s.color,
              strokeWidth,
              opacity
            ),
            points: rel,
            endArrowhead: null,
          });
          continue;
        }
        if ((sh.kind === 'line' || sh.kind === 'arrow') && sh.points.length >= 2) {
          const p0 = sh.points[0];
          const rel = sh.points.map((p) => [p.x - p0.x, p.y - p0.y] as [number, number]);
          elements.push({
            ...makeBaseElement(
              s.id,
              sh.kind,
              p0.x,
              p0.y + yOffset,
              Math.abs(sh.points[sh.points.length - 1].x - p0.x),
              Math.abs(sh.points[sh.points.length - 1].y - p0.y),
              s.color,
              strokeWidth,
              opacity
            ),
            points: rel,
            endArrowhead: sh.kind === 'arrow' ? 'arrow' : null,
          });
          continue;
        }
      }

      if (s.points.length === 0) continue;
      const p0 = s.points[0];
      const relPoints = s.points.map((p) => [p.x - p0.x, p.y - p0.y] as [number, number]);
      const xs = relPoints.map((p) => p[0]);
      const ys = relPoints.map((p) => p[1]);
      elements.push({
        ...makeBaseElement(
          s.id,
          'freedraw',
          p0.x,
          p0.y + yOffset,
          Math.max(1, Math.max(...xs) - Math.min(...xs)),
          Math.max(1, Math.max(...ys) - Math.min(...ys)),
          s.color,
          strokeWidth,
          opacity
        ),
        points: relPoints,
        pressures: s.points.map((p) => p.pressure),
        simulatePressure: false,
      });
    }

    for (const tb of page.textBlocks) {
      elements.push({
        ...makeBaseElement(
          tb.id,
          'text',
          tb.x,
          tb.y + yOffset,
          tb.width,
          tb.height,
          tb.color,
          1,
          1
        ),
        text: tb.content,
        fontSize: tb.fontSize,
      });
    }

    yOffset += page.height + 48;
  }

  const doc: ExcalidrawDocument = {
    type: 'excalidraw',
    version: 2,
    source: 'InkFolio',
    elements,
    appState: { viewBackgroundColor: '#ffffff' },
  };
  return JSON.stringify(doc, null, 2);
}

export function exportNotebookToExcalidraw(notebook: Notebook, pageOnly?: Page): void {
  const json = exportNotebookToExcalidrawJson(notebook, pageOnly);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${notebook.title || 'InkFolio'}.excalidraw`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function importExcalidrawJson(rawJson: string, filename: string): Notebook {
  const parsed = JSON.parse(rawJson) as Partial<ExcalidrawDocument>;
  if (parsed.type !== 'excalidraw' || !Array.isArray(parsed.elements)) {
    throw new Error('Tệp không phải định dạng Excalidraw hợp lệ');
  }

  const activeElements = parsed.elements.filter((el) => !el.isDeleted);

  // Compute bounding box to normalize negative/large scene coordinates onto InkFolio page
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const el of activeElements) {
    if (typeof el.x !== 'number' || typeof el.y !== 'number') continue;
    minX = Math.min(minX, el.x);
    minY = Math.min(minY, el.y);
    maxX = Math.max(maxX, el.x + (el.width || 0));
    maxY = Math.max(maxY, el.y + (el.height || 0));
    if (Array.isArray(el.points)) {
      for (const pt of el.points) {
        minX = Math.min(minX, el.x + pt[0]);
        minY = Math.min(minY, el.y + pt[1]);
        maxX = Math.max(maxX, el.x + pt[0]);
        maxY = Math.max(maxY, el.y + pt[1]);
      }
    }
  }

  const pageW = 794;
  const sceneW = Number.isFinite(minX) ? Math.max(100, maxX - minX) : 600;
  const scale = sceneW > pageW - 80 ? (pageW - 80) / sceneW : 1;
  const shiftX = Number.isFinite(minX) ? 40 - minX * scale : 0;
  const shiftY = Number.isFinite(minY) ? 40 - minY * scale : 0;

  const strokes: Stroke[] = [];
  const textBlocks: TextBlock[] = [];
  const t0 = Date.now();

  for (const el of activeElements) {
    const color =
      el.strokeColor && el.strokeColor !== 'transparent' ? el.strokeColor : '#18181b';
    const opacity =
      typeof el.opacity === 'number' ? Math.max(0.1, Math.min(1, el.opacity / 100)) : 1;
    const size = Math.max(1.8, (el.strokeWidth ?? 2) * 1.4);
    const tool: PenTool = opacity < 0.6 ? 'highlighter' : 'ballpoint';

    if (el.type === 'text' && typeof el.text === 'string') {
      textBlocks.push({
        id: `txt-${crypto.randomUUID()}`,
        x: el.x * scale + shiftX,
        y: el.y * scale + shiftY,
        width: Math.max(140, (el.width || 240) * scale),
        height: Math.max(48, (el.height || 60) * scale),
        content: el.text,
        fontSize: Math.max(11, Math.round((el.fontSize ?? 16) * scale)),
        color,
        bgColor: 'transparent',
      });
      continue;
    }

    if (el.type === 'freedraw' && Array.isArray(el.points) && el.points.length > 0) {
      const points: StrokePoint[] = el.points.map((pt, idx) => ({
        x: (el.x + pt[0]) * scale + shiftX,
        y: (el.y + pt[1]) * scale + shiftY,
        pressure: el.pressures?.[idx] ?? 0.5,
        tiltX: 0,
        tiltY: 0,
        t: t0 + idx * 14,
      }));
      strokes.push({
        id: `exc-${crypto.randomUUID()}`,
        tool,
        color,
        size,
        opacity,
        points,
        bbox: computeBBox(points, Math.max(8, size * 2)),
      });
      continue;
    }

    if ((el.type === 'line' || el.type === 'arrow') && Array.isArray(el.points) && el.points.length >= 2) {
      const absPts = el.points.map((pt) => ({
        x: (el.x + pt[0]) * scale + shiftX,
        y: (el.y + pt[1]) * scale + shiftY,
      }));
      const kind = el.type === 'arrow' || el.endArrowhead ? 'arrow' : 'line';
      const shape = { kind: kind as 'line' | 'arrow', points: absPts };
      strokes.push({
        id: `exc-${crypto.randomUUID()}`,
        tool,
        color,
        size,
        opacity,
        points: absPts.map((p, idx) => ({ ...p, pressure: 0.5, tiltX: 0, tiltY: 0, t: t0 + idx * 16 })),
        bbox: computeShapeBBox(shape, 10),
        shape,
      });
      continue;
    }

    if (el.type === 'rectangle') {
      const x0 = el.x * scale + shiftX;
      const y0 = el.y * scale + shiftY;
      const w = (el.width || 60) * scale;
      const h = (el.height || 40) * scale;
      const pts = [
        { x: x0, y: y0 },
        { x: x0 + w, y: y0 },
        { x: x0 + w, y: y0 + h },
        { x: x0, y: y0 + h },
      ];
      const shape = { kind: 'rectangle' as const, points: pts };
      strokes.push({
        id: `exc-${crypto.randomUUID()}`,
        tool,
        color,
        size,
        opacity,
        points: pts.map((p, idx) => ({ ...p, pressure: 0.5, tiltX: 0, tiltY: 0, t: t0 + idx * 16 })),
        bbox: computeShapeBBox(shape, 10),
        shape,
      });
      continue;
    }

    if (el.type === 'ellipse') {
      const rx = Math.max(8, ((el.width || 60) * scale) / 2);
      const ry = Math.max(8, ((el.height || 60) * scale) / 2);
      const cx = el.x * scale + shiftX + rx;
      const cy = el.y * scale + shiftY + ry;
      const shape = { kind: 'ellipse' as const, points: [], cx, cy, rx, ry };
      strokes.push({
        id: `exc-${crypto.randomUUID()}`,
        tool,
        color,
        size,
        opacity,
        points: [{ x: cx - rx, y: cy, pressure: 0.5, tiltX: 0, tiltY: 0, t: t0 }],
        bbox: computeShapeBBox(shape, 10),
        shape,
      });
    }
  }

  const pageH = Math.max(1123, Math.ceil((Number.isFinite(maxY) ? maxY * scale + shiftY : 1000) + 80));
  const title = filename.replace(/\.(excalidraw|json)$/i, '') || 'Sổ Excalidraw';
  const now = Date.now();

  return {
    id: `nb-${crypto.randomUUID()}`,
    title,
    folderId: null,
    tags: ['excalidraw'],
    coverColor: '#7c3aed',
    defaultTemplate: 'dot',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: now,
    updatedAt: now,
    pages: [
      {
        id: `page-${crypto.randomUUID()}`,
        width: pageW,
        height: Math.min(3000, pageH),
        template: 'dot',
        lineSpacing: 28,
        strokes,
        textBlocks,
        imageBlocks: [],
      },
    ],
  };
}
