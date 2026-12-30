import { describe, expect, it, vi } from 'vitest';
import { computeRotatedImageResize } from '../imageBlockGeometry';
import { handleWindowPasteEvent, sanitizeImageExtension } from '../canvasClipboard';
import { computeClampedSnipRect, resizeSnipRect } from '../snipRect';
import { computeSelectionMinScales } from '../useCanvasSelectionAndSpaceDrag';

function worldTopLeftCorner(box: {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
}): { x: number; y: number } {
  const rad = ((box.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const lx = -box.width / 2;
  const ly = -box.height / 2;
  return {
    x: cx + lx * cos - ly * sin,
    y: cy + lx * sin + ly * cos,
  };
}

describe('computeClampedSnipRect', () => {
  it('clamps endpoints before computing width/height when dragging past left or top edges', () => {
    const rect = computeClampedSnipRect({ x: 100, y: 80 }, { x: -50, y: -40 }, 800, 1000);
    expect(rect).toEqual({ x: 0, y: 0, width: 100, height: 80 });
  });

  it('produces zero-sized rect when dragging entirely outside left/top or right/bottom edges', () => {
    expect(computeClampedSnipRect({ x: -50, y: -60 }, { x: -10, y: -5 }, 800, 1000)).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
    expect(computeClampedSnipRect({ x: 850, y: 1100 }, { x: 920, y: 1200 }, 800, 1000)).toEqual({
      x: 800,
      y: 1000,
      width: 0,
      height: 0,
    });
  });

  it('clamps drags crossing the right and bottom edges accurately', () => {
    const rect = computeClampedSnipRect({ x: 700, y: 900 }, { x: 950, y: 1200 }, 800, 1000);
    expect(rect).toEqual({ x: 700, y: 900, width: 100, height: 100 });
  });

  it('preserves normal in-bounds snip dragging in either direction', () => {
    expect(computeClampedSnipRect({ x: 300, y: 400 }, { x: 120, y: 150 }, 800, 1000)).toEqual({
      x: 120,
      y: 150,
      width: 180,
      height: 250,
    });
    // Also verify resizeSnipRect still clamps cleanly
    expect(
      resizeSnipRect({ x: 10, y: 10, width: 100, height: 80 }, 'w', -50, 0, 800, 1000)
    ).toEqual({ x: 0, y: 10, width: 110, height: 80 });
  });
});

describe('computeRotatedImageResize', () => {
  it('keeps top-left anchored when unrotated', () => {
    const next = computeRotatedImageResize(
      { x: 100, y: 150, width: 200, height: 100, rotation: 0 },
      50,
      20,
      true
    );
    expect(next).toEqual({ x: 100, y: 150, width: 250, height: 120 });
  });

  it.each([90, 180, 270, 45])(
    'keeps the opposite corner anchored in world space at %d degrees rotation',
    (rotation) => {
      const origin = { x: 200, y: 240, width: 160, height: 100, rotation };
      const beforeAnchor = worldTopLeftCorner(origin);

      const resizedShift = computeRotatedImageResize(origin, -30, 40, true);
      const afterShiftAnchor = worldTopLeftCorner({ ...resizedShift, rotation });
      expect(afterShiftAnchor.x).toBeCloseTo(beforeAnchor.x, 5);
      expect(afterShiftAnchor.y).toBeCloseTo(beforeAnchor.y, 5);

      const resizedProp = computeRotatedImageResize(origin, 45, -25, false);
      const afterPropAnchor = worldTopLeftCorner({ ...resizedProp, rotation });
      expect(afterPropAnchor.x).toBeCloseTo(beforeAnchor.x, 5);
      expect(afterPropAnchor.y).toBeCloseTo(beforeAnchor.y, 5);
    }
  );
});

describe('computeSelectionMinScales', () => {
  it('computes independent X and Y minimum scales for wide, short text blocks', () => {
    const scales = computeSelectionMinScales(
      300,
      50,
      { textIds: ['tb-1'], imageIds: [] },
      [{ id: 'tb-1', width: 300, height: 50 }],
      []
    );
    expect(scales.minScaleX).toBeCloseTo(120 / 300, 6);
    expect(scales.minScaleY).toBeCloseTo(1, 6);
    expect(scales.minUniformScale).toBeCloseTo(1, 6);
    // With Shift non-uniform resize, width can shrink from 300 down to 120
    expect(300 * scales.minScaleX).toBeCloseTo(120, 6);
    expect(50 * scales.minScaleY).toBeCloseTo(50, 6);
  });

  it('respects image minimum dimensions independently per axis', () => {
    const scales = computeSelectionMinScales(
      200,
      100,
      { textIds: [], imageIds: ['ib-1'] },
      [],
      [{ id: 'ib-1', width: 200, height: 100 }]
    );
    expect(scales.minScaleX).toBeCloseTo(48 / 200, 6);
    expect(scales.minScaleY).toBeCloseTo(48 / 100, 6);
    expect(scales.minUniformScale).toBeCloseTo(48 / 100, 6);
  });
});

describe('canvasClipboard helpers', () => {
  it('sanitizes MIME subtypes into safe file extensions', () => {
    expect(sanitizeImageExtension('image/png')).toBe('png');
    expect(sanitizeImageExtension('image/svg+xml')).toBe('svg');
    expect(sanitizeImageExtension('image/jpeg; charset=binary')).toBe('jpeg');
    expect(sanitizeImageExtension('image/webp;foo=bar')).toBe('webp');
    expect(sanitizeImageExtension('image/')).toBe('png');
    expect(sanitizeImageExtension('image/;;;')).toBe('png');
  });

  it('catches addImageFromFile rejection in handleWindowPasteEvent and reports via showToast', async () => {
    const showToast = vi.fn();
    const addImageFromFile = vi.fn().mockRejectedValue(new Error('Storage quota exceeded'));
    const pasteClipboard = vi.fn();
    const fakeFile = new File([new Uint8Array([1, 2, 3])], 'test.png', { type: 'image/png' });

    const event = {
      target: null,
      preventDefault: vi.fn(),
      clipboardData: {
        items: [
          {
            type: 'image/png',
            getAsFile: () => fakeFile,
          },
        ],
        getData: () => '',
      },
    } as unknown as ClipboardEvent;

    handleWindowPasteEvent(event, {
      targetPageId: 'page-1',
      getInternalClip: () => null,
      pasteClipboard,
      addImageFromFile,
      showToast,
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(addImageFromFile).toHaveBeenCalledWith('page-1', fakeFile);
    expect(showToast).toHaveBeenCalledWith('Storage quota exceeded');
  });
});
