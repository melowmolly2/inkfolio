import { useEffect, type RefObject } from 'react';
import { loadCustomPaperTemplateBitmap } from '../../engine/customPaperTemplate';
import { renderPaperBackground } from '../../engine/paperRenderer';
import type { ThemeId } from '../../engine/themes';
import type { PaperTemplate } from '../../types/note';

export interface CanvasTileRect {
  x: number;
  y: number;
  w: number;
  h: number;
  tiled: boolean;
}

export interface UsePdfBackgroundLayerParams {
  bgCanvasRef: RefObject<HTMLCanvasElement | null>;
  isVisible: boolean;
  canvasEpoch: number;
  pageWidth: number;
  pageHeight: number;
  template: PaperTemplate;
  lineSpacing: number;
  customTemplateAssetId?: string;
  pdfAssetId?: string;
  pdfPageIndex?: number;
  themeId: ThemeId;
  darkMode: boolean;
  effectiveTile: CanvasTileRect;
  getPixelScale: (maxDimOverride?: number) => number;
  triggerCanvasRemount: () => void;
  canvasRecoveryRetriesRef: RefObject<number>;
}

/**
 * Renders the background paper template and optional PDF page (full or tiled)
 * onto the background canvas layer, with automatic GPU context-loss recovery.
 */
export function usePdfBackgroundLayer({
  bgCanvasRef,
  isVisible,
  canvasEpoch,
  pageWidth,
  pageHeight,
  template,
  lineSpacing,
  customTemplateAssetId,
  pdfAssetId,
  pdfPageIndex,
  themeId,
  darkMode,
  effectiveTile,
  getPixelScale,
  triggerCanvasRemount,
  canvasRecoveryRetriesRef,
}: UsePdfBackgroundLayerParams): void {
  useEffect(() => {
    if (!isVisible) return;
    const canvas = bgCanvasRef.current;
    if (!canvas) return;

    const hasPdf = Boolean(pdfAssetId && pdfPageIndex);
    // Paper-only backgrounds do not need full 2560px VRAM backing stores;
    // capping non-PDF paper at 1600px cuts GPU memory ~60-73% per visible page.
    const scale = getPixelScale(hasPdf ? 2560 : 1600);
    canvas.width = Math.max(1, Math.round(effectiveTile.w * scale));
    canvas.height = Math.max(1, Math.round(effectiveTile.h * scale));

    const ctx = canvas.getContext('2d') as
      | (CanvasRenderingContext2D & { isContextLost?: () => boolean })
      | null;
    if (!ctx || ctx.isContextLost?.()) {
      if (canvasRecoveryRetriesRef.current < 3) {
        canvasRecoveryRetriesRef.current += 1;
        const retryTimer = window.setTimeout(() => triggerCanvasRemount(), 200);
        return () => window.clearTimeout(retryTimer);
      }
      return;
    }
    canvasRecoveryRetriesRef.current = 0;

    ctx.save();
    ctx.scale(scale, scale);
    if (effectiveTile.tiled) {
      ctx.translate(-effectiveTile.x, -effectiveTile.y);
    }
    renderPaperBackground(ctx, pageWidth, pageHeight, template, lineSpacing, themeId);
    ctx.restore();

    let cancelled = false;
    const abortController = new AbortController();
    if (!pdfAssetId && customTemplateAssetId) {
      void loadCustomPaperTemplateBitmap(customTemplateAssetId).then((loaded) => {
        if (!loaded) return;
        try {
          if (cancelled) return;
          ctx.save();
          ctx.scale(scale, scale);
          if (effectiveTile.tiled) {
            ctx.translate(-effectiveTile.x, -effectiveTile.y);
          }
          if (darkMode) {
            ctx.filter = 'invert(0.88) hue-rotate(180deg)';
          }
          ctx.drawImage(loaded.img, 0, 0, pageWidth, pageHeight);
          ctx.restore();
        } finally {
          loaded.revoke();
        }
      });
    } else if (pdfAssetId && pdfPageIndex) {
      const pdfCanvas = document.createElement('canvas');
      if (effectiveTile.tiled) {
        pdfCanvas.width = canvas.width;
        pdfCanvas.height = canvas.height;
      } else {
        pdfCanvas.width = Math.max(1, Math.round(pageWidth * scale));
        pdfCanvas.height = Math.max(1, Math.round(pageHeight * scale));
      }
      const tileOffX = effectiveTile.tiled ? effectiveTile.x : 0;
      const tileOffY = effectiveTile.tiled ? effectiveTile.y : 0;
      const isTiled = effectiveTile.tiled;
      void import('../../engine/pdfImport')
        .then(({ renderPdfPageRegionToCanvas, renderPdfPageToCanvas }) =>
          isTiled
            ? renderPdfPageRegionToCanvas(
                pdfAssetId,
                pdfPageIndex,
                pdfCanvas,
                pageWidth,
                scale,
                { sx: Math.round(tileOffX * scale), sy: Math.round(tileOffY * scale) },
                () => cancelled,
                abortController.signal
              )
            : renderPdfPageToCanvas(
                pdfAssetId,
                pdfPageIndex,
                pdfCanvas,
                pageWidth,
                scale,
                () => cancelled,
                abortController.signal
              )
        )
        .then(() => {
          if (cancelled) return;
          ctx.save();
          if (darkMode) {
            ctx.filter = 'invert(0.88) hue-rotate(180deg)';
          }
          ctx.drawImage(pdfCanvas, 0, 0);
          ctx.restore();
        })
        .catch(() => {
          // PDF page render failed silently
        })
        .finally(() => {
          pdfCanvas.width = 0;
          pdfCanvas.height = 0;
        });
    }

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [
    bgCanvasRef,
    isVisible,
    canvasEpoch,
    pageWidth,
    pageHeight,
    template,
    lineSpacing,
    customTemplateAssetId,
    pdfAssetId,
    pdfPageIndex,
    themeId,
    darkMode,
    getPixelScale,
    triggerCanvasRemount,
    canvasRecoveryRetriesRef,
    effectiveTile.tiled,
    effectiveTile.x,
    effectiveTile.y,
    effectiveTile.w,
    effectiveTile.h,
  ]);
}
