import { getAsset, saveAsset } from '../storage/db';
import type { ImageBlock, ImageCropRect, Page, PdfClipRegion } from '../types/note';
import { normalizeImageCrop } from './imageCrop';

export interface RotatedPdfClipEmbedParams {
  boundingBox: { left: number; bottom: number; right: number; top: number };
  drawX: number;
  drawY: number;
  drawWidth: number;
  drawHeight: number;
  rotateDegCCW: number;
}

export function computeRotatedPdfClipEmbedParams(
  media: { x: number; y: number; width: number; height: number },
  sourceRotationCW: number,
  clip: PdfClipRegion,
  target: { x: number; y: number; width: number; height: number },
  blockRotationCW = 0
): RotatedPdfClipEmbedParams | null {
  const rot = ((sourceRotationCW % 360) + 360) % 360;
  if (rot !== 0 && rot !== 90 && rot !== 180 && rot !== 270) {
    return null;
  }

  const invW = 1 / Math.max(1, clip.sourcePageWidth);
  const invH = 1 / Math.max(1, clip.sourcePageHeight);
  const u0 = clip.x * invW;
  const u1 = (clip.x + clip.width) * invW;
  const v0 = clip.y * invH;
  const v1 = (clip.y + clip.height) * invH;

  let boundingBox: { left: number; bottom: number; right: number; top: number };
  if (rot === 0) {
    boundingBox = {
      left: media.x + u0 * media.width,
      right: media.x + u1 * media.width,
      bottom: media.y + (1 - v1) * media.height,
      top: media.y + (1 - v0) * media.height,
    };
  } else if (rot === 90) {
    boundingBox = {
      left: media.x + v0 * media.width,
      right: media.x + v1 * media.width,
      bottom: media.y + u0 * media.height,
      top: media.y + u1 * media.height,
    };
  } else if (rot === 180) {
    boundingBox = {
      left: media.x + (1 - u1) * media.width,
      right: media.x + (1 - u0) * media.width,
      bottom: media.y + v0 * media.height,
      top: media.y + v1 * media.height,
    };
  } else {
    boundingBox = {
      left: media.x + (1 - v1) * media.width,
      right: media.x + (1 - v0) * media.width,
      bottom: media.y + (1 - u1) * media.height,
      top: media.y + (1 - u0) * media.height,
    };
  }

  const swapAxes = rot === 90 || rot === 270;
  const drawWidth = swapAxes ? target.height : target.width;
  const drawHeight = swapAxes ? target.width : target.height;
  const rawDeg = -(rot + blockRotationCW);
  const rotateDegCCW = rawDeg === 0 ? 0 : rawDeg;
  const rad = (rotateDegCCW * Math.PI) / 180;
  const targetCx = target.x + target.width / 2;
  const targetCy = target.y + target.height / 2;
  const drawX = targetCx - (drawWidth / 2) * Math.cos(rad) + (drawHeight / 2) * Math.sin(rad);
  const drawY = targetCy - (drawWidth / 2) * Math.sin(rad) - (drawHeight / 2) * Math.cos(rad);

  return { boundingBox, drawX, drawY, drawWidth, drawHeight, rotateDegCCW };
}

export function computeCenterRotatedPdfDrawCoords(
  x: number,
  y: number,
  width: number,
  height: number,
  rotationCW = 0
): { drawX: number; drawY: number; rotateDegCCW: number } {
  const rawDeg = -rotationCW;
  const rotateDegCCW = rawDeg === 0 ? 0 : rawDeg;
  if (rotateDegCCW === 0) {
    return { drawX: x, drawY: y, rotateDegCCW: 0 };
  }
  const rad = (rotateDegCCW * Math.PI) / 180;
  const cx = x + width / 2;
  const cy = y + height / 2;
  const drawX = cx - (width / 2) * Math.cos(rad) + (height / 2) * Math.sin(rad);
  const drawY = cy - (width / 2) * Math.sin(rad) - (height / 2) * Math.cos(rad);
  return { drawX, drawY, rotateDegCCW };
}

