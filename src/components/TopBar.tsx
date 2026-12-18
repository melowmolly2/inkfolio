import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowsOutLineHorizontal,
  Check,
  CloudCheck,
  CornersOut,
  Export,
  FolderSimple,
  MagnifyingGlass,
  Minus,
  Palette,
  PenNib,
  Plus,
  SidebarSimple,
  SquaresFour,
  Tag,
  X,
} from '@phosphor-icons/react';
import { APP_THEMES, getTheme } from '../engine/themes';
import { useAppStore } from '../store/useAppStore';

export function TopBar({
  onFitWidth,
  onToggleFocusMode,
}: {
  onFitWidth: () => void;
  onToggleFocusMode: () => void;
}) {
  const {
    activeNbId,
    activeNbTitle,
    activeNbCoverColor,
    activeNbTags,
    canUndo,
    canRedo,
    sidebarOpen,
    setSidebarOpen,
    setSearchOpen,
    setExportOpen,
    setPageOverviewOpen,
    zoom,
    setZoom,
    themeId,
    setTheme,
    stylusDetected,
    renameNotebook,
    addTagToNotebook,
    removeTagFromNotebook,
    undo,
    redo,
    syncDirHandle,
    syncDirPath,
    syncStatus,
    connectLocalSyncFolder,
  } = useAppStore(
    useShallow((s) => {
      const nb = s.notebooks.find((n) => n.id === s.activeNotebookId) ?? null;
      const stack = nb ? s.historyByNotebook[nb.id] : undefined;
      return {
        activeNbId: nb?.id ?? null,
        activeNbTitle: nb?.title ?? null,
        activeNbCoverColor: nb?.coverColor ?? null,
        activeNbTags: nb?.tags ?? null,
        canUndo: Boolean(stack && stack.past.length > 0),
        canRedo: Boolean(stack && stack.future.length > 0),
        sidebarOpen: s.sidebarOpen,
        setSidebarOpen: s.setSidebarOpen,
        setSearchOpen: s.setSearchOpen,
        setExportOpen: s.setExportOpen,
        setPageOverviewOpen: s.setPageOverviewOpen,
        zoom: s.zoom,
        setZoom: s.setZoom,
        themeId: s.themeId,
        setTheme: s.setTheme,
        stylusDetected: s.stylusDetected,
        renameNotebook: s.renameNotebook,
        addTagToNotebook: s.addTagToNotebook,
        removeTagFromNotebook: s.removeTagFromNotebook,
        undo: s.undo,
        redo: s.redo,
        syncDirHandle: s.syncDirHandle,
        syncDirPath: s.syncDirPath,
        syncStatus: s.syncStatus,
        connectLocalSyncFolder: s.connectLocalSyncFolder,
      };
    })
  );

  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!themeMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setThemeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [themeMenuOpen]);

  const currentTheme = getTheme(themeId);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState('');

  const commitTitle = () => {
    if (activeNbId && titleDraft.trim()) {
      renameNotebook(activeNbId, titleDraft);
    }
    setEditingTitle(false);
  };

  const commitTag = () => {
    if (activeNbId && tagDraft.trim()) {
      addTagToNotebook(activeNbId, tagDraft);
    }
    setTagDraft('');
    setAddingTag(false);
  };

  return (
    <header
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
      className="relative z-30 min-h-12 shrink-0 flex items-center justify-between gap-2 border-b border-zinc-200 bg-white/85 px-3 py-1 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/85"
    >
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

        {activeNbId && activeNbTitle !== null ? (
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="h-3 w-3 rounded-sm shrink-0"
              style={{ backgroundColor: activeNbCoverColor ?? '#2563eb' }}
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
                  setTitleDraft(activeNbTitle);
                  setEditingTitle(true);
                }}
                title="Nhấp để đổi tên sổ tay"
                className="truncate max-w-[220px] sm:max-w-[300px] text-left text-sm font-semibold text-zinc-900 hover:text-blue-600 dark:text-zinc-100 dark:hover:text-blue-400 transition-colors"
              >
                {activeNbTitle}
              </button>
            )}

            <div className="hidden md:flex items-center gap-1 overflow-x-auto">
              {(activeNbTags ?? []).map((t) => (
                <span
                  key={t}
                  className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                >
                  #{t}
                  <button
                    type="button"
                    onClick={() => removeTagFromNotebook(activeNbId, t)}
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

      {/* Right: Search, Overview, Undo/Redo, Zoom, Dark Mode, Sync, Export */}
      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setPageOverviewOpen(true)}
          disabled={!activeNbId}
          title="Tổng quan trang (Ctrl+G)"
          className="flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <SquaresFour size={15} />
          <span className="hidden xl:inline">Trang</span>
        </button>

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

        {stylusDetected && (
          <span
            title="Đã phát hiện bút cảm ứng Stylus"
            className="hidden xl:inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
          >
            <PenNib size={12} weight="fill" />
            <span>Stylus</span>
          </span>
        )}

        <button
          type="button"
          onClick={onToggleFocusMode}
          title="Phóng to trang giấy toàn màn hình (F11)"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <CornersOut size={17} />
        </button>

        {/* Theme Picker */}
        <div ref={themeMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setThemeMenuOpen((v) => !v)}
            title={`Giao diện: ${currentTheme.label}`}
            className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Palette size={17} />
            <span
              className="h-3 w-3 rounded-full border border-zinc-300 dark:border-zinc-600"
              style={{ backgroundColor: currentTheme.paperBg }}
            />
          </button>

          {themeMenuOpen && (
            <div className="absolute right-0 top-10 z-40 w-52 rounded-xl border border-zinc-200 bg-white/95 p-1.5 shadow-xl backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95">
              <div className="px-2 py-1 text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                Giao diện & Giấy
              </div>
              {APP_THEMES.map((t) => {
                const selected = t.id === themeId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setTheme(t.id);
                      setThemeMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      selected
                        ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="flex items-center -space-x-1">
                        {t.swatchPreview.map((col, idx) => (
                          <span
                            key={idx}
                            className="h-3.5 w-3.5 rounded-full border border-black/15"
                            style={{ backgroundColor: col }}
                          />
                        ))}
                      </span>
                      <span>{t.label}</span>
                    </span>
                    {selected && <Check size={14} weight="bold" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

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
          disabled={!activeNbId}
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
