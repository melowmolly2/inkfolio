import { describe, it, expect } from 'vitest';
import {
  PENCIL_SHADING_MAX_WIDTH_FACTOR,
  computeCalligraphyNibFactor,
  computePencilTiltShading,
  computeTiltMagnitude,
  hasStylusTiltOrTwist,
  isStylusBarrelButtonEvent,
  isStylusTailEraserEvent,
} from '../stylusDynamics';
import { buildStrokeOutline } from '../strokeRenderer';
import type { Stroke, StrokePoint } from '../../types/note';

function makePoint(
  x: number,
  y: number,
  overrides: Partial<StrokePoint> = {}
): StrokePoint {
  return {
    x,
    y,
    pressure: 0.6,
    tiltX: 0,
    tiltY: 0,
    t: 0,
    ...overrides,
  };
}

function outlineHeight(outline: number[][]): number {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of outline) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return maxY - minY;
}

describe('stylusDynamics — tilt shading, calligraphy nib & tail eraser', () => {
  it('computes clamped tilt magnitude in [0, 90]', () => {
    expect(computeTiltMagnitude(0, 0)).toBe(0);
    expect(computeTiltMagnitude(30, 40)).toBeCloseTo(50, 5);
    expect(computeTiltMagnitude(80, 80)).toBe(90);
  });

  it('keeps upright pencil crisp and widens/softens tilted pencil for shading', () => {
    const upright = computePencilTiltShading({ tiltX: 8, tiltY: 5 }, 3);
    const mediumTilt = computePencilTiltShading({ tiltX: 45, tiltY: 0 }, 3);
    const deepTilt = computePencilTiltShading({ tiltX: 70, tiltY: 0 }, 3);

    expect(upright.widthFactor).toBe(1);
    expect(upright.opacityFactor).toBeCloseTo(0.85, 5);
    expect(upright.shadeOffsetX).toBe(0);

    expect(mediumTilt.widthFactor).toBeGreaterThan(1.5);
    expect(mediumTilt.opacityFactor).toBeLessThan(0.7);
    expect(mediumTilt.shadeOffsetX).toBeGreaterThan(0);

    expect(deepTilt.widthFactor).toBeCloseTo(PENCIL_SHADING_MAX_WIDTH_FACTOR, 4);
    expect(deepTilt.opacityFactor).toBeCloseTo(0.38, 4);
  });

  it('modulates fountain calligraphy nib width by stroke angle vs twist/tilt azimuth', () => {
    // Nib held at 0° (horizontal): horizontal stroke is hairline, vertical stroke is full thick
    const hPrev = makePoint(0, 0, { tiltX: 35, tiltY: 0 });
    const hCurr = makePoint(10, 0, { tiltX: 35, tiltY: 0 });
    const hNext = makePoint(20, 0, { tiltX: 35, tiltY: 0 });
    const parallel = computeCalligraphyNibFactor(hPrev, hCurr, hNext);

    const vPrev = makePoint(0, 0, { tiltX: 35, tiltY: 0 });
    const vCurr = makePoint(0, 10, { tiltX: 35, tiltY: 0 });
    const vNext = makePoint(0, 20, { tiltX: 35, tiltY: 0 });
    const perpendicular = computeCalligraphyNibFactor(vPrev, vCurr, vNext);

    expect(parallel.widthFactor).toBeCloseTo(0.28, 3);
    expect(perpendicular.widthFactor).toBeCloseTo(1.0, 3);

    // Twist overrides tilt azimuth: twist = 90° makes vertical stroke hairline and horizontal thick
    const twistedH = computeCalligraphyNibFactor(
      makePoint(0, 0, { twist: 90 }),
      makePoint(10, 0, { twist: 90 }),
      makePoint(20, 0, { twist: 90 })
    );
    expect(twistedH.widthFactor).toBeCloseTo(1.0, 3);
  });

  it('produces visibly wider outline for tilted pencil stroke than upright pencil stroke', () => {
    const makePencilStroke = (tiltX: number): Stroke => ({
      id: `p-${tiltX}`,
      tool: 'pencil',
      color: '#18181b',
      size: 4,
      opacity: 1,
      usePressure: true,
      points: Array.from({ length: 12 }, (_, i) =>
        makePoint(i * 12, 100, { tiltX, tiltY: 0, pressure: 0.6, t: i * 10 })
      ),
      bbox: { minX: 0, minY: 90, maxX: 140, maxY: 110 },
    });

    const uprightOutline = buildStrokeOutline(makePencilStroke(0));
    const shadedOutline = buildStrokeOutline(makePencilStroke(65));

    expect(outlineHeight(shadedOutline)).toBeGreaterThan(outlineHeight(uprightOutline) * 2);
  });

  it('detects stylus tilt/twist and tail eraser / barrel button events accurately', () => {
    expect(hasStylusTiltOrTwist([makePoint(0, 0)])).toBe(false);
    expect(hasStylusTiltOrTwist([makePoint(0, 0, { tiltX: 25 })])).toBe(true);
    expect(hasStylusTiltOrTwist([makePoint(0, 0, { twist: 45 })])).toBe(true);

    // Tail eraser: pen + button 5 or buttons bit 32
    expect(isStylusTailEraserEvent({ pointerType: 'pen', button: 5, buttons: 0 })).toBe(true);
    expect(isStylusTailEraserEvent({ pointerType: 'pen', button: 0, buttons: 32 })).toBe(true);
    expect(isStylusTailEraserEvent({ pointerType: 'mouse', button: 5, buttons: 32 })).toBe(false);

    // Barrel button (Lasso): pen + button 2 or buttons bit 2, not tail eraser
    expect(isStylusBarrelButtonEvent({ pointerType: 'pen', button: 2, buttons: 2 })).toBe(true);
    expect(isStylusBarrelButtonEvent({ pointerType: 'pen', button: 2, buttons: 34 })).toBe(false);
    expect(isStylusBarrelButtonEvent({ pointerType: 'mouse', button: 2, buttons: 2 })).toBe(false);
  });
});
