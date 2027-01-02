import { useEffect, useRef, useState } from 'react';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  Check,
  Crop,
  Eye,
  Lock,
  LockOpen,
  MoonStars,
  Trash,
  X,
} from '@phosphor-icons/react';
import { useShallow } from 'zustand/react/shallow';
import {
  computeCroppedBlockPatch,
  computeResetCropPatch,
  MIN_CROP_FRACTION,
} from '../../engine/imageCrop';
import { useT } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import type { ImageBlock, ImageCropRect } from '../../types/note';
import {
  createDragEdgeAutoScroller,
  findCrossPageDropTarget,
  setCrossPageDropHighlight,
} from './crossPageDrop';
import { computeRotatedImageResize } from './imageBlockGeometry';

export function ImageBlockOverlay({
  pageId,
  pageWidth,
  pageHeight,
  block,
  zoom,
  isSelected,
  interactive,
  onSnapPosition,
  onDragEnd,
}: {
  pageId: string;
  pageWidth?: number;
  pageHeight?: number;
  block: ImageBlock;
  zoom: number;
  isSelected: boolean;
  interactive: boolean;
  onSnapPosition?: (moving: {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }) => { x: number; y: number };
  onDragEnd?: () => void;
}) {
  const { t } = useT();
  const { updateImageBlock, moveImageBlockToPage, deleteImageBlock, snapshotHistory } = useAppStore(
    useShallow((s) => ({
      updateImageBlock: s.updateImageBlock,
      moveImageBlockToPage: s.moveImageBlockToPage,
      deleteImageBlock: s.deleteImageBlock,
      snapshotHistory: s.snapshotHistory,
    }))
  );
  const cleanupPointerRef = useRef<(() => void) | null>(null);
  const [cropping, setCropping] = useState(false);
  const [draftCrop, setDraftCrop] = useState<ImageCropRect>({
    x: 0.05,
    y: 0.05,
    width: 0.9,
    height: 0.9,
  });
  useEffect(() => () => cleanupPointerRef.current?.(), []);

  const isCropping = cropping && isSelected && !block.locked;

  useEffect(() => {
    if (!isCropping) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        setCropping(false);
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        updateImageBlock(pageId, block.id, computeCroppedBlockPatch(block, draftCrop));
        setCropping(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isCropping, block, draftCrop, pageId, updateImageBlock]);

  const startCropDrag = (
    handle: 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e',
    e: React.PointerEvent
  ) => {
    if (e.button !== 0 && e.pointerType !== 'pen') return;
    e.preventDefault();
    e.stopPropagation();
    cleanupPointerRef.current?.();
    const targetEl = e.currentTarget as HTMLElement;
    const pointerId = e.pointerId;
    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // Ignore pointer capture errors
    }
    const sx = e.clientX;
    const sy = e.clientY;
    const startRect = { ...draftCrop };
    const safeW = Math.max(1, block.width * Math.max(0.1, zoom));
    const safeH = Math.max(1, block.height * Math.max(0.1, zoom));
    const rad = (-(((block.rotation ?? 0) % 360) + 360) % 360) * (Math.PI / 180);
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);

    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      const dxScreen = mv.clientX - sx;
      const dyScreen = mv.clientY - sy;
      const dxLocal = (dxScreen * cosR - dyScreen * sinR) / safeW;
      const dyLocal = (dxScreen * sinR + dyScreen * cosR) / safeH;

      let left = startRect.x;
      let top = startRect.y;
      let right = startRect.x + startRect.width;
      let bottom = startRect.y + startRect.height;

      if (handle.includes('w')) {
        left = Math.max(0, Math.min(right - MIN_CROP_FRACTION, startRect.x + dxLocal));
      }
      if (handle.includes('e')) {
        right = Math.min(1, Math.max(left + MIN_CROP_FRACTION, startRect.x + startRect.width + dxLocal));
      }
      if (handle.includes('n')) {
        top = Math.max(0, Math.min(bottom - MIN_CROP_FRACTION, startRect.y + dyLocal));
      }
      if (handle.includes('s')) {
        bottom = Math.min(1, Math.max(top + MIN_CROP_FRACTION, startRect.y + startRect.height + dyLocal));
      }
      setDraftCrop({
        x: left,
        y: top,
        width: Math.max(MIN_CROP_FRACTION, right - left),
        height: Math.max(MIN_CROP_FRACTION, bottom - top),
      });
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try {
        if (targetEl.hasPointerCapture(pointerId)) targetEl.releasePointerCapture(pointerId);
      } catch {
        // Ignore
      }
      if (cleanupPointerRef.current === cleanup) {
        cleanupPointerRef.current = null;
      }
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      cleanup();
    };
    cleanupPointerRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const applyCrop = () => {
    updateImageBlock(pageId, block.id, computeCroppedBlockPatch(block, draftCrop));
    setCropping(false);
  };

  const resetCrop = () => {
    updateImageBlock(pageId, block.id, computeResetCropPatch(block));
    setCropping(false);
  };

  const handleDrag = (e: React.PointerEvent) => {
    if (!interactive || block.locked || isCropping) return;
    if (e.button !== 0 && e.pointerType !== 'pen') return;
    e.preventDefault();
    e.stopPropagation();
    cleanupPointerRef.current?.();
    const targetEl = e.currentTarget as HTMLElement;
    const pointerId = e.pointerId;
    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // Ignore if pointer capture unavailable
    }
    const sx = e.clientX;
    const sy = e.clientY;
    const ox = block.x;
    const oy = block.y;
    const safeZoom = Math.max(0.1, zoom);
    const rotNorm = (((block.rotation ?? 0) % 360) + 360) % 360;
    const isQuarterTurn = rotNorm === 90 || rotNorm === 270;
    const visW = isQuarterTurn ? block.height : block.width;
    const visH = isQuarterTurn ? block.width : block.height;
    const rotOffsetX = isQuarterTurn ? (block.width - block.height) / 2 : 0;
    const rotOffsetY = isQuarterTurn ? (block.height - block.width) / 2 : 0;
    const targetRect = targetEl.getBoundingClientRect();
    const grabOffsetX = Math.max(0, (sx - targetRect.left) / safeZoom);
    const grabOffsetY = Math.max(0, (sy - targetRect.top) / safeZoom);
    let snapshotted = false;
    let highlightedSurface: HTMLElement | null = null;
    let scrollOffsetX = 0;
    let scrollOffsetY = 0;

    const applyDragPos = (clientX: number, clientY: number) => {
      const dx = (clientX - sx + scrollOffsetX) / safeZoom;
      const dy = (clientY - sy + scrollOffsetY) / safeZoom;
      const dropTarget = findCrossPageDropTarget(
        clientX,
        clientY,
        pageId,
        safeZoom,
        grabOffsetX,
        grabOffsetY
      );
      highlightedSurface = setCrossPageDropHighlight(
        highlightedSurface,
        dropTarget?.element ?? null
      );
      const rawX = Math.max(-rotOffsetX, ox + dx);
      const rawY = Math.max(-rotOffsetY, oy + dy);
      const snappedVis =
        !dropTarget && onSnapPosition
          ? onSnapPosition({
              id: block.id,
              x: rawX + rotOffsetX,
              y: rawY + rotOffsetY,
              width: visW,
              height: visH,
            })
          : { x: rawX + rotOffsetX, y: rawY + rotOffsetY };
      const snapped = { x: snappedVis.x - rotOffsetX, y: snappedVis.y - rotOffsetY };
      if (dropTarget) onDragEnd?.();
      updateImageBlock(pageId, block.id, { x: snapped.x, y: snapped.y }, false);
    };

    const autoScroller = createDragEdgeAutoScroller((dScrollX, dScrollY, cx, cy) => {
      if (!snapshotted) return;
      scrollOffsetX += dScrollX;
      scrollOffsetY += dScrollY;
      applyDragPos(cx, cy);
    });

    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      const dx = (mv.clientX - sx + scrollOffsetX) / safeZoom;
      const dy = (mv.clientY - sy + scrollOffsetY) / safeZoom;
      if (!snapshotted) {
        if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5) return;
        snapshotHistory();
        snapshotted = true;
      }
      applyDragPos(mv.clientX, mv.clientY);
      autoScroller.update(mv.clientX, mv.clientY);
    };
    const cleanup = () => {
      autoScroller.stop();
      highlightedSurface = setCrossPageDropHighlight(highlightedSurface, null);
      onDragEnd?.();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try {
        if (targetEl.hasPointerCapture(pointerId)) targetEl.releasePointerCapture(pointerId);
      } catch {
        // Ignore
      }
      if (cleanupPointerRef.current === cleanup) {
        cleanupPointerRef.current = null;
      }
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      const dropTarget = snapshotted
        ? findCrossPageDropTarget(
            up.clientX,
            up.clientY,
            pageId,
            safeZoom,
            grabOffsetX,
            grabOffsetY
          )
        : null;
      const rawFinalX = Math.max(-rotOffsetX, ox + (up.clientX - sx + scrollOffsetX) / safeZoom);
      const rawFinalY = Math.max(-rotOffsetY, oy + (up.clientY - sy + scrollOffsetY) / safeZoom);
      const finalVis =
        snapshotted && !dropTarget && onSnapPosition
          ? onSnapPosition({
              id: block.id,
              x: rawFinalX + rotOffsetX,
              y: rawFinalY + rotOffsetY,
              width: visW,
              height: visH,
            })
          : { x: rawFinalX + rotOffsetX, y: rawFinalY + rotOffsetY };
      const finalPos = { x: finalVis.x - rotOffsetX, y: finalVis.y - rotOffsetY };
      cleanup();
      if (snapshotted) {
        if (dropTarget) {
          moveImageBlockToPage(
            pageId,
            dropTarget.pageId,
            block.id,
            dropTarget.x - rotOffsetX,
            dropTarget.y - rotOffsetY,
            false
          );
          return;
        }
        updateImageBlock(pageId, block.id, { x: finalPos.x, y: finalPos.y }, false);
      }
    };
    cleanupPointerRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleResize = (e: React.PointerEvent) => {
    if (block.locked) return;
    if (e.button !== 0 && e.pointerType !== 'pen') return;
    e.preventDefault();
    e.stopPropagation();
    cleanupPointerRef.current?.();
    const targetEl = e.currentTarget as HTMLElement;
    const pointerId = e.pointerId;
    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // Ignore
    }
    const sx = e.clientX;
    const sy = e.clientY;
    const safeZoom = Math.max(0.1, zoom);
    const origin = {
      x: block.x,
      y: block.y,
      width: block.width,
      height: block.height,
      rotation: block.rotation,
    };
    let snapshotted = false;

    const computePatch = (clientX: number, clientY: number, shiftKey: boolean) => {
      const rawDx = (clientX - sx) / safeZoom;
      const rawDy = (clientY - sy) / safeZoom;
      return computeRotatedImageResize(origin, rawDx, rawDy, shiftKey);
    };

    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      if (!snapshotted) {
        if (Math.abs(mv.clientX - sx) <= 0.5 && Math.abs(mv.clientY - sy) <= 0.5) return;
        snapshotHistory();
        snapshotted = true;
      }
      updateImageBlock(pageId, block.id, computePatch(mv.clientX, mv.clientY, mv.shiftKey), false);
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try {
        if (targetEl.hasPointerCapture(pointerId)) targetEl.releasePointerCapture(pointerId);
      } catch {
        // Ignore
      }
      if (cleanupPointerRef.current === cleanup) {
        cleanupPointerRef.current = null;
      }
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      cleanup();
      if (snapshotted) {
        updateImageBlock(pageId, block.id, computePatch(up.clientX, up.clientY, up.shiftKey), false);
      }
    };
    cleanupPointerRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const cycleOpacity = () => {
    const cur = block.opacity ?? 1;
    const next = cur > 0.75 ? 0.6 : cur > 0.4 ? 0.3 : 1;
    updateImageBlock(pageId, block.id, { opacity: next });
  };

  const rotate90 = () => {
    const next = ((block.rotation ?? 0) + 90) % 360;
    updateImageBlock(pageId, block.id, { rotation: next });
  };

  const toggleLock = () => {
    updateImageBlock(pageId, block.id, { locked: !block.locked });
  };

  const toggleSmartDark = () => {
    updateImageBlock(pageId, block.id, { smartDarkInvert: !block.smartDarkInvert });
  };

  const toolbarWidthPx = 176;
  const toolbarHeightPx = 44;
  const rotNorm = (((block.rotation ?? 0) % 360) + 360) % 360;
  const isQuarterTurn = rotNorm === 90 || rotNorm === 270;
  const rawW = block.width * zoom;
  const rawH = block.height * zoom;
  const visW = isQuarterTurn ? rawH : rawW;
  const visH = isQuarterTurn ? rawW : rawH;
  const cx = (block.x + block.width / 2) * zoom;
  const cy = (block.y + block.height / 2) * zoom;
  const visLeft = cx - visW / 2;
  const visTop = cy - visH / 2;

  let toolbarVClass = '-bottom-10';
  let toolbarHClass = 'left-0';
  if (typeof pageHeight === 'number' && typeof pageWidth === 'number') {
    const pageWpx = pageWidth * zoom;
    const pageHpx = pageHeight * zoom;
    const fitsBelow = visTop + visH + toolbarHeightPx <= pageHpx;
    const fitsAbove = visTop >= toolbarHeightPx;
    const inside = !fitsBelow && !fitsAbove;
    toolbarVClass = fitsBelow ? '-bottom-10' : fitsAbove ? '-top-10' : 'bottom-1.5';
    const alignRight = visLeft + toolbarWidthPx > pageWpx;
    toolbarHClass = alignRight
      ? inside
        ? 'right-1.5'
        : 'right-0'
      : inside
        ? 'left-1.5'
        : 'left-0';
  }

  return (
    <div
      style={{
        left: visLeft,
        top: visTop,
        width: visW,
        height: visH,
      }}
      className="group pointer-events-none absolute z-[5]"
    >
      <div
        onPointerDown={handleDrag}
        style={{
          left: (visW - rawW) / 2,
          top: (visH - rawH) / 2,
          width: rawW,
          height: rawH,
          transform: rotNorm ? `rotate(${rotNorm}deg)` : undefined,
          transformOrigin: 'center center',
          touchAction: 'none',
        }}
        className={`absolute rounded transition-shadow ${
          !interactive
            ? 'pointer-events-none'
            : block.locked
              ? isSelected
                ? 'pointer-events-auto cursor-default ring-2 ring-amber-500/90'
                : 'pointer-events-none'
              : isSelected
                ? 'pointer-events-auto cursor-move ring-2 ring-blue-500'
                : 'pointer-events-auto cursor-move hover:ring-1 hover:ring-blue-400/70'
        }`}
      >
        {!block.locked && !isCropping && (
          <div
            onPointerDown={handleResize}
            title={t('page.resizeProportional')}
            className={`absolute bottom-0 right-0 h-3.5 w-3.5 cursor-nwse-resize rounded-tl bg-blue-600 ${
              isSelected ? 'block' : 'hidden group-hover:block'
            }`}
          />
        )}
        {isCropping && (
          <div
            data-testid="image-crop-overlay"
            onPointerDown={(e) => e.stopPropagation()}
            className="pointer-events-auto absolute inset-0 z-20 overflow-hidden rounded"
          >
            {/* Dimmed outside regions */}
            <div
              className="pointer-events-none absolute inset-x-0 top-0 bg-black/45"
              style={{ height: `${draftCrop.y * 100}%` }}
            />
            <div
              className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/45"
              style={{ height: `${Math.max(0, (1 - draftCrop.y - draftCrop.height) * 100)}%` }}
            />
            <div
              className="pointer-events-none absolute left-0 bg-black/45"
              style={{
                top: `${draftCrop.y * 100}%`,
                height: `${draftCrop.height * 100}%`,
                width: `${draftCrop.x * 100}%`,
              }}
            />
            <div
              className="pointer-events-none absolute right-0 bg-black/45"
              style={{
                top: `${draftCrop.y * 100}%`,
                height: `${draftCrop.height * 100}%`,
                width: `${Math.max(0, (1 - draftCrop.x - draftCrop.width) * 100)}%`,
              }}
            />
            {/* Active crop frame + drag handles */}
            <div
              style={{
                left: `${draftCrop.x * 100}%`,
                top: `${draftCrop.y * 100}%`,
                width: `${draftCrop.width * 100}%`,
                height: `${draftCrop.height * 100}%`,
              }}
              className="absolute border-2 border-white shadow-[0_0_0_1px_rgba(37,99,235,0.9)]"
            >
              <div
                data-testid="image-crop-handle-nw"
                onPointerDown={(e) => startCropDrag('nw', e)}
                className="absolute -left-2 -top-2 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-blue-600 bg-white shadow"
              />
              <div
                data-testid="image-crop-handle-ne"
                onPointerDown={(e) => startCropDrag('ne', e)}
                className="absolute -right-2 -top-2 h-4 w-4 cursor-nesw-resize rounded-full border-2 border-blue-600 bg-white shadow"
              />
              <div
                data-testid="image-crop-handle-sw"
                onPointerDown={(e) => startCropDrag('sw', e)}
                className="absolute -bottom-2 -left-2 h-4 w-4 cursor-nesw-resize rounded-full border-2 border-blue-600 bg-white shadow"
              />
              <div
                data-testid="image-crop-handle-se"
                onPointerDown={(e) => startCropDrag('se', e)}
                className="absolute -bottom-2 -right-2 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-blue-600 bg-white shadow"
              />
              <div
                onPointerDown={(e) => startCropDrag('n', e)}
                className="absolute -top-1.5 left-1/2 h-3 w-8 -translate-x-1/2 cursor-ns-resize rounded-full bg-white/95 ring-1 ring-blue-600"
              />
              <div
                onPointerDown={(e) => startCropDrag('s', e)}
                className="absolute -bottom-1.5 left-1/2 h-3 w-8 -translate-x-1/2 cursor-ns-resize rounded-full bg-white/95 ring-1 ring-blue-600"
              />
              <div
                onPointerDown={(e) => startCropDrag('w', e)}
                className="absolute -left-1.5 top-1/2 h-8 w-3 -translate-y-1/2 cursor-ew-resize rounded-full bg-white/95 ring-1 ring-blue-600"
              />
              <div
                onPointerDown={(e) => startCropDrag('e', e)}
                className="absolute -right-1.5 top-1/2 h-8 w-3 -translate-y-1/2 cursor-ew-resize rounded-full bg-white/95 ring-1 ring-blue-600"
              />
            </div>
          </div>
        )}
      </div>

      {/* Upright floating toolbar independent of image rotation */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className={`pointer-events-auto absolute z-10 ${toolbarVClass} ${toolbarHClass} items-center gap-1 whitespace-nowrap rounded-lg border border-zinc-200 bg-white/95 px-1.5 py-1 shadow-md backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 ${
          isSelected || isCropping ? 'flex' : 'hidden group-hover:flex'
        }`}
      >
        {isCropping ? (
          <>
            <button
              type="button"
              data-testid="image-crop-apply-btn"
              onClick={applyCrop}
              title={t('page.applyCrop')}
              className="inline-flex h-6 items-center gap-1 rounded bg-blue-600 px-2 text-[11px] font-semibold text-white hover:bg-blue-700"
            >
              <Check size={12} weight="bold" />
              <span>{t('page.applyCrop')}</span>
            </button>
            {block.crop && (
              <button
                type="button"
                data-testid="image-crop-reset-btn"
                onClick={resetCrop}
                title={t('page.resetCrop')}
                className="flex h-6 w-6 items-center justify-center rounded text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <ArrowCounterClockwise size={13} />
              </button>
            )}
            <button
              type="button"
              data-testid="image-crop-cancel-btn"
              onClick={() => setCropping(false)}
              title={t('page.cancelCrop')}
              className="flex h-6 w-6 items-center justify-center rounded text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <X size={13} />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              data-testid="image-smart-dark-btn"
              aria-pressed={Boolean(block.smartDarkInvert)}
              onClick={toggleSmartDark}
              title={block.smartDarkInvert ? t('page.smartDarkActive') : t('page.smartDark')}
              className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${
                block.smartDarkInvert
                  ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300'
                  : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
              }`}
            >
              <MoonStars size={13} weight={block.smartDarkInvert ? 'fill' : 'regular'} />
            </button>
            {!block.locked && (
              <button
                type="button"
                data-testid="image-crop-btn"
                onClick={() => {
                  setDraftCrop({ x: 0.05, y: 0.05, width: 0.9, height: 0.9 });
                  setCropping(true);
                }}
                title={t('page.cropImage')}
                className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${
                  block.crop
                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                <Crop size={13} />
              </button>
            )}
            <button
              type="button"
              onClick={rotate90}
              title={t('page.rotateImage')}
              className="flex h-6 w-6 items-center justify-center rounded text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <ArrowClockwise size={13} />
            </button>
            <button
              type="button"
              onClick={cycleOpacity}
              title={t('page.imageOpacity', { pct: Math.round((block.opacity ?? 1) * 100) })}
              className="flex h-6 items-center gap-0.5 rounded px-1 text-[10px] font-semibold text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <Eye size={12} />
              <span>{Math.round((block.opacity ?? 1) * 100)}%</span>
            </button>
            <button
              type="button"
              onClick={toggleLock}
              title={block.locked ? t('page.unlockImage') : t('page.lockImage')}
              className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${
                block.locked
                  ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                  : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
              }`}
            >
              {block.locked ? <Lock size={13} weight="fill" /> : <LockOpen size={13} />}
            </button>
            <button
              type="button"
              onClick={() => deleteImageBlock(pageId, block.id)}
              title={t('page.deleteImage')}
              className="flex h-6 w-6 items-center justify-center rounded text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50"
            >
              <Trash size={13} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
