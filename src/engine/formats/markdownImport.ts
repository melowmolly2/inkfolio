import type { Notebook, Page, TextBlock } from '../../types/note';
import { PAGE_DIMENSIONS } from '../../types/note';

interface MdChunk {
  content: string;
  isCode: boolean;
}

function splitMarkdownChunks(mdText: string): MdChunk[] {
  const lines = mdText.replace(/\r\n/g, '\n').split('\n');
  const chunks: MdChunk[] = [];
  let buf: string[] = [];
  let inCodeFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let inMathBlock = false;

  const flush = (isCode: boolean) => {
    const normalized = isCode
      ? buf
      : buf.map((ln) =>
          ln
            // Prevent 4+ spaces inside a blockquote (e.g. `>     Trên [0, pi/2]...`) from
            // being parsed as an indented `<pre><code>` block when split after `$$`.
            .replace(/^>\s{4,}(?![-*+]\s|\d+\.\s)/, '> ')
            .replace(/^\t+/, '  ')
            .replace(/^ {4,}(?![-*+]\s|\d+\.\s)/, '  ')
        );
    const joined = normalized.join('\n').trim();
    buf = [];
    if (joined) {
      chunks.push({ content: joined, isCode });
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();

    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      if (!inCodeFence) {
        flush(false);
        inCodeFence = true;
        fenceChar = fenceMatch[1][0];
        fenceLen = fenceMatch[1].length;
        buf.push(line);
        continue;
      }
      if (
        fenceMatch[1][0] === fenceChar &&
        fenceMatch[1].length >= fenceLen &&
        trimmed.slice(fenceMatch[1].length).trim() === ''
      ) {
        buf.push(line);
        inCodeFence = false;
        fenceChar = '';
        fenceLen = 0;
        flush(true);
        continue;
      }
    }

    if (inCodeFence) {
      buf.push(line);
      continue;
    }

    if (inMathBlock) {
      buf.push(line);
      if (trimmed === '$$' || trimmed.endsWith('$$')) {
        inMathBlock = false;
        flush(false);
      }
      continue;
    }

    if (trimmed === '$$' || (trimmed.startsWith('$$') && !trimmed.endsWith('$$'))) {
      flush(false);
      inMathBlock = true;
      buf.push(line);
      continue;
    }

    if (/^#{1,6}\s+/.test(trimmed)) {
      flush(false);
      chunks.push({ content: line, isCode: false });
      continue;
    }

    if (trimmed === '') {
      flush(false);
      continue;
    }

    buf.push(line);
  }

  flush(inCodeFence);
  return chunks;
}

function estimateChunkHeight(chunk: MdChunk): number {
  const lines = chunk.content.split('\n');
  let wrappedLines = 0;
  for (const ln of lines) {
    wrappedLines += Math.max(1, Math.ceil(ln.length / 72));
  }
  const linePx = chunk.isCode ? 21 : /^#{1,3}\s+/.test(chunk.content) ? 30 : 24;
  return Math.max(44, Math.min(720, wrappedLines * linePx + 20));
}

/**
 * Import a `.md` / `.markdown` note into paginated InkFolio `TextBlock` pages.
 */
export function importMarkdownString(mdText: string, fileName = 'note.md'): Notebook {
  const chunks = splitMarkdownChunks(mdText);
  let headingLine: string | undefined;
  for (const chunk of chunks) {
    if (chunk.isCode) continue;
    const match = chunk.content.match(/^#\s+(.+)$/m);
    if (match?.[1]?.trim()) {
      headingLine = match[1].trim();
      break;
    }
  }
  const title = headingLine || fileName.replace(/\.(md|markdown)$/i, '') || 'Ghi chú Markdown';

  const pageW = PAGE_DIMENSIONS.a4.width;
  const pageH = PAGE_DIMENSIONS.a4.height;
  const marginX = 48;
  const contentW = pageW - marginX * 2;
  const topStart = 44;
  const maxY = pageH - 44;

  const pages: Page[] = [];
  let currentBlocks: TextBlock[] = [];
  let cursorY = topStart;

  const pushPage = () => {
    pages.push({
      id: `page-${crypto.randomUUID()}`,
      width: pageW,
      height: pageH,
      template: 'ruled',
      lineSpacing: 32,
      strokes: [],
      textBlocks: currentBlocks,
      imageBlocks: [],
    });
    currentBlocks = [];
    cursorY = topStart;
  };

  for (const chunk of chunks) {
    const h = estimateChunkHeight(chunk);
    if (cursorY + h > maxY && currentBlocks.length > 0) {
      pushPage();
    }

    currentBlocks.push({
      id: `md-${crypto.randomUUID()}`,
      x: marginX,
      y: cursorY,
      width: contentW,
      height: h,
      content: chunk.content,
      fontSize: chunk.isCode ? 13 : /^#\s+/.test(chunk.content) ? 20 : 15,
      fontFamily: chunk.isCode ? 'mono' : 'sans',
      color: '#18181b',
      bgColor: 'transparent',
    });

    cursorY += h + 14;
  }

  if (currentBlocks.length > 0 || pages.length === 0) {
    pushPage();
  }

  const now = Date.now();
  return {
    id: `nb-${crypto.randomUUID()}`,
    title,
    folderId: null,
    tags: ['markdown'],
    coverColor: '#2563eb',
    defaultTemplate: 'ruled',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: now,
    updatedAt: now,
    pages,
  };
}
