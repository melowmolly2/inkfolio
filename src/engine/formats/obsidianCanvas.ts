import type { Notebook, Page, Stroke, TextBlock } from '../../types/note';
import { PAGE_DIMENSIONS } from '../../types/note';
import { computeShapeBBox } from '../strokeRenderer';

interface CanvasNode {
  id: string;
  type: 'text' | 'file' | 'link' | 'group';
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  text?: string;
  file?: string;
  subpath?: string;
  url?: string;
  label?: string;
}

interface CanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: 'top' | 'right' | 'bottom' | 'left';
  toNode: string;
  toSide?: 'top' | 'right' | 'bottom' | 'left';
  color?: string;
  label?: string;
}

interface CanvasDocument {
  nodes?: CanvasNode[];
  edges?: CanvasEdge[];
}

const PRESET_COLORS: Record<string, string> = {
  '1': '#dc2626',
  '2': '#ea580c',
  '3': '#ca8a04',
  '4': '#16a34a',
  '5': '#0284c7',
  '6': '#7c3aed',
};

function resolveCanvasColor(raw?: unknown, fallback = '#2563eb'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (Object.hasOwn(PRESET_COLORS, trimmed)) return PRESET_COLORS[trimmed];
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed) ? trimmed : fallback;
}

function anchorPoint(
  node: CanvasNode,
  side?: 'top' | 'right' | 'bottom' | 'left'
): { x: number; y: number } {
  switch (side) {
    case 'top':
      return { x: node.x + node.width / 2, y: node.y };
    case 'bottom':
      return { x: node.x + node.width / 2, y: node.y + node.height };
    case 'left':
      return { x: node.x, y: node.y + node.height / 2 };
    case 'right':
      return { x: node.x + node.width, y: node.y + node.height / 2 };
    default:
      return { x: node.x + node.width / 2, y: node.y + node.height / 2 };
  }
}

/**
 * Import an Obsidian JSON Canvas (`.canvas`) file into an InkFolio notebook.
 */
export function importObsidianCanvasJson(jsonText: string, fileName = 'board.canvas'): Notebook {
  const parsed = JSON.parse(jsonText) as CanvasDocument | null;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Tệp Obsidian Canvas không hợp lệ.');
  }
  const nodes = (Array.isArray(parsed.nodes) ? parsed.nodes : []).filter(
    (n) =>
      n &&
      typeof n === 'object' &&
      Number.isFinite(n.x) &&
      Number.isFinite(n.y) &&
      Number.isFinite(n.width) &&
      Number.isFinite(n.height)
  );
  const edges = Array.isArray(parsed.edges) ? parsed.edges : [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.width > maxX) maxX = n.x + n.width;
    if (n.y + n.height > maxY) maxY = n.y + n.height;
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 700;
    maxY = 700;
  }

  const rawW = Math.max(240, maxX - minX);
  const rawH = Math.max(240, maxY - minY);
  const pageW = Math.max(PAGE_DIMENSIONS.a4.width, Math.min(1400, Math.round(rawW + 80)));
  const scale = Math.min((pageW - 80) / rawW, (2500 - 80) / rawH);
  const pageH = Math.max(PAGE_DIMENSIONS.a4.height, Math.round(rawH * scale + 80));

  const tx = (x: number) => 40 + (x - minX) * scale;
  const ty = (y: number) => 40 + (y - minY) * scale;

  const strokes: Stroke[] = [];
  const textBlocks: TextBlock[] = [];
  const nodeMap = new Map<string, CanvasNode>();

  for (const node of nodes) {
    nodeMap.set(node.id, node);
    const x = tx(node.x);
    const y = ty(node.y);
    const w = Math.max(48, node.width * scale);
    const h = Math.max(36, node.height * scale);
    const color = resolveCanvasColor(node.color, node.type === 'group' ? '#64748b' : '#18181b');

    if (node.type === 'group') {
      const rectPts = [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ];
      const shape = { kind: 'rectangle' as const, points: rectPts };
      strokes.push({
        id: `canvas-group-${crypto.randomUUID()}`,
        tool: 'ballpoint',
        color,
        size: 2.5,
        opacity: 0.75,
        points: [],
        shape,
        bbox: computeShapeBBox(shape, 10),
        usePressure: false,
      });
      if (node.label) {
        textBlocks.push({
          id: `canvas-lbl-${crypto.randomUUID()}`,
          x: x + 8,
          y: Math.max(8, y - 24),
          width: Math.min(360, w),
          height: 30,
          content: `**${node.label}**`,
          fontSize: 13,
          color,
          bgColor: 'transparent',
        });
      }
      continue;
    }

    let content = '';
    if (node.type === 'text') {
      content = node.text ?? '';
    } else if (node.type === 'file') {
      content = `File: \`${node.file ?? ''}${node.subpath ?? ''}\``;
    } else if (node.type === 'link') {
      content = node.url ?? '';
    }

    // Also outline card lightly so visual boundary matches canvas layout
    const cardRect = [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ];
    const cardShape = { kind: 'rectangle' as const, points: cardRect };
    strokes.push({
      id: `canvas-card-${crypto.randomUUID()}`,
      tool: 'ballpoint',
      color: node.color ? color : '#94a3b8',
      size: 2,
      opacity: 0.65,
      points: [],
      shape: cardShape,
      bbox: computeShapeBBox(cardShape, 8),
      usePressure: false,
    });

    textBlocks.push({
      id: `canvas-node-${crypto.randomUUID()}`,
      x: x + 6,
      y: y + 6,
      width: Math.max(80, w - 12),
      height: Math.max(40, h - 12),
      content: content || '(Trống)',
      fontSize: 13,
      color,
      bgColor: 'transparent',
    });
  }

  for (const edge of edges) {
    const from = nodeMap.get(edge.fromNode);
    const to = nodeMap.get(edge.toNode);
    if (!from || !to) continue;

    const p0Raw = anchorPoint(from, edge.fromSide);
    const p1Raw = anchorPoint(to, edge.toSide);
    const p0 = { x: tx(p0Raw.x), y: ty(p0Raw.y) };
    const p1 = { x: tx(p1Raw.x), y: ty(p1Raw.y) };
    const color = resolveCanvasColor(edge.color, '#2563eb');
    const shape = { kind: 'arrow' as const, points: [p0, p1] };

    strokes.push({
      id: `canvas-edge-${crypto.randomUUID()}`,
      tool: 'ballpoint',
      color,
      size: 2.8,
      opacity: 0.9,
      points: [],
      shape,
      bbox: computeShapeBBox(shape, 10),
      usePressure: false,
    });

    if (edge.label) {
      textBlocks.push({
        id: `canvas-edge-lbl-${crypto.randomUUID()}`,
        x: (p0.x + p1.x) / 2 - 40,
        y: (p0.y + p1.y) / 2 - 14,
        width: 140,
        height: 28,
        content: edge.label,
        fontSize: 12,
        color,
        bgColor: 'transparent',
      });
    }
  }

  const page: Page = {
    id: `page-${crypto.randomUUID()}`,
    width: pageW,
    height: pageH,
    template: 'grid',
    lineSpacing: 28,
    strokes,
    textBlocks,
    imageBlocks: [],
  };

  const title = fileName.replace(/\.(canvas|json)$/i, '') || 'Obsidian Canvas';
  const now = Date.now();
  return {
    id: `nb-${crypto.randomUUID()}`,
    title,
    folderId: null,
    tags: ['canvas', 'obsidian'],
    coverColor: '#7c3aed',
    defaultTemplate: 'grid',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: now,
    updatedAt: now,
    pages: [page],
  };
}
