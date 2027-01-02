import { useState } from 'react';
import { CalendarBlank, X } from '@phosphor-icons/react';
import { buildFolderTreeOptions } from '../engine/folders';
import { buildHyperlinkedPlannerPages } from '../engine/hyperlinkedPlanner';
import {
  LINE_SPACING_STEP,
  MAX_LINE_SPACING,
  MIN_LINE_SPACING,
  PAPER_TEMPLATES,
  SPACING_PRESET_LABELS,
  clampLineSpacing,
  findExactSpacingPreset,
  getSpacingForTemplate,
} from '../engine/paperRenderer';
import { getLocaleCode, useT, type TranslationKey } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { PageSize, PaperTemplate } from '../types/note';
import { PAGE_DIMENSIONS } from '../types/note';

const COVER_COLORS = ['#2563eb', '#18181b', '#dc2626', '#15803d', '#d97706', '#7c3aed'];

export function NewNotebookModal() {
  const newNotebookOpen = useAppStore((s) => s.newNotebookOpen);
  if (!newNotebookOpen) return null;
  return <NewNotebookModalContent />;
}

function NewNotebookModalContent() {
  const { t, lang } = useT();
  const { setNewNotebookOpen, folders, createNotebook } = useAppStore();
  const [title, setTitle] = useState('');
  const [folderId, setFolderId] = useState<string>('');
  const [coverColor, setCoverColor] = useState('#2563eb');
  const [template, setTemplate] = useState<PaperTemplate>('ruled');
  const [lineSpacing, setLineSpacing] = useState<number>(() =>
    getSpacingForTemplate('ruled', 'medium')
  );
  const [pageSize, setPageSize] = useState<PageSize>('a4');
  const [hyperlinkedPlanner, setHyperlinkedPlanner] = useState(false);
  const [plannerYear, setPlannerYear] = useState<number>(() => new Date().getFullYear());

  const handleSelectTemplate = (nextTpl: PaperTemplate) => {
    const matched = findExactSpacingPreset(template, lineSpacing);
    setTemplate(nextTpl);
    if (nextTpl !== 'blank') {
      if (template === 'blank') {
        setLineSpacing(getSpacingForTemplate(nextTpl, 'medium'));
      } else if (matched) {
        setLineSpacing(getSpacingForTemplate(nextTpl, matched));
      } else {
        setLineSpacing(getSpacingForTemplate(nextTpl, 'medium'));
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedTitle =
      title.trim() ||
      (hyperlinkedPlanner
        ? t('newNb.plannerDefaultName', { year: plannerYear })
        : t('newNb.defaultName', { date: new Date().toLocaleDateString(getLocaleCode(lang)) }));
    createNotebook({
      title: resolvedTitle,
      folderId: folderId || null,
      coverColor,
      template: hyperlinkedPlanner ? 'weekly' : template,
      pageSize,
      lineSpacing,
      initialPages: hyperlinkedPlanner
        ? buildHyperlinkedPlannerPages(resolvedTitle, plannerYear, pageSize, lang)
        : undefined,
    });
    setTitle('');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={() => setNewNotebookOpen(false)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs"
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="w-full max-h-[90vh] max-w-md overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-700 dark:bg-zinc-900 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            {t('newNb.title')}
          </h2>
          <button
            type="button"
            onClick={() => setNewNotebookOpen(false)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
            {t('newNb.nameLabel')}
          </label>
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('newNb.namePlaceholder')}
            className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-blue-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
              {t('newNb.folder')}
            </label>
            <select
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
              className="w-full rounded-xl border border-zinc-300 bg-white px-2.5 py-2 text-xs text-zinc-800 outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
            >
              <option value="">{t('sidebar.uncategorized')}</option>
              {buildFolderTreeOptions(folders).map(({ folder, depth }) => (
                <option key={folder.id} value={folder.id}>
                  {`${'— '.repeat(depth)}${folder.name}`}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
              {t('newNb.pageSize')}
            </label>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(e.target.value as PageSize)}
              className="w-full rounded-xl border border-zinc-300 bg-white px-2.5 py-2 text-xs text-zinc-800 outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
            >
              {(Object.keys(PAGE_DIMENSIONS) as PageSize[]).map((sz) => (
                <option key={sz} value={sz}>
                  {t(`pageSize.${sz}` as TranslationKey)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
            {t('newNb.defaultTemplate')}
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            {PAPER_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => handleSelectTemplate(tpl.id)}
                className={`rounded-xl border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                  template === tpl.id
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-zinc-200 text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800'
                }`}
              >
                {t(`paper.${tpl.id}` as TranslationKey)}
              </button>
            ))}
          </div>
        </div>

        {template !== 'blank' && (
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
              {t('toolbar.lineSpacing')}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-1 items-center rounded-xl border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-700 dark:bg-zinc-800">
                {SPACING_PRESET_LABELS.map((preset) => {
                  const active = findExactSpacingPreset(template, lineSpacing) === preset.id;
                  const presetLabel = t(`spacing.${preset.id}` as TranslationKey);
                  const px = getSpacingForTemplate(template, preset.id);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`new-nb-spacing-${preset.id}`}
                      onClick={() => setLineSpacing(px)}
                      title={`${t('page.spacingTitle', { label: presetLabel })} (${px}px)`}
                      className={`flex-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'text-zinc-600 hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-zinc-700'
                      }`}
                    >
                      {presetLabel}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center rounded-xl border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-700 dark:bg-zinc-800">
                <button
                  type="button"
                  data-testid="new-nb-spacing-dec"
                  onClick={() =>
                    setLineSpacing((v) => clampLineSpacing(v - LINE_SPACING_STEP))
                  }
                  disabled={lineSpacing <= MIN_LINE_SPACING}
                  className="rounded-lg px-2 py-1.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-200/70 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-700"
                  aria-label="-"
                >
                  −
                </button>
                <span
                  data-testid="new-nb-spacing-value"
                  className="min-w-[40px] px-1 text-center text-[11px] font-medium tabular-nums text-zinc-600 dark:text-zinc-300"
                >
                  {clampLineSpacing(lineSpacing)}px
                </span>
                <button
                  type="button"
                  data-testid="new-nb-spacing-inc"
                  onClick={() =>
                    setLineSpacing((v) => clampLineSpacing(v + LINE_SPACING_STEP))
                  }
                  disabled={lineSpacing >= MAX_LINE_SPACING}
                  className="rounded-lg px-2 py-1.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-200/70 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-700"
                  aria-label="+"
                >
                  +
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/50 p-3 dark:border-indigo-900/60 dark:bg-indigo-950/30">
          <div className="flex items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-indigo-900 dark:text-indigo-200">
              <input
                type="checkbox"
                data-testid="new-nb-planner-toggle"
                checked={hyperlinkedPlanner}
                onChange={(e) => setHyperlinkedPlanner(e.target.checked)}
                className="accent-indigo-600"
              />
              <CalendarBlank size={15} weight="duotone" className="text-indigo-600 dark:text-indigo-400" />
              <span>{t('newNb.hyperlinkedPlanner')}</span>
            </label>
            {hyperlinkedPlanner && (
              <input
                type="number"
                min={2020}
                max={2040}
                value={plannerYear}
                onChange={(e) => {
                  const n = Number.parseInt(e.target.value, 10);
                  if (Number.isFinite(n)) setPlannerYear(Math.max(2020, Math.min(2040, n)));
                }}
                className="w-20 rounded-lg border border-indigo-300 bg-white px-2 py-1 text-center text-xs font-semibold tabular-nums text-indigo-900 outline-none focus:border-indigo-500 dark:border-indigo-700 dark:bg-zinc-800 dark:text-indigo-100"
              />
            )}
          </div>
          <p className="mt-1 text-[11px] text-indigo-700/80 dark:text-indigo-300/80">
            {t('newNb.hyperlinkedPlannerHint')}
          </p>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
            {t('newNb.coverColor')}
          </label>
          <div className="flex items-center gap-2">
            {COVER_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCoverColor(c)}
                className={`h-6 w-6 rounded-full transition-transform ${
                  coverColor === c
                    ? 'scale-115 ring-2 ring-blue-500 ring-offset-2 dark:ring-offset-zinc-900'
                    : 'hover:scale-105'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => setNewNotebookOpen(false)}
            className="rounded-xl px-4 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            {t('newNb.cancel')}
          </button>
          <button
            type="submit"
            className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            {t('newNb.submit')}
          </button>
        </div>
      </form>
    </div>
  );
}