export const DARK_INVERT_FILTER = 'invert(0.92) hue-rotate(180deg)';
export const INKFOLIO_WEB_CLIP_MIME = 'web application/x-inkfolio-clip';

export interface ImageSignature {
  width: number;
  height: number;
  samples: number[];
}

const MAX_CLIP_CACHE = 48;
const MAX_IMG_CACHE = 40;
const WEBP_MIN_BYTES = 60_000;
const WEBP_MAX_WIDTH = 2200;
const WEBP_QUALITY = 0.88;

const pdfClipCanvasCache = new Map<string, HTMLCanvasElement>();
const decodedAssetImgCache = new Map<string, HTMLImageElement>();
const blendedAssetCanvasCache = new Map<string, HTMLCanvasElement>();
const pdfClipInflight = new Map<string, Promise<HTMLCanvasElement | null>>();
const assetDrawableInflight = new Map<string, Promise<HTMLImageElement | HTMLCanvasElement | null>>();
let cacheEpoch = 0;

function releaseCanvasBackingStore(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

function isUsableDrawable(
  drawable: HTMLImageElement | HTMLCanvasElement | null | undefined
): drawable is HTMLImageElement | HTMLCanvasElement {
  if (!drawable) return false;
  if ('naturalWidth' in drawable) {
    return drawable.complete !== false && drawable.naturalWidth > 0 && drawable.naturalHeight > 0;
  }
  return drawable.width > 0 && drawable.height > 0;
}

function touchLru<T>(
  cache: Map<string, T>,
  key: string,
  value: T,
  maxSize: number
): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  while (cache.size > maxSize) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export function clearImageRenderCaches(): void {
  cacheEpoch++;
  for (const c of pdfClipCanvasCache.values()) releaseCanvasBackingStore(c);
  for (const c of blendedAssetCanvasCache.values()) releaseCanvasBackingStore(c);
  pdfClipCanvasCache.clear();
  decodedAssetImgCache.clear();
  blendedAssetCanvasCache.clear();
  pdfClipInflight.clear();
  assetDrawableInflight.clear();
}

export function knockoutWhitePaperPixels(data: Uint8ClampedArray, whiteLevel = 246): void {
  for (let i = 0; i < data.length; i += 4) {
    const a0 = data[i + 3];
    if (a0 === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
    if (minC >= whiteLevel) {
      data[i + 3] = 0;
      continue;
    }
    const effA = (whiteLevel - minC) / whiteLevel;
    const invA = 1 / effA;
    const cr = r >= whiteLevel ? whiteLevel : r;
    const cg = g >= whiteLevel ? whiteLevel : g;
    const cb = b >= whiteLevel ? whiteLevel : b;
    data[i] = Math.max(0, Math.min(255, Math.round(whiteLevel - (whiteLevel - cr) * invA)));
    data[i + 1] = Math.max(0, Math.min(255, Math.round(whiteLevel - (whiteLevel - cg) * invA)));
    data[i + 2] = Math.max(0, Math.min(255, Math.round(whiteLevel - (whiteLevel - cb) * invA)));
    data[i + 3] = Math.max(0, Math.min(255, Math.round(a0 * effA)));
  }
}

export function shouldApplyWhitePaperKnockout(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  whiteLevel = 235
): boolean {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return false;
  }

  let opaqueCount = 0;
  let whiteCount = 0;
  const checkPixel = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    if (data[idx + 3] < 16) return;
    opaqueCount++;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
    if (minC >= whiteLevel) {
      whiteCount++;
    }
  };

  const perimeter = width * 2 + height * 2;
  const step = Math.max(1, Math.floor(perimeter / 200));

  for (let x = 0; x < width; x += step) {
    checkPixel(x, 0);
    if (height > 1) checkPixel(x, height - 1);
  }
  for (let y = step; y < height - 1; y += step) {
    checkPixel(0, y);
    if (width > 1) checkPixel(width - 1, y);
  }

  if (opaqueCount === 0) return false;
  return whiteCount / opaqueCount >= 0.35;
}

