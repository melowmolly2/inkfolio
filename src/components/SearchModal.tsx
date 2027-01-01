import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Command,
  MagnifyingGlass,
  Terminal,
  X,
} from '@phosphor-icons/react';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import { findViewportCenterPageAnchor } from './canvas/crossPageDrop';

interface SearchResult {
  notebookId: string;
  notebookTitle: string;
  coverColor: string;
  pageId: string;
  pageIndex: number;
  snippet: string;
  kind: 'title' | 'tag' | 'text' | 'ocr' | 'pdf';
}

interface CommandItem {
  id: string;
  labelVi: string;
  labelEn: string;
  shortcut?: string;
  keywords: string[];
  run: () => void;
}

export function SearchModal() {
  const searchOpen = useAppStore((s) => s.searchOpen);
  if (!searchOpen) return null;
  return <SearchModalContent />;
}

function SearchModalContent() {
  const { t } = useT();
  const {
    setSearchOpen,
    searchInitialQuery,
    notebooks: allNotebooks,
    selectNotebook,
  } = useAppStore();
  const notebooks = useMemo(
    () => allNotebooks.filter((n) => !n.trashedAt),
    [allNotebooks]
  );

  const [query, setQuery] = useState(searchInitialQuery);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [pdfSearching, setPdfSearching] = useState(false);
  const [pdfSearchState, setPdfSearchState] = useState<{ query: string; hits: SearchResult[] }>({
    query: '',
    hits: [],
  });
  const listboxRef = useRef<HTMLDivElement>(null);

  const isCommandMode = query.trimStart().startsWith('>');
  const commandQuery = isCommandMode ? query.trimStart().slice(1).trim().toLowerCase() : '';

  const commands = useMemo<CommandItem[]>(() => {
    const st = useAppStore.getState();
    return [
      {
        id: 'new-notebook',
        labelVi: 'Tạo sổ tay mới',
        labelEn: 'Create new notebook',
        keywords: ['new', 'create', 'notebook', 'tao so'],
        run: () => st.setNewNotebookOpen(true),
      },
      {
        id: 'add-page',
        labelVi: 'Thêm trang mới vào sổ hiện tại',
        labelEn: 'Add new page to current notebook',
        keywords: ['page', 'add', 'them trang'],
        run: () => {
          st.addPage(st.activePageId ?? undefined);
        },
      },
      {
        id: 'toggle-zen',
        labelVi: 'Bật / Tắt chế độ Zen tối giản',
        labelEn: 'Toggle Zen Mode',
        shortcut: 'Alt+Z',
        keywords: ['zen', 'focus', 'clean', 'toi gian'],
        run: () => st.toggleZenMode(),
      },
      {
        id: 'toggle-dark',
        labelVi: 'Đổi giao diện Sáng / Tối',
        labelEn: 'Toggle Light / Dark Theme',
        keywords: ['dark', 'light', 'theme', 'toi', 'sang'],
        run: () => st.toggleDarkMode(),
      },
      {
        id: 'toggle-sidebar',
        labelVi: 'Ẩn / Hiện thanh bên (Sidebar)',
        labelEn: 'Toggle Sidebar',
        shortcut: 'Ctrl+\\',
        keywords: ['sidebar', 'panel', 'thanh ben'],
        run: () => st.setSidebarOpen(!useAppStore.getState().sidebarOpen),
      },
      {
        id: 'toggle-outline',
        labelVi: 'Mở / Đóng Mục lục & Trang đã ghim',
        labelEn: 'Toggle Outline & Bookmarks',
        keywords: ['outline', 'toc', 'bookmark', 'muc luc', 'ghim'],
        run: () => st.setPdfOutlineOpen(!useAppStore.getState().pdfOutlineOpen),
      },
      {
        id: 'page-overview',
        labelVi: 'Xem tổng quan tất cả các trang',
        labelEn: 'Open Page Overview',
        shortcut: 'Ctrl+G',
        keywords: ['overview', 'grid', 'pages', 'tong quan'],
        run: () => st.setPageOverviewOpen(true),
      },
      {
        id: 'active-recall',
        labelVi: 'Ôn tập chủ động (Active Recall / Anki)',
        labelEn: 'Open Active Recall (SM-2 / Anki)',
        keywords: ['recall', 'anki', 'study', 'tape', 'on tap'],
        run: () => st.setActiveRecallOpen(true),
      },
      {
        id: 'toggle-pomodoro',
        labelVi: 'Bắt đầu / Tạm dừng đồng hồ Pomodoro',
        labelEn: 'Start / Pause Pomodoro Timer',
        keywords: ['pomodoro', 'timer', 'clock', 'dong ho', 'hoc'],
        run: () => window.dispatchEvent(new Event('inkfolio:pomodoro:toggle')),
      },
      {
        id: 'open-ocr',
        labelVi: 'Nhận diện chữ viết tay & Công thức (OCR)',
        labelEn: 'Handwriting & Math OCR',
        keywords: ['ocr', 'math', 'latex', 'chu viet tay'],
        run: () => st.setOcrModalOpen(true),
      },
      {
        id: 'open-export',
        labelVi: 'Xuất sổ tay (PDF / PNG / SVG / JSON)',
        labelEn: 'Export Notebook (PDF / PNG / SVG / JSON)',
        keywords: ['export', 'pdf', 'xuat'],
        run: () => st.setExportOpen(true),
      },
      {
        id: 'open-sync',
        labelVi: 'Đồng bộ Đám mây (WebDAV / GitHub)',
        labelEn: 'Cloud Sync (WebDAV / GitHub)',
        keywords: ['sync', 'cloud', 'webdav', 'github', 'dong bo'],
        run: () => st.setWebdavModalOpen(true),
      },
      {
        id: 'open-trash',
        labelVi: 'Mở Thùng rác (Khôi phục sổ đã xóa)',
        labelEn: 'Open Trash (Recently Deleted)',
        keywords: ['trash', 'deleted', 'restore', 'thung rac', 'khoi phuc'],
        run: () => st.setTrashModalOpen(true),
      },
      {
        id: 'toggle-ruler',
        labelVi: 'Bật / Tắt Thước kẻ',
        labelEn: 'Toggle Ruler',
        shortcut: 'R',
        keywords: ['ruler', 'thuoc ke'],
        run: () => {
          const cur = useAppStore.getState();
          if (!cur.ruler.visible && cur.activePageId) {
            const anchor = findViewportCenterPageAnchor(cur.activePageId, cur.zoom);
            cur.toggleRuler(anchor ?? undefined);
          } else {
            cur.toggleRuler();
          }
        },
      },
      {
        id: 'open-help',
        labelVi: 'Trợ giúp, Phím tắt & Báo lỗi',
        labelEn: 'Help, Shortcuts & Bug Report',
        shortcut: '?',
        keywords: ['help', 'bug', 'about', 'tro giup', 'bao loi'],
        run: () => st.setHelpModalOpen(true),
      },
    ];
  }, []);

  const filteredCommands = useMemo(() => {
    if (!isCommandMode) return [];
    if (!commandQuery) return commands;
    const cmdKeyMap: Record<string, Parameters<typeof t>[0]> = {
      'new-notebook': 'cmd.newNotebook',
      'add-page': 'cmd.addPage',
      'toggle-zen': 'cmd.toggleZen',
      'toggle-dark': 'cmd.toggleDark',
      'toggle-sidebar': 'cmd.toggleSidebar',
      'toggle-outline': 'cmd.toggleOutline',
      'page-overview': 'cmd.pageOverview',
      'active-recall': 'cmd.activeRecall',
      'toggle-pomodoro': 'cmd.togglePomodoro',
      'open-ocr': 'cmd.openOcr',
      'open-export': 'cmd.openExport',
      'open-sync': 'cmd.openSync',
      'open-trash': 'cmd.openTrash',
      'toggle-ruler': 'cmd.toggleRuler',
      'open-help': 'cmd.openHelp',
    };
    return commands.filter(
      (c) =>
        (cmdKeyMap[c.id] ? t(cmdKeyMap[c.id]).toLowerCase().includes(commandQuery) : false) ||
        c.labelVi.toLowerCase().includes(commandQuery) ||
        c.labelEn.toLowerCase().includes(commandQuery) ||
        c.keywords.some((k) => k.includes(commandQuery))
    );
  }, [commands, isCommandMode, commandQuery, t]);

  const syncResults = useMemo<SearchResult[]>(() => {
    if (isCommandMode) return [];
    const q = query.trim().toLowerCase();
    const list: SearchResult[] = [];

    for (const nb of notebooks) {
      if (!q) {
        list.push({
          notebookId: nb.id,
          notebookTitle: nb.title,
          coverColor: nb.coverColor,
          pageId: nb.pages[0]?.id ?? '',
          pageIndex: 0,
          snippet: `${t('sidebar.pagesCount', { count: nb.pages.length })} · ${nb.tags.map((tg) => `#${tg}`).join(' ') || t('search.noTags')}`,
          kind: 'title',
        });
        continue;
      }

      if (nb.title.toLowerCase().includes(q)) {
        list.push({
          notebookId: nb.id,
          notebookTitle: nb.title,
          coverColor: nb.coverColor,
          pageId: nb.pages[0]?.id ?? '',
          pageIndex: 0,
          snippet: t('search.titleMatch', { query: query.trim() }),
          kind: 'title',
        });
      }

      if (nb.tags.some((tg) => tg.toLowerCase().includes(q))) {
        list.push({
          notebookId: nb.id,
          notebookTitle: nb.title,
          coverColor: nb.coverColor,
          pageId: nb.pages[0]?.id ?? '',
          pageIndex: 0,
          snippet: t('search.tagMatch', { tags: nb.tags.map((tg) => `#${tg}`).join(' ') }),
          kind: 'tag',
        });
      }

      nb.pages.forEach((page, idx) => {
        if (page.bookmarkTitle && page.bookmarkTitle.toLowerCase().includes(q)) {
          list.push({
            notebookId: nb.id,
            notebookTitle: nb.title,
            coverColor: nb.coverColor,
            pageId: page.id,
            pageIndex: idx,
            snippet: page.bookmarkTitle,
            kind: 'title',
          });
        }

        for (const tb of page.textBlocks) {
          const lower = tb.content.toLowerCase();
          const hit = lower.indexOf(q);
          if (hit !== -1) {
            const start = Math.max(0, hit - 30);
            const end = Math.min(tb.content.length, hit + q.length + 60);
            const snippet =
              (start > 0 ? '...' : '') +
              tb.content.slice(start, end).replace(/\s+/g, ' ') +
              (end < tb.content.length ? '...' : '');
            list.push({
              notebookId: nb.id,
              notebookTitle: nb.title,
              coverColor: nb.coverColor,
              pageId: page.id,
              pageIndex: idx,
              snippet,
              kind: 'text',
            });
          }
        }

        if (page.ocrText) {
          const lower = page.ocrText.toLowerCase();
          const hit = lower.indexOf(q);
          if (hit !== -1) {
            const start = Math.max(0, hit - 30);
            const end = Math.min(page.ocrText.length, hit + q.length + 60);
            const snippet =
              (start > 0 ? '...' : '') +
              page.ocrText.slice(start, end).replace(/\s+/g, ' ') +
              (end < page.ocrText.length ? '...' : '');
            list.push({
              notebookId: nb.id,
              notebookTitle: nb.title,
              coverColor: nb.coverColor,
              pageId: page.id,
              pageIndex: idx,
              snippet,
              kind: 'ocr',
            });
          }
        }
      });
    }

    return list.slice(0, 30);
  }, [isCommandMode, notebooks, query, t]);

  useEffect(() => {
    if (isCommandMode) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        setPdfSearching(true);
        try {
          const hits: SearchResult[] = [];
          let pdfMod: typeof import('../engine/pdfImport') | null = null;
          for (const nb of notebooks) {
            const pdfAssets = new Set<string>();
            for (const page of nb.pages) {
              if (page.pdfAssetId) pdfAssets.add(page.pdfAssetId);
            }
            if (pdfAssets.size === 0) continue;
            if (!pdfMod) {
              pdfMod = await import('../engine/pdfImport');
              if (cancelled) return;
            }
            for (const assetId of pdfAssets) {
              if (cancelled) return;
              let textMap: Map<number, string>;
              try {
                textMap = await pdfMod.extractPdfAllPagesText(assetId);
              } catch {
                continue;
              }
              if (cancelled) return;
              const matches = pdfMod.searchPdfText(textMap, trimmed, 10);
              for (const m of matches) {
                const pageIdx = nb.pages.findIndex(
                  (p) => p.pdfAssetId === assetId && p.pdfPageIndex === m.pageIndex
                );
                if (pageIdx === -1) continue;
                hits.push({
                  notebookId: nb.id,
                  notebookTitle: nb.title,
                  coverColor: nb.coverColor,
                  pageId: nb.pages[pageIdx].id,
                  pageIndex: pageIdx,
                  snippet: m.snippet,
                  kind: 'pdf',
                });
                if (hits.length >= 20) break;
              }
              if (hits.length >= 20) break;
            }
            if (hits.length >= 20) break;
          }
          if (!cancelled) setPdfSearchState({ query: trimmed, hits });
        } catch (err) {
          console.warn('[InkFolio pdf-search]', err);
        } finally {
          if (!cancelled) setPdfSearching(false);
        }
      })();
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      setPdfSearching(false);
    };
  }, [isCommandMode, notebooks, query]);

  const results = useMemo(() => {
    if (isCommandMode) return [];
    const trimmed = query.trim();
    const activePdfResults =
      trimmed.length >= 2 && pdfSearchState.query === trimmed ? pdfSearchState.hits : [];
    return [...syncResults, ...activePdfResults].slice(0, 40);
  }, [isCommandMode, syncResults, query, pdfSearchState]);

  const activeListLength = isCommandMode ? filteredCommands.length : results.length;
  const safeSelectedIdx =
    activeListLength === 0 ? 0 : Math.min(selectedIdx, activeListLength - 1);

  useEffect(() => {
    const selectedEl = listboxRef.current?.querySelector('[aria-selected="true"]');
    selectedEl?.scrollIntoView({ block: 'nearest' });
  }, [safeSelectedIdx, isCommandMode]);

  const openResult = (r: SearchResult) => {
    selectNotebook(r.notebookId, r.pageId);
    setSearchOpen(false);
    setTimeout(() => {
      const el = document.getElementById(`page-${r.pageId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const runCommand = (cmd: CommandItem) => {
    setSearchOpen(false);
    cmd.run();
  };

  return (
    <div
      onClick={() => setSearchOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label={isCommandMode ? t('cmd.palette') : t('search.placeholder')}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-20 px-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-900"
      >
        <div className="flex items-center gap-2.5 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          {isCommandMode ? (
            <Terminal size={18} className="text-blue-600 dark:text-blue-400 shrink-0" />
          ) : (
            <MagnifyingGlass size={18} className="text-zinc-400 shrink-0" />
          )}
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setSearchOpen(false);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => (activeListLength > 0 ? (i + 1) % activeListLength : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) =>
                  activeListLength > 0 ? (i - 1 + activeListLength) % activeListLength : 0
                );
              } else if (e.key === 'Enter' && activeListLength > 0) {
                e.preventDefault();
                if (isCommandMode) {
                  runCommand(filteredCommands[safeSelectedIdx]);
                } else {
                  openResult(results[safeSelectedIdx]);
                }
              }
            }}
            placeholder={
              isCommandMode
                ? t('cmd.placeholder')
                : t('cmd.searchHint', { placeholder: t('search.placeholder') })
            }
            className="w-full bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
          />
          {pdfSearching && !isCommandMode && (
            <span className="shrink-0 text-[10px] font-medium text-amber-600 dark:text-amber-400">
              PDF…
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setQuery((prev) => (prev.trimStart().startsWith('>') ? prev.trimStart().slice(1).trimStart() : `> ${prev}`));
              setSelectedIdx(0);
            }}
            title={t('cmd.toggleTitle')}
            className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              isCommandMode
                ? 'bg-blue-600 text-white'
                : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700'
            }`}
          >
            <Command size={12} />
            {t('cmd.button')}
          </button>
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
          >
            <X size={16} />
          </button>
        </div>

        <div
          ref={listboxRef}
          role="listbox"
          className="max-h-96 overflow-y-auto inkfolio-scroll p-2 space-y-1"
        >
          {isCommandMode ? (
            filteredCommands.length === 0 ? (
              <div className="py-10 text-center text-xs text-zinc-500">
                {t('cmd.noMatch')}
              </div>
            ) : (
              filteredCommands.map((cmd, idx) => (
                <button
                  key={cmd.id}
                  type="button"
                  role="option"
                  aria-selected={idx === safeSelectedIdx}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => runCommand(cmd)}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-xs transition-colors ${
                    idx === safeSelectedIdx
                      ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                  }`}
                >
                  <span className="flex items-center gap-2 font-medium">
                    <Terminal size={13} className="shrink-0 opacity-75" />
                    {t(
                      ({
                        'new-notebook': 'cmd.newNotebook',
                        'add-page': 'cmd.addPage',
                        'toggle-zen': 'cmd.toggleZen',
                        'toggle-dark': 'cmd.toggleDark',
                        'toggle-sidebar': 'cmd.toggleSidebar',
                        'toggle-outline': 'cmd.toggleOutline',
                        'page-overview': 'cmd.pageOverview',
                        'active-recall': 'cmd.activeRecall',
                        'toggle-pomodoro': 'cmd.togglePomodoro',
                        'open-ocr': 'cmd.openOcr',
                        'open-export': 'cmd.openExport',
                        'open-sync': 'cmd.openSync',
                        'open-trash': 'cmd.openTrash',
                        'toggle-ruler': 'cmd.toggleRuler',
                        'open-help': 'cmd.openHelp',
                      }[cmd.id] ?? 'cmd.openHelp') as Parameters<typeof t>[0]
                    )}
                  </span>
                  {cmd.shortcut && (
                    <kbd className="rounded-md border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                      {cmd.shortcut}
                    </kbd>
                  )}
                </button>
              ))
            )
          ) : results.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              {t('search.empty')}
            </div>
          ) : (
            results.map((r, idx) => (
              <button
                key={`${r.notebookId}-${r.pageId}-${r.kind}-${idx}`}
                type="button"
                role="option"
                aria-selected={idx === safeSelectedIdx}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => openResult(r)}
                className={`w-full flex items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                  idx === safeSelectedIdx
                    ? 'bg-zinc-100 dark:bg-zinc-800'
                    : 'hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <div
                  className="mt-1 h-6 w-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: r.coverColor }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                      <BookOpen size={13} className="text-blue-600" />
                      {r.notebookTitle}
                      {r.kind === 'pdf' && (
                        <span className="rounded bg-amber-100 px-1 py-0.2 text-[9px] font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                          {t('pdf.searchBadge')}
                        </span>
                      )}
                      {r.kind === 'ocr' && (
                        <span className="rounded bg-violet-100 px-1 py-0.2 text-[9px] font-bold text-violet-800 dark:bg-violet-950 dark:text-violet-300">
                          {t('search.ocrBadge')}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-[11px] text-zinc-400">
                      {t('search.page', { n: r.pageIndex + 1 })}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
                    {r.snippet}
                  </p>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
