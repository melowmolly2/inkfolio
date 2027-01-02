import { getAsset, saveAsset } from '../storage/db';
import type { CustomPaperTemplate } from '../types/note';
import { compressImageBlobToWebp } from './imageRender';

export const MAX_CUSTOM_PAPER_TEMPLATES = 24;

export function sanitizeCustomTemplateName(filename: string, fallback = 'Template'): string {
  const withoutExt = filename.replace(/\.[^/.]+$/, '').trim();
  return withoutExt.slice(0, 48) || fallback;
}

async function readImageDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  if (typeof URL === 'undefined' || typeof Image === 'undefined') {
    return { width: 794, height: 1123 };
  }
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<{ width: number; height: number }>((resolve) => {
      const img = new Image();
      img.onload = () =>
        resolve({
          width: img.naturalWidth || 794,
          height: img.naturalHeight || 1123,
        });
      img.onerror = () => resolve({ width: 794, height: 1123 });
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function rasterizePdfFirstPageToBlob(
  file: File
): Promise<{ blob: Blob; width: number; height: number }> {
  const tempAssetId = `tmp-pdf-tpl-${crypto.randomUUID()}`;
  await saveAsset({
    id: tempAssetId,
    mimeType: 'application/pdf',
    name: file.name,
    blob: file,
    createdAt: Date.now(),
  });
  const { renderPdfPageToCanvas } = await import('./pdfImport');
  const canvas = document.createElement('canvas');
  canvas.width = 1588;
  canvas.height = 2246;
  try {
    await renderPdfPageToCanvas(tempAssetId, 1, canvas, 794, 2, () => false);
    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (!pngBlob) throw new Error('Failed to rasterize PDF page');
    return { blob: pngBlob, width: 794, height: 1123 };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Imports an image (PNG/JPG/WebP/SVG) or PDF (page 1) as a reusable CustomPaperTemplate
 * persisted in IndexedDB.
 */
export async function createCustomPaperTemplateFromFile(
  file: File,
  customName?: string
): Promise<CustomPaperTemplate> {
  const isPdf =
    file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

  let rawBlob: Blob = file;
  let width = 794;
  let height = 1123;

  if (isPdf) {
    const rendered = await rasterizePdfFirstPageToBlob(file);
    rawBlob = rendered.blob;
    width = rendered.width;
    height = rendered.height;
  } else {
    const dims = await readImageDimensions(file);
    width = dims.width;
    height = dims.height;
  }

  let finalBlob: Blob = rawBlob;
  let finalMimeType = rawBlob.type || 'image/png';
  try {
    const compressed = await compressImageBlobToWebp(rawBlob, 1600, 0.86);
    if (compressed?.blob && compressed.blob.size > 0) {
      finalBlob = compressed.blob;
      finalMimeType = compressed.mimeType || compressed.blob.type || finalMimeType;
    }
  } catch {
    // Keep original blob if WebP compression is unavailable (e.g. headless env)
  }

  const assetId = `paper-tpl-${crypto.randomUUID()}`;
  const name = customName?.trim() || sanitizeCustomTemplateName(file.name);
  const createdAt = Date.now();

  await saveAsset({
    id: assetId,
    mimeType: finalMimeType,
    name,
    blob: finalBlob,
    createdAt,
  });

  return {
    id: `ctpl-${crypto.randomUUID()}`,
    name,
    assetId,
    width,
    height,
    createdAt,
  };
}

/**
 * Loads and decodes a saved CustomPaperTemplate image from IndexedDB for canvas rendering.
 */
export async function loadCustomPaperTemplateBitmap(
  assetId: string
): Promise<{ img: HTMLImageElement; revoke: () => void } | null> {
  const asset = await getAsset(assetId);
  if (!asset) return null;
  const url = URL.createObjectURL(asset.blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode custom paper template'));
      el.src = url;
    });
    return { img, revoke: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}
