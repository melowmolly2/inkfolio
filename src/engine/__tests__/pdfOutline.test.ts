import { describe, it, expect } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef } from 'pdf-lib';
import type { Notebook, Page } from '../../types/note';
import { attachPdfOutlines, buildNotebookOutlineTree } from '../pdfOutline';
import { buildNotebookPdfBytes } from '../export';

function makePage(id: string, overrides: Partial<Page> = {}): Page {
  return {
    id,
    template: 'blank',
    lineSpacing: 32,
    width: 794,
    height: 1123,
    strokes: [],
    imageBlocks: [],
    textBlocks: [],
    ...overrides,
  };
}

function makeTextBlock(id: string, content: string, y = 40) {
  return {
    id,
    x: 40,
    y,
    width: 400,
    height: 200,
    content,
    fontSize: 16,
    color: '#111111',
    bgColor: 'transparent',
  };
}

function makeNotebook(id: string, title: string, pages: Page[]): Notebook {
  return {
    id,
    title,
    folderId: null,
    tags: [],
    coverColor: '#3b82f6',
    defaultTemplate: 'blank',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: 1,
    updatedAt: 1,
    pages,
  };
}

interface ParsedOutlineItem {
  title: string;
  pageRef: PDFRef | null;
  count: number | null;
  children: ParsedOutlineItem[];
}

function readOutlineLevel(pdfDoc: PDFDocument, firstRef: PDFRef | undefined): ParsedOutlineItem[] {
  const items: ParsedOutlineItem[] = [];
  let curRef: PDFRef | undefined = firstRef;
  const visited = new Set<string>();

  while (curRef) {
    const key = curRef.toString();
    if (visited.has(key)) throw new Error(`Cycle detected in PDF outline at ${key}`);
    visited.add(key);

    const dict = pdfDoc.context.lookup(curRef, PDFDict);
    const titleObj = dict.get(PDFName.of('Title'));
    const title = titleObj instanceof PDFHexString ? titleObj.decodeText() : '';

    const dest = dict.lookupMaybe(PDFName.of('Dest'), PDFArray);
    const destFirst = dest?.get(0);
    const pageRef = destFirst instanceof PDFRef ? destFirst : null;

    const countObj = dict.get(PDFName.of('Count'));
    const count = countObj instanceof PDFNumber ? countObj.asNumber() : null;

    const childFirst = dict.get(PDFName.of('First'));
    const children = childFirst instanceof PDFRef ? readOutlineLevel(pdfDoc, childFirst) : [];

    items.push({ title, pageRef, count, children });

    const next = dict.get(PDFName.of('Next'));
    curRef = next instanceof PDFRef ? next : undefined;
  }

  return items;
}

describe('pdfOutline — buildNotebookOutlineTree', () => {
  it('returns an empty tree when there are no bookmarks or headings', () => {
    const pages = [makePage('p1'), makePage('p2')];
    expect(buildNotebookOutlineTree(pages)).toEqual([]);
  });

  it('nests H1 > H2 > H3 > H4 headings across pages and ignores fenced code blocks', () => {
    const pages = [
      makePage('p1', {
        textBlocks: [
          makeTextBlock(
            'tb1',
            [
              '# Chương 1: Giới thiệu',
              '## 1.1 Động lực',
              '```md',
              '# Not a heading',
              '```',
              '### 1.1.1 Chi tiết',
              '#### Ghi chú nhỏ',
            ].join('\n')
          ),
        ],
      }),
      makePage('p2', {
        textBlocks: [makeTextBlock('tb2', '## 1.2 Tổng quan\n# Chương 2: Kết luận')],
      }),
    ];

    const tree = buildNotebookOutlineTree(pages);
    expect(tree).toEqual([
      {
        title: 'Chương 1: Giới thiệu',
        pageIndex: 0,
        children: [
          {
            title: '1.1 Động lực',
            pageIndex: 0,
            children: [
              {
                title: '1.1.1 Chi tiết',
                pageIndex: 0,
                children: [{ title: 'Ghi chú nhỏ', pageIndex: 0, children: [] }],
              },
            ],
          },
          {
            title: '1.2 Tổng quan',
            pageIndex: 1,
            children: [],
          },
        ],
      },
      {
        title: 'Chương 2: Kết luận',
        pageIndex: 1,
        children: [],
      },
    ]);
  });

  it('combines page bookmarks with headings, uses fallback page titles, and deduplicates matching H1', () => {
    const pages = [
      makePage('p1', {
        bookmarked: true,
        bookmarkTitle: 'Chương 1',
        textBlocks: [makeTextBlock('tb1', '# chương 1\n## Mục 1.1')],
      }),
      makePage('p2', {
        bookmarked: true,
        bookmarkTitle: '',
        textBlocks: [makeTextBlock('tb2', '## Mục 2.1')],
      }),
      makePage('p3', {
        bookmarked: true,
        bookmarkTitle: 'Tài liệu tham khảo',
      }),
    ];

    const tree = buildNotebookOutlineTree(pages);
    expect(tree).toEqual([
      {
        title: 'chương 1',
        pageIndex: 0,
        children: [{ title: 'Mục 1.1', pageIndex: 0, children: [] }],
      },
      {
        title: 'Page 2',
        pageIndex: 1,
        children: [{ title: 'Mục 2.1', pageIndex: 1, children: [] }],
      },
      {
        title: 'Tài liệu tham khảo',
        pageIndex: 2,
        children: [],
      },
    ]);
  });
});

