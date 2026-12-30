import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { buildNotebookPdfBytes, buildPageSvgString } from '../export';
import { getFolderPathLabel, getFolderPathSegments } from '../folders';
import { selectByLasso } from '../gestures';
import { createStampStrokes, type StampKind } from '../stamps';
import {
  COLORBLIND_HIGHLIGHTER_SWATCHES,
  COLORBLIND_INK_SWATCHES,
  getHighlighterSwatches,
  getInkSwatches,
  HIGHLIGHTER_SWATCHES,
  INK_SWATCHES,
} from '../smartColor';
import { APP_THEMES, getTheme, resolveSystemTheme, type ThemeId } from '../themes';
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
      starred: false,
      pages: [makePage({ strokes, bookmarkTitle: 'Đạo hàm & Cực trị', bookmarked: true })],
      createdAt: 1000,
      updatedAt: 2000,
    };
    const md = notebookToObsidianMarkdown(nb, { includeSvgEmbeds: true });
    expect(md).toContain('## Trang 1 — Đạo hàm & Cực trị');
    expect(md).toContain('![[attachments/giai-tich-1-123456-p1.svg]]');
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
      starred: false,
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

describe('Native Unicode PDF Export', () => {
  it('embeds Vietnamese text blocks natively with BeVietnamPro TTF alongside vector ink', async () => {
    const fontPath = path.resolve(process.cwd(), 'public/fonts/BeVietnamPro-Regular.ttf');
    const boldFontPath = path.resolve(process.cwd(), 'public/fonts/BeVietnamPro-Bold.ttf');
    const fontBytes = new Uint8Array(fs.readFileSync(fontPath));
    const boldFontBytes = new Uint8Array(fs.readFileSync(boldFontPath));
    const nb: Notebook = {
      id: 'nb-pdf-vn',
      folderId: null,
      title: 'Giải tích Tiếng Việt',
      coverColor: '#2563eb',
      tags: [],
      defaultTemplate: 'blank',
      defaultPageSize: 'a4',
      starred: false,
      pages: [
        makePage({
          template: 'blank',
          strokes: createStampStrokes('oxy', 200, 200),
          textBlocks: [
            {
              id: 'tb-vn-1',
              x: 80,
              y: 120,
              width: 420,
              height: 120,
              content:
                '# Giải tích 1 — Định lý giá trị trung bình\n**Chứng minh:** tồn tại điểm c thuộc khoảng (a, b) sao cho đạo hàm bằng độ dốc cát tuyến.',
              fontSize: 18,
              color: '#1e293b',
              bgColor: 'transparent',
            },
          ],
        }),
      ],
      createdAt: 1000,
      updatedAt: 2000,
    };

    const bytes = await buildNotebookPdfBytes(nb, 'light', { fontBytes, boldFontBytes });
    expect(bytes.byteLength).toBeGreaterThan(2000);

    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
    const pdfPage = loaded.getPage(0);
    expect(Math.round(pdfPage.getWidth())).toBe(Math.round(794 * 0.75));
    expect(Math.round(pdfPage.getHeight())).toBe(Math.round(1123 * 0.75));

    // Verify both Regular and Bold BeVietnamPro Unicode Type0 fonts are embedded
    const objectStrings = loaded.context
      .enumerateIndirectObjects()
      .map(([, obj]) => obj.toString());
    expect(objectStrings.some((s) => s.includes('/Subtype /Type0'))).toBe(true);
    expect(objectStrings.some((s) => s.includes('BeVietnamPro-Regular'))).toBe(true);
    expect(objectStrings.some((s) => s.includes('BeVietnamPro-Bold'))).toBe(true);
  });

  it('gracefully handles unsupported Unicode math/emoji symbols without crashing native Vietnamese blocks', async () => {
    const fontPath = path.resolve(process.cwd(), 'public/fonts/BeVietnamPro-Regular.ttf');
    const fontBytes = new Uint8Array(fs.readFileSync(fontPath));
    const nb: Notebook = {
      id: 'nb-pdf-mixed',
      folderId: null,
      title: 'Ký hiệu đặc biệt',
      coverColor: '#2563eb',
      tags: [],
      defaultTemplate: 'blank',
      defaultPageSize: 'a4',
      starred: false,
      pages: [
        makePage({
          template: 'blank',
          textBlocks: [
            {
              id: 'tb-vn-ok',
              x: 60,
              y: 80,
              width: 360,
              height: 60,
              content: 'Định lý cơ bản của giải tích',
              fontSize: 16,
              color: '#1e293b',
              bgColor: 'transparent',
            },
            {
              id: 'tb-rare',
              x: 60,
              y: 180,
              width: 360,
              height: 60,
              content: '∀x ∈ ℝ, ∃y : x + y = 0 🔥',
              fontSize: 16,
              color: '#1e293b',
              bgColor: 'transparent',
            },
          ],
        }),
      ],
      createdAt: 1000,
      updatedAt: 2000,
    };

    const bytes = await buildNotebookPdfBytes(nb, 'light', { fontBytes });
    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
    const objectStrings = loaded.context
      .enumerateIndirectObjects()
      .map(([, obj]) => obj.toString());
    expect(objectStrings.some((s) => s.includes('BeVietnamPro'))).toBe(true);
  });

  it('resolves sanitized nested folder path segments and includes folder in Obsidian frontmatter', () => {
    const folders = [
      { id: 'f1', name: 'Năm 2 / HK1', color: '#2563eb', parentId: null, createdAt: 1 },
      { id: 'f2', name: 'Giải tích: Chương 1', color: '#16a34a', parentId: 'f1', createdAt: 2 },
    ];
    expect(getFolderPathSegments('f2', folders)).toEqual(['Năm 2 HK1', 'Giải tích Chương 1']);
    const folderPath = getFolderPathLabel('f2', folders);
    expect(folderPath).toBe('Năm 2 HK1 / Giải tích Chương 1');

    const nb: Notebook = {
      id: 'nb-folder-sync',
      folderId: 'f2',
      title: 'Bài tập tuần 1',
      coverColor: '#2563eb',
      tags: ['math'],
      defaultTemplate: 'grid',
      defaultPageSize: 'a4',
      starred: false,
      pages: [makePage()],
      createdAt: 1000,
      updatedAt: 2000,
    };
    const md = notebookToObsidianMarkdown(nb, { includeSvgEmbeds: false, folderPath });
    expect(md).toContain('folder: "Năm 2 HK1 / Giải tích Chương 1"');
  });
});


