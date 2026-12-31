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
      let inFence = false;
      lines.forEach((rawLine, lineIdx) => {
        const trimmed = rawLine.trim();
        if (trimmed.startsWith('```')) {
          inFence = !inFence;
          return;
        }
        if (inFence) return;
        const m = /^(#{1,4})\s+(.+?)\s*#*$/.exec(trimmed);
        if (!m) return;
        const level = m[1].length as 1 | 2 | 3 | 4;
        const cleanText = m[2]
          .replace(/[*_~`]+/g, '')
          .replace(/==(.+?)==/g, '$1')
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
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
