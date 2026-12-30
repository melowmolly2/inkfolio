import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImageBlock } from '../../types/note';

type MockDocFactory = (dataBytes: Uint8Array) => {
  numPages: number;
  destroyed?: boolean;
  getPage: (pageIndex: number) => Promise<{
    destroyed?: boolean;
    getViewport: (opts: { scale: number }) => { width: number; height: number; scale: number };
    render: (params: unknown) => { promise: Promise<void>; cancel: () => void };
  }>;
  cleanup: () => Promise<void>;
  destroy: () => Promise<void>;
};

const dbMocks = vi.hoisted(() => ({
  getAsset: vi.fn(),
  saveAsset: vi.fn(),
  deleteAsset: vi.fn(async () => {}),
}));

const pdfjsMocks = vi.hoisted(() => ({
  getDocument: vi.fn(),
}));

vi.mock('../../storage/db', () => dbMocks);
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: pdfjsMocks.getDocument,
}));

function makeFakeCanvas(pixelFill?: [number, number, number, number]) {
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    setLineDash: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => {
      const data = new Uint8ClampedArray(w * h * 4);
      const fill = pixelFill ?? [255, 255, 255, 255];
      for (let i = 0; i < data.length; i += 4) {
        data[i] = fill[0];
        data[i + 1] = fill[1];
        data[i + 2] = fill[2];
        data[i + 3] = fill[3];
      }
      return { data, width: w, height: h };
    }),
    putImageData: vi.fn(),
  };
  return {
    canvas: {
      width: 100,
      height: 100,
      getContext: vi.fn(() => ctx),
    } as unknown as HTMLCanvasElement,
    ctx,
  };
}

function makePdfBlob(tag: number): Blob {
  return new Blob([new Uint8Array([tag & 0xff])], { type: 'application/pdf' });
}

function makeClipBlock(assetId: string, pageIndex = 1): ImageBlock {
  return {
    id: `ib-${assetId}-${pageIndex}`,
    assetId,
    x: 10,
    y: 20,
    width: 200,
    height: 100,
    smartDarkInvert: true,
    pdfClip: {
      pageIndex,
      sourcePageWidth: 794,
      sourcePageHeight: 1123,
      x: 50,
      y: 60,
      width: 200,
      height: 100,
    },
  };
}

