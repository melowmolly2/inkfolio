import { useEffect, useRef, type RefObject } from 'react';
import {
  classifyStrokeForReplay,
  type ReplayRecordingRef,
} from '../../engine/audioInkSync';
import {
  computePdfClipRenderScale,
  drawImageBlockOnContext,
  drawMissingImagePlaceholder,
  getCachedImageBlockDrawable,
  getImageBlockDrawable,
} from '../../engine/imageRender';
import { queryStrokesInRect } from '../../engine/spatialIndex';
import { renderStroke } from '../../engine/strokeRenderer';
import type { ImageBlock, Stroke } from '../../types/note';
import type { CanvasTileRect } from './usePdfBackgroundLayer';

export interface CommittedCanvasState {
  scale: number;
  width: number;
  height: number;
  tileX: number;
  tileY: number;
  tileW: number;
  tileH: number;
  darkMode: boolean;
  audioReplaySignature?: string;
  imageBlocks: ImageBlock[];
  strokes: Stroke[];
}

export interface AudioReplayCanvasFilter {
  recording: ReplayRecordingRef;
  currentOffsetMs: number;
  signature: string;
}

export interface UseCommittedCanvasLayerParams {
  committedCanvasRef: RefObject<HTMLCanvasElement | null>;
  committedStateRef: RefObject<CommittedCanvasState | null>;
  prepaintedStrokeRef: RefObject<Stroke | null>;
  isVisible: boolean;
  canvasEpoch: number;
  pageWidth: number;
  pageHeight: number;
  strokes: Stroke[];
  imageBlocks: ImageBlock[];
  darkMode: boolean;
  effectiveTile: CanvasTileRect;
  getPixelScale: (maxDimOverride?: number) => number;
  audioReplayFilter?: AudioReplayCanvasFilter | null;
}

const IMAGE_RETRY_DELAYS_MS = [350, 1200, 2800] as const;

/**
 * Renders committed image blocks and strokes onto the committed canvas layer,
 * with append-only fast path, spatial-index culling for tiled canvases,
 * chunked rAF painting for large pages, and resilient image retry hydration.
 */
