import {
  INKFOLIO_WEB_CLIP_MIME,
  computeImageSignatureFromBlob,
  imageSignaturesMatch,
} from '../../engine/imageRender';
import type { SelectionClipboard } from '../../store/selectionActions';
import { useAppStore } from '../../store/useAppStore';
import type { TextBlock } from '../../types/note';

export function buildPastedTextBlock(
  text: string,
  pageWidth = 794,
  pageHeight = 1123,
  anchorX?: number,
  anchorY?: number
): Omit<TextBlock, 'id'> {
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  const lines = normalized.split('\n');
  const maxLineLen = lines.reduce((m, line) => Math.max(m, line.length), 0);
  const estWidth = Math.max(240, Math.min(520, Math.round(maxLineLen * 9 + 40)));
  const estLines = lines.reduce(
    (sum, line) => sum + Math.max(1, Math.ceil(line.length / Math.max(20, Math.floor((estWidth - 24) / 8.5)))),
    0
  );
  const estHeight = Math.max(64, Math.min(420, estLines * 24 + 28));
  const width = Math.min(estWidth, Math.max(160, pageWidth - 32));
  const height = Math.min(estHeight, Math.max(64, pageHeight - 32));
  const rawX = anchorX !== undefined ? anchorX : 72;
  const rawY = anchorY !== undefined ? anchorY : 96;
  const x = Math.max(12, Math.min(Math.max(12, pageWidth - width - 12), rawX));
  const y = Math.max(12, Math.min(Math.max(12, pageHeight - height - 12), rawY));
  return {
    x,
    y,
    width,
    height,
    content: normalized,
    fontSize: 16,
    fontFamily: 'sans',
    color: '#18181b',
    bgColor: 'transparent',
  };
}

export function sanitizeImageExtension(mimeType: string): string {
  const subtype = (mimeType.split('/')[1] ?? '').split(';')[0].trim().toLowerCase();
  const base = subtype.split('+')[0];
  const cleaned = base.replace(/[^a-z0-9]/g, '');
  return cleaned || 'png';
}

export interface PasteAtPositionOptions {
  pageId: string;
  anchorX: number;
  anchorY: number;
  getInternalClip: () => SelectionClipboard | null;
  pasteClipboard: (pageId: string, anchor: { x: number; y: number }) => void;
  addImageFromFile: (pageId: string, file: File, x: number, y: number) => Promise<void>;
  addTextFromClipboard?: (pageId: string, text: string, x: number, y: number) => void;
  showToast: (msg: string) => void;
  emptyMessage: string;
}

