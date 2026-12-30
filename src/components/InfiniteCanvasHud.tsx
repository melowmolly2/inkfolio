import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowsIn,
  ArrowsOut,
  CaretDown,
  CaretUp,
  Crosshair,
  FrameCorners,
  NotePencil,
} from '@phosphor-icons/react';
import {
  INFINITE_MAX_HEIGHT,
  INFINITE_MAX_WIDTH,
  computeFitToContentView,
  computePageContentBounds,
} from '../engine/infiniteCanvas';
import { isClosedShapeKind } from '../engine/shapeBuilder';
import { adaptInkColor } from '../engine/smartColor';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { Page } from '../types/note';

const MINIMAP_W = 180;
const MINIMAP_H = 120;
const MAX_MINIMAP_STROKES = 400;
const MAX_POINTS_PER_STROKE = 20;

interface ViewportSnapshot {
  scrollLeft: number;
  scrollTop: number;
  clientWidth: number;
  clientHeight: number;
  pageOffsetLeft: number;
  pageOffsetTop: number;
}

function samplePolylinePoints(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    const p = points[0];
    return `${p.x.toFixed(1)},${p.y.toFixed(1)} ${(p.x + 0.5).toFixed(1)},${(p.y + 0.5).toFixed(1)}`;
  }
  const step = Math.max(1, Math.ceil(points.length / MAX_POINTS_PER_STROKE));
  const out: string[] = [];
  for (let i = 0; i < points.length; i += step) {
    out.push(`${points[i].x.toFixed(1)},${points[i].y.toFixed(1)}`);
  }
  const last = points[points.length - 1];
  if ((points.length - 1) % step !== 0) {
    out.push(`${last.x.toFixed(1)},${last.y.toFixed(1)}`);
  }
  return out.join(' ');
}

function getPageOffsetInScrollContainer(
  scrollEl: HTMLElement,
  pageId: string
): { left: number; top: number } {
  const pageEl = document.getElementById(`page-${pageId}`);
  if (!pageEl) return { left: 24, top: 24 };
  const sRect = scrollEl.getBoundingClientRect();
  const pRect = pageEl.getBoundingClientRect();
  return {
    left: pRect.left - sRect.left + scrollEl.scrollLeft,
    top: pRect.top - sRect.top + scrollEl.scrollTop,
  };
}

