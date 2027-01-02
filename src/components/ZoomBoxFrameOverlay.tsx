import { memo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ZOOM_BOX_AUTO_ADVANCE_RATIO,
  clampZoomBoxRect,
} from '../engine/zoomBox';
import { useAppStore } from '../store/useAppStore';

interface ZoomBoxFrameOverlayProps {
  zoom: number;
  pageWidth: number;
  pageHeight: number;
}

/**
 * Draggable & resizable target frame displayed on the active PageCanvas showing
 * the exact region currently magnified inside the bottom Zoom Box writing dock.
 */
export const ZoomBoxFrameOverlay = memo(function ZoomBoxFrameOverlay({
  zoom,
  pageWidth,
  pageHeight,
}: ZoomBoxFrameOverlayProps) {
  const zoomBox = useAppStore((s) => s.zoomBox);
  const updateZoomBox = useAppStore((s) => s.updateZoomBox);

  const dragRef = useRef<{
    mode: 'move' | 'resize';
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);

  if (!zoomBox.visible) return null;

  const startDrag = (mode: 'move' | 'resize', e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: zoomBox.x,
      origY: zoomBox.y,
      origW: zoomBox.width,
      origH: zoomBox.height,
    };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    e.stopPropagation();
    const dx = (e.clientX - drag.startClientX) / zoom;
    const dy = (e.clientY - drag.startClientY) / zoom;
    if (drag.mode === 'move') {
      const next = clampZoomBoxRect(
        {
          x: drag.origX + dx,
          y: drag.origY + dy,
          width: drag.origW,
          height: drag.origH,
        },
        pageWidth,
        pageHeight
      );
      updateZoomBox({ x: next.x, y: next.y, marginX: next.x });
    } else {
      const next = clampZoomBoxRect(
        {
          x: drag.origX,
          y: drag.origY,
          width: drag.origW + dx,
          height: drag.origH + dy,
        },
        pageWidth,
        pageHeight
      );
      updateZoomBox({ width: next.width, height: next.height });
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    e.stopPropagation();
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div
      data-testid="zoom-box-frame"
      style={{
        left: zoomBox.x * zoom,
        top: zoomBox.y * zoom,
        width: zoomBox.width * zoom,
        height: zoomBox.height * zoom,
      }}
      onPointerDown={(e) => startDrag('move', e)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      className="absolute z-[18] cursor-move select-none rounded-md border-2 border-blue-500 bg-blue-500/5 shadow-[0_0_0_1px_rgba(255,255,255,0.65)]"
    >
      {/* Right-side Auto-Advance indicator strip */}
      {zoomBox.autoAdvance && (
        <div
          style={{
            left: `${ZOOM_BOX_AUTO_ADVANCE_RATIO * 100}%`,
            width: `${(1 - ZOOM_BOX_AUTO_ADVANCE_RATIO) * 100}%`,
          }}
          className="pointer-events-none absolute inset-y-0 border-l border-dashed border-blue-400/70 bg-blue-500/12"
        />
      )}

      {/* Bottom-right resize grip */}
      <div
        data-testid="zoom-box-frame-resize"
        onPointerDown={(e) => startDrag('resize', e)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-full border-2 border-white bg-blue-600 shadow-sm"
      />
    </div>
  );
});
