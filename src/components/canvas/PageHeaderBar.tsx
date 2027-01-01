import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, BookmarkSimple, Copy, Plus, Trash } from '@phosphor-icons/react';
import {
  LINE_SPACING_STEP,
  MAX_LINE_SPACING,
  MIN_LINE_SPACING,
  PAPER_TEMPLATES,
  SPACING_PRESET_LABELS,
  clampLineSpacing,
  findExactSpacingPreset,
  getSpacingForTemplate,
} from '../../engine/paperRenderer';
import { useT } from '../../i18n';
import type { Page, PaperTemplate } from '../../types/note';

interface PageHeaderBarProps {
  page: Page;
  pageIndex: number;
  totalPages: number;
  zoom: number;
  setPageTemplate: (pageId: string, template: PaperTemplate) => void;
  setPageLineSpacing: (pageId: string, lineSpacing: number) => void;
  togglePageBookmark: (pageId: string) => void;
  addPageBefore: (beforePageId: string) => void;
  addPage: (afterPageId: string) => void;
  duplicatePage: (pageId: string) => void;
  deletePage: (pageId: string) => void;
}

export function PageHeaderBar({
  page,
  pageIndex,
  totalPages,
  zoom,
  setPageTemplate,
  setPageLineSpacing,
  togglePageBookmark,
  addPageBefore,
  addPage,
  duplicatePage,
  deletePage,
}: PageHeaderBarProps) {
  const { t, lang } = useT();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const hasContent =
    page.strokes.length > 0 ||
    page.textBlocks.length > 0 ||
    page.imageBlocks.length > 0 ||
    Boolean(page.pdfAssetId);

  useEffect(() => {
    if (!confirmDelete) return;
    const timer = window.setTimeout(() => setConfirmDelete(false), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmDelete]);

  return (
    <div
      style={{ maxWidth: page.width * zoom }}
      className="mb-1.5 flex w-full flex-wrap items-center justify-between gap-y-1 px-1 text-[11px] text-zinc-500 dark:text-zinc-400"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">
          {t('page.of', { current: pageIndex + 1, total: totalPages })}
        </span>
        <select
          value={page.template}
          onChange={(e) => setPageTemplate(page.id, e.target.value as PaperTemplate)}
          className="rounded border border-zinc-200 bg-white/80 px-1.5 py-0.5 text-[11px] text-zinc-600 outline-none hover:border-zinc-300 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
        >
          {PAPER_TEMPLATES.map((tpl) => (
            <option key={tpl.id} value={tpl.id}>
              {t(`paper.${tpl.id}`)}
            </option>
          ))}
        </select>

        {page.template !== 'blank' && (
          <div className="flex items-center gap-1">
            <div className="flex items-center rounded border border-zinc-200 bg-white/80 p-0.5 dark:border-zinc-700 dark:bg-zinc-800">
              {SPACING_PRESET_LABELS.map((preset) => {
                const active =
                  findExactSpacingPreset(page.template, page.lineSpacing) === preset.id;
                const presetLabel = t(`spacing.${preset.id}`);
                const px = getSpacingForTemplate(page.template, preset.id);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setPageLineSpacing(page.id, px)}
                    title={`${t('page.spacingTitle', { label: presetLabel })} (${px}px)`}
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-700'
                    }`}
                  >
                    {presetLabel}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center rounded border border-zinc-200 bg-white/80 p-0.5 dark:border-zinc-700 dark:bg-zinc-800">
              <button
                type="button"
                onClick={() =>
                  setPageLineSpacing(
                    page.id,
                    clampLineSpacing(page.lineSpacing - LINE_SPACING_STEP)
                  )
                }
                disabled={page.lineSpacing <= MIN_LINE_SPACING}
                className="rounded px-1 py-0.5 text-[10px] font-semibold text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-700"
                aria-label="-"
              >
                −
              </button>
              <span className="px-1 text-[10px] font-medium tabular-nums text-zinc-500 dark:text-zinc-400">
                {clampLineSpacing(page.lineSpacing)}px
              </span>
              <button
                type="button"
                onClick={() =>
                  setPageLineSpacing(
                    page.id,
                    clampLineSpacing(page.lineSpacing + LINE_SPACING_STEP)
                  )
                }
                disabled={page.lineSpacing >= MAX_LINE_SPACING}
                className="rounded px-1 py-0.5 text-[10px] font-semibold text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-700"
                aria-label="+"
              >
                +
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center gap-1 opacity-75 group-hover/page:opacity-100 transition-opacity">
        <button
          type="button"
          onClick={() => togglePageBookmark(page.id)}
          title={t('page.bookmark')}
          className={`rounded p-1 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 ${
            page.bookmarked ? 'text-amber-500 opacity-100' : ''
          }`}
        >
          <BookmarkSimple size={13} weight={page.bookmarked ? 'fill' : 'regular'} />
        </button>
        <button
          type="button"
          data-testid="page-add-above-btn"
          onClick={() => addPageBefore(page.id)}
          title={t('page.ctxInsertAbove')}
          aria-label={t('page.ctxInsertAbove')}
          className="flex items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
        >
          <Plus size={11} />
          <ArrowUp size={11} />
        </button>
        <button
          type="button"
          data-testid="page-add-below-btn"
          onClick={() => addPage(page.id)}
          title={t('page.insertBelow')}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
        >
          <Plus size={12} />
          <ArrowDown size={11} />
          <span>{t('overview.addPage')}</span>
        </button>
        <button
          type="button"
          onClick={() => duplicatePage(page.id)}
          title={t('page.duplicate')}
          className="rounded p-1 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
        >
          <Copy size={13} />
        </button>
        {totalPages > 1 && (
          <button
            type="button"
            onClick={() => {
              if (hasContent && !confirmDelete) {
                setConfirmDelete(true);
                return;
              }
              setConfirmDelete(false);
              deletePage(page.id);
            }}
            title={
              confirmDelete
                ? lang === 'vi'
                  ? 'Bấm lần nữa để xác nhận xóa trang'
                  : 'Click again to confirm deleting page'
                : t('page.delete')
            }
            className={`rounded transition-colors ${
              confirmDelete
                ? 'bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700'
                : 'p-1 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40'
            }`}
          >
            {confirmDelete ? <span>{lang === 'vi' ? 'Xóa?' : 'Delete?'}</span> : <Trash size={13} />}
          </button>
        )}
      </div>
    </div>
  );
}
