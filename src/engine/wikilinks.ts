import type { Notebook, Page } from '../types/note';
import { notebookBaseName } from '../storage/localSync';

export interface ParsedWikilink {
  raw: string;
  targetNotebook: string;
  targetPage?: string;
  alias?: string;
  start: number;
  end: number;
}

export interface ResolvedWikilinkTarget {
  notebook: Notebook;
  page: Page;
  pageIndex: number;
}

export interface BacklinkEntry {
  sourceNotebookId: string;
  sourceNotebookTitle: string;
  sourcePageId: string;
  sourcePageIndex: number;
  targetPageIndex?: number;
  snippet: string;
  rawLink: string;
}

export interface OutgoingLinkEntry {
  sourcePageId: string;
  sourcePageIndex: number;
  rawLink: string;
  displayLabel: string;
  targetNotebookName: string;
  targetPageLabel?: string;
  resolved: ResolvedWikilinkTarget | null;
}

export interface WikilinkTriggerMatch {
  from: number;
  to: number;
  query: string;
  notebookQuery: string;
  pageQuery?: string;
  hasHash: boolean;
}

export interface WikilinkSuggestion {
  id: string;
  label: string;
  sublabel?: string;
  insertText: string;
}

function normalizeLookupKey(input: string): string {
  return input
    .trim()
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * Strips fenced code blocks and inline code spans while preserving string length
 * (replacing characters with spaces) so wikilink offsets stay exact.
 */
function maskCodeForWikilinks(raw: string): string {
  let out = raw.replace(/(^|\n)(```|~~~)[\s\S]*?\n\2[ \t]*(?=\n|$)/g, (m) =>
    m.replace(/[^\n]/g, ' ')
  );
  out = out.replace(/(`+)([^\n`]+?)\1/g, (m) => ' '.repeat(m.length));
  return out;
}

export function parseWikilinkInner(inner: string): {
  targetNotebook: string;
  targetPage?: string;
  alias?: string;
} | null {
  const pipeIdx = inner.indexOf('|');
  const targetPart = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
  const alias = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() || undefined : undefined;
  if (!targetPart) return null;

  const hashIdx = targetPart.indexOf('#');
  const targetNotebook = (hashIdx >= 0 ? targetPart.slice(0, hashIdx) : targetPart).trim();
  const targetPage = hashIdx >= 0 ? targetPart.slice(hashIdx + 1).trim() || undefined : undefined;
  if (!targetNotebook && !targetPage) return null;

  return { targetNotebook, targetPage, alias };
}

export function extractWikilinks(markdown: string): ParsedWikilink[] {
  if (!markdown || !markdown.includes('[[')) return [];
  const masked = maskCodeForWikilinks(markdown);
  const re = /\[\[([^[\]\n]+?)\]\]/g;
  const results: ParsedWikilink[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked)) !== null) {
    // Skip Obsidian embeds like ![[attachments/foo.svg]]
    if (m.index > 0 && markdown[m.index - 1] === '!') continue;
    const rawInner = markdown.slice(m.index + 2, m.index + m[0].length - 2);
    const parsed = parseWikilinkInner(rawInner);
    if (!parsed) continue;
    results.push({
      raw: markdown.slice(m.index, m.index + m[0].length),
      targetNotebook: parsed.targetNotebook,
      targetPage: parsed.targetPage,
      alias: parsed.alias,
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  return results;
}

function resolvePageInNotebook(nb: Notebook, pageQuery?: string): { page: Page; pageIndex: number } | null {
  if (nb.pages.length === 0) return null;
  if (!pageQuery || !pageQuery.trim()) {
    return { page: nb.pages[0], pageIndex: 0 };
  }
  const clean = pageQuery.trim();
  // Match "Trang 3", "Page 3", "p.3", "p3", or plain "3"
  const numMatch = /^(?:trang|page|p\.?)?\s*(\d+)(?:\s*[—-].*)?$/i.exec(clean);
  if (numMatch) {
    const idx = Number.parseInt(numMatch[1], 10) - 1;
    if (idx >= 0 && idx < nb.pages.length) {
      return { page: nb.pages[idx], pageIndex: idx };
    }
  }
  const normQ = normalizeLookupKey(clean);
  // Match bookmark title
  for (let i = 0; i < nb.pages.length; i++) {
    const bm = nb.pages[i].bookmarkTitle;
    if (bm && normalizeLookupKey(bm).includes(normQ)) {
      return { page: nb.pages[i], pageIndex: i };
    }
  }
  // Match Markdown heading in text blocks
  for (let i = 0; i < nb.pages.length; i++) {
    for (const tb of nb.pages[i].textBlocks) {
      const headingRe = /^#{1,6}\s+(.+)$/gm;
      let hm: RegExpExecArray | null;
      while ((hm = headingRe.exec(tb.content)) !== null) {
        if (normalizeLookupKey(hm[1]).includes(normQ)) {
          return { page: nb.pages[i], pageIndex: i };
        }
      }
    }
  }
  return { page: nb.pages[0], pageIndex: 0 };
}

export function resolveWikilinkTarget(
  link: Pick<ParsedWikilink, 'targetNotebook' | 'targetPage'>,
  notebooks: Notebook[],
  currentNotebookId?: string | null
): ResolvedWikilinkTarget | null {
  const activeNotebooks = notebooks.filter((n) => !n.trashedAt);
  let targetNb: Notebook | undefined;

  if (!link.targetNotebook && currentNotebookId) {
    targetNb = activeNotebooks.find((n) => n.id === currentNotebookId);
  } else if (link.targetNotebook) {
    const rawLower = link.targetNotebook.trim().toLowerCase();
    const normTarget = normalizeLookupKey(link.targetNotebook);
    targetNb =
      activeNotebooks.find((n) => n.title.trim().toLowerCase() === rawLower) ??
      activeNotebooks.find((n) => normalizeLookupKey(n.title) === normTarget) ??
      activeNotebooks.find((n) => notebookBaseName(n).toLowerCase() === rawLower);
  }

  if (!targetNb) return null;
  const resolvedPage = resolvePageInNotebook(targetNb, link.targetPage);
  if (!resolvedPage) return null;
  return {
    notebook: targetNb,
    page: resolvedPage.page,
    pageIndex: resolvedPage.pageIndex,
  };
}

function buildContextSnippet(content: string, start: number, end: number): string {
  const radius = 48;
  const from = Math.max(0, start - radius);
  const to = Math.min(content.length, end + radius);
  const prefix = from > 0 ? '…' : '';
  const suffix = to < content.length ? '…' : '';
  return `${prefix}${content.slice(from, to).replace(/\s+/g, ' ').trim()}${suffix}`;
}

export function buildBacklinksIndex(
  notebooks: Notebook[],
  targetNotebookId: string
): BacklinkEntry[] {
  const activeNotebooks = notebooks.filter((n) => !n.trashedAt);
  const results: BacklinkEntry[] = [];

  for (const nb of activeNotebooks) {
    for (let pageIndex = 0; pageIndex < nb.pages.length; pageIndex++) {
      const page = nb.pages[pageIndex];
      for (const tb of page.textBlocks) {
        if (!tb.content || !tb.content.includes('[[')) continue;
        const links = extractWikilinks(tb.content);
        for (const link of links) {
          const resolved = resolveWikilinkTarget(link, activeNotebooks, nb.id);
          if (!resolved || resolved.notebook.id !== targetNotebookId) continue;
          // Exclude self-links to the exact same page
          if (nb.id === targetNotebookId && page.id === resolved.page.id) continue;
          results.push({
            sourceNotebookId: nb.id,
            sourceNotebookTitle: nb.title,
            sourcePageId: page.id,
            sourcePageIndex: pageIndex,
            targetPageIndex: link.targetPage ? resolved.pageIndex : undefined,
            snippet: buildContextSnippet(tb.content, link.start, link.end),
            rawLink: link.raw,
          });
        }
      }
    }
  }

  return results;
}

export function buildOutgoingLinks(
  notebook: Notebook,
  allNotebooks: Notebook[]
): OutgoingLinkEntry[] {
  const activeNotebooks = allNotebooks.filter((n) => !n.trashedAt);
  const out: OutgoingLinkEntry[] = [];
  const seen = new Set<string>();

  for (let pageIndex = 0; pageIndex < notebook.pages.length; pageIndex++) {
    const page = notebook.pages[pageIndex];
    for (const tb of page.textBlocks) {
      if (!tb.content || !tb.content.includes('[[')) continue;
      for (const link of extractWikilinks(tb.content)) {
        const dedupeKey = `${page.id}:${link.raw}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        const resolved = resolveWikilinkTarget(link, activeNotebooks, notebook.id);
        const displayLabel =
          link.alias ??
          (link.targetPage
            ? `${link.targetNotebook || notebook.title} › ${link.targetPage}`
            : link.targetNotebook);
        out.push({
          sourcePageId: page.id,
          sourcePageIndex: pageIndex,
          rawLink: link.raw,
          displayLabel,
          targetNotebookName: link.targetNotebook || notebook.title,
          targetPageLabel: link.targetPage,
          resolved,
        });
      }
    }
  }
  return out;
}

export function detectWikilinkTrigger(
  lineText: string,
  lineFrom: number,
  cursorPos: number
): WikilinkTriggerMatch | null {
  const relCursor = cursorPos - lineFrom;
  if (relCursor < 2 || relCursor > lineText.length) return null;
  const before = lineText.slice(0, relCursor);
  const openIdx = before.lastIndexOf('[[');
  if (openIdx < 0) return null;
  // Ignore embed syntax ![[
  if (openIdx > 0 && before[openIdx - 1] === '!') return null;
  const afterOpen = before.slice(openIdx + 2);
  // Already closed or pipe alias started -> stop suggesting target
  if (afterOpen.includes(']]') || afterOpen.includes('[') || afterOpen.includes('|')) {
    return null;
  }

  const hashIdx = afterOpen.indexOf('#');
  const hasHash = hashIdx >= 0;
  const notebookQuery = hasHash ? afterOpen.slice(0, hashIdx) : afterOpen;
  const pageQuery = hasHash ? afterOpen.slice(hashIdx + 1) : undefined;

  return {
    from: lineFrom + openIdx,
    to: cursorPos,
    query: afterOpen,
    notebookQuery,
    pageQuery,
    hasHash,
  };
}

export function buildWikilinkSuggestions(
  match: WikilinkTriggerMatch,
  notebooks: Notebook[],
  currentNotebookId?: string | null,
  pageWord = 'Trang'
): WikilinkSuggestion[] {
  const activeNotebooks = notebooks.filter((n) => !n.trashedAt);

  if (match.hasHash) {
    const targetNb = match.notebookQuery.trim()
      ? activeNotebooks.find(
          (n) => normalizeLookupKey(n.title) === normalizeLookupKey(match.notebookQuery)
        ) ??
        activeNotebooks.find((n) =>
          normalizeLookupKey(n.title).includes(normalizeLookupKey(match.notebookQuery))
        )
      : activeNotebooks.find((n) => n.id === currentNotebookId);

    if (!targetNb) return [];
    const normPageQ = normalizeLookupKey(match.pageQuery ?? '');
    const suggestions: WikilinkSuggestion[] = [];
    for (let i = 0; i < targetNb.pages.length; i++) {
      const p = targetNb.pages[i];
      const baseLabel = `${pageWord} ${i + 1}`;
      const fullLabel = p.bookmarkTitle ? `${baseLabel} — ${p.bookmarkTitle}` : baseLabel;
      if (normPageQ && !normalizeLookupKey(fullLabel).includes(normPageQ)) continue;
      const targetPart = p.bookmarkTitle ? p.bookmarkTitle : baseLabel;
      const prefix = match.notebookQuery.trim() ? targetNb.title : '';
      suggestions.push({
        id: `${targetNb.id}:${p.id}`,
        label: fullLabel,
        sublabel: targetNb.title,
        insertText: `[[${prefix}#${targetPart}]]`,
      });
      if (suggestions.length >= 10) break;
    }
    return suggestions;
  }

  const normNbQ = normalizeLookupKey(match.notebookQuery);
  const filtered = activeNotebooks.filter((n) =>
    normNbQ ? normalizeLookupKey(n.title).includes(normNbQ) : true
  );
  return filtered.slice(0, 10).map((n) => ({
    id: n.id,
    label: n.title,
    sublabel: `${n.pages.length} ${pageWord.toLowerCase()}`,
    insertText: `[[${n.title}]]`,
  }));
}
