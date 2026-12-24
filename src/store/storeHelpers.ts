import type { BBox, Notebook, Page, PenPreset, PenTool, RulerState, ToolConfig } from '../types/note';

export const DEFAULT_TOOL_CONFIGS: Record<PenTool, ToolConfig> = {
  ballpoint: { color: '#18181b', size: 3.2, opacity: 1 },
  fountain: { color: '#2563eb', size: 4.8, opacity: 1 },
  pencil: { color: '#18181b', size: 3.5, opacity: 0.9 },
  highlighter: { color: '#fde047', size: 10, opacity: 0.42 },
};

export const DEFAULT_PEN_PRESETS: PenPreset[] = [
  { id: 'preset-black', name: 'Mực đen', tool: 'ballpoint', color: '#18181b', size: 3.2, opacity: 1 },
  { id: 'preset-blue', name: 'Bút máy xanh', tool: 'fountain', color: '#2563eb', size: 4.5, opacity: 1 },
  { id: 'preset-red', name: 'Sửa bài đỏ', tool: 'ballpoint', color: '#dc2626', size: 3.2, opacity: 1 },
  { id: 'preset-hl', name: 'Dạ quang vàng', tool: 'highlighter', color: '#fde047', size: 12, opacity: 0.42 },
];

export const DEFAULT_RULER_STATE: RulerState = {
  visible: false,
  x: 397,
  y: 420,
  angle: 0,
  length: 460,
};

export const MAX_HISTORY = 60;
export const FOLDER_SYNC_DEBOUNCE_MS = 10_000;

export function collectNotebookAssetIds(nb: Notebook): string[] {
  const ids: string[] = [];
  for (const p of nb.pages) {
    if (p.pdfAssetId) ids.push(p.pdfAssetId);
    for (const ib of p.imageBlocks) {
      ids.push(ib.assetId);
    }
    if (p.audioRecordings) {
      for (const rec of p.audioRecordings) {
        ids.push(rec.assetId);
      }
    }
  }
  return ids;
}

export function collectReferencedAssetIds(notebooks: Notebook[]): Set<string> {
  const refs = new Set<string>();
  for (const nb of notebooks) {
    for (const id of collectNotebookAssetIds(nb)) {
      refs.add(id);
    }
  }
  return refs;
}

export function clonePages(pages: Page[]): Page[] {
  return structuredClone(pages);
}

export function computeUnionBBox(
  page: Page,
  strokeIds: string[],
  textIds: string[],
  imageIds: string[]
): BBox {
  const bbox: BBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const s of page.strokes) {
    if (!strokeIds.includes(s.id)) continue;
    bbox.minX = Math.min(bbox.minX, s.bbox.minX);
    bbox.minY = Math.min(bbox.minY, s.bbox.minY);
    bbox.maxX = Math.max(bbox.maxX, s.bbox.maxX);
    bbox.maxY = Math.max(bbox.maxY, s.bbox.maxY);
  }
  for (const tb of page.textBlocks) {
    if (!textIds.includes(tb.id)) continue;
    bbox.minX = Math.min(bbox.minX, tb.x);
    bbox.minY = Math.min(bbox.minY, tb.y);
    bbox.maxX = Math.max(bbox.maxX, tb.x + tb.width);
    bbox.maxY = Math.max(bbox.maxY, tb.y + tb.height);
  }
  for (const ib of page.imageBlocks) {
    if (!imageIds.includes(ib.id)) continue;
    bbox.minX = Math.min(bbox.minX, ib.x);
    bbox.minY = Math.min(bbox.minY, ib.y);
    bbox.maxX = Math.max(bbox.maxX, ib.x + ib.width);
    bbox.maxY = Math.max(bbox.maxY, ib.y + ib.height);
  }
  return bbox;
}

export function fitImageDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxW = 360,
  maxH = 480
): { w: number; h: number } {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0
  ) {
    return { w: 280, h: 200 };
  }
  const scale = Math.min(1, maxW / naturalWidth, maxH / naturalHeight);
  return {
    w: Math.max(12, Math.round(naturalWidth * scale)),
    h: Math.max(12, Math.round(naturalHeight * scale)),
  };
}
