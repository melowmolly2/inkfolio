import { describe, expect, it } from 'vitest';
import {
  E2EE_FORMAT,
  decryptJsonWithPassphrase,
  encryptJsonWithPassphrase,
  isEncryptedEnvelope,
} from '../e2ee';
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
});
