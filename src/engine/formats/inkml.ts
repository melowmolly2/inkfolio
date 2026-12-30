import type { Notebook, Page, PenTool, Stroke, StrokePoint } from '../../types/note';
import { saveExportedBlob, type SaveFileResult } from '../saveFile';
import { isClosedShapeKind } from '../shapeBuilder';
import { computeBBox } from '../strokeRenderer';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getAttr(attrStr: string, name: string, fallback = ''): string {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrStr);
  return m ? (m[1] ?? m[2] ?? fallback) : fallback;
}

function getBrushProp(body: string, propName: string): string {
  const tagRe = /<brushProperty\b([^>]*)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(body)) !== null) {
    if (getAttr(m[1], 'name').toLowerCase() === propName.toLowerCase()) {
      return getAttr(m[1], 'value');
    }
  }
  return '';
}

export function exportNotebookToInkMLString(notebook: Notebook): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ink xmlns="http://www.w3.org/2003/InkML">',
    '  <definitions>',
    '    <traceFormat xml:id="tf-inkfolio">',
    '      <channel name="X" type="decimal" units="px" />',
    '      <channel name="Y" type="decimal" units="px" />',
    '      <channel name="F" type="decimal" min="0" max="1" />',
    '    </traceFormat>',
  ];

  const brushIds = new Map<string, string>();
  const brushDefs: string[] = [];

  const getBrushId = (tool: PenTool, color: string, size: number) => {
    const key = `${tool}|${color}|${size.toFixed(1)}`;
    const existing = brushIds.get(key);
    if (existing) return existing;
    const id = `brush-${brushIds.size + 1}`;
    brushIds.set(key, id);
    brushDefs.push(
      `    <brush xml:id="${id}">`,
      `      <brushProperty name="color" value="${escapeXml(color)}" />`,
      `      <brushProperty name="width" value="${size.toFixed(2)}" units="px" />`,
      `      <brushProperty name="tip" value="${tool === 'highlighter' ? 'rectangular' : 'ellipse'}" />`,
      `      <annotation type="inkfolioTool">${tool}</annotation>`,
      '    </brush>'
    );
    return id;
  };

  const traceGroups: string[] = [];
  let yOffset = 0;

  for (const page of notebook.pages) {
    traceGroups.push(`  <traceGroup xml:id="${escapeXml(page.id)}">`);
    for (const stroke of page.strokes) {
      const bId = getBrushId(stroke.tool, stroke.color, stroke.size);
      let pts: { x: number; y: number; pressure: number }[];
      if (stroke.shape?.kind === 'circle' || stroke.shape?.kind === 'ellipse') {
        const cx = stroke.shape.cx ?? 0;
        const cy = stroke.shape.cy ?? 0;
        const rx = stroke.shape.rx ?? 10;
        const ry = stroke.shape.ry ?? rx;
        const rot = stroke.shape.rotation ?? 0;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        pts = [];
        for (let i = 0; i <= 36; i++) {
          const a = (i / 36) * Math.PI * 2;
          const lx = rx * Math.cos(a);
          const ly = ry * Math.sin(a);
          pts.push({
            x: cx + lx * cos - ly * sin,
            y: cy + lx * sin + ly * cos,
            pressure: 0.5,
          });
        }
      } else if (stroke.shape && stroke.shape.points.length >= 2) {
        const shapePts = stroke.shape.points.map((p) => ({ x: p.x, y: p.y, pressure: 0.5 }));
        if (isClosedShapeKind(stroke.shape.kind)) {
          shapePts.push(shapePts[0]);
        }
        pts = shapePts;
      } else {
        pts = stroke.points;
      }
      if (pts.length === 0) continue;
      const traceBody = pts
        .map((p) => `${p.x.toFixed(1)} ${(p.y + yOffset).toFixed(1)} ${p.pressure.toFixed(3)}`)
        .join(', ');
      traceGroups.push(
        `    <trace traceFormatRef="#tf-inkfolio" brushRef="#${bId}">${traceBody}</trace>`
      );
    }
    traceGroups.push('  </traceGroup>');
    yOffset += page.height + 40;
  }

  lines.push(...brushDefs);
  lines.push('  </definitions>');
  lines.push(...traceGroups);
  lines.push('</ink>');
  return lines.join('\n');
}

export function exportNotebookToInkML(notebook: Notebook): Promise<SaveFileResult> {
  const xml = exportNotebookToInkMLString(notebook);
  const blob = new Blob([xml], { type: 'application/inkml+xml;charset=utf-8' });
  return saveExportedBlob(blob, `${notebook.title || 'InkFolio'}.inkml`);
}

