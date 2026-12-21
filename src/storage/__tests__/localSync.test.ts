import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetRecord, Notebook } from '../../types/note';

const memDb = vi.hoisted(() => ({
  assets: new Map<string, AssetRecord>(),
  notebooks: new Map<string, Notebook>(),
}));

vi.mock('../db', () => ({
  getAsset: vi.fn(async (id: string) => memDb.assets.get(id)),
  saveAsset: vi.fn(async (record: AssetRecord) => {
    memDb.assets.set(record.id, record);
  }),
  saveNotebook: vi.fn(async (nb: Notebook) => {
    memDb.notebooks.set(nb.id, nb);
  }),
}));

import {
  cloudNotebookFileName,
  getLocalServerSyncStatus,
  hasDivergedNotebookContent,
  notebookBaseName,
  notebookToObsidianMarkdown,
  restoreSerializedPackage,
  serializeNotebookPackage,
} from '../localSync';

function makeSampleNotebook(overrides: Partial<Notebook> = {}): Notebook {
  const now = 1700000000000;
  return {
    id: 'nb-abcdef123456',
    title: 'Sổ tay thử nghiệm',
    folderId: null,
    tags: [],
    coverColor: '#1e3a8a',
    defaultTemplate: 'ruled',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: now,
    updatedAt: now,
    pages: [
      {
        id: 'p1',
        width: 794,
        height: 1123,
        template: 'ruled',
        lineSpacing: 32,
        strokes: [],
        textBlocks: [],
        imageBlocks: [],
      },
    ],
    ...overrides,
  };
}