function applyWhitePaperKnockoutToCanvas(canvas: HTMLCanvasElement): void {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width <= 0 || canvas.height <= 0) return;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (!shouldApplyWhitePaperKnockout(imgData.data, canvas.width, canvas.height)) {
      return;
    }
    knockoutWhitePaperPixels(imgData.data);
    ctx.putImageData(imgData, 0, 0);
  } catch {
    // Ignore tainted or unsupported canvas readback
  }
}

export function computePdfClipRenderScale(ib: ImageBlock, pagePixelScale: number): number {
  const clip = ib.pdfClip;
  if (!clip) return 2;
  const resizeFactor = Math.max(
    ib.width / Math.max(1, clip.width),
    ib.height / Math.max(1, clip.height)
  );
  const needed = Math.max(2, pagePixelScale * Math.max(1, resizeFactor));
  const maxClipDim = Math.max(clip.width, clip.height, 1);
  const maxSafeScale = Math.min(6, Math.max(2, 2560 / maxClipDim));
  const quantized = Math.ceil(needed * 2) / 2;
  return Math.min(maxSafeScale, Math.max(2, quantized));
}

export function getPdfClipCacheKey(ib: ImageBlock, renderScale: number, rawOpaque = false): string {
  const c = ib.pdfClip!;
  const mode = rawOpaque || !ib.smartDarkInvert ? 'raw' : 'blend';
  return `${ib.assetId}:${c.pageIndex}:${Math.round(c.x)},${Math.round(c.y)},${Math.round(c.width)}x${Math.round(c.height)}@${renderScale.toFixed(2)}:${mode}`;
}

export function getCachedImageBlockDrawable(
  ib: ImageBlock,
  renderScale = 2
): HTMLImageElement | HTMLCanvasElement | null {
  if (ib.pdfClip) {
    const hit = pdfClipCanvasCache.get(getPdfClipCacheKey(ib, renderScale)) ?? null;
    return isUsableDrawable(hit) ? hit : null;
  }
  if (ib.smartDarkInvert) {
    const hit = blendedAssetCanvasCache.get(ib.assetId) ?? null;
    return isUsableDrawable(hit) ? hit : null;
  }
  const hit = decodedAssetImgCache.get(ib.assetId) ?? null;
  return isUsableDrawable(hit) ? hit : null;
}

