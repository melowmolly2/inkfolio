import { useEffect, useRef } from 'react';
import { ArrowsClockwise, X } from '@phosphor-icons/react';
import { RULER_HEIGHT, snapRulerAngle } from '../engine/ruler';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';

interface Props {
  zoom: number;
  pageWidth: number;
  pageHeight: number;
}

export function RulerOverlay({ zoom, pageWidth, pageHeight }: Props) {
  const { t } = useT();
  const { ruler, updateRuler, toggleRuler, darkMode } = useAppStore();
  const rulerRef = useRef<HTMLDivElement>(null);
  const cleanupRotateRef = useRef<(() => void) | null>(null);
  const dragRef = useRef<{
    type: 'move' | 'rotate';
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origAngle: number;
    startPtrAngle: number;
  } | null>(null);

  useEffect(() => {
    const el = rulerRef.current;
    if (!el || !ruler.visible) return;
    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      const step = e.deltaY > 0 ? 1 : -1;
      const curAngle = useAppStore.getState().ruler.angle;
      const { angle } = snapRulerAngle(curAngle + step * 2, 1.5);
      updateRuler({ angle });
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [ruler.visible, updateRuler]);

  useEffect(() => {
    if (!ruler.visible) {
      cleanupRotateRef.current?.();
    }
    return () => {
      cleanupRotateRef.current?.();
    };
  }, [ruler.visible]);

  if (!ruler.visible) return null;

  const widthPx = ruler.length * zoom;
  const heightPx = RULER_HEIGHT * zoom;
  const leftPx = ruler.x * zoom - widthPx / 2;
  const topPx = ruler.y * zoom - heightPx / 2;

  const onMovePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    dragRef.current = {
      type: 'move',
      startX: e.clientX,
      startY: e.clientY,
      origX: ruler.x,
      origY: ruler.y,
      origAngle: ruler.angle,
      startPtrAngle: 0,
    };
  };

  const onRotatePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.preventDefault();
    cleanupRotateRef.current?.();
    const pointerId = e.pointerId;
    const parentRect = e.currentTarget.closest('.ruler-body')?.getBoundingClientRect();
    const cx = parentRect ? parentRect.left + parentRect.width / 2 : e.clientX;
    const cy = parentRect ? parentRect.top + parentRect.height / 2 : e.clientY;
    const startPtrAngle = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
    dragRef.current = {
      type: 'rotate',
      startX: cx,
      startY: cy,
      origX: ruler.x,
      origY: ruler.y,
      origAngle: ruler.angle,
      startPtrAngle,
    };

    const onWinMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      const d = dragRef.current;
      if (!d || d.type !== 'rotate') return;
      const curPtrAngle = (Math.atan2(mv.clientY - d.startY, mv.clientX - d.startX) * 180) / Math.PI;
      const { angle } = snapRulerAngle(d.origAngle + (curPtrAngle - d.startPtrAngle), 3);
      updateRuler({ angle });
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
      window.removeEventListener('pointercancel', onWinUp);
      if (cleanupRotateRef.current === cleanup) {
        cleanupRotateRef.current = null;
      }
      if (dragRef.current?.type === 'rotate') {
        dragRef.current = null;
      }
    };
    const onWinUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      cleanup();
    };
    cleanupRotateRef.current = cleanup;
    window.addEventListener('pointermove', onWinMove);
    window.addEventListener('pointerup', onWinUp);
    window.addEventListener('pointercancel', onWinUp);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.type !== 'move') return;
    const dx = (e.clientX - d.startX) / zoom;
    const dy = (e.clientY - d.startY) / zoom;
    updateRuler({
      x: Math.max(40, Math.min(pageWidth - 40, d.origX + dx)),
      y: Math.max(30, Math.min(pageHeight - 30, d.origY + dy)),
    });
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.type === 'move') {
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const ticks = Math.max(1, Math.floor(ruler.length / 10));

  return (
    <div
      ref={rulerRef}
      onPointerDown={onMovePointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      style={{
        left: leftPx,
        top: topPx,
        width: widthPx,
        height: heightPx,
        transform: `rotate(${ruler.angle}deg)`,
        transformOrigin: 'center center',
      }}
      className={`ruler-body absolute z-30 select-none cursor-grab active:cursor-grabbing rounded-md border shadow-lg backdrop-blur-sm transition-colors ${
        darkMode
          ? 'border-sky-400/50 bg-slate-900/70 text-sky-100'
          : 'border-blue-600/45 bg-blue-50/75 text-slate-800'
      }`}
    >
      {/* Top & bottom ruler tick marks */}
      <svg className="pointer-events-none absolute inset-0 h-full w-full" preserveAspectRatio="none">
        {Array.from({ length: ticks + 1 }).map((_, idx) => {
          const x = (idx / ticks) * widthPx;
          const isMajor = idx % 5 === 0;
          const len = isMajor ? 10 : 5;
          return (
            <g key={idx} stroke={darkMode ? 'rgba(186,230,253,0.7)' : 'rgba(30,64,175,0.55)'}>
              <line x1={x} y1={0} x2={x} y2={len} strokeWidth={isMajor ? 1.4 : 0.9} />
              <line
                x1={x}
                y1={heightPx - len}
                x2={x}
                y2={heightPx}
                strokeWidth={isMajor ? 1.4 : 0.9}
              />
            </g>
          );
        })}
      </svg>

      {/* Center controls */}
      <div className="relative z-10 flex h-full w-full items-center justify-between px-3 text-[11px] font-semibold">
        <div className="flex items-center gap-1" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              updateRuler({ angle: 0 });
            }}
            title={t('ruler.reset')}
            className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-mono text-blue-700 shadow-xs hover:bg-white dark:bg-slate-800/90 dark:text-sky-300"
          >
            {ruler.angle.toFixed(0)}°
          </button>
          {[0, 30, 45, 90].map((deg) => {
            const active = Math.abs((((ruler.angle % 180) + 180) % 180) - deg) < 1;
            return (
              <button
                key={deg}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  updateRuler({ angle: deg });
                }}
                className={`hidden sm:inline-flex rounded px-1 py-0.5 text-[9px] font-mono transition-colors ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'bg-white/65 text-slate-700 hover:bg-white dark:bg-slate-800/70 dark:text-sky-200 dark:hover:bg-slate-800'
                }`}
              >
                {deg}°
              </button>
            );
          })}
        </div>

        <span className="pointer-events-none hidden sm:inline text-[10px] opacity-70">
          {t('ruler.hint')}
        </span>

        <div className="flex items-center gap-1" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            onPointerDown={onRotatePointerDown}
            title={t('ruler.rotate')}
            className="flex h-6 w-6 cursor-ew-resize items-center justify-center rounded-full bg-white/85 text-blue-600 shadow-xs hover:bg-white dark:bg-slate-800 dark:text-sky-300"
          >
            <ArrowsClockwise size={12} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleRuler();
            }}
            title={t('ruler.hide')}
            className="flex h-6 w-6 items-center justify-center rounded-full bg-white/85 text-zinc-600 shadow-xs hover:text-red-500 dark:bg-slate-800 dark:text-zinc-300"
          >
            <X size={12} />
          </button>
        </div>
      </div>
    </div>
  );
}