export function useCommittedCanvasLayer({
  committedCanvasRef,
  committedStateRef,
  prepaintedStrokeRef,
  isVisible,
  canvasEpoch,
  pageWidth,
  pageHeight,
  strokes: pageStrokes,
  imageBlocks: pageImageBlocks,
  darkMode,
  effectiveTile,
  getPixelScale,
  audioReplayFilter,
}: UseCommittedCanvasLayerParams): void {
  const committedRafRef = useRef<number | null>(null);
  const replaySignature = audioReplayFilter?.signature ?? '';

  useEffect(() => {
    if (!isVisible) return;
    const canvas = committedCanvasRef.current;
    if (!canvas) return;

    const tile = {
      x: effectiveTile.x,
      y: effectiveTile.y,
      w: effectiveTile.w,
      h: effectiveTile.h,
      tiled: effectiveTile.tiled,
    };
    const scale = getPixelScale();
    const targetW = Math.max(1, Math.round(tile.w * scale));
    const targetH = Math.max(1, Math.round(tile.h * scale));

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (committedRafRef.current !== null) {
      window.cancelAnimationFrame(committedRafRef.current);
      committedRafRef.current = null;
    }

    const prev = committedStateRef.current;
    const canAppendOnly =
      prev !== null &&
      canvas.width === targetW &&
      canvas.height === targetH &&
      prev.scale === scale &&
      prev.width === pageWidth &&
      prev.height === pageHeight &&
      prev.tileX === tile.x &&
      prev.tileY === tile.y &&
      prev.tileW === tile.w &&
      prev.tileH === tile.h &&
      prev.darkMode === darkMode &&
      (prev.audioReplaySignature ?? '') === replaySignature &&
      prev.imageBlocks === pageImageBlocks &&
      pageStrokes.length > prev.strokes.length &&
      prev.strokes.every((s, i) => pageStrokes[i] === s);

    if (canAppendOnly) {
      const prepainted = prepaintedStrokeRef.current;
      prepaintedStrokeRef.current = null;
      ctx.save();
      ctx.scale(scale, scale);
      if (tile.tiled) {
        ctx.translate(-tile.x, -tile.y);
      }
      for (let i = prev.strokes.length; i < pageStrokes.length; i++) {
        const s = pageStrokes[i];
        if (prepainted && s === prepainted) continue;
        if (
          tile.tiled &&
          (s.bbox.maxX < tile.x - 16 ||
            s.bbox.minX > tile.x + tile.w + 16 ||
            s.bbox.maxY < tile.y - 16 ||
            s.bbox.minY > tile.y + tile.h + 16)
        ) {
          continue;
        }
        renderStroke(ctx, s, darkMode);
      }
      ctx.restore();
      committedStateRef.current = {
        scale,
        width: pageWidth,
        height: pageHeight,
        tileX: tile.x,
        tileY: tile.y,
        tileW: tile.w,
        tileH: tile.h,
        darkMode,
        audioReplaySignature: replaySignature,
        imageBlocks: pageImageBlocks,
        strokes: pageStrokes,
      };
      return;
    }

    prepaintedStrokeRef.current = null;
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    committedStateRef.current = null;

    let cancelled = false;
    let retryTimer: number | null = null;

    const paintSynchronouslyOrChunked = (
      imgs: (HTMLImageElement | HTMLCanvasElement | null)[],
      opts?: { commitState?: boolean; drawMissingPlaceholder?: boolean }
    ) => {
      if (cancelled) return;
      const shouldCommit = opts?.commitState !== false;
      const showMissing = Boolean(opts?.drawMissingPlaceholder);
      if (committedRafRef.current !== null) {
        window.cancelAnimationFrame(committedRafRef.current);
        committedRafRef.current = null;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (imgs.length > 0) {
        ctx.save();
        ctx.scale(scale, scale);
        if (tile.tiled) {
          ctx.translate(-tile.x, -tile.y);
        }
        pageImageBlocks.forEach((ib, idx) => {
          const drawable = imgs[idx];
          if (!drawable) {
            if (showMissing) {
              drawMissingImagePlaceholder(ctx, ib, darkMode);
            }
            return;
          }
          drawImageBlockOnContext(ctx, ib, drawable, darkMode);
        });
        ctx.restore();
      }

      // Use spatial index viewport culling when rendering a tiled region of a large/infinite canvas
      const strokesToDraw = tile.tiled
        ? queryStrokesInRect(
            pageStrokes,
            tile.x - 16,
            tile.y - 16,
            tile.x + tile.w + 16,
            tile.y + tile.h + 16
          )
        : pageStrokes;

      const shouldDrawStroke = (s: Stroke) =>
        !tile.tiled ||
        !(
          s.bbox.maxX < tile.x - 16 ||
          s.bbox.minX > tile.x + tile.w + 16 ||
          s.bbox.maxY < tile.y - 16 ||
          s.bbox.minY > tile.y + tile.h + 16
        );

      const commitSnapshot = () => {
        if (!shouldCommit) return;
        committedStateRef.current = {
          scale,
          width: pageWidth,
          height: pageHeight,
          tileX: tile.x,
          tileY: tile.y,
          tileW: tile.w,
          tileH: tile.h,
          darkMode,
          audioReplaySignature: replaySignature,
          imageBlocks: pageImageBlocks,
          strokes: pageStrokes,
        };
      };

      const activeReplay = audioReplayFilter ?? null;
      const drawCommittedStroke = (s: Stroke) => {
        if (activeReplay) {
          const phase = classifyStrokeForReplay(
            s,
            activeReplay.recording,
            activeReplay.currentOffsetMs
          );
          if (phase === 'future') {
            ctx.save();
            ctx.globalAlpha = 0.16;
            renderStroke(ctx, s, darkMode);
            ctx.restore();
            return;
          }
        }
        renderStroke(ctx, s, darkMode);
      };

      if (strokesToDraw.length <= 150) {
        ctx.save();
        ctx.scale(scale, scale);
        if (tile.tiled) {
          ctx.translate(-tile.x, -tile.y);
        }
        for (const stroke of strokesToDraw) {
          if (shouldDrawStroke(stroke)) {
            drawCommittedStroke(stroke);
          }
        }
        ctx.restore();
        commitSnapshot();
        return;
      }

      let idx = 0;
      const paintSlice = (budgetMs: number) => {
        const t0 = performance.now();
        ctx.save();
        ctx.scale(scale, scale);
        if (tile.tiled) {
          ctx.translate(-tile.x, -tile.y);
        }
        while (idx < strokesToDraw.length) {
          const s = strokesToDraw[idx++];
          if (shouldDrawStroke(s)) {
            drawCommittedStroke(s);
          }
          if (idx % 24 === 0 && performance.now() - t0 > budgetMs) {
            break;
          }
        }
        ctx.restore();
      };

      // Paint first 14ms synchronously so cached Path2D pages redraw with zero blank flicker
      paintSlice(14);
      if (idx >= strokesToDraw.length) {
        commitSnapshot();
        return;
      }

      const stepChunk = () => {
        if (cancelled) return;
        paintSlice(12);
        if (idx < strokesToDraw.length) {
          committedRafRef.current = window.requestAnimationFrame(stepChunk);
        } else {
          committedRafRef.current = null;
          commitSnapshot();
        }
      };
      committedRafRef.current = window.requestAnimationFrame(stepChunk);
    };

    if (pageImageBlocks.length === 0) {
      paintSynchronouslyOrChunked([], { commitState: true, drawMissingPlaceholder: false });
    } else {
      const scales = pageImageBlocks.map((ib) =>
        ib.pdfClip ? computePdfClipRenderScale(ib, scale) : 2
      );
      const cached = pageImageBlocks.map((ib, idx) =>
        getCachedImageBlockDrawable(ib, scales[idx])
      );
      if (cached.every((d) => d !== null)) {
        paintSynchronouslyOrChunked(cached, { commitState: true, drawMissingPlaceholder: false });
      } else {
        // Paint cached images + strokes immediately so pending PDF clips never blank the page
        paintSynchronouslyOrChunked(cached, { commitState: false, drawMissingPlaceholder: false });
        const handleResolved = (
          currentImgs: (HTMLImageElement | HTMLCanvasElement | null)[],
          prevImgs: (HTMLImageElement | HTMLCanvasElement | null)[],
          retryIdx: number
        ) => {
          if (cancelled) return;
          if (currentImgs.every((d) => d !== null)) {
            paintSynchronouslyOrChunked(currentImgs, {
              commitState: true,
              drawMissingPlaceholder: false,
            });
            return;
          }
          if (retryIdx >= IMAGE_RETRY_DELAYS_MS.length) {
            paintSynchronouslyOrChunked(currentImgs, {
              commitState: true,
              drawMissingPlaceholder: true,
            });
            return;
          }
          const newlyResolved = currentImgs.some(
            (img, idx) => img !== null && prevImgs[idx] === null
          );
          if (newlyResolved) {
            paintSynchronouslyOrChunked(currentImgs, {
              commitState: false,
              drawMissingPlaceholder: false,
            });
          }
          retryTimer = window.setTimeout(() => {
            retryTimer = null;
            if (cancelled) return;
            void Promise.all(
              pageImageBlocks.map(
                (ib, idx) => currentImgs[idx] ?? getImageBlockDrawable(ib, scales[idx])
              )
            ).then((nextImgs) => handleResolved(nextImgs, currentImgs, retryIdx + 1));
          }, IMAGE_RETRY_DELAYS_MS[retryIdx]);
        };

        void Promise.all(
          pageImageBlocks.map((ib, idx) => cached[idx] ?? getImageBlockDrawable(ib, scales[idx]))
        ).then((imgs) => handleResolved(imgs, cached, 0));
      }
    }

    return () => {
      cancelled = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (committedRafRef.current !== null) {
        window.cancelAnimationFrame(committedRafRef.current);
        committedRafRef.current = null;
      }
    };
  }, [
    committedCanvasRef,
    committedStateRef,
    prepaintedStrokeRef,
    isVisible,
    canvasEpoch,
    pageWidth,
    pageHeight,
    pageStrokes,
    pageImageBlocks,
    darkMode,
    getPixelScale,
    effectiveTile.tiled,
    effectiveTile.x,
    effectiveTile.y,
    effectiveTile.w,
    effectiveTile.h,
    audioReplayFilter,
    replaySignature,
  ]);
}
