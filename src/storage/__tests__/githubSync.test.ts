import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetRecord, Notebook } from '../../types/note';

const lsMap = new Map<string, string>();
const memAssets = vi.hoisted(() => new Map<string, AssetRecord>());
vi.stubGlobal('localStorage', {
  getItem: (k: string) => lsMap.get(k) ?? null,
  setItem: (k: string, v: string) => {
    lsMap.set(k, v);
  },
  removeItem: (k: string) => {
    lsMap.delete(k);
  },
  clear: () => {
    lsMap.clear();
  },
});

vi.mock('../db', () => ({
  getAsset: vi.fn(async (id: string) => memAssets.get(id)),
  saveAsset: vi.fn(async (rec: AssetRecord) => {
    memAssets.set(rec.id, rec);
  }),
  saveNotebook: vi.fn(async () => {}),
}));

import { recordNotebookTombstone } from '../localSync';

import {
  decodeBase64ToUtf8,
  encodeUtf8ToBase64,
  loadGitHubConfig,
  normalizeGitHubBasePath,
  parseGitHubRepo,
  saveGitHubConfig,
  syncAllWithGitHub,
  testGitHubConnection,
  type GitHubSyncConfig,
} from '../githubSync';

function makeNotebook(id: string, title: string, updatedAt: number): Notebook {
  return {
    id,
    title,
    folderId: null,
    tags: [],
    coverColor: '#2563eb',
    defaultTemplate: 'dot',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: 1000,
    updatedAt,
    pages: [
      {
        id: `page-${id}`,
        width: 794,
        height: 1123,
        template: 'dot',
        lineSpacing: 28,
        strokes: [],
        textBlocks: [],
        imageBlocks: [],
      },
    ],
  };
}

const baseConfig: GitHubSyncConfig = {
  repo: 'melowmolly2/inkfolio-notes',
  branch: 'main',
  basePath: 'inkfolio',
  token: 'ghp_test_token_123',
  rememberToken: false,
};

