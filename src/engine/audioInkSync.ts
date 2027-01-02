import type { AudioRecording, Stroke, StrokePoint } from '../types/note';

export const AUDIO_PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const;
export type AudioPlaybackRate = (typeof AUDIO_PLAYBACK_RATES)[number];

export type ReplayStrokePhase = 'unrelated' | 'past' | 'active' | 'future';

export interface ReplayRecordingRef {
  id: string;
  startedAt: number;
  durationMs: number;
}

const LEGACY_MATCH_TOLERANCE_MS = 2000;
const MIN_ACTIVE_HIGHLIGHT_MS = 1200;
const MAX_STROKE_DURATION_MS = 15_000;

/**
 * Resolves a stroke's millisecond offset within a specific audio recording.
 * Prefers explicit `stroke.audioRecordingId` + `stroke.audioOffsetMs` stamped during
 * recording, and falls back to wall-clock `points[0].t` matching for older notes.
 */
export function getStrokeAudioOffsetMs(
  stroke: Stroke,
  recording: ReplayRecordingRef
): number | null {
  if (stroke.audioRecordingId !== undefined) {
    if (stroke.audioRecordingId !== recording.id) return null;
    const raw =
      typeof stroke.audioOffsetMs === 'number' && Number.isFinite(stroke.audioOffsetMs)
        ? stroke.audioOffsetMs
        : Math.max(0, (stroke.points[0]?.t ?? recording.startedAt) - recording.startedAt);
    return Math.max(0, Math.min(recording.durationMs, raw));
  }

  const t0 = stroke.points[0]?.t ?? 0;
  if (t0 <= 0) return null;
  if (
    t0 >= recording.startedAt - LEGACY_MATCH_TOLERANCE_MS &&
    t0 <= recording.startedAt + recording.durationMs + LEGACY_MATCH_TOLERANCE_MS
  ) {
    return Math.max(0, Math.min(recording.durationMs, t0 - recording.startedAt));
  }
  return null;
}

/**
 * Finds the best matching AudioRecording and offset (in ms) for a clicked stroke.
 */
export function findMatchingRecordingForStroke(
  stroke: Stroke,
  recordings: AudioRecording[]
): { recording: AudioRecording; offsetMs: number } | null {
  if (recordings.length === 0) return null;

  if (stroke.audioRecordingId !== undefined) {
    const exact = recordings.find((r) => r.id === stroke.audioRecordingId);
    if (exact) {
      const offsetMs = getStrokeAudioOffsetMs(stroke, exact) ?? 0;
      return { recording: exact, offsetMs };
    }
    return null;
  }

  for (const rec of recordings) {
    const offsetMs = getStrokeAudioOffsetMs(stroke, rec);
    if (offsetMs !== null) {
      return { recording: rec, offsetMs };
    }
  }
  return null;
}

/**
 * Estimates how long a stroke took to draw based on its point timestamps.
 */
export function getStrokeDrawDurationMs(stroke: Stroke): number {
  if (stroke.points.length < 2) return 0;
  const firstT = stroke.points[0]?.t ?? 0;
  const lastT = stroke.points[stroke.points.length - 1]?.t ?? firstT;
  if (firstT <= 0 || lastT <= firstT) return 0;
  return Math.min(MAX_STROKE_DURATION_MS, lastT - firstT);
}

/**
 * Classifies a stroke relative to the current audio playhead offset.
 * - `unrelated`: stroke does not belong to this recording (always rendered normally)
 * - `future`: stroke was written after `currentOffsetMs` (dimmed in Ink Replay mode)
 * - `active`: stroke is currently being written / highlighted at `currentOffsetMs`
 * - `past`: stroke was already completed before `currentOffsetMs`
 */
export function classifyStrokeForReplay(
  stroke: Stroke,
  recording: ReplayRecordingRef,
  currentOffsetMs: number
): ReplayStrokePhase {
  const offsetMs = getStrokeAudioOffsetMs(stroke, recording);
  if (offsetMs === null) return 'unrelated';
  if (currentOffsetMs < offsetMs) return 'future';
  const drawDuration = getStrokeDrawDurationMs(stroke);
  const activeWindow = Math.max(MIN_ACTIVE_HIGHLIGHT_MS, drawDuration + 400);
  if (currentOffsetMs <= offsetMs + activeWindow) return 'active';
  return 'past';
}

/**
 * Returns the prefix of stroke points already drawn at `currentOffsetMs` for
 * progressive pen-tip replay animation.
 */
export function getPartialStrokePoints(
  stroke: Stroke,
  recording: ReplayRecordingRef,
  currentOffsetMs: number
): StrokePoint[] {
  const pts = stroke.points;
  if (pts.length <= 2) return pts;
  const offsetMs = getStrokeAudioOffsetMs(stroke, recording);
  if (offsetMs === null) return pts;

  const elapsedIntoStroke = currentOffsetMs - offsetMs;
  if (elapsedIntoStroke <= 0) return pts.slice(0, 2);

  const firstT = pts[0]?.t ?? 0;
  const lastT = pts[pts.length - 1]?.t ?? firstT;
  const drawDur = lastT > firstT ? Math.min(MAX_STROKE_DURATION_MS, lastT - firstT) : 0;

  if (drawDur <= 0 || elapsedIntoStroke >= drawDur) {
    return pts;
  }

  // Slice points whose relative time from firstT is within elapsedIntoStroke
  const cutoffT = firstT + elapsedIntoStroke;
  let endIdx = 2;
  while (endIdx < pts.length && (pts[endIdx]?.t ?? cutoffT) <= cutoffT) {
    endIdx++;
  }
  return pts.slice(0, Math.max(2, endIdx));
}

/**
 * Computes normalized [0..1] timeline marker positions where strokes were written
 * during a recording, deduplicated into buckets for clean scrubber visualization.
 */
export function computeStrokeTimelineMarkers(
  strokes: Stroke[],
  recording: ReplayRecordingRef,
  bucketCount = 48
): number[] {
  if (recording.durationMs <= 0 || strokes.length === 0) return [];
  const buckets = new Set<number>();
  for (const s of strokes) {
    const offsetMs = getStrokeAudioOffsetMs(s, recording);
    if (offsetMs === null) continue;
    const ratio = Math.max(0, Math.min(1, offsetMs / recording.durationMs));
    const bucket = Math.min(bucketCount - 1, Math.floor(ratio * bucketCount));
    buckets.add(bucket);
  }
  return Array.from(buckets)
    .sort((a, b) => a - b)
    .map((b) => (b + 0.5) / bucketCount);
}

/**
 * Produces a compact signature that only changes when a stroke transitions
 * between `future` and revealed (`active`/`past`), avoiding unnecessary committed
 * canvas repaints on every animation frame.
 */
export function computeReplayCutoffSignature(
  strokes: Stroke[],
  recording: ReplayRecordingRef | null,
  currentOffsetMs: number,
  replayInkEnabled: boolean
): string {
  if (!recording || !replayInkEnabled) return '';
  let futureCount = 0;
  let revealedCount = 0;
  for (const s of strokes) {
    const phase = classifyStrokeForReplay(s, recording, currentOffsetMs);
    if (phase === 'future') {
      futureCount++;
    } else if (phase === 'active' || phase === 'past') {
      revealedCount++;
    }
  }
  return `${recording.id}:${revealedCount}:${futureCount}`;
}