interface ParsedBrush {
  color: string;
  size: number;
  tool: PenTool;
}

export function importInkMLString(xml: string, filename: string): Notebook {
  const brushes = new Map<string, ParsedBrush>();
  const brushRegex = /<brush\s+([^>]*)>([\s\S]*?)<\/brush>/gi;
  let bMatch: RegExpExecArray | null;

  while ((bMatch = brushRegex.exec(xml)) !== null) {
    const id = getAttr(bMatch[1], 'xml:id') || getAttr(bMatch[1], 'id');
    if (!id) continue;
    const body = bMatch[2];
    const colorVal = getBrushProp(body, 'color');
    const widthVal = getBrushProp(body, 'width');
    const toolM = /<annotation[^>]*type\s*=\s*(?:"inkfolioTool"|'inkfolioTool')[^>]*>([^<]+)<\/annotation>/i.exec(body);
    const tipVal = getBrushProp(body, 'tip');

    const tool: PenTool =
      toolM?.[1] === 'highlighter' || tipVal === 'rectangular'
        ? 'highlighter'
        : toolM?.[1] === 'fountain' || toolM?.[1] === 'pencil'
          ? (toolM[1] as PenTool)
          : 'ballpoint';

    brushes.set(id.replace(/^#/, ''), {
      color: colorVal || '#18181b',
      size: Math.max(1.5, parseFloat(widthVal || '3') || 3),
      tool,
    });
  }

  const rawStrokes: { points: StrokePoint[]; brush: ParsedBrush }[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const t0 = Date.now();

  const traceRegex = /<trace\b([^>]*)>([\s\S]*?)<\/trace>/gi;
  let tMatch: RegExpExecArray | null;
  while ((tMatch = traceRegex.exec(xml)) !== null) {
    const attrs = tMatch[1];
    const body = tMatch[2].trim();
    if (!body) continue;

    const brushRef = getAttr(attrs, 'brushRef', '').replace(/^#/, '');
    const brush = brushes.get(brushRef) ?? {
      color: '#18181b',
      size: 3,
      tool: 'ballpoint' as PenTool,
    };

    const samples = body.split(',');
    const pts: StrokePoint[] = [];
    samples.forEach((sample, idx) => {
      const nums = sample
        .trim()
        .split(/\s+/)
        .map(Number)
        .filter((n) => Number.isFinite(n));
      if (nums.length >= 2) {
        const x = nums[0];
        const y = nums[1];
        const p = nums.length >= 3 ? Math.max(0.05, Math.min(1, nums[2])) : 0.5;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        pts.push({ x, y, pressure: p, tiltX: 0, tiltY: 0, t: t0 + idx * 14 });
      }
    });
    if (pts.length > 0) {
      rawStrokes.push({ points: pts, brush });
    }
  }

  if (rawStrokes.length === 0) {
    throw new Error('Không tìm thấy nét vẽ (<trace>) trong tệp InkML');
  }

  const pageW = 794;
  const spanW = Math.max(100, maxX - minX);
  const needsScale = minX < 0 || minY < 0 || maxX > pageW - 40;
  const scale = needsScale && spanW > pageW - 80 ? (pageW - 80) / spanW : 1;
  const shiftX = needsScale ? 40 - minX * scale : 0;
  const shiftY = needsScale && minY < 0 ? 40 - minY * scale : 0;

  const strokes: Stroke[] = rawStrokes.map(({ points, brush }) => {
    const mapped = points.map((p) => ({
      ...p,
      x: p.x * scale + shiftX,
      y: p.y * scale + shiftY,
    }));
    return {
      id: `inkml-${crypto.randomUUID()}`,
      tool: brush.tool,
      color: brush.color,
      size: brush.size,
      opacity: brush.tool === 'highlighter' ? 0.42 : 1,
      points: mapped,
      bbox: computeBBox(mapped, Math.max(8, brush.size * 2)),
    };
  });

  const pageH = Math.max(1123, Math.ceil(maxY * scale + shiftY + 80));
  const page: Page = {
    id: `page-${crypto.randomUUID()}`,
    width: pageW,
    height: Math.min(12000, pageH),
    template: 'ruled',
    lineSpacing: 32,
    strokes,
    textBlocks: [],
    imageBlocks: [],
  };

  const title = filename.replace(/\.inkml$/i, '') || 'Sổ InkML';
  const now = Date.now();
  return {
    id: `nb-${crypto.randomUUID()}`,
    title,
    folderId: null,
    tags: ['inkml'],
    coverColor: '#d97706',
    defaultTemplate: 'ruled',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: now,
    updatedAt: now,
    pages: [page],
  };
}
