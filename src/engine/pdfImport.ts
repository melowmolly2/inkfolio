import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Page } from '../types/note';
import { getAsset, saveAsset } from '../storage/db';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

const pdfDocCache = new Map<string, Promise<PDFDocumentProxy>>();

export async function getPdfDocument(assetId: string): Promise<PDFDocumentProxy> {
  const cached = pdfDocCache.get(assetId);
  if (cached) return cached;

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
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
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
