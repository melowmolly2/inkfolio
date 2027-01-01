import type {
  BBox,
  ImageBlock,
  Notebook,
  Page,
  PenPreset,
  PenTool,
  RulerState,
  SelectionState,
  ToolConfig,
} from '../types/note';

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

export const MAX_HISTORY = 40;
export const MAX_HISTORY_NOTEBOOKS = 3;

export function pruneHistoryMap<T>(
  history: Record<string, T>,
  activeNotebookId: string,
  activeStack: T
): Record<string, T> {
  const next: Record<string, T> = {};
  const otherKeys = Object.keys(history).filter((id) => id !== activeNotebookId);
  const keptOthers = otherKeys.slice(-(MAX_HISTORY_NOTEBOOKS - 1));
  for (const id of keptOthers) {
    next[id] = history[id];
  }
  next[activeNotebookId] = activeStack;
  return next;
}
export const FOLDER_SYNC_DEBOUNCE_MS = 10_000;

export function collectNotebookAssetIds(nb: Notebook): string[] {
  const ids: string[] = [];
  for (const p of nb.pages) {
    if (p.pdfAssetId) ids.push(p.pdfAssetId);
    for (const ib of p.imageBlocks) {
      if (ib.assetId) ids.push(ib.assetId);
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

export function getImageBlockVisualBBox(
  ib: Pick<ImageBlock, 'x' | 'y' | 'width' | 'height' | 'rotation'>
): BBox {
  const rotNorm = (((ib.rotation ?? 0) % 360) + 360) % 360;
  if (rotNorm === 90 || rotNorm === 270) {
    const cx = ib.x + ib.width / 2;
    const cy = ib.y + ib.height / 2;
    return {
      minX: cx - ib.height / 2,
      minY: cy - ib.width / 2,
      maxX: cx + ib.height / 2,
      maxY: cy + ib.width / 2,
    };
  }
  return {
    minX: ib.x,
    minY: ib.y,
    maxX: ib.x + ib.width,
    maxY: ib.y + ib.height,
  };
}

export function computeUnionBBox(
  page: Page,
  strokeIds: readonly string[] | ReadonlySet<string>,
  textIds: readonly string[] | ReadonlySet<string>,
  imageIds: readonly string[] | ReadonlySet<string>
): BBox {
  const strokeSet: ReadonlySet<string> =
    strokeIds instanceof Set ? strokeIds : new Set(strokeIds);
  const textSet: ReadonlySet<string> = textIds instanceof Set ? textIds : new Set(textIds);
  const imageSet: ReadonlySet<string> = imageIds instanceof Set ? imageIds : new Set(imageIds);

  const bbox: BBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  if (strokeSet.size > 0) {
    for (const s of page.strokes) {
      if (!strokeSet.has(s.id)) continue;
      bbox.minX = Math.min(bbox.minX, s.bbox.minX);
      bbox.minY = Math.min(bbox.minY, s.bbox.minY);
      bbox.maxX = Math.max(bbox.maxX, s.bbox.maxX);
      bbox.maxY = Math.max(bbox.maxY, s.bbox.maxY);
    }
  }
  if (textSet.size > 0) {
    for (const tb of page.textBlocks) {
      if (!textSet.has(tb.id)) continue;
      bbox.minX = Math.min(bbox.minX, tb.x);
      bbox.minY = Math.min(bbox.minY, tb.y);
      bbox.maxX = Math.max(bbox.maxX, tb.x + tb.width);
      bbox.maxY = Math.max(bbox.maxY, tb.y + tb.height);
    }
  }
  if (imageSet.size > 0) {
    for (const ib of page.imageBlocks) {
      if (!imageSet.has(ib.id)) continue;
      const ibBox = getImageBlockVisualBBox(ib);
      bbox.minX = Math.min(bbox.minX, ibBox.minX);
      bbox.minY = Math.min(bbox.minY, ibBox.minY);
      bbox.maxX = Math.max(bbox.maxX, ibBox.maxX);
      bbox.maxY = Math.max(bbox.maxY, ibBox.maxY);
    }
  }
  return bbox;
}

export function reconcileSelectionWithPage(
  selection: SelectionState,
  page: Page | undefined
): SelectionState | null {
  if (!page) return null;
  const pageStrokeIds = new Set(page.strokes.map((s) => s.id));
  const pageTextIds = new Set(page.textBlocks.map((tb) => tb.id));
  const pageImageIds = new Set(page.imageBlocks.map((ib) => ib.id));

  const strokeIds = selection.strokeIds.filter((id) => pageStrokeIds.has(id));
  const textIds = selection.textIds.filter((id) => pageTextIds.has(id));
  const imageIds = selection.imageIds.filter((id) => pageImageIds.has(id));

  if (strokeIds.length === 0 && textIds.length === 0 && imageIds.length === 0) {
    return null;
  }

  const bbox = computeUnionBBox(page, strokeIds, textIds, imageIds);
  if (
    !Number.isFinite(bbox.minX) ||
    !Number.isFinite(bbox.minY) ||
    !Number.isFinite(bbox.maxX) ||
    !Number.isFinite(bbox.maxY)
  ) {
    return null;
  }

  return {
    ...selection,
    strokeIds,
    textIds,
    imageIds,
    bbox,
  };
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
