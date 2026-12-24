import { useMemo, useState } from 'react';
import { GitMerge, Warning, X } from '@phosphor-icons/react';
import { useT } from '../i18n';
import {
  diffNotebookPages,
  mergeTwoPagesCombine,
  type PageDiffEntry,
  type PageDiffStats,
} from '../storage/pageDelta';
import { useAppStore } from '../store/useAppStore';
import type { Notebook, Page } from '../types/note';

type PageChoice = 'original' | 'conflict' | 'combine';

export function ConflictDiffModal() {
  const conflictId = useAppStore((s) => s.conflictModalNotebookId);
  if (!conflictId) return null;
  return <ConflictDiffModalContent key={conflictId} conflictId={conflictId} />;
}

function findMatchingOriginal(conflictNb: Notebook, allNotebooks: Notebook[]): Notebook | null {
  if (conflictNb.conflictOfNotebookId) {
    const direct = allNotebooks.find((n) => n.id === conflictNb.conflictOfNotebookId);
    if (direct) return direct;
  }
  // Fallback for legacy conflict copies lacking conflictOfNotebookId
  const strippedTitle = conflictNb.title
    .replace(/\s*\((?:WebDAV conflict|GitHub conflict|Deleted remotely|Conflict)[^)]*\)\s*$/i, '')
    .trim();
  if (!strippedTitle) return null;
  return (
    allNotebooks.find(
      (n) =>
        n.id !== conflictNb.id &&
        !n.conflictOfNotebookId &&
        !n.id.startsWith('nb-conflict-') &&
        n.title === strippedTitle
    ) ?? null
  );
}