export async function loadImageElementFromBlob(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image blob'));
      el.src = url;
    });
    if (typeof img.decode === 'function') {
      await img.decode().catch(() => {});
    }
    if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      throw new Error('Decoded image has empty dimensions');
    }
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function renderPdfClipToCanvas(
  ib: ImageBlock,
  renderScale = 2,
  opts?: { rawOpaque?: boolean }
): Promise<HTMLCanvasElement | null> {
  const clip = ib.pdfClip;
  if (!clip || clip.width < 1 || clip.height < 1) return null;

  const rawOpaque = Boolean(opts?.rawOpaque);
  const key = getPdfClipCacheKey(ib, renderScale, rawOpaque);
  const hit = pdfClipCanvasCache.get(key);
  if (hit && isUsableDrawable(hit)) {
    touchLru(pdfClipCanvasCache, key, hit, MAX_CLIP_CACHE);
    return hit;
  }

  const inflight = pdfClipInflight.get(key);
  if (inflight) {
    return inflight;
  }

  const epoch = cacheEpoch;
  const work = (async (): Promise<HTMLCanvasElement | null> => {
    try {
      const { renderPdfPageRegionToCanvas } = await import('./pdfImport');
      const srcW = Math.max(1, Math.round(clip.sourcePageWidth * renderScale));
      const srcH = Math.max(1, Math.round(clip.sourcePageHeight * renderScale));
      const sx = Math.max(0, Math.round(clip.x * renderScale));
      const sy = Math.max(0, Math.round(clip.y * renderScale));
      const sw = Math.max(1, Math.min(srcW - sx, Math.round(clip.width * renderScale)));
      const sh = Math.max(1, Math.min(srcH - sy, Math.round(clip.height * renderScale)));

      // Render only the clipped region via PDF.js transform instead of allocating a full-page canvas
      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = sw;
      cropCanvas.height = sh;
      const ctx = cropCanvas.getContext('2d');
      if (!ctx) {
        releaseCanvasBackingStore(cropCanvas);
        return null;
      }

      const renderOnce = async () => {
        ctx.clearRect(0, 0, sw, sh);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, sw, sh);
        await renderPdfPageRegionToCanvas(
          ib.assetId,
          clip.pageIndex,
          cropCanvas,
          clip.sourcePageWidth,
          renderScale,
          { sx, sy },
          () => false
        );
      };

      try {
        await renderOnce();
      } catch {
        const asset = await getAsset(ib.assetId);
        if (!asset || epoch !== cacheEpoch) {
          releaseCanvasBackingStore(cropCanvas);
          return null;
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 80));
        if (epoch !== cacheEpoch) {
          releaseCanvasBackingStore(cropCanvas);
          return null;
        }
        await renderOnce();
      }

      if (epoch !== cacheEpoch) {
        releaseCanvasBackingStore(cropCanvas);
        return null;
      }

      if (cropCanvas.width <= 0 || cropCanvas.height <= 0) {
        return null;
      }

      if (!rawOpaque && ib.smartDarkInvert) {
        applyWhitePaperKnockoutToCanvas(cropCanvas);
      }

      touchLru(pdfClipCanvasCache, key, cropCanvas, MAX_CLIP_CACHE);
      return cropCanvas;
    } catch {
      return null;
    }
  })();

  pdfClipInflight.set(key, work);
  try {
    return await work;
  } finally {
    if (pdfClipInflight.get(key) === work) {
      pdfClipInflight.delete(key);
    }
  }
}

export async function getImageBlockDrawable(
  ib: ImageBlock,
  renderScale = 2
): Promise<HTMLImageElement | HTMLCanvasElement | null> {
  if (ib.pdfClip) {
    return renderPdfClipToCanvas(ib, renderScale);
  }
  if (ib.smartDarkInvert) {
    const blendedHit = blendedAssetCanvasCache.get(ib.assetId);
    if (blendedHit && isUsableDrawable(blendedHit)) {
      touchLru(blendedAssetCanvasCache, ib.assetId, blendedHit, MAX_IMG_CACHE);
      return blendedHit;
    }
  } else {
    const hit = decodedAssetImgCache.get(ib.assetId);
    if (hit && isUsableDrawable(hit)) {
      touchLru(decodedAssetImgCache, ib.assetId, hit, MAX_IMG_CACHE);
      return hit;
    }
  }

  const inflightKey = `${ib.assetId}:${ib.smartDarkInvert ? 'blend' : 'raw'}`;
  const inflight = assetDrawableInflight.get(inflightKey);
  if (inflight) {
    return inflight;
  }

  const epoch = cacheEpoch;
  const work = (async (): Promise<HTMLImageElement | HTMLCanvasElement | null> => {
    const asset = await getAsset(ib.assetId);
    if (!asset || epoch !== cacheEpoch) return null;
    try {
      let img = decodedAssetImgCache.get(ib.assetId);
      if (!img) {
        img = await loadImageElementFromBlob(asset.blob);
        if (epoch !== cacheEpoch) return null;
        touchLru(decodedAssetImgCache, ib.assetId, img, MAX_IMG_CACHE);
      }
      if (ib.smartDarkInvert && typeof document !== 'undefined') {
        const natW = Math.max(1, img.naturalWidth || Math.round(ib.width));
        const natH = Math.max(1, img.naturalHeight || Math.round(ib.height));
        const canvas = document.createElement('canvas');
        canvas.width = natW;
        canvas.height = natH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, natW, natH);
          ctx.drawImage(img, 0, 0, natW, natH);
          applyWhitePaperKnockoutToCanvas(canvas);
          if (epoch !== cacheEpoch) {
            releaseCanvasBackingStore(canvas);
            return null;
          }
          touchLru(blendedAssetCanvasCache, ib.assetId, canvas, MAX_IMG_CACHE);
          return canvas;
        }
        releaseCanvasBackingStore(canvas);
      }
      return epoch === cacheEpoch ? img : null;
    } catch {
      return null;
    }
  })();

  assetDrawableInflight.set(inflightKey, work);
  try {
    return await work;
  } finally {
    if (assetDrawableInflight.get(inflightKey) === work) {
      assetDrawableInflight.delete(inflightKey);
    }
  }
}

