import type { Notebook, Page, TextBlock } from '../types/note';

export interface ParsedObsidianPageSection {
  pageNumber: number;
  bookmarkTitle?: string;
  markdownBody: string;
}

export interface ParsedObsidianMarkdown {
  inkfolioId?: string;
  title?: string;
  tags?: string[];
  pages: ParsedObsidianPageSection[];
}

const SVG_EMBED_RE = /^!\[\[attachments\/[^\]]+\.svg\]\]\s*$/i;
const PLACEHOLDER_LINE_RE =
  /^_\((?:Trang viết tay|Handwritten page)\s*[—-]\s*\d+\s*(?:nét vẽ|strokes?)\)_$/i;

function unquoteYamlString(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
  return trimmed;
}

function parseYamlTags(raw: string): string[] | undefined {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return undefined;
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  return inner
    .split(',')
    .map((part) => unquoteYamlString(part))
    .map((t) => t.trim())
    .filter(Boolean);
}

/**
 * Parses an Obsidian Markdown file exported by InkFolio (YAML frontmatter + `## Trang N` / `## Page N` sections)
 * so edits made inside Obsidian can be safely merged back into InkFolio without touching handwritten strokes.
 */
export function parseObsidianMarkdownToPages(mdContent: string): ParsedObsidianMarkdown {
  const normalized = mdContent.replace(/\r\n?/g, '\n');
  let body = normalized;
  let inkfolioId: string | undefined;
  let title: string | undefined;
  let tags: string[] | undefined;

  if (normalized.startsWith('---\n')) {
    const endIdx = normalized.indexOf('\n---\n', 4);
    if (endIdx > 0) {
      const fm = normalized.slice(4, endIdx);
      body = normalized.slice(endIdx + 5);
      for (const line of fm.split('\n')) {
        const colonIdx = line.indexOf(':');
        if (colonIdx <= 0) continue;
        const key = line.slice(0, colonIdx).trim().toLowerCase();
        const val = line.slice(colonIdx + 1).trim();
        if (key === 'inkfolio_id') {
          const parsed = unquoteYamlString(val).trim();
          if (parsed) inkfolioId = parsed;
        } else if (key === 'title') {
          const parsed = unquoteYamlString(val).trim();
          if (parsed) title = parsed;
        } else if (key === 'tags') {
          tags = parseYamlTags(val);
        }
      }
    }
  }

  const lines = body.split('\n');
  const pageHeadingRe = /^##\s+(?:Trang|Page)\s+(\d+)(?:\s*[—-]\s*(.+))?$/i;
  const sections: Array<{
    pageNumber: number;
    bookmarkTitle?: string;
    rawLines: string[];
  }> = [];

  let current: (typeof sections)[number] | null = null;
  for (const line of lines) {
    const hm = pageHeadingRe.exec(line.trim());
    if (hm) {
      current = {
        pageNumber: Number.parseInt(hm[1], 10),
        bookmarkTitle: hm[2]?.trim() || undefined,
        rawLines: [],
      };
      sections.push(current);
      continue;
    }
    if (current) {
      current.rawLines.push(line);
    }
  }

  const pages: ParsedObsidianPageSection[] = sections.map((sec) => {
    const cleaned = sec.rawLines.filter((line) => {
      const t = line.trim();
      if (SVG_EMBED_RE.test(t)) return false;
      if (PLACEHOLDER_LINE_RE.test(t)) return false;
      return true;
    });
    return {
      pageNumber: sec.pageNumber,
      bookmarkTitle: sec.bookmarkTitle,
      markdownBody: cleaned.join('\n').trim(),
    };
  });

  return { inkfolioId, title, tags, pages };
}

function makeDefaultObsidianTextBlock(page: Page, content: string): TextBlock {
  return {
    id: `tb-obs-${crypto.randomUUID()}`,
    x: 48,
    y: 48,
    width: Math.max(320, Math.min(page.width - 96, 680)),
    height: Math.max(96, Math.min(page.height - 96, 180)),
    content,
    fontSize: 15,
    color: '#18181b',
    bgColor: 'transparent',
  };
}

/**
 * Merges Obsidian Markdown edits back into an InkFolio Notebook while preserving
 * all handwritten strokes, PDFs, images, audio recordings, and tape blocks.
 */
export function mergeObsidianMarkdownIntoNotebook(
  notebook: Notebook,
  mdContent: string,
  modifiedAt = Date.now()
): { notebook: Notebook; changed: boolean } {
  const parsed = parseObsidianMarkdownToPages(mdContent);
  let changed = false;

  const nextTitle =
    parsed.title && parsed.title !== notebook.title ? parsed.title : notebook.title;
  if (nextTitle !== notebook.title) changed = true;

  let nextTags = notebook.tags;
  if (parsed.tags) {
    const sameTags =
      parsed.tags.length === notebook.tags.length &&
      parsed.tags.every((tag, idx) => tag === notebook.tags[idx]);
    if (!sameTags) {
      nextTags = parsed.tags;
      changed = true;
    }
  }

  const nextPages: Page[] = notebook.pages.map((p) => ({
    ...p,
    textBlocks: [...p.textBlocks],
  }));

  for (const sec of parsed.pages) {
    const idx = sec.pageNumber - 1;
    if (idx < 0) continue;

    while (nextPages.length <= idx) {
      const refPage = nextPages[nextPages.length - 1] ?? notebook.pages[0];
      nextPages.push({
        id: `page-${crypto.randomUUID()}`,
        width: refPage?.width ?? 794,
        height: refPage?.height ?? 1123,
        template: notebook.defaultTemplate ?? 'ruled',
        lineSpacing: notebook.defaultLineSpacing ?? 32,
        strokes: [],
        textBlocks: [],
        imageBlocks: [],
      });
      changed = true;
    }

    const page = nextPages[idx];
    if (sec.bookmarkTitle !== undefined && sec.bookmarkTitle !== page.bookmarkTitle) {
      page.bookmarkTitle = sec.bookmarkTitle;
      page.bookmarked = true;
      changed = true;
    }

    const sortedBlocks = [...page.textBlocks].sort((a, b) => a.y - b.y || a.x - b.x);
    const existingCombined = sortedBlocks
      .map((b) => b.content.trim())
      .filter(Boolean)
      .join('\n\n')
      .trim();

    if (sec.markdownBody !== existingCombined) {
      if (!sec.markdownBody) {
        if (page.textBlocks.length > 0) {
          page.textBlocks = [];
          changed = true;
        }
      } else if (sortedBlocks.length === 1) {
        const only = sortedBlocks[0];
        page.textBlocks = [{ ...only, content: sec.markdownBody }];
        changed = true;
      } else if (sortedBlocks.length > 1) {
        // Keep primary block's position/style and consolidate edited Markdown cleanly
        const primary = sortedBlocks[0];
        page.textBlocks = [{ ...primary, content: sec.markdownBody }];
        changed = true;
      } else {
        page.textBlocks = [makeDefaultObsidianTextBlock(page, sec.markdownBody)];
        changed = true;
      }
    }
  }

  if (!changed) {
    return { notebook, changed: false };
  }

  return {
    changed: true,
    notebook: {
      ...notebook,
      title: nextTitle,
      tags: nextTags,
      pages: nextPages,
      updatedAt: Math.max(notebook.updatedAt + 1, modifiedAt),
    },
  };
}
