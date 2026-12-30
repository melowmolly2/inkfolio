import { useEffect, useRef } from 'react';
import { Copy, FilePlus, X } from '@phosphor-icons/react';
import { useT } from '../../i18n';
import { resizeSnipRect, type SnipRect, type SnipResizeHandle } from './snipRect';

interface SnipOverlayProps {
  rect: SnipRect;
  pageWidth: number;
  pageHeight: number;
  zoom: number;
  busy: boolean;
  primaryLabel: string;
  primaryTestId?: string;
  onChangeRect: (next: SnipRect) => void;
  onCopy: () => void;
  onPrimary: () => void;
  onCancel: () => void;
}

const CORNER_HANDLES: {
  id: Extract<SnipResizeHandle, 'nw' | 'ne' | 'sw' | 'se'>;
  className: string;
}[] = [
  { id: 'nw', className: '-top-1.5 -left-1.5 cursor-nwse-resize' },
  { id: 'ne', className: '-top-1.5 -right-1.5 cursor-nesw-resize' },
  { id: 'sw', className: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
  { id: 'se', className: '-right-1.5 -bottom-1.5 cursor-nwse-resize' },
];

const EDGE_HANDLES: {
  id: Extract<SnipResizeHandle, 'n' | 's' | 'w' | 'e'>;
  className: string;
}[] = [
  { id: 'n', className: '-top-1 inset-x-2 h-2 cursor-ns-resize' },
  { id: 's', className: '-bottom-1 inset-x-2 h-2 cursor-ns-resize' },
  { id: 'w', className: '-left-1 inset-y-2 w-2 cursor-ew-resize' },
  { id: 'e', className: '-right-1 inset-y-2 w-2 cursor-ew-resize' },
];

export function SnipOverlay({
  rect,
  pageWidth,
  pageHeight,
  zoom,
  busy,
  primaryLabel,
  primaryTestId = 'snip-to-page-below-btn',
  onChangeRect,
  onCopy,
  onPrimary,
  onCancel,
}: SnipOverlayProps) {
  const { t } = useT();
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
    };
  }, []);

  const startHandleDrag = (handle: SnipResizeHandle, e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType !== 'pen') return;
    e.preventDefault();
    e.stopPropagation();
    cleanupDragRef.current?.();

    const targetEl = e.currentTarget as HTMLElement;
    const pointerId = e.pointerId;
    const origin: SnipRect = { ...rect };
    const startX = e.clientX;
    const startY = e.clientY;

    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }

    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      const dx = (mv.clientX - startX) / Math.max(0.1, zoom);
      const dy = (mv.clientY - startY) / Math.max(0.1, zoom);
      onChangeRect(resizeSnipRect(origin, handle, dx, dy, pageWidth, pageHeight));
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try {
        if (targetEl.hasPointerCapture(pointerId)) {
          targetEl.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore
      }
      if (cleanupDragRef.current === cleanup) {
        cleanupDragRef.current = null;
      }
    };

    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      cleanup();
    };

    cleanupDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const fitsBelow = (rect.y + rect.height) * zoom + 50 <= pageHeight * zoom;
  const fitsAbove = rect.y * zoom >= 48;
  const placeInside = !fitsBelow && !fitsAbove;
  const alignRight =
    typeof pageWidth === 'number' && rect.x * zoom > pageWidth * zoom * 0.55;
  const actionBarVClass = fitsBelow ? 'top-full mt-2' : fitsAbove ? '-top-11' : 'top-2';
  const actionBarHClass = alignRight
    ? placeInside
      ? 'right-2'
      : 'right-0'
    : placeInside
      ? 'left-2'
      : 'left-0';
  const placeBadgeInside = rect.y * zoom < 26;

  return (
    <div
      data-testid="snip-selection-box"
      onPointerDown={(e) => startHandleDrag('move', e)}
      style={{
        left: rect.x * zoom,
        top: rect.y * zoom,
        width: rect.width * zoom,
        height: rect.height * zoom,
        boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.24)',
        touchAction: 'none',
      }}
      className="pointer-events-auto absolute z-[28] cursor-move border-2 border-blue-600"
    >
      {/* Interactive edge resize strips */}
      {EDGE_HANDLES.map((eh) => (
        <div
          key={eh.id}
          data-testid={`snip-handle-${eh.id}`}
          onPointerDown={(e) => startHandleDrag(eh.id, e)}
          className={`absolute ${eh.className}`}
        />
      ))}

      {/* Interactive corner resize handles */}
      {CORNER_HANDLES.map((ch) => (
        <div
          key={ch.id}
          data-testid={`snip-handle-${ch.id}`}
          onPointerDown={(e) => startHandleDrag(ch.id, e)}
          className={`absolute h-3 w-3 rounded-sm border-2 border-blue-600 bg-white shadow-sm ${ch.className}`}
        />
      ))}

      <span
        className={`pointer-events-none absolute rounded bg-blue-600 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white shadow ${
          placeBadgeInside ? 'top-1.5 left-1.5' : '-top-6 left-0'
        }`}
      >
        {Math.round(rect.width)} × {Math.round(rect.height)}
      </span>

      <div
        data-testid="snip-action-bar"
        onPointerDown={(e) => e.stopPropagation()}
        className={`pointer-events-auto absolute flex items-center gap-1 whitespace-nowrap rounded-xl border border-zinc-200 bg-white/95 p-1 shadow-xl backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 ${actionBarHClass} ${actionBarVClass}`}
      >
        <button
          type="button"
          disabled={busy}
          data-testid="snip-copy-btn"
          onClick={onCopy}
          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <Copy size={13} />
          <span>{t('snip.copy')}</span>
        </button>
        <button
          type="button"
          disabled={busy}
          data-testid={primaryTestId}
          onClick={onPrimary}
          className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          <FilePlus size={13} />
          <span>{primaryLabel}</span>
        </button>
        <button
          type="button"
          onClick={onCancel}
          title={t('snip.cancel')}
          aria-label={t('snip.cancel')}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
}