export async function pasteClipboardAtPosition({
  pageId,
  anchorX,
  anchorY,
  getInternalClip,
  pasteClipboard,
  addImageFromFile,
  addTextFromClipboard,
  showToast,
  emptyMessage,
}: PasteAtPositionOptions): Promise<void> {
  const internalClip = getInternalClip();

  // 1. Inspect the live system clipboard first so newly copied screenshots/images/text win over stale in-app clipboard
  if (typeof navigator !== 'undefined' && navigator.clipboard?.read) {
    try {
      const items = await navigator.clipboard.read();
      let hasInkfolioMarker = false;
      let imageItem: { item: ClipboardItem; type: string } | null = null;
      let externalPlainText = '';

      for (const item of items) {
        if (item.types.includes(INKFOLIO_WEB_CLIP_MIME)) {
          try {
            const webBlob = await item.getType(INKFOLIO_WEB_CLIP_MIME);
            const webText = await webBlob.text();
            if (webText.startsWith('inkfolio:selection:')) {
              hasInkfolioMarker = true;
            }
          } catch {
            // Ignore unreadable custom clipboard flavor
          }
        }
        if (item.types.includes('text/plain')) {
          try {
            const textBlob = await item.getType('text/plain');
            const text = await textBlob.text();
            if (text.startsWith('inkfolio:selection:')) {
              hasInkfolioMarker = true;
            } else if (!externalPlainText && text.trim().length > 0) {
              externalPlainText = text;
            }
          } catch {
            // Ignore unreadable text flavor
          }
        }
        if (!imageItem) {
          const imgType = item.types.find((type) => type.startsWith('image/'));
          if (imgType) {
            imageItem = { item, type: imgType };
          }
        }
      }

      const preferRecentUnsyncedInternal =
        Boolean(internalClip) &&
        !internalClip!.markerSynced &&
        Date.now() - internalClip!.copiedAt < 8000;

      if ((hasInkfolioMarker || preferRecentUnsyncedInternal) && internalClip) {
        pasteClipboard(pageId, { x: anchorX, y: anchorY });
        return;
      }

      if (imageItem) {
        const blob = await imageItem.item.getType(imageItem.type);
        if (internalClip?.osImageSig && !internalClip.customFormatSynced) {
          const sig = await computeImageSignatureFromBlob(blob);
          if (imageSignaturesMatch(sig, internalClip.osImageSig)) {
            pasteClipboard(pageId, { x: anchorX, y: anchorY });
            return;
          }
        }
        const ext = sanitizeImageExtension(imageItem.type);
        const file = new File([blob], `clipboard-${Date.now()}.${ext}`, {
          type: imageItem.type,
        });
        await addImageFromFile(pageId, file, anchorX, anchorY);
        return;
      }

      if (externalPlainText && addTextFromClipboard) {
        addTextFromClipboard(pageId, externalPlainText, anchorX, anchorY);
        return;
      }
    } catch {
      // Permission denied or ClipboardItem read unsupported; try readText or internal clipboard below
    }
  }

  if (
    addTextFromClipboard &&
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.readText === 'function'
  ) {
    try {
      const text = await navigator.clipboard.readText();
      if (text.startsWith('inkfolio:selection:') && internalClip) {
        pasteClipboard(pageId, { x: anchorX, y: anchorY });
        return;
      }
      if (text.trim().length > 0 && !text.startsWith('inkfolio:selection:')) {
        addTextFromClipboard(pageId, text, anchorX, anchorY);
        return;
      }
    } catch {
      // Ignore readText permission failure
    }
  }

  // 2. Fallback to internal InkFolio clipboard (strokes / text / copied blocks)
  if (internalClip) {
    pasteClipboard(pageId, { x: anchorX, y: anchorY });
  } else {
    showToast(emptyMessage);
  }
}

export interface WindowPasteEventOptions {
  targetPageId: string | undefined;
  getInternalClip: () => SelectionClipboard | null;
  pasteClipboard: (pageId: string) => void;
  addImageFromFile: (pageId: string, file: File) => Promise<void>;
  addTextFromClipboard?: (pageId: string, text: string) => void;
  showToast?: (msg: string) => void;
}

export function handleWindowPasteEvent(
  e: ClipboardEvent,
  {
    targetPageId,
    getInternalClip,
    pasteClipboard,
    addImageFromFile,
    addTextFromClipboard,
    showToast,
  }: WindowPasteEventOptions
): void {
  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
  ) {
    return;
  }
  if (!targetPageId) return;

  const items = Array.from(e.clipboardData?.items ?? []);
  const plainText = e.clipboardData?.getData('text/plain') || '';
  const customMarker = e.clipboardData?.getData(INKFOLIO_WEB_CLIP_MIME) || '';
  const internalClip = getInternalClip();
  const hasMarker =
    plainText.startsWith('inkfolio:selection:') ||
    customMarker.startsWith('inkfolio:selection:');
  const shouldPreferInternal =
    Boolean(internalClip) &&
    (hasMarker || (!internalClip!.markerSynced && Date.now() - internalClip!.copiedAt < 8000));

  if (shouldPreferInternal) {
    e.preventDefault();
    pasteClipboard(targetPageId);
    return;
  }

  const imgItem = items.find((it) => it.type.startsWith('image/'));
  if (imgItem) {
    const file = imgItem.getAsFile();
    if (file) {
      e.preventDefault();
      const handlePasteError = (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (showToast) {
          showToast(msg);
        } else {
          useAppStore.getState().showToast(msg);
        }
      };
      if (internalClip?.osImageSig) {
        void computeImageSignatureFromBlob(file)
          .then((sig) => {
            if (imageSignaturesMatch(sig, internalClip.osImageSig)) {
              pasteClipboard(targetPageId);
              return;
            }
            return addImageFromFile(targetPageId, file);
          })
          .catch(handlePasteError);
      } else {
        void addImageFromFile(targetPageId, file).catch(handlePasteError);
      }
      return;
    }
  }

  if (plainText.trim().length > 0 && !hasMarker && addTextFromClipboard) {
    e.preventDefault();
    addTextFromClipboard(targetPageId, plainText);
    return;
  }

  if (internalClip) {
    e.preventDefault();
    pasteClipboard(targetPageId);
  }
}
