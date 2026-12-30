import type { Notebook, Page, PenTool, Stroke, StrokePoint, TextBlock } from '../../types/note';
import { saveExportedBlob, type SaveFileResult } from '../saveFile';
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
  startArrowhead?: string | null;
  strokeStyle?: 'solid' | 'dashed' | 'dotted';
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

function minMaxNums(values: number[]): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return [min, max];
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
        const strokeStyle = sh.dashed ? ('dashed' as const) : ('solid' as const);
        if (sh.kind === 'circle' || sh.kind === 'ellipse') {
          const rx = sh.rx ?? 20;
          const ry = sh.ry ?? rx;
          elements.push({
            ...makeBaseElement(
              s.id,
              'ellipse',
              (sh.cx ?? 0) - rx,
              (sh.cy ?? 0) - ry + yOffset,
              rx * 2,
              ry * 2,
              s.color,
              strokeWidth,
              opacity
            ),
            strokeStyle,
          });
          continue;
        }
        if ((sh.kind === 'rectangle' || sh.kind === 'diamond') && sh.points.length >= 3) {
          const [minX, maxX] = minMaxNums(sh.points.map((p) => p.x));
          const [minY, maxY] = minMaxNums(sh.points.map((p) => p.y));
          elements.push({
            ...makeBaseElement(
              s.id,
              sh.kind,
              minX,
              minY + yOffset,
              Math.max(4, maxX - minX),
              Math.max(4, maxY - minY),
              s.color,
              strokeWidth,
              opacity
            ),
            strokeStyle,
          });
          continue;
        }
        if ((sh.kind === 'triangle' || sh.kind === 'polygon') && sh.points.length >= 3) {
          const p0 = sh.points[0];
          const rel: [number, number][] = sh.points.map((p) => [p.x - p0.x, p.y - p0.y]);
          rel.push([0, 0]);
          const [minRx, maxRx] = minMaxNums(rel.map((p) => p[0]));
          const [minRy, maxRy] = minMaxNums(rel.map((p) => p[1]));
          elements.push({
            ...makeBaseElement(
              s.id,
              'line',
              p0.x,
              p0.y + yOffset,
              Math.max(4, maxRx - minRx),
              Math.max(4, maxRy - minRy),
              s.color,
              strokeWidth,
              opacity
            ),
            strokeStyle,
            points: rel,
            endArrowhead: null,
          });
          continue;
        }
        if (
          (sh.kind === 'line' || sh.kind === 'arrow' || sh.kind === 'doubleArrow') &&
          sh.points.length >= 2
        ) {
          const p0 = sh.points[0];
          const rel = sh.points.map((p) => [p.x - p0.x, p.y - p0.y] as [number, number]);
          elements.push({
            ...makeBaseElement(
              s.id,
              sh.kind === 'line' ? 'line' : 'arrow',
              p0.x,
              p0.y + yOffset,
              Math.abs(sh.points[sh.points.length - 1].x - p0.x),
              Math.abs(sh.points[sh.points.length - 1].y - p0.y),
              s.color,
              strokeWidth,
              opacity
            ),
            strokeStyle,
            points: rel,
            startArrowhead: sh.kind === 'doubleArrow' ? 'arrow' : null,
            endArrowhead: sh.kind === 'arrow' || sh.kind === 'doubleArrow' ? 'arrow' : null,
          });
          continue;
        }
      }

      if (s.points.length === 0) continue;
      const p0 = s.points[0];
      const relPoints = s.points.map((p) => [p.x - p0.x, p.y - p0.y] as [number, number]);
      const [minRx, maxRx] = minMaxNums(relPoints.map((p) => p[0]));
      const [minRy, maxRy] = minMaxNums(relPoints.map((p) => p[1]));
      elements.push({
        ...makeBaseElement(
          s.id,
          'freedraw',
          p0.x,
          p0.y + yOffset,
          Math.max(1, maxRx - minRx),
          Math.max(1, maxRy - minRy),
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

export function exportNotebookToExcalidraw(
  notebook: Notebook,
  pageOnly?: Page
): Promise<SaveFileResult> {
  const json = exportNotebookToExcalidrawJson(notebook, pageOnly);
  const blob = new Blob([json], { type: 'application/json' });
  return saveExportedBlob(blob, `${notebook.title || 'InkFolio'}.excalidraw`);
}

export function importExcalidrawJson(rawJson: string, filename: string): Notebook {
  const parsed = JSON.parse(rawJson) as Partial<ExcalidrawDocument>;
  if (parsed.type !== 'excalidraw' || !Array.isArray(parsed.elements)) {
    throw new Error('Tệp không phải định dạng Excalidraw hợp lệ');
  }

  const activeElements = parsed.elements.filter(
    (el) => el && !el.isDeleted && Number.isFinite(el.x) && Number.isFinite(el.y)
  );

  // Compute bounding box to normalize negative/large scene coordinates onto InkFolio page
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const el of activeElements) {
    const w = Number.isFinite(el.width) ? el.width : 0;
    const h = Number.isFinite(el.height) ? el.height : 0;
    minX = Math.min(minX, el.x, el.x + w);
    minY = Math.min(minY, el.y, el.y + h);
    maxX = Math.max(maxX, el.x, el.x + w);
    maxY = Math.max(maxY, el.y, el.y + h);
    if (Array.isArray(el.points)) {
      for (const pt of el.points) {
        if (!Array.isArray(pt) || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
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
      typeof el.opacity === 'number' && Number.isFinite(el.opacity)
        ? Math.max(0.1, Math.min(1, el.opacity / 100))
        : 1;
    const rawStrokeWidth =
      typeof el.strokeWidth === 'number' && Number.isFinite(el.strokeWidth) && el.strokeWidth > 0
        ? el.strokeWidth
        : 2;
    const size = Math.max(1.8, rawStrokeWidth * 1.4);
    const tool: PenTool = opacity < 0.6 ? 'highlighter' : 'ballpoint';
    const dashed = el.strokeStyle === 'dashed' || el.strokeStyle === 'dotted';

    if (el.type === 'text' && typeof el.text === 'string') {
      const rawW = Number.isFinite(el.width) && el.width > 0 ? el.width : 240;
      const rawH = Number.isFinite(el.height) && el.height > 0 ? el.height : 60;
      const rawFontSize =
        typeof el.fontSize === 'number' && Number.isFinite(el.fontSize) && el.fontSize > 0
          ? el.fontSize
          : 16;
      textBlocks.push({
        id: `txt-${crypto.randomUUID()}`,
        x: el.x * scale + shiftX,
        y: el.y * scale + shiftY,
        width: Math.max(140, rawW * scale),
        height: Math.max(48, rawH * scale),
        content: el.text,
        fontSize: Math.max(11, Math.round(rawFontSize * scale)),
        color,
        bgColor: 'transparent',
      });
      continue;
    }

    if (el.type === 'freedraw' && Array.isArray(el.points) && el.points.length > 0) {
      const validPts = el.points.filter(
        (pt): pt is [number, number] =>
          Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1])
      );
      if (validPts.length === 0) continue;
      const points: StrokePoint[] = validPts.map((pt, idx) => {
        const rawP = el.pressures?.[idx];
        const pressure =
          typeof rawP === 'number' && Number.isFinite(rawP)
            ? Math.max(0, Math.min(1, rawP))
            : 0.5;
        return {
          x: (el.x + pt[0]) * scale + shiftX,
          y: (el.y + pt[1]) * scale + shiftY,
          pressure,
          tiltX: 0,
          tiltY: 0,
          t: t0 + idx * 14,
        };
      });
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
      const validPts = el.points.filter(
        (pt): pt is [number, number] =>
          Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1])
      );
      if (validPts.length < 2) continue;
      const absPts = validPts.map((pt) => ({
        x: (el.x + pt[0]) * scale + shiftX,
        y: (el.y + pt[1]) * scale + shiftY,
      }));
      const hasStart = Boolean(el.startArrowhead);
      const hasEnd = Boolean(el.endArrowhead);
      const kind: 'line' | 'arrow' | 'doubleArrow' =
        hasStart && hasEnd
          ? 'doubleArrow'
          : el.type === 'arrow' || hasEnd || hasStart
            ? 'arrow'
            : 'line';
      const shape = { kind, points: absPts, ...(dashed ? { dashed: true } : {}) };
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
      const rawW = Number.isFinite(el.width) && el.width !== 0 ? el.width : 60;
      const rawH = Number.isFinite(el.height) && el.height !== 0 ? el.height : 40;
      const x0 = Math.min(el.x, el.x + rawW) * scale + shiftX;
      const y0 = Math.min(el.y, el.y + rawH) * scale + shiftY;
      const w = Math.abs(rawW) * scale;
      const h = Math.abs(rawH) * scale;
      const pts = [
        { x: x0, y: y0 },
        { x: x0 + w, y: y0 },
        { x: x0 + w, y: y0 + h },
        { x: x0, y: y0 + h },
      ];
      const shape = { kind: 'rectangle' as const, points: pts, ...(dashed ? { dashed: true } : {}) };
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

    if (el.type === 'diamond') {
      const rawW = Number.isFinite(el.width) && el.width !== 0 ? el.width : 60;
      const rawH = Number.isFinite(el.height) && el.height !== 0 ? el.height : 40;
      const x0 = Math.min(el.x, el.x + rawW) * scale + shiftX;
      const y0 = Math.min(el.y, el.y + rawH) * scale + shiftY;
      const w = Math.abs(rawW) * scale;
      const h = Math.abs(rawH) * scale;
      const cx = x0 + w / 2;
      const cy = y0 + h / 2;
      const pts = [
        { x: cx, y: y0 },
        { x: x0 + w, y: cy },
        { x: cx, y: y0 + h },
        { x: x0, y: cy },
      ];
      const shape = { kind: 'diamond' as const, points: pts, ...(dashed ? { dashed: true } : {}) };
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
      const rawW = Number.isFinite(el.width) && el.width !== 0 ? el.width : 60;
      const rawH = Number.isFinite(el.height) && el.height !== 0 ? el.height : 60;
      const rx = Math.max(8, (Math.abs(rawW) * scale) / 2);
      const ry = Math.max(8, (Math.abs(rawH) * scale) / 2);
      const cx = Math.min(el.x, el.x + rawW) * scale + shiftX + rx;
      const cy = Math.min(el.y, el.y + rawH) * scale + shiftY + ry;
      const shape = {
        kind: 'ellipse' as const,
        points: [],
        cx,
        cy,
        rx,
        ry,
        ...(dashed ? { dashed: true } : {}),
      };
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
