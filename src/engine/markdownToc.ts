import type { Page } from '../types/note';

export interface MarkdownHeadingItem {
  id: string;
  pageId: string;
  pageIndex: number;
  textBlockId: string;
  level: 1 | 2 | 3 | 4;
  text: string;
}

export interface PageBookmarkItem {
  pageId: string;
  pageIndex: number;
  title: string;
}

/**
 * Extracts Markdown headings (# .. ####) from all TextBlocks across a notebook's pages,
 * ignoring headings inside fenced code blocks (```...```).
 */
export function extractNotebookHeadings(pages: Page[]): MarkdownHeadingItem[] {
  const results: MarkdownHeadingItem[] = [];
  pages.forEach((page, pageIndex) => {
    const sortedBlocks = [...page.textBlocks].sort((a, b) => a.y - b.y || a.x - b.x);
    for (const block of sortedBlocks) {
      if (!block.content) continue;
      const lines = block.content.split(/\r?\n/);
      let fenceChar: '`' | '~' | null = null;
      let fenceLen = 0;
      lines.forEach((rawLine, lineIdx) => {
        const trimmed = rawLine.trim();
        const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
        if (fenceMatch) {
          const ch = fenceMatch[1][0] as '`' | '~';
          const len = fenceMatch[1].length;
          if (!fenceChar) {
            fenceChar = ch;
            fenceLen = len;
            return;
          }
          if (ch === fenceChar && len >= fenceLen && trimmed.slice(len).trim() === '') {
            fenceChar = null;
            fenceLen = 0;
            return;
          }
        }
        if (fenceChar) return;
        const m = /^(#{1,4})\s+(.+?)(?:\s+#+)?\s*$/.exec(trimmed);
        if (!m) return;
        const level = m[1].length as 1 | 2 | 3 | 4;
        const cleanText = m[2]
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
          .replace(/==(.+?)==/g, '$1')
          .replace(/`([^`]+)`/g, '$1')
          .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
          .replace(/(^|[^\w])([*_])(?=\S)(.+?)(?<=\S)\2(?=$|[^\w])/g, '$1$3')
          .replace(/~~(.+?)~~/g, '$1')
          .trim();
        if (!cleanText) return;
        results.push({
          id: `${page.id}-${block.id}-${lineIdx}`,
          pageId: page.id,
          pageIndex,
          textBlockId: block.id,
          level,
          text: cleanText,
        });
      });
    }
  });
  return results;
}

export function extractNotebookBookmarks(pages: Page[]): PageBookmarkItem[] {
  const results: PageBookmarkItem[] = [];
  pages.forEach((page, pageIndex) => {
    if (!page.bookmarked) return;
    results.push({
      pageId: page.id,
      pageIndex,
      title: page.bookmarkTitle?.trim() || '',
    });
  });
  return results;
}
