import { useState } from 'react';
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
import { adaptInkColor } from '../engine/smartColor';
import { getTheme } from '../engine/themes';
import { useAppStore } from '../store/useAppStore';

export function PageOverviewModal() {
  const pageOverviewOpen = useAppStore((s) => s.pageOverviewOpen);
  if (!pageOverviewOpen) return null;
  return <PageOverviewModalContent />;
}

function PageOverviewModalContent() {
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
    reorderPage,
    themeId,
    darkMode,
  } = useAppStore();

  const [onlyBookmarked, setOnlyBookmarked] = useState(false);
  const [draggedPageId, setDraggedPageId] = useState<string | null>(null);
  const [dragOverPageId, setDragOverPageId] = useState<string | null>(null);

  const activeNb = notebooks.find((n) => n.id === activeNotebookId) ?? null;
  if (!activeNb) return null;

  const theme = getTheme(themeId);
  const pagesToShow = activeNb.pages
    .map((p, idx) => ({ page: p, idx }))
    .filter(({ page }) => !onlyBookmarked || Boolean(page.bookmarked));

  const jumpToPage = (pageId: string) => {
    setActivePage(pageId);
    setPageOverviewOpen(false);
    setTimeout(() => {
      document.getElementById(`page-${pageId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  return (
    <div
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
                Tổng quan trang — {activeNb.title}
              </h2>
              <p className="text-xs text-zinc-500">
                {activeNb.pages.length} trang · Nhấp vào thẻ để nhảy nhanh hoặc sắp xếp lại thứ tự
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
              <span>Đã đánh dấu</span>
            </button>
            <button
              type="button"
              onClick={() => addPage(activeNb.pages[activeNb.pages.length - 1]?.id)}
              className="flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Plus size={14} />
              <span>Thêm trang</span>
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

        {/* Page Grid */}
        <div className="flex-1 overflow-y-auto p-5 inkfolio-scroll">
          {pagesToShow.length === 0 ? (
            <div className="py-12 text-center text-sm text-zinc-500">
              Chưa có trang nào được đánh dấu. Bấm biểu tượng dấu trang trên trang bất kỳ để ghim lại.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
              {pagesToShow.map(({ page, idx }) => {
                const isActive = page.id === activePageId;
                const isDragTarget = dragOverPageId === page.id && draggedPageId !== page.id;
                return (
                  <div
                    key={page.id}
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
                      style={{ backgroundColor: theme.paperBg }}
                      className="relative aspect-[794/1123] w-full overflow-hidden border-b border-zinc-200/70 dark:border-zinc-800"
                    >
                      <svg
                        viewBox={`0 0 ${page.width} ${page.height}`}
                        className="h-full w-full"
                        preserveAspectRatio="xMidYMid meet"
                      >
                        {page.strokes.map((s) => {
                          const col =
                            s.tool === 'highlighter' ? s.color : adaptInkColor(s.color, darkMode);
                          if (s.shape?.kind === 'circle' || s.shape?.kind === 'ellipse') {
                            const cx = s.shape.cx ?? 0;
                            const cy = s.shape.cy ?? 0;
                            return (
                              <ellipse
                                key={s.id}
                                cx={cx}
                                cy={cy}
                                rx={s.shape.rx ?? 10}
                                ry={s.shape.ry ?? 10}
                                transform={
                                  s.shape.rotation
                                    ? `rotate(${((s.shape.rotation * 180) / Math.PI).toFixed(2)} ${cx} ${cy})`
                                    : undefined
                                }
                                fill="none"
                                stroke={col}
                                strokeWidth={Math.max(2, s.size)}
                                opacity={s.opacity}
                              />
                            );
                          }
                          const rawPts =
                            s.shape?.points && s.shape.points.length >= 2
                              ? s.shape.points
                              : s.points;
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
                              strokeWidth={Math.max(2.2, s.size)}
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

                      <span className="absolute top-2 left-2 rounded-md bg-zinc-900/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        #{idx + 1}
                      </span>

                      {page.bookmarked && (
                        <span className="absolute top-2 right-2 text-amber-500">
                          <BookmarkSimple size={16} weight="fill" />
                        </span>
                      )}
                    </button>

                    {/* Footer actions */}
                    <div className="flex items-center justify-between bg-zinc-50 px-2 py-1.5 text-[11px] dark:bg-zinc-900">
                      <span className="text-zinc-500 truncate">
                        {page.strokes.length} nét · {page.textBlocks.length} chữ
                      </span>
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => togglePageBookmark(page.id)}
                          title="Đánh dấu trang"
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
                          title="Di chuyển lên trước"
                          className="rounded p-1 text-zinc-500 hover:bg-zinc-200 disabled:opacity-30 dark:hover:bg-zinc-800"
                        >
                          <ArrowLeft size={12} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === activeNb.pages.length - 1}
                          onClick={() => reorderPage(page.id, idx + 1)}
                          title="Di chuyển xuống sau"
                          className="rounded p-1 text-zinc-500 hover:bg-zinc-200 disabled:opacity-30 dark:hover:bg-zinc-800"
                        >
                          <ArrowRight size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicatePage(page.id)}
                          title="Nhân đôi trang"
                          className="rounded p-1 text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800"
                        >
                          <Copy size={12} />
                        </button>
                        {activeNb.pages.length > 1 && (
                          <button
                            type="button"
                            onClick={() => deletePage(page.id)}
                            title="Xóa trang"
                            className="rounded p-1 text-zinc-400 hover:text-red-500"
                          >
                            <Trash size={12} />
                          </button>
                        )}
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
