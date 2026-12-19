import { describe, expect, it } from 'vitest';
import { buildPageSvgString } from '../export';
import { selectByLasso } from '../gestures';
import { createStampStrokes, type StampKind } from '../stamps';
import {
  hasDivergedNotebookContent,
  notebookToObsidianMarkdown,
} from '../../storage/localSync';
import { PAGE_DIMENSIONS, type Notebook, type Page } from '../../types/note';

function makePage(overrides: Partial<Page> = {}): Page {
  return {
    id: 'page-1',
    template: 'grid',
    lineSpacing: 28,
    width: 794,
    height: 1123,
    strokes: [],
    textBlocks: [],
    imageBlocks: [],
    ...overrides,
  };
}

describe('Expanded CS & Math Stamps', () => {
  const newStamps: StampKind[] = [
    'matrix-3x3',
    'binary-tree',
    'flowchart',
    'parabola',
    'sine-wave',
  ];

  for (const kind of newStamps) {
    it(`generates valid strokes with finite bboxes for "${kind}"`, () => {
      const strokes = createStampStrokes(kind, 400, 400, '#1e40af');
      expect(strokes.length).toBeGreaterThanOrEqual(3);
      for (const s of strokes) {
        expect(s.points.length).toBeGreaterThanOrEqual(2);
        expect(Number.isFinite(s.bbox.minX)).toBe(true);
        expect(Number.isFinite(s.bbox.maxY)).toBe(true);
      }
    });
  }
});

describe('Locked Image Lasso Protection', () => {
  it('skips locked background images during lasso selection while still selecting unlocked images', () => {
    const page = makePage({
      imageBlocks: [
        { id: 'img-locked', assetId: 'a1', x: 100, y: 100, width: 100, height: 100, locked: true },
        { id: 'img-free', assetId: 'a2', x: 120, y: 120, width: 100, height: 100, locked: false },
      ],
    });
    const polygon = [
      { x: 50, y: 50, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
      { x: 300, y: 50, pressure: 0.5, tiltX: 0, tiltY: 0, t: 10 },
      { x: 300, y: 300, pressure: 0.5, tiltX: 0, tiltY: 0, t: 20 },
      { x: 50, y: 300, pressure: 0.5, tiltX: 0, tiltY: 0, t: 30 },
    ];
    const sel = selectByLasso(polygon, page);
    expect(sel).not.toBeNull();
    expect(sel?.imageIds).toEqual(['img-free']);
  });
});

describe('Obsidian Rich SVG Sync & Named Bookmarks', () => {
  it('embeds SVG page links and named bookmark headings in Obsidian Markdown', () => {
    const strokes = createStampStrokes('parabola', 300, 300);
    const nb: Notebook = {
      id: 'nb-123456',
      folderId: null,
      title: 'Giải tích 1',
      coverColor: '#2563eb',
      tags: ['math'],
      defaultTemplate: 'grid',
      defaultPageSize: 'a4',
      pages: [makePage({ strokes, bookmarkTitle: 'Đạo hàm & Cực trị', bookmarked: true })],
      createdAt: 1000,
      updatedAt: 2000,
    };
    const md = notebookToObsidianMarkdown(nb, { includeSvgEmbeds: true });
    expect(md).toContain('## Trang 1 — Đạo hàm & Cực trị');
    expect(md).toContain('![[attachments/giai-tich-1-nb-123-p1.svg]]');
  });

  it('builds valid standalone SVG string from page strokes', async () => {
    const strokes = createStampStrokes('oxy', 200, 200);
    const svg = await buildPageSvgString(makePage({ strokes }), 'light', {
      includePdfBg: false,
      includeImages: false,
    });
    expect(svg).toContain('<svg ');
    expect(svg).toContain('viewBox="0 0 794 1123"');
    expect(svg).toContain('<polyline');
  });
});

describe('Conflict-Safe Local Sync & Infinite Page Size', () => {
  it('detects diverged local edits when local contains stroke IDs missing from incoming', () => {
    const baseNb: Notebook = {
      id: 'nb-sync',
      folderId: null,
      title: 'Sync Test',
      coverColor: '#2563eb',
      tags: [],
      defaultTemplate: 'blank',
      defaultPageSize: 'infinite',
      pages: [makePage({ strokes: createStampStrokes('oxy', 100, 100) })],
      createdAt: 1000,
      updatedAt: 2000,
    };
    const incoming: Notebook = {
      ...baseNb,
      pages: [makePage({ strokes: createStampStrokes('numberline', 100, 100) })],
      updatedAt: 3000,
    };
    expect(hasDivergedNotebookContent(baseNb, incoming)).toBe(true);
    expect(hasDivergedNotebookContent(baseNb, { ...baseNb, updatedAt: 3000 })).toBe(false);
    expect(PAGE_DIMENSIONS.infinite.width).toBe(1600);
  });
});
