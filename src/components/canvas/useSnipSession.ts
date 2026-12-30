import { useCallback, useEffect, useState } from 'react';
import { startSnipCaptureWithClipboard } from '../../engine/osClipboard';
import { useAppStore } from '../../store/useAppStore';
import type { Page } from '../../types/note';
import type { SnipRect } from './snipRect';

type StoreState = ReturnType<typeof useAppStore.getState>;

export interface UseSnipSessionParams {
  page: Page;
  activeTool: StoreState['activeTool'];
  isActivePage: boolean;
  copySnipBlock: StoreState['copySnipBlock'];
  pasteSnipToPageBelow: StoreState['pasteSnipToPageBelow'];
  showToast: StoreState['showToast'];
}

/**
 * Manages the interactive region-snip marquee state, OS clipboard capture,
 * paste-to-page-below workflow, and keyboard shortcuts (Esc / Ctrl+C / Enter).
 */
export function useSnipSession({
  page,
  activeTool,
  isActivePage,
  copySnipBlock,
  pasteSnipToPageBelow,
  showToast,
}: UseSnipSessionParams) {
  const [snipRect, setSnipRect] = useState<SnipRect | null>(null);
  const activeSnipRect = activeTool === 'snip' && isActivePage ? snipRect : null;
  const [snipBusy, setSnipBusy] = useState(false);

  const handleCopySnip = useCallback(() => {
    const target = activeSnipRect;
    if (!target || snipBusy) return;
    setSnipBusy(true);
    const { capturePromise, browserWritePromise, copiedAt } = startSnipCaptureWithClipboard(
      page,
      target
    );
    void capturePromise
      .then(({ block, pngBlob }) => {
        copySnipBlock(block, target.x, target.y, {
          preRenderedPngBlob: pngBlob,
          browserWritePromise,
          copiedAt,
        });
        setSnipRect(null);
      })
      .catch((err) => {
        showToast(err instanceof Error ? err.message : String(err));
      })
      .finally(() => setSnipBusy(false));
  }, [activeSnipRect, snipBusy, page, copySnipBlock, showToast]);

  const handlePasteSnipBelow = useCallback(() => {
    const target = activeSnipRect;
    if (!target || snipBusy) return;
    setSnipBusy(true);
    const { capturePromise, browserWritePromise, copiedAt } = startSnipCaptureWithClipboard(
      page,
      target
    );
    void capturePromise
      .then(({ block, pngBlob }) => {
        copySnipBlock(block, target.x, target.y, {
          preRenderedPngBlob: pngBlob,
          browserWritePromise,
          copiedAt,
          silentToast: true,
        });
        useAppStore.getState().setActiveTool('ballpoint');
        const destPageId = pasteSnipToPageBelow(page.id, block);
        setSnipRect(null);
        if (destPageId) {
          window.setTimeout(() => {
            document
              .getElementById(`page-${destPageId}`)
              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 80);
        }
      })
      .catch((err) => {
        showToast(err instanceof Error ? err.message : String(err));
      })
      .finally(() => setSnipBusy(false));
  }, [activeSnipRect, snipBusy, page, copySnipBlock, pasteSnipToPageBelow, showToast]);

  useEffect(() => {
    if (!activeSnipRect) return;
    const onKey = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setSnipRect(null);
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'c') {
        ev.preventDefault();
        ev.stopPropagation();
        handleCopySnip();
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        ev.stopPropagation();
        handlePasteSnipBelow();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [activeSnipRect, handleCopySnip, handlePasteSnipBelow]);

  return {
    activeSnipRect,
    snipBusy,
    setSnipRect,
    handleCopySnip,
    handlePasteSnipBelow,
  };
}