export function InfiniteCanvasHud({
  page,
  scrollContainerRef,
}: {
  page: Page;
  scrollContainerRef: React.RefObject<HTMLElement | null>;
}) {
  const { t } = useT();
  const zoom = useAppStore((s) => s.zoom);
  const setZoom = useAppStore((s) => s.setZoom);
  const addTextBlock = useAppStore((s) => s.addTextBlock);
  const expandInfinitePage = useAppStore((s) => s.expandInfinitePage);
  const darkMode = useAppStore((s) => s.darkMode);

  const [collapsed, setCollapsed] = useState(false);
  const [vp, setVp] = useState<ViewportSnapshot>({
    scrollLeft: 0,
    scrollTop: 0,
    clientWidth: 1000,
    clientHeight: 700,
    pageOffsetLeft: 24,
    pageOffsetTop: 24,
  });

  const minimapRef = useRef<HTMLDivElement>(null);
  const draggingMinimapRef = useRef(false);

  const readSnapshot = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const offset = getPageOffsetInScrollContainer(el, page.id);
    setVp({
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
      clientWidth: el.clientWidth,
      clientHeight: el.clientHeight,
      pageOffsetLeft: offset.left,
      pageOffsetTop: offset.top,
    });
  }, [scrollContainerRef, page.id]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    let rafId: number | null = requestAnimationFrame(() => {
      rafId = null;
      readSnapshot();
    });
    const scheduleSnapshot = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        readSnapshot();
      });
    };
    el.addEventListener('scroll', scheduleSnapshot, { passive: true });
    window.addEventListener('resize', scheduleSnapshot, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleSnapshot) : null;
    ro?.observe(el);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      el.removeEventListener('scroll', scheduleSnapshot);
      window.removeEventListener('resize', scheduleSnapshot);
      ro?.disconnect();
    };
  }, [scrollContainerRef, readSnapshot, zoom, page.width, page.height]);

  // Keep uniform aspect scaling inside MINIMAP_W x MINIMAP_H
  const scale = Math.min(MINIMAP_W / page.width, MINIMAP_H / page.height);
  const mapW = page.width * scale;
  const mapH = page.height * scale;

  const viewportPageLeft = (vp.scrollLeft - vp.pageOffsetLeft) / Math.max(0.1, zoom);
  const viewportPageTop = (vp.scrollTop - vp.pageOffsetTop) / Math.max(0.1, zoom);
  const viewportPageW = vp.clientWidth / Math.max(0.1, zoom);
  const viewportPageH = vp.clientHeight / Math.max(0.1, zoom);

  const clampedRectLeft = Math.max(0, Math.min(page.width, viewportPageLeft)) * scale;
  const clampedRectTop = Math.max(0, Math.min(page.height, viewportPageTop)) * scale;
  const clampedRectRight = Math.max(0, Math.min(page.width, viewportPageLeft + viewportPageW)) * scale;
  const clampedRectBottom = Math.max(0, Math.min(page.height, viewportPageTop + viewportPageH)) * scale;
  const vpRectW = Math.max(10, clampedRectRight - clampedRectLeft);
  const vpRectH = Math.max(8, clampedRectBottom - clampedRectTop);

  const panToClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      const mapEl = minimapRef.current;
      const scrollEl = scrollContainerRef.current;
      if (!mapEl || !scrollEl) return;
      const rect = mapEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const normX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const normY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
      const targetPageX = normX * page.width;
      const targetPageY = normY * page.height;
      const offset = getPageOffsetInScrollContainer(scrollEl, page.id);
      scrollEl.scrollLeft = Math.max(0, offset.left + targetPageX * zoom - scrollEl.clientWidth / 2);
      scrollEl.scrollTop = Math.max(0, offset.top + targetPageY * zoom - scrollEl.clientHeight / 2);
    },
    [scrollContainerRef, page.width, page.height, page.id, zoom]
  );

  const scrollToPagePoint = useCallback(
    (centerX: number, centerY: number, targetZoom: number) => {
      const scrollEl = scrollContainerRef.current;
      if (!scrollEl) return;
      const apply = () => {
        const offset = getPageOffsetInScrollContainer(scrollEl, page.id);
        scrollEl.scrollTo({
          left: Math.max(0, offset.left + centerX * targetZoom - scrollEl.clientWidth / 2),
          top: Math.max(0, offset.top + centerY * targetZoom - scrollEl.clientHeight / 2),
          behavior: 'smooth',
        });
      };
      requestAnimationFrame(() => requestAnimationFrame(apply));
    },
    [scrollContainerRef, page.id]
  );

  const handleFitToContent = () => {
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl) return;
    const bounds = computePageContentBounds(page);
    const target = computeFitToContentView(
      bounds,
      page.width,
      page.height,
      scrollEl.clientWidth,
      scrollEl.clientHeight
    );
    setZoom(target.zoom);
    scrollToPagePoint(target.centerX, target.centerY, target.zoom);
  };

  const handleCenterView = () => {
    const bounds = computePageContentBounds(page);
    const centerX = bounds ? (bounds.minX + bounds.maxX) / 2 : page.width / 2;
    const centerY = bounds ? (bounds.minY + bounds.maxY) / 2 : page.height / 2;
    setZoom(1);
    scrollToPagePoint(centerX, centerY, 1);
  };

  const handleAddNode = () => {
    const scrollEl = scrollContainerRef.current;
    const cardW = 240;
    const cardH = 110;
    let x = Math.round(page.width / 2 - cardW / 2);
    let y = Math.round(page.height / 2 - cardH / 2);
    if (scrollEl) {
      const offset = getPageOffsetInScrollContainer(scrollEl, page.id);
      const centerPageX = (scrollEl.scrollLeft + scrollEl.clientWidth / 2 - offset.left) / zoom;
      const centerPageY = (scrollEl.scrollTop + scrollEl.clientHeight / 2 - offset.top) / zoom;
      if (Number.isFinite(centerPageX) && Number.isFinite(centerPageY)) {
        x = Math.round(Math.max(40, Math.min(page.width - cardW - 40, centerPageX - cardW / 2)));
        y = Math.round(Math.max(40, Math.min(page.height - cardH - 40, centerPageY - cardH / 2)));
      }
    }
    addTextBlock(page.id, {
      x,
      y,
      width: cardW,
      height: cardH,
      content: t('infinite.nodePlaceholder'),
      fontSize: 14,
      fontFamily: 'sans',
      color: '#18181b',
      bgColor: 'rgba(250, 204, 21, 0.16)',
    });
  };

  const handleExpand = () => {
    expandInfinitePage(page.id, page.width + 400, page.height + 400);
  };

  const previewStrokes = useMemo(() => {
    const slice =
      page.strokes.length > MAX_MINIMAP_STROKES
        ? page.strokes.slice(-MAX_MINIMAP_STROKES)
        : page.strokes;
    return slice.map((s) => {
      const sh = s.shape;
      const color = s.tool === 'highlighter' ? s.color : adaptInkColor(s.color, darkMode);
      if (sh?.kind === 'circle' || sh?.kind === 'ellipse') {
        return {
          id: s.id,
          color,
          opacity: s.tool === 'highlighter' ? 0.35 : 0.85,
          strokeWidth: Math.max(8, s.size * 3),
          ellipse: {
            cx: sh.cx ?? 0,
            cy: sh.cy ?? 0,
            rx: sh.rx ?? 10,
            ry: sh.ry ?? sh.rx ?? 10,
          },
          closed: false,
          points: '',
        };
      }
      const isClosed = Boolean(sh && isClosedShapeKind(sh.kind));
      return {
        id: s.id,
        color,
        opacity: s.tool === 'highlighter' ? 0.35 : 0.85,
        strokeWidth: Math.max(8, s.size * 3),
        ellipse: null,
        closed: isClosed,
        points: sh
          ? sh.points.map((p) => `${p.x.toFixed(0)},${p.y.toFixed(0)}`).join(' ')
          : samplePolylinePoints(s.points),
      };
    });
  }, [page.strokes, darkMode]);

  const atMaxSize = page.width >= INFINITE_MAX_WIDTH && page.height >= INFINITE_MAX_HEIGHT;

  return (
    <div
      data-testid="infinite-canvas-hud"
      className="pointer-events-auto absolute right-4 bottom-4 z-20 flex flex-col gap-2 rounded-2xl border border-zinc-200/90 bg-white/92 p-2.5 shadow-xl backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/92"
    >
      {/* Header row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[11px] font-semibold text-zinc-800 dark:text-zinc-100">
            {t('infinite.title')}
          </span>
          <span
            data-testid="infinite-canvas-size"
            className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
          >
            {page.width} × {page.height}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          title={t('infinite.toggleMinimap')}
          aria-label={t('infinite.toggleMinimap')}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          {collapsed ? <CaretUp size={13} /> : <CaretDown size={13} />}
        </button>
      </div>

      {/* Minimap */}
      {!collapsed && (
        <div className="flex items-center justify-center rounded-xl border border-zinc-200/80 bg-zinc-100/80 p-1.5 dark:border-zinc-800 dark:bg-zinc-950/70">
          <div
            ref={minimapRef}
            data-testid="infinite-minimap"
            style={{ width: mapW, height: mapH }}
            onPointerDown={(e) => {
              e.preventDefault();
              draggingMinimapRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              panToClientPoint(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (!draggingMinimapRef.current) return;
              panToClientPoint(e.clientX, e.clientY);
            }}
            onPointerUp={(e) => {
              draggingMinimapRef.current = false;
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }}
            onPointerCancel={() => {
              draggingMinimapRef.current = false;
            }}
            className="relative cursor-crosshair overflow-hidden rounded-md border border-zinc-300/80 bg-white shadow-inner dark:border-zinc-700 dark:bg-zinc-900"
          >
            <svg
              viewBox={`0 0 ${page.width} ${page.height}`}
              width={mapW}
              height={mapH}
              className="pointer-events-none block"
            >
              {page.imageBlocks.map((ib) => (
                <rect
                  key={ib.id}
                  x={ib.x}
                  y={ib.y}
                  width={ib.width}
                  height={ib.height}
                  rx={12}
                  fill={darkMode ? '#334155' : '#e2e8f0'}
                  stroke={darkMode ? '#64748b' : '#94a3b8'}
                  strokeWidth={8}
                />
              ))}
              {page.textBlocks.map((tb) => (
                <rect
                  key={tb.id}
                  x={tb.x}
                  y={tb.y}
                  width={tb.width}
                  height={tb.height}
                  rx={14}
                  fill={tb.bgColor && tb.bgColor !== 'transparent' ? tb.bgColor : darkMode ? '#3f3f46' : '#dbeafe'}
                  stroke={darkMode ? '#71717a' : '#93c5fd'}
                  strokeWidth={8}
                />
              ))}
              {previewStrokes.map((s) =>
                s.ellipse ? (
                  <ellipse
                    key={s.id}
                    cx={s.ellipse.cx}
                    cy={s.ellipse.cy}
                    rx={s.ellipse.rx}
                    ry={s.ellipse.ry}
                    fill="none"
                    stroke={s.color}
                    strokeOpacity={s.opacity}
                    strokeWidth={s.strokeWidth}
                  />
                ) : s.closed ? (
                  <polygon
                    key={s.id}
                    points={s.points}
                    fill="none"
                    stroke={s.color}
                    strokeOpacity={s.opacity}
                    strokeWidth={s.strokeWidth}
                    strokeLinejoin="round"
                  />
                ) : (
                  <polyline
                    key={s.id}
                    points={s.points}
                    fill="none"
                    stroke={s.color}
                    strokeOpacity={s.opacity}
                    strokeWidth={s.strokeWidth}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )
              )}
            </svg>
            {/* Live viewport indicator */}
            <div
              style={{
                left: clampedRectLeft,
                top: clampedRectTop,
                width: Math.min(mapW - clampedRectLeft, vpRectW),
                height: Math.min(mapH - clampedRectTop, vpRectH),
              }}
              className="pointer-events-none absolute rounded-xs border-2 border-blue-500 bg-blue-500/15"
            />
          </div>
        </div>
      )}

      {/* Action buttons */}
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          data-testid="infinite-fit-btn"
          onClick={handleFitToContent}
          title={t('infinite.fitContent')}
          aria-label={t('infinite.fitContent')}
          className="flex h-7 flex-1 items-center justify-center gap-1 rounded-lg border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
        >
          <FrameCorners size={13} />
          <span className="sr-only sm:not-sr-only">{Math.round(zoom * 100)}%</span>
        </button>
        <button
          type="button"
          data-testid="infinite-center-btn"
          onClick={handleCenterView}
          title={t('infinite.centerView')}
          aria-label={t('infinite.centerView')}
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
        >
          <Crosshair size={14} />
        </button>
        <button
          type="button"
          data-testid="infinite-add-node-btn"
          onClick={handleAddNode}
          title={t('infinite.addNode')}
          aria-label={t('infinite.addNode')}
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
        >
          <NotePencil size={14} />
        </button>
        <button
          type="button"
          data-testid="infinite-expand-btn"
          disabled={atMaxSize}
          onClick={handleExpand}
          title={t('infinite.expand')}
          aria-label={t('infinite.expand')}
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
        >
          {atMaxSize ? <ArrowsIn size={14} /> : <ArrowsOut size={14} />}
        </button>
      </div>
    </div>
  );
}

export default InfiniteCanvasHud;
