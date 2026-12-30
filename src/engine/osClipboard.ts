import type { Page } from '../types/note';
import {
  INKFOLIO_WEB_CLIP_MIME,
  capturePageRegionSnip,
  renderImageBlockToOpaquePngBlob,
  type SnipCaptureResult,
} from './imageRender';

export interface BrowserClipboardWriteResult {
  imageSynced: boolean;
  customFormatSynced: boolean;
}

export function isTauriWindowsDesktop(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (!('__TAURI_INTERNALS__' in window)) return false;
  return /win/i.test(navigator.platform || navigator.userAgent);
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export async function writePngBlobToNativeWindowsClipboard(blob: Blob): Promise<boolean> {
  if (!isTauriWindowsDesktop()) return false;
  try {
    const pngBase64 = await blobToBase64(blob);
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('write_png_to_windows_clipboard', { pngBase64 });
    return true;
  } catch {
    return false;
  }
}

export async function writePngToBrowserClipboard(
  pngBlobOrPromise: Blob | Promise<Blob>,
  marker?: string
): Promise<BrowserClipboardWriteResult> {
  // Prevent unhandled Promise rejections when returning early or falling through clipboard tiers.
  if (!(pngBlobOrPromise instanceof Blob)) {
    void pngBlobOrPromise.catch(() => {});
  }

  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    return { imageSynced: false, customFormatSynced: false };
  }

  // Tier 1: PNG + custom web MIME (synchronously called before any await to preserve user gesture).
  if (marker) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'image/png': pngBlobOrPromise,
          [INKFOLIO_WEB_CLIP_MIME]: new Blob([marker], { type: INKFOLIO_WEB_CLIP_MIME }),
        }),
      ]);
      return { imageSynced: true, customFormatSynced: true };
    } catch {
      // Fall through to pure PNG retry when custom web MIME is unsupported by the host.
    }
  }

  // Tier 2: pure image/png
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlobOrPromise })]);
    return { imageSynced: true, customFormatSynced: false };
  } catch {
    // Fall through if the host rejects Promise<Blob> in ClipboardItem.
  }

  if (!(pngBlobOrPromise instanceof Blob)) {
    try {
      const resolved = await pngBlobOrPromise;
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': resolved })]);
      return { imageSynced: true, customFormatSynced: false };
    } catch {
      return { imageSynced: false, customFormatSynced: false };
    }
  }

  return { imageSynced: false, customFormatSynced: false };
}

export function startSnipCaptureWithClipboard(
  page: Page,
  rect: { x: number; y: number; width: number; height: number }
): {
  capturePromise: Promise<SnipCaptureResult>;
  browserWritePromise?: Promise<BrowserClipboardWriteResult>;
  copiedAt: number;
} {
  const copiedAt = Date.now();
  const marker = `inkfolio:selection:${copiedAt}`;
  const capturePromise = capturePageRegionSnip(page, rect);
  if (
    isTauriWindowsDesktop() ||
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    return { capturePromise, copiedAt };
  }
  const pngBlobPromise = capturePromise.then(async (res) => {
    const blob =
      res.pngBlob ??
      (await renderImageBlockToOpaquePngBlob(
        { ...res.block, id: 'snip-tmp', x: rect.x, y: rect.y },
        2
      ));
    if (!blob) {
      throw new Error('PNG render failed');
    }
    return blob;
  });
  const browserWritePromise = writePngToBrowserClipboard(pngBlobPromise, marker);
  return { capturePromise, browserWritePromise, copiedAt };
}
