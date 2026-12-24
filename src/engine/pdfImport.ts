import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Page, Stroke } from '../types/note';
import { getAsset, saveAsset } from '../storage/db';
import { computeBBox } from './strokeRenderer';

let pdfjsLibPromise: Promise<typeof import('pdfjs-dist')> | null = null;

async function loadPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('pdfjs-dist').then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url
      ).toString();
      return mod;
    });
  }
  return pdfjsLibPromise;
}

export interface PdfOutlineNode {
  title: string;
  pageIndex: number | null; // 1-based PDF page index
  items: PdfOutlineNode[];
}

export interface PdfTextMatch {
  pageIndex: number; // 1-based PDF page index
  snippet: string;
  matchIndex: number;
}

export interface PdfTextRun {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  angle: number;
}

export interface PdfLinkAnnotation {
  x: number;
  y: number;
  width: number;
  height: number;
  destPageIndex: number | null; // 1-based PDF page index
  url: string | null;
}

export interface PdfPageLayerData {
  textRuns: PdfTextRun[];
  links: PdfLinkAnnotation[];
}

export interface PdfLogicalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function sanitizePdfLinkUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return /^(https?:\/\/|mailto:)/i.test(trimmed) ? trimmed : null;
}

export function buildPdfHighlightStrokes(
  rects: PdfLogicalRect[],
  color = '#fde047'
): Stroke[] {
  const valid = rects
    .filter(
      (r) =>
        Number.isFinite(r.x) &&
        Number.isFinite(r.y) &&
        Number.isFinite(r.width) &&
        Number.isFinite(r.height) &&
        r.width >= 2 &&
        r.height >= 2
    )
    .map((r) => ({ ...r, cy: r.y + r.height / 2 }))
    .sort((a, b) => (Math.abs(a.cy - b.cy) > 4 ? a.cy - b.cy : a.x - b.x));

  if (valid.length === 0) return [];

  const merged: Array<{ x: number; y: number; width: number; height: number; cy: number }> = [];
  for (const r of valid) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.cy - r.cy) <= Math.max(prev.height, r.height) * 0.55 &&
      r.x <= prev.x + prev.width + 14
    ) {
      const minX = Math.min(prev.x, r.x);
      const maxX = Math.max(prev.x + prev.width, r.x + r.width);
      const minY = Math.min(prev.y, r.y);
      const maxY = Math.max(prev.y + prev.height, r.y + r.height);
      prev.x = minX;
      prev.y = minY;
      prev.width = maxX - minX;
      prev.height = maxY - minY;
      prev.cy = minY + prev.height / 2;
    } else {
      merged.push({ ...r });
    }
  }

  const now = Date.now();
  return merged.map((rect, idx) => {
    const size = Math.max(8, Math.min(28, Math.round(rect.height * 0.85)));
    const pts = [
      { x: rect.x, y: rect.cy, pressure: 0.5, tiltX: 0, tiltY: 0, t: now + idx * 2 },
      { x: rect.x + rect.width, y: rect.cy, pressure: 0.5, tiltX: 0, tiltY: 0, t: now + idx * 2 + 1 },
    ];
    return {
      id: `pdf-hl-${crypto.randomUUID()}`,
      tool: 'highlighter' as const,
      color,
      size,
      opacity: 0.42,
      points: pts,
      bbox: computeBBox(pts, Math.max(8, size * 1.6)),
      usePressure: false,
    };
  });
}

const MAX_CACHED_PDF_DOCS = 5;
const pdfDocCache = new Map<string, Promise<PDFDocumentProxy>>();
const pdfOutlineCache = new Map<string, Promise<PdfOutlineNode[]>>();
const pdfTextCache = new Map<string, Promise<Map<number, string>>>();
const pdfLayerCache = new Map<string, Promise<PdfPageLayerData>>();

