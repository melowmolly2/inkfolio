import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DARK_INVERT_FILTER,
  clearImageRenderCaches,
  computeCenterRotatedPdfDrawCoords,
  computePdfClipRenderScale,
  computeRotatedPdfClipEmbedParams,
  drawImageBlockOnContext,
  hasOverlappingPageAnnotations,
  imageSignaturesMatch,
  knockoutWhitePaperPixels,
  rectsOverlap,
} from '../imageRender';
import { resizeSnipRect } from '../../components/canvas/snipRect';
import { useAppStore } from '../../store/useAppStore';
import type { ImageBlock, Notebook, Page } from '../../types/note';

function makePage(overrides: Partial<Page> = {}): Page {
  return {
    id: 'p-1',
    width: 794,
    height: 1123,
    template: 'ruled',
    lineSpacing: 32,
    strokes: [],
    textBlocks: [],
    imageBlocks: [],
    ...overrides,
  };
}

function makeNotebook(pages: Page[]): Notebook {
  return {
    id: 'nb-snip-test',
    title: 'Snip Test Notebook',
    folderId: null,
    tags: [],
    coverColor: '#2563eb',
    defaultTemplate: 'blank',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: 1,
    updatedAt: 1,
    pages,
  };
}

describe('imageRender & Native Snip', () => {
  beforeEach(() => {
    if (typeof globalThis.window === 'undefined') {
      vi.stubGlobal('window', {
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      });
    }
    const nb = makeNotebook([
      makePage({ id: 'p-pdf', pdfAssetId: 'pdf-123', pdfPageIndex: 1 }),
    ]);
    useAppStore.setState({
      notebooks: [nb],
      activeNotebookId: nb.id,
      activePageId: 'p-pdf',
      clipboard: null,
      selection: null,
    });
  });

  afterEach(() => {
    clearImageRenderCaches();
    vi.unstubAllGlobals();
  });

  it('applies DARK_INVERT_FILTER iff darkMode and smartDarkInvert are both enabled', () => {
    const calls: { filter: string; op: number | undefined }[] = [];
    const ctx = {
      filter: 'none',
      globalAlpha: 1,
      save: vi.fn(),
      restore: vi.fn(() => {
        calls.push({ filter: ctx.filter, op: ctx.globalAlpha });
      }),
      translate: vi.fn(),
      rotate: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    const smartBlock: ImageBlock = {
      id: 'ib-1',
      assetId: 'pdf-123',
      x: 10,
      y: 20,
      width: 200,
      height: 120,
      smartDarkInvert: true,
    };

    drawImageBlockOnContext(ctx, smartBlock, {} as CanvasImageSource, true);
    expect(calls[0].filter).toBe(DARK_INVERT_FILTER);

    ctx.filter = 'none';
    drawImageBlockOnContext(ctx, smartBlock, {} as CanvasImageSource, false);
    expect(calls[1].filter).toBe('none');

    ctx.filter = 'none';
    drawImageBlockOnContext(ctx, { ...smartBlock, smartDarkInvert: false }, {} as CanvasImageSource, true);
    expect(calls[2].filter).toBe('none');
  });

  it('detects overlapping annotations accurately for zero-byte PDF clip routing', () => {
    expect(
      rectsOverlap(
        { x: 100, y: 100, width: 200, height: 100 },
        { minX: 250, minY: 150, maxX: 350, maxY: 220 }
      )
    ).toBe(true);
    expect(
      rectsOverlap(
        { x: 100, y: 100, width: 200, height: 100 },
        { minX: 320, minY: 150, maxX: 400, maxY: 220 }
      )
    ).toBe(false);

    const cleanPage = makePage({ pdfAssetId: 'pdf-1', pdfPageIndex: 1 });
    expect(hasOverlappingPageAnnotations(cleanPage, { x: 50, y: 50, width: 150, height: 100 })).toBe(false);

    const annotatedPage = makePage({
      pdfAssetId: 'pdf-1',
      pdfPageIndex: 1,
      textBlocks: [
        {
          id: 'tb-1',
          x: 80,
          y: 60,
          width: 100,
          height: 40,
          content: 'note',
          fontSize: 16,
          color: '#000',
          bgColor: 'transparent',
        },
      ],
    });
    expect(
      hasOverlappingPageAnnotations(annotatedPage, { x: 50, y: 50, width: 150, height: 100 })
    ).toBe(true);

    // Rotated wide ImageBlock (200x40 centered at (200, 200), rotated 90 deg -> 40x200 vertical)
    const rotatedImgPage = makePage({
      pdfAssetId: 'pdf-1',
      pdfPageIndex: 1,
      imageBlocks: [
        {
          id: 'ib-rot',
          assetId: 'img-1',
          x: 100,
          y: 180,
          width: 200,
          height: 40,
          rotation: 90,
        },
      ],
    });
    // Snipping at (190, 110, 20x30) misses the unrotated box [100..300]x[180..220],
    // but hits the rotated vertical extent [180..220]x[100..300]
    expect(
      hasOverlappingPageAnnotations(rotatedImgPage, { x: 190, y: 110, width: 20, height: 30 })
    ).toBe(true);
    // Snipping at (110, 190, 30x20) is outside the rotated vertical extent
    expect(
      hasOverlappingPageAnnotations(rotatedImgPage, { x: 110, y: 190, width: 30, height: 20 })
    ).toBe(false);
  });

  it('pasteSnipToPageBelow inserts a fresh blank page when none exists and reuses an empty page below', () => {
    const draft = {
      assetId: 'pdf-123',
      width: 500,
      height: 280,
      smartDarkInvert: true,
      pdfClip: {
        pageIndex: 1,
        sourcePageWidth: 794,
        sourcePageHeight: 1123,
        x: 60,
        y: 80,
        width: 500,
        height: 280,
      },
    };

    // 1. No page below -> inserts new blank page at index 1 with zero-byte pdfClip
    const createdId = useAppStore.getState().pasteSnipToPageBelow('p-pdf', draft);
    expect(createdId).toBeTruthy();
    let nb = useAppStore.getState().notebooks[0];
    expect(nb.pages).toHaveLength(2);
    expect(nb.pages[1].id).toBe(createdId);
    expect(nb.pages[1].imageBlocks).toHaveLength(1);
    expect(nb.pages[1].imageBlocks[0].assetId).toBe('pdf-123');
    expect(nb.pages[1].imageBlocks[0].pdfClip?.pageIndex).toBe(1);
    expect(nb.pages[1].imageBlocks[0].smartDarkInvert).toBe(true);

    // 2. Replace page below with an empty blank page -> reuses it instead of inserting page 3
    useAppStore.setState({
      notebooks: [
        makeNotebook([
          makePage({ id: 'p-pdf', pdfAssetId: 'pdf-123', pdfPageIndex: 1 }),
          makePage({ id: 'p-empty' }),
        ]),
      ],
      activePageId: 'p-pdf',
    });
    const reusedId = useAppStore.getState().pasteSnipToPageBelow('p-pdf', draft);
    nb = useAppStore.getState().notebooks[0];
    expect(reusedId).toBe('p-empty');
    expect(nb.pages).toHaveLength(2);
    expect(nb.pages[1].imageBlocks).toHaveLength(1);
  });

  it('copySnipBlock and pasteClipboard preserve pdfClip and smartDarkInvert metadata', () => {
    const draft = {
      assetId: 'pdf-123',
      width: 300,
      height: 180,
      smartDarkInvert: true,
      pdfClip: {
        pageIndex: 2,
        sourcePageWidth: 794,
        sourcePageHeight: 1123,
        x: 40,
        y: 90,
        width: 300,
        height: 180,
      },
    };
    useAppStore.getState().copySnipBlock(draft, 40, 90);
    const clip = useAppStore.getState().clipboard;
    expect(clip?.imageBlocks).toHaveLength(1);
    expect(clip?.imageBlocks[0].pdfClip?.pageIndex).toBe(2);
    expect(clip?.imageBlocks[0].smartDarkInvert).toBe(true);

    useAppStore.getState().pasteClipboard('p-pdf', { x: 100, y: 200 });
    const pasted = useAppStore.getState().notebooks[0].pages[0].imageBlocks;
    expect(pasted).toHaveLength(1);
    expect(pasted[0].x).toBe(100);
    expect(pasted[0].y).toBe(200);
    expect(pasted[0].assetId).toBe('pdf-123');
    expect(pasted[0].pdfClip?.pageIndex).toBe(2);
    expect(pasted[0].smartDarkInvert).toBe(true);
  });

  it('knockoutWhitePaperPixels turns white paper transparent while preserving dark ink and colors', () => {
    const data = new Uint8ClampedArray([
      255, 255, 255, 255, // pure white -> alpha 0
      248, 248, 248, 255, // near white -> alpha 0
      0, 0, 0, 255,       // black ink -> alpha 255, rgb (0,0,0)
      123, 123, 123, 255, // mid gray -> alpha ~128, rgb (0,0,0)
      220, 30, 30, 255,   // red accent -> stays red, high alpha
    ]);
    knockoutWhitePaperPixels(data);

    // Pure white
    expect(data[3]).toBe(0);
    // Near white
    expect(data[7]).toBe(0);
    // Black ink
    expect(data[8]).toBe(0);
    expect(data[9]).toBe(0);
    expect(data[10]).toBe(0);
    expect(data[11]).toBe(255);
    // Mid gray
    expect(data[12]).toBe(0);
    expect(data[13]).toBe(0);
    expect(data[14]).toBe(0);
    expect(data[15]).toBeGreaterThanOrEqual(120);
    expect(data[15]).toBeLessThanOrEqual(135);
    // Red accent
    expect(data[16]).toBeGreaterThan(180);
    expect(data[17]).toBeLessThan(20);
    expect(data[18]).toBeLessThan(20);
    expect(data[19]).toBeGreaterThan(200);
  });

  it('computePdfClipRenderScale scales dynamically with zoom and block resize up to GPU ceiling', () => {
    const clipBlock: ImageBlock = {
      id: 'ib-scale',
      assetId: 'pdf-123',
      x: 0,
      y: 0,
      width: 200,
      height: 100,
      pdfClip: {
        pageIndex: 1,
        sourcePageWidth: 794,
        sourcePageHeight: 1123,
        x: 50,
        y: 50,
        width: 200,
        height: 100,
      },
    };
    expect(computePdfClipRenderScale(clipBlock, 1)).toBe(2);
    expect(computePdfClipRenderScale(clipBlock, 2.25)).toBe(2.5);
    expect(computePdfClipRenderScale({ ...clipBlock, width: 400, height: 200 }, 1.5)).toBe(3);
    expect(computePdfClipRenderScale(clipBlock, 5)).toBeGreaterThanOrEqual(5);
    expect(computePdfClipRenderScale({ ...clipBlock, width: 800, height: 400 }, 3)).toBeLessThanOrEqual(6);
    expect(computePdfClipRenderScale({ ...clipBlock, width: 800, height: 400 }, 3)).toBeGreaterThan(3);
  });

  it('imageSignaturesMatch allows tiny encoding noise and rejects dimension or content mismatches', () => {
    const a = { width: 100, height: 60, samples: [255, 255, 255, 10, 20, 30] };
    const b = { width: 100, height: 60, samples: [251, 255, 252, 14, 18, 33] };
    const c = { width: 100, height: 61, samples: [255, 255, 255, 10, 20, 30] };
    const d = { width: 100, height: 60, samples: [255, 255, 255, 10, 45, 30] };
    expect(imageSignaturesMatch(a, b)).toBe(true);
    expect(imageSignaturesMatch(a, c)).toBe(false);
    expect(imageSignaturesMatch(a, d)).toBe(false);
    expect(imageSignaturesMatch(null, a)).toBe(false);
  });

  it('preserves writing page template across setPageTemplate, pasteSnipToPageBelow, addPage, and autoAppendLastPage', () => {
    const draft = {
      assetId: 'pdf-123',
      width: 400,
      height: 200,
      smartDarkInvert: true,
      pdfClip: {
        pageIndex: 1,
        sourcePageWidth: 794,
        sourcePageHeight: 1123,
        x: 40,
        y: 60,
        width: 400,
        height: 200,
      },
    };

    // 1. PDF notebook starts with defaultTemplate: 'blank' and one PDF page + one writing page
    useAppStore.setState({
      notebooks: [
        makeNotebook([
          makePage({ id: 'p-pdf-1', template: 'blank', pdfAssetId: 'pdf-123', pdfPageIndex: 1 }),
          makePage({ id: 'p-write-1', template: 'blank', lineSpacing: 28 }),
        ]),
      ],
      activePageId: 'p-write-1',
    });

    // Changing the writing page to 'grid' updates notebook defaultTemplate too
    useAppStore.getState().setPageTemplate('p-write-1', 'grid');
    useAppStore.getState().setPageLineSpacing('p-write-1', 24);
    expect(useAppStore.getState().notebooks[0].defaultTemplate).toBe('grid');

    // 2. Pasting a snip from the PDF page inherits 'grid' and spacing 24 instead of resetting to 'blank'
    const insertedId = useAppStore.getState().pasteSnipToPageBelow('p-pdf-1', draft);
    expect(insertedId).toBeTruthy();
    let nb = useAppStore.getState().notebooks[0];
    const insertedPage = nb.pages.find((p) => p.id === insertedId)!;
    expect(insertedPage.template).toBe('grid');
    expect(insertedPage.lineSpacing).toBe(24);

    // 3. Subsequent addPage and autoAppendLastPage continue creating 'grid' pages
    const addedAfterPdfId = useAppStore.getState().addPage('p-pdf-1');
    nb = useAppStore.getState().notebooks[0];
    expect(nb.pages.find((p) => p.id === addedAfterPdfId)?.template).toBe('grid');

    // Mark last page non-empty so autoAppendLastPage appends a new page
    useAppStore.getState().setActivePage('p-write-1');
    useAppStore.getState().addTextBlock('p-write-1', {
      x: 20,
      y: 20,
      width: 100,
      height: 40,
      content: 'hello',
      fontSize: 14,
      color: '#000',
      bgColor: 'transparent',
    });
    const prevCount = useAppStore.getState().notebooks[0].pages.length;
    useAppStore.getState().autoAppendLastPage();
    nb = useAppStore.getState().notebooks[0];
    expect(nb.pages).toHaveLength(prevCount + 1);
    expect(nb.pages[nb.pages.length - 1].template).toBe('grid');

    // 4. Non-PDF source page switched to 'ruled' with custom spacing 36 -> snip page inherits both
    useAppStore.setState({
      notebooks: [
        makeNotebook([
          makePage({ id: 'p-src', template: 'ruled', lineSpacing: 36 }),
        ]),
      ],
      activePageId: 'p-src',
    });
    const ruledSnipId = useAppStore.getState().pasteSnipToPageBelow('p-src', draft);
    const ruledSnipPage = useAppStore.getState().notebooks[0].pages.find((p) => p.id === ruledSnipId)!;
    expect(ruledSnipPage.template).toBe('ruled');
    expect(ruledSnipPage.lineSpacing).toBe(36);
  });

  it('computeRotatedPdfClipEmbedParams maps 0/90/180/270 source PDF rotations accurately onto target box', () => {
    const media = { x: 0, y: 0, width: 600, height: 800 };
    const clip = {
      pageIndex: 1,
      sourcePageWidth: 600,
      sourcePageHeight: 800,
      x: 60,   // u0 = 0.1
      y: 80,   // v0 = 0.1
      width: 240,  // u1 = 0.5
      height: 160, // v1 = 0.3
    };
    const target = { x: 50, y: 100, width: 200, height: 120 };

    const checkCornersInsideTarget = (
      params: NonNullable<ReturnType<typeof computeRotatedPdfClipEmbedParams>>,
      expectedDeg: number
    ) => {
      expect(params.rotateDegCCW).toBe(expectedDeg);
      const rad = (params.rotateDegCCW * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const localCorners = [
        [0, 0],
        [params.drawWidth, 0],
        [0, params.drawHeight],
        [params.drawWidth, params.drawHeight],
      ];
      for (const [lx, ly] of localCorners) {
        const px = params.drawX + lx * cos - ly * sin;
        const py = params.drawY + lx * sin + ly * cos;
        expect(px).toBeGreaterThanOrEqual(target.x - 1e-6);
        expect(px).toBeLessThanOrEqual(target.x + target.width + 1e-6);
        expect(py).toBeGreaterThanOrEqual(target.y - 1e-6);
        expect(py).toBeLessThanOrEqual(target.y + target.height + 1e-6);
      }
    };

    const p0 = computeRotatedPdfClipEmbedParams(media, 0, clip, target)!;
    expect(p0.boundingBox.left).toBeCloseTo(60);
    expect(p0.boundingBox.right).toBeCloseTo(300);
    expect(p0.boundingBox.bottom).toBeCloseTo(560);
    expect(p0.boundingBox.top).toBeCloseTo(720);
    checkCornersInsideTarget(p0, 0);

    const p90 = computeRotatedPdfClipEmbedParams(media, 90, clip, target)!;
    expect(p90.boundingBox.left).toBeCloseTo(60);
    expect(p90.boundingBox.right).toBeCloseTo(180);
    expect(p90.boundingBox.bottom).toBeCloseTo(80);
    expect(p90.boundingBox.top).toBeCloseTo(400);
    checkCornersInsideTarget(p90, -90);

    const p180 = computeRotatedPdfClipEmbedParams(media, 180, clip, target)!;
    expect(p180.boundingBox.left).toBeCloseTo(300);
    expect(p180.boundingBox.right).toBeCloseTo(540);
    expect(p180.boundingBox.bottom).toBeCloseTo(80);
    expect(p180.boundingBox.top).toBeCloseTo(240);
    checkCornersInsideTarget(p180, -180);

    const p270 = computeRotatedPdfClipEmbedParams(media, 270, clip, target)!;
    expect(p270.boundingBox.left).toBeCloseTo(420);
    expect(p270.boundingBox.right).toBeCloseTo(540);
    expect(p270.boundingBox.bottom).toBeCloseTo(400);
    expect(p270.boundingBox.top).toBeCloseTo(720);
    checkCornersInsideTarget(p270, -270);

    // Block rotation adds cleanly on top of source rotation
    const pBlockRot = computeRotatedPdfClipEmbedParams(media, 90, clip, target, 90)!;
    expect(pBlockRot.rotateDegCCW).toBe(-180);
    // Unsupported arbitrary angle falls back to rasterization
    expect(computeRotatedPdfClipEmbedParams(media, 45, clip, target)).toBeNull();
  });

  it('resizeSnipRect handles move, all corners/edges, minSize, and page clamping', () => {
    const origin = { x: 100, y: 100, width: 200, height: 120 };
    expect(resizeSnipRect(origin, 'move', -200, 50, 500, 400)).toEqual({
      x: 0,
      y: 150,
      width: 200,
      height: 120,
    });
    expect(resizeSnipRect(origin, 'move', 400, 400, 500, 400)).toEqual({
      x: 300,
      y: 280,
      width: 200,
      height: 120,
    });
    expect(resizeSnipRect(origin, 'se', 50, 40, 500, 400)).toEqual({
      x: 100,
      y: 100,
      width: 250,
      height: 160,
    });
    expect(resizeSnipRect(origin, 'nw', -30, -20, 500, 400)).toEqual({
      x: 70,
      y: 80,
      width: 230,
      height: 140,
    });
    expect(resizeSnipRect(origin, 'ne', 20, -20, 500, 400)).toEqual({
      x: 100,
      y: 80,
      width: 220,
      height: 140,
    });
    expect(resizeSnipRect(origin, 'sw', -20, 20, 500, 400)).toEqual({
      x: 80,
      y: 100,
      width: 220,
      height: 140,
    });
    expect(resizeSnipRect(origin, 'n', 0, 200, 500, 400, 24)).toEqual({
      x: 100,
      y: 196,
      width: 200,
      height: 24,
    });
    expect(resizeSnipRect(origin, 's', 0, 500, 500, 400)).toEqual({
      x: 100,
      y: 100,
      width: 200,
      height: 300,
    });
    expect(resizeSnipRect(origin, 'w', -300, 0, 500, 400)).toEqual({
      x: 0,
      y: 100,
      width: 300,
      height: 120,
    });
    expect(resizeSnipRect(origin, 'e', -300, 0, 500, 400, 24)).toEqual({
      x: 100,
      y: 100,
      width: 24,
      height: 120,
    });
  });

  it('pasteSnipToPage inserts a cross-notebook PDF clip onto the active page and stacks cleanly', () => {
    const draft = {
      assetId: 'split-pdf-1',
      width: 320,
      height: 180,
      smartDarkInvert: true,
      pdfClip: {
        pageIndex: 3,
        sourcePageWidth: 794,
        sourcePageHeight: 1123,
        x: 50,
        y: 60,
        width: 320,
        height: 180,
      },
    };
    expect(useAppStore.getState().pasteSnipToPage('p-pdf', draft)).toBe(true);
    expect(useAppStore.getState().pasteSnipToPage('p-pdf', draft)).toBe(true);
    const blocks = useAppStore.getState().notebooks[0].pages[0].imageBlocks;
    expect(blocks).toHaveLength(2);
    expect(blocks[0].y).toBe(56);
    expect(blocks[1].y).toBe(56 + 180 + 20);
    expect(blocks[0].pdfClip?.pageIndex).toBe(3);
    expect(blocks[0].smartDarkInvert).toBe(true);
  });

  it('computeCenterRotatedPdfDrawCoords keeps image center fixed across rotations', () => {
    const x = 50;
    const y = 100;
    const w = 200;
    const h = 120;
    const expectedCx = x + w / 2;
    const expectedCy = y + h / 2;

    for (const rotCW of [0, 45, 90, 180, 270]) {
      const { drawX, drawY, rotateDegCCW } = computeCenterRotatedPdfDrawCoords(x, y, w, h, rotCW);
      const rad = (rotateDegCCW * Math.PI) / 180;
      const cx = drawX + (w / 2) * Math.cos(rad) - (h / 2) * Math.sin(rad);
      const cy = drawY + (w / 2) * Math.sin(rad) + (h / 2) * Math.cos(rad);
      expect(cx).toBeCloseTo(expectedCx, 6);
      expect(cy).toBeCloseTo(expectedCy, 6);
    }
  });
});
