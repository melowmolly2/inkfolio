import { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { CaretDown, CaretRight, ListBullets, MagnifyingGlass, X } from '@phosphor-icons/react';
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
  const { pdfOutlineOpen, setPdfOutlineOpen, activeNb, activePageId, setActivePage } = useAppStore(
    useShallow((s) => ({
      pdfOutlineOpen: s.pdfOutlineOpen,
      setPdfOutlineOpen: s.setPdfOutlineOpen,
      activeNb: s.notebooks.find((n) => n.id === s.activeNotebookId) ?? null,
      activePageId: s.activePageId,
      setActivePage: s.setActivePage,
    }))
  );

  const primaryPdfAssetId = useMemo(() => {
    const activePage = activeNb?.pages.find((p) => p.id === activePageId);
    if (activePage?.pdfAssetId) return activePage.pdfAssetId;
    return activeNb?.pages.find((p) => p.pdfAssetId)?.pdfAssetId ?? null;
  }, [activeNb, activePageId]);

  const [tab, setTab] = useState<'outline' | 'search'>('outline');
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
    if (!pdfOutlineOpen || !primaryPdfAssetId || tab !== 'search') return;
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
  }, [pdfOutlineOpen, primaryPdfAssetId, tab]);

  const loadingOutline = Boolean(primaryPdfAssetId && outlineState.assetId !== primaryPdfAssetId);
  const outline = outlineState.assetId === primaryPdfAssetId ? outlineState.nodes : [];
  const loadingText = Boolean(
    tab === 'search' && primaryPdfAssetId && textState.assetId !== primaryPdfAssetId
  );
  const pagesText = textState.assetId === primaryPdfAssetId ? textState.map : null;
  const searchFn = textState.assetId === primaryPdfAssetId ? textState.searchFn : null;

  const matches = useMemo(() => {
    if (!pagesText || !searchFn || !query.trim()) return [];
    return searchFn(pagesText, query, 50);
  }, [pagesText, searchFn, query]);

  if (!pdfOutlineOpen || !primaryPdfAssetId || !activeNb) return null;

  const jumpToPdfPage = (pdfPageIndex: number) => {
    const targetPage =
      activeNb.pages.find(
        (p) => p.pdfAssetId === primaryPdfAssetId && p.pdfPageIndex === pdfPageIndex
      ) ?? activeNb.pages[pdfPageIndex - 1];
    if (!targetPage) return;
    setActivePage(targetPage.id);
    const el = document.getElementById(`page-${targetPage.id}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <aside className="flex h-full w-72 shrink-0 flex-col border-r border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-zinc-200 px-3 dark:border-zinc-800">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-100">
          <ListBullets size={15} className="text-blue-600" />
          {t('pdf.outlineTitle')}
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
          onClick={() => setTab('outline')}
          className={`flex-1 rounded-lg py-1.5 text-xs font-medium transition-colors ${
            tab === 'outline'
              ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
              : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
          }`}
        >
          {t('pdf.outlineTab')}
        </button>
        <button
          type="button"
          onClick={() => setTab('search')}
          className={`flex-1 rounded-lg py-1.5 text-xs font-medium transition-colors ${
            tab === 'search'
              ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
              : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
          }`}
        >
          {t('pdf.searchTab')}
        </button>
      </div>

      {tab === 'outline' ? (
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