function evictOldestPdfDocsIfNeeded(): void {
  while (pdfDocCache.size > MAX_CACHED_PDF_DOCS) {
    const oldestKey = pdfDocCache.keys().next().value;
    if (oldestKey === undefined) break;
    const evictedPromise = pdfDocCache.get(oldestKey);
    pdfDocCache.delete(oldestKey);
    pdfOutlineCache.delete(oldestKey);
    pdfTextCache.delete(oldestKey);
    for (const key of Array.from(pdfLayerCache.keys())) {
      if (key.startsWith(`${oldestKey}:`)) {
        pdfLayerCache.delete(key);
      }
    }
    evictedPromise
      ?.then(async (doc) => {
        await doc.cleanup?.();
        await (doc as unknown as { destroy?: () => Promise<void> }).destroy?.();
      })
      .catch(() => {
        // Ignore cleanup errors for partially loaded PDFs
      });
  }
}

export async function getPdfDocument(assetId: string): Promise<PDFDocumentProxy> {
  const cached = pdfDocCache.get(assetId);
  if (cached) {
    // Refresh LRU recency order
    pdfDocCache.delete(assetId);
    pdfDocCache.set(assetId, cached);
    return cached;
  }

  const promise = (async () => {
    try {
      const asset = await getAsset(assetId);
      if (!asset) throw new Error(`Không tìm thấy dữ liệu PDF (${assetId})`);
      const buffer = await asset.blob.arrayBuffer();
      const pdfjsLib = await loadPdfJs();
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
      return await loadingTask.promise;
    } catch (err) {
      pdfDocCache.delete(assetId);
      throw err;
    }
  })();

  pdfDocCache.set(assetId, promise);
  evictOldestPdfDocsIfNeeded();
  return promise;
}

async function resolveOutlineDestToPageIndex(
  doc: PDFDocumentProxy,
  dest: string | unknown[] | null | undefined
): Promise<number | null> {
  if (!dest) return null;
  try {
    const resolved = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(resolved) || resolved.length === 0) return null;
    const ref = resolved[0];
    if (typeof ref === 'number') {
      return ref + 1;
    }
    if (ref && typeof ref === 'object') {
      const idx = await doc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
      return idx + 1;
    }
  } catch {
    // Ignore malformed PDF outline destinations
  }
  return null;
}

interface RawOutlineItem {
  title?: string;
  dest?: string | unknown[] | null;
  items?: RawOutlineItem[];
}

async function convertOutlineItems(
  doc: PDFDocumentProxy,
  items: RawOutlineItem[]
): Promise<PdfOutlineNode[]> {
  const result: PdfOutlineNode[] = [];
  for (const item of items) {
    const pageIndex = await resolveOutlineDestToPageIndex(doc, item.dest);
    const children =
      Array.isArray(item.items) && item.items.length > 0
        ? await convertOutlineItems(doc, item.items)
        : [];
    result.push({
      title: (item.title ?? '').trim() || 'Untitled',
      pageIndex,
      items: children,
    });
  }
  return result;
}

export async function getPdfOutline(assetId: string): Promise<PdfOutlineNode[]> {
  const cached = pdfOutlineCache.get(assetId);
  if (cached) return cached;

  const promise = (async () => {
    try {
      const doc = await getPdfDocument(assetId);
      const raw = await doc.getOutline();
      if (!raw || raw.length === 0) return [];
      return await convertOutlineItems(doc, raw as RawOutlineItem[]);
    } catch {
      pdfOutlineCache.delete(assetId);
      return [];
    }
  })();

  pdfOutlineCache.set(assetId, promise);
  return promise;
}

export async function extractPdfPageText(assetId: string, pageIndex: number): Promise<string> {
  const doc = await getPdfDocument(assetId);
  if (pageIndex < 1 || pageIndex > doc.numPages) return '';
  const page = await doc.getPage(pageIndex);
  const content = await page.getTextContent();
  const parts: string[] = [];
  for (const item of content.items) {
    if ('str' in item && typeof item.str === 'string') {
      parts.push(item.str);
      if ('hasEOL' in item && item.hasEOL) {
        parts.push('\n');
      } else {
        parts.push(' ');
      }
    }
  }
  return parts.join('').replace(/[ \t]+/g, ' ').trim();
}

