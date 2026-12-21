import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notebook } from '../../types/note';

const lsMap = new Map<string, string>();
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
  getAsset: vi.fn(async () => undefined),
  saveAsset: vi.fn(async () => {}),
  saveNotebook: vi.fn(async () => {}),
}));

import {
  decodeBase64ToUtf8,
  encodeUtf8ToBase64,
  normalizeGitHubBasePath,
  parseGitHubRepo,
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
});