function ConflictDiffModalContent({ conflictId }: { conflictId: string }) {
  const { t } = useT();
  const notebooks = useAppStore((s) => s.notebooks);
  const setConflictModalNotebookId = useAppStore((s) => s.setConflictModalNotebookId);
  const resolveConflictNotebook = useAppStore((s) => s.resolveConflictNotebook);

  const conflictNb = notebooks.find((n) => n.id === conflictId) ?? null;
  const originalNb = useMemo(
    () => (conflictNb ? findMatchingOriginal(conflictNb, notebooks) : null),
    [conflictNb, notebooks]
  );

  const diffs = useMemo<PageDiffEntry[]>(
    () => (originalNb && conflictNb ? diffNotebookPages(originalNb, conflictNb) : []),
    [originalNb, conflictNb]
  );

  const [choices, setChoices] = useState<Record<string, PageChoice>>({});

  if (!conflictNb) {
    return null;
  }

  const summaryCounts = diffs.reduce(
    (acc, d) => {
      if (d.status === 'unchanged') acc.unchanged++;
      else if (d.status === 'modified') acc.modified++;
      else if (d.status === 'only-original') acc.onlyOrig++;
      else acc.onlyConf++;
      return acc;
    },
    { unchanged: 0, modified: 0, onlyOrig: 0, onlyConf: 0 }
  );

  const fmtStats = (s: PageDiffStats) =>
    t('conflict.pageStats', { strokes: s.strokes, texts: s.texts, images: s.images });

  const handleApplyMerge = () => {
    if (!originalNb) return;
    const mergedPages: Page[] = [];
    for (const d of diffs) {
      const choice: PageChoice =
        choices[d.pageId] ??
        (d.status === 'only-incoming'
          ? 'conflict'
          : d.status === 'modified'
            ? 'combine'
            : 'original');
      if (d.status === 'unchanged' && d.originalPage) {
        mergedPages.push(d.originalPage);
      } else if (d.status === 'only-original') {
        if (choice === 'original' && d.originalPage) mergedPages.push(d.originalPage);
      } else if (d.status === 'only-incoming') {
        if (choice === 'conflict' && d.incomingPage) mergedPages.push(d.incomingPage);
      } else if (d.status === 'modified' && d.originalPage && d.incomingPage) {
        if (choice === 'original') mergedPages.push(d.originalPage);
        else if (choice === 'conflict') mergedPages.push(d.incomingPage);
        else mergedPages.push(mergeTwoPagesCombine(d.originalPage, d.incomingPage));
      }
    }
    if (mergedPages.length === 0 && originalNb.pages[0]) {
      mergedPages.push(originalNb.pages[0]);
    }
    resolveConflictNotebook(conflictNb.id, {
      mode: 'merge',
      targetNotebookId: originalNb.id,
      mergedPages,
    });
  };

  return (
    <div
      onClick={() => setConflictModalNotebookId(null)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-900"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            <GitMerge size={18} className="text-amber-500" />
            <span>{t('conflict.modalTitle')}</span>
          </div>
          <button
            type="button"
            onClick={() => setConflictModalNotebookId(null)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4 inkfolio-scroll">
          {!originalNb ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
              <Warning size={16} className="mt-0.5 shrink-0" />
              <div className="space-y-1">
                <div className="font-semibold">{conflictNb.title}</div>
                <p>{t('conflict.noOriginalHint')}</p>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-800/50">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    {t('conflict.originalLabel')}
                  </div>
                  <div className="mt-0.5 truncate font-semibold text-zinc-900 dark:text-zinc-100">
                    {originalNb.title}
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-500">
                    {t('sidebar.pagesCount', { count: originalNb.pages.length })}
                  </div>
                </div>
                <div className="rounded-xl border border-amber-300/80 bg-amber-50/70 p-2.5 text-xs dark:border-amber-800/80 dark:bg-amber-950/40">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                    {t('conflict.conflictLabel')}
                  </div>
                  <div className="mt-0.5 truncate font-semibold text-zinc-900 dark:text-zinc-100">
                    {conflictNb.title}
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-600 dark:text-zinc-400">
                    {t('sidebar.pagesCount', { count: conflictNb.pages.length })}
                  </div>
                </div>
              </div>

              <div className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                {t('conflict.summary', summaryCounts)}
              </div>

              <div className="space-y-2">
                {diffs.map((d, idx) => {
                  const choice: PageChoice =
                    choices[d.pageId] ??
                    (d.status === 'only-incoming'
                      ? 'conflict'
                      : d.status === 'modified'
                        ? 'combine'
                        : 'original');
                  const statusBadge =
                    d.status === 'unchanged'
                      ? {
                          label: t('conflict.statusUnchanged'),
                          cls: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400',
                        }
                      : d.status === 'modified'
                        ? {
                            label: t('conflict.statusModified'),
                            cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
                          }
                        : d.status === 'only-original'
                          ? {
                              label: t('conflict.statusOnlyOrig'),
                              cls: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
                            }
                          : {
                              label: t('conflict.statusOnlyConf'),
                              cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
                            };
                  const pageNum = (d.originalIndex ?? d.incomingIndex ?? idx) + 1;

                  return (
                    <div
                      key={d.pageId}
                      className="rounded-xl border border-zinc-200 bg-white p-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-800/40"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {t('search.page', { n: pageNum })}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusBadge.cls}`}
                          >
                            {statusBadge.label}
                          </span>
                        </div>
                        {d.status !== 'unchanged' && (
                          <div className="flex items-center gap-1">
                            {d.originalPage && (
                              <button
                                type="button"
                                onClick={() =>
                                  setChoices((prev) => ({ ...prev, [d.pageId]: 'original' }))
                                }
                                className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                                  choice === 'original'
                                    ? 'bg-blue-600 text-white'
                                    : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300'
                                }`}
                              >
                                {t('conflict.choiceOrig')}
                              </button>
                            )}
                            {d.incomingPage && (
                              <button
                                type="button"
                                onClick={() =>
                                  setChoices((prev) => ({ ...prev, [d.pageId]: 'conflict' }))
                                }
                                className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                                  choice === 'conflict'
                                    ? 'bg-amber-600 text-white'
                                    : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300'
                                }`}
                              >
                                {t('conflict.choiceConf')}
                              </button>
                            )}
                            {d.status === 'modified' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setChoices((prev) => ({ ...prev, [d.pageId]: 'combine' }))
                                }
                                className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                                  choice === 'combine'
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300'
                                }`}
                              >
                                {t('conflict.choiceCombine')}
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {d.status !== 'unchanged' && (
                        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                          {d.originalPage && (
                            <span>
                              {t('conflict.originalLabel')}: {fmtStats(d.originalStats)}
                            </span>
                          )}
                          {d.incomingPage && (
                            <span>
                              {t('conflict.conflictLabel')}: {fmtStats(d.incomingStats)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Footer actions */}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <button
            type="button"
            onClick={() =>
              resolveConflictNotebook(conflictNb.id, { mode: 'keep-both' })
            }
            className="rounded-xl border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            {t('conflict.btnKeepBoth')}
          </button>
          {originalNb ? (
            <>
              <button
                type="button"
                onClick={() =>
                  resolveConflictNotebook(conflictNb.id, {
                    mode: 'keep-original',
                    targetNotebookId: originalNb.id,
                  })
                }
                className="rounded-xl border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                {t('conflict.btnKeepOriginal')}
              </button>
              <button
                type="button"
                onClick={() =>
                  resolveConflictNotebook(conflictNb.id, {
                    mode: 'use-conflict',
                    targetNotebookId: originalNb.id,
                  })
                }
                className="rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
              >
                {t('conflict.btnUseConflict')}
              </button>
              <button
                type="button"
                onClick={handleApplyMerge}
                className="rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                {t('conflict.btnApplyMerge')}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() =>
                resolveConflictNotebook(conflictNb.id, { mode: 'keep-original' })
              }
              className="rounded-xl bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
            >
              {t('sidebar.deleteNotebook')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