export function imageSignaturesMatch(
  a: ImageSignature | null | undefined,
  b: ImageSignature | null | undefined,
  maxChannelDiff = 8
): boolean {
  if (!a || !b) return false;
  if (a.width !== b.width || a.height !== b.height) return false;
  if (a.samples.length === 0 || a.samples.length !== b.samples.length) return false;
  for (let i = 0; i < a.samples.length; i++) {
    if (Math.abs(a.samples[i] - b.samples[i]) > maxChannelDiff) return false;
  }
  return true;
}

export async function computeImageSignatureFromBlob(blob: Blob): Promise<ImageSignature | null> {
  if (typeof document === 'undefined') return null;
  try {
    const img = await loadImageElementFromBlob(blob);
    const canvas = document.createElement('canvas');
    canvas.width = 8;
    canvas.height = 8;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 8, 8);
    ctx.drawImage(img, 0, 0, 8, 8);
    const data = ctx.getImageData(0, 0, 8, 8).data;
    const samples: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      samples.push(data[i], data[i + 1], data[i + 2]);
    }
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      samples,
    };
  } catch {
    return null;
  }
}

export async function renderImageBlockToOpaquePngBlob(
  ib: ImageBlock,
  scale = 2
): Promise<Blob | null> {
  if (ib.pdfClip) {
    if (typeof document === 'undefined') return null;
    const rawCanvas = await renderPdfClipToCanvas(ib, scale, { rawOpaque: true });
    if (!rawCanvas) return null;
    return await new Promise<Blob | null>((resolve) => rawCanvas.toBlob(resolve, 'image/png'));
  }
  if (!ib.assetId) return null;
  const asset = await getAsset(ib.assetId);
  const mimeType = asset?.blob?.type || asset?.mimeType || '';
  if (!asset?.blob || !mimeType.startsWith('image/')) return null;
  if (typeof document === 'undefined') {
    return mimeType === 'image/png' ? asset.blob : null;
  }
  try {
    const img = await loadImageElementFromBlob(asset.blob);
    const natW = Math.max(1, img.naturalWidth || Math.round(ib.width));
    const natH = Math.max(1, img.naturalHeight || Math.round(ib.height));
    const canvas = document.createElement('canvas');
    try {
      canvas.width = natW;
      canvas.height = natH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, natW, natH);
      ctx.drawImage(img, 0, 0, natW, natH);
      return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    } finally {
      releaseCanvasBackingStore(canvas);
    }
  } catch {
    return null;
  }
}

