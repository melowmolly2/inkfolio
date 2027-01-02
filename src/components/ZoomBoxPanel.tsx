import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  ArrowElbowDownLeft,
  CaretLeft,
  CaretRight,
  FastForward,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  X,
} from '@phosphor-icons/react';
import { getSpacingForTemplate, renderPaperBackground } from '../engine/paperRenderer';
import { queryStrokesInRect } from '../engine/spatialIndex';
import { computeBBox, hitTestStroke, renderStroke } from '../engine/strokeRenderer';
import { isStylusTailEraserEvent } from '../engine/stylusDynamics';
import {
  ZOOM_BOX_AUTO_ADVANCE_RATIO,
  clampZoomBoxRect,
  computeAutoAdvanceTarget,
  computeManualZoomBoxStep,
  mapZoomBoxClientToPage,
} from '../engine/zoomBox';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { Page, PenTool, Stroke, StrokePoint } from '../types/note';

const PEN_TOOL_SET = new Set<string>(['ballpoint', 'fountain', 'pencil', 'highlighter']);

interface ZoomBoxPanelProps {
  page: Page;
}

/**
 * GoodNotes-style magnified writing dock anchored at the bottom of the workspace.
 * Supports smooth DPR-scaled pen/highlighter/eraser input directly in magnified view,
 * with automatic slide-right and automatic carriage return when writing into the
 * right-hand auto-advance zone.
 */
