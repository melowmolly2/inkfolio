import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetRecord, Notebook } from '../../types/note';

const memDb = vi.hoisted(() => ({
  assets: new Map<string, AssetRecord>(),
  notebooks: new Map<string, Notebook>(),
}));

const mockTauriInvoke = vi.hoisted(() => vi.fn());

vi.mock('@tauri-apps/api/core', () => ({
  invoke: mockTauriInvoke,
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
  areTombstoneMapsEqual,
  cloudNotebookFileName,
  computeBlobSha256,
  computeNotebookContentHash,
  getLocalServerSyncStatus,
  hasDivergedNotebookContent,
  importNotebooksFromFolder,
  importNotebooksViaLocalServer,
  mergeTombstones,
  notebookBaseName,
  notebookToObsidianMarkdown,
  pickFolderViaLocalServer,
  recordNotebookTombstone,
  restoreSerializedPackage,
  restoreSerializedPackageV2,
  serializeNotebookPackage,
  serializeNotebookPackageV2,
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
    mockTauriInvoke.mockReset();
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
                { x: 10, y: 10, pressure: 0.5, tiltX: 0, tiltY: 0, t: 1 },
                { x: 50, y: 50, pressure: 0.5, tiltX: 0, tiltY: 0, t: 2 },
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

  it('serializeNotebookPackageV2 externalizes assets by SHA-256 (including >18MB) and restoreSerializedPackageV2 skips already-cached assets', async () => {
    const imgBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
    const bigPdfBytes = new Uint8Array(19 * 1024 * 1024); // 19 MB > v1 18 MB limit
    bigPdfBytes[0] = 0x25;
    bigPdfBytes[1] = 0x50;

    memDb.assets.set('img-1', {
      id: 'img-1',
      mimeType: 'image/png',
      name: 'diagram.png',
      blob: new Blob([imgBytes], { type: 'image/png' }),
      createdAt: 1000,
    });
    memDb.assets.set('pdf-big', {
      id: 'pdf-big',
      mimeType: 'application/pdf',
      name: 'textbook.pdf',
      blob: new Blob([bigPdfBytes], { type: 'application/pdf' }),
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
          imageBlocks: [{ id: 'ib1', assetId: 'img-1', x: 0, y: 0, width: 100, height: 100 }],
          pdfAssetId: 'pdf-big',
        },
      ],
    });

    const { pkg, blobs } = await serializeNotebookPackageV2(nb);
    expect(pkg.format).toBe('inkfolio-v2');
    expect(pkg.assetRefs).toHaveLength(2);
    const imgRef = pkg.assetRefs.find((a) => a.id === 'img-1')!;
    const pdfRef = pkg.assetRefs.find((a) => a.id === 'pdf-big')!;
    expect(imgRef.remotePath).toBe(`assets/${await computeBlobSha256(memDb.assets.get('img-1')!.blob)}.png`);
    expect(pdfRef.remotePath.endsWith('.pdf')).toBe(true);
    expect(blobs.size).toBe(2);

    // Clear only pdf-big locally; keep img-1 cached -> restore should only fetch pdf-big!
    memDb.assets.delete('pdf-big');
    const fetchedPaths: string[] = [];
    const { notebook: restored, missingAssets } = await restoreSerializedPackageV2(
      pkg,
      async (ref) => {
        fetchedPaths.push(ref.remotePath);
        return blobs.get(ref.remotePath) ?? null;
      },
      { persistNotebook: false }
    );

    expect(restored.id).toBe(nb.id);
    expect(missingAssets).toHaveLength(0);
    expect(fetchedPaths).toEqual([pdfRef.remotePath]);
    expect(memDb.assets.get('pdf-big')?.blob.size).toBe(19 * 1024 * 1024);
  });

  it('mergeTombstones keeps max timestamp and prunes entries older than 180 days', () => {
    const now = 1_800_000_000_000;
    const staleTs = now - 200 * 24 * 60 * 60 * 1000;
    const merged = mergeTombstones(
      { 'nb-a': now - 5000, 'nb-old': staleTs },
      { 'nb-a': now - 1000, 'nb-b': now - 2000 },
      now
    );
    expect(merged).toEqual({
      'nb-a': now - 1000,
      'nb-b': now - 2000,
    });
  });

  it('computeNotebookContentHash detects lineSpacing, starred, coverColor, and bookmarked changes', () => {
    const base = makeSampleNotebook();
    const baseHash = computeNotebookContentHash(base);

    const changedSpacing = structuredClone(base);
    changedSpacing.pages[0].lineSpacing = 42;
    expect(computeNotebookContentHash(changedSpacing)).not.toBe(baseHash);

    const changedStarred = structuredClone(base);
    changedStarred.starred = true;
    expect(computeNotebookContentHash(changedStarred)).not.toBe(baseHash);

    const changedCover = structuredClone(base);
    changedCover.coverColor = '#ef4444';
    expect(computeNotebookContentHash(changedCover)).not.toBe(baseHash);

    const changedBookmark = structuredClone(base);
    changedBookmark.pages[0].bookmarked = true;
    expect(computeNotebookContentHash(changedBookmark)).not.toBe(baseHash);
  });

  it('areTombstoneMapsEqual compares entries independent of key insertion order', () => {
    expect(areTombstoneMapsEqual({ a: 100, b: 200 }, { b: 200, a: 100 })).toBe(true);
    expect(areTombstoneMapsEqual({ a: 100, b: 200 }, { a: 100, b: 201 })).toBe(false);
    expect(areTombstoneMapsEqual({ a: 100 }, { a: 100, b: 200 })).toBe(false);
  });

  it('importNotebooksFromFolder does not mutate caller existingMap while still deduplicating older files in the same scan', async () => {
    const newer = makeSampleNotebook();
    newer.id = 'nb-brand-new';
    newer.updatedAt = 2_000;
    const olderDup = structuredClone(newer);
    olderDup.updatedAt = 1_000;

    const fakeEntries = [
      {
        kind: 'file' as const,
        name: 'newer.inkfolio.json',
        async getFile() {
          return {
            async text() {
              return JSON.stringify({ format: 'inkfolio-v1', notebook: newer, assets: [] });
            },
          };
        },
      },
      {
        kind: 'file' as const,
        name: 'older.inkfolio.json',
        async getFile() {
          return {
            async text() {
              return JSON.stringify({ format: 'inkfolio-v1', notebook: olderDup, assets: [] });
            },
          };
        },
      },
    ];

    const fakeDir = {
      async *values() {
        for (const e of fakeEntries) yield e;
      },
    } as unknown as FileSystemDirectoryHandle;

    const existingMap = new Map<string, Notebook>();
    const imported = await importNotebooksFromFolder(fakeDir, existingMap);

    // Caller map must stay untouched so store can detect brand-new notebooks
    expect(existingMap.has('nb-brand-new')).toBe(false);
    // Older duplicate in the same folder scan must still be skipped
    expect(imported).toHaveLength(1);
    expect(imported[0].updatedAt).toBe(2_000);
  });

  it('honors inkfolio:sync:tombstones in importNotebooksFromFolder and importNotebooksViaLocalServer without resurrecting deleted notebooks', async () => {
    const lsMap = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => lsMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        lsMap.set(k, v);
      },
      removeItem: (k: string) => {
        lsMap.delete(k);
      },
      clear: () => lsMap.clear(),
    });

    try {
      const deletedNb = makeSampleNotebook({ id: 'nb-deleted-local', updatedAt: 1000 });
      const aliveNb = makeSampleNotebook({ id: 'nb-alive-local', updatedAt: 1000 });
      recordNotebookTombstone(deletedNb.id, 2000);

      const pkgDeleted = JSON.stringify({ format: 'inkfolio-v1', notebook: deletedNb, assets: [] });
      const pkgAlive = JSON.stringify({ format: 'inkfolio-v1', notebook: aliveNb, assets: [] });

      const fakeDir = {
        async *values() {
          yield {
            kind: 'file' as const,
            name: 'deleted.inkfolio.json',
            getFile: async () => ({ text: async () => pkgDeleted }),
          };
          yield {
            kind: 'file' as const,
            name: 'alive.inkfolio.json',
            getFile: async () => ({ text: async () => pkgAlive }),
          };
        },
      } as unknown as FileSystemDirectoryHandle;

      const folderImported = await importNotebooksFromFolder(fakeDir, new Map());
      expect(folderImported.map((n) => n.id)).toEqual(['nb-alive-local']);

      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          new Response(
            JSON.stringify({
              ok: true,
              files: [
                { name: 'deleted.inkfolio.json', content: pkgDeleted },
                { name: 'alive.inkfolio.json', content: pkgAlive },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        )
      );
      const serverImported = await importNotebooksViaLocalServer(new Map());
      expect(serverImported.map((n) => n.id)).toEqual(['nb-alive-local']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('tracks local-sync baselines so normal remote edits do not create spurious conflict copies, while concurrent divergence does', async () => {
    const lsMap = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => lsMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        lsMap.set(k, v);
      },
      removeItem: (k: string) => {
        lsMap.delete(k);
      },
      clear: () => lsMap.clear(),
    });

    try {
      const v1 = makeSampleNotebook({ id: 'nb-sync-base', title: 'Version 1', updatedAt: 1000 });
      const v2Remote = makeSampleNotebook({ id: 'nb-sync-base', title: 'Version 2 (Remote)', updatedAt: 2000 });

      const makeFakeDirWithPkg = (nb: Notebook) =>
        ({
          async *values() {
            yield {
              kind: 'file' as const,
              name: 'nb-sync-base.inkfolio.json',
              getFile: async () => ({
                text: async () => JSON.stringify({ format: 'inkfolio-v1', notebook: nb, assets: [] }),
              }),
            };
          },
        }) as unknown as FileSystemDirectoryHandle;

      // 1. Initial import establishes baseline hash for v1
      const first = await importNotebooksFromFolder(makeFakeDirWithPkg(v1), new Map());
      expect(first).toHaveLength(1);

      // 2. Remote updates to v2 while local stayed at v1 -> NO conflict copy!
      const second = await importNotebooksFromFolder(
        makeFakeDirWithPkg(v2Remote),
        new Map([[v1.id, v1]])
      );
      expect(second).toHaveLength(1);
      expect(second[0].id).toBe('nb-sync-base');
      expect(second[0].title).toBe('Version 2 (Remote)');

      // 3. Both local and remote edit from v2 baseline -> conflict copy IS created!
      const v3Local = makeSampleNotebook({ id: 'nb-sync-base', title: 'Version 3 (Local)', updatedAt: 3000 });
      const v3Remote = makeSampleNotebook({ id: 'nb-sync-base', title: 'Version 3 (Remote)', updatedAt: 4000 });
      const third = await importNotebooksFromFolder(
        makeFakeDirWithPkg(v3Remote),
        new Map([[v3Local.id, v3Local]])
      );
      expect(third).toHaveLength(2);
      expect(third.some((n) => n.id.startsWith('nb-conflict-') && n.title.includes('Version 3 (Local)'))).toBe(true);
      expect(third.some((n) => n.id === 'nb-sync-base' && n.title === 'Version 3 (Remote)')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects inkfolio-v2 restore without asset fetcher when external assets are missing locally, and resolves sibling assets/ in folder import', async () => {
    const imgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 5, 6, 7, 8]);
    const imgBlob = new Blob([imgBytes], { type: 'image/png' });
    const sha = await computeBlobSha256(imgBlob);
    const nb = makeSampleNotebook({
      id: 'nb-v2-folder',
      pages: [
        {
          id: 'p1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 28,
          strokes: [],
          textBlocks: [],
          imageBlocks: [{ id: 'ib1', assetId: 'img-v2-1', x: 0, y: 0, width: 100, height: 100 }],
        },
      ],
    });
    const pkgV2 = {
      format: 'inkfolio-v2' as const,
      exportedAt: 2000,
      notebook: nb,
      assetRefs: [
        {
          id: 'img-v2-1',
          sha256: sha,
          mimeType: 'image/png',
          name: 'pic.png',
          sizeBytes: imgBytes.byteLength,
          createdAt: 1000,
          ext: 'png',
          remotePath: `assets/${sha}.png`,
        },
      ],
    };

    // Standalone restore without asset fetcher throws rather than silently dropping external assets
    await expect(restoreSerializedPackage(pkgV2)).rejects.toThrow(/inkfolio v2/i);

    // Folder import resolves sibling assets/<sha>.png cleanly
    const fakeDir = {
      async *values() {
        yield {
          kind: 'file' as const,
          name: 'nb-v2-folder.inkfolio.json',
          getFile: async () => ({ text: async () => JSON.stringify(pkgV2) }),
        };
      },
      async getDirectoryHandle(name: string) {
        if (name !== 'assets') throw new Error('Not found');
        return {
          async getFileHandle(fileName: string) {
            if (fileName !== `${sha}.png`) throw new Error('Not found');
            return {
              async getFile() {
                return imgBlob;
              },
            };
          },
        };
      },
    } as unknown as FileSystemDirectoryHandle;

    const imported = await importNotebooksFromFolder(fakeDir, new Map());
    expect(imported).toHaveLength(1);
    expect(memDb.assets.get('img-v2-1')).toBeDefined();
    expect(Array.from(new Uint8Array(await memDb.assets.get('img-v2-1')!.blob.arrayBuffer()))).toEqual(
      Array.from(imgBytes)
    );
  });

  it('uses Rust allowlisted pick_sync_dir_dialog IPC in Tauri runtime for pickFolderViaLocalServer', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    try {
      mockTauriInvoke.mockResolvedValueOnce('C:\\Users\\Alice\\Sync');
      const picked = await pickFolderViaLocalServer();
      expect(picked).toEqual({ ok: true, syncDir: 'C:\\Users\\Alice\\Sync' });
      expect(mockTauriInvoke).toHaveBeenCalledWith('pick_sync_dir_dialog');
      expect(mockTauriInvoke).not.toHaveBeenCalledWith('set_sync_dir', expect.anything());

      mockTauriInvoke.mockReset();
      mockTauriInvoke
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce('C:\\Users\\Alice\\Existing');
      const cancelled = await pickFolderViaLocalServer();
      expect(cancelled).toEqual({ ok: false, cancelled: true, syncDir: 'C:\\Users\\Alice\\Existing' });
      expect(mockTauriInvoke).toHaveBeenNthCalledWith(1, 'pick_sync_dir_dialog');
      expect(mockTauriInvoke).toHaveBeenNthCalledWith(2, 'get_sync_dir');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