export function drawMissingImagePlaceholder(
  ctx: CanvasRenderingContext2D,
  ib: ImageBlock,
  darkMode: boolean
): void {
  const w = Math.max(1, ib.width);
  const h = Math.max(1, ib.height);
  const label = ib.pdfClip ? 'PDF' : 'IMG';

  ctx.save();
  if (ib.opacity !== undefined && ib.opacity < 1) {
    ctx.globalAlpha = ib.opacity;
  }
  if (ib.rotation) {
    ctx.translate(ib.x + w / 2, ib.y + h / 2);
    ctx.rotate((ib.rotation * Math.PI) / 180);
    ctx.translate(-w / 2, -h / 2);
  } else {
    ctx.translate(ib.x, ib.y);
  }

  ctx.fillStyle = darkMode ? 'rgba(255, 255, 255, 0.05)' : 'rgba(24, 24, 27, 0.04)';
  ctx.strokeStyle = darkMode ? 'rgba(255, 255, 255, 0.25)' : 'rgba(24, 24, 27, 0.22)';
  ctx.lineWidth = 1.25;
  ctx.setLineDash([6, 4]);
  const r = Math.min(8, w / 4, h / 4);
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, r);
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.fillRect(0, 0, w, h);
    ctx.strokeRect(0, 0, w, h);
  }

  if (w >= 28 && h >= 18) {
    ctx.setLineDash([]);
    const fontSize = Math.max(10, Math.min(14, Math.min(w, h) * 0.28));
    ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = darkMode ? 'rgba(255, 255, 255, 0.48)' : 'rgba(24, 24, 27, 0.42)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, w / 2, h / 2);
  }
  ctx.restore();
}

export function drawImageBlockOnContext(
  ctx: CanvasRenderingContext2D,
  ib: ImageBlock,
  drawable: CanvasImageSource,
  darkMode: boolean
): void {
  if (
    ('naturalWidth' in drawable && (drawable.naturalWidth <= 0 || drawable.naturalHeight <= 0)) ||
    (!('naturalWidth' in drawable) &&
      'width' in drawable &&
      'height' in drawable &&
      (Number(drawable.width) <= 0 || Number(drawable.height) <= 0))
  ) {
    return;
  }
  ctx.save();
  try {
    if (ib.opacity !== undefined && ib.opacity < 1) {
      ctx.globalAlpha = ib.opacity;
    }
    if (darkMode && ib.smartDarkInvert) {
      ctx.filter = DARK_INVERT_FILTER;
    }
    const crop = normalizeImageCrop(ib.crop);
    const srcW =
      'naturalWidth' in drawable && Number(drawable.naturalWidth) > 0
        ? Number(drawable.naturalWidth)
        : 'width' in drawable && Number(drawable.width) > 0
          ? Number(drawable.width)
          : 0;
    const srcH =
      'naturalHeight' in drawable && Number(drawable.naturalHeight) > 0
        ? Number(drawable.naturalHeight)
        : 'height' in drawable && Number(drawable.height) > 0
          ? Number(drawable.height)
          : 0;
    const useCrop = Boolean(crop && srcW > 0 && srcH > 0);
    const sx = useCrop ? crop!.x * srcW : 0;
    const sy = useCrop ? crop!.y * srcH : 0;
    const sw = useCrop ? crop!.width * srcW : srcW;
    const sh = useCrop ? crop!.height * srcH : srcH;

    if (ib.rotation) {
      const cx = ib.x + ib.width / 2;
      const cy = ib.y + ib.height / 2;
      ctx.translate(cx, cy);
      ctx.rotate((ib.rotation * Math.PI) / 180);
      if (useCrop) {
        ctx.drawImage(drawable, sx, sy, sw, sh, -ib.width / 2, -ib.height / 2, ib.width, ib.height);
      } else {
        ctx.drawImage(drawable, -ib.width / 2, -ib.height / 2, ib.width, ib.height);
      }
    } else if (useCrop) {
      ctx.drawImage(drawable, sx, sy, sw, sh, ib.x, ib.y, ib.width, ib.height);
    } else {
      ctx.drawImage(drawable, ib.x, ib.y, ib.width, ib.height);
    }
  } catch {
    // Guard against transient InvalidStateError so remaining images & strokes still render
  } finally {
    ctx.restore();
  }
}

