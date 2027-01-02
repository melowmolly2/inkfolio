import { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  ArrowSquareOut,
  BookmarkSimple,
  CaretDown,
  CaretRight,
  Hash,
  LinkSimple,
  ListBullets,
  MagnifyingGlass,
  X,
} from '@phosphor-icons/react';
import {
  extractNotebookBookmarks,
  extractNotebookHeadings,
} from '../engine/markdownToc';
import { buildBacklinksIndex, buildOutgoingLinks } from '../engine/wikilinks';
import type { PdfOutlineNode, PdfTextMatch } from '../engine/pdfImport';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';

function OutlineTree({
  nodes,
  depth,
  onJumpToPdfPage,
}: {
  nodes: PdfOutlineNode[];
  depth: number;
  onJumpToPdfPage: (pdfPageIndex: number) => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});

  return (
    <div className="space-y-0.5">
      {nodes.map((node, idx) => {
        const hasChildren = node.items.length > 0;
        const isCollapsed = Boolean(collapsed[idx]);
        return (
          <div key={`${depth}-${idx}-${node.title}`}>
            <div
              style={{ paddingLeft: `${depth * 12 + 6}px` }}
              className="flex items-center gap-1 rounded-lg py-1 pr-2 text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              {hasChildren ? (
                <button
                  type="button"
                  onClick={() =>
                    setCollapsed((prev) => ({ ...prev, [idx]: !prev[idx] }))
                  }
                  className="shrink-0 rounded p-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                >
                  {isCollapsed ? <CaretRight size={12} /> : <CaretDown size={12} />}
                </button>
              ) : (
                <span className="w-4 shrink-0" />
              )}
              <button
                type="button"
                disabled={node.pageIndex === null}
                onClick={() => {
                  if (node.pageIndex !== null) onJumpToPdfPage(node.pageIndex);
                }}
                className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left text-zinc-700 disabled:opacity-50 dark:text-zinc-200"
              >
                <span className="truncate">{node.title}</span>
                {node.pageIndex !== null && (
                  <span className="shrink-0 text-[10px] tabular-nums text-zinc-400">
                    {node.pageIndex}
                  </span>
                )}
              </button>
            </div>
            {hasChildren && !isCollapsed && (
              <OutlineTree
                nodes={node.items}
                depth={depth + 1}
                onJumpToPdfPage={onJumpToPdfPage}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

export function PdfOutlinePanel() {
  const { t } = useT();
  const {
    pdfOutlineOpen,
    setPdfOutlineOpen,
    notebooks,
    activeNb,
    activePageId,
    selectNotebook,
    setActivePage,
  } = useAppStore(
    useShallow((s) => ({
      pdfOutlineOpen: s.pdfOutlineOpen,
      setPdfOutlineOpen: s.setPdfOutlineOpen,
      notebooks: s.notebooks,
      activeNb: s.notebooks.find((n) => n.id === s.activeNotebookId) ?? null,
      activePageId: s.activePageId,
      selectNotebook: s.selectNotebook,
      setActivePage: s.setActivePage,
    }))
  );

  const primaryPdfAssetId = useMemo(() => {
    const activePage = activeNb?.pages.find((p) => p.id === activePageId);
    if (activePage?.pdfAssetId) return activePage.pdfAssetId;
    return activeNb?.pages.find((p) => p.pdfAssetId)?.pdfAssetId ?? null;
  }, [activeNb, activePageId]);

  const [tab, setTab] = useState<'toc' | 'outline' | 'search' | 'backlinks'>(
    primaryPdfAssetId ? 'outline' : 'toc'
  );
  const [outlineState, setOutlineState] = useState<{
    assetId: string | null;
    nodes: PdfOutlineNode[];
  }>({ assetId: null, nodes: [] });

  const [query, setQuery] = useState('');
  const [textState, setTextState] = useState<{
    assetId: string | null;
    map: Map<number, string> | null;
    searchFn: ((pagesText: Map<number, string>, query: string, maxResults?: number) => PdfTextMatch[]) | null;
  }>({ assetId: null, map: null, searchFn: null });

  const activeTab = !primaryPdfAssetId && (tab === 'outline' || tab === 'search') ? 'toc' : tab;

  useEffect(() => {
    if (!pdfOutlineOpen || !primaryPdfAssetId) return;
    let cancelled = false;
    void import('../engine/pdfImport')
      .then((m) => m.getPdfOutline(primaryPdfAssetId))
      .then((nodes) => {
        if (!cancelled) {
          setOutlineState({ assetId: primaryPdfAssetId, nodes });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setOutlineState({ assetId: primaryPdfAssetId, nodes: [] });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [pdfOutlineOpen, primaryPdfAssetId]);

  useEffect(() => {
    if (!pdfOutlineOpen || !primaryPdfAssetId || activeTab !== 'search') return;
    let cancelled = false;
    void import('../engine/pdfImport')
      .then(async (m) => {
        const map = await m.extractPdfAllPagesText(primaryPdfAssetId);
        if (!cancelled) {
          setTextState({ assetId: primaryPdfAssetId, map, searchFn: m.searchPdfText });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTextState({ assetId: primaryPdfAssetId, map: new Map(), searchFn: null });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [pdfOutlineOpen, primaryPdfAssetId, activeTab]);

  const loadingOutline = Boolean(primaryPdfAssetId && outlineState.assetId !== primaryPdfAssetId);
  const outline = outlineState.assetId === primaryPdfAssetId ? outlineState.nodes : [];
  const loadingText = Boolean(
    activeTab === 'search' && primaryPdfAssetId && textState.assetId !== primaryPdfAssetId
  );
  const pagesText = textState.assetId === primaryPdfAssetId ? textState.map : null;
  const searchFn = textState.assetId === primaryPdfAssetId ? textState.searchFn : null;

  const matches = useMemo(() => {
    if (!pagesText || !searchFn || !query.trim()) return [];
    return searchFn(pagesText, query, 50);
  }, [pagesText, searchFn, query]);

  const mdHeadings = useMemo(
    () => (activeNb ? extractNotebookHeadings(activeNb.pages) : []),
    [activeNb]
  );
  const bookmarks = useMemo(
    () => (activeNb ? extractNotebookBookmarks(activeNb.pages) : []),
    [activeNb]
  );
  const backlinks = useMemo(
    () => (activeNb ? buildBacklinksIndex(notebooks, activeNb.id) : []),
    [notebooks, activeNb]
  );
  const outgoingLinks = useMemo(
    () => (activeNb ? buildOutgoingLinks(activeNb, notebooks) : []),
    [activeNb, notebooks]
  );

  if (!pdfOutlineOpen || !activeNb) return null;

  const jumpToPageId = (pageId: string) => {
    setActivePage(pageId);
    const el = document.getElementById(`page-${pageId}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const jumpToNotebookPage = (notebookId: string, pageId: string) => {
    if (notebookId !== activeNb.id) {
      selectNotebook(notebookId);
    }
    setActivePage(pageId);
    window.setTimeout(() => {
      document.getElementById(`page-${pageId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const jumpToPdfPage = (pdfPageIndex: number) => {
    const targetPage =
      activeNb.pages.find(
        (p) => p.pdfAssetId === primaryPdfAssetId && p.pdfPageIndex === pdfPageIndex
      ) ?? activeNb.pages[pdfPageIndex - 1];
    if (!targetPage) return;
    jumpToPageId(targetPage.id);
  };

  return (
    <aside className="flex h-full w-72 shrink-0 flex-col border-r border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-zinc-200 px-3 dark:border-zinc-800">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-100">
          <ListBullets size={15} className="text-blue-600" />
          {primaryPdfAssetId
            ? t('pdf.outlineTitle')
            : t('outline.title')}
        </span>
        <button
          type="button"
          onClick={() => setPdfOutlineOpen(false)}
          className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex gap-1 border-b border-zinc-200 p-2 dark:border-zinc-800">
        <button
          type="button"
          onClick={() => setTab('toc')}
          className={`flex-1 rounded-lg py-1.5 text-[11px] font-medium transition-colors ${
            activeTab === 'toc'
              ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
              : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
          }`}
        >
          {t('outline.notesTab')}
        </button>
        {primaryPdfAssetId && (
          <>
            <button
              type="button"
              onClick={() => setTab('outline')}
              className={`flex-1 rounded-lg py-1.5 text-[11px] font-medium transition-colors ${
                activeTab === 'outline'
                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
              }`}
            >
              {t('pdf.outlineTab')}
            </button>
            <button
              type="button"
              onClick={() => setTab('search')}
              className={`flex-1 rounded-lg py-1.5 text-[11px] font-medium transition-colors ${
                activeTab === 'search'
                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
              }`}
            >
              {t('pdf.searchTab')}
            </button>
          </>
        )}
        <button
          type="button"
          data-testid="outline-backlinks-tab"
          onClick={() => setTab('backlinks')}
          className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition-colors ${
            activeTab === 'backlinks'
              ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
              : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
          }`}
        >
          <span>{t('wikilink.backlinksTab')}</span>
          {backlinks.length > 0 && (
            <span className="rounded-full bg-indigo-600 px-1.5 text-[9px] font-bold text-white">
              {backlinks.length}
            </span>
          )}
        </button>
      </div>

      {activeTab === 'backlinks' ? (
        <div
          data-testid="backlinks-panel"
          className="flex-1 overflow-y-auto p-3 space-y-4 inkfolio-scroll"
        >
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
              <LinkSimple size={12} className="text-indigo-500" />
              {t('wikilink.incomingCount', { count: backlinks.length })}
            </div>
            {backlinks.length === 0 ? (
              <p className="text-[11px] text-zinc-400">{t('wikilink.noBacklinks')}</p>
            ) : (
              <div className="space-y-1.5">
                {backlinks.map((bl, idx) => (
                  <button
                    key={`${bl.sourceNotebookId}-${bl.sourcePageId}-${idx}`}
                    type="button"
                    onClick={() => jumpToNotebookPage(bl.sourceNotebookId, bl.sourcePageId)}
                    className="w-full rounded-lg border border-zinc-200/80 p-2 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50/50 dark:border-zinc-800 dark:hover:border-indigo-800 dark:hover:bg-indigo-950/30"
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                      <span className="truncate">{bl.sourceNotebookTitle}</span>
                      <span className="shrink-0 text-[10px] font-normal tabular-nums text-zinc-400">
                        p.{bl.sourcePageIndex + 1}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[11px] text-zinc-600 dark:text-zinc-300">
                      {bl.snippet}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
              <ArrowSquareOut size={12} className="text-blue-500" />
              {t('wikilink.outgoingCount', { count: outgoingLinks.length })}
            </div>
            {outgoingLinks.length === 0 ? (
              <p className="text-[11px] text-zinc-400">{t('wikilink.noOutgoing')}</p>
            ) : (
              <div className="space-y-1">
                {outgoingLinks.map((ol, idx) => (
                  <button
                    key={`${ol.sourcePageId}-${ol.rawLink}-${idx}`}
                    type="button"
                    disabled={!ol.resolved}
                    onClick={() => {
                      if (ol.resolved) {
                        jumpToNotebookPage(ol.resolved.notebook.id, ol.resolved.page.id);
                      }
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-zinc-100 disabled:opacity-55 dark:hover:bg-zinc-800"
                  >
                    <span className="truncate font-medium text-zinc-700 dark:text-zinc-200">
                      {ol.displayLabel}
                    </span>
                    <span className="shrink-0 text-[10px] tabular-nums text-zinc-400">
                      {ol.resolved ? `p.${ol.resolved.pageIndex + 1}` : t('wikilink.unresolved')}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : activeTab === 'toc' ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-4 inkfolio-scroll">
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
              <BookmarkSimple size={12} weight="fill" className="text-amber-500" />
              {t('outline.bookmarksCount', { count: bookmarks.length })}
            </div>
            {bookmarks.length === 0 ? (
              <p className="text-[11px] text-zinc-400">
                {t('outline.noBookmarks')}
              </p>
            ) : (
              <div className="space-y-0.5">
                {bookmarks.map((bm) => (
                  <button
                    key={bm.pageId}
                    type="button"
                    onClick={() => jumpToPageId(bm.pageId)}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                      activePageId === bm.pageId
                        ? 'bg-amber-50 font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                        : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <span className="truncate">
                      {bm.title || t('search.page', { n: bm.pageIndex + 1 })}
                    </span>
                    <span className="shrink-0 text-[10px] tabular-nums text-zinc-400">
                      #{bm.pageIndex + 1}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
              <Hash size={12} className="text-blue-500" />
              {t('outline.headingsCount', { count: mdHeadings.length })}
            </div>
            {mdHeadings.length === 0 ? (
              <p className="text-[11px] text-zinc-400">
                {t('outline.noHeadings')}
              </p>
            ) : (
              <div className="space-y-0.5">
                {mdHeadings.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => jumpToPageId(h.pageId)}
                    style={{ paddingLeft: `${(h.level - 1) * 10 + 8}px` }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg py-1.5 pr-2 text-left text-xs transition-colors ${
                      activePageId === h.pageId
                        ? 'bg-blue-50/70 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
                        : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <span className={`truncate ${h.level === 1 ? 'font-semibold' : ''}`}>
                      {h.text}
                    </span>
                    <span className="shrink-0 text-[10px] tabular-nums text-zinc-400">
                      p.{h.pageIndex + 1}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : activeTab === 'outline' ? (
        <div className="flex-1 overflow-y-auto p-2 inkfolio-scroll">
          {loadingOutline ? (
            <p className="py-6 text-center text-xs text-zinc-400">{t('pdf.outlineLoading')}</p>
          ) : outline.length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-400">{t('pdf.outlineEmpty')}</p>
          ) : (
            <OutlineTree
              key={primaryPdfAssetId}
              nodes={outline}
              depth={0}
              onJumpToPdfPage={jumpToPdfPage}
            />
          )}
        </div>
      ) : (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="border-b border-zinc-200 p-2 dark:border-zinc-800">
            <div className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 dark:border-zinc-700 dark:bg-zinc-800">
              <MagnifyingGlass size={14} className="shrink-0 text-zinc-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('pdf.searchPlaceholder')}
                className="w-full bg-transparent text-xs text-zinc-800 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1 inkfolio-scroll">
            {loadingText ? (
              <p className="py-6 text-center text-xs text-zinc-400">{t('pdf.searchLoading')}</p>
            ) : query.trim() && matches.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-400">{t('pdf.searchEmpty')}</p>
            ) : (
              matches.map((m, idx) => (
                <button
                  key={`${m.pageIndex}-${m.matchIndex}-${idx}`}
                  type="button"
                  onClick={() => jumpToPdfPage(m.pageIndex)}
                  className="w-full rounded-lg border border-zinc-200/70 p-2 text-left hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-800 transition-colors"
                >
                  <div className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                    {t('search.page', { n: m.pageIndex })}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-xs text-zinc-600 dark:text-zinc-300">
                    {m.snippet}
                  </p>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
