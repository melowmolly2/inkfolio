import { PDFDocument, PDFHexString, PDFName, PDFNumber, type PDFRef } from 'pdf-lib';
import type { Page } from '../types/note';
import { extractNotebookBookmarks, extractNotebookHeadings } from './markdownToc';

export interface PdfOutlineNode {
  title: string;
  pageIndex: number;
  children: PdfOutlineNode[];
}

/**
 * Builds a hierarchical PDF outline tree from page bookmarks and Markdown headings
 * (# .. ####) across a notebook's pages in reading order.
 *
 * - Page bookmarks act as level-1 anchors so subsequent H2..H4 headings nest cleanly beneath them.
 * - If a bookmarked page's first heading is an H1 with the exact same title (case-insensitive),
 *   the duplicate bookmark node is omitted so the chapter appears once.
 */
export function buildNotebookOutlineTree(
  pages: Page[],
  formatFallbackPageTitle: (pageNumber: number) => string = (n) => `Page ${n}`
): PdfOutlineNode[] {
  if (pages.length === 0) return [];

  const bookmarksByPage = new Map<number, string>();
  for (const bm of extractNotebookBookmarks(pages)) {
    bookmarksByPage.set(bm.pageIndex, bm.title || formatFallbackPageTitle(bm.pageIndex + 1));
  }

  const headingsByPage = new Map<number, Array<{ level: 1 | 2 | 3 | 4; text: string }>>();
  for (const h of extractNotebookHeadings(pages)) {
    const list = headingsByPage.get(h.pageIndex);
    if (list) {
      list.push({ level: h.level, text: h.text });
    } else {
      headingsByPage.set(h.pageIndex, [{ level: h.level, text: h.text }]);
    }
  }

  const roots: PdfOutlineNode[] = [];
  const stack: Array<{ level: number; node: PdfOutlineNode }> = [];

  const pushNode = (level: number, title: string, pageIndex: number) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const node: PdfOutlineNode = { title: trimmed, pageIndex, children: [] };
    while (stack.length > 0 && stack[stack.length - 1].level >= level) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].node.children.push(node);
    }
    stack.push({ level, node });
  };

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    const bookmarkTitle = bookmarksByPage.get(pageIndex);
    const pageHeadings = headingsByPage.get(pageIndex) ?? [];

    if (bookmarkTitle) {
      const firstHeading = pageHeadings[0];
      const matchesFirstH1 =
        firstHeading !== undefined &&
        firstHeading.level === 1 &&
        firstHeading.text.trim().toLowerCase() === bookmarkTitle.trim().toLowerCase();

      if (!matchesFirstH1) {
        pushNode(1, bookmarkTitle, pageIndex);
      }
    }

    for (const h of pageHeadings) {
      pushNode(h.level, h.text, pageIndex);
    }
  }

  return roots;
}

/**
 * Attaches a PDF 1.7 /Outlines bookmark tree (Section 12.3.3) to a pdf-lib PDFDocument
 * using UTF-16BE PDFHexString titles so Vietnamese & Unicode text renders accurately
 * in Adobe Acrobat, Chrome, Edge, and macOS Preview.
 *
 * Returns the total number of outline entries attached (0 if nodes or pages are empty).
 */
export function attachPdfOutlines(pdfDoc: PDFDocument, nodes: PdfOutlineNode[]): number {
  const pdfPages = pdfDoc.getPages();
  if (nodes.length === 0 || pdfPages.length === 0) return 0;

  const { context } = pdfDoc;
  const outlinesRef = context.nextRef();

  const buildLevel = (
    items: PdfOutlineNode[],
    parentRef: PDFRef
  ): { firstRef: PDFRef; lastRef: PDFRef; totalCount: number } => {
    const refs = items.map(() => context.nextRef());
    let totalCount = 0;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const ref = refs[i];
      const clampedPageIdx = Math.max(0, Math.min(pdfPages.length - 1, item.pageIndex));
      const targetPage = pdfPages[clampedPageIdx];

      const dict = context.obj({});
      dict.set(PDFName.of('Title'), PDFHexString.fromText(item.title));
      dict.set(PDFName.of('Parent'), parentRef);
      dict.set(PDFName.of('Dest'), context.obj([targetPage.ref, PDFName.of('Fit')]));

      if (i > 0) {
        dict.set(PDFName.of('Prev'), refs[i - 1]);
      }
      if (i < items.length - 1) {
        dict.set(PDFName.of('Next'), refs[i + 1]);
      }

      if (item.children.length > 0) {
        const childResult = buildLevel(item.children, ref);
        dict.set(PDFName.of('First'), childResult.firstRef);
        dict.set(PDFName.of('Last'), childResult.lastRef);
        dict.set(PDFName.of('Count'), PDFNumber.of(childResult.totalCount));
        totalCount += childResult.totalCount;
      }

      context.assign(ref, dict);
      totalCount += 1;
    }

    return {
      firstRef: refs[0],
      lastRef: refs[refs.length - 1],
      totalCount,
    };
  };

  const rootResult = buildLevel(nodes, outlinesRef);
  const outlinesDict = context.obj({
    Type: PDFName.of('Outlines'),
    First: rootResult.firstRef,
    Last: rootResult.lastRef,
    Count: PDFNumber.of(rootResult.totalCount),
  });
  context.assign(outlinesRef, outlinesDict);

  pdfDoc.catalog.set(PDFName.of('Outlines'), outlinesRef);
  pdfDoc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));

  return rootResult.totalCount;
}