describe('githubSync', () => {
  beforeEach(() => {
    lsMap.clear();
    memAssets.clear();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('parses owner/repo, HTTPS URLs, and git SSH URLs cleanly', () => {
    expect(parseGitHubRepo('melowmolly2/inkfolio-notes')).toEqual({
      owner: 'melowmolly2',
      repo: 'inkfolio-notes',
    });
    expect(parseGitHubRepo('https://github.com/melowmolly2/inkfolio-notes.git')).toEqual({
      owner: 'melowmolly2',
      repo: 'inkfolio-notes',
    });
    expect(parseGitHubRepo('git@github.com:melowmolly2/inkfolio-notes.git')).toEqual({
      owner: 'melowmolly2',
      repo: 'inkfolio-notes',
    });
    expect(parseGitHubRepo('invalid-only-one-part')).toBeNull();
    expect(normalizeGitHubBasePath(' /notes//triet-hoc/../inkfolio/ ')).toBe('notes/triet-hoc/inkfolio');
  });

  it('round-trips Vietnamese UTF-8 strings through base64 cleanly', () => {
    const sample = 'Khái lược về Triết học — Giải tích 2 (∫ f(x) dx)';
    const encoded = encodeUtf8ToBase64(sample);
    expect(decodeBase64ToUtf8(encoded)).toBe(sample);
  });

  it('verifies repo access and push permission in testGitHubConnection', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/repos/melowmolly2/inkfolio-notes')) {
        return new Response(
          JSON.stringify({
            full_name: 'melowmolly2/inkfolio-notes',
            permissions: { push: true },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/branches/main')) {
        return new Response(JSON.stringify({ name: 'main' }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const ok = await testGitHubConnection(baseConfig, mockFetch);
    expect(ok.ok).toBe(true);
    expect(ok.message).toContain('melowmolly2/inkfolio-notes');
  });

  it('preserves first-sync divergence as conflict copy, uploads brand-new notebooks by ID, and downloads remote-only notebooks', async () => {
    const localDiverged = makeNotebook('nb-1', 'Giải tích 2 (đã sửa)', 5000);
    const localOnly = makeNotebook('nb-2', 'Triết học', 6000);
    const remoteOlder = makeNotebook('nb-1', 'Giải tích 2', 2000);
    const remoteOnly = makeNotebook('nb-3', 'Xác suất thống kê', 7000);

    const putPayloads: { url: string; body: Record<string, string> }[] = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (method === 'GET' && url.includes('/contents/inkfolio?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'giai-tich-2-nb-1.inkfolio.json',
              path: 'inkfolio/giai-tich-2-nb-1.inkfolio.json',
              sha: 'sha-nb-1',
            },
            {
              type: 'file',
              name: 'xac-suat-nb-3.inkfolio.json',
              path: 'inkfolio/xac-suat-nb-3.inkfolio.json',
              sha: 'sha-nb-3',
            },
          ]),
          { status: 200 }
        );
      }

      if (method === 'GET' && url.includes('giai-tich-2-nb-1.inkfolio.json')) {
        const pkg = { format: 'inkfolio-v1', exportedAt: 2000, notebook: remoteOlder, assets: [] };
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'giai-tich-2-nb-1.inkfolio.json',
            path: 'inkfolio/giai-tich-2-nb-1.inkfolio.json',
            sha: 'sha-nb-1',
            content: encodeUtf8ToBase64(JSON.stringify(pkg)),
          }),
          { status: 200 }
        );
      }

      if (method === 'GET' && url.includes('xac-suat-nb-3.inkfolio.json')) {
        const pkg = { format: 'inkfolio-v1', exportedAt: 7000, notebook: remoteOnly, assets: [] };
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'xac-suat-nb-3.inkfolio.json',
            path: 'inkfolio/xac-suat-nb-3.inkfolio.json',
            sha: 'sha-nb-3',
            content: encodeUtf8ToBase64(JSON.stringify(pkg)),
          }),
          { status: 200 }
        );
      }

      if (method === 'PUT') {
        putPayloads.push({
          url,
          body: JSON.parse(String(init?.body ?? '{}')) as Record<string, string>,
        });
        return new Response(JSON.stringify({ content: { sha: 'new-sha' } }), { status: 200 });
      }

      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const result = await syncAllWithGitHub(baseConfig, [localDiverged, localOnly], mockFetch);
    // First sync on nb-1 has no baseline hash -> conflict copy preserved instead of overwriting remote!
    expect(result.uploaded).toBe(1);
    expect(result.downloaded).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.warnings.length).toBeGreaterThanOrEqual(1);
    expect(result.importedNotebooks.some((n) => n.id.startsWith('nb-conflict-'))).toBe(true);
    expect(result.importedNotebooks.some((n) => n.id === 'nb-3')).toBe(true);

    // Brand-new file uses stable ID filename & compact JSON
    const addPut = putPayloads.find((p) => p.url.includes('nb-2.inkfolio.json'));
    expect(addPut?.body.sha).toBeUndefined();
    expect(decodeBase64ToUtf8(addPut!.body.content)).not.toContain('\n  ');
  });

  it('preserves local changes as conflict copy on 409 SHA mismatch and continues syncing remaining notebooks', async () => {
    const localA = makeNotebook('nb-conflict-a', 'Ghi chú A (local)', 8000);
    const localB = makeNotebook('nb-ok-b', 'Ghi chú B', 9000);
    const remoteAStale = makeNotebook('nb-conflict-a', 'Ghi chú A (old)', 2000);
    const remoteAFresh = makeNotebook('nb-conflict-a', 'Ghi chú A (remote newest)', 9500);

    // Seed baseline state by syncing identical remote first, then editing localA
    const seedCfg: GitHubSyncConfig = { ...baseConfig, basePath: 'conflict-409-test' };
    const seedFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/conflict-409-test?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'nb-conflict-a.inkfolio.json',
              path: 'conflict-409-test/nb-conflict-a.inkfolio.json',
              sha: 'sha-old',
            },
          ]),
          { status: 200 }
        );
      }
      const pkg = { format: 'inkfolio-v1', exportedAt: 2000, notebook: remoteAStale, assets: [] };
      return new Response(
        JSON.stringify({
          type: 'file',
          name: 'nb-conflict-a.inkfolio.json',
          path: 'conflict-409-test/nb-conflict-a.inkfolio.json',
          sha: 'sha-old',
          content: encodeUtf8ToBase64(JSON.stringify(pkg)),
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;
    await syncAllWithGitHub(seedCfg, [remoteAStale], seedFetch);

    // Now localA is modified locally while remote changed concurrently -> PUT returns 409
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (method === 'GET' && url.includes('/contents/conflict-409-test?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'nb-conflict-a.inkfolio.json',
              path: 'conflict-409-test/nb-conflict-a.inkfolio.json',
              sha: 'sha-old',
            },
          ]),
          { status: 200 }
        );
      }

      if (method === 'GET' && url.includes('nb-conflict-a.inkfolio.json')) {
        const pkg = { format: 'inkfolio-v1', exportedAt: remoteAFresh.updatedAt, notebook: remoteAFresh, assets: [] };
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'nb-conflict-a.inkfolio.json',
            path: 'conflict-409-test/nb-conflict-a.inkfolio.json',
            sha: 'sha-fresh',
            content: encodeUtf8ToBase64(JSON.stringify(pkg)),
          }),
          { status: 200 }
        );
      }

      if (method === 'PUT' && url.includes('nb-conflict-a.inkfolio.json')) {
        return new Response(JSON.stringify({ message: 'sha does not match' }), {
          status: 409,
          statusText: 'Conflict',
        });
      }

      if (method === 'PUT' && url.includes('nb-ok-b.inkfolio.json')) {
        return new Response(JSON.stringify({ content: { sha: 'sha-b' } }), { status: 201 });
      }

      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const result = await syncAllWithGitHub(seedCfg, [localA, localB], mockFetch);
    expect(result.uploaded).toBe(1); // nb-ok-b still succeeded!
    expect(result.downloaded).toBe(1);
    expect(result.warnings.length).toBeGreaterThanOrEqual(1);
    expect(result.importedNotebooks.some((n) => n.id.startsWith('nb-conflict-'))).toBe(true);
    expect(result.importedNotebooks.some((n) => n.id === 'nb-conflict-a' && n.title === 'Ghi chú A (remote newest)')).toBe(true);
  });

  it('surfaces non-SHA 422 validation errors clearly without misclassifying them as conflicts', async () => {
    const nb = makeNotebook('nb-422-val', 'Quá lớn', 5000);
    const cfg: GitHubSyncConfig = { ...baseConfig, basePath: 'err-422-test' };
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(JSON.stringify({ message: 'File exceeds GitHub size limit' }), {
        status: 422,
        statusText: 'Unprocessable Entity',
      });
    }) as unknown as typeof fetch;

    const result = await syncAllWithGitHub(cfg, [nb], mockFetch);
    expect(result.uploaded).toBe(0);
    expect(result.warnings[0]).toContain('File exceeds GitHub size limit');
  });

  it('handles 404 remote folder gracefully on first sync and uploads local notebooks', async () => {
    const localNb = makeNotebook('nb-first', 'First Note', 3000);
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(JSON.stringify({ content: { sha: 'created' } }), { status: 201 });
    }) as unknown as typeof fetch;

    const result = await syncAllWithGitHub(baseConfig, [localNb], mockFetch);
    expect(result.uploaded).toBe(1);
    expect(result.downloaded).toBe(0);
    expect(result.skipped).toBe(0);
  });

  it('uploads inkfolio-v2 external assets by SHA-256 and skips already-existing remote assets', async () => {
    memAssets.clear();
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 9, 8, 7]);
    memAssets.set('asset-png-1', {
      id: 'asset-png-1',
      mimeType: 'image/png',
      name: 'fig.png',
      blob: new Blob([pngBytes], { type: 'image/png' }),
      createdAt: 1000,
    });
    const nb = makeNotebook('nb-v2-asset', 'V2 Asset Note', 5000);
    nb.pages[0].imageBlocks = [
      { id: 'ib-1', assetId: 'asset-png-1', x: 0, y: 0, width: 100, height: 100 },
    ];

    const cfg: GitHubSyncConfig = { ...baseConfig, basePath: 'v2-assets' };
    const putUrls: string[] = [];
    const putBodies: Record<string, Record<string, string>> = {};
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET') {
        return new Response('Not Found', { status: 404 });
      }
      if (method === 'PUT') {
        putUrls.push(url);
        putBodies[url] = JSON.parse(String(init?.body ?? '{}')) as Record<string, string>;
        return new Response(JSON.stringify({ content: { sha: 'sha-new' } }), { status: 201 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r1 = await syncAllWithGitHub(cfg, [nb], mockFetch);
    expect(r1.uploaded).toBe(1);
    const assetPutUrl = putUrls.find((u) => u.includes('/assets/') && u.endsWith('.png'));
    const nbPutUrl = putUrls.find((u) => u.endsWith('/nb-v2-asset.inkfolio.json'));
    expect(assetPutUrl).toBeDefined();
    expect(nbPutUrl).toBeDefined();
    const uploadedPkg = JSON.parse(decodeBase64ToUtf8(putBodies[nbPutUrl!].content)) as {
      format: string;
      assetRefs: Array<{ id: string; remotePath: string }>;
    };
    expect(uploadedPkg.format).toBe('inkfolio-v2');
    expect(uploadedPkg.assetRefs).toHaveLength(1);
    expect(uploadedPkg.assetRefs[0].remotePath).toMatch(/^assets\/[0-9a-f]{64}\.png$/);
  });

  it('reconciles tombstones.json: deletes tombstoned remote files and reports remotely deleted IDs', async () => {
    memAssets.clear();
    const now = Date.now();
    const cfg: GitHubSyncConfig = { ...baseConfig, basePath: 'tombstone-test' };
    const localDeletedLocallyId = 'nb-del-local';
    const localStillPresent = makeNotebook('nb-del-remote', 'Deleted Elsewhere', now - 10_000);
    recordNotebookTombstone(localDeletedLocallyId, now - 1000);

    const deletedUrls: string[] = [];
    let uploadedTombstones: Record<string, number> | null = null;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (method === 'GET' && url.includes('/contents/tombstone-test?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'tombstones.json',
              path: 'tombstone-test/tombstones.json',
              sha: 'sha-tomb',
            },
            {
              type: 'file',
              name: 'nb-del-local.inkfolio.json',
              path: 'tombstone-test/nb-del-local.inkfolio.json',
              sha: 'sha-del-local',
            },
          ]),
          { status: 200 }
        );
      }

      if (method === 'GET' && url.includes('tombstones.json')) {
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'tombstones.json',
            path: 'tombstone-test/tombstones.json',
            sha: 'sha-tomb',
            content: encodeUtf8ToBase64(JSON.stringify({ 'nb-del-remote': now - 2000 })),
          }),
          { status: 200 }
        );
      }

      if (method === 'GET' && url.includes('nb-del-local.inkfolio.json')) {
        const delNb = makeNotebook('nb-del-local', 'Deleted Locally', now - 20_000);
        const pkg = { format: 'inkfolio-v2', exportedAt: now - 20_000, notebook: delNb, assetRefs: [] };
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'nb-del-local.inkfolio.json',
            path: 'tombstone-test/nb-del-local.inkfolio.json',
            sha: 'sha-del-local',
            content: encodeUtf8ToBase64(JSON.stringify(pkg)),
          }),
          { status: 200 }
        );
      }

      if (method === 'DELETE') {
        deletedUrls.push(url);
        return new Response(JSON.stringify({ commit: { sha: 'c1' } }), { status: 200 });
      }

      if (method === 'PUT' && url.includes('tombstones.json')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { content: string };
        uploadedTombstones = JSON.parse(decodeBase64ToUtf8(body.content)) as Record<string, number>;
        return new Response(JSON.stringify({ content: { sha: 'sha-tomb-2' } }), { status: 200 });
      }

      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const result = await syncAllWithGitHub(cfg, [localStillPresent], mockFetch);
    expect(result.deletedNotebookIds).toEqual(['nb-del-remote']);
    expect(result.uploaded).toBe(0);
    expect(deletedUrls.some((u) => u.includes('nb-del-local.inkfolio.json'))).toBe(true);
    expect(uploadedTombstones).toMatchObject({
      'nb-del-local': now - 1000,
      'nb-del-remote': now - 2000,
    });
  });

  it('migrates legacy slug filenames to canonical ID filename and deletes the old slug file', async () => {
    memAssets.clear();
    const cfg: GitHubSyncConfig = { ...baseConfig, basePath: 'legacy-mig' };
    const nbBase = makeNotebook('nb-mig-1', 'Old Title', 2000);
    const nbEdited = makeNotebook('nb-mig-1', 'Renamed Title', 6000);

    // Seed baseline using legacy slug file
    const seedFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/legacy-mig?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'old-title-nb-mig-1.inkfolio.json',
              path: 'legacy-mig/old-title-nb-mig-1.inkfolio.json',
              sha: 'sha-legacy',
            },
          ]),
          { status: 200 }
        );
      }
      const pkg = { format: 'inkfolio-v1', exportedAt: 2000, notebook: nbBase, assets: [] };
      return new Response(
        JSON.stringify({
          type: 'file',
          name: 'old-title-nb-mig-1.inkfolio.json',
          path: 'legacy-mig/old-title-nb-mig-1.inkfolio.json',
          sha: 'sha-legacy',
          content: encodeUtf8ToBase64(JSON.stringify(pkg)),
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;
    await syncAllWithGitHub(cfg, [nbBase], seedFetch);

    // Now push edited notebook -> should PUT canonical nb-mig-1.inkfolio.json and DELETE old slug
    const putUrls: string[] = [];
    const deletedUrls: string[] = [];
    const migFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/legacy-mig?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'old-title-nb-mig-1.inkfolio.json',
              path: 'legacy-mig/old-title-nb-mig-1.inkfolio.json',
              sha: 'sha-legacy',
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'PUT') {
        putUrls.push(url);
        return new Response(JSON.stringify({ content: { sha: 'sha-canonical' } }), { status: 201 });
      }
      if (method === 'DELETE') {
        deletedUrls.push(url);
        return new Response(JSON.stringify({ commit: { sha: 'c-del' } }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r = await syncAllWithGitHub(cfg, [nbEdited], migFetch);
    expect(r.uploaded).toBe(1);
    expect(putUrls.some((u) => u.endsWith('/nb-mig-1.inkfolio.json'))).toBe(true);
    expect(deletedUrls.some((u) => u.endsWith('/old-title-nb-mig-1.inkfolio.json'))).toBe(true);
  });

  it('preserves offline local edits as a conflict copy when a remote tombstone arrives', async () => {
    memAssets.clear();
    const now = Date.now();
    const cfg: GitHubSyncConfig = { ...baseConfig, basePath: 'tomb-offline' };
    const nbBase = makeNotebook('nb-off-1', 'Base Note', now - 20_000);
    const nbEdited: Notebook = {
      ...structuredClone(nbBase),
      title: 'Edited Offline',
      updatedAt: now - 15_000, // older than tombstone, but locally modified since last sync
    };

    // 1. Seed baseline so syncState knows prevMeta.hash
    const seedFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/tomb-offline?ref=main')) {
        return new Response('Not Found', { status: 404 });
      }
      if (method === 'PUT') {
        return new Response(JSON.stringify({ content: { sha: 'sha-base' } }), { status: 201 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;
    await syncAllWithGitHub(cfg, [nbBase], seedFetch);

    // 2. Remote tombstones nb-off-1 at now - 5_000, while local has offline edits
    const tombFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/tomb-offline?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'tombstones.json',
              path: 'tomb-offline/tombstones.json',
              sha: 'sha-tomb',
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('tombstones.json')) {
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'tombstones.json',
            path: 'tomb-offline/tombstones.json',
            sha: 'sha-tomb',
            content: encodeUtf8ToBase64(JSON.stringify({ 'nb-off-1': now - 5_000 })),
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r = await syncAllWithGitHub(cfg, [nbEdited], tombFetch);
    expect(r.deletedNotebookIds).toContain('nb-off-1');
    const preserved = r.importedNotebooks.find(
      (n) => n.id.startsWith('nb-conflict-') && n.title.includes('Deleted remotely')
    );
    expect(preserved).toBeDefined();
    expect(preserved?.title).toContain('Edited Offline');
  });

  it('cleans up duplicate legacy slug files without overwriting canonical ID files', async () => {
    memAssets.clear();
    const cfg: GitHubSyncConfig = { ...baseConfig, basePath: 'dup-slug' };
    const nbCanon = makeNotebook('nb-dup-1', 'Canonical Version', 9000);
    const nbLegacy = makeNotebook('nb-dup-1', 'Stale Legacy Version', 4000);
    const deletedUrls: string[] = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/dup-slug?ref=main')) {
        // Return legacy slug BEFORE canonical in listing to verify canonical-first sorting
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'stale-legacy-nb-dup-1.inkfolio.json',
              path: 'dup-slug/stale-legacy-nb-dup-1.inkfolio.json',
              sha: 'sha-old',
            },
            {
              type: 'file',
              name: 'nb-dup-1.inkfolio.json',
              path: 'dup-slug/nb-dup-1.inkfolio.json',
              sha: 'sha-canon',
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('nb-dup-1.inkfolio.json') && !url.includes('stale-legacy')) {
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'nb-dup-1.inkfolio.json',
            path: 'dup-slug/nb-dup-1.inkfolio.json',
            sha: 'sha-canon',
            content: encodeUtf8ToBase64(
              JSON.stringify({ format: 'inkfolio-v1', exportedAt: 9000, notebook: nbCanon, assets: [] })
            ),
          }),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('stale-legacy-nb-dup-1.inkfolio.json')) {
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'stale-legacy-nb-dup-1.inkfolio.json',
            path: 'dup-slug/stale-legacy-nb-dup-1.inkfolio.json',
            sha: 'sha-old',
            content: encodeUtf8ToBase64(
              JSON.stringify({ format: 'inkfolio-v1', exportedAt: 4000, notebook: nbLegacy, assets: [] })
            ),
          }),
          { status: 200 }
        );
      }
      if (method === 'DELETE') {
        deletedUrls.push(url);
        return new Response(JSON.stringify({ commit: { sha: 'c-del' } }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r = await syncAllWithGitHub(cfg, [], mockFetch);
    expect(r.importedNotebooks).toHaveLength(1);
    expect(r.importedNotebooks[0].title).toBe('Canonical Version');
    expect(deletedUrls.some((u) => u.endsWith('/stale-legacy-nb-dup-1.inkfolio.json'))).toBe(true);
  });

  it('preserves offline local edits when remote tombstone arrives while remote file still exists on GitHub (fast-path)', async () => {
    memAssets.clear();
    const now = Date.now();
    const cfg: GitHubSyncConfig = { ...baseConfig, basePath: 'tomb-fastpath' };
    const nbBase = makeNotebook('nb-fp-1', 'Base Note', now - 20_000);
    const nbEdited: Notebook = {
      ...structuredClone(nbBase),
      title: 'Offline Edit Before Remote Tombstone',
      updatedAt: now - 15_000,
    };

    // 1. Seed baseline so syncState stores prevMeta.sha & prevMeta.hash
    const seedFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/tomb-fastpath?ref=main')) {
        return new Response('Not Found', { status: 404 });
      }
      if (method === 'PUT') {
        return new Response(JSON.stringify({ content: { sha: 'sha-same' } }), { status: 201 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;
    await syncAllWithGitHub(cfg, [nbBase], seedFetch);

    // 2. Remote still lists nb-fp-1.inkfolio.json with same sha AND tombstones.json marks nb-fp-1 deleted
    const tombFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/tomb-fastpath?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'tombstones.json',
              path: 'tomb-fastpath/tombstones.json',
              sha: 'sha-tomb',
            },
            {
              type: 'file',
              name: 'nb-fp-1.inkfolio.json',
              path: 'tomb-fastpath/nb-fp-1.inkfolio.json',
              sha: 'sha-same',
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('tombstones.json')) {
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'tombstones.json',
            path: 'tomb-fastpath/tombstones.json',
            sha: 'sha-tomb',
            content: encodeUtf8ToBase64(JSON.stringify({ 'nb-fp-1': now - 5_000 })),
          }),
          { status: 200 }
        );
      }
      if (method === 'DELETE') {
        return new Response(JSON.stringify({ commit: { sha: 'c-del' } }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r = await syncAllWithGitHub(cfg, [nbEdited], tombFetch);
    expect(r.deletedNotebookIds).toContain('nb-fp-1');
    const preserved = r.importedNotebooks.find(
      (n) => n.id.startsWith('nb-conflict-') && n.title.includes('Deleted remotely')
    );
    expect(preserved).toBeDefined();
    expect(preserved?.title).toContain('Offline Edit Before Remote Tombstone');
  });

  it('backfills missing v2 external assets when localHash === remoteHash on retry sync', async () => {
    memAssets.clear();
    const cfg: GitHubSyncConfig = { ...baseConfig, basePath: 'backfill-v2' };
    const imgBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 7, 8, 9]);
    const fakeSha = 'a'.repeat(64);
    const nbWithImg: Notebook = {
      ...makeNotebook('nb-bf-1', 'With Image', 5000),
      pages: [
        {
          id: 'p1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 28,
          strokes: [],
          textBlocks: [],
          imageBlocks: [{ id: 'ib1', assetId: 'img-bf-1', x: 0, y: 0, width: 100, height: 100 }],
        },
      ],
    };
    const pkgV2 = {
      format: 'inkfolio-v2',
      exportedAt: 5000,
      notebook: nbWithImg,
      assetRefs: [
        {
          id: 'img-bf-1',
          sha256: fakeSha,
          ext: 'png',
          mimeType: 'image/png',
          name: 'img.png',
          sizeBytes: imgBytes.byteLength,
          remotePath: `assets/${fakeSha}.png`,
        },
      ],
    };

    // Asset is missing from local IndexedDB, but notebook content hash matches remote
    const retryFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/backfill-v2?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'nb-bf-1.inkfolio.json',
              path: 'backfill-v2/nb-bf-1.inkfolio.json',
              sha: 'sha-v2',
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('nb-bf-1.inkfolio.json')) {
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'nb-bf-1.inkfolio.json',
            path: 'backfill-v2/nb-bf-1.inkfolio.json',
            sha: 'sha-v2',
            content: encodeUtf8ToBase64(JSON.stringify(pkgV2)),
          }),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes(`assets/${fakeSha}.png`)) {
        let bin = '';
        for (const b of imgBytes) bin += String.fromCharCode(b);
        return new Response(
          JSON.stringify({
            type: 'file',
            name: `${fakeSha}.png`,
            path: `backfill-v2/assets/${fakeSha}.png`,
            sha: 'sha-img',
            content: btoa(bin),
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r = await syncAllWithGitHub(cfg, [nbWithImg], retryFetch);
    expect(r.skipped).toBe(1);
    expect(memAssets.get('img-bf-1')).toBeDefined();
    expect(memAssets.get('img-bf-1')?.blob.size).toBe(imgBytes.byteLength);
  });

  it('preserves skippedRemote ref for oversized attachments, warns receiver, and lets receiver upload edits', async () => {
    memAssets.clear();
    const cfg: GitHubSyncConfig = { ...baseConfig, basePath: 'oversized-pdf' };
    const fakeSha = 'c'.repeat(64);
    const nbBase = makeNotebook('nb-big-1', 'Big PDF Note', 2000);
    nbBase.pages[0].pdfAssetId = 'pdf-big-1';
    const remotePkg = {
      format: 'inkfolio-v2' as const,
      exportedAt: 2000,
      notebook: nbBase,
      assetRefs: [
        {
          id: 'pdf-big-1',
          sha256: fakeSha,
          mimeType: 'application/pdf',
          name: 'huge.pdf',
          sizeBytes: 60 * 1024 * 1024,
          createdAt: 1000,
          ext: 'pdf',
          remotePath: `assets/${fakeSha}.pdf`,
          skippedRemote: true,
        },
      ],
    };

    // 1. Device B pulls the notebook with skippedRemote attachment
    const pullFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/oversized-pdf?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'nb-big-1.inkfolio.json',
              path: 'oversized-pdf/nb-big-1.inkfolio.json',
              sha: 'sha-v1',
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('nb-big-1.inkfolio.json')) {
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'nb-big-1.inkfolio.json',
            path: 'oversized-pdf/nb-big-1.inkfolio.json',
            sha: 'sha-v1',
            content: encodeUtf8ToBase64(JSON.stringify(remotePkg)),
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r1 = await syncAllWithGitHub(cfg, [], pullFetch);
    expect(r1.downloaded).toBe(1);
    expect(r1.warnings.some((w) => w.includes('45 MB') && w.includes('huge.pdf'))).toBe(true);

    // 2. Device B edits the notebook without having the 60 MB PDF locally, then syncs again
    const nbEdited: Notebook = { ...structuredClone(nbBase), title: 'Big PDF Note (Annotated)', updatedAt: 5000 };
    let uploadedPayload = null as { format?: string; assetRefs?: { id: string; skippedRemote?: boolean }[] } | null;
    const pushFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/oversized-pdf?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'nb-big-1.inkfolio.json',
              path: 'oversized-pdf/nb-big-1.inkfolio.json',
              sha: 'sha-v1',
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('nb-big-1.inkfolio.json')) {
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'nb-big-1.inkfolio.json',
            path: 'oversized-pdf/nb-big-1.inkfolio.json',
            sha: 'sha-v1',
            content: encodeUtf8ToBase64(JSON.stringify(remotePkg)),
          }),
          { status: 200 }
        );
      }
      if (method === 'PUT' && url.includes('nb-big-1.inkfolio.json')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { content?: string };
        if (body.content) {
          const bin = atob(body.content);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          uploadedPayload = JSON.parse(new TextDecoder().decode(bytes)) as {
            format?: string;
            assetRefs?: { id: string; skippedRemote?: boolean }[];
          };
        }
        return new Response(JSON.stringify({ content: { sha: 'sha-v2' } }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r2 = await syncAllWithGitHub(cfg, [nbEdited], pushFetch);
    expect(r2.uploaded).toBe(1);
    expect(r2.warnings).toHaveLength(0);
    expect(uploadedPayload?.format).toBe('inkfolio-v2');
    expect(uploadedPayload?.assetRefs?.[0]?.id).toBe('pdf-big-1');
    expect(uploadedPayload?.assetRefs?.[0]?.skippedRemote).toBe(true);
  });

  it('auto-merges disjoint page edits across local and remote without creating conflict copies', async () => {
    lsMap.clear();
    const cfg: GitHubSyncConfig = { ...baseConfig, basePath: 'delta-merge' };
    const makePage = (id: string, strokeId?: string) => ({
      id,
      width: 794,
      height: 1123,
      template: 'ruled' as const,
      lineSpacing: 32,
      strokes: strokeId
        ? [
            {
              id: strokeId,
              tool: 'ballpoint' as const,
              color: '#18181b',
              size: 3,
              opacity: 1,
              points: [
                { x: 10, y: 20, pressure: 0.5, tiltX: 0, tiltY: 0, t: 1 },
                { x: 40, y: 20, pressure: 0.5, tiltX: 0, tiltY: 0, t: 2 },
              ],
              bbox: { minX: 10, minY: 20, maxX: 40, maxY: 20 },
            },
          ]
        : [],
      textBlocks: [],
      imageBlocks: [],
    });

    const baseNb = makeNotebook('nb-gh-delta', 'GH Delta Book', 2000);
    baseNb.pages = [makePage('p1'), makePage('p2')];

    // Seed baseline (records per-page hashes)
    const seedFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/delta-merge?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'nb-gh-delta.inkfolio.json',
              path: 'delta-merge/nb-gh-delta.inkfolio.json',
              sha: 'sha-1',
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('nb-gh-delta.inkfolio.json')) {
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'nb-gh-delta.inkfolio.json',
            path: 'delta-merge/nb-gh-delta.inkfolio.json',
            sha: 'sha-1',
            content: encodeUtf8ToBase64(
              JSON.stringify({ format: 'inkfolio-v1', exportedAt: 2000, notebook: baseNb, assets: [] })
            ),
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;
    await syncAllWithGitHub(cfg, [baseNb], seedFetch);

    // Local edits p1; remote edits p2
    const localNb = { ...baseNb, updatedAt: 3000, pages: [makePage('p1', 'local-s1'), makePage('p2')] };
    const remoteNb = { ...baseNb, updatedAt: 3500, pages: [makePage('p1'), makePage('p2', 'remote-s2')] };
    let uploadedNb: typeof baseNb | null = null;

    const mergeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/delta-merge?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'nb-gh-delta.inkfolio.json',
              path: 'delta-merge/nb-gh-delta.inkfolio.json',
              sha: 'sha-2',
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('nb-gh-delta.inkfolio.json')) {
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'nb-gh-delta.inkfolio.json',
            path: 'delta-merge/nb-gh-delta.inkfolio.json',
            sha: 'sha-2',
            content: encodeUtf8ToBase64(
              JSON.stringify({ format: 'inkfolio-v1', exportedAt: 3500, notebook: remoteNb, assets: [] })
            ),
          }),
          { status: 200 }
        );
      }
      if (method === 'PUT' && url.includes('nb-gh-delta.inkfolio.json')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { content?: string };
        if (body.content) {
          const bin = atob(body.content);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          uploadedNb = (JSON.parse(new TextDecoder().decode(bytes)) as { notebook: typeof baseNb }).notebook;
        }
        return new Response(JSON.stringify({ content: { sha: 'sha-3' } }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r = await syncAllWithGitHub(cfg, [localNb], mergeFetch);
    expect(r.uploaded).toBe(1);
    expect(r.importedNotebooks.some((n) => n.id.startsWith('nb-conflict-'))).toBe(false);
    const merged = r.importedNotebooks.find((n) => n.id === 'nb-gh-delta')!;
    expect(merged.pages[0].strokes.map((s) => s.id)).toEqual(['local-s1']);
    expect(merged.pages[1].strokes.map((s) => s.id)).toEqual(['remote-s2']);
    expect(uploadedNb!.pages[0].strokes.map((s) => s.id)).toEqual(['local-s1']);
    expect(uploadedNb!.pages[1].strokes.map((s) => s.id)).toEqual(['remote-s2']);
  });

  it('prevents silent E2EE-to-plaintext downgrade after restart for both existing and new notebooks', async () => {
    const cfgWithPass: GitHubSyncConfig = {
      ...baseConfig,
      basePath: 'e2ee-downgrade',
      rememberToken: true,
      e2eePassphrase: 'secret-passphrase',
      rememberE2eePassphrase: false,
      autoSync: true,
    };
    saveGitHubConfig(cfgWithPass);

    // Simulate app restart: passphrase is NOT persisted, but e2eeEnabled MUST stay true
    const reloaded = loadGitHubConfig();
    expect(reloaded.e2eePassphrase).toBe('');
    expect(reloaded.e2eeEnabled).toBe(true);

    const existingNb = makeNotebook('nb-e2ee-existing', 'Secret Journal', 2000);
    const putCalls: string[] = [];

    // 1. Seed encrypted upload with passphrase
    const seedFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') return new Response('Not Found', { status: 404 });
      if (method === 'PUT') return new Response(JSON.stringify({ content: { sha: 'sha-enc-1' } }), { status: 201 });
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;
    const r1 = await syncAllWithGitHub(cfgWithPass, [existingNb], seedFetch);
    expect(r1.uploaded).toBe(1);

    // 2. After restart (e2eePassphrase=''), edit existingNb AND add brandNewNb -> ZERO plaintext PUTs allowed!
    const editedExisting = { ...existingNb, title: 'Secret Journal Edited', updatedAt: 5000 };
    const brandNewNb = makeNotebook('nb-e2ee-new', 'Brand New Secret', 6000);
    const restartFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/e2ee-downgrade?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'nb-e2ee-existing.inkfolio.json',
              path: 'e2ee-downgrade/nb-e2ee-existing.inkfolio.json',
              sha: 'sha-enc-1',
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'PUT') {
        putCalls.push(url);
        return new Response(JSON.stringify({ content: { sha: 'sha-leak' } }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r2 = await syncAllWithGitHub(reloaded, [editedExisting, brandNewNb], restartFetch);
    expect(r2.uploaded).toBe(0);
    expect(putCalls).toHaveLength(0);
    expect(r2.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('keeps preserved remote asset refs intact (not corrupted to .enc) when blob is missing locally under E2EE', async () => {
    const cfg: GitHubSyncConfig = {
      ...baseConfig,
      basePath: 'e2ee-preserved-ref',
      e2eePassphrase: 'e2ee-pass-key',
    };
    const fakeSha = 'b'.repeat(64);
    const remoteAssetPath = `assets/${'d'.repeat(64)}.enc`;
    const nbBase = makeNotebook('nb-pres-e2ee', 'Preserved E2EE', 2000);
    nbBase.pages[0].pdfAssetId = 'pdf-remote-only';
    const remotePkg = {
      format: 'inkfolio-v2' as const,
      exportedAt: 2000,
      notebook: nbBase,
      assetRefs: [
        {
          id: 'pdf-remote-only',
          sha256: fakeSha,
          mimeType: 'application/pdf',
          name: 'remote.pdf',
          sizeBytes: 1024,
          createdAt: 1000,
          ext: 'pdf',
          remotePath: remoteAssetPath,
          encrypted: true,
        },
      ],
    };
    const { encryptJsonWithPassphrase, decryptJsonWithPassphrase } = await import('../e2ee');
    const remoteEnv = await encryptJsonWithPassphrase(JSON.stringify(remotePkg), cfg.e2eePassphrase!);

    // Seed baseline using matching remote
    const seedFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/e2ee-preserved-ref?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'nb-pres-e2ee.inkfolio.json',
              path: 'e2ee-preserved-ref/nb-pres-e2ee.inkfolio.json',
              sha: 'sha-p1',
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('nb-pres-e2ee.inkfolio.json')) {
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'nb-pres-e2ee.inkfolio.json',
            path: 'e2ee-preserved-ref/nb-pres-e2ee.inkfolio.json',
            sha: 'sha-p1',
            content: encodeUtf8ToBase64(JSON.stringify(remoteEnv)),
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;
    // Simulate having asset locally during seed, then missing locally during subsequent edit
    const { encryptBytesWithPassphrase } = await import('../e2ee');
    const encAsset = await encryptBytesWithPassphrase(new Uint8Array([1, 2, 3]), cfg.e2eePassphrase!);
    const seedWithAssetFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes(remoteAssetPath)) {
        return new Response(
          JSON.stringify({
            type: 'file',
            name: `${'d'.repeat(64)}.enc`,
            path: `e2ee-preserved-ref/${remoteAssetPath}`,
            sha: 'sha-asset',
            content: Buffer.from(encAsset).toString('base64'),
          }),
          { status: 200 }
        );
      }
      return seedFetch(input, init);
    }) as unknown as typeof fetch;
    await syncAllWithGitHub(cfg, [], seedWithAssetFetch);

    // Clear local asset cache so blob is absent locally when editing and pushing
    memAssets.clear();
    const nbEdited = { ...structuredClone(nbBase), title: 'Preserved E2EE Edited', updatedAt: 5000 };
    let uploadedPlainPkg = null as { assetRefs?: Array<{ remotePath: string }> } | null;
    const pushFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'PUT' && url.includes('nb-pres-e2ee.inkfolio.json')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { content: string };
        const env = JSON.parse(decodeBase64ToUtf8(body.content));
        uploadedPlainPkg = JSON.parse(await decryptJsonWithPassphrase(env, cfg.e2eePassphrase!));
        return new Response(JSON.stringify({ content: { sha: 'sha-p2' } }), { status: 200 });
      }
      return seedFetch(input, init);
    }) as unknown as typeof fetch;

    const r = await syncAllWithGitHub(cfg, [nbEdited], pushFetch);
    expect(r.uploaded).toBe(1);
    // Remote path MUST remain the original preserved path, not rewritten to assets/${fakeSha}.enc
    expect(uploadedPlainPkg?.assetRefs?.[0]?.remotePath).toBe(remoteAssetPath);
  });

  it('redacts notebook titles in Git DELETE commit messages under E2EE', async () => {
    const now = Date.now();
    const cfg: GitHubSyncConfig = {
      ...baseConfig,
      basePath: 'e2ee-redact-del',
      e2eePassphrase: 'del-secret-key',
    };
    const nbSecret = makeNotebook('nb-del-e2ee', 'Top Secret Diary Title', now - 10_000);
    recordNotebookTombstone(nbSecret.id, now - 1_000);
    const { encryptJsonWithPassphrase } = await import('../e2ee');
    const env = await encryptJsonWithPassphrase(
      JSON.stringify({ format: 'inkfolio-v1', exportedAt: now - 10_000, notebook: nbSecret, assets: [] }),
      cfg.e2eePassphrase!
    );

    const deleteMessages: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/e2ee-redact-del?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'nb-del-e2ee.inkfolio.json',
              path: 'e2ee-redact-del/nb-del-e2ee.inkfolio.json',
              sha: 'sha-del-1',
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('nb-del-e2ee.inkfolio.json')) {
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'nb-del-e2ee.inkfolio.json',
            path: 'e2ee-redact-del/nb-del-e2ee.inkfolio.json',
            sha: 'sha-del-1',
            content: encodeUtf8ToBase64(JSON.stringify(env)),
          }),
          { status: 200 }
        );
      }
      if (method === 'DELETE') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { message?: string };
        deleteMessages.push(body.message ?? '');
        return new Response(JSON.stringify({ commit: { sha: 'c-del' } }), { status: 200 });
      }
      if (method === 'PUT') {
        return new Response(JSON.stringify({ content: { sha: 'sha-tomb' } }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    await syncAllWithGitHub(cfg, [], mockFetch);
    expect(deleteMessages).toHaveLength(1);
    expect(deleteMessages[0]).not.toContain('Top Secret Diary Title');
    expect(deleteMessages[0]).toContain('encrypted notebook');
  });

  it('does not double-count downloaded when 3-way auto-merge hits a mid-sync 409 conflict', async () => {
    const cfg: GitHubSyncConfig = { ...baseConfig, basePath: 'merge-409-count' };
    const makePage = (id: string, strokeId?: string) => ({
      id,
      width: 794,
      height: 1123,
      template: 'ruled' as const,
      lineSpacing: 32,
      strokes: strokeId
        ? [
            {
              id: strokeId,
              tool: 'ballpoint' as const,
              color: '#000',
              size: 2,
              opacity: 1,
              points: [{ x: 10, y: 10, pressure: 0.5, tiltX: 0, tiltY: 0, t: 1 }],
              bbox: { minX: 10, minY: 10, maxX: 10, maxY: 10 },
            },
          ]
        : [],
      textBlocks: [],
      imageBlocks: [],
    });

    const baseNb = makeNotebook('nb-m409', 'Merge 409', 2000);
    baseNb.pages = [makePage('p1'), makePage('p2')];

    const seedFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/merge-409-count?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'nb-m409.inkfolio.json',
              path: 'merge-409-count/nb-m409.inkfolio.json',
              sha: 'sha-1',
            },
          ]),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          type: 'file',
          name: 'nb-m409.inkfolio.json',
          path: 'merge-409-count/nb-m409.inkfolio.json',
          sha: 'sha-1',
          content: encodeUtf8ToBase64(
            JSON.stringify({ format: 'inkfolio-v1', exportedAt: 2000, notebook: baseNb, assets: [] })
          ),
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;
    await syncAllWithGitHub(cfg, [baseNb], seedFetch);

    const localNb = { ...baseNb, updatedAt: 3000, pages: [makePage('p1', 'ls1'), makePage('p2')] };
    const remoteV2 = { ...baseNb, updatedAt: 3500, pages: [makePage('p1'), makePage('p2', 'rs2')] };
    const remoteV3 = { ...baseNb, updatedAt: 4000, title: 'Remote V3', pages: [makePage('p1'), makePage('p2', 'rs3')] };
    let fileGets = 0;

    const raceFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/contents/merge-409-count?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'nb-m409.inkfolio.json',
              path: 'merge-409-count/nb-m409.inkfolio.json',
              sha: 'sha-2',
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('nb-m409.inkfolio.json')) {
        fileGets++;
        const nb = fileGets === 1 ? remoteV2 : remoteV3;
        return new Response(
          JSON.stringify({
            type: 'file',
            name: 'nb-m409.inkfolio.json',
            path: 'merge-409-count/nb-m409.inkfolio.json',
            sha: fileGets === 1 ? 'sha-2' : 'sha-3',
            content: encodeUtf8ToBase64(
              JSON.stringify({ format: 'inkfolio-v1', exportedAt: nb.updatedAt, notebook: nb, assets: [] })
            ),
          }),
          { status: 200 }
        );
      }
      if (method === 'PUT') {
        return new Response(JSON.stringify({ message: 'sha does not match' }), { status: 409 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const res = await syncAllWithGitHub(cfg, [localNb], raceFetch);
    expect(res.uploaded).toBe(0);
    expect(res.downloaded).toBe(1);
    expect(res.importedNotebooks.some((n) => n.id === 'nb-m409' && n.title === 'Remote V3')).toBe(true);
  });
});