export async function extractPdfAllPagesText(assetId: string): Promise<Map<number, string>> {
  const cached = pdfTextCache.get(assetId);
  if (cached) return cached;

  const promise = (async () => {
    const map = new Map<number, string>();
    try {
      const doc = await getPdfDocument(assetId);
      for (let i = 1; i <= doc.numPages; i++) {
        const text = await extractPdfPageText(assetId, i);
        if (text) map.set(i, text);
      }
      return map;
    } catch {
      pdfTextCache.delete(assetId);
      return map;
    }
  })();

  pdfTextCache.set(assetId, promise);
  return promise;
}

export function searchPdfText(
  pagesText: Map<number, string>,
  query: string,
  maxResults = 40
): PdfTextMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const matches: PdfTextMatch[] = [];
  const sortedPages = Array.from(pagesText.entries()).sort((a, b) => a[0] - b[0]);

  for (const [pageIndex, text] of sortedPages) {
    const lower = text.toLowerCase();
    let from = 0;
    let perPageCount = 0;
    while (from < lower.length && perPageCount < 3) {
      const hit = lower.indexOf(q, from);
      if (hit === -1) break;
      const start = Math.max(0, hit - 36);
      const end = Math.min(text.length, hit + q.length + 64);
      const snippet =
        (start > 0 ? '...' : '') +
        text.slice(start, end).replace(/\s+/g, ' ').trim() +
        (end < text.length ? '...' : '');
      matches.push({ pageIndex, snippet, matchIndex: hit });
      perPageCount++;
      if (matches.length >= maxResults) return matches;
      from = hit + q.length;
    }
  }

  return matches;
}

export async function getPdfPageLayerData(
  assetId: string,
  pageIndex: number,
  logicalWidth: number
): Promise<PdfPageLayerData> {
  const cacheKey = `${assetId}:${pageIndex}:${Math.round(logicalWidth)}`;
  const cached = pdfLayerCache.get(cacheKey);
  if (cached) return cached;

  const promise = (async (): Promise<PdfPageLayerData> => {
    try {
      const [pdfjsLib, doc] = await Promise.all([loadPdfJs(), getPdfDocument(assetId)]);
      if (pageIndex < 1 || pageIndex > doc.numPages) {
        return { textRuns: [], links: [] };
      }
      const pdfPage = await doc.getPage(pageIndex);
      const baseVp = pdfPage.getViewport({ scale: 1 });
      const scale = logicalWidth / Math.max(1, baseVp.width);
      const vp = pdfPage.getViewport({ scale });

      const [textContent, annotations] = await Promise.all([
        pdfPage.getTextContent(),
        pdfPage.getAnnotations().catch(() => []),
      ]);

      const textRuns: PdfTextRun[] = [];
      for (const item of textContent.items) {
        if (!('str' in item) || typeof item.str !== 'string' || !item.str.trim()) continue;
        const tx = pdfjsLib.Util.transform(vp.transform, item.transform);
        const fontHeight = Math.hypot(tx[2], tx[3]);
        const fontSize = Math.max(6, fontHeight || 12);
        const angle = Math.atan2(tx[1], tx[0]);
        const width = Math.max(2, (item.width || 0) * scale);
        const height = Math.max(fontSize * 1.08, (item.height || 0) * scale);
        textRuns.push({
          str: item.str,
          x: tx[4],
          y: tx[5] - fontSize * 0.88,
          width,
          height,
          fontSize,
          angle: Math.abs(angle) < 0.01 ? 0 : angle,
        });
      }

      const links: PdfLinkAnnotation[] = [];
      for (const rawAnn of annotations as Array<Record<string, unknown>>) {
        if (rawAnn?.subtype !== 'Link') continue;
        const rect = rawAnn.rect;
        if (
          !Array.isArray(rect) ||
          rect.length < 4 ||
          !rect.slice(0, 4).every((v) => typeof v === 'number' && Number.isFinite(v))
        ) {
          continue;
        }
        const [ta, tb, tc, td, te, tf] = vp.transform;
        const rx1 = rect[0] as number;
        const ry1 = rect[1] as number;
        const rx2 = rect[2] as number;
        const ry2 = rect[3] as number;
        const vx1 = ta * rx1 + tc * ry1 + te;
        const vy1 = tb * rx1 + td * ry1 + tf;
        const vx2 = ta * rx2 + tc * ry2 + te;
        const vy2 = tb * rx2 + td * ry2 + tf;
        const x = Math.min(vx1, vx2);
        const y = Math.min(vy1, vy2);
        const width = Math.abs(vx2 - vx1);
        const height = Math.abs(vy2 - vy1);
        if (width < 2 || height < 2) continue;

        const url = sanitizePdfLinkUrl(rawAnn.url ?? rawAnn.unsafeUrl);
        const destPageIndex =
          !url && rawAnn.dest
            ? await resolveOutlineDestToPageIndex(doc, rawAnn.dest as string | unknown[])
            : null;

        if (!url && destPageIndex === null) continue;
        links.push({ x, y, width, height, destPageIndex, url });
      }

      return { textRuns, links };
    } catch {
      pdfLayerCache.delete(cacheKey);
      return { textRuns: [], links: [] };
    }
  })();

  pdfLayerCache.set(cacheKey, promise);
  return promise;
}