export function ZoomBoxPanel({ page }: ZoomBoxPanelProps) {
  const { lang } = useT();
  const isVi = lang === 'vi';

  const {
    zoomBox,
    updateZoomBox,
    toggleZoomBox,
    activeTool,
    lastPenTool,
    toolConfigs,
    eraserSize,
    pressureEnabled,
    palmRejection,
    themeId,
    darkMode,
    addStroke,
    eraseStrokesByIds,
  } = useAppStore(
    useShallow((s) => ({
      zoomBox: s.zoomBox,
      updateZoomBox: s.updateZoomBox,
      toggleZoomBox: s.toggleZoomBox,
      activeTool: s.activeTool,
      lastPenTool: s.lastPenTool,
      toolConfigs: s.toolConfigs,
      eraserSize: s.eraserSize,
      pressureEnabled: s.pressureEnabled,
      palmRejection: s.palmRejection,
      themeId: s.themeId,
      darkMode: s.darkMode,
      addStroke: s.addStroke,
      eraseStrokesByIds: s.eraseStrokesByIds,
    }))
  );

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const activeStrokeRef = useRef<{
    pointerId: number;
    tool: PenTool;
    points: StrokePoint[];
    erasing: boolean;
  } | null>(null);

  const lineHeight =
    page.lineSpacing ?? getSpacingForTemplate(page.template, 'medium') ?? 32;

  const paintCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host) return;

    const cssW = Math.max(240, host.clientWidth);
    const cssH = Math.max(110, host.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const scaleX = cssW / Math.max(1, zoomBox.width);
    const scaleY = cssH / Math.max(1, zoomBox.height);

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // 1. Paper background + committed strokes in magnified logical page space
    ctx.save();
    ctx.scale(scaleX, scaleY);
    ctx.translate(-zoomBox.x, -zoomBox.y);

    renderPaperBackground(
      ctx,
      page.width,
      page.height,
      page.template,
      lineHeight,
      themeId,
      {
        x: zoomBox.x,
        y: zoomBox.y,
        w: zoomBox.width,
        h: zoomBox.height,
      }
    );

    const visibleStrokes = queryStrokesInRect(
      page.strokes,
      zoomBox.x - 16,
      zoomBox.y - 16,
      zoomBox.x + zoomBox.width + 16,
      zoomBox.y + zoomBox.height + 16
    );
    for (const s of visibleStrokes) {
      renderStroke(ctx, s, darkMode);
    }

    // 2. Active live stroke preview
    const live = activeStrokeRef.current;
    if (live && !live.erasing && live.points.length > 0) {
      const cfg = toolConfigs[live.tool];
      const previewStroke: Stroke = {
        id: 'zoombox-live',
        tool: live.tool,
        color: cfg.color,
        size: cfg.size,
        opacity: cfg.opacity,
        points: live.points,
        bbox: computeBBox(live.points, cfg.size),
        usePressure: pressureEnabled,
      };
      renderStroke(ctx, previewStroke, darkMode);
    }
    ctx.restore();

    // 3. Auto-Advance tinted zone on the right 28%
    if (zoomBox.autoAdvance) {
      const zoneX = cssW * ZOOM_BOX_AUTO_ADVANCE_RATIO;
      ctx.fillStyle = darkMode ? 'rgba(59, 130, 246, 0.14)' : 'rgba(59, 130, 246, 0.08)';
      ctx.fillRect(zoneX, 0, cssW - zoneX, cssH);
      ctx.strokeStyle = darkMode ? 'rgba(96, 165, 250, 0.5)' : 'rgba(59, 130, 246, 0.45)';
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(zoneX, 0);
      ctx.lineTo(zoneX, cssH);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.restore();
  }, [
    darkMode,
    lineHeight,
    page.height,
    page.strokes,
    page.template,
    page.width,
    pressureEnabled,
    themeId,
    toolConfigs,
    zoomBox.autoAdvance,
    zoomBox.height,
    zoomBox.width,
    zoomBox.x,
    zoomBox.y,
  ]);

  useEffect(() => {
    paintCanvas();
  }, [paintCanvas]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => paintCanvas());
    ro.observe(host);
    return () => ro.disconnect();
  }, [paintCanvas]);

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (palmRejection && e.pointerType === 'touch' && useAppStore.getState().stylusDetected) {
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);

    const rect = canvas.getBoundingClientRect();
    const mapped = mapZoomBoxClientToPage(e.clientX, e.clientY, rect, zoomBox);
    const pt: StrokePoint = {
      x: mapped.x,
      y: mapped.y,
      pressure: pressureEnabled && e.pressure > 0 ? e.pressure : 0.5,
      tiltX: e.tiltX || 0,
      tiltY: e.tiltY || 0,
      ...(e.twist ? { twist: e.twist } : {}),
      t: Date.now(),
    };

    const isErasing = activeTool === 'eraser' || isStylusTailEraserEvent(e);
    const penTool: PenTool = PEN_TOOL_SET.has(activeTool)
      ? (activeTool as PenTool)
      : lastPenTool;

    activeStrokeRef.current = {
      pointerId: e.pointerId,
      tool: penTool,
      points: [pt],
      erasing: isErasing,
    };

    if (isErasing) {
      const hitIds = page.strokes
        .filter((s) => hitTestStroke(s, pt.x, pt.y, eraserSize))
        .map((s) => s.id);
      if (hitIds.length > 0) eraseStrokesByIds(page.id, hitIds);
    } else {
      paintCanvas();
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const live = activeStrokeRef.current;
    const canvas = canvasRef.current;
    if (!live || live.pointerId !== e.pointerId || !canvas) return;
    e.preventDefault();

    const rect = canvas.getBoundingClientRect();
    const mapped = mapZoomBoxClientToPage(e.clientX, e.clientY, rect, zoomBox);
    const pt: StrokePoint = {
      x: mapped.x,
      y: mapped.y,
      pressure: pressureEnabled && e.pressure > 0 ? e.pressure : 0.5,
      tiltX: e.tiltX || 0,
      tiltY: e.tiltY || 0,
      ...(e.twist ? { twist: e.twist } : {}),
      t: Date.now(),
    };

    if (live.erasing) {
      const hitIds = page.strokes
        .filter((s) => hitTestStroke(s, pt.x, pt.y, eraserSize))
        .map((s) => s.id);
      if (hitIds.length > 0) eraseStrokesByIds(page.id, hitIds);
      return;
    }

    const last = live.points[live.points.length - 1];
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.75) return;
    live.points.push(pt);
    paintCanvas();
  };

  const finishPointer = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const live = activeStrokeRef.current;
    const canvas = canvasRef.current;
    if (!live || live.pointerId !== e.pointerId) return;
    activeStrokeRef.current = null;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    if (live.erasing || live.points.length === 0) {
      paintCanvas();
      return;
    }

    const cfg = toolConfigs[live.tool];
    const bbox = computeBBox(live.points, cfg.size);
    const activeRec = useAppStore.getState().activeAudioRecording;
    const firstPtTime = live.points[0]?.t ?? Date.now();
    const audioSyncMeta =
      activeRec && activeRec.pageId === page.id
        ? {
            audioRecordingId: activeRec.id,
            audioOffsetMs: Math.max(0, Math.round(firstPtTime - activeRec.startedAt)),
          }
        : {};

    const stroke: Stroke = {
      id: `stroke-${crypto.randomUUID()}`,
      tool: live.tool,
      color: cfg.color,
      size: cfg.size,
      opacity: cfg.opacity,
      points: live.points,
      bbox,
      usePressure: pressureEnabled,
      ...audioSyncMeta,
    };
    addStroke(page.id, stroke);

    if (zoomBox.autoAdvance) {
      const next = computeAutoAdvanceTarget(
        zoomBox,
        bbox,
        page.width,
        page.height,
        zoomBox.marginX,
        lineHeight
      );
      if (next) {
        updateZoomBox(next);
      }
    }
  };

  const stepBox = (dir: 'left' | 'right' | 'newline') => {
    const next = computeManualZoomBoxStep(
      zoomBox,
      dir,
      page.width,
      page.height,
      zoomBox.marginX,
      lineHeight
    );
    updateZoomBox(next);
  };

  const adjustMagnification = (factor: number) => {
    const next = clampZoomBoxRect(
      {
        x: zoomBox.x,
        y: zoomBox.y,
        width: zoomBox.width * factor,
        height: zoomBox.height * factor,
      },
      page.width,
      page.height
    );
    updateZoomBox(next);
  };

  const approxZoom = Math.max(1.2, Math.min(5, (640 / Math.max(140, zoomBox.width)))).toFixed(1);

  return (
    <div
      data-testid="zoom-box-panel"
      className="fixed bottom-20 left-1/2 z-30 flex w-[min(96vw,780px)] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-blue-300/80 bg-white/95 shadow-2xl backdrop-blur-md dark:border-blue-800/80 dark:bg-zinc-900/95"
    >
      {/* Header controls */}
      <div className="flex items-center justify-between gap-2 border-b border-zinc-200/80 bg-zinc-50/90 px-3 py-1.5 text-xs dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-zinc-800 dark:text-zinc-100">
            Zoom Box
          </span>
          <span className="rounded-md bg-blue-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:bg-blue-950/70 dark:text-blue-300">
            {approxZoom}×
          </span>
          <span className="hidden text-[11px] text-zinc-500 sm:inline dark:text-zinc-400">
            {isVi
              ? 'Viết vào vùng xanh bên phải để tự trượt dòng'
              : 'Write into blue zone to auto-advance'}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="zoom-box-left"
            onClick={() => stepBox('left')}
            title={isVi ? 'Trượt sang trái' : 'Shift left'}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-200/80 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <CaretLeft size={14} weight="bold" />
          </button>
          <button
            type="button"
            data-testid="zoom-box-right"
            onClick={() => stepBox('right')}
            title={isVi ? 'Trượt sang phải' : 'Shift right'}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-200/80 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <CaretRight size={14} weight="bold" />
          </button>
          <button
            type="button"
            data-testid="zoom-box-newline"
            onClick={() => stepBox('newline')}
            title={isVi ? 'Xuống dòng mới' : 'Next line (Carriage Return)'}
            className="flex h-7 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            <ArrowElbowDownLeft size={13} />
            <span className="hidden sm:inline">{isVi ? 'Xuống dòng' : 'Return'}</span>
          </button>

          <div className="mx-0.5 h-4 w-px bg-zinc-200 dark:bg-zinc-700" />

          <button
            type="button"
            data-testid="zoom-box-zoom-out"
            onClick={() => adjustMagnification(1.2)}
            title={isVi ? 'Thu nhỏ vùng nhìn' : 'Zoom out box'}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-200/80 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <MagnifyingGlassMinus size={14} />
          </button>
          <button
            type="button"
            data-testid="zoom-box-zoom-in"
            onClick={() => adjustMagnification(0.84)}
            title={isVi ? 'Phóng to vùng viết' : 'Zoom in box'}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-200/80 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <MagnifyingGlassPlus size={14} />
          </button>

          <button
            type="button"
            data-testid="zoom-box-autoadvance"
            aria-pressed={zoomBox.autoAdvance}
            onClick={() => updateZoomBox({ autoAdvance: !zoomBox.autoAdvance })}
            title={isVi ? 'Tự động trượt khi viết hết dòng' : 'Auto-advance while writing'}
            className={`flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition-colors ${
              zoomBox.autoAdvance
                ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-zinc-200 text-zinc-500 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800'
            }`}
          >
            <FastForward size={12} weight={zoomBox.autoAdvance ? 'fill' : 'regular'} />
            <span>Auto</span>
          </button>

          <button
            type="button"
            data-testid="zoom-box-close"
            onClick={() => toggleZoomBox()}
            title={isVi ? 'Đóng Zoom Box' : 'Close Zoom Box'}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-200/80 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Magnified writing canvas */}
      <div
        ref={hostRef}
        className="relative h-44 w-full touch-none select-none overflow-hidden sm:h-52"
      >
        <canvas
          ref={canvasRef}
          data-testid="zoom-box-canvas"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={finishPointer}
          onPointerCancel={finishPointer}
          className="h-full w-full cursor-crosshair touch-none"
        />
      </div>
    </div>
  );
}
