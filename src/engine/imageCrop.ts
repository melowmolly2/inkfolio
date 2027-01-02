import type { ImageBlock, ImageCropRect } from '../types/note';

export const MIN_CROP_FRACTION = 0.05;
const FULL_FRAME_EPSILON = 0.001;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Validates and clamps a normalized 0..1 crop rectangle.
 * Returns null if the crop covers essentially the entire image.
 */
export function normalizeImageCrop(crop?: ImageCropRect | null): ImageCropRect | null {
  if (!crop) return null;
  if (
    !Number.isFinite(crop.x) ||
    !Number.isFinite(crop.y) ||
    !Number.isFinite(crop.width) ||
    !Number.isFinite(crop.height)
  ) {
    return null;
  }

  const x = clamp(crop.x, 0, 1 - MIN_CROP_FRACTION);
  const y = clamp(crop.y, 0, 1 - MIN_CROP_FRACTION);
  const width = clamp(crop.width, MIN_CROP_FRACTION, 1 - x);
  const height = clamp(crop.height, MIN_CROP_FRACTION, 1 - y);

  if (
    x <= FULL_FRAME_EPSILON &&
    y <= FULL_FRAME_EPSILON &&
    width >= 1 - FULL_FRAME_EPSILON &&
    height >= 1 - FULL_FRAME_EPSILON
  ) {
    return null;
  }

  return { x, y, width, height };
}

/**
 * Composes a relative sub-crop (0..1 within the currently visible block)
 * onto an existing source-space crop rectangle.
 */
export function composeImageCrop(
  existing: ImageCropRect | undefined,
  subCrop: ImageCropRect
): ImageCropRect | undefined {
  const base = normalizeImageCrop(existing) ?? { x: 0, y: 0, width: 1, height: 1 };
  const sub = normalizeImageCrop(subCrop) ?? { x: 0, y: 0, width: 1, height: 1 };

  const composed: ImageCropRect = {
    x: base.x + sub.x * base.width,
    y: base.y + sub.y * base.height,
    width: sub.width * base.width,
    height: sub.height * base.height,
  };

  return normalizeImageCrop(composed) ?? undefined;
}

/**
 * Computes the updated page-space geometry and composed source crop when applying
 * a normalized sub-crop to an ImageBlock, keeping the kept pixels anchored in place.
 */
export function computeCroppedBlockPatch(
  block: Pick<ImageBlock, 'x' | 'y' | 'width' | 'height' | 'crop'>,
  subCrop: ImageCropRect
): Pick<ImageBlock, 'x' | 'y' | 'width' | 'height' | 'crop'> {
  const clampedSub = {
    x: clamp(subCrop.x, 0, 1 - MIN_CROP_FRACTION),
    y: clamp(subCrop.y, 0, 1 - MIN_CROP_FRACTION),
    width: clamp(subCrop.width, MIN_CROP_FRACTION, 1),
    height: clamp(subCrop.height, MIN_CROP_FRACTION, 1),
  };
  clampedSub.width = clamp(clampedSub.width, MIN_CROP_FRACTION, 1 - clampedSub.x);
  clampedSub.height = clamp(clampedSub.height, MIN_CROP_FRACTION, 1 - clampedSub.y);

  const nextWidth = Math.max(24, Math.round(block.width * clampedSub.width * 10) / 10);
  const nextHeight = Math.max(24, Math.round(block.height * clampedSub.height * 10) / 10);
  const nextX = Math.round((block.x + block.width * clampedSub.x) * 10) / 10;
  const nextY = Math.round((block.y + block.height * clampedSub.y) * 10) / 10;
  const nextCrop = composeImageCrop(block.crop, clampedSub);

  return {
    x: nextX,
    y: nextY,
    width: nextWidth,
    height: nextHeight,
    crop: nextCrop,
  };
}

/**
 * Restores a cropped ImageBlock back to its full uncropped frame while preserving
 * the current pixel density on the page.
 */
export function computeResetCropPatch(
  block: Pick<ImageBlock, 'x' | 'y' | 'width' | 'height' | 'crop'>
): Pick<ImageBlock, 'x' | 'y' | 'width' | 'height' | 'crop'> {
  const cur = normalizeImageCrop(block.crop);
  if (!cur) {
    return {
      x: block.x,
      y: block.y,
      width: block.width,
      height: block.height,
      crop: undefined,
    };
  }
  const fullWidth = Math.round((block.width / cur.width) * 10) / 10;
  const fullHeight = Math.round((block.height / cur.height) * 10) / 10;
  const fullX = Math.max(0, Math.round((block.x - cur.x * fullWidth) * 10) / 10);
  const fullY = Math.max(0, Math.round((block.y - cur.y * fullHeight) * 10) / 10);
  return {
    x: fullX,
    y: fullY,
    width: fullWidth,
    height: fullHeight,
    crop: undefined,
  };
}
