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

import {
  E2EE_FORMAT,
  MAX_PBKDF2_ITERATIONS,
  decryptBytesWithPassphrase,
  decryptJsonWithPassphrase,
  deriveEncryptedAssetKey,
  encryptBytesWithPassphrase,
  encryptJsonWithPassphrase,
  isEncryptedBinaryAsset,
  isEncryptedEnvelope,
} from '../e2ee';
import { computeBlobSha256 } from '../localSync';
import { syncAllWithGitHub } from '../githubSync';
import { syncAllWithWebDav } from '../webdavSync';

describe('E2EE (AES-256-GCM + PBKDF2-SHA256)', () => {
  beforeEach(() => {
    lsMap.clear();
    memAssets.clear();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });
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

  it('roundtrips encrypted binary assets with magic header and rejects wrong passphrase', async () => {
    const raw = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 250, 255]);
    const encrypted = await encryptBytesWithPassphrase(raw, 'asset-pass-2026');

    expect(isEncryptedBinaryAsset(raw)).toBe(false);
    expect(isEncryptedBinaryAsset(encrypted)).toBe(true);
    expect(encrypted.byteLength).toBeGreaterThan(raw.byteLength);

    const decrypted = await decryptBytesWithPassphrase(encrypted, 'asset-pass-2026');
    expect(Array.from(decrypted)).toEqual(Array.from(raw));

    await expect(decryptBytesWithPassphrase(encrypted, 'wrong-pass')).rejects.toThrow();
    await expect(decryptBytesWithPassphrase(raw, 'asset-pass-2026')).rejects.toThrow();
  });

  it('rejects unbounded or non-integer PBKDF2 iteration counts in JSON envelopes and binary headers', async () => {
    const valid = await encryptJsonWithPassphrase('{"ok":true}', 'pass-123');
    expect(isEncryptedEnvelope(valid)).toBe(true);
    expect(isEncryptedEnvelope({ ...valid, iterations: 9_999 })).toBe(false);
    expect(isEncryptedEnvelope({ ...valid, iterations: MAX_PBKDF2_ITERATIONS + 1 })).toBe(false);
    expect(isEncryptedEnvelope({ ...valid, iterations: Number.POSITIVE_INFINITY })).toBe(false);
    expect(isEncryptedEnvelope({ ...valid, iterations: 210_000.5 })).toBe(false);

    await expect(
      decryptJsonWithPassphrase({ ...valid, iterations: MAX_PBKDF2_ITERATIONS + 1 }, 'pass-123')
    ).rejects.toThrow('Invalid E2EE iteration count');

    const encBin = await encryptBytesWithPassphrase(new Uint8Array([1, 2, 3, 4]), 'pass-123');
    const tamperedBin = new Uint8Array(encBin);
    // Overwrite uint32 iterations at byte offset 10 with 0x05000000 (~83M > MAX_PBKDF2_ITERATIONS)
    new DataView(tamperedBin.buffer).setUint32(10, 0x05000000, false);
    await expect(decryptBytesWithPassphrase(tamperedBin, 'pass-123')).rejects.toThrow(
      'Invalid E2EE iteration count'
    );
  });

  it('end-to-end encrypts binary assets on WebDAV with passphrase-keyed paths and survives passphrase rotation', async () => {
    const imgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 11, 22, 33, 44]);
    const imgBlob = new Blob([imgBytes], { type: 'image/png' });
    const plainSha = await computeBlobSha256(imgBlob);
    memAssets.set('img-e2ee-1', {
      id: 'img-e2ee-1',
      mimeType: 'image/png',
      name: 'secret-diagram.png',
      blob: imgBlob,
      createdAt: 1000,
    });

    const localNb: Notebook = {
      id: 'nb-dav-e2ee-bin',
      title: 'WebDAV Binary E2EE',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'blank',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1000,
      updatedAt: 2000,
      pages: [
        {
          id: 'p1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 32,
          strokes: [],
          textBlocks: [],
          imageBlocks: [{ id: 'ib-1', assetId: 'img-e2ee-1', x: 0, y: 0, width: 100, height: 100 }],
        },
      ],
    };

    const store = new Map<string, { data: Uint8Array; etag: string }>();
    let seq = 1;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      const path = new URL(url).pathname;

      if (method === 'MKCOL') return new Response('', { status: 201 });
      if (method === 'HEAD') {
        return new Response('', { status: store.has(path) ? 200 : 404 });
      }
      if (method === 'PROPFIND') {
        const items = Array.from(store.entries())
          .filter(([p]) => p.endsWith('.inkfolio.json'))
          .map(
            ([p, v]) =>
              `<d:response><d:href>${p}</d:href><d:propstat><d:prop><d:getetag>${v.etag}</d:getetag><d:getcontentlength>${v.data.byteLength}</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
          )
          .join('');
        return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${items}</d:multistatus>`, {
          status: 207,
        });
      }
      if (method === 'PUT') {
        let data: Uint8Array;
        if (typeof init?.body === 'string') {
          data = new TextEncoder().encode(init.body);
        } else if (init?.body instanceof Blob) {
          data = new Uint8Array(await init.body.arrayBuffer());
        } else {
          data = new Uint8Array(0);
        }
        const etag = `"e${seq++}"`;
        store.set(path, { data, etag });
        return new Response('', { status: 201, headers: { etag } });
      }
      if (method === 'GET') {
        const item = store.get(path);
        if (!item) return new Response('', { status: 404 });
        return new Response(new Uint8Array(item.data), { status: 200, headers: { etag: item.etag } });
      }
      return new Response('', { status: 405 });
    };

    const baseCfg = {
      serverUrl: 'https://dav.example.com',
      remotePath: '/InkFolio-E2EE-Bin',
      username: 'u',
      password: 'p',
      rememberPassword: false,
      autoSync: false,
      rememberE2eePassphrase: false,
    };

    // 1. Upload with passphrase-1
    const up1 = await syncAllWithWebDav(
      { ...baseCfg, e2eePassphrase: 'passphrase-one' },
      [localNb],
      { fetchImpl: fakeFetch }
    );
    expect(up1.uploaded).toBe(1);
    const encAssetEntries1 = Array.from(store.entries()).filter(([k]) => k.endsWith('.enc'));
    expect(encAssetEntries1).toHaveLength(1);
    const [encPath1, encItem1] = encAssetEntries1[0];
    // Filename must NOT leak plaintext SHA-256
    expect(encPath1).not.toContain(plainSha);
    expect(encPath1).toContain(await deriveEncryptedAssetKey('passphrase-one', plainSha));
    expect(isEncryptedBinaryAsset(encItem1.data)).toBe(true);

    // 2. Pull on fresh device with passphrase-1 -> restores exact plaintext image bytes
    memAssets.clear();
    lsMap.clear();
    const down1 = await syncAllWithWebDav(
      { ...baseCfg, e2eePassphrase: 'passphrase-one' },
      [],
      { fetchImpl: fakeFetch }
    );
    expect(down1.downloaded).toBe(1);
    const restored1 = memAssets.get('img-e2ee-1');
    expect(restored1).toBeDefined();
    expect(Array.from(new Uint8Array(await restored1!.blob.arrayBuffer()))).toEqual(Array.from(imgBytes));

    // 3. Rotate passphrase to passphrase-two and push an edited notebook -> new .enc file created
    const editedNb: Notebook = { ...localNb, title: 'WebDAV Binary E2EE Rotated', updatedAt: 3000 };
    const up2 = await syncAllWithWebDav(
      { ...baseCfg, e2eePassphrase: 'passphrase-two' },
      [editedNb],
      { fetchImpl: fakeFetch }
    );
    expect(up2.uploaded).toBe(1);
    const expectedKey2 = await deriveEncryptedAssetKey('passphrase-two', plainSha);
    expect(Array.from(store.keys()).some((k) => k.endsWith(`/${expectedKey2}.enc`))).toBe(true);

    // 4. Fresh device pulls with passphrase-two -> decrypts rotated binary asset cleanly
    memAssets.clear();
    lsMap.clear();
    const down2 = await syncAllWithWebDav(
      { ...baseCfg, e2eePassphrase: 'passphrase-two' },
      [],
      { fetchImpl: fakeFetch }
    );
    expect(down2.downloaded).toBe(1);
    expect(down2.warnings).toHaveLength(0);
    const restored2 = memAssets.get('img-e2ee-1');
    expect(restored2).toBeDefined();
    expect(Array.from(new Uint8Array(await restored2!.blob.arrayBuffer()))).toEqual(Array.from(imgBytes));
  });

  it('end-to-end encrypts binary assets on GitHub with passphrase-keyed paths and survives passphrase rotation', async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 99, 88, 77]);
    const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
    const plainSha = await computeBlobSha256(pdfBlob);
    memAssets.set('pdf-e2ee-1', {
      id: 'pdf-e2ee-1',
      mimeType: 'application/pdf',
      name: 'confidential.pdf',
      blob: pdfBlob,
      createdAt: 1000,
    });

    const localNb: Notebook = {
      id: 'nb-gh-e2ee-bin',
      title: 'GitHub Binary E2EE',
      folderId: null,
      tags: [],
      coverColor: '#16a34a',
      defaultTemplate: 'blank',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1000,
      updatedAt: 2000,
      pages: [
        {
          id: 'p1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 32,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
          pdfAssetId: 'pdf-e2ee-1',
        },
      ],
    };

    const files = new Map<string, { b64: string; sha: string }>();
    let shaSeq = 1;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      const contentsPrefix = '/repos/octocat/e2ee-repo/contents/';
      const idx = url.indexOf(contentsPrefix);
      const pathAndQuery = idx >= 0 ? url.slice(idx + contentsPrefix.length) : '';
      const repoPath = decodeURIComponent(pathAndQuery.split('?')[0]);

      if (method === 'GET') {
        if (repoPath === 'inkfolio' || repoPath === 'inkfolio/assets') {
          const prefix = `${repoPath}/`;
          const entries = Array.from(files.entries())
            .filter(([p]) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))
            .map(([p, v]) => ({
              type: 'file',
              name: p.slice(prefix.length),
              path: p,
              sha: v.sha,
            }));
          return new Response(JSON.stringify(entries), { status: 200 });
        }
        const item = files.get(repoPath);
        if (!item) return new Response('Not Found', { status: 404 });
        return new Response(
          JSON.stringify({
            type: 'file',
            name: repoPath.split('/').pop(),
            path: repoPath,
            sha: item.sha,
            content: item.b64,
            encoding: 'base64',
          }),
          { status: 200 }
        );
      }

      if (method === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { content: string };
        const sha = `sha-${shaSeq++}`;
        files.set(repoPath, { b64: body.content, sha });
        return new Response(JSON.stringify({ content: { sha } }), { status: 201 });
      }

      return new Response('Not Found', { status: 404 });
    };

    const baseCfg = {
      repo: 'octocat/e2ee-repo',
      branch: 'main',
      basePath: 'inkfolio',
      token: 'ghp_test',
      rememberToken: false,
    };

    // 1. Upload with passphrase-alpha
    const up1 = await syncAllWithGitHub(
      { ...baseCfg, e2eePassphrase: 'passphrase-alpha' },
      [localNb],
      fakeFetch
    );
    expect(up1.uploaded).toBe(1);
    const keyAlpha = await deriveEncryptedAssetKey('passphrase-alpha', plainSha);
    const assetEntry1 = files.get(`inkfolio/assets/${keyAlpha}.enc`);
    expect(assetEntry1).toBeDefined();
    expect(files.has(`inkfolio/assets/${plainSha}.enc`)).toBe(false);
    const assetBytes1 = new Uint8Array(Buffer.from(assetEntry1!.b64, 'base64'));
    expect(isEncryptedBinaryAsset(assetBytes1)).toBe(true);

    // 2. Fresh device pulls with passphrase-alpha
    memAssets.clear();
    lsMap.clear();
    const down1 = await syncAllWithGitHub(
      { ...baseCfg, e2eePassphrase: 'passphrase-alpha' },
      [],
      fakeFetch
    );
    expect(down1.downloaded).toBe(1);
    expect(Array.from(new Uint8Array(await memAssets.get('pdf-e2ee-1')!.blob.arrayBuffer()))).toEqual(
      Array.from(pdfBytes)
    );

    // 3. Rotate passphrase to passphrase-beta and push edit -> uploads distinct .enc blob
    const editedNb: Notebook = { ...localNb, title: 'GitHub Binary E2EE Rotated', updatedAt: 4000 };
    const up2 = await syncAllWithGitHub(
      { ...baseCfg, e2eePassphrase: 'passphrase-beta' },
      [editedNb],
      fakeFetch
    );
    expect(up2.uploaded).toBe(1);
    const keyBeta = await deriveEncryptedAssetKey('passphrase-beta', plainSha);
    expect(keyBeta).not.toBe(keyAlpha);
    expect(files.has(`inkfolio/assets/${keyBeta}.enc`)).toBe(true);

    // 4. Fresh device pulls with passphrase-beta -> decrypts cleanly
    memAssets.clear();
    lsMap.clear();
    const down2 = await syncAllWithGitHub(
      { ...baseCfg, e2eePassphrase: 'passphrase-beta' },
      [],
      fakeFetch
    );
    expect(down2.downloaded).toBe(1);
    expect(down2.warnings).toHaveLength(0);
    expect(Array.from(new Uint8Array(await memAssets.get('pdf-e2ee-1')!.blob.arrayBuffer()))).toEqual(
      Array.from(pdfBytes)
    );
  });
});
