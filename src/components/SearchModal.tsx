import { useEffect, useMemo, useState } from 'react';
import { BookOpen, MagnifyingGlass, X } from '@phosphor-icons/react';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';

interface SearchResult {
  notebookId: string;
  notebookTitle: string;
  coverColor: string;
  pageId: string;
  pageIndex: number;
  snippet: string;
  kind: 'title' | 'tag' | 'text' | 'ocr' | 'pdf';
}

export function SearchModal() {
  const searchOpen = useAppStore((s) => s.searchOpen);
  if (!searchOpen) return null;
  return <SearchModalContent />;
}

function SearchModalContent() {
  const { t } = useT();
  const { setSearchOpen, notebooks, selectNotebook } = useAppStore();
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [pdfSearching, setPdfSearching] = useState(false);
  const [pdfSearchState, setPdfSearchState] = useState<{ query: string; hits: SearchResult[] }>({
    query: '',
    hits: [],
  });

  const syncResults = useMemo<SearchResult[]>(() => {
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
  }, [notebooks, query, t]);

  useEffect(() => {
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
  }, [notebooks, query]);

  const results = useMemo(() => {
    const trimmed = query.trim();
    const activePdfResults =
      trimmed.length >= 2 && pdfSearchState.query === trimmed ? pdfSearchState.hits : [];
    return [...syncResults, ...activePdfResults].slice(0, 40);
  }, [syncResults, query, pdfSearchState]);

  const safeSelectedIdx = results.length === 0 ? 0 : Math.min(selectedIdx, results.length - 1);

  const openResult = (r: SearchResult) => {
    selectNotebook(r.notebookId, r.pageId);
    setSearchOpen(false);
    setTimeout(() => {
      const el = document.getElementById(`page-${r.pageId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  return (
    <div
      onClick={() => setSearchOpen(false)}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-20 px-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-900"
      >
        <div className="flex items-center gap-2.5 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <MagnifyingGlass size={18} className="text-zinc-400 shrink-0" />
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
                setSelectedIdx((i) => (results.length > 0 ? (i + 1) % results.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) =>
                  results.length > 0 ? (i - 1 + results.length) % results.length : 0
                );
              } else if (e.key === 'Enter' && results.length > 0) {
                e.preventDefault();
                openResult(results[safeSelectedIdx]);
              }
            }}
            placeholder={t('search.placeholder')}
            className="w-full bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
          />
          {pdfSearching && (
            <span className="shrink-0 text-[10px] font-medium text-amber-600 dark:text-amber-400">
              PDF…
            </span>
          )}
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
          >
            <X size={16} />
          </button>
        </div>

        <div
          role="listbox"
          className="max-h-96 overflow-y-auto inkfolio-scroll p-2 space-y-1"
        >
          {results.length === 0 ? (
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
