import { useEffect, useRef } from 'react';
import { ArrowClockwise, Eye, Lock, LockOpen, Trash } from '@phosphor-icons/react';
import { useT } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import type { ImageBlock } from '../../types/note';

export function ImageBlockOverlay({
  pageId,
  block,
  zoom,
  isSelected,
  interactive,
}: {
  pageId: string;
  block: ImageBlock;
  zoom: number;
  isSelected: boolean;
  interactive: boolean;
}) {
  const { t } = useT();
  const { updateImageBlock, deleteImageBlock, snapshotHistory } = useAppStore();
  const cleanupPointerRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanupPointerRef.current?.(), []);

  const handleDrag = (e: React.PointerEvent) => {
    if (!interactive || block.locked) return;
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
    let snapshotted = false;
    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      const dx = (mv.clientX - sx) / zoom;
      const dy = (mv.clientY - sy) / zoom;
      if (!snapshotted && (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5)) {
        snapshotHistory();
        snapshotted = true;
      }
      updateImageBlock(
        pageId,
        block.id,
        { x: Math.max(0, ox + dx), y: Math.max(0, oy + dy) },
        false
      );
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
        updateImageBlock(
          pageId,
          block.id,
          { x: Math.max(0, ox + (up.clientX - sx) / zoom), y: Math.max(0, oy + (up.clientY - sy) / zoom) },
          false
        );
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
    const ow = block.width;
    const oh = block.height;
    const ratio = ow / Math.max(1, oh);
    let snapshotted = false;

    const computeSize = (clientX: number, clientY: number, shiftKey: boolean) => {
      const dx = (clientX - sx) / zoom;
      const dy = (clientY - sy) / zoom;
      const minSide = 16;
      if (shiftKey) {
        return {
          width: Math.max(minSide, Math.round(ow + dx)),
          height: Math.max(minSide, Math.round(oh + dy)),
        };
      }
      if (Math.abs(dx) >= Math.abs(dy)) {
        const minW = Math.max(minSide, Math.round(minSide * ratio));
        const nw = Math.max(minW, Math.round(ow + dx));
        return { width: nw, height: Math.max(minSide, Math.round(nw / ratio)) };
      }
      const minH = Math.max(minSide, Math.round(minSide / ratio));
      const nh = Math.max(minH, Math.round(oh + dy));
      return { width: Math.max(minSide, Math.round(nh * ratio)), height: nh };
    };

    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      if (!snapshotted && (Math.abs(mv.clientX - sx) > 0.5 || Math.abs(mv.clientY - sy) > 0.5)) {
        snapshotHistory();
        snapshotted = true;
      }
      updateImageBlock(pageId, block.id, computeSize(mv.clientX, mv.clientY, mv.shiftKey), false);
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
        updateImageBlock(pageId, block.id, computeSize(up.clientX, up.clientY, up.shiftKey), false);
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

  return (
    <div
      onPointerDown={handleDrag}
      style={{
        left: block.x * zoom,
        top: block.y * zoom,
        width: block.width * zoom,
        height: block.height * zoom,
        transform: block.rotation ? `rotate(${block.rotation}deg)` : undefined,
        transformOrigin: 'center center',
        touchAction: 'none',
      }}
      className={`group absolute z-[5] rounded transition-all ${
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
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className={`absolute -top-9 right-0 items-center gap-1 rounded-lg border border-zinc-200 bg-white/95 px-1.5 py-1 shadow-md backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 ${
          isSelected ? 'flex' : 'hidden group-hover:flex'
        }`}
      >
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
      </div>
      {!block.locked && (
        <div
          onPointerDown={handleResize}
          title={t('page.resizeProportional')}
          className={`absolute bottom-0 right-0 h-3.5 w-3.5 cursor-nwse-resize rounded-tl bg-blue-600 ${
            isSelected ? 'block' : 'hidden group-hover:block'
          }`}
        />
      )}
    </div>
  );
}
