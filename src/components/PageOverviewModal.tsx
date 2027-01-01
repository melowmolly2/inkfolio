import { memo, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookmarkSimple,
  Copy,
  Plus,
  SquaresFour,
  Trash,
  X,
} from '@phosphor-icons/react';
import { isClosedShapeKind } from '../engine/shapeBuilder';
import { adaptInkColor } from '../engine/smartColor';
import { getTheme } from '../engine/themes';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { Page } from '../types/note';

const PageThumbnailSvg = memo(function PageThumbnailSvg({
  page,
  darkMode,
}: {
  page: Page;
  darkMode: boolean;
}) {
  return (
    <svg
      viewBox={`0 0 ${page.width} ${page.height}`}
      className="h-full w-full"
      preserveAspectRatio="xMidYMid meet"
    >
      {page.imageBlocks.map((ib) => (
        <g
          key={ib.id}
          transform={
            ib.rotation
              ? `rotate(${ib.rotation} ${(ib.x + ib.width / 2).toFixed(1)} ${(ib.y + ib.height / 2).toFixed(1)})`
              : undefined
          }
        >
          <rect
            x={ib.x}
            y={ib.y}
            width={ib.width}
            height={Math.max(24, ib.height)}
            rx={8}
            fill={darkMode ? 'rgba(16,185,129,0.18)' : 'rgba(16,185,129,0.10)'}
            stroke={darkMode ? 'rgba(52,211,153,0.45)' : 'rgba(5,150,105,0.35)'}
            strokeWidth={2}
            strokeDasharray={ib.pdfClip ? '10 6' : undefined}
          />
        </g>
      ))}
      {page.strokes.map((s) => {
        const col = s.tool === 'highlighter' ? s.color : adaptInkColor(s.color, darkMode);
        const sh = s.shape;
        const sw = Math.max(2.2, s.size);
        const dash = sh?.dashed
          ? `${Math.max(6, sw * 2.5).toFixed(0)} ${Math.max(5, sw * 1.8).toFixed(0)}`
          : undefined;
        const fillColor =
          sh?.fillOpacity && sh.fillOpacity > 0 && isClosedShapeKind(sh.kind) ? col : 'none';
        if (sh?.kind === 'circle' || sh?.kind === 'ellipse') {
          const cx = sh.cx ?? 0;
          const cy = sh.cy ?? 0;
          return (
            <ellipse
              key={s.id}
              cx={cx}
              cy={cy}
              rx={sh.rx ?? 10}
              ry={sh.ry ?? sh.rx ?? 10}
              transform={
                sh.rotation
                  ? `rotate(${((sh.rotation * 180) / Math.PI).toFixed(2)} ${cx} ${cy})`
                  : undefined
              }
              fill={fillColor}
              fillOpacity={sh.fillOpacity}
              stroke={col}
              strokeWidth={sw}
              strokeDasharray={dash}
              opacity={s.opacity}
            />
          );
        }
        if (sh && sh.points.length >= 2) {
          const pts = sh.points.map((p) => `${p.x.toFixed(0)},${p.y.toFixed(0)}`).join(' ');
          if (isClosedShapeKind(sh.kind)) {
            return (
              <polygon
                key={s.id}
                points={pts}
                fill={fillColor}
                fillOpacity={sh.fillOpacity}
                stroke={col}
                strokeWidth={sw}
                strokeDasharray={dash}
                strokeLinejoin="round"
                opacity={s.opacity}
              />
            );
          }
          const arrowHeads: string[] = [];
          if (sh.kind === 'arrow' || sh.kind === 'doubleArrow') {
            const headLen = Math.max(12, sw * 4.2);
            const spread = Math.PI / 6.5;
            const pushHead = (p1: { x: number; y: number }, p2: { x: number; y: number }) => {
              const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
              const ax = p2.x - headLen * Math.cos(angle - spread);
              const ay = p2.y - headLen * Math.sin(angle - spread);
              const bx = p2.x - headLen * Math.cos(angle + spread);
              const by = p2.y - headLen * Math.sin(angle + spread);
              arrowHeads.push(
                `${ax.toFixed(0)},${ay.toFixed(0)} ${p2.x.toFixed(0)},${p2.y.toFixed(0)} ${bx.toFixed(0)},${by.toFixed(0)}`
              );
            };
            pushHead(sh.points[sh.points.length - 2], sh.points[sh.points.length - 1]);
            if (sh.kind === 'doubleArrow') {
              pushHead(sh.points[1], sh.points[0]);
            }
          }
          return (
            <g key={s.id} opacity={s.opacity}>
              <polyline
                points={pts}
                fill="none"
                stroke={col}
                strokeWidth={sw}
                strokeDasharray={dash}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {arrowHeads.map((hp, hi) => (
                <polyline
                  key={hi}
                  points={hp}
                  fill="none"
                  stroke={col}
                  strokeWidth={sw}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}
            </g>
          );
        }
        const rawPts = s.points;
        if (rawPts.length === 0) return null;
        const step = Math.max(1, Math.floor(rawPts.length / 16));
        const sampled: string[] = [];
        for (let i = 0; i < rawPts.length; i += step) {
          sampled.push(`${rawPts[i].x.toFixed(0)},${rawPts[i].y.toFixed(0)}`);
        }
        const lastPt = rawPts[rawPts.length - 1];
        if (step > 1 && (rawPts.length - 1) % step !== 0) {
          sampled.push(`${lastPt.x.toFixed(0)},${lastPt.y.toFixed(0)}`);
        }
        const pts = sampled.join(' ');
        return (
          <polyline
            key={s.id}
            points={pts}
            fill="none"
            stroke={col}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={s.opacity}
          />
        );
      })}
      {page.textBlocks.map((tb) => (
        <rect
          key={tb.id}
          x={tb.x}
          y={tb.y}
          width={tb.width}
          height={Math.max(28, tb.height)}
          rx={8}
          fill={darkMode ? 'rgba(59,130,246,0.22)' : 'rgba(37,99,235,0.12)'}
          stroke={darkMode ? 'rgba(96,165,250,0.45)' : 'rgba(37,99,235,0.35)'}
          strokeWidth={2}
        />
      ))}
    </svg>
  );
});

export function PageOverviewModal() {
  const pageOverviewOpen = useAppStore((s) => s.pageOverviewOpen);
  if (!pageOverviewOpen) return null;
  return <PageOverviewModalContent />;
}

function PageOverviewModalContent() {
  const { t, lang } = useT();
  const {
    setPageOverviewOpen,
    notebooks,
    activeNotebookId,
    activePageId,
    setActivePage,
    addPage,
    duplicatePage,
    deletePage,
    togglePageBookmark,
    setPageBookmarkTitle,
    reorderPage,
    themeId,
    darkMode,
  } = useAppStore();

  const [onlyBookmarked, setOnlyBookmarked] = useState(false);
  const [draggedPageId, setDraggedPageId] = useState<string | null>(null);
  const [dragOverPageId, setDragOverPageId] = useState<string | null>(null);
  const [editingBookmarkId, setEditingBookmarkId] = useState<string | null>(null);
  const [bookmarkDraft, setBookmarkDraft] = useState('');
  const [confirmDeletePageId, setConfirmDeletePageId] = useState<string | null>(null);
  const gridContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!confirmDeletePageId) return;
    const timer = window.setTimeout(() => setConfirmDeletePageId(null), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmDeletePageId]);

  useEffect(() => {
    if (!activePageId) return;
    const el = gridContainerRef.current?.querySelector(
      `[data-overview-page-id="${CSS.escape(activePageId)}"]`
    );
    el?.scrollIntoView({ block: 'center', behavior: 'auto' });
  }, [activePageId]);

  const activeNb = notebooks.find((n) => n.id === activeNotebookId) ?? null;
  if (!activeNb) return null;

  const theme = getTheme(themeId);
  const bookmarkedOutline = activeNb.pages
    .map((p, idx) => ({ page: p, idx }))
    .filter(({ page }) => Boolean(page.bookmarked || page.bookmarkTitle));
  const pagesToShow = activeNb.pages
    .map((p, idx) => ({ page: p, idx }))
    .filter(({ page }) => !onlyBookmarked || Boolean(page.bookmarked || page.bookmarkTitle));

  const jumpToPage = (pageId: string) => {
    setActivePage(pageId);
    setPageOverviewOpen(false);
    setTimeout(() => {
      document.getElementById(`page-${pageId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('overview.title', { title: activeNb.title })}
      onClick={() => setPageOverviewOpen(false)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <SquaresFour size={20} className="text-blue-600" />
            <div>
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {t('overview.title', { title: activeNb.title })}
              </h2>
              <p className="text-xs text-zinc-500">
                {t('overview.subtitle', { count: activeNb.pages.length })}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOnlyBookmarked((v) => !v)}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                onlyBookmarked
                  ? 'border-amber-500 bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                  : 'border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800'
              }`}
            >
              <BookmarkSimple size={14} weight={onlyBookmarked ? 'fill' : 'regular'} />
              <span>{t('overview.bookmarked')}</span>
            </button>
            <button
              type="button"
              onClick={() => addPage(activeNb.pages[activeNb.pages.length - 1]?.id)}
              className="flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Plus size={14} />
              <span>{t('overview.addPage')}</span>
            </button>
            <button
              type="button"
              onClick={() => setPageOverviewOpen(false)}
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Clickable Bookmarked Outline */}
        {bookmarkedOutline.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-zinc-200 bg-amber-50/60 px-5 py-2 dark:border-zinc-800 dark:bg-amber-950/20">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300 mr-1">
              {t('overview.outline')}
            </span>
            {bookmarkedOutline.map(({ page, idx }) => (
              <button
                key={page.id}
                type="button"
                onClick={() => jumpToPage(page.id)}
                className="inline-flex items-center gap-1 rounded-full border border-amber-300/80 bg-white px-2.5 py-0.5 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-zinc-900 dark:text-amber-200 dark:hover:bg-amber-900/40"
              >
                <BookmarkSimple size={11} weight="fill" className="text-amber-500" />
                <span>{page.bookmarkTitle || t('search.page', { n: idx + 1 })}</span>
                <span className="text-[10px] text-zinc-400">#{idx + 1}</span>
              </button>
            ))}
          </div>
        )}

        {/* Page Grid */}
        <div ref={gridContainerRef} className="flex-1 overflow-y-auto p-5 inkfolio-scroll">
          {pagesToShow.length === 0 ? (
            <div className="py-12 text-center text-sm text-zinc-500">
              {t('overview.emptyBookmarked')}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
              {pagesToShow.map(({ page, idx }) => {
                const isActive = page.id === activePageId;
                const isDragTarget = dragOverPageId === page.id && draggedPageId !== page.id;
                return (
                  <div
                    key={page.id}
                    data-overview-page-id={page.id}
                    draggable={!onlyBookmarked}
                    onDragStart={(e) => {
                      if (onlyBookmarked) return;
                      setDraggedPageId(page.id);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', page.id);
                    }}
                    onDragOver={(e) => {
                      if (onlyBookmarked || !draggedPageId) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverPageId !== page.id) setDragOverPageId(page.id);
                    }}
                    onDragLeave={() => {
                      if (dragOverPageId === page.id) setDragOverPageId(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const sourceId = draggedPageId || e.dataTransfer.getData('text/plain');
                      if (sourceId && sourceId !== page.id) {
                        reorderPage(sourceId, idx);
                      }
                      setDraggedPageId(null);
                      setDragOverPageId(null);
                    }}
                    onDragEnd={() => {
                      setDraggedPageId(null);
                      setDragOverPageId(null);
                    }}
                    className={`group flex flex-col overflow-hidden rounded-xl border transition-all ${
                      isDragTarget
                        ? 'border-blue-500 ring-2 ring-blue-400 scale-[1.02] shadow-lg'
                        : isActive
                          ? 'border-blue-600 ring-2 ring-blue-500/30 shadow-md'
                          : 'border-zinc-200 hover:border-blue-400 dark:border-zinc-800'
                    } ${draggedPageId === page.id ? 'opacity-50' : ''}`}
                  >
                    {/* Miniature vector preview */}
                    <button
                      type="button"
                      onClick={() => jumpToPage(page.id)}
                      style={{
                        backgroundColor: theme.paperBg,
                        aspectRatio: `${page.width} / ${page.height}`,
                      }}
                      className="relative max-h-60 w-full overflow-hidden border-b border-zinc-200/70 dark:border-zinc-800"
                    >
                      <PageThumbnailSvg page={page} darkMode={darkMode} />

                      <span className="absolute top-2 left-2 rounded-md bg-zinc-900/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        #{idx + 1}
                      </span>

                      {page.bookmarked && (
                        <span className="absolute top-2 right-2 text-amber-500">
                          <BookmarkSimple size={16} weight="fill" />
                        </span>
                      )}
                    </button>

                    {/* Bookmark label & Footer actions */}
                    <div className="border-t border-zinc-200/70 bg-white px-2 py-1 dark:border-zinc-800 dark:bg-zinc-900/80">
                      {editingBookmarkId === page.id ? (
                        <input
                          autoFocus
                          value={bookmarkDraft}
                          onChange={(e) => setBookmarkDraft(e.target.value)}
                          onBlur={() => {
                            if (bookmarkDraft.trim() !== (page.bookmarkTitle ?? '').trim()) {
                              setPageBookmarkTitle(page.id, bookmarkDraft);
                            }
                            setEditingBookmarkId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              if (bookmarkDraft.trim() !== (page.bookmarkTitle ?? '').trim()) {
                                setPageBookmarkTitle(page.id, bookmarkDraft);
                              }
                              setEditingBookmarkId(null);
                            }
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              e.stopPropagation();
                              setEditingBookmarkId(null);
                            }
                          }}
                          placeholder={t('overview.bookmarkPlaceholder')}
                          className="w-full rounded border border-amber-400 bg-white px-1.5 py-0.5 text-[11px] outline-none dark:bg-zinc-800 dark:text-zinc-100"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setBookmarkDraft(page.bookmarkTitle ?? '');
                            setEditingBookmarkId(page.id);
                          }}
                          title={t('overview.bookmarkTitleHint')}
                          className="w-full truncate text-left text-[11px] font-medium text-zinc-600 hover:text-amber-600 dark:text-zinc-300 dark:hover:text-amber-400"
                        >
                          {page.bookmarkTitle ? `🔖 ${page.bookmarkTitle}` : t('overview.addBookmarkLabel')}
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between bg-zinc-50 px-2 py-1.5 text-[11px] dark:bg-zinc-900">
                      <span className="text-zinc-500 truncate">
                        {t('overview.stats', {
                          strokes: page.strokes.length,
                          texts: page.textBlocks.length,
                        })}
                      </span>
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => togglePageBookmark(page.id)}
                          title={t('overview.toggleBookmark')}
                          className={`rounded p-1 hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                            page.bookmarked ? 'text-amber-500' : 'text-zinc-400'
                          }`}
                        >
                          <BookmarkSimple size={13} weight={page.bookmarked ? 'fill' : 'regular'} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => reorderPage(page.id, idx - 1)}
                          title={t('overview.moveUp')}
                          className="rounded p-1 text-zinc-500 hover:bg-zinc-200 disabled:opacity-30 dark:hover:bg-zinc-800"
                        >
                          <ArrowLeft size={12} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === activeNb.pages.length - 1}
                          onClick={() => reorderPage(page.id, idx + 1)}
                          title={t('overview.moveDown')}
                          className="rounded p-1 text-zinc-500 hover:bg-zinc-200 disabled:opacity-30 dark:hover:bg-zinc-800"
                        >
                          <ArrowRight size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicatePage(page.id)}
                          title={t('overview.duplicatePage')}
                          className="rounded p-1 text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800"
                        >
                          <Copy size={12} />
                        </button>
                        {activeNb.pages.length > 1 && (() => {
                          const hasContent =
                            page.strokes.length > 0 ||
                            page.textBlocks.length > 0 ||
                            page.imageBlocks.length > 0 ||
                            Boolean(page.pdfAssetId);
                          const confirming = confirmDeletePageId === page.id;
                          return (
                            <button
                              type="button"
                              onClick={() => {
                                if (hasContent && !confirming) {
                                  setConfirmDeletePageId(page.id);
                                  return;
                                }
                                setConfirmDeletePageId(null);
                                deletePage(page.id);
                              }}
                              title={
                                confirming
                                  ? lang === 'vi'
                                    ? 'Bấm lần nữa để xác nhận xóa trang'
                                    : 'Click again to confirm deleting page'
                                  : t('overview.deletePage')
                              }
                              className={`rounded transition-colors ${
                                confirming
                                  ? 'bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700'
                                  : 'p-1 text-zinc-400 hover:text-red-500'
                              }`}
                            >
                              {confirming ? (
                                <span>{lang === 'vi' ? 'Xóa?' : 'Delete?'}</span>
                              ) : (
                                <Trash size={12} />
                              )}
                            </button>
                          );
                        })()}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