export async function importPdfFile(file: File): Promise<{ assetId: string; pages: Page[]; title: string }> {
  const assetId = `pdf-${crypto.randomUUID()}`;
  await saveAsset({
    id: assetId,
    mimeType: file.type || 'application/pdf',
    name: file.name,
    blob: file,
    createdAt: Date.now(),
  });

  const doc = await getPdfDocument(assetId);
  const pages: Page[] = [];
  const targetWidth = 794;

  for (let i = 1; i <= doc.numPages; i++) {
    const pdfPage = await doc.getPage(i);
    const vp = pdfPage.getViewport({ scale: 1 });
    const scale = targetWidth / vp.width;
    const height = Math.round(vp.height * scale);

    pages.push({
      id: `page-${crypto.randomUUID()}`,
      width: targetWidth,
      height,
      template: 'blank',
      lineSpacing: 28,
      pdfAssetId: assetId,
      pdfPageIndex: i,
      strokes: [],
      textBlocks: [],
      imageBlocks: [],
    });
  }

  const title = file.name.replace(/\.pdf$/i, '') || 'Tài liệu PDF';
  return { assetId, pages, title };
}

export async function renderPdfPageToCanvas(
  assetId: string,
  pageIndex: number,
  canvas: HTMLCanvasElement,
  logicalWidth: number,
  scaleFactor: number,
  isCancelled: () => boolean,
  signal?: AbortSignal
): Promise<void> {
  const aborted = () => Boolean(signal?.aborted) || isCancelled();
  const doc = await getPdfDocument(assetId);
  if (aborted()) return;

  const pdfPage = await doc.getPage(pageIndex);
  if (aborted()) return;

  const baseVp = pdfPage.getViewport({ scale: 1 });
  const viewport = pdfPage.getViewport({
    scale: (logicalWidth / baseVp.width) * scaleFactor,
  });

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const renderTask = pdfPage.render({
    canvasContext: ctx,
    viewport,
    canvas,
  });

  const onAbort = () => {
    try {
      renderTask.cancel();
    } catch {
      // Ignore cancellation race
    }
  };
  if (signal) {
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  }

  try {
    await renderTask.promise;
  } catch (err) {
    if ((err as { name?: string })?.name !== 'RenderingCancelledException') {
      throw err;
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}
