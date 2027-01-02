import { useMemo } from 'react';
import {
  ArrowCounterClockwise,
  ArrowClockwise,
  Pause,
  PenNib,
  Play,
  X,
} from '@phosphor-icons/react';
import {
  computeStrokeTimelineMarkers,
  type AudioPlaybackRate,
} from '../engine/audioInkSync';
import { useT } from '../i18n';
import type { AudioRecording, Stroke } from '../types/note';

function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

interface AudioReplayBarProps {
  recording: AudioRecording;
  pageStrokes: Stroke[];
  currentMs: number;
  paused: boolean;
  playbackRate: AudioPlaybackRate;
  replayInkEnabled: boolean;
  onTogglePause: () => void;
  onSeekMs: (nextMs: number) => void;
  onCycleSpeed: () => void;
  onToggleReplayInk: () => void;
  onClose: () => void;
}

export function AudioReplayBar({
  recording,
  pageStrokes,
  currentMs,
  paused,
  playbackRate,
  replayInkEnabled,
  onTogglePause,
  onSeekMs,
  onCycleSpeed,
  onToggleReplayInk,
  onClose,
}: AudioReplayBarProps) {
  const { lang } = useT();
  const isVi = lang === 'vi';
  const durationMs = Math.max(500, recording.durationMs);
  const clampedMs = Math.max(0, Math.min(durationMs, currentMs));

  const markers = useMemo(
    () => computeStrokeTimelineMarkers(pageStrokes, recording, 48),
    [pageStrokes, recording]
  );

  return (
    <div
      data-testid="audio-replay-bar"
      className="fixed left-1/2 top-14 z-40 flex w-[min(94vw,640px)] -translate-x-1/2 items-center gap-2 rounded-2xl border border-zinc-200/90 bg-white/95 px-3 py-2 shadow-xl backdrop-blur-md dark:border-zinc-700/90 dark:bg-zinc-900/95"
    >
      <button
        type="button"
        data-testid="audio-replay-playpause"
        onClick={onTogglePause}
        title={paused ? (isVi ? 'Phát tiếp' : 'Resume') : isVi ? 'Tạm dừng' : 'Pause'}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white hover:bg-blue-700 active:scale-95 transition-all"
      >
        {paused ? <Play size={14} weight="fill" /> : <Pause size={14} weight="fill" />}
      </button>

      <button
        type="button"
        data-testid="audio-replay-back10"
        onClick={() => onSeekMs(Math.max(0, clampedMs - 10_000))}
        title={isVi ? 'Lùi 10 giây' : 'Back 10s'}
        className="flex h-7 items-center gap-0.5 rounded-lg px-1.5 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
      >
        <ArrowCounterClockwise size={13} />
        <span>10s</span>
      </button>

      <button
        type="button"
        data-testid="audio-replay-fwd10"
        onClick={() => onSeekMs(Math.min(durationMs, clampedMs + 10_000))}
        title={isVi ? 'Tua 10 giây' : 'Forward 10s'}
        className="flex h-7 items-center gap-0.5 rounded-lg px-1.5 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
      >
        <ArrowClockwise size={13} />
        <span>10s</span>
      </button>

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="truncate font-medium text-zinc-800 dark:text-zinc-100">
            {recording.name}
          </span>
          <span
            data-testid="audio-replay-time"
            className="shrink-0 font-mono text-[10px] tabular-nums text-zinc-500 dark:text-zinc-400"
          >
            {formatDurationMs(clampedMs)} / {formatDurationMs(durationMs)}
          </span>
        </div>

        <div className="relative flex h-4 items-center">
          <input
            type="range"
            data-testid="audio-replay-scrubber"
            min={0}
            max={durationMs}
            step={50}
            value={Math.round(clampedMs)}
            onChange={(e) => onSeekMs(Number(e.target.value))}
            aria-label={isVi ? 'Thanh tua ghi âm đồng bộ nét viết' : 'Audio replay timeline'}
            className="h-1.5 w-full cursor-pointer accent-blue-600"
          />
          {markers.length > 0 && (
            <div className="pointer-events-none absolute inset-x-1 bottom-0 h-1">
              {markers.map((pos, i) => (
                <span
                  key={i}
                  style={{ left: `${(pos * 100).toFixed(1)}%` }}
                  className="absolute top-0 h-1 w-1 -translate-x-1/2 rounded-full bg-blue-500/75"
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <button
        type="button"
        data-testid="audio-replay-speed"
        onClick={onCycleSpeed}
        title={isVi ? 'Tốc độ phát' : 'Playback speed'}
        className="h-7 shrink-0 rounded-lg border border-zinc-200 px-2 text-[11px] font-semibold tabular-nums text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
      >
        {playbackRate}x
      </button>

      <button
        type="button"
        data-testid="audio-replay-ink-toggle"
        aria-pressed={replayInkEnabled}
        onClick={onToggleReplayInk}
        title={
          isVi
            ? 'Phát lại nét viết theo giọng nói (Alt+Click nét chữ để tua)'
            : 'Ink Replay mode: dim future ink until written (Alt+Click stroke to jump)'
        }
        className={`flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition-colors ${
          replayInkEnabled
            ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
            : 'border-zinc-200 text-zinc-500 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800'
        }`}
      >
        <PenNib size={13} weight={replayInkEnabled ? 'fill' : 'regular'} />
        <span className="hidden sm:inline">{isVi ? 'Nét viết' : 'Ink'}</span>
      </button>

      <button
        type="button"
        data-testid="audio-replay-close"
        onClick={onClose}
        title={isVi ? 'Đóng trình phát' : 'Close player'}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
      >
        <X size={14} />
      </button>
    </div>
  );
}
