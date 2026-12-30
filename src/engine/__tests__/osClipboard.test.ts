import { afterEach, describe, expect, it, vi } from 'vitest';
import { blobToBase64 } from '../osClipboard';
import { syncImageBlockToOsClipboard } from '../../store/selectionActions';
import type { ImageBlock } from '../../types/note';

const SAMPLE_BLOCK: ImageBlock = {
  id: 'ib-test-1',
  assetId: 'img-test-1',
  x: 10,
  y: 20,
  width: 100,
  height: 60,
  smartDarkInvert: true,
};

describe('osClipboard and syncImageBlockToOsClipboard', () => {
  const origClipboard = navigator.clipboard;
  const origClipboardItem = (globalThis as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;

  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: origClipboard,
      configurable: true,
      writable: true,
    });
    if (origClipboardItem === undefined) {
      delete (globalThis as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;
    } else {
      Object.defineProperty(globalThis, 'ClipboardItem', {
        value: origClipboardItem,
        configurable: true,
        writable: true,
      });
    }
    vi.restoreAllMocks();
  });

  it('blobToBase64 encodes PNG bytes accurately', async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const blob = new Blob([bytes], { type: 'image/png' });
    const b64 = await blobToBase64(blob);
    expect(b64).toBe(Buffer.from(bytes).toString('base64'));
  });

  it('writes image/png via navigator.clipboard.write and marks markerSynced=true', async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);

    class FakeClipboardItem {
      readonly types: string[];
      readonly items: Record<string, Blob | Promise<Blob>>;
      constructor(items: Record<string, Blob | Promise<Blob>>) {
        this.items = items;
        this.types = Object.keys(items);
      }
      async getType(type: string): Promise<Blob> {
        return await this.items[type];
      }
    }

    Object.defineProperty(globalThis, 'ClipboardItem', {
      value: FakeClipboardItem,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(navigator, 'clipboard', {
      value: { write, writeText },
      configurable: true,
      writable: true,
    });

    const patches: Record<string, unknown>[] = [];
    const pngBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' });
    const ok = await syncImageBlockToOsClipboard(
      SAMPLE_BLOCK,
      12345,
      (patch) => patches.push(patch),
      { preRenderedPngBlob: pngBlob }
    );

    expect(ok).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
    const firstArg = write.mock.calls[0][0] as FakeClipboardItem[];
    expect(firstArg[0].types.sort()).toEqual(['image/png', 'web application/x-inkfolio-clip']);
    expect(writeText).not.toHaveBeenCalled();
    expect(
      patches.some((p) => p.markerSynced === true && p.customFormatSynced === true)
    ).toBe(true);
  });

  it('does NOT overwrite OS clipboard with marker text when image write fails', async () => {
    const write = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    const writeText = vi.fn().mockResolvedValue(undefined);

    class FakeClipboardItem {
      readonly types: string[];
      constructor(items: Record<string, Blob | Promise<Blob>>) {
        this.types = Object.keys(items);
      }
    }

    Object.defineProperty(globalThis, 'ClipboardItem', {
      value: FakeClipboardItem,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(navigator, 'clipboard', {
      value: { write, writeText },
      configurable: true,
      writable: true,
    });

    const patches: Record<string, unknown>[] = [];
    const pngBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' });
    const ok = await syncImageBlockToOsClipboard(
      SAMPLE_BLOCK,
      99999,
      (patch) => patches.push(patch),
      { preRenderedPngBlob: pngBlob }
    );

    expect(ok).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
    expect(patches.some((p) => p.markerSynced === true)).toBe(false);
  });
});
