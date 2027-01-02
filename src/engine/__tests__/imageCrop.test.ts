import { describe, expect, it } from 'vitest';
import {
  composeImageCrop,
  computeCroppedBlockPatch,
  computeResetCropPatch,
  MIN_CROP_FRACTION,
  normalizeImageCrop,
} from '../imageCrop';

describe('imageCrop', () => {
  it('returns null for full-frame or invalid crop rects and clamps bounds', () => {
    expect(normalizeImageCrop(undefined)).toBeNull();
    expect(normalizeImageCrop({ x: 0, y: 0, width: 1, height: 1 })).toBeNull();
    expect(normalizeImageCrop({ x: Number.NaN, y: 0, width: 0.5, height: 0.5 })).toBeNull();

    const clamped = normalizeImageCrop({ x: -0.2, y: 0.98, width: 0.01, height: 0.5 });
    expect(clamped).not.toBeNull();
    expect(clamped!.x).toBe(0);
    expect(clamped!.width).toBe(MIN_CROP_FRACTION);
    expect(clamped!.y).toBeCloseTo(1 - MIN_CROP_FRACTION, 5);
    expect(clamped!.height).toBeCloseTo(MIN_CROP_FRACTION, 5);
  });

  it('composes nested crops accurately in source coordinates', () => {
    const first = { x: 0.2, y: 0.1, width: 0.6, height: 0.8 };
    const second = { x: 0.5, y: 0.25, width: 0.5, height: 0.5 };
    const composed = composeImageCrop(first, second);
    expect(composed).toBeDefined();
    expect(composed!.x).toBeCloseTo(0.5, 5);
    expect(composed!.y).toBeCloseTo(0.3, 5);
    expect(composed!.width).toBeCloseTo(0.3, 5);
    expect(composed!.height).toBeCloseTo(0.4, 5);
  });

  it('anchors cropped block geometry in place and restores cleanly on reset', () => {
    const original = { x: 100, y: 200, width: 400, height: 300 };
    const cropped = computeCroppedBlockPatch(original, {
      x: 0.25,
      y: 0.2,
      width: 0.5,
      height: 0.5,
    });
    expect(cropped.x).toBe(200);
    expect(cropped.y).toBe(260);
    expect(cropped.width).toBe(200);
    expect(cropped.height).toBe(150);
    expect(cropped.crop).toEqual({ x: 0.25, y: 0.2, width: 0.5, height: 0.5 });

    const restored = computeResetCropPatch(cropped);
    expect(restored.x).toBe(100);
    expect(restored.y).toBe(200);
    expect(restored.width).toBe(400);
    expect(restored.height).toBe(300);
    expect(restored.crop).toBeUndefined();
  });
});
