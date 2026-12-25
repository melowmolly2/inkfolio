import { describe, expect, it } from 'vitest';
import {
  E2EE_FORMAT,
  decryptJsonWithPassphrase,
  encryptJsonWithPassphrase,
  isEncryptedEnvelope,
} from '../e2ee';
import { syncAllWithGitHub } from '../githubSync';
import { syncAllWithWebDav } from '../webdavSync';
import type { Notebook } from '../../types/note';

describe('E2EE (AES-256-GCM + PBKDF2-SHA256)', () => {
  it('roundtrips Unicode/Vietnamese notebook JSON and produces unique random salt & IV', async () => {
    const payload = JSON.stringify({
      format: 'inkfolio-v1',
      notebook: { id: 'nb-1', title: 'Sổ tay Toán giải tích — Bí mật 🔐' },
    });

    const env1 = await encryptJsonWithPassphrase(payload, 'mat-khau-manh-123');
    const env2 = await encryptJsonWithPassphrase(payload, 'mat-khau-manh-123');

    expect(isEncryptedEnvelope(env1)).toBe(true);
    expect(env1.format).toBe(E2EE_FORMAT);
    expect(env1.ciphertext).not.toContain('giải tích');
    expect(env1.salt).not.toBe(env2.salt);
    expect(env1.iv).not.toBe(env2.iv);

    const decrypted = await decryptJsonWithPassphrase(env1, 'mat-khau-manh-123');
    expect(decrypted).toBe(payload);
  });

  it('rejects wrong passphrase and tampered ciphertext/IV', async () => {
    const env = await encryptJsonWithPassphrase('{"secret":42}', 'correct-horse');
    await expect(decryptJsonWithPassphrase(env, 'wrong-horse')).rejects.toThrow();

    const tampered = {
      ...env,
      ciphertext: env.ciphertext.slice(0, -2) + (env.ciphertext.endsWith('AA') ? 'BB' : 'AA'),
    };
    await expect(decryptJsonWithPassphrase(tampered, 'correct-horse')).rejects.toThrow();
  });

  it('encrypts WebDAV uploads with inkfolio-e2ee-v1 and decrypts back cleanly', async () => {
    const store = new Map<string, { body: string; etag: string }>();
    let seq = 1;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      const path = new URL(url).pathname;

      if (method === 'MKCOL') return new Response('', { status: 201 });
      if (method === 'PROPFIND') {
        const items = Array.from(store.entries())
          .map(
            ([p, v]) => `<d:response><d:href>${p}</d:href><d:propstat><d:prop><d:getetag>${v.etag}</d:getetag><d:getcontentlength>${v.body.length}</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
          )
          .join('');
        return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${items}</d:multistatus>`, {
          status: 207,
        });
      }
      if (method === 'PUT') {
        const body = typeof init?.body === 'string' ? init.body : '';
        const etag = `"e${seq++}"`;
        store.set(path, { body, etag });
        return new Response('', { status: 201, headers: { etag } });
      }
      if (method === 'GET') {
        const item = store.get(path);
        if (!item) return new Response('', { status: 404 });
        return new Response(item.body, { status: 200, headers: { etag: item.etag } });
      }
      return new Response('', { status: 405 });
    };

    const localNb: Notebook = {
      id: 'nb-secret-e2ee',
      title: 'Top Secret Thesis Notes',
      folderId: null,
      tags: ['private'],
      coverColor: '#2563eb',
      defaultTemplate: 'ruled',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1000,
      updatedAt: 2000,
      pages: [
        {
          id: 'p-1',
          width: 794,
          height: 1123,
          template: 'ruled',
          lineSpacing: 32,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    };

    const cfg = {
      serverUrl: 'https://dav.example.com',
      remotePath: '/InkFolio-E2EE-Test',
      username: 'u',
      password: 'p',
      rememberPassword: false,
      autoSync: false,
      e2eePassphrase: 'my-strong-passphrase',
      rememberE2eePassphrase: false,
    };

    const up = await syncAllWithWebDav(cfg, [localNb], { fetchImpl: fakeFetch });
    expect(up.uploaded).toBe(1);
    const nbEntry = Array.from(store.entries()).find(([k]) => k.endsWith('.inkfolio.json'));
    expect(nbEntry).toBeDefined();
    // Plaintext title MUST NOT leak into the stored remote body
    expect(nbEntry![1].body).not.toContain('Top Secret Thesis Notes');
    expect(isEncryptedEnvelope(JSON.parse(nbEntry![1].body))).toBe(true);

    // Pull on a fresh device with missing passphrase -> safe warning, no crash
    const noKeyRes = await syncAllWithWebDav(
      { ...cfg, e2eePassphrase: '' },
      [],
      { fetchImpl: fakeFetch }
    );
    expect(noKeyRes.downloaded).toBe(0);
    expect(noKeyRes.warnings.length).toBeGreaterThan(0);

    // Pull on a fresh device with the correct passphrase -> decrypts cleanly
    const downRes = await syncAllWithWebDav(cfg, [], { fetchImpl: fakeFetch });
    expect(downRes.downloaded).toBe(1);
    expect(downRes.importedNotebooks[0].title).toBe('Top Secret Thesis Notes');
  });

  it('decrypts E2EE envelopes on GitHub HTTP 409 conflict recovery', async () => {
    const passphrase = 'gh-e2ee-recovery-key';
    const remoteNb: Notebook = {
      id: 'nb-gh-409',
      title: 'Remote Encrypted Note',
      folderId: null,
      tags: [],
      coverColor: '#16a34a',
      defaultTemplate: 'blank',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1000,
      updatedAt: 3000,
      pages: [
        {
          id: 'p-1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 32,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    };
    const localNb: Notebook = {
      ...remoteNb,
      title: 'Local Diverged Note',
      updatedAt: 2500,
    };
    const remoteEnvelope = await encryptJsonWithPassphrase(
      JSON.stringify({
        format: 'inkfolio-v1',
        exportedAt: 3000,
        notebook: remoteNb,
        assets: [],
      }),
      passphrase
    );
    const remoteB64 = Buffer.from(JSON.stringify(remoteEnvelope), 'utf8').toString('base64');

    let putBody = '';
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();

      if (method === 'GET' && url.includes('/contents/inkfolio?ref=')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (method === 'PUT' && url.includes('nb-gh-409.inkfolio.json')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { content?: string };
        if (parsed.content) {
          putBody = Buffer.from(parsed.content, 'base64').toString('utf8');
        }
        return new Response(JSON.stringify({ message: 'SHA conflict' }), { status: 409 });
      }
      if (method === 'GET' && url.includes('nb-gh-409.inkfolio.json')) {
        return new Response(
          JSON.stringify({
            name: 'nb-gh-409.inkfolio.json',
            path: 'inkfolio/nb-gh-409.inkfolio.json',
            sha: 'sha-remote-new',
            type: 'file',
            content: remoteB64,
            encoding: 'base64',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    };

    const res = await syncAllWithGitHub(
      {
        repo: 'octocat/inkfolio-test',
        branch: 'main',
        basePath: 'inkfolio',
        token: 'ghp_test',
        rememberToken: false,
        e2eePassphrase: passphrase,
      },
      [localNb],
      fakeFetch
    );

    // Uploaded body was encrypted (no plaintext title leak)
    expect(putBody).not.toContain('Local Diverged Note');
    expect(isEncryptedEnvelope(JSON.parse(putBody))).toBe(true);

    // Conflict recovery decrypted remote envelope and preserved local conflict copy
    expect(res.downloaded).toBe(1);
    const conflictCopy = res.importedNotebooks.find((n) => n.conflictOfNotebookId === 'nb-gh-409');
    const pulledRemote = res.importedNotebooks.find((n) => n.id === 'nb-gh-409');
    expect(conflictCopy?.title).toContain('Local Diverged Note');
    expect(pulledRemote?.title).toBe('Remote Encrypted Note');
  });
});
