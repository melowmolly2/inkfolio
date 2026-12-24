import { memo, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ArrowsLeftRight, Minus, Plus, X } from '@phosphor-icons/react';
import { renderMarkdownWithMath } from '../engine/markdownMath';
import { renderPaperBackground } from '../engine/paperRenderer';
import { adaptInkColor, getHighlighterComposite } from '../engine/smartColor';
import { renderStroke } from '../engine/strokeRenderer';
import { getTheme } from '../engine/themes';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { Page } from '../types/note';

const SplitPagePreview = memo(function SplitPagePreview({
  page,
  pageIndex,
  zoom,
  themeId,
}: {
  page: Page;
  pageIndex: number;
  zoom: number;
  themeId: ReturnType<typeof useAppStore.getState>['themeId'];
}) {
  const theme = getTheme(themeId);
  const bgCanvasRef = useRef<HTMLCanvasElement>(null);
  const inkCanvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(pageIndex < 3);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setIsVisible(true);
        }
      },
      { rootMargin: '400px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isVisible) return;
    const canvas = bgCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = zoom * dpr;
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
      void import('../engine/pdfImport').then(({ renderPdfPageToCanvas }) => {
        if (cancelled) return;
        return renderPdfPageToCanvas(
          assetId,
          pdfPageIndex,
          canvas,
          page.width,
          scale,
          () => cancelled,
          controller.signal
        );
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
    themeId,
    zoom,
  ]);

  useEffect(() => {
    if (!isVisible) return;
    const canvas = inkCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = zoom * dpr;
    canvas.width = Math.max(1, Math.round(page.width * scale));
    canvas.height = Math.max(1, Math.round(page.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(scale, scale);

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
  }, [isVisible, page.height, page.strokes, page.width, theme.isDark, zoom]);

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
        <div
          key={block.id}
          style={{
            left: block.x * zoom,
            top: block.y * zoom,
            width: block.width * zoom,
            minHeight: block.height * zoom,
            fontSize: `${Math.max(9, block.fontSize * zoom)}px`,
            color: adaptInkColor(block.color, theme.isDark),
            backgroundColor: block.bgColor === 'transparent' ? 'transparent' : block.bgColor,
          }}
          className="pointer-events-none absolute overflow-hidden rounded p-1.5 leading-relaxed"
          dangerouslySetInnerHTML={{ __html: renderMarkdownWithMath(block.content) }}
        />
      ))}

      <div className="pointer-events-none absolute right-2 bottom-2 rounded bg-black/50 px-1.5 py-0.5 text-[10px] font-medium text-white">
        {pageIndex + 1}
      </div>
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
  } = useAppStore(
    useShallow((s) => ({
      notebooks: s.notebooks,
      splitNotebookId: s.splitNotebookId,
      themeId: s.themeId,
      openInSplitView: s.openInSplitView,
      swapSplitView: s.swapSplitView,
    }))
  );

  const [splitZoom, setSplitZoom] = useState(0.75);
  const splitNb = notebooks.find((n) => n.id === splitNotebookId) ?? null;
  const activeTheme = getTheme(themeId);

  if (!splitNb) return null;

  return (
    <aside className="flex h-full min-w-0 flex-col border-l border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-zinc-200 bg-white px-2.5 dark:border-zinc-800 dark:bg-zinc-900">
        <select
          value={splitNb.id}
          onChange={(e) => openInSplitView(e.target.value)}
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
            onClick={() => setSplitZoom((z) => Math.max(0.35, +(z - 0.1).toFixed(2)))}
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
            onClick={() => setSplitZoom((z) => Math.min(2, +(z + 0.1).toFixed(2)))}
            title={t('topbar.zoomIn')}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <Plus size={13} />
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
        {t('tabs.splitReadOnlyHint')}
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
            />
          ))}
        </div>
      </div>
    </aside>
  );
}
