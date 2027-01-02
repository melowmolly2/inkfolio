import { describe, expect, it } from 'vitest';
import {
  clampZoomBoxRect,
  computeAutoAdvanceTarget,
  computeManualZoomBoxStep,
  mapZoomBoxClientToPage,
} from '../zoomBox';

describe('zoomBox geometry & auto-advance', () => {
  it('clamps ZoomBoxRect safely within page bounds and min/max sizes', () => {
    expect(clampZoomBoxRect({ x: -30, y: 1200, width: 50, height: 40 }, 794, 1123)).toEqual({
      x: 0,
      y: 1053,
      width: 140,
      height: 70,
    });
  });

  it('maps client coordinates inside Zoom Box canvas to exact logical page coordinates', () => {
    const pt = mapZoomBoxClientToPage(
      350,
      150,
      { left: 100, top: 100, width: 500, height: 200 },
      { x: 60, y: 120, width: 280, height: 112 }
    );
    expect(pt.x).toBeCloseTo(200, 4);
    expect(pt.y).toBeCloseTo(148, 4);
  });

  it('does not auto-advance when stroke stays left of the trigger zone', () => {
    const box = { x: 60, y: 120, width: 280, height: 112 };
    const next = computeAutoAdvanceTarget(
      box,
      { minX: 80, minY: 140, maxX: 200, maxY: 170 },
      794,
      1123,
      60,
      32
    );
    expect(next).toBeNull();
  });

  it('slides right when stroke enters the right-hand auto-advance zone', () => {
    const box = { x: 60, y: 120, width: 280, height: 112 };
    const next = computeAutoAdvanceTarget(
      box,
      { minX: 240, minY: 140, maxX: 300, maxY: 170 },
      794,
      1123,
      60,
      32
    );
    expect(next).not.toBeNull();
    expect(next!.x).toBeGreaterThan(box.x);
    expect(next!.y).toBe(box.y);
  });

  it('performs automatic carriage return to left margin on next line at right page edge', () => {
    const box = { x: 502, y: 120, width: 280, height: 112 };
    const next = computeAutoAdvanceTarget(
      box,
      { minX: 700, minY: 140, maxX: 760, maxY: 170 },
      794,
      1123,
      56,
      32
    );
    expect(next).toEqual({
      x: 56,
      y: 152,
      width: 280,
      height: 112,
    });
  });

  it('supports manual left, right, and newline steps', () => {
    const box = { x: 200, y: 120, width: 280, height: 112 };
    const left = computeManualZoomBoxStep(box, 'left', 794, 1123, 56, 32);
    const right = computeManualZoomBoxStep(box, 'right', 794, 1123, 56, 32);
    const nl = computeManualZoomBoxStep(box, 'newline', 794, 1123, 56, 32);
    expect(left.x).toBe(60);
    expect(right.x).toBe(340);
    expect(nl).toEqual({ x: 56, y: 152, width: 280, height: 112 });
  });
});