export async function renderDrawableToPngBlob(
  drawable: CanvasImageSource,
  width: number,
  height: number,
  applyDarkInvert = false,
  crop?: ImageCropRect
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  try {
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (applyDarkInvert) {
      ctx.filter = DARK_INVERT_FILTER;
    }
    const normCrop = normalizeImageCrop(crop);
    const srcW =
      'naturalWidth' in drawable && Number(drawable.naturalWidth) > 0
        ? Number(drawable.naturalWidth)
        : 'width' in drawable && Number(drawable.width) > 0
          ? Number(drawable.width)
          : 0;
    const srcH =
      'naturalHeight' in drawable && Number(drawable.naturalHeight) > 0
        ? Number(drawable.naturalHeight)
        : 'height' in drawable && Number(drawable.height) > 0
          ? Number(drawable.height)
          : 0;
    if (normCrop && srcW > 0 && srcH > 0) {
      ctx.drawImage(
        drawable,
        normCrop.x * srcW,
        normCrop.y * srcH,
        normCrop.width * srcW,
        normCrop.height * srcH,
        0,
        0,
        canvas.width,
        canvas.height
      );
    } else {
      ctx.drawImage(drawable, 0, 0, canvas.width, canvas.height);
    }
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  } finally {
    releaseCanvasBackingStore(canvas);
  }
}

export async function convertBlobToPngArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  const img = await loadImageElementFromBlob(blob);
  const pngBlob = await renderDrawableToPngBlob(
    img,
    img.naturalWidth || 1,
    img.naturalHeight || 1,
    false
  );
  if (!pngBlob) {
    throw new Error('Could not convert image to PNG');
  }
  return pngBlob.arrayBuffer();
}

export async function compressImageBlobToWebp(
  blob: Blob,
  maxWidth = WEBP_MAX_WIDTH,
  quality = WEBP_QUALITY
): Promise<{ blob: Blob; mimeType: string; width?: number; height?: number; compressed: boolean }> {
  const originalType = blob.type || 'image/png';
  if (
    typeof document === 'undefined' ||
    originalType !== 'image/png' ||
    blob.size < WEBP_MIN_BYTES
  ) {
    return { blob, mimeType: originalType, compressed: false };
  }

  try {
    const img = await loadImageElementFromBlob(blob);
    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    if (!natW || !natH) {
      return { blob, mimeType: originalType, compressed: false };
    }
    const scale = natW > maxWidth ? maxWidth / natW : 1;
    const targetW = Math.max(1, Math.round(natW * scale));
    const targetH = Math.max(1, Math.round(natH * scale));
    const canvas = document.createElement('canvas');
    try {
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return { blob, mimeType: originalType, compressed: false };
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);

      const webpBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/webp', quality)
      );
      if (
        webpBlob &&
        webpBlob.type === 'image/webp' &&
        webpBlob.size > 0 &&
        webpBlob.size < blob.size * 0.82
      ) {
        return {
          blob: webpBlob,
          mimeType: 'image/webp',
          width: targetW,
          height: targetH,
          compressed: true,
        };
      }
      return { blob, mimeType: originalType, width: natW, height: natH, compressed: false };
    } finally {
      releaseCanvasBackingStore(canvas);
    }
  } catch {
    return { blob, mimeType: originalType, compressed: false };
  }
}

export function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { minX: number; minY: number; maxX: number; maxY: number }
): boolean {
  return !(
    b.maxX < a.x ||
    b.minX > a.x + a.width ||
    b.maxY < a.y ||
    b.minY > a.y + a.height
  );
}

export function hasOverlappingPageAnnotations(
  page: Page,
  rect: { x: number; y: number; width: number; height: number }
): boolean {
  for (const s of page.strokes) {
    if (rectsOverlap(rect, s.bbox)) return true;
  }
  for (const tb of page.textBlocks) {
    if (
      rectsOverlap(rect, {
        minX: tb.x,
        minY: tb.y,
        maxX: tb.x + tb.width,
        maxY: tb.y + tb.height,
      })
    ) {
      return true;
    }
  }
  for (const ib of page.imageBlocks) {
    let minX = ib.x;
    let minY = ib.y;
    let maxX = ib.x + ib.width;
    let maxY = ib.y + ib.height;
    if (ib.rotation) {
      const cx = ib.x + ib.width / 2;
      const cy = ib.y + ib.height / 2;
      const rad = (ib.rotation * Math.PI) / 180;
      const cos = Math.abs(Math.cos(rad));
      const sin = Math.abs(Math.sin(rad));
      const halfW = (ib.width * cos + ib.height * sin) / 2;
      const halfH = (ib.width * sin + ib.height * cos) / 2;
      minX = cx - halfW;
      minY = cy - halfH;
      maxX = cx + halfW;
      maxY = cy + halfH;
    }
    if (rectsOverlap(rect, { minX, minY, maxX, maxY })) {
      return true;
    }
  }
  return false;
}

