import { describe, expect, it } from 'vitest';
import type { Stroke } from '../../types/note';
import { computeBBox, hitTestStroke } from '../strokeRenderer';
import {
  findTopmostHitStroke,
  getStrokeSpatialIndex,
  queryStrokeIndexSetInRect,
  queryStrokesInRect,
  SPATIAL_INDEX_THRESHOLD,
} from '../spatialIndex';

function makeStroke(
  id: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  tool: Stroke['tool'] = 'ballpoint',
  size = 3
): Stroke {
  const points = [
    { x: x1, y: y1, pressure: 0.5, tiltX: 0, tiltY: 0, t: 100 },
    { x: x2, y: y2, pressure: 0.5, tiltX: 0, tiltY: 0, t: 200 },
  ];
  return {
    id,
    tool,
    color: '#18181b',
    size,
    opacity: 1,
    points,
    bbox: computeBBox(points, 8),
  };
}

describe('StrokeSpatialIndex', () => {
  it('returns the exact same results as linear scan across 1,500 strokes including highlighters and oversized strokes', () => {
    const strokes: Stroke[] = [];
    for (let i = 0; i < 1500; i++) {
      const col = i % 30;
      const row = Math.floor(i / 30);
      const x = col * 120 + (i % 7) * 5;
      const y = row * 90 + (i % 5) * 4;
      const isHl = i % 10 === 0;
      strokes.push(makeStroke(`s-${i}`, x, y, x + 40, y + 20, isHl ? 'highlighter' : 'ballpoint', isHl ? 14 : 3));
    }
    // Add an oversized diagonal stroke spanning >256 cells (overflow bucket)
    strokes.push(makeStroke('s-giant', -1000, -1000, 6000, 6000, 'ballpoint', 4));
    // Add a stroke in negative coordinates
    strokes.push(makeStroke('s-neg', -450, -320, -400, -290, 'fountain', 3));

    const probePoints = [
      { x: 140, y: 100 },
      { x: 1220, y: 910 },
      { x: 2500, y: 2500 },
      { x: -425, y: -305 },
      { x: 9999, y: 9999 },
    ];

    for (const pt of probePoints) {
      const radius = 14;
      const linearHits = strokes.filter((s) => hitTestStroke(s, pt.x, pt.y, radius));
      const indexedCandidates = queryStrokesInRect(
        strokes,
        pt.x - radius,
        pt.y - radius,
        pt.x + radius,
        pt.y + radius
      );
      const indexedHits = indexedCandidates.filter((s) => hitTestStroke(s, pt.x, pt.y, radius));

      expect(indexedHits.map((s) => s.id)).toEqual(linearHits.map((s) => s.id));

      const topLinear = [...linearHits].reverse()[0]?.id ?? null;
      const topIndexed = findTopmostHitStroke(strokes, pt.x, pt.y, radius, hitTestStroke)?.id ?? null;
      expect(topIndexed).toBe(topLinear);
    }
  });

  it('caches the index per immutable Stroke[] array and bypasses indexing below threshold', () => {
    const small = [makeStroke('s-1', 10, 10, 50, 50)];
    expect(small.length).toBeLessThan(SPATIAL_INDEX_THRESHOLD);
    expect(queryStrokesInRect(small, 0, 0, 100, 100)).toBe(small);
    expect(queryStrokeIndexSetInRect(small, 0, 0, 100, 100)).toBeNull();

    const large = Array.from({ length: SPATIAL_INDEX_THRESHOLD + 10 }, (_, i) =>
      makeStroke(`l-${i}`, i * 50, i * 30, i * 50 + 20, i * 30 + 20)
    );
    const idx1 = getStrokeSpatialIndex(large);
    const idx2 = getStrokeSpatialIndex(large);
    expect(idx1).toBe(idx2);

    const cloned = [...large];
    const idx3 = getStrokeSpatialIndex(cloned);
    expect(idx3).not.toBe(idx1);
  });

  it('handles 5,000 strokes with fast local queries', () => {
    const strokes: Stroke[] = Array.from({ length: 5000 }, (_, i) => {
      const x = (i % 100) * 80;
      const y = Math.floor(i / 100) * 80;
      return makeStroke(`perf-${i}`, x, y, x + 30, y + 15);
    });

    // Warm cache
    getStrokeSpatialIndex(strokes);

    const start = performance.now();
    for (let q = 0; q < 100; q++) {
      const res = queryStrokesInRect(strokes, 1600, 1600, 1640, 1640);
      expect(res.length).toBeLessThan(30);
    }
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(200);
  });
});