describe('localSync storage & Obsidian serialization', () => {
  beforeEach(() => {
    memDb.assets.clear();
    memDb.notebooks.clear();
  });

  it('generates clean slugs via notebookBaseName for Vietnamese accents, special chars, empty, and >48 chars', () => {
    expect(notebookBaseName(makeSampleNotebook({ id: '123456789', title: 'Toán Giải Tích 12' }))).toBe(
      'toan-giai-tich-12-123456'
    );
    expect(notebookBaseName(makeSampleNotebook({ id: 'abcdef', title: '!!! @@@ ###' }))).toBe(
      'so-tay-abcdef'
    );
    expect(notebookBaseName(makeSampleNotebook({ id: 'abcdef', title: '   ' }))).toBe('so-tay-abcdef');

    const longTitle = 'a'.repeat(80) + ' kết thúc';
    const base = notebookBaseName(makeSampleNotebook({ id: 'xyz98765', title: longTitle }));
    const slugPart = base.slice(0, base.lastIndexOf('-'));
    expect(slugPart.length).toBeLessThanOrEqual(48);
    expect(base.endsWith('-xyz987')).toBe(true);
  });

  it('cloudNotebookFileName builds stable ID-based filenames', () => {
    expect(cloudNotebookFileName('nb-abc_123')).toBe('nb-abc_123.inkfolio.json');
    expect(cloudNotebookFileName('nb/weird id!')).toBe('nb-weird-id.inkfolio.json');
  });

  it('hasDivergedNotebookContent detects deletions, stroke moves, and text edits', () => {
    const base = makeSampleNotebook({
      pages: [
        {
          id: 'p1',
          width: 794,
          height: 1123,
          template: 'ruled',
          lineSpacing: 32,
          strokes: [
            {
              id: 's1',
              tool: 'ballpoint',
              color: '#000',
              size: 2,
              opacity: 1,
              points: [
                { x: 10, y: 10, pressure: 0.5, t: 1 },
                { x: 50, y: 50, pressure: 0.5, t: 2 },
              ],
              bbox: { minX: 10, minY: 10, maxX: 50, maxY: 50 },
            },
          ],
          textBlocks: [
            {
              id: 't1',
              x: 20,
              y: 20,
              width: 120,
              height: 40,
              content: 'Hello',
              fontSize: 16,
              color: '#000',
              bgColor: 'transparent',
            },
          ],
          imageBlocks: [],
        },
      ],
    });

    // Identical content (even with different updatedAt) -> not diverged
    const sameContentDifferentTs = { ...structuredClone(base), updatedAt: base.updatedAt + 5000 };
    expect(hasDivergedNotebookContent(base, sameContentDifferentTs)).toBe(false);

    // Stroke deleted locally -> diverged
    const deletedStroke = structuredClone(base);
    deletedStroke.pages[0].strokes = [];
    expect(hasDivergedNotebookContent(deletedStroke, base)).toBe(true);

    // Stroke moved (same ID, different coords/bbox) -> diverged
    const movedStroke = structuredClone(base);
    movedStroke.pages[0].strokes[0].points[0].x = 120;
    movedStroke.pages[0].strokes[0].bbox.minX = 120;
    expect(hasDivergedNotebookContent(movedStroke, base)).toBe(true);

    // Text block content edited (same ID) -> diverged
    const editedText = structuredClone(base);
    editedText.pages[0].textBlocks[0].content = 'Hello world';
    expect(hasDivergedNotebookContent(editedText, base)).toBe(true);
  });

  it('notebookBaseName transliterates đ/Đ into d/D cleanly', () => {
    const res = notebookBaseName(makeSampleNotebook({ id: '11223344', title: 'Đề cương ôn tập' }));
    expect(res).toBe('de-cuong-on-tap-112233');
  });

  it('notebookToObsidianMarkdown escapes YAML quotes, sorts textBlocks by (y, x), and handles handwriting-only fallback', () => {
    const nb = makeSampleNotebook({
      title: 'Ghi chú "Đặc biệt"',
      tags: ['math', 'tag "quoted"'],
      pages: [
        {
          id: 'p1',
          width: 794,
          height: 1123,
          template: 'ruled',
          lineSpacing: 32,
          strokes: [],
          textBlocks: [
            { id: 't3', x: 200, y: 100, width: 100, height: 40, content: 'Row1-Right', fontSize: 16, color: '#000', bgColor: 'transparent' },
            { id: 't1', x: 50, y: 100, width: 100, height: 40, content: 'Row1-Left', fontSize: 16, color: '#000', bgColor: 'transparent' },
            { id: 't2', x: 10, y: 300, width: 100, height: 40, content: 'Row2', fontSize: 16, color: '#000', bgColor: 'transparent' },
          ],
          imageBlocks: [],
        },
        {
          id: 'p2',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 28,
          strokes: [
            {
              id: 's1',
              tool: 'ballpoint',
              color: '#000',
              size: 2,
              opacity: 1,
              points: [],
              bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
            },
            {
              id: 's2',
              tool: 'ballpoint',
              color: '#000',
              size: 2,
              opacity: 1,
              points: [],
              bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
            },
          ],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    });

    const md = notebookToObsidianMarkdown(nb);
    expect(md).toContain('title: "Ghi chú \\"Đặc biệt\\""');
    expect(md).toContain('tags: ["math", "tag \\"quoted\\""]');

    const posLeft = md.indexOf('Row1-Left');
    const posRight = md.indexOf('Row1-Right');
    const posRow2 = md.indexOf('Row2');
    expect(posLeft).toBeGreaterThan(-1);
    expect(posLeft).toBeLessThan(posRight);
    expect(posRight).toBeLessThan(posRow2);

    expect(md).toContain('_(Trang viết tay — 2 nét vẽ)_');
  });

  it('serializeNotebookPackage and restoreSerializedPackage roundtrip assets, skip >18MB assets, and reject invalid formats', async () => {
    const smallBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    memDb.assets.set('img-small', {
      id: 'img-small',
      mimeType: 'image/png',
      name: 'small.png',
      blob: new Blob([smallBytes], { type: 'image/png' }),
      createdAt: 1000,
    });
    memDb.assets.set('img-huge', {
      id: 'img-huge',
      mimeType: 'application/octet-stream',
      name: 'huge.bin',
      blob: {
        size: 19 * 1024 * 1024,
        type: 'application/octet-stream',
        arrayBuffer: async () => new ArrayBuffer(0),
      } as unknown as Blob,
      createdAt: 1000,
    });

    const nb = makeSampleNotebook({
      pages: [
        {
          id: 'p1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 28,
          strokes: [],
          textBlocks: [],
          imageBlocks: [
            { id: 'ib1', assetId: 'img-small', x: 10, y: 10, width: 100, height: 100 },
            { id: 'ib2', assetId: 'img-huge', x: 10, y: 120, width: 100, height: 100 },
          ],
        },
      ],
    });

    const pkg = await serializeNotebookPackage(nb);
    expect(pkg.format).toBe('inkfolio-v1');
    expect(pkg.assets).toHaveLength(1);
    expect(pkg.assets[0].id).toBe('img-small');
    expect(pkg.skippedAssets).toHaveLength(1);
    expect(pkg.skippedAssets?.[0]).toMatchObject({
      id: 'img-huge',
      name: 'huge.bin',
      reason: 'too_large',
    });

    // Clear DB and restore
    memDb.assets.clear();
    memDb.notebooks.clear();
    const restored = await restoreSerializedPackage(pkg);
    expect(restored.id).toBe(nb.id);
    expect(memDb.notebooks.get(nb.id)).toBeDefined();
    const restoredAsset = memDb.assets.get('img-small');
    expect(restoredAsset).toBeDefined();
    expect(new Uint8Array(await restoredAsset!.blob.arrayBuffer())).toEqual(smallBytes);

    // Reject wrong format
    await expect(
      restoreSerializedPackage({
        ...pkg,
        format: 'wrong-format' as 'inkfolio-v1',
      })
    ).rejects.toThrow();
  });

  it('skips /api/local-sync/status fetch when navigator.onLine is false', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('navigator', { onLine: false });
    try {
      const res = await getLocalServerSyncStatus();
      expect(res).toEqual({ available: false, syncDir: null });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
