import { useState } from 'react';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowsOutLineHorizontal,
  CloudCheck,
  Export,
  FolderSimple,
  MagnifyingGlass,
  Minus,
  Moon,
  Plus,
  SidebarSimple,
  Sun,
  Tag,
  X,
} from '@phosphor-icons/react';
import { useAppStore } from '../store/useAppStore';

export function TopBar({ onFitWidth }: { onFitWidth: () => void }) {
  const {
    notebooks,
    activeNotebookId,
    historyByNotebook,
    sidebarOpen,
    setSidebarOpen,
    setSearchOpen,
    setExportOpen,
    zoom,
    setZoom,
    darkMode,
    toggleDarkMode,
    renameNotebook,
    addTagToNotebook,
    removeTagFromNotebook,
    undo,
    redo,
    syncDirHandle,
    syncDirPath,
    syncStatus,
    connectLocalSyncFolder,
  } = useAppStore();

  const activeNb = notebooks.find((n) => n.id === activeNotebookId) ?? null;
  const stack = activeNb ? historyByNotebook[activeNb.id] : undefined;
  const canUndo = Boolean(stack && stack.past.length > 0);
  const canRedo = Boolean(stack && stack.future.length > 0);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState('');

  const commitTitle = () => {
    if (activeNb && titleDraft.trim()) {
      renameNotebook(activeNb.id, titleDraft);
    }
    setEditingTitle(false);
  };

  const commitTag = () => {
    if (activeNb && tagDraft.trim()) {
      addTagToNotebook(activeNb.id, tagDraft);
    }
    setTagDraft('');
    setAddingTag(false);
  };

  return (
    <header className="h-12 shrink-0 flex items-center justify-between gap-2 border-b border-zinc-200 bg-white/85 px-3 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/85">
      {/* Left: Sidebar toggle, title & tags */}
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <button
          type="button"
          onClick={() => setSidebarOpen(!sidebarOpen)}
          title="Ẩn/Hiện danh sách sổ tay (Ctrl+\)"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white transition-colors"
        >
          <SidebarSimple size={18} weight={sidebarOpen ? 'fill' : 'regular'} />
        </button>

        {activeNb ? (
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="h-3 w-3 rounded-sm shrink-0"
              style={{ backgroundColor: activeNb.coverColor }}
            />
            {editingTitle ? (
              <input
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitTitle();
                  if (e.key === 'Escape') setEditingTitle(false);
                }}
                className="h-7 min-w-[160px] max-w-[260px] rounded-md border border-blue-500 bg-white px-2 text-sm font-semibold text-zinc-900 outline-none dark:bg-zinc-800 dark:text-zinc-100"
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  setTitleDraft(activeNb.title);
                  setEditingTitle(true);
                }}
                title="Nhấp để đổi tên sổ tay"
                className="truncate max-w-[220px] sm:max-w-[300px] text-left text-sm font-semibold text-zinc-900 hover:text-blue-600 dark:text-zinc-100 dark:hover:text-blue-400 transition-colors"
              >
                {activeNb.title}
              </button>
            )}

            <div className="hidden md:flex items-center gap-1 overflow-x-auto">
              {activeNb.tags.map((t) => (
                <span
                  key={t}
                  className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                >
                  #{t}
                  <button
                    type="button"
                    onClick={() => removeTagFromNotebook(activeNb.id, t)}
                    className="hover:text-red-500"
                    title="Xóa thẻ"
                  >
                    <X size={10} />
                  </button>
                </span>
              ))}

              {addingTag ? (
                <input
                  autoFocus
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onBlur={commitTag}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitTag();
                    if (e.key === 'Escape') {
                      setTagDraft('');
                      setAddingTag(false);
                    }
                  }}
                  placeholder="tên-thẻ"
                  className="h-5 w-20 rounded-full border border-blue-500 bg-white px-2 text-[11px] outline-none dark:bg-zinc-800"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingTag(true)}
                  title="Thêm thẻ (tag)"
                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-zinc-300 px-2 py-0.5 text-[11px] text-zinc-500 hover:border-blue-500 hover:text-blue-600 dark:border-zinc-700 dark:text-zinc-400"
                >
                  <Tag size={11} />
                  <span>Thẻ</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <span className="text-sm font-semibold text-zinc-500">InkFolio</span>
        )}
      </div>

      {/* Right: Search, Undo/Redo, Zoom, Dark Mode, Sync, Export */}
      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          title="Tìm kiếm (Ctrl+K)"
          className="flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <MagnifyingGlass size={15} />
          <span className="hidden lg:inline">Tìm kiếm</span>
          <kbd className="hidden xl:inline rounded bg-zinc-200/80 px-1 py-0.5 text-[10px] font-mono text-zinc-600 dark:bg-zinc-700 dark:text-zinc-300">
            Ctrl+K
          </kbd>
        </button>

        <div className="h-5 w-px bg-zinc-200 dark:bg-zinc-800 mx-0.5" />

        <button
          type="button"
          disabled={!canUndo}
          onClick={undo}
          title="Hoàn tác (Ctrl+Z)"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <ArrowCounterClockwise size={17} />
        </button>
        <button
          type="button"
          disabled={!canRedo}
          onClick={redo}
          title="Làm lại (Ctrl+Y)"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <ArrowClockwise size={17} />
        </button>

        <div className="hidden sm:flex items-center rounded-lg border border-zinc-200 bg-zinc-50/70 px-1 dark:border-zinc-800 dark:bg-zinc-800/50">
          <button
            type="button"
            onClick={() => setZoom(zoom - 0.1)}
            title="Thu nhỏ"
            className="flex h-7 w-7 items-center justify-center rounded text-zinc-600 hover:text-zinc-900 dark:text-zinc-300"
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            title="Đặt lại 100%"
            className="px-1.5 text-xs font-medium tabular-nums text-zinc-700 dark:text-zinc-200"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom(zoom + 0.1)}
            title="Phóng to"
            className="flex h-7 w-7 items-center justify-center rounded text-zinc-600 hover:text-zinc-900 dark:text-zinc-300"
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            onClick={onFitWidth}
            title="Vừa chiều ngang"
            className="flex h-7 w-7 items-center justify-center rounded text-zinc-600 hover:text-blue-600 dark:text-zinc-300"
          >
            <ArrowsOutLineHorizontal size={14} />
          </button>
        </div>

        <button
          type="button"
          onClick={toggleDarkMode}
          title={darkMode ? 'Chuyển sang giấy sáng' : 'Chế độ tối (Smart Ink Inversion)'}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          {darkMode ? <Sun size={18} weight="fill" className="text-amber-400" /> : <Moon size={18} />}
        </button>

        <button
          type="button"
          onClick={() => {
            void connectLocalSyncFolder();
          }}
          title={
            syncDirPath
              ? `Đang đồng bộ: ${syncDirPath} (${syncStatus}) — nhấp để đổi thư mục`
              : syncDirHandle
                ? `Đang đồng bộ thư mục (${syncStatus})`
                : 'Liên kết thư mục local (OneDrive / Obsidian)'
          }
          className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors ${
            syncDirHandle || syncDirPath
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
              : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
          }`}
        >
          {syncDirHandle || syncDirPath ? (
            <CloudCheck size={16} weight="fill" />
          ) : (
            <FolderSimple size={16} />
          )}
          <span className="hidden lg:inline">
            {syncDirHandle || syncDirPath ? 'Đã đồng bộ' : 'Thư mục'}
          </span>
        </button>

        <button
          type="button"
          disabled={!activeNb}
          onClick={() => setExportOpen(true)}
          title="Xuất PDF / PNG / SVG / JSON"
          className="flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700 active:scale-[0.98] disabled:opacity-40 transition-all"
        >
          <Export size={15} />
          <span className="hidden sm:inline">Xuất</span>
        </button>
      </div>
    </header>
  );
}
