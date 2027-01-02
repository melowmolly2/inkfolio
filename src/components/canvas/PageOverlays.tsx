import { memo } from 'react';
import { ArrowsDownUp, Scissors, X } from '@phosphor-icons/react';
import {
  classifyStrokeForReplay,
  getPartialStrokePoints,
  type ReplayRecordingRef,
} from '../../engine/audioInkSync';
import { isClosedShapeKind } from '../../engine/shapeBuilder';
import { useT } from '../../i18n';
import type { Stroke, TapeBlock } from '../../types/note';
import type { AddSpaceBarState } from './useCanvasSelectionAndSpaceDrag';

export const AudioInkHighlightOverlay = memo(function AudioInkHighlightOverlay({
  pageWidth,
  pageHeight,
  strokes,
  audioPlaybackTime,
  activeRecording,
  replayInkEnabled = true,
}: {
  pageWidth: number;
  pageHeight: number;
  strokes: Stroke[];
  audioPlaybackTime: number;
  activeRecording?: ReplayRecordingRef | null;
  replayInkEnabled?: boolean;
}) {
  const currentOffsetMs = activeRecording
    ? Math.max(0, audioPlaybackTime - activeRecording.startedAt)
    : 0;

  return (
    <svg
      viewBox={`0 0 ${pageWidth} ${pageHeight}`}
      className="pointer-events-none absolute inset-0 z-[4] h-full w-full"
    >
      {strokes.map((s) => {
        let isHighlighted = false;
        let displayPoints = s.points;
        if (activeRecording) {
          const phase = classifyStrokeForReplay(s, activeRecording, currentOffsetMs);
          if (phase === 'active') {
            isHighlighted = true;
            if (replayInkEnabled && !s.shape) {
              displayPoints = getPartialStrokePoints(s, activeRecording, currentOffsetMs);
            }
          }
        } else {
          const t0 = s.points[0]?.t ?? 0;
          if (t0 > 0 && Math.abs(audioPlaybackTime - t0) <= 2500) {
            isHighlighted = true;
          }
        }
        if (!isHighlighted) return null;
        const sw = Math.max(6, s.size * 3);
        if (s.shape?.kind === 'circle' || s.shape?.kind === 'ellipse') {
          return (
            <ellipse
              key={`aud-${s.id}`}
              cx={s.shape.cx ?? 0}
              cy={s.shape.cy ?? 0}
              rx={s.shape.rx ?? 10}
              ry={s.shape.ry ?? 10}
              fill="none"
              stroke="#3b82f6"
              strokeWidth={sw}
              opacity={0.35}
            />
          );
        }
        if (s.shape && s.shape.points.length >= 2) {
          const pts = s.shape.points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
          if (isClosedShapeKind(s.shape.kind)) {
            return (
              <polygon
                key={`aud-${s.id}`}
                points={pts}
                fill="none"
                stroke="#3b82f6"
                strokeWidth={sw}
                strokeLinejoin="round"
                opacity={0.35}
              />
            );
          }
          return (
            <polyline
              key={`aud-${s.id}`}
              points={pts}
              fill="none"
              stroke="#3b82f6"
              strokeWidth={sw}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={0.35}
            />
          );
        }
        if (displayPoints.length === 0) return null;
        if (displayPoints.length === 1) {
          const p = displayPoints[0];
          return (
            <circle
              key={`aud-${s.id}`}
              cx={p.x}
              cy={p.y}
              r={sw / 2}
              fill="#3b82f6"
              opacity={0.4}
            />
          );
        }
        const pts = displayPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        const tip = displayPoints[displayPoints.length - 1];
        return (
          <g key={`aud-${s.id}`}>
            <polyline
              points={pts}
              fill="none"
              stroke="#3b82f6"
              strokeWidth={sw}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={0.35}
            />
            {replayInkEnabled && activeRecording && tip && (
              <circle
                cx={tip.x}
                cy={tip.y}
                r={Math.max(4, s.size * 1.3)}
                fill="#2563eb"
                opacity={0.85}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
});

export const ScratchOutGhostOverlay = memo(function ScratchOutGhostOverlay({
  pageWidth,
  pageHeight,
  ghost,
}: {
  pageWidth: number;
  pageHeight: number;
  ghost: { key: string; strokes: Stroke[] };
}) {
  return (
    <svg
      key={ghost.key}
      viewBox={`0 0 ${pageWidth} ${pageHeight}`}
      style={{ animation: 'inkfolio-scratch-poof 240ms ease-out forwards' }}
      className="pointer-events-none absolute inset-0 z-[5] h-full w-full"
    >
      {ghost.strokes.map((s) => {
        if (s.shape) {
          if (s.shape.points && s.shape.points.length >= 2) {
            const shapePts = s.shape.points
              .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
              .join(' ');
            return (
              <polyline
                key={`ghost-${s.id}`}
                points={shapePts}
                fill="none"
                stroke="#ef4444"
                strokeWidth={Math.max(3, s.size * 1.5)}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            );
          }
          return (
            <rect
              key={`ghost-${s.id}`}
              x={s.bbox.minX}
              y={s.bbox.minY}
              width={Math.max(1, s.bbox.maxX - s.bbox.minX)}
              height={Math.max(1, s.bbox.maxY - s.bbox.minY)}
              fill="none"
              stroke="#ef4444"
              strokeWidth={Math.max(3, s.size * 1.5)}
              rx={4}
            />
          );
        }
        if (s.points.length === 1) {
          const p = s.points[0];
          return (
            <circle
              key={`ghost-${s.id}`}
              cx={p.x}
              cy={p.y}
              r={Math.max(3, s.size * 1.4)}
              fill="#ef4444"
            />
          );
        }
        if (s.points.length === 0) return null;
        const pts = s.points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        return (
          <polyline
            key={`ghost-${s.id}`}
            points={pts}
            fill="none"
            stroke="#ef4444"
            strokeWidth={Math.max(3, s.size * 1.5)}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      })}
    </svg>
  );
});

export const StudyTapeOverlay = memo(function StudyTapeOverlay({
  pageId,
  tapeBlocks,
  zoom,
  toggleTapeRevealed,
  deleteTapeBlock,
}: {
  pageId: string;
  tapeBlocks: TapeBlock[];
  zoom: number;
  toggleTapeRevealed: (pageId: string, tapeId: string) => void;
  deleteTapeBlock: (pageId: string, tapeId: string) => void;
}) {
  const { t } = useT();
  return (
    <div className="pointer-events-none absolute inset-0 z-[15]">
      {tapeBlocks.map((tb) => {
        const revealed = Boolean(tb.revealed);
        return (
          <div
            key={tb.id}
            style={{
              left: tb.x * zoom,
              top: tb.y * zoom,
              width: tb.width * zoom,
              height: tb.height * zoom,
            }}
            className="group/tape pointer-events-auto absolute"
          >
            <button
              type="button"
              data-testid="study-tape-item"
              aria-pressed={revealed}
              title={revealed ? t('tape.tapToHide') : t('tape.tapToReveal')}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                toggleTapeRevealed(pageId, tb.id);
              }}
              style={{
                backgroundColor: tb.color,
                backgroundImage: revealed
                  ? 'none'
                  : 'repeating-linear-gradient(45deg, rgba(255,255,255,0.18) 0px, rgba(255,255,255,0.18) 6px, transparent 6px, transparent 12px)',
                opacity: revealed ? 0.2 : 0.95,
              }}
              className={`flex h-full w-full cursor-pointer items-center justify-center rounded-md transition-opacity ${
                revealed
                  ? 'border-2 border-dashed border-zinc-600/70'
                  : 'shadow-sm ring-1 ring-black/15'
              }`}
            />
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                deleteTapeBlock(pageId, tb.id);
              }}
              title={t('tape.delete')}
              aria-label={t('tape.delete')}
              className="absolute -top-2 -right-2 hidden h-5 w-5 items-center justify-center rounded-full bg-zinc-900 text-white shadow hover:bg-red-600 group-hover/tape:flex group-focus-within/tape:flex"
            >
              <X size={10} weight="bold" />
            </button>
          </div>
        );
      })}
    </div>
  );
});

export const AddSpaceBarOverlay = memo(function AddSpaceBarOverlay({
  addSpaceBar,
  zoom,
  onDragPointerDown,
  onSplit,
  onDone,
}: {
  addSpaceBar: AddSpaceBarState;
  zoom: number;
  onDragPointerDown: (e: React.PointerEvent) => void;
  onSplit: () => void;
  onDone: () => void;
}) {
  const { t } = useT();
  const delta = Math.round(addSpaceBar.currentY - addSpaceBar.originY);
  return (
    <>
      {Math.abs(addSpaceBar.currentY - addSpaceBar.originY) > 1 && (
        <div
          style={{
            top: Math.min(addSpaceBar.originY, addSpaceBar.currentY) * zoom,
            height: Math.abs(addSpaceBar.currentY - addSpaceBar.originY) * zoom,
          }}
          className={`pointer-events-none absolute inset-x-0 z-[24] border-y border-dashed ${
            addSpaceBar.currentY >= addSpaceBar.originY
              ? 'border-blue-400/70 bg-blue-500/10'
              : 'border-amber-400/70 bg-amber-500/10'
          }`}
        />
      )}
      <div
        data-inkfolio-add-space-bar="true"
        style={{ top: addSpaceBar.currentY * zoom, touchAction: 'none' }}
        onPointerDown={onDragPointerDown}
        className="absolute inset-x-0 z-25 -translate-y-1/2 cursor-ns-resize select-none"
      >
        <div className="h-0.5 w-full border-t-2 border-dashed border-blue-500" />
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center gap-2 rounded-full border border-blue-500 bg-white/95 px-3 py-1 text-[11px] font-medium text-blue-700 shadow-lg backdrop-blur-md dark:border-blue-400 dark:bg-zinc-900/95 dark:text-blue-300">
          <ArrowsDownUp size={13} />
          <span>
            {t('page.dragAddSpace', {
              delta: `${delta >= 0 ? '+' : ''}${delta}`,
            })}
          </span>
          <button
            type="button"
            onPointerDown={(ev) => ev.stopPropagation()}
            onClick={onSplit}
            title={t('page.splitHere')}
            className="flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            <Scissors size={11} />
            <span>{t('page.splitPage')}</span>
          </button>
          <button
            type="button"
            onPointerDown={(ev) => ev.stopPropagation()}
            onClick={onDone}
            className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-blue-700"
          >
            {t('text.done')}
          </button>
        </div>
      </div>
    </>
  );
});