describe('pdfOutline — attachPdfOutlines & PDF serialization', () => {
  it('embeds valid /Outlines and /PageMode /UseOutlines with UTF-16BE Vietnamese titles', async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([595, 842]);
    pdfDoc.addPage([595, 842]);

    const pages = [
      makePage('p1', {
        bookmarked: true,
        bookmarkTitle: 'Bìa & Mục lục',
        textBlocks: [makeTextBlock('tb1', '## Mở đầu\n### Phạm vi')],
      }),
      makePage('p2', {
        textBlocks: [makeTextBlock('tb2', '# Định lý cơ bản')],
      }),
    ];

    const tree = buildNotebookOutlineTree(pages);
    const attachedCount = attachPdfOutlines(pdfDoc, tree);
    expect(attachedCount).toBe(4);

    const bytes = await pdfDoc.save();
    const reloaded = await PDFDocument.load(bytes);

    expect(reloaded.catalog.get(PDFName.of('PageMode'))).toEqual(PDFName.of('UseOutlines'));
    const outlinesDict = reloaded.catalog.lookup(PDFName.of('Outlines'), PDFDict);
    expect((outlinesDict.get(PDFName.of('Count')) as PDFNumber).asNumber()).toBe(4);

    const parsed = readOutlineLevel(reloaded, outlinesDict.get(PDFName.of('First')) as PDFRef);
    const reloadedPages = reloaded.getPages();

    expect(parsed).toEqual([
      {
        title: 'Bìa & Mục lục',
        pageRef: reloadedPages[0].ref,
        count: 2,
        children: [
          {
            title: 'Mở đầu',
            pageRef: reloadedPages[0].ref,
            count: 1,
            children: [
              {
                title: 'Phạm vi',
                pageRef: reloadedPages[0].ref,
                count: null,
                children: [],
              },
            ],
          },
        ],
      },
      {
        title: 'Định lý cơ bản',
        pageRef: reloadedPages[1].ref,
        count: null,
        children: [],
      },
    ]);
  });

  it('embeds outlines and PDF metadata end-to-end in buildNotebookPdfBytes', async () => {
    const notebook = makeNotebook('nb-outline-test', 'Giải tích 2 — Ôn thi', [
      makePage('p1', {
        bookmarked: true,
        bookmarkTitle: 'Trang 1: Tích phân bội',
      }),
      makePage('p2', {
        bookmarked: true,
        bookmarkTitle: 'Trang 2: Chuỗi số',
      }),
    ]);

    const bytes = await buildNotebookPdfBytes(notebook, 'light');
    const reloaded = await PDFDocument.load(bytes);

    expect(reloaded.getTitle()).toBe('Giải tích 2 — Ôn thi');
    expect(reloaded.getCreator()).toBe('InkFolio');
    expect(reloaded.catalog.get(PDFName.of('PageMode'))).toEqual(PDFName.of('UseOutlines'));

    const outlinesDict = reloaded.catalog.lookup(PDFName.of('Outlines'), PDFDict);
    expect((outlinesDict.get(PDFName.of('Count')) as PDFNumber).asNumber()).toBe(2);

    const parsed = readOutlineLevel(reloaded, outlinesDict.get(PDFName.of('First')) as PDFRef);
    const reloadedPages = reloaded.getPages();
    expect(parsed.map((item) => item.title)).toEqual([
      'Trang 1: Tích phân bội',
      'Trang 2: Chuỗi số',
    ]);
    expect(parsed[0].pageRef).toEqual(reloadedPages[0].ref);
    expect(parsed[1].pageRef).toEqual(reloadedPages[1].ref);
  });

  it('omits /Outlines and /PageMode when notebook has no bookmarks or headings', async () => {
    const notebook = makeNotebook('nb-empty-outline', 'Blank Notes', [makePage('p1')]);

    const bytes = await buildNotebookPdfBytes(notebook, 'light');
    const reloaded = await PDFDocument.load(bytes);

    expect(reloaded.catalog.get(PDFName.of('Outlines'))).toBeUndefined();
    expect(reloaded.catalog.get(PDFName.of('PageMode'))).toBeUndefined();
  });
});
