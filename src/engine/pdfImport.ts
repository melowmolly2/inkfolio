import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Page } from '../types/note';
import { getAsset, saveAsset } from '../storage/db';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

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

const MAX_CACHED_PDF_DOCS = 5;
const pdfDocCache = new Map<string, Promise<PDFDocumentProxy>>();
const pdfOutlineCache = new Map<string, Promise<PdfOutlineNode[]>>();
const pdfTextCache = new Map<string, Promise<Map<number, string>>>();

function evictOldestPdfDocsIfNeeded(): void {
  while (pdfDocCache.size > MAX_CACHED_PDF_DOCS) {
    const oldestKey = pdfDocCache.keys().next().value;
    if (oldestKey === undefined) break;
    const evictedPromise = pdfDocCache.get(oldestKey);
    pdfDocCache.delete(oldestKey);
    pdfOutlineCache.delete(oldestKey);
    pdfTextCache.delete(oldestKey);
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