describe('PDF clip reliability', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('document', {
      createElement: vi.fn(() => makeFakeCanvas().canvas),
    });
  });

  afterEach(async () => {
    const { invalidatePdfDocumentCache } = await import('../pdfImport');
    const { clearImageRenderCaches } = await import('../imageRender');
    clearImageRenderCaches();
    invalidatePdfDocumentCache();
    vi.unstubAllGlobals();
  });

  it('defers destroying an evicted PDFDocumentProxy until active renders finish', async () => {
    let releaseFirstRender!: () => void;
    const firstRenderStarted = new Promise<void>((resolve) => {
      dbMocks.getAsset.mockImplementation(async (id: string) => {
        const match = /^pdf-lease-(\d+)$/.exec(id);
        if (!match) return undefined;
        return { id, mimeType: 'application/pdf', blob: makePdfBlob(Number(match[1])) };
      });

      const destroySpies = new Map<number, ReturnType<typeof vi.fn>>();
      const docFactory: MockDocFactory = (bytes) => {
        const tag = bytes[0];
        const destroy = vi.fn(async () => {});
        destroySpies.set(tag, destroy);
        return {
          numPages: 1,
          getPage: async () => ({
            getViewport: ({ scale }) => ({ width: 794 * scale, height: 1123 * scale, scale }),
            render: () => {
              if (tag === 1) {
                resolve();
                return {
                  promise: new Promise<void>((done) => {
                    releaseFirstRender = done;
                  }),
                  cancel: vi.fn(),
                };
              }
              return { promise: Promise.resolve(), cancel: vi.fn() };
            },
          }),
          cleanup: vi.fn(async () => {}),
          destroy,
        };
      };

      pdfjsMocks.getDocument.mockImplementation(({ data }: { data: Uint8Array }) => ({
        promise: Promise.resolve(docFactory(data)),
      }));
    });

    const { getPdfDocument, renderPdfPageRegionToCanvas } = await import('../pdfImport');
    const { canvas } = makeFakeCanvas();

    const doc1 = await getPdfDocument('pdf-lease-1');
    const renderPromise = renderPdfPageRegionToCanvas(
      'pdf-lease-1',
      1,
      canvas,
      794,
      2,
      { sx: 0, sy: 0 },
      () => false
    );
    await firstRenderStarted;

    // Load 13 more PDFs to exceed MAX_CACHED_PDF_DOCS (12) and evict doc #1
    for (let i = 2; i <= 14; i++) {
      await getPdfDocument(`pdf-lease-${i}`);
    }
    await Promise.resolve();
    await Promise.resolve();

    // Must NOT destroy while render is still active
    expect((doc1 as unknown as { destroy: ReturnType<typeof vi.fn> }).destroy).not.toHaveBeenCalled();

    releaseFirstRender();
    await renderPromise;
    await Promise.resolve();

    // Destroyed cleanly once lease drops to 0
    expect((doc1 as unknown as { destroy: ReturnType<typeof vi.fn> }).destroy).toHaveBeenCalledTimes(1);
  });

  it('retries with a fresh PDFDocumentProxy when pdfPage.render resolves silently on a destroyed page', async () => {
    dbMocks.getAsset.mockResolvedValue({
      id: 'pdf-silent-destroy',
      mimeType: 'application/pdf',
      blob: makePdfBlob(7),
    });

    let loadCount = 0;
    let renderCalls = 0;
    pdfjsMocks.getDocument.mockImplementation(() => {
      loadCount++;
      const currentLoad = loadCount;
      const doc = {
        numPages: 1,
        destroyed: false,
        getPage: async () => {
          const page = {
            destroyed: false,
            getViewport: ({ scale }: { scale: number }) => ({
              width: 794 * scale,
              height: 1123 * scale,
              scale,
            }),
            render: () => {
              renderCalls++;
              return {
                promise: Promise.resolve().then(() => {
                  // Simulate PDF.js v6 resolving silently after mid-render destruction on load #1
                  if (currentLoad === 1) {
                    page.destroyed = true;
                    doc.destroyed = true;
                  }
                }),
                cancel: vi.fn(),
              };
            },
          };
          return page;
        },
        cleanup: vi.fn(async () => {}),
        destroy: vi.fn(async () => {}),
      };
      return { promise: Promise.resolve(doc) };
    });

    const { renderPdfPageRegionToCanvas } = await import('../pdfImport');
    const { canvas } = makeFakeCanvas();

    await renderPdfPageRegionToCanvas(
      'pdf-silent-destroy',
      1,
      canvas,
      794,
      2,
      { sx: 10, sy: 20 },
      () => false
    );

    expect(loadCount).toBe(2);
    expect(renderCalls).toBe(2);
  });

  it('deduplicates concurrent renderPdfClipToCanvas calls and does not cache failed renders', async () => {
    dbMocks.getAsset.mockResolvedValue({
      id: 'pdf-dedup',
      mimeType: 'application/pdf',
      blob: makePdfBlob(9),
    });

    let renderCalls = 0;
    let shouldFail = true;
    pdfjsMocks.getDocument.mockImplementation(() => ({
      promise: Promise.resolve({
        numPages: 1,
        getPage: async () => ({
          getViewport: ({ scale }: { scale: number }) => ({
            width: 794 * scale,
            height: 1123 * scale,
            scale,
          }),
          render: () => {
            renderCalls++;
            if (shouldFail) {
              return {
                promise: Promise.reject(new Error('transient worker glitch')),
                cancel: vi.fn(),
              };
            }
            return {
              promise: new Promise<void>((resolve) => setTimeout(resolve, 15)),
              cancel: vi.fn(),
            };
          },
        }),
        cleanup: vi.fn(async () => {}),
        destroy: vi.fn(async () => {}),
      }),
    }));

    const { getCachedImageBlockDrawable, renderPdfClipToCanvas } = await import('../imageRender');
    const ib = makeClipBlock('pdf-dedup', 1);

    // 1. Failing render (initial + 1 internal retry) must return null and leave cache empty
    const failed = await renderPdfClipToCanvas(ib, 2);
    expect(failed).toBeNull();
    expect(getCachedImageBlockDrawable(ib, 2)).toBeNull();
    expect(renderCalls).toBe(2);

    // 2. Concurrent calls while healthy must share one in-flight render task
    shouldFail = false;
    renderCalls = 0;
    const [a, b, c] = await Promise.all([
      renderPdfClipToCanvas(ib, 2),
      renderPdfClipToCanvas(ib, 2),
      renderPdfClipToCanvas(ib, 2),
    ]);
    expect(a).not.toBeNull();
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(renderCalls).toBe(1);
    expect(getCachedImageBlockDrawable(ib, 2)).toBe(a);
  });

  it('guards white-paper knockout against dark-background slides', async () => {
    const { shouldApplyWhitePaperKnockout } = await import('../imageRender');
    const makeSolid = (w: number, h: number, r: number, g: number, b: number, a = 255) => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = a;
      }
      return data;
    };

    expect(shouldApplyWhitePaperKnockout(makeSolid(40, 20, 255, 255, 255), 40, 20)).toBe(true);
    expect(shouldApplyWhitePaperKnockout(makeSolid(40, 20, 240, 242, 245), 40, 20)).toBe(true);
    expect(shouldApplyWhitePaperKnockout(makeSolid(40, 20, 20, 24, 32), 40, 20)).toBe(false);
    expect(shouldApplyWhitePaperKnockout(makeSolid(40, 20, 0, 0, 0, 0), 40, 20)).toBe(false);
  });

  it('draws missing image placeholder cleanly for light/dark and rotated blocks', async () => {
    const { drawMissingImagePlaceholder } = await import('../imageRender');
    const { ctx } = makeFakeCanvas();

    const pdfBlock = makeClipBlock('missing-pdf', 1);
    drawMissingImagePlaceholder(ctx as unknown as CanvasRenderingContext2D, pdfBlock, false);
    expect(ctx.fillText).toHaveBeenCalledWith('PDF', 100, 50);

    ctx.fillText.mockClear();
    const rotatedImg: ImageBlock = {
      id: 'ib-img',
      assetId: 'missing-img',
      x: 30,
      y: 40,
      width: 120,
      height: 80,
      rotation: 90,
      opacity: 0.7,
    };
    drawMissingImagePlaceholder(ctx as unknown as CanvasRenderingContext2D, rotatedImg, true);
    expect(ctx.rotate).toHaveBeenCalled();
    expect(ctx.fillText).toHaveBeenCalledWith('IMG', 60, 40);
  });

  it('prevents in-flight renderPdfClipToCanvas from repopulating cache after clearImageRenderCaches', async () => {
    let finishRender!: () => void;
    dbMocks.getAsset.mockResolvedValue({
      id: 'pdf-epoch-test',
      mimeType: 'application/pdf',
      blob: makePdfBlob(11),
    });
    pdfjsMocks.getDocument.mockImplementation(() => ({
      promise: Promise.resolve({
        numPages: 1,
        getPage: async () => ({
          getViewport: ({ scale }: { scale: number }) => ({
            width: 794 * scale,
            height: 1123 * scale,
            scale,
          }),
          render: () => ({
            promise: new Promise<void>((resolve) => {
              finishRender = resolve;
            }),
            cancel: vi.fn(),
          }),
        }),
        cleanup: vi.fn(async () => {}),
        destroy: vi.fn(async () => {}),
      }),
    }));

    const { clearImageRenderCaches, getCachedImageBlockDrawable, renderPdfClipToCanvas } =
      await import('../imageRender');
    const ib = makeClipBlock('pdf-epoch-test', 1);
    const pending = renderPdfClipToCanvas(ib, 2);

    // Wait until render starts, then invalidate caches mid-flight
    await new Promise((r) => setTimeout(r, 10));
    clearImageRenderCaches();
    finishRender();

    const result = await pending;
    expect(result).toBeNull();
    expect(getCachedImageBlockDrawable(ib, 2)).toBeNull();
  });

  it('deletes orphaned IndexedDB asset if importPdfFile fails on corrupt PDF', async () => {
    dbMocks.saveAsset.mockResolvedValue(undefined);
    dbMocks.getAsset.mockResolvedValue({
      id: 'corrupt',
      mimeType: 'application/pdf',
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'application/pdf' }),
    });
    pdfjsMocks.getDocument.mockImplementation(() => ({
      promise: Promise.reject(new Error('Invalid PDF structure')),
    }));

    const { importPdfFile } = await import('../pdfImport');
    const badFile = new File([new Uint8Array([1, 2, 3])], 'corrupt.pdf', {
      type: 'application/pdf',
    });
    await expect(importPdfFile(badFile)).rejects.toThrow(/Invalid PDF/i);
    expect(dbMocks.deleteAsset).toHaveBeenCalledTimes(1);
  });

  it('blocks SVG/XSS injection via malicious asset mimeType in buildPageSvgString', async () => {
    const evilMime = 'image/png"><script>alert(1)</script><image href="';
    const evilBlob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: evilMime });
    dbMocks.getAsset.mockResolvedValue({
      id: 'evil-img-1',
      mimeType: evilMime,
      blob: evilBlob,
    });

    class FakeFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      readAsDataURL(blob: Blob) {
        this.result = `data:${blob.type};base64,iVBORw0KGgo=`;
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('FileReader', FakeFileReader);

    const { buildPageSvgString } = await import('../svgSerializer');
    const svg = await buildPageSvgString(
      {
        id: 'p-evil-svg',
        width: 300,
        height: 300,
        template: 'blank',
        lineSpacing: 28,
        strokes: [],
        textBlocks: [],
        imageBlocks: [
          {
            id: 'ib-evil',
            assetId: 'evil-img-1',
            x: 10,
            y: 10,
            width: 100,
            height: 100,
          },
        ],
      },
      'light',
      { includePdfBg: false, includeImages: true }
    );
    expect(svg).not.toContain('<script');
    expect(svg).not.toContain('alert(1)');
  });
});
