import { describe, expect, it, vi } from 'vitest';
import type { Notebook } from '../../types/note';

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

  it('uploads new local notebooks, updates stale remote ones with sha, and downloads newer remote notebooks', async () => {
    const localNewer = makeNotebook('nb-1', 'Giải tích 2', 5000);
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

    const result = await syncAllWithGitHub(baseConfig, [localNewer, localOnly], mockFetch);
    expect(result.uploaded).toBe(2);
    expect(result.downloaded).toBe(1);
    expect(result.skipped).toBe(0);
    expect(result.importedNotebooks.map((n) => n.id)).toEqual(['nb-3']);

    // Update of existing remote file includes its sha; brand-new file omits sha
    const updatePut = putPayloads.find((p) => p.url.includes('giai-tich-2-nb-1'));
    const addPut = putPayloads.find((p) => p.url.includes('triet-hoc'));
    expect(updatePut?.body.sha).toBe('sha-nb-1');
    expect(addPut?.body.sha).toBeUndefined();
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
