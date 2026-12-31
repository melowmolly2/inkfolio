import { ArrowCounterClockwise, BookOpen, Trash, X } from '@phosphor-icons/react';
import { useShallow } from 'zustand/react/shallow';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';

const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export function TrashModal() {
  const { lang } = useT();
  const isVi = lang === 'vi';
  const {
    trashModalOpen,
    setTrashModalOpen,
    trashedNotebooks,
    restoreNotebook,
    deleteNotebook,
    emptyTrash,
  } = useAppStore(
    useShallow((s) => ({
      trashModalOpen: s.trashModalOpen,
      setTrashModalOpen: s.setTrashModalOpen,
      trashedNotebooks: s.notebooks
        .filter((n) => typeof n.trashedAt === 'number')
        .sort((a, b) => (b.trashedAt ?? 0) - (a.trashedAt ?? 0)),
      restoreNotebook: s.restoreNotebook,
      deleteNotebook: s.deleteNotebook,
      emptyTrash: s.emptyTrash,
    }))
  );

  if (!trashModalOpen) return null;

  const daysRemaining = (trashedAt: number) => {
    const elapsed = Date.now() - trashedAt;
    return Math.max(1, TRASH_DAYS - Math.floor(elapsed / DAY_MS));
  };

  return (
    <div
      onClick={() => setTrashModalOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label={isVi ? 'Thùng rác' : 'Trash'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-900"
      >
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400">
              <Trash size={17} weight="duotone" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {isVi ? 'Thùng rác' : 'Recently Deleted'}
              </h2>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {isVi
                  ? 'Sổ tay trong thùng rác sẽ tự động xóa vĩnh viễn sau 30 ngày.'
                  : 'Trashed notebooks are automatically purged after 30 days.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTrashModalOpen(false)}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2 inkfolio-scroll">
          {trashedNotebooks.length === 0 ? (
            <div className="py-12 text-center text-xs text-zinc-500 dark:text-zinc-400">
              {isVi ? 'Thùng rác đang trống.' : 'Trash is empty.'}
            </div>
          ) : (
            trashedNotebooks.map((nb) => {
              const left = daysRemaining(nb.trashedAt ?? Date.now());
              return (
                <div
                  key={nb.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-zinc-50/70 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-800/40"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="h-7 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: nb.coverColor }}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        <BookOpen size={13} className="shrink-0 text-zinc-400" />
                        <span className="truncate">{nb.title}</span>
                      </div>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {isVi
                          ? `${nb.pages.length} trang · Còn ${left} ngày`
                          : `${nb.pages.length} page(s) · ${left}d left`}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => restoreNotebook(nb.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      <ArrowCounterClockwise size={12} />
                      {isVi ? 'Khôi phục' : 'Restore'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          confirm(
                            isVi
                              ? `Xóa vĩnh viễn "${nb.title}"? Không thể hoàn tác.`
                              : `Permanently delete "${nb.title}"? This cannot be undone.`
                          )
                        ) {
                          deleteNotebook(nb.id);
                        }
                      }}
                      title={isVi ? 'Xóa vĩnh viễn' : 'Delete permanently'}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
                    >
                      <Trash size={13} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {trashedNotebooks.length > 0 && (
          <div className="flex items-center justify-between border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {isVi
                ? `${trashedNotebooks.length} sổ tay trong thùng rác`
                : `${trashedNotebooks.length} notebook(s) in Trash`}
            </span>
            <button
              type="button"
              onClick={() => {
                if (
                  confirm(
                    isVi
                      ? `Xóa vĩnh viễn toàn bộ ${trashedNotebooks.length} sổ tay trong thùng rác?`
                      : `Permanently delete all ${trashedNotebooks.length} notebook(s) in Trash?`
                  )
                ) {
                  emptyTrash();
                }
              }}
              className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700"
            >
              {isVi ? 'Dọn sạch thùng rác' : 'Empty Trash'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
