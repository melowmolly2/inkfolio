import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ArrowsLeftRight, Crop, Minus, Plus, X } from '@phosphor-icons/react';
import {
  computePdfClipRenderScale,
  drawImageBlockOnContext,
  drawMissingImagePlaceholder,
  getCachedImageBlockDrawable,
  getImageBlockDrawable,
} from '../engine/imageRender';
import { startSnipCaptureWithClipboard } from '../engine/osClipboard';
import { renderMarkdownWithMath } from '../engine/markdownMath';
import { renderPaperBackground } from '../engine/paperRenderer';
import { adaptInkColor, getHighlighterComposite } from '../engine/smartColor';
import { renderStroke } from '../engine/strokeRenderer';
import { getTheme } from '../engine/themes';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { Page, TextBlock } from '../types/note';
import { SnipOverlay } from './canvas/SnipOverlay';
import type { SnipRect } from './canvas/snipRect';

const SplitTextBlockItem = memo(function SplitTextBlockItem({
  block,
  zoom,
  isDark,
}: {
  block: TextBlock;
  zoom: number;
  isDark: boolean;
}) {
  const html = useMemo(() => renderMarkdownWithMath(block.content), [block.content]);
  return (
    <div
      style={{
        left: block.x * zoom,
        top: block.y * zoom,
        width: block.width * zoom,
        minHeight: block.height * zoom,
        fontSize: `${Math.max(9, block.fontSize * zoom)}px`,
        color: adaptInkColor(block.color, isDark),
        backgroundColor: block.bgColor === 'transparent' ? 'transparent' : block.bgColor,
      }}
      className={`pointer-events-none absolute overflow-hidden rounded p-1.5 leading-relaxed ${
        block.fontFamily === 'mono'
          ? 'font-mono text-[0.92em]'
          : block.fontFamily === 'serif'
            ? 'font-serif'
            : 'font-sans'
      }`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

const SplitPagePreview = memo(function SplitPagePreview({
  page,
  pageIndex,
  zoom,
  themeId,
  snipMode,
  activeSnipRect,
  snipBusy,
  onSetActiveSnip,
  onCopySnip,
  onPasteSnipToActive,
}: {
  page: Page;
  pageIndex: number;
  zoom: number;
  themeId: ReturnType<typeof useAppStore.getState>['themeId'];
  snipMode: boolean;
  activeSnipRect: SnipRect | null;
  snipBusy: boolean;
  onSetActiveSnip: (pageId: string, rect: SnipRect | null) => void;
  onCopySnip: (page: Page, rect: SnipRect) => void;
  onPasteSnipToActive: (page: Page, rect: SnipRect) => void;
}) {
  const { t } = useT();
  const theme = getTheme(themeId);
  const bgCanvasRef = useRef<HTMLCanvasElement>(null);
  const inkCanvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(pageIndex < 3);
  const [dragRect, setDragRect] = useState<SnipRect | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          setIsVisible(entry.isIntersecting);
        }
      },
      { rootMargin: '300px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const bgCanvas = bgCanvasRef.current;
    const inkCanvas = inkCanvasRef.current;
    if (!isVisible) {
      if (bgCanvas) {
        bgCanvas.width = 0;
        bgCanvas.height = 0;
      }
      if (inkCanvas) {
        inkCanvas.width = 0;
        inkCanvas.height = 0;
      }
    }
    return () => {
      if (bgCanvas) {
        bgCanvas.width = 0;
        bgCanvas.height = 0;
      }
      if (inkCanvas) {
        inkCanvas.width = 0;
        inkCanvas.height = 0;
      }
    };
  }, [isVisible]);

  useEffect(() => {
    if (!isVisible) return;
    const canvas = bgCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxDim = Math.max(page.width, page.height, 1);
    const scale = Math.min(zoom * dpr, 2560 / maxDim);
    canvas.width = Math.max(1, Math.round(page.width * scale));
    canvas.height = Math.max(1, Math.round(page.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(scale, scale);
    renderPaperBackground(ctx, page.width, page.height, page.template, page.lineSpacing, themeId);
    ctx.restore();

    if (page.pdfAssetId && page.pdfPageIndex) {
      let cancelled = false;
      const controller = new AbortController();
      const assetId = page.pdfAssetId;
      const pdfPageIndex = page.pdfPageIndex;
      const pdfCanvas = document.createElement('canvas');
      pdfCanvas.width = canvas.width;
      pdfCanvas.height = canvas.height;
      void import('../engine/pdfImport')
        .then(({ renderPdfPageToCanvas }) => {
          if (cancelled) return;
          return renderPdfPageToCanvas(
            assetId,
            pdfPageIndex,
            pdfCanvas,
            page.width,
            scale,
            () => cancelled,
            controller.signal
          );
        })
        .then(() => {
          if (cancelled) return;
          ctx.save();
          if (theme.isDark) {
            ctx.filter = 'invert(0.88) hue-rotate(180deg)';
          }
          ctx.drawImage(pdfCanvas, 0, 0);
          ctx.restore();
        })
        .catch(() => {
          // Skip PDF background if rendering unavailable
        })
        .finally(() => {
          pdfCanvas.width = 0;
          pdfCanvas.height = 0;
        });
      return () => {
        cancelled = true;
        controller.abort();
      };
    }
  }, [
    isVisible,
    page.height,
    page.lineSpacing,
    page.pdfAssetId,
    page.pdfPageIndex,
    page.template,
    page.width,
    theme.isDark,
    themeId,
    zoom,
  ]);

  useEffect(() => {
    if (!isVisible) return;
    const canvas = inkCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxDim = Math.max(page.width, page.height, 1);
    const scale = Math.min(zoom * dpr, 2560 / maxDim);
    canvas.width = Math.max(1, Math.round(page.width * scale));
    canvas.height = Math.max(1, Math.round(page.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let cancelled = false;
    let retryTimer: number | null = null;
    const paintContent = (
      drawables: (HTMLImageElement | HTMLCanvasElement | null)[],
      drawMissingPlaceholder = false
    ) => {
      if (cancelled) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.scale(scale, scale);

      for (let i = 0; i < page.imageBlocks.length; i++) {
        const drawable = drawables[i];
        if (drawable) {
          drawImageBlockOnContext(ctx, page.imageBlocks[i], drawable, theme.isDark);
        } else if (drawMissingPlaceholder) {
          drawMissingImagePlaceholder(ctx, page.imageBlocks[i], theme.isDark);
        }
      }

      const hlComp = getHighlighterComposite(theme.isDark);
      for (const stroke of page.strokes) {
        ctx.save();
        if (stroke.tool === 'highlighter') {
          ctx.globalCompositeOperation = hlComp;
        }
        renderStroke(ctx, stroke, theme.isDark);
        ctx.restore();
      }
      ctx.restore();
    };

    if (page.imageBlocks.length === 0) {
      paintContent([]);
      return;
    }

    const scales = page.imageBlocks.map((ib) =>
      ib.pdfClip ? computePdfClipRenderScale(ib, scale) : 2
    );
    const cached = page.imageBlocks.map((ib, idx) => getCachedImageBlockDrawable(ib, scales[idx]));
    paintContent(cached, false);
    if (cached.every((d) => d !== null)) {
      return;
    }

    const RETRY_DELAYS_MS = [350, 1200, 2800];
    const handleResolved = (
      loaded: (HTMLImageElement | HTMLCanvasElement | null)[],
      retryIdx: number
    ) => {
      if (cancelled) return;
      if (loaded.every((d) => d !== null)) {
        paintContent(loaded, false);
        return;
      }
      if (retryIdx >= RETRY_DELAYS_MS.length) {
        paintContent(loaded, true);
        return;
      }
      paintContent(loaded, false);
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        if (cancelled) return;
        void Promise.all(
          page.imageBlocks.map((ib, idx) => loaded[idx] ?? getImageBlockDrawable(ib, scales[idx]))
        ).then((nextLoaded) => handleResolved(nextLoaded, retryIdx + 1));
      }, RETRY_DELAYS_MS[retryIdx]);
    };

    void Promise.all(
      page.imageBlocks.map((ib, idx) => cached[idx] ?? getImageBlockDrawable(ib, scales[idx]))
    ).then((loaded) => handleResolved(loaded, 0));

    return () => {
      cancelled = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
    };
  }, [isVisible, page.height, page.imageBlocks, page.strokes, page.width, theme.isDark, zoom]);

  return (
    <div
      ref={containerRef}
      style={{
        width: Math.round(page.width * zoom),
        height: Math.round(page.height * zoom),
      }}
      className="relative shrink-0 overflow-hidden rounded-lg shadow-md ring-1 ring-black/10 dark:ring-white/10"
    >
      <canvas ref={bgCanvasRef} className="absolute inset-0 h-full w-full" />
      <canvas ref={inkCanvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

      {page.textBlocks.map((block) => (
        <SplitTextBlockItem key={block.id} block={block} zoom={zoom} isDark={theme.isDark} />
      ))}

      <div className="pointer-events-none absolute right-2 bottom-2 rounded bg-black/50 px-1.5 py-0.5 text-[10px] font-medium text-white">
        {pageIndex + 1}
      </div>

      {snipMode && (
        <div
          data-testid="split-snip-surface"
          style={{ touchAction: 'none' }}
          className="absolute inset-0 z-20 cursor-crosshair"
          onPointerDown={(e) => {
            if (e.button !== 0 && e.pointerType !== 'pen') return;
            const el = containerRef.current;
            if (!el) return;
            e.preventDefault();
            e.stopPropagation();
            const r = el.getBoundingClientRect();
            const x = Math.max(0, Math.min(page.width, (e.clientX - r.left) / zoom));
            const y = Math.max(0, Math.min(page.height, (e.clientY - r.top) / zoom));
            onSetActiveSnip(page.id, null);
            dragStartRef.current = { x, y, pointerId: e.pointerId };
            setDragRect({ x, y, width: 0, height: 0 });
            try {
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            } catch {
              // Ignore
            }
          }}
          onPointerMove={(e) => {
            const start = dragStartRef.current;
            const el = containerRef.current;
            if (!start || start.pointerId !== e.pointerId || !el) return;
            const r = el.getBoundingClientRect();
            const cx = Math.max(0, Math.min(page.width, (e.clientX - r.left) / zoom));
            const cy = Math.max(0, Math.min(page.height, (e.clientY - r.top) / zoom));
            setDragRect({
              x: Math.min(start.x, cx),
              y: Math.min(start.y, cy),
              width: Math.abs(cx - start.x),
              height: Math.abs(cy - start.y),
            });
          }}
          onPointerUp={(e) => {
            const start = dragStartRef.current;
            const el = containerRef.current;
            if (!start || start.pointerId !== e.pointerId || !el) return;
            dragStartRef.current = null;
            try {
              if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
                (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
              }
            } catch {
              // Ignore
            }
            const r = el.getBoundingClientRect();
            const cx = Math.max(0, Math.min(page.width, (e.clientX - r.left) / zoom));
            const cy = Math.max(0, Math.min(page.height, (e.clientY - r.top) / zoom));
            const rx = Math.min(start.x, cx);
            const ry = Math.min(start.y, cy);
            const rw = Math.abs(cx - start.x);
            const rh = Math.abs(cy - start.y);
            setDragRect(null);
            if (rw >= 24 && rh >= 24) {
              onSetActiveSnip(page.id, { x: rx, y: ry, width: rw, height: rh });
            }
          }}
          onPointerCancel={() => {
            dragStartRef.current = null;
            setDragRect(null);
          }}
        >
          {dragRect && dragRect.width >= 2 && dragRect.height >= 2 && (
            <div
              style={{
                left: dragRect.x * zoom,
                top: dragRect.y * zoom,
                width: dragRect.width * zoom,
                height: dragRect.height * zoom,
                boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.24)',
              }}
              className="pointer-events-none absolute border-2 border-blue-600"
            />
          )}
        </div>
      )}

      {snipMode && activeSnipRect && (
        <SnipOverlay
          rect={activeSnipRect}
          pageWidth={page.width}
          pageHeight={page.height}
          zoom={zoom}
          busy={snipBusy}
          primaryLabel={t('page.ctxPaste')}
          primaryTestId="split-snip-paste-active-btn"
          onChangeRect={(next) => onSetActiveSnip(page.id, next)}
          onCopy={() => onCopySnip(page, activeSnipRect)}
          onPrimary={() => onPasteSnipToActive(page, activeSnipRect)}
          onCancel={() => onSetActiveSnip(page.id, null)}
        />
      )}
    </div>
  );
});

export function SplitViewPane() {
  const { t } = useT();
  const {
    notebooks,
    splitNotebookId,
    themeId,
    openInSplitView,
    swapSplitView,
    copySnipBlock,
    pasteSnipToPage,
    showToast,
  } = useAppStore(
    useShallow((s) => ({
      notebooks: s.notebooks,
      splitNotebookId: s.splitNotebookId,
      themeId: s.themeId,
      openInSplitView: s.openInSplitView,
      swapSplitView: s.swapSplitView,
      copySnipBlock: s.copySnipBlock,
      pasteSnipToPage: s.pasteSnipToPage,
      showToast: s.showToast,
    }))
  );

  const [splitZoom, setSplitZoom] = useState(0.75);
  const [snipMode, setSnipMode] = useState(false);
  const [activeSnip, setActiveSnip] = useState<{ pageId: string; rect: SnipRect } | null>(null);
  const [snipBusy, setSnipBusy] = useState(false);
  const splitNb = notebooks.find((n) => n.id === splitNotebookId) ?? null;
  const activeTheme = getTheme(themeId);

  useEffect(() => {
    if (!snipMode) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        if (activeSnip) {
          setActiveSnip(null);
        } else {
          setSnipMode(false);
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [snipMode, activeSnip]);

  const handleSetActiveSnip = useCallback((pageId: string, rect: SnipRect | null) => {
    setActiveSnip(rect ? { pageId, rect } : null);
  }, []);

  const handleCopySnip = useCallback(
    (sourcePage: Page, rect: SnipRect) => {
      if (snipBusy) return;
      setSnipBusy(true);
      const { capturePromise, browserWritePromise, copiedAt } = startSnipCaptureWithClipboard(
        sourcePage,
        rect
      );
      void capturePromise
        .then(({ block, pngBlob }) => {
          copySnipBlock(block, rect.x, rect.y, {
            preRenderedPngBlob: pngBlob,
            browserWritePromise,
            copiedAt,
          });
          setActiveSnip(null);
        })
        .catch((err) => showToast(err instanceof Error ? err.message : String(err)))
        .finally(() => setSnipBusy(false));
    },
    [snipBusy, copySnipBlock, showToast]
  );

  const handlePasteSnipToActive = useCallback(
    (sourcePage: Page, rect: SnipRect) => {
      if (snipBusy) return;
      const st = useAppStore.getState();
      const targetNb = st.notebooks.find((n) => n.id === st.activeNotebookId);
      const targetPageId = st.activePageId ?? targetNb?.pages[0]?.id;
      if (!targetPageId) return;
      setSnipBusy(true);
      const { capturePromise, browserWritePromise, copiedAt } = startSnipCaptureWithClipboard(
        sourcePage,
        rect
      );
      void capturePromise
        .then(({ block, pngBlob }) => {
          copySnipBlock(block, rect.x, rect.y, {
            preRenderedPngBlob: pngBlob,
            browserWritePromise,
            copiedAt,
            silentToast: true,
          });
          pasteSnipToPage(targetPageId, block);
          setActiveSnip(null);
        })
        .catch((err) => showToast(err instanceof Error ? err.message : String(err)))
        .finally(() => setSnipBusy(false));
    },
    [snipBusy, copySnipBlock, pasteSnipToPage, showToast]
  );

  if (!splitNb) return null;

  return (
    <aside className="flex h-full min-w-0 flex-col border-l border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-zinc-200 bg-white px-2.5 dark:border-zinc-800 dark:bg-zinc-900">
        <select
          value={splitNb.id}
          onChange={(e) => {
            setActiveSnip(null);
            openInSplitView(e.target.value);
          }}
          aria-label={t('tabs.splitSelectNotebook')}
          className="min-w-0 flex-1 truncate rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-medium text-zinc-800 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
        >
          {notebooks.map((nb) => (
            <option key={nb.id} value={nb.id}>
              {nb.title} ({nb.pages.length})
            </option>
          ))}
        </select>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() =>
              setSplitZoom((z) => Math.max(0.35, +(z - (z > 2 ? 0.25 : 0.1)).toFixed(2)))
            }
            title={t('topbar.zoomOut')}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <Minus size={13} />
          </button>
          <span className="w-9 text-center text-[11px] font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
            {Math.round(splitZoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() =>
              setSplitZoom((z) => Math.min(5, +(z + (z >= 2 ? 0.25 : 0.1)).toFixed(2)))
            }
            title={t('topbar.zoomIn')}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <Plus size={13} />
          </button>

          <button
            type="button"
            data-testid="split-snip-toggle-btn"
            aria-pressed={snipMode}
            onClick={() => {
              setSnipMode((v) => !v);
              setActiveSnip(null);
            }}
            title={t('tool.snip')}
            className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
              snipMode
                ? 'bg-blue-600 text-white'
                : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <Crop size={14} />
          </button>

          <button
            type="button"
            onClick={swapSplitView}
            title={t('tabs.swapSplit')}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ArrowsLeftRight size={14} />
          </button>
          <button
            type="button"
            onClick={() => openInSplitView(null)}
            title={t('tabs.closeSplit')}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="border-b border-zinc-200/70 bg-zinc-50 px-3 py-1 text-[11px] text-zinc-500 dark:border-zinc-800/70 dark:bg-zinc-900/60 dark:text-zinc-400">
        {snipMode ? t('snip.hint') : t('tabs.splitReadOnlyHint')}
      </div>

      <div
        style={{ backgroundColor: activeTheme.deskBg }}
        className="flex-1 overflow-auto inkfolio-scroll"
      >
        <div className="mx-auto flex min-w-fit flex-col items-center gap-5 px-4 py-5 pb-16">
          {splitNb.pages.map((page, idx) => (
            <SplitPagePreview
              key={page.id}
              page={page}
              pageIndex={idx}
              zoom={splitZoom}
              themeId={themeId}
              snipMode={snipMode}
              activeSnipRect={activeSnip?.pageId === page.id ? activeSnip.rect : null}
              snipBusy={snipBusy}
              onSetActiveSnip={handleSetActiveSnip}
              onCopySnip={handleCopySnip}
              onPasteSnipToActive={handlePasteSnipToActive}
            />
          ))}
        </div>
      </div>
    </aside>
  );
}
