import { useShallow } from 'zustand/react/shallow';
import { Columns, Plus, X } from '@phosphor-icons/react';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';

export function TabBar() {
  const { t } = useT();
  const {
    notebooks,
    openTabIds,
    activeNotebookId,
    splitNotebookId,
    selectNotebook,
    closeTab,
    openInSplitView,
    setNewNotebookOpen,
  } = useAppStore(
    useShallow((s) => ({
      notebooks: s.notebooks,
      openTabIds: s.openTabIds,
      activeNotebookId: s.activeNotebookId,
      splitNotebookId: s.splitNotebookId,
      selectNotebook: s.selectNotebook,
      closeTab: s.closeTab,
      openInSplitView: s.openInSplitView,
      setNewNotebookOpen: s.setNewNotebookOpen,
    }))
  );

  const openTabs = openTabIds
    .map((id) => notebooks.find((n) => n.id === id))
    .filter((n): n is NonNullable<typeof n> => Boolean(n));

  if (openTabs.length === 0) return null;

  const handleToggleSplit = () => {
    if (splitNotebookId) {
      openInSplitView(null);
      return;
    }
    const candidate =
      openTabs.find((n) => n.id !== activeNotebookId) ??
      notebooks.find((n) => n.id !== activeNotebookId) ??
      notebooks[0] ??
      null;
    if (candidate) {
      openInSplitView(candidate.id);
    }
  };

  return (
    <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-zinc-200/80 bg-zinc-50/95 px-2 dark:border-zinc-800 dark:bg-zinc-900/95">
      <div
        onWheel={(e) => {
          const el = e.currentTarget;
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) {
            el.scrollLeft += e.deltaY;
          }
        }}
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto inkfolio-scroll"
      >
        {openTabs.map((nb) => {
          const isActive = nb.id === activeNotebookId;
          const isSplit = nb.id === splitNotebookId;
          return (
            <div
              key={nb.id}
              onClick={() => selectNotebook(nb.id)}
              onMouseDown={(e) => {
                if (e.button === 1 && openTabs.length > 1) {
                  e.preventDefault();
                }
              }}
              onAuxClick={(e) => {
                if (e.button === 1 && openTabs.length > 1) {
                  e.preventDefault();
                  closeTab(nb.id);
                }
              }}
              role="tab"
              aria-selected={isActive}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  selectNotebook(nb.id);
                }
              }}
              className={`group flex h-7 max-w-[200px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-white text-zinc-900 shadow-xs ring-1 ring-zinc-200/90 dark:bg-zinc-800 dark:text-zinc-100 dark:ring-zinc-700'
                  : 'text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-200'
              }`}
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: nb.coverColor }}
              />
              <span className="truncate">{nb.title}</span>
              {isSplit && (
                <span className="rounded bg-blue-100 px-1 text-[9px] font-semibold text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                  R
                </span>
              )}
              {openTabs.length > 1 && (
                <button
                  type="button"
                  title={t('tabs.closeTab')}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(nb.id);
                  }}
                  className="ml-0.5 rounded p-0.5 text-zinc-400 opacity-70 hover:bg-zinc-200 hover:text-zinc-700 hover:opacity-100 dark:hover:bg-zinc-700 dark:hover:text-zinc-200"
                >
                  <X size={11} />
                </button>
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => setNewNotebookOpen(true)}
          title={t('sidebar.newNotebook')}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
        >
          <Plus size={14} />
        </button>
      </div>

      <button
        type="button"
        onClick={handleToggleSplit}
        title={splitNotebookId ? t('tabs.closeSplit') : t('tabs.openSplit')}
        className={`flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors ${
          splitNotebookId
            ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800'
            : 'text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200'
        }`}
      >
        <Columns size={14} />
        <span className="hidden md:inline">{t('tabs.openSplit')}</span>
      </button>
    </div>
  );
}