export interface SnipCaptureResult {
  block: Omit<ImageBlock, 'id' | 'x' | 'y'>;
  zeroByteRef: boolean;
  pngBlob?: Blob;
}

export async function capturePageRegionSnip(
  page: Page,
  rawRect: { x: number; y: number; width: number; height: number }
): Promise<SnipCaptureResult> {
  const x = Math.max(0, Math.min(page.width - 1, rawRect.x));
  const y = Math.max(0, Math.min(page.height - 1, rawRect.y));
  const width = Math.max(1, Math.min(page.width - x, rawRect.width));
  const height = Math.max(1, Math.min(page.height - y, rawRect.height));
  const rect = { x, y, width, height };

  // Zero-byte vector/reference PDF clip path: never duplicates image bytes when snipping clean PDF content
  if (page.pdfAssetId && page.pdfPageIndex && !hasOverlappingPageAnnotations(page, rect)) {
    return {
      block: {
        assetId: page.pdfAssetId,
        width,
        height,
        smartDarkInvert: true,
        pdfClip: {
          pageIndex: page.pdfPageIndex,
          sourcePageWidth: page.width,
          sourcePageHeight: page.height,
          x,
          y,
          width,
          height,
        },
      },
      zeroByteRef: true,
    };
  }

  // Fallback / annotated region: render cleanly in Light Mode (darkMode = false) and compress to WebP
  const { renderPageCompositeCanvas } = await import('./export');
  const scale = 2;
  const fullCanvas = await renderPageCompositeCanvas(page, false, scale);
  const cropCanvas = document.createElement('canvas');
  let blob: Blob | null = null;
  let mimeType = 'image/webp';
  let ext = 'webp';
  let pngBlob: Blob | null = null;
  try {
    cropCanvas.width = Math.max(1, Math.round(width * scale));
    cropCanvas.height = Math.max(1, Math.round(height * scale));
    const ctx = cropCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not create canvas context for region snip');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
    ctx.drawImage(
      fullCanvas,
      Math.round(x * scale),
      Math.round(y * scale),
      Math.round(width * scale),
      Math.round(height * scale),
      0,
      0,
      cropCanvas.width,
      cropCanvas.height
    );

    // Release temporary composite canvas promptly
    releaseCanvasBackingStore(fullCanvas);

    blob = await new Promise<Blob | null>((resolve) =>
      cropCanvas.toBlob(resolve, 'image/webp', WEBP_QUALITY)
    );
    if (!blob || blob.type !== 'image/webp') {
      blob = await new Promise<Blob | null>((resolve) => cropCanvas.toBlob(resolve, 'image/png'));
      mimeType = 'image/png';
      ext = 'png';
    }
    if (!blob) {
      throw new Error('Could not encode region snip image');
    }

    pngBlob =
      mimeType === 'image/png'
        ? blob
        : await new Promise<Blob | null>((resolve) => cropCanvas.toBlob(resolve, 'image/png'));
  } finally {
    releaseCanvasBackingStore(fullCanvas);
    releaseCanvasBackingStore(cropCanvas);
  }

  const assetId = `img-${crypto.randomUUID()}`;
  await saveAsset({
    id: assetId,
    mimeType,
    name: `snip-${Date.now()}.${ext}`,
    blob,
    createdAt: Date.now(),
  });

  return {
    block: {
      assetId,
      width,
      height,
      smartDarkInvert: true,
    },
    zeroByteRef: false,
    pngBlob: pngBlob ?? undefined,
  };
}
