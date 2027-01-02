import { useEffect, useRef, useState } from 'react';
import { ArrowCounterClockwise, Pause, Play, Timer } from '@phosphor-icons/react';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';

type PomodoroMode = 'focus' | 'short' | 'long';

const MODE_SECONDS: Record<PomodoroMode, number> = {
  focus: 25 * 60,
  short: 5 * 60,
  long: 15 * 60,
};

function playSoftChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.38);
    });
    window.setTimeout(() => void ctx.close(), 1200);
  } catch {
    // Ignore audio errors in restricted contexts
  }
}

function formatPomodoroTime(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function PomodoroTimer() {
  const { t } = useT();
  const showToast = useAppStore((s) => s.showToast);

  const [mode, setMode] = useState<PomodoroMode>('focus');
  const [remainingSec, setRemainingSec] = useState<number>(MODE_SECONDS.focus);
  const [running, setRunning] = useState(false);
  const [open, setOpen] = useState(false);
  const [completedSessions, setCompletedSessions] = useState(0);
  const [customMin, setCustomMin] = useState('25');
  const containerRef = useRef<HTMLDivElement>(null);
  const remainingRef = useRef<number>(MODE_SECONDS.focus);
  const modeRef = useRef<PomodoroMode>('focus');

  useEffect(() => {
    remainingRef.current = remainingSec;
  }, [remainingSec]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      const next = remainingRef.current - 1;
      if (next <= 0) {
        remainingRef.current = 0;
        setRemainingSec(0);
        setRunning(false);
        playSoftChime();
        if (modeRef.current === 'focus') {
          setCompletedSessions((c) => c + 1);
          showToast(t('pomodoro.focusDone'));
        } else {
          showToast(t('pomodoro.breakDone'));
        }
      } else {
        remainingRef.current = next;
        setRemainingSec(next);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, t, showToast]);

  // Allow Command Palette to toggle Pomodoro via custom event without re-subscribing every second
  useEffect(() => {
    const onToggle = () => {
      setRunning((r) => {
        if (!r && remainingRef.current === 0) {
          const resetSec = MODE_SECONDS[modeRef.current];
          remainingRef.current = resetSec;
          setRemainingSec(resetSec);
        }
        return !r;
      });
    };
    window.addEventListener('inkfolio:pomodoro:toggle', onToggle);
    return () => window.removeEventListener('inkfolio:pomodoro:toggle', onToggle);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [open]);

  const selectMode = (nextMode: PomodoroMode) => {
    setMode(nextMode);
    setRunning(false);
    setRemainingSec(MODE_SECONDS[nextMode]);
  };

  const applyCustomMinutes = () => {
    const mins = Math.max(1, Math.min(180, Number.parseInt(customMin, 10) || 25));
    setCustomMin(String(mins));
    setRunning(false);
    setRemainingSec(mins * 60);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        data-testid="pomodoro-btn"
        title={t('pomodoro.title')}
        className={`flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium tabular-nums transition-colors ${
          running
            ? mode === 'focus'
              ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-800'
              : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800'
            : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
        }`}
      >
        <Timer size={15} weight={running ? 'fill' : 'regular'} />
        {running && <span className="hidden sm:inline">{formatPomodoroTime(remainingSec)}</span>}
      </button>

      {open && (
        <div className="absolute right-0 top-10 z-50 w-64 rounded-2xl border border-zinc-200 bg-white p-3.5 shadow-2xl dark:border-zinc-700 dark:bg-zinc-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Pomodoro
            </span>
            <span className="text-[10px] text-zinc-500 dark:text-zinc-400">
              {t('pomodoro.sessionsDone', { count: completedSessions })}
            </span>
          </div>

          <div className="mt-2 grid grid-cols-3 gap-1 rounded-lg bg-zinc-100 p-1 text-[11px] dark:bg-zinc-800">
            {(
              [
                { id: 'focus', label: t('pomodoro.focus25') },
                { id: 'short', label: t('pomodoro.break5') },
                { id: 'long', label: t('pomodoro.long15') },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => selectMode(m.id)}
                className={`rounded-md py-1 font-medium transition-colors ${
                  mode === m.id
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-700 dark:text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="my-3 text-center font-mono text-3xl font-bold tracking-tight tabular-nums text-zinc-900 dark:text-zinc-100">
            {formatPomodoroTime(remainingSec)}
          </div>

          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (!running && remainingSec === 0) {
                  setRemainingSec(MODE_SECONDS[mode]);
                }
                setRunning((r) => !r);
              }}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
            >
              {running ? <Pause size={13} weight="fill" /> : <Play size={13} weight="fill" />}
              {running ? t('pomodoro.pause') : t('pomodoro.start')}
            </button>
            <button
              type="button"
              onClick={() => {
                setRunning(false);
                setRemainingSec(MODE_SECONDS[mode]);
              }}
              title={t('pomodoro.reset')}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <ArrowCounterClockwise size={14} />
            </button>
          </div>

          <div className="mt-3 flex items-center gap-1.5 border-t border-zinc-200 pt-2.5 dark:border-zinc-800">
            <input
              type="number"
              min={1}
              max={180}
              value={customMin}
              onChange={(e) => setCustomMin(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyCustomMinutes();
              }}
              className="w-16 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs tabular-nums text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
            />
            <span className="text-[11px] text-zinc-500">{t('pomodoro.min')}</span>
            <button
              type="button"
              onClick={applyCustomMinutes}
              className="ml-auto rounded-lg border border-zinc-200 px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              {t('pomodoro.set')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
