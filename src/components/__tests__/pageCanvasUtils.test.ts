import { describe, expect, it } from 'vitest';
import {
  computeAdaptiveMinDist,
  computePointsLogicalBounds,
  logicalBoxToCanvasDirtyRect,
  shouldSkipPredictedTip,
} from '../pageCanvasUtils';

describe('pageCanvasUtils', () => {
  it('computes logical bounds for points', () => {
    expect(computePointsLogicalBounds([])).toBeNull();
    expect(
      computePointsLogicalBounds([
        { x: 10, y: 20 },
        { x: -5, y: 50 },
        { x: 30, y: 12 },
      ])
    ).toEqual({ minX: -5, minY: 12, maxX: 30, maxY: 50 });
  });

  it('converts logical box to clamped canvas dirty rect with tile offset', () => {
    const rect = logicalBoxToCanvasDirtyRect(100, 120, 200, 220, 10, 50, 60, 2, 1000, 1000);
    expect(rect).toEqual({
      x: 78, // floor((100 - 10 - 50) * 2) - 2 = 80 - 2
      y: 98, // floor((120 - 10 - 60) * 2) - 2 = 100 - 2
      w: 244, // ceil((200 + 10 - 50) * 2) + 2 - 78 = 322 - 78
      h: 244, // ceil((220 + 10 - 60) * 2) + 2 - 98 = 342 - 98
    });

    // Clamps cleanly to canvas boundaries
    const clamped = logicalBoxToCanvasDirtyRect(-50, -50, 900, 900, 20, 0, 0, 2, 500, 400);
    expect(clamped).toEqual({ x: 0, y: 0, w: 500, h: 400 });

    // Returns null for invalid or off-canvas regions
    expect(logicalBoxToCanvasDirtyRect(600, 600, 700, 700, 5, 0, 0, 1, 500, 500)).toBeNull();
    expect(logicalBoxToCanvasDirtyRect(NaN, 0, 10, 10, 5, 0, 0, 1, 500, 500)).toBeNull();
  });

  it('relaxes adaptive point spacing under high CPU contention', () => {
    const normal = computeAdaptiveMinDist(50, 1, false);
    const loaded = computeAdaptiveMinDist(50, 1, true);
    expect(normal).toBeCloseTo(1.5, 4);
    expect(loaded).toBeCloseTo(2.4, 4);
    expect(loaded).toBeGreaterThan(normal);

    // Still respects minimum floor at high zoom
    expect(computeAdaptiveMinDist(10, 8, false)).toBeGreaterThanOrEqual(0.45);
  });

  it('gates predicted tip only during brief CPU spikes (18ms < dt < 250ms)', () => {
    expect(shouldSkipPredictedTip(0)).toBe(false);
    expect(shouldSkipPredictedTip(8.3)).toBe(false);
    expect(shouldSkipPredictedTip(18)).toBe(false);
    expect(shouldSkipPredictedTip(19)).toBe(true);
    expect(shouldSkipPredictedTip(60)).toBe(true);
    expect(shouldSkipPredictedTip(300)).toBe(false);
  });
});
