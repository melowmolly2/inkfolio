import { useRef, useState } from 'react';
import {
  BookOpen,
  FilePdf,
  FolderPlus,
  FolderSimple,
  PencilSimple,
  Plus,
  Star,
  Trash,
  UploadSimple,
} from '@phosphor-icons/react';
import { isTauriRuntime } from '../storage/localSync';
import { useAppStore } from '../store/useAppStore';

function formatRelativeTime(ts: number): string {
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return 'vừa xong';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút trước`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} giờ trước`;
  return new Date(ts).toLocaleDateString('vi-VN');
}

export function Sidebar() {
  const {
    sidebarOpen,
    folders,
    notebooks,
    activeNotebookId,
    selectNotebook,
    setNewNotebookOpen,
    toggleStarNotebook,
    deleteNotebook,
    moveNotebookToFolder,
    createFolder,
    renameFolder,
    deleteFolder,
    importPdfIntoNewNotebook,
    importExternalFiles,
    importExternalPaths,
  } = useAppStore();

  const handleImportExternalClick = async () => {
    const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
    if (isTauriRuntime() && !isAndroid) {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        multiple: true,
        title:
          'Nhập sổ tay (.ink, .note, .goodnotes, .sdocx, .xopp, .excalidraw, .canvas, .svg, .md, .inkml, .json, .pdf)',
        filters: [
          {
            name: 'Tài liệu & Sổ viết tay',
            extensions: [
              'ink',
              'note',
              'goodnotes',
              'sdocx',
              'xopp',
              'xoj',
              'excalidraw',
              'canvas',
              'svg',
              'md',
              'markdown',
              'inkml',
              'json',
              'pdf',
            ],
          },
        ],
      });
      if (!selected) return;
      const paths = Array.isArray(selected) ? selected : [selected];
      if (paths.length > 0) {
        void importExternalPaths(paths);
      }
      return;
    }
    jsonInputRef.current?.click();
  };

  const [filterMode, setFilterMode] = useState<'all' | 'starred' | string>('all');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderDraft, setFolderDraft] = useState('');
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderDraft, setEditingFolderDraft] = useState('');

  const pdfInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  if (!sidebarOpen) return null;

  const allTags = Array.from(new Set(notebooks.flatMap((n) => n.tags))).sort();

  const filteredNotebooks = notebooks.filter((nb) => {
    if (filterMode === 'starred' && !nb.starred) return false;
    if (filterMode !== 'all' && filterMode !== 'starred' && nb.folderId !== filterMode) {
      return false;
    }
    if (tagFilter && !nb.tags.includes(tagFilter)) return false;
    return true;
  });

  const handleCreateFolder = () => {
    if (folderDraft.trim()) {
      createFolder(folderDraft);
    }
    setFolderDraft('');
    setCreatingFolder(false);
  };

  const commitFolderRename = () => {
    if (editingFolderId && editingFolderDraft.trim()) {
      renameFolder(editingFolderId, editingFolderDraft.trim());
    }
    setEditingFolderId(null);
    setEditingFolderDraft('');
  };

  return (
    <aside className="w-72 shrink-0 flex flex-col border-r border-zinc-200 bg-zinc-50/95 dark:border-zinc-800 dark:bg-zinc-900/95 select-none">
      {/* Primary Actions */}
      <div className="p-3 space-y-2 border-b border-zinc-200/80 dark:border-zinc-800">
        <button
          type="button"
          onClick={() => setNewNotebookOpen(true)}
          className="w-full flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 active:scale-[0.99] transition-all shadow-sm"
        >
          <Plus size={16} weight="bold" />
          <span>Sổ tay mới</span>
        </button>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => pdfInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700/70"
          >
            <FilePdf size={14} className="text-red-500" />
            <span>Nhập PDF</span>
          </button>
          <button
            type="button"
            onClick={() => void handleImportExternalClick()}
            title="Nhập .ink (MS Journal), .note (Notability), .goodnotes, .sdocx (Samsung Notes), .xopp, .excalidraw, .canvas, .svg, .md, .inkml, .inkfolio.json"
            className="flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700/70"
          >
            <UploadSimple size={14} className="text-blue-500" />
            <span>Nhập file</span>
          </button>
        </div>

        <input
          ref={pdfInputRef}
          type="file"
          accept="application/pdf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void importPdfIntoNewNotebook(file);
            e.target.value = '';
          }}
        />
        <input
          ref={jsonInputRef}
          type="file"
          multiple
          accept=".ink,.note,.goodnotes,.sdocx,.xopp,.xoj,.excalidraw,.canvas,.svg,.md,.markdown,.inkml,.json,.inkfolio.json,application/json,image/svg+xml"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (files.length > 0) void importExternalFiles(files);
            e.target.value = '';
          }}
        />
      </div>

      {/* Filters & Folders */}
      <div className="flex-1 overflow-y-auto inkfolio-scroll p-3 space-y-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => {
              setFilterMode('all');
              setTagFilter(null);
            }}
            className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              filterMode === 'all' && !tagFilter
                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                : 'text-zinc-700 hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <span className="flex items-center gap-2">
              <BookOpen size={15} />
              Tất cả sổ tay
            </span>
            <span className="text-[11px] opacity-70">{notebooks.length}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setFilterMode('starred');
              setTagFilter(null);
            }}
            className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              filterMode === 'starred'
                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                : 'text-zinc-700 hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <span className="flex items-center gap-2">
              <Star size={15} weight="fill" className="text-amber-500" />
              Yêu thích
            </span>
            <span className="text-[11px] opacity-70">
              {notebooks.filter((n) => n.starred).length}
            </span>
          </button>
        </div>

        {/* Folders */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Thư mục
            </span>
            <button
              type="button"
              onClick={() => setCreatingFolder(true)}
              title="Tạo thư mục mới"
              className="rounded p-0.5 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-white"
            >
              <FolderPlus size={14} />
            </button>
          </div>

          {creatingFolder && (
            <input
              autoFocus
              value={folderDraft}
              onChange={(e) => setFolderDraft(e.target.value)}
              onBlur={handleCreateFolder}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreateFolder();
                if (e.key === 'Escape') {
                  setFolderDraft('');
                  setCreatingFolder(false);
                }
              }}
              placeholder="Tên thư mục..."
              className="w-full rounded-lg border border-blue-500 bg-white px-2.5 py-1 text-xs outline-none dark:bg-zinc-800"
            />
          )}

          {folders.map((folder) => {
            const count = notebooks.filter((n) => n.folderId === folder.id).length;
            const isEditing = editingFolderId === folder.id;
            return (
              <div
                key={folder.id}
                className={`group flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  filterMode === folder.id
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'text-zinc-700 hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:bg-zinc-800'
                }`}
              >
                {isEditing ? (
                  <input
                    autoFocus
                    value={editingFolderDraft}
                    onChange={(e) => setEditingFolderDraft(e.target.value)}
                    onBlur={commitFolderRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitFolderRename();
                      if (e.key === 'Escape') {
                        setEditingFolderId(null);
                        setEditingFolderDraft('');
                      }
                    }}
                    className="w-full rounded border border-blue-500 bg-white px-2 py-0.5 text-xs text-zinc-900 outline-none dark:bg-zinc-800 dark:text-zinc-100"
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setFilterMode(folder.id)}
                      onDoubleClick={() => {
                        setEditingFolderId(folder.id);
                        setEditingFolderDraft(folder.name);
                      }}
                      title="Bấm đúp hoặc nhấn biểu tượng bút để đổi tên thư mục"
                      className="flex flex-1 items-center gap-2 text-left min-w-0"
                    >
                      <FolderSimple size={15} style={{ color: folder.color }} weight="fill" />
                      <span className="truncate">{folder.name}</span>
                    </button>
                    <div className="flex items-center gap-1">
                      <span className="text-[11px] opacity-60">{count}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingFolderId(folder.id);
                          setEditingFolderDraft(folder.name);
                        }}
                        title="Đổi tên thư mục"
                        className="hidden group-hover:inline-flex rounded p-0.5 text-zinc-400 hover:text-blue-600"
                      >
                        <PencilSimple size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (filterMode === folder.id) setFilterMode('all');
                          deleteFolder(folder.id);
                        }}
                        title="Xóa thư mục"
                        className="hidden group-hover:inline-flex rounded p-0.5 text-zinc-400 hover:text-red-500"
                      >
                        <Trash size={12} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>

        {/* Tags */}
        {allTags.length > 0 && (
          <div className="space-y-1.5">
            <span className="px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Thẻ (Tags)
            </span>
            <div className="flex flex-wrap gap-1 px-1">
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    tagFilter === tag
                      ? 'bg-blue-600 text-white'
                      : 'bg-zinc-200/80 text-zinc-600 hover:bg-zinc-300/80 dark:bg-zinc-800 dark:text-zinc-300'
                  }`}
                >
                  #{tag}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Notebook List */}
        <div className="space-y-1.5">
          <span className="px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Sổ tay ({filteredNotebooks.length})
          </span>

          {filteredNotebooks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-300 p-4 text-center text-xs text-zinc-500 dark:border-zinc-700">
              Chưa có sổ tay nào khớp bộ lọc.
            </div>
          ) : (
            <div className="space-y-1.5">
              {filteredNotebooks.map((nb) => {
                const isActive = nb.id === activeNotebookId;
                return (
                  <div
                    key={nb.id}
                    className={`group relative rounded-xl border p-2.5 transition-all cursor-pointer ${
                      isActive
                        ? 'border-blue-500 bg-white shadow-sm dark:border-blue-500/80 dark:bg-zinc-800'
                        : 'border-zinc-200/90 bg-white/70 hover:border-zinc-300 hover:bg-white dark:border-zinc-800 dark:bg-zinc-800/40 dark:hover:bg-zinc-800'
                    }`}
                    onClick={() => selectNotebook(nb.id)}
                  >
                    <div className="flex items-start gap-2.5">
                      <div
                        className="mt-0.5 h-8 w-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: nb.coverColor }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <h3 className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                            {nb.title}
                          </h3>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleStarNotebook(nb.id);
                            }}
                            title="Đánh dấu yêu thích"
                            className="shrink-0 text-zinc-400 hover:text-amber-500"
                          >
                            <Star
                              size={13}
                              weight={nb.starred ? 'fill' : 'regular'}
                              className={nb.starred ? 'text-amber-500' : ''}
                            />
                          </button>
                        </div>

                        <div className="mt-1 flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                          <span>{nb.pages.length} trang</span>
                          <span>{formatRelativeTime(nb.updatedAt)}</span>
                        </div>

                        <div className="mt-1.5 hidden group-hover:flex items-center justify-between gap-1 pt-1 border-t border-zinc-100 dark:border-zinc-700/60">
                          <select
                            value={nb.folderId ?? ''}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              moveNotebookToFolder(nb.id, e.target.value || null)
                            }
                            className="max-w-[140px] rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-600 outline-none dark:bg-zinc-700 dark:text-zinc-200"
                          >
                            <option value="">Chưa phân loại</option>
                            {folders.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name}
                              </option>
                            ))}
                          </select>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (confirm(`Xóa sổ tay "${nb.title}"?`)) {
                                deleteNotebook(nb.id);
                              }
                            }}
                            title="Xóa sổ tay"
                            className="rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50"
                          >
                            <Trash size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
