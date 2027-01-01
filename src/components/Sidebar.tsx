import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowsOutCardinal,
  BookOpen,
  CaretDown,
  CaretRight,
  FilePdf,
  FolderPlus,
  FolderSimple,
  GitMerge,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  SortAscending,
  Star,
  Trash,
  UploadSimple,
  X,
} from '@phosphor-icons/react';
import {
  buildFolderTreeOptions,
  getDescendantFolderIds,
  wouldCreateFolderCycle,
} from '../engine/folders';
import { getLocaleCode, useT, type Language } from '../i18n';
import { isTauriRuntime } from '../storage/localSync';
import { useAppStore } from '../store/useAppStore';
import { FolderPickerPopover } from './FolderPickerPopover';

function formatRelativeTime(
  ts: number,
  lang: Language,
  t: ReturnType<typeof useT>['t']
): string {
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return t('time.justNow');
  if (diffSec < 3600) return t('time.minutesAgo', { n: Math.floor(diffSec / 60) });
  if (diffSec < 86400) return t('time.hoursAgo', { n: Math.floor(diffSec / 3600) });
  return new Date(ts).toLocaleDateString(getLocaleCode(lang));
}

export function Sidebar() {
  const { t, lang } = useT();
  const {
    sidebarOpen,
    folders,
    notebooks: allNotebooks,
    activeNotebookId,
    selectNotebook,
    setNewNotebookOpen,
    toggleStarNotebook,
    trashNotebook,
    setTrashModalOpen,
    moveNotebookToFolder,
    createFolder,
    renameFolder,
    moveFolder,
    deleteFolder,
    importPdfIntoNewNotebook,
    importExternalFiles,
    importExternalPaths,
    setConflictModalNotebookId,
    showToast,
  } = useAppStore();

  const handleImportExternalClick = async () => {
    const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
    if (isTauriRuntime() && !isAndroid) {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const paths = await invoke<string[]>('pick_import_files_dialog', {
          title: t('sidebar.importDialogTitle'),
          filterName: t('sidebar.importDialogFilter'),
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
          multiple: true,
        });
        if (Array.isArray(paths) && paths.length > 0) {
          void importExternalPaths(paths).catch((err) => {
            showToast(err instanceof Error ? err.message : String(err));
          });
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    jsonInputRef.current?.click();
  };

  const [filterMode, setFilterMode] = useState<'all' | 'starred' | string>('all');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  // undefined = closed, null = creating root folder, string = creating child inside that parentId
  const [creatingFolderParentId, setCreatingFolderParentId] = useState<string | null | undefined>(
    undefined
  );
  const [folderDraft, setFolderDraft] = useState('');
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderDraft, setEditingFolderDraft] = useState('');
  const [movingFolderId, setMovingFolderId] = useState<string | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [foldersSectionCollapsed, setFoldersSectionCollapsed] = useState(false);
  const [tagsSectionCollapsed, setTagsSectionCollapsed] = useState(false);
  const [folderSearchQuery, setFolderSearchQuery] = useState('');
  const [notebookSearchQuery, setNotebookSearchQuery] = useState('');
  const [notebookSort, setNotebookSort] = useState<'updated' | 'title' | 'pages'>(() => {
    try {
      const saved =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem('inkfolio-notebook-sort')
          : null;
      if (saved === 'title' || saved === 'pages' || saved === 'updated') return saved;
    } catch {
      // Ignore storage restrictions
    }
    return 'updated';
  });
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null);
  const [draggingItem, setDraggingItem] = useState<
    { type: 'folder'; id: string } | { type: 'notebook'; id: string } | null
  >(null);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | null | undefined>(
    undefined
  );

  useEffect(() => {
    if (!confirmDeleteFolderId) return;
    const timer = window.setTimeout(() => setConfirmDeleteFolderId(null), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteFolderId]);

  const cycleNotebookSort = () => {
    const order: Array<'updated' | 'title' | 'pages'> = ['updated', 'title', 'pages'];
    const next = order[(order.indexOf(notebookSort) + 1) % order.length];
    setNotebookSort(next);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('inkfolio-notebook-sort', next);
      }
    } catch {
      // Ignore storage restrictions
    }
  };

  const pdfInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const notebooks = useMemo(
    () => allNotebooks.filter((n) => !n.trashedAt),
    [allNotebooks]
  );
  const trashedCount = useMemo(
    () => allNotebooks.filter((n) => Boolean(n.trashedAt)).length,
    [allNotebooks]
  );

  const folderTree = useMemo(() => buildFolderTreeOptions(folders), [folders]);

  // Compute visible tree items by hiding descendants of collapsed folders (or matching search query)
  const visibleFolderTree = useMemo(() => {
    const q = folderSearchQuery.trim().toLowerCase();
    if (q) {
      return folderTree.filter(
        ({ folder, pathLabel }) =>
          folder.name.toLowerCase().includes(q) || pathLabel.toLowerCase().includes(q)
      );
    }

    const parentById = new Map<string, string | null>();
    for (const f of folders) parentById.set(f.id, f.parentId ?? null);

    return folderTree.filter(({ folder }) => {
      let cur = parentById.get(folder.id) ?? null;
      const seen = new Set<string>([folder.id]);
      while (cur) {
        if (collapsedFolders[cur]) return false;
        if (seen.has(cur)) break;
        seen.add(cur);
        cur = parentById.get(cur) ?? null;
      }
      return true;
    });
  }, [folderTree, folders, collapsedFolders, folderSearchQuery]);

  const activeFolderDescendants = useMemo(() => {
    if (filterMode === 'all' || filterMode === 'starred') return null;
    return getDescendantFolderIds(filterMode, folders);
  }, [filterMode, folders]);

  const folderSubtreeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of folders) {
      const descendants = getDescendantFolderIds(f.id, folders);
      counts.set(
        f.id,
        notebooks.filter((n) => n.folderId !== null && descendants.has(n.folderId)).length
      );
    }
    return counts;
  }, [folders, notebooks]);

  if (!sidebarOpen) return null;

  const allTags = Array.from(new Set(notebooks.flatMap((n) => n.tags))).sort();

  const nbQuery = notebookSearchQuery.trim().toLowerCase();
  const filteredNotebooks = notebooks
    .filter((nb) => {
      if (filterMode === 'starred' && !nb.starred) return false;
      if (activeFolderDescendants) {
        if (!nb.folderId || !activeFolderDescendants.has(nb.folderId)) return false;
      }
      if (tagFilter && !nb.tags.includes(tagFilter)) return false;
      if (nbQuery) {
        const tagQuery = nbQuery.startsWith('#') ? nbQuery.slice(1) : nbQuery;
        const titleMatch = nb.title.toLowerCase().includes(nbQuery);
        const tagMatch =
          tagQuery.length > 0 && nb.tags.some((tg) => tg.toLowerCase().includes(tagQuery));
        if (!titleMatch && !tagMatch) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (notebookSort === 'title') {
        return a.title.localeCompare(b.title, getLocaleCode(lang), { sensitivity: 'base' });
      }
      if (notebookSort === 'pages') {
        return b.pages.length - a.pages.length || b.updatedAt - a.updatedAt;
      }
      return b.updatedAt - a.updatedAt;
    });

  const handleCreateFolder = () => {
    if (folderDraft.trim() && creatingFolderParentId !== undefined) {
      createFolder(folderDraft, '#2563eb', creatingFolderParentId);
    }
    setFolderDraft('');
    setCreatingFolderParentId(undefined);
  };

  const commitFolderRename = () => {
    if (editingFolderId && editingFolderDraft.trim()) {
      renameFolder(editingFolderId, editingFolderDraft.trim());
    }
    setEditingFolderId(null);
    setEditingFolderDraft('');
  };

  const toggleFolderCollapse = (folderId: string) => {
    setCollapsedFolders((prev) => ({ ...prev, [folderId]: !prev[folderId] }));
  };

  const canDropOnFolder = (targetParentId: string | null): boolean => {
    if (!draggingItem) return true;
    if (draggingItem.type === 'folder') {
      const dragged = folders.find((f) => f.id === draggingItem.id);
      if (!dragged) return false;
      if ((dragged.parentId ?? null) === targetParentId) return false;
      return !wouldCreateFolderCycle(draggingItem.id, targetParentId, folders);
    }
    const nb = notebooks.find((n) => n.id === draggingItem.id);
    if (!nb) return false;
    return (nb.folderId ?? null) !== targetParentId;
  };

  const handleFolderDragOver = (e: React.DragEvent, targetParentId: string | null) => {
    if (!canDropOnFolder(targetParentId)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (dropTargetFolderId !== targetParentId) {
      setDropTargetFolderId(targetParentId);
    }
  };

  const handleFolderDragLeave = (e: React.DragEvent, targetParentId: string | null) => {
    const related = e.relatedTarget as Node | null;
    if (related && e.currentTarget.contains(related)) return;
    if (dropTargetFolderId === targetParentId) {
      setDropTargetFolderId(undefined);
    }
  };

  const handleFolderDrop = (e: React.DragEvent, targetParentId: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTargetFolderId(undefined);

    const rawText = e.dataTransfer.getData('text/plain');
    const draggedFolderId =
      e.dataTransfer.getData('application/x-inkfolio-folder') ||
      (rawText.startsWith('folder:') ? rawText.slice('folder:'.length) : '') ||
      (draggingItem?.type === 'folder' ? draggingItem.id : '');

    if (draggedFolderId) {
      if (!wouldCreateFolderCycle(draggedFolderId, targetParentId, folders)) {
        moveFolder(draggedFolderId, targetParentId);
        if (targetParentId) {
          setCollapsedFolders((prev) => ({ ...prev, [targetParentId]: false }));
        }
      }
      setDraggingItem(null);
      return;
    }

    const draggedNotebookId =
      e.dataTransfer.getData('application/x-inkfolio-notebook') ||
      (rawText.startsWith('notebook:') ? rawText.slice('notebook:'.length) : '') ||
      (draggingItem?.type === 'notebook' ? draggingItem.id : '');

    if (draggedNotebookId) {
      moveNotebookToFolder(draggedNotebookId, targetParentId);
    }
    setDraggingItem(null);
  };

  return (
    <aside data-tour="sidebar" className="w-72 shrink-0 flex flex-col border-r border-zinc-200 bg-zinc-50/95 dark:border-zinc-800 dark:bg-zinc-900/95 select-none">
      {/* Primary Actions */}
      <div className="p-3 space-y-2 border-b border-zinc-200/80 dark:border-zinc-800">
        <button
          type="button"
          onClick={() => setNewNotebookOpen(true)}
          className="w-full flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 active:scale-[0.99] transition-all shadow-sm"
        >
          <Plus size={16} weight="bold" />
          <span>{t('sidebar.newNotebook')}</span>
        </button>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => pdfInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700/70"
          >
            <FilePdf size={14} className="text-red-500" />
            <span>{t('sidebar.importPdf')}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleImportExternalClick()}
            title={t('sidebar.importFileTitle')}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700/70"
          >
            <UploadSimple size={14} className="text-blue-500" />
            <span>{t('sidebar.importFile')}</span>
          </button>
        </div>

        <input
          ref={pdfInputRef}
          type="file"
          accept="application/pdf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              void importPdfIntoNewNotebook(file).catch((err) => {
                showToast(err instanceof Error ? err.message : String(err));
              });
            }
            e.target.value = '';
          }}
        />
        <input
          ref={jsonInputRef}
          type="file"
          multiple
          accept=".pdf,.ink,.note,.goodnotes,.sdocx,.xopp,.xoj,.excalidraw,.canvas,.svg,.md,.markdown,.inkml,.json,.inkfolio.json,application/pdf,application/json,image/svg+xml"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (files.length > 0) {
              void importExternalFiles(files).catch((err) => {
                showToast(err instanceof Error ? err.message : String(err));
              });
            }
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
              {t('sidebar.allNotebooks')}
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
              {t('sidebar.starred')}
            </span>
            <span className="text-[11px] opacity-70">
              {notebooks.filter((n) => n.starred).length}
            </span>
          </button>
        </div>

        {/* Folders */}
        <div className="space-y-1">
          <div
            onDragOver={(e) => handleFolderDragOver(e, null)}
            onDragLeave={(e) => handleFolderDragLeave(e, null)}
            onDrop={(e) => handleFolderDrop(e, null)}
            className={`flex items-center justify-between rounded-md px-1 py-0.5 transition-colors ${
              dropTargetFolderId === null
                ? 'bg-blue-50 ring-1 ring-blue-500 dark:bg-blue-950/50'
                : ''
            }`}
            title={t('sidebar.dropRootTitle')}
          >
            <button
              type="button"
              onClick={() => setFoldersSectionCollapsed((v) => !v)}
              data-testid="sidebar-folders-toggle"
              className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
            >
              {foldersSectionCollapsed ? <CaretRight size={11} /> : <CaretDown size={11} />}
              <span>
                {t('sidebar.folders')}
                {folders.length > 0 ? ` (${folders.length})` : ''}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setFoldersSectionCollapsed(false);
                setFolderDraft('');
                setCreatingFolderParentId(null);
              }}
              title={t('sidebar.newFolder')}
              className="rounded p-0.5 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-white"
            >
              <FolderPlus size={14} />
            </button>
          </div>

          {!foldersSectionCollapsed && (
            <>
              {folders.length >= 6 && (
                <div className="flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2 py-1 dark:border-zinc-700 dark:bg-zinc-800/80">
                  <MagnifyingGlass size={12} className="shrink-0 text-zinc-400" />
                  <input
                    value={folderSearchQuery}
                    onChange={(e) => setFolderSearchQuery(e.target.value)}
                    placeholder={lang === 'vi' ? 'Lọc nhanh thư mục...' : 'Filter folders...'}
                    data-testid="sidebar-folder-filter"
                    className="w-full bg-transparent text-[11px] text-zinc-800 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
                  />
                  {folderSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setFolderSearchQuery('')}
                      className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
              )}

              {creatingFolderParentId === null && (
                <input
                  autoFocus
                  value={folderDraft}
                  onChange={(e) => setFolderDraft(e.target.value)}
                  onBlur={handleCreateFolder}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCreateFolder();
                    if (e.key === 'Escape') {
                      setFolderDraft('');
                      setCreatingFolderParentId(undefined);
                    }
                  }}
                  placeholder={t('sidebar.folderPlaceholder')}
                  className="w-full rounded-lg border border-blue-500 bg-white px-2.5 py-1 text-xs outline-none dark:bg-zinc-800"
                />
              )}

              <div className="max-h-52 overflow-y-auto inkfolio-scroll space-y-1 pr-0.5">
                {visibleFolderTree.length === 0 && folderSearchQuery.trim() ? (
                  <p className="py-2 text-center text-[11px] text-zinc-400">
                    {lang === 'vi' ? 'Không thấy thư mục phù hợp.' : 'No matching folders.'}
                  </p>
                ) : (
                  visibleFolderTree.map(({ folder, depth, pathLabel, hasChildren }) => {
            const count = folderSubtreeCounts.get(folder.id) ?? 0;
            const isEditing = editingFolderId === folder.id;
            const isMoving = movingFolderId === folder.id;
            const isSelected = filterMode === folder.id;
            const isCollapsed = !!collapsedFolders[folder.id];
            const isDropTarget = dropTargetFolderId === folder.id;
            const isDraggingSelf = draggingItem?.type === 'folder' && draggingItem.id === folder.id;
            const indentPx = 6 + Math.min(depth, 5) * 14;
            const validMoveTargets = isMoving
              ? folderTree.filter(
                  (opt) => !wouldCreateFolderCycle(folder.id, opt.folder.id, folders)
                )
              : [];
            return (
              <div key={folder.id} className="space-y-1">
                <div
                  draggable={!isEditing && !isMoving}
                  onDragStart={(e) => {
                    e.stopPropagation();
                    e.dataTransfer.setData('application/x-inkfolio-folder', folder.id);
                    e.dataTransfer.setData('text/plain', `folder:${folder.id}`);
                    e.dataTransfer.effectAllowed = 'move';
                    setDraggingItem({ type: 'folder', id: folder.id });
                  }}
                  onDragEnd={() => {
                    setDraggingItem(null);
                    setDropTargetFolderId(undefined);
                  }}
                  onDragOver={(e) => handleFolderDragOver(e, folder.id)}
                  onDragLeave={(e) => handleFolderDragLeave(e, folder.id)}
                  onDrop={(e) => handleFolderDrop(e, folder.id)}
                  style={{ paddingLeft: `${indentPx}px` }}
                  className={`group flex items-center justify-between rounded-lg pr-2 py-1.5 text-xs font-medium transition-colors ${
                    isDraggingSelf ? 'opacity-50' : ''
                  } ${
                    isDropTarget
                      ? 'bg-blue-50 ring-1 ring-blue-500 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                      : isSelected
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
                      <div className="flex flex-1 items-center gap-1 min-w-0">
                        {hasChildren ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleFolderCollapse(folder.id);
                            }}
                            title={isCollapsed ? t('sidebar.expandFolder') : t('sidebar.collapseFolder')}
                            className="shrink-0 rounded p-0.5 text-zinc-400 hover:bg-zinc-200/80 hover:text-zinc-700 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                          >
                            {isCollapsed ? <CaretRight size={11} /> : <CaretDown size={11} />}
                          </button>
                        ) : (
                          <span className="inline-block w-4 shrink-0" />
                        )}
                        <button
                          type="button"
                          onClick={() => setFilterMode(folder.id)}
                          onDoubleClick={() => {
                            setEditingFolderId(folder.id);
                            setEditingFolderDraft(folder.name);
                          }}
                          title={t('sidebar.folderItemTitle', { path: pathLabel })}
                          className="flex flex-1 items-center gap-1.5 text-left min-w-0"
                        >
                          <FolderSimple
                            size={15}
                            style={{ color: folder.color }}
                            weight="fill"
                            className="shrink-0"
                          />
                          <span className="truncate">{folder.name}</span>
                        </button>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <span className="text-[11px] opacity-60 mr-0.5">{count}</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCollapsedFolders((prev) => ({ ...prev, [folder.id]: false }));
                            setFolderDraft('');
                            setMovingFolderId(null);
                            setCreatingFolderParentId(folder.id);
                          }}
                          title={t('sidebar.createSubfolder')}
                          className={`${isSelected ? 'inline-flex' : 'hidden group-hover:inline-flex'} rounded p-0.5 text-zinc-400 hover:text-blue-600`}
                        >
                          <FolderPlus size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCreatingFolderParentId(undefined);
                            setMovingFolderId(isMoving ? null : folder.id);
                          }}
                          title={t('sidebar.moveFolder')}
                          className={`${isSelected || isMoving ? 'inline-flex' : 'hidden group-hover:inline-flex'} rounded p-0.5 ${isMoving ? 'text-blue-600' : 'text-zinc-400 hover:text-blue-600'}`}
                        >
                          <ArrowsOutCardinal size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMovingFolderId(null);
                            setEditingFolderId(folder.id);
                            setEditingFolderDraft(folder.name);
                          }}
                          title={t('sidebar.renameFolder')}
                          className={`${isSelected ? 'inline-flex' : 'hidden group-hover:inline-flex'} rounded p-0.5 text-zinc-400 hover:text-blue-600`}
                        >
                          <PencilSimple size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMovingFolderId(null);
                            const needsConfirm = count > 0 || hasChildren;
                            if (needsConfirm && confirmDeleteFolderId !== folder.id) {
                              setConfirmDeleteFolderId(folder.id);
                              return;
                            }
                            setConfirmDeleteFolderId(null);
                            if (filterMode === folder.id) {
                              setFilterMode(folder.parentId ?? 'all');
                            }
                            deleteFolder(folder.id);
                          }}
                          title={
                            confirmDeleteFolderId === folder.id
                              ? lang === 'vi'
                                ? 'Bấm lần nữa để xác nhận xóa thư mục'
                                : 'Click again to confirm deleting folder'
                              : t('sidebar.deleteFolder')
                          }
                          className={`${
                            isSelected || confirmDeleteFolderId === folder.id
                              ? 'inline-flex'
                              : 'hidden group-hover:inline-flex'
                          } items-center rounded transition-colors ${
                            confirmDeleteFolderId === folder.id
                              ? 'bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700'
                              : 'p-0.5 text-zinc-400 hover:text-red-500'
                          }`}
                        >
                          {confirmDeleteFolderId === folder.id ? (
                            <span>{lang === 'vi' ? 'Xóa?' : 'Delete?'}</span>
                          ) : (
                            <Trash size={12} />
                          )}
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {isMoving && (
                  <div
                    style={{ paddingLeft: `${indentPx + 14}px` }}
                    className="pr-2 pb-1 flex items-center gap-1"
                  >
                    <FolderPickerPopover
                      value={folder.parentId ?? null}
                      options={validMoveTargets}
                      uncategorizedLabel={t('sidebar.moveToRoot')}
                      initialOpen
                      testId="sidebar-folder-move-picker"
                      buttonClassName="inline-flex w-full items-center justify-between gap-1 rounded-md border border-blue-500 bg-white px-2 py-1 text-[11px] text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                      onOpenChange={(isOpen) => {
                        if (!isOpen) setMovingFolderId(null);
                      }}
                      onChange={(targetParent) => {
                        moveFolder(folder.id, targetParent);
                        if (targetParent) {
                          setCollapsedFolders((prev) => ({ ...prev, [targetParent]: false }));
                        }
                        setMovingFolderId(null);
                      }}
                    />
                  </div>
                )}

                {creatingFolderParentId === folder.id && (
                  <div style={{ paddingLeft: `${6 + Math.min(depth + 1, 5) * 14}px` }}>
                    <input
                      autoFocus
                      value={folderDraft}
                      onChange={(e) => setFolderDraft(e.target.value)}
                      onBlur={handleCreateFolder}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCreateFolder();
                        if (e.key === 'Escape') {
                          setFolderDraft('');
                          setCreatingFolderParentId(undefined);
                        }
                      }}
                      placeholder={t('sidebar.subfolderPlaceholder')}
                      className="w-full rounded-lg border border-blue-500 bg-white px-2.5 py-1 text-xs outline-none dark:bg-zinc-800"
                    />
                  </div>
                )}
              </div>
            );
          })
                )}
              </div>
            </>
          )}
        </div>

        {/* Tags */}
        {allTags.length > 0 && (
          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => setTagsSectionCollapsed((v) => !v)}
              data-testid="sidebar-tags-toggle"
              className="flex items-center gap-1 px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
            >
              {tagsSectionCollapsed ? <CaretRight size={11} /> : <CaretDown size={11} />}
              <span>
                {t('sidebar.tags')} ({allTags.length})
              </span>
            </button>
            {!tagsSectionCollapsed && (
              <div className="max-h-24 overflow-y-auto inkfolio-scroll flex flex-wrap gap-1 px-1 py-0.5">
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
            )}
          </div>
        )}

        {/* Notebook List */}
        {(() => {
          const conflictNotebooks = notebooks.filter(
            (n) => Boolean(n.conflictOfNotebookId) || n.id.startsWith('nb-conflict-')
          );
          if (conflictNotebooks.length === 0) return null;
          return (
            <button
              type="button"
              onClick={() => setConflictModalNotebookId(conflictNotebooks[0].id)}
              className="flex w-full items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-2 text-left text-[11px] font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200 dark:hover:bg-amber-950"
            >
              <GitMerge size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="min-w-0 flex-1 truncate">
                {t('conflict.banner', { count: conflictNotebooks.length })}
              </span>
            </button>
          );
        })()}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              {t('sidebar.notebooksCount', { count: filteredNotebooks.length })}
            </span>
            {notebooks.length > 1 && (
              <button
                type="button"
                onClick={cycleNotebookSort}
                data-testid="sidebar-notebook-sort"
                title={
                  lang === 'vi'
                    ? 'Đổi thứ tự sắp xếp sổ tay'
                    : 'Change notebook sort order'
                }
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 transition-colors"
              >
                <SortAscending size={11} />
                <span>
                  {notebookSort === 'updated'
                    ? lang === 'vi'
                      ? 'Mới sửa'
                      : 'Recent'
                    : notebookSort === 'title'
                      ? 'A–Z'
                      : lang === 'vi'
                        ? 'Trang'
                        : 'Pages'}
                </span>
              </button>
            )}
          </div>

          {(notebooks.length >= 4 || notebookSearchQuery.length > 0) && (
            <div className="flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2 py-1 dark:border-zinc-700 dark:bg-zinc-800/80">
              <MagnifyingGlass size={12} className="shrink-0 text-zinc-400" />
              <input
                value={notebookSearchQuery}
                onChange={(e) => setNotebookSearchQuery(e.target.value)}
                placeholder={lang === 'vi' ? 'Lọc nhanh sổ tay...' : 'Filter notebooks...'}
                data-testid="sidebar-notebook-filter"
                className="w-full bg-transparent text-[11px] text-zinc-800 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
              />
              {notebookSearchQuery && (
                <button
                  type="button"
                  onClick={() => setNotebookSearchQuery('')}
                  className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                >
                  <X size={11} />
                </button>
              )}
            </div>
          )}

          {filteredNotebooks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-300 p-4 text-center text-xs text-zinc-500 dark:border-zinc-700">
              {t('sidebar.emptyFilter')}
            </div>
          ) : (
            <div className="space-y-1.5">
              {filteredNotebooks.map((nb) => {
                const isActive = nb.id === activeNotebookId;
                return (
                  <div
                    key={nb.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-inkfolio-notebook', nb.id);
                      e.dataTransfer.setData('text/plain', `notebook:${nb.id}`);
                      e.dataTransfer.effectAllowed = 'move';
                      setDraggingItem({ type: 'notebook', id: nb.id });
                    }}
                    onDragEnd={() => {
                      setDraggingItem(null);
                      setDropTargetFolderId(undefined);
                    }}
                    className={`group relative rounded-xl border p-2.5 transition-all cursor-pointer ${
                      draggingItem?.type === 'notebook' && draggingItem.id === nb.id
                        ? 'opacity-50'
                        : ''
                    } ${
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
                            title={t('sidebar.starNotebook')}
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
                          <span>{t('sidebar.pagesCount', { count: nb.pages.length })}</span>
                          <span>{formatRelativeTime(nb.updatedAt, lang, t)}</span>
                        </div>

                        {(Boolean(nb.conflictOfNotebookId) || nb.id.startsWith('nb-conflict-')) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConflictModalNotebookId(nb.id);
                            }}
                            className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300 dark:hover:bg-amber-950"
                          >
                            <GitMerge size={12} />
                            <span>{t('conflict.compareBtn')}</span>
                          </button>
                        )}

                        <div
                          className={`mt-1.5 ${isActive ? 'flex' : 'hidden group-hover:flex'} items-center justify-between gap-1 pt-1 border-t border-zinc-100 dark:border-zinc-700/60`}
                        >
                          <FolderPickerPopover
                            value={nb.folderId}
                            options={folderTree}
                            uncategorizedLabel={t('sidebar.uncategorized')}
                            onChange={(nextFolderId) => moveNotebookToFolder(nb.id, nextFolderId)}
                          />

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              trashNotebook(nb.id);
                            }}
                            title={lang === 'vi' ? 'Chuyển vào Thùng rác' : 'Move to Trash'}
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

      <div className="shrink-0 border-t border-zinc-200 px-3 py-2 dark:border-zinc-800">
        <button
          type="button"
          onClick={() => setTrashModalOpen(true)}
          data-testid="sidebar-trash-btn"
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors"
        >
          <span className="flex items-center gap-2">
            <Trash size={14} />
            {lang === 'vi' ? 'Thùng rác' : 'Trash'}
          </span>
          {trashedCount > 0 && (
            <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
              {trashedCount}
            </span>
          )}
        </button>
      </div>
    </aside>
  );
}