describe('Themes & Accessibility (High Contrast + Okabe-Ito Colorblind Palette)', () => {
  it('exposes all 11 themes including OLED, Matcha, Catppuccin, and WCAG High Contrast pairs', () => {
    const ids = APP_THEMES.map((t) => t.id);
    const expected: ThemeId[] = [
      'light',
      'sepia',
      'matcha',
      'catppuccin',
      'dark',
      'oled',
      'dracula',
      'monokai',
      'nord',
      'high-contrast-light',
      'high-contrast-dark',
    ];
    expect(ids).toEqual(expected);

    expect(getTheme('oled').isDark).toBe(true);
    expect(getTheme('oled').paperBg).toBe('#000000');
    expect(getTheme('matcha').isDark).toBe(false);
    expect(getTheme('catppuccin').isDark).toBe(false);

    const hcLight = getTheme('high-contrast-light');
    const hcDark = getTheme('high-contrast-dark');
    expect(hcLight.isHighContrast).toBe(true);
    expect(hcLight.isDark).toBe(false);
    expect(hcDark.isHighContrast).toBe(true);
    expect(hcDark.isDark).toBe(true);

    expect(ids).toContain(resolveSystemTheme());
  });

  it('switches ink and highlighter swatches to the Okabe-Ito colorblind-safe palette when enabled', () => {
    expect(getInkSwatches(false)).toBe(INK_SWATCHES);
    expect(getInkSwatches(true)).toBe(COLORBLIND_INK_SWATCHES);
    expect(COLORBLIND_INK_SWATCHES.map((s) => s.hex)).toEqual([
      '#000000',
      '#0072b2',
      '#d55e00',
      '#009e73',
      '#e69f00',
      '#cc79a7',
    ]);

    expect(getHighlighterSwatches(false)).toBe(HIGHLIGHTER_SWATCHES);
    expect(getHighlighterSwatches(true)).toBe(COLORBLIND_HIGHLIGHTER_SWATCHES);
    expect(COLORBLIND_HIGHLIGHTER_SWATCHES.length).toBeGreaterThanOrEqual(5);
  });
});
