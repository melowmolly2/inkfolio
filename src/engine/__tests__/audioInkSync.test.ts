import { describe, expect, it } from 'vitest';
import type { AudioRecording, Stroke } from '../../types/note';
import {
  classifyStrokeForReplay,
  computeReplayCutoffSignature,
  computeStrokeTimelineMarkers,
  findMatchingRecordingForStroke,
  getPartialStrokePoints,
  getStrokeAudioOffsetMs,
} from '../audioInkSync';

function makeStroke(overrides: Partial<Stroke> = {}): Stroke {
  return {
    id: overrides.id ?? 's-1',
    tool: 'ballpoint',
    color: '#18181b',
    size: 3,
    opacity: 1,
    points: overrides.points ?? [
      { x: 10, y: 10, pressure: 0.5, tiltX: 0, tiltY: 0, t: 10_000 },
      { x: 20, y: 20, pressure: 0.5, tiltX: 0, tiltY: 0, t: 10_200 },
      { x: 30, y: 30, pressure: 0.5, tiltX: 0, tiltY: 0, t: 10_400 },
      { x: 40, y: 40, pressure: 0.5, tiltX: 0, tiltY: 0, t: 10_600 },
    ],
    bbox: { minX: 10, minY: 10, maxX: 40, maxY: 40 },
    ...overrides,
  };
}

const REC_A: AudioRecording = {
  id: 'rec-a',
  assetId: 'asset-a',
  name: 'Lecture 1',
  startedAt: 10_000,
  durationMs: 30_000,
};

const REC_B: AudioRecording = {
  id: 'rec-b',
  assetId: 'asset-b',
  name: 'Lecture 2',
  startedAt: 15_000,
  durationMs: 30_000,
};

describe('audioInkSync', () => {
  it('prefers explicit audioRecordingId and audioOffsetMs over wall-clock overlap', () => {
    const stroke = makeStroke({
      audioRecordingId: 'rec-b',
      audioOffsetMs: 4_500,
      points: [
        { x: 0, y: 0, pressure: 0.5, tiltX: 0, tiltY: 0, t: 19_500 },
        { x: 10, y: 10, pressure: 0.5, tiltX: 0, tiltY: 0, t: 19_900 },
      ],
    });

    expect(getStrokeAudioOffsetMs(stroke, REC_A)).toBeNull();
    expect(getStrokeAudioOffsetMs(stroke, REC_B)).toBe(4_500);

    const match = findMatchingRecordingForStroke(stroke, [REC_A, REC_B]);
    expect(match?.recording.id).toBe('rec-b');
    expect(match?.offsetMs).toBe(4_500);
  });

  it('falls back to wall-clock point timestamps for legacy strokes without audioRecordingId', () => {
    const legacyStroke = makeStroke({
      points: [
        { x: 0, y: 0, pressure: 0.5, tiltX: 0, tiltY: 0, t: 12_500 },
        { x: 10, y: 10, pressure: 0.5, tiltX: 0, tiltY: 0, t: 12_800 },
      ],
    });

    expect(getStrokeAudioOffsetMs(legacyStroke, REC_A)).toBe(2_500);
    const match = findMatchingRecordingForStroke(legacyStroke, [REC_A, REC_B]);
    expect(match?.recording.id).toBe('rec-a');
    expect(match?.offsetMs).toBe(2_500);
  });

  it('classifies strokes into unrelated, future, active, and past phases', () => {
    const synced = makeStroke({
      audioRecordingId: 'rec-a',
      audioOffsetMs: 5_000,
      points: [
        { x: 0, y: 0, pressure: 0.5, tiltX: 0, tiltY: 0, t: 15_000 },
        { x: 10, y: 10, pressure: 0.5, tiltX: 0, tiltY: 0, t: 15_600 },
      ],
    });
    const unrelated = makeStroke({
      audioRecordingId: 'rec-b',
      audioOffsetMs: 1_000,
    });

    expect(classifyStrokeForReplay(unrelated, REC_A, 5_000)).toBe('unrelated');
    expect(classifyStrokeForReplay(synced, REC_A, 4_999)).toBe('future');
    expect(classifyStrokeForReplay(synced, REC_A, 5_000)).toBe('active');
    expect(classifyStrokeForReplay(synced, REC_A, 5_800)).toBe('active');
    expect(classifyStrokeForReplay(synced, REC_A, 7_000)).toBe('past');
  });

  it('progressively slices stroke points during active playback', () => {
    const synced = makeStroke({
      audioRecordingId: 'rec-a',
      audioOffsetMs: 2_000,
      points: [
        { x: 0, y: 0, pressure: 0.5, tiltX: 0, tiltY: 0, t: 12_000 },
        { x: 10, y: 0, pressure: 0.5, tiltX: 0, tiltY: 0, t: 12_200 },
        { x: 20, y: 0, pressure: 0.5, tiltX: 0, tiltY: 0, t: 12_400 },
        { x: 30, y: 0, pressure: 0.5, tiltX: 0, tiltY: 0, t: 12_600 },
      ],
    });

    expect(getPartialStrokePoints(synced, REC_A, 2_250)).toHaveLength(2);
    expect(getPartialStrokePoints(synced, REC_A, 2_450)).toHaveLength(3);
    expect(getPartialStrokePoints(synced, REC_A, 2_700)).toHaveLength(4);
  });

  it('computes timeline markers and stable cutoff signatures', () => {
    const s1 = makeStroke({ id: 's1', audioRecordingId: 'rec-a', audioOffsetMs: 3_000 });
    const s2 = makeStroke({ id: 's2', audioRecordingId: 'rec-a', audioOffsetMs: 15_000 });

    const markers = computeStrokeTimelineMarkers([s1, s2], REC_A, 30);
    expect(markers).toHaveLength(2);
    expect(markers[0]).toBeGreaterThan(0.05);
    expect(markers[0]).toBeLessThan(0.15);
    expect(markers[1]).toBeGreaterThan(0.45);
    expect(markers[1]).toBeLessThan(0.55);

    // Signature stays identical while no stroke crosses the playhead
    const sigA = computeReplayCutoffSignature([s1, s2], REC_A, 4_000, true);
    const sigB = computeReplayCutoffSignature([s1, s2], REC_A, 10_000, true);
    const sigC = computeReplayCutoffSignature([s1, s2], REC_A, 16_000, true);
    expect(sigA).toBe(sigB);
    expect(sigC).not.toBe(sigB);
    expect(computeReplayCutoffSignature([s1, s2], REC_A, 16_000, false)).toBe('');
  });
});
