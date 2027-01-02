import { describe, it, expect } from 'vitest';
import {
  buildCustomStampSvgPaths,
  createCustomStampFromStrokes,
  instantiateCustomStampStrokes,
} from '../stamps';
import type { Stroke } from '../../types/note';

function makeTestStroke(id: string, x1: number, y1: number, x2: number, y2: number): Stroke {
  return {
    id,
    tool: 'ballpoint',
    color: '#1e40af',
    size: 2.5,
    opacity: 1,
    points: [
      { x: x1, y: y1, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
      { x: x2, y: y2, pressure: 0.5, tiltX: 0, tiltY: 0, t: 10 },
    ],
    bbox: {
      minX: Math.min(x1, x2),
      minY: Math.min(y1, y2),
      maxX: Math.max(x1, x2),
      maxY: Math.max(y1, y2),
    },
    audioRecordingId: 'rec-old',
    audioOffsetMs: 1234,
  };
}

describe('customStamps engine', () => {
  it('returns null when stroke array is empty', () => {
    expect(createCustomStampFromStrokes([], 'Empty')).toBeNull();
  });

  it('normalizes strokes around (0, 0) center and strips audio metadata', () => {
    const s1 = makeTestStroke('s1', 100, 200, 200, 200);
    const s2 = makeTestStroke('s2', 150, 150, 150, 250);
    const stamp = createCustomStampFromStrokes([s1, s2], '  Mạch RC  ');

    expect(stamp).not.toBeNull();
    expect(stamp!.name).toBe('Mạch RC');
    expect(stamp!.width).toBe(100);
    expect(stamp!.height).toBe(100);
    expect(stamp!.strokes).toHaveLength(2);
    // Center was (150, 200), so s1 becomes (-50, 0) -> (50, 0)
    expect(stamp!.strokes[0].points[0].x).toBe(-50);
    expect(stamp!.strokes[0].points[0].y).toBe(0);
    expect(stamp!.strokes[0].points[1].x).toBe(50);
    expect(stamp!.strokes[0].points[1].y).toBe(0);
    // Audio metadata must be stripped
    expect(stamp!.strokes[0].audioRecordingId).toBeUndefined();
    expect(stamp!.strokes[0].audioOffsetMs).toBeUndefined();
  });

  it('instantiates fresh stroke IDs centered at target coordinates', () => {
    const s1 = makeTestStroke('s1', 10, 20, 50, 60);
    const stamp = createCustomStampFromStrokes([s1], 'Box')!;

    const a = instantiateCustomStampStrokes(stamp, 300, 400);
    const b = instantiateCustomStampStrokes(stamp, 300, 400);

    expect(a).toHaveLength(1);
    expect(a[0].id).not.toBe(b[0].id);
    expect(a[0].points[0].x).toBe(280);
    expect(a[0].points[0].y).toBe(380);
    expect(a[0].points[1].x).toBe(320);
    expect(a[0].points[1].y).toBe(420);
    expect(a[0].bbox).toEqual({ minX: 280, minY: 380, maxX: 320, maxY: 420 });
  });

  it('generates valid SVG thumbnail paths within [0, width] x [0, height]', () => {
    const s1 = makeTestStroke('s1', 100, 100, 180, 140);
    const stamp = createCustomStampFromStrokes([s1], 'Diagonal')!;
    const paths = buildCustomStampSvgPaths(stamp);

    expect(paths).toHaveLength(1);
    expect(paths[0].d).toBe('M0.0 0.0L80.0 40.0');
    expect(paths[0].color).toBe('#1e40af');
  });
});
