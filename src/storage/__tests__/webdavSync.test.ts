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
  buildBasicAuthHeader,
  buildWebDavUrl,
  ensureWebDavDirectory,
  loadWebDavConfig,
  normalizeRemotePath,
  normalizeWebDavBaseUrl,
  parsePropfindResponse,
  saveWebDavConfig,
  syncAllWithWebDav,
  testWebDavConnection,
  type WebDavConfig,
} from '../webdavSync';

beforeEach(() => {
  lsMap.clear();
  memAssets.clear();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('webdavSync URL & auth helpers', () => {
  it('normalizes URLs and paths safely', () => {
    expect(normalizeWebDavBaseUrl('https://cloud.example.com/dav///')).toBe(
      'https://cloud.example.com/dav'
    );
    expect(normalizeRemotePath('\\InkFolio//Notes/')).toBe('InkFolio/Notes');
    expect(
      buildWebDavUrl('https://cloud.example.com/dav/', '/InkFolio/My Notes/', 'math-123.inkfolio.json')
    ).toBe('https://cloud.example.com/dav/InkFolio/My%20Notes/math-123.inkfolio.json');
  });

  it('encodes Basic Auth headers for UTF-8 credentials', () => {
    expect(buildBasicAuthHeader('', '')).toBeNull();
    expect(buildBasicAuthHeader('alice', 'secret')).toBe(`Basic ${btoa('alice:secret')}`);
  });
});

describe('parsePropfindResponse', () => {
  it('parses Nextcloud/Synology WebDAV PROPFIND XML responses', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/remote.php/dav/files/minh/InkFolio/</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype><d:collection/></d:resourcetype>
        <d:getlastmodified>Sun, 20 Dec 2026 10:00:00 GMT</d:getlastmodified>
      </d:prop>
    </d:propstat>
  </d:response>
  <d:response>
    <d:href>/remote.php/dav/files/minh/InkFolio/giai-tich-ab12cd.inkfolio.json</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype/>
        <d:getlastmodified>Sun, 20 Dec 2026 12:30:00 GMT</d:getlastmodified>
        <d:getcontentlength>4280</d:getcontentlength>
        <d:getetag>"etag-abc-123"</d:getetag>
      </d:prop>
    </d:propstat>
  </d:response>
</d:multistatus>`;

    const files = parsePropfindResponse(xml);
    expect(files).toHaveLength(2);
    expect(files[0].isCollection).toBe(true);
    expect(files[1].isCollection).toBe(false);
    expect(files[1].name).toBe('giai-tich-ab12cd.inkfolio.json');
    expect(files[1].contentLength).toBe(4280);
    expect(files[1].etag).toBe('"etag-abc-123"');
    expect(files[1].lastModified).toBe(Date.parse('Sun, 20 Dec 2026 12:30:00 GMT'));
  });

  it('does not double-unescape XML entities and decodes numeric apostrophe', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/dav/InkFolio/note&amp;lt;1&amp;gt;&amp;quot;a&#39;b&apos;.inkfolio.json</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype/>
        <d:getetag>"tag&amp;quot;1"</d:getetag>
      </d:prop>
    </d:propstat>
  </d:response>
</d:multistatus>`;
    const files = parsePropfindResponse(xml);
    expect(files).toHaveLength(1);
    expect(files[0].href).toBe("/dav/InkFolio/note&lt;1&gt;&quot;a'b'.inkfolio.json");
    expect(files[0].etag).toBe('"tag&quot;1"');
  });
});

describe('syncAllWithWebDav case-insensitive filename matching', () => {
  it('recognizes uppercase .INKFOLIO.JSON remote filenames', async () => {
    lsMap.clear();
    const nb: Notebook = {
      id: 'nb-upper-ext',
      title: 'Upper Ext',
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
          lineSpacing: 28,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    };
    const cfg: WebDavConfig = {
      serverUrl: 'https://cloud.example.com/dav',
      remotePath: '/InkFolio-upper',
      username: 'u',
      password: 'p',
      rememberPassword: false,
      autoSync: false,
    };
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        return new Response(
          `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/InkFolio-upper/NOTE.INKFOLIO.JSON</d:href><d:propstat><d:prop><d:resourcetype/><d:getlastmodified>Sun, 20 Dec 2026 12:00:00 GMT</d:getlastmodified><d:getcontentlength>300</d:getcontentlength><d:getetag>"e1"</d:getetag></d:prop></d:propstat></d:response></d:multistatus>`,
          { status: 207 }
        );
      }
      return new Response(
        JSON.stringify({ format: 'inkfolio-v1', exportedAt: 2000, notebook: nb, assets: [] }),
        { status: 200, headers: { ETag: '"e1"' } }
      );
    }) as unknown as typeof fetch;

    const res = await syncAllWithWebDav(cfg, [], { fetchImpl: mockFetch });
    expect(res.downloaded).toBe(1);
    expect(res.importedNotebooks[0].id).toBe('nb-upper-ext');
  });
});

describe('testWebDavConnection', () => {
  const baseCfg: WebDavConfig = {
    serverUrl: 'https://cloud.example.com/dav',
    remotePath: '/InkFolio',
    username: 'minh',
    password: 'app-password',
    rememberPassword: false,
    autoSync: false,
  };

  it('reports success on HTTP 207 Multi-Status', async () => {
    const mockFetch = vi.fn(async () => ({
      ok: true,
      status: 207,
      statusText: 'Multi-Status',
    })) as unknown as typeof fetch;

    const res = await testWebDavConnection(baseCfg, mockFetch);
    expect(res.ok).toBe(true);
    expect(res.status).toBe(207);
  });

  it('reports auth error on HTTP 401', async () => {
    const mockFetch = vi.fn(async () => ({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
    })) as unknown as typeof fetch;

    const res = await testWebDavConnection(baseCfg, mockFetch);
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
  });

  it('sends If-Match ETag on PUT and preserves conflict copy on HTTP 412 Precondition Failed', async () => {
    const baseNb: Notebook = {
      id: 'nb-dav-1',
      title: 'Toán rời rạc',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'dot',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1000,
      updatedAt: Date.parse('Sun, 20 Dec 2026 12:00:00 GMT'),
      pages: [
        {
          id: 'p1',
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
    const localNb: Notebook = {
      ...baseNb,
      title: 'Toán rời rạc (local)',
      updatedAt: Date.parse('Sun, 20 Dec 2026 14:00:00 GMT'),
    };
    const remoteNb: Notebook = {
      ...baseNb,
      title: 'Toán rời rạc (server updated)',
      updatedAt: Date.parse('Sun, 20 Dec 2026 15:00:00 GMT'),
    };

    const cfg: WebDavConfig = { ...baseCfg, remotePath: '/InkFolio-412' };

    // 1st sync: identical baseline -> records strong ETag "etag-v1" and contentHash
    const seedFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        return new Response(
          `<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/InkFolio-412/nb-dav-1.inkfolio.json</d:href><d:propstat><d:prop><d:resourcetype/><d:getlastmodified>Sun, 20 Dec 2026 12:00:00 GMT</d:getlastmodified><d:getcontentlength>1024</d:getcontentlength><d:getetag>"etag-v1"</d:getetag></d:prop></d:propstat></d:response></d:multistatus>`,
          { status: 207 }
        );
      }
      return new Response(
        JSON.stringify({ format: 'inkfolio-v1', exportedAt: baseNb.updatedAt, notebook: baseNb, assets: [] }),
        { status: 200, headers: { ETag: '"etag-v1"' } }
      );
    }) as unknown as typeof fetch;
    await syncAllWithWebDav(cfg, [baseNb], { fetchImpl: seedFetch });

    // 2nd sync: local edited, server returns 412 on PUT
    let observedIfMatch: string | undefined;
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') {
        return new Response(null, { status: 405 });
      }
      if (method === 'PROPFIND') {
        const xml = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/dav/InkFolio-412/nb-dav-1.inkfolio.json</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype/>
        <d:getlastmodified>Sun, 20 Dec 2026 12:00:00 GMT</d:getlastmodified>
        <d:getcontentlength>1024</d:getcontentlength>
        <d:getetag>"etag-v1"</d:getetag>
      </d:prop>
    </d:propstat>
  </d:response>
</d:multistatus>`;
        return new Response(xml, { status: 207 });
      }
      if (method === 'PUT') {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        observedIfMatch = headers['If-Match'];
        return new Response('Precondition Failed', { status: 412, statusText: 'Precondition Failed' });
      }
      if (method === 'GET') {
        return new Response(
          JSON.stringify({ format: 'inkfolio-v1', exportedAt: remoteNb.updatedAt, notebook: remoteNb, assets: [] }),
          { status: 200, headers: { ETag: '"etag-v2"' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const result = await syncAllWithWebDav(cfg, [localNb], { fetchImpl: mockFetch });
    expect(observedIfMatch).toBe('"etag-v1"');
    expect(result.downloaded).toBe(1);
    expect(result.warnings.length).toBeGreaterThanOrEqual(1);
    expect(result.importedNotebooks.some((n) => n.id.startsWith('nb-conflict-'))).toBe(true);
    expect(result.importedNotebooks.some((n) => n.id === 'nb-dav-1' && n.title === 'Toán rời rạc (server updated)')).toBe(true);
  });

  it('omits If-Match for weak ETags (W/"...") and sends If-None-Match: * on new file creation', async () => {
    const nb: Notebook = {
      id: 'nb-weak-etag',
      title: 'Weak ETag Test',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'dot',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1000,
      updatedAt: Date.parse('Sun, 20 Dec 2026 12:00:00 GMT'),
      pages: [
        {
          id: 'p1',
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
    const cfg: WebDavConfig = { ...baseCfg, remotePath: '/InkFolio-weak' };

    let createIfNoneMatch: string | undefined;
    const createFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"></d:multistatus>`, { status: 207 });
      }
      if (method === 'PUT') {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        createIfNoneMatch = headers['If-None-Match'];
        return new Response(null, { status: 201, headers: { ETag: 'W/"weak-1"' } });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r1 = await syncAllWithWebDav(cfg, [nb], { fetchImpl: createFetch });
    expect(r1.uploaded).toBe(1);
    expect(createIfNoneMatch).toBe('*');

    // Update with weak ETag on server -> must NOT send If-Match, and must NOT trigger false conflict
    let updateIfMatch: string | undefined;
    const nbEdited = { ...nb, title: 'Weak ETag Edited', updatedAt: nb.updatedAt + 5000 };
    const updateFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        return new Response(
          `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/InkFolio-weak/nb-weak-etag.inkfolio.json</d:href><d:propstat><d:prop><d:resourcetype/><d:getlastmodified>Sun, 20 Dec 2026 12:00:00 GMT</d:getlastmodified><d:getcontentlength>500</d:getcontentlength><d:getetag>W/"weak-1"</d:getetag></d:prop></d:propstat></d:response></d:multistatus>`,
          { status: 207 }
        );
      }
      if (method === 'PUT') {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        updateIfMatch = headers['If-Match'];
        return new Response(null, { status: 204, headers: { ETag: 'W/"weak-2"' } });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r2 = await syncAllWithWebDav(cfg, [nbEdited], { fetchImpl: updateFetch });
    expect(r2.uploaded).toBe(1);
    expect(r2.warnings).toHaveLength(0);
    expect(updateIfMatch).toBeUndefined();
  });

  it('uploads inkfolio-v2 raw binary assets via MKCOL/HEAD/PUT and skips PUT when HEAD returns 200', async () => {
    memAssets.clear();
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    memAssets.set('pdf-1', {
      id: 'pdf-1',
      mimeType: 'application/pdf',
      name: 'lecture.pdf',
      blob: new Blob([pdfBytes], { type: 'application/pdf' }),
      createdAt: 1000,
    });
    const nb: Notebook = {
      id: 'nb-dav-v2',
      title: 'WebDAV V2',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'blank',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1000,
      updatedAt: 5000,
      pages: [
        {
          id: 'p1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 28,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
          pdfAssetId: 'pdf-1',
        },
      ],
    };

    const cfg: WebDavConfig = { ...baseCfg, remotePath: '/InkFolio-v2' };
    const mkcolUrls: string[] = [];
    const assetPutHeaders: Array<Record<string, string>> = [];
    let uploadedJson = '';
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') {
        mkcolUrls.push(url);
        return new Response(null, { status: 201 });
      }
      if (method === 'PROPFIND') {
        return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"></d:multistatus>`, { status: 207 });
      }
      if (method === 'HEAD' && url.includes('/assets/')) {
        return new Response(null, { status: 404 });
      }
      if (method === 'PUT' && url.includes('/assets/')) {
        assetPutHeaders.push((init?.headers ?? {}) as Record<string, string>);
        return new Response(null, { status: 201 });
      }
      if (method === 'PUT' && url.endsWith('/nb-dav-v2.inkfolio.json')) {
        uploadedJson = String(init?.body ?? '');
        return new Response(null, { status: 201, headers: { ETag: '"e1"' } });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r = await syncAllWithWebDav(cfg, [nb], { fetchImpl: mockFetch });
    expect(r.uploaded).toBe(1);
    expect(mkcolUrls.some((u) => /\/assets\/?$/.test(u))).toBe(true);
    expect(assetPutHeaders).toHaveLength(1);
    expect(assetPutHeaders[0]['If-None-Match']).toBe('*');
    expect(assetPutHeaders[0]['Content-Type']).toBe('application/pdf');
    const parsed = JSON.parse(uploadedJson) as { format: string; assetRefs: Array<{ remotePath: string }> };
    expect(parsed.format).toBe('inkfolio-v2');
    expect(parsed.assetRefs[0].remotePath).toMatch(/^assets\/[0-9a-f]{64}\.pdf$/);
  });

  it('reconciles tombstones.json on WebDAV and deletes tombstoned remote files', async () => {
    memAssets.clear();
    const now = Date.now();
    const cfg: WebDavConfig = { ...baseCfg, remotePath: '/InkFolio-tomb' };
    recordNotebookTombstone('nb-del-local', now - 1000);
    const localNb: Notebook = {
      id: 'nb-del-remote',
      title: 'Deleted On Other Device',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'blank',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1000,
      updatedAt: now - 10_000,
      pages: [
        {
          id: 'p1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 28,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    };

    const deletedUrls: string[] = [];
    let uploadedTombstones: Record<string, number> | null = null;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        return new Response(
          `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">
            <d:response><d:href>/dav/InkFolio-tomb/tombstones.json</d:href><d:propstat><d:prop><d:resourcetype/></d:prop></d:propstat></d:response>
            <d:response><d:href>/dav/InkFolio-tomb/nb-del-local.inkfolio.json</d:href><d:propstat><d:prop><d:resourcetype/></d:prop></d:propstat></d:response>
          </d:multistatus>`,
          { status: 207 }
        );
      }
      if (method === 'GET' && url.endsWith('/tombstones.json')) {
        return new Response(JSON.stringify({ 'nb-del-remote': now - 2000 }), { status: 200 });
      }
      if (method === 'GET' && url.endsWith('/nb-del-local.inkfolio.json')) {
        const delNb: Notebook = {
          ...localNb,
          id: 'nb-del-local',
          title: 'Deleted Locally',
          updatedAt: now - 20_000,
        };
        return new Response(
          JSON.stringify({ format: 'inkfolio-v2', exportedAt: now - 20_000, notebook: delNb, assetRefs: [] }),
          { status: 200 }
        );
      }
      if (method === 'DELETE') {
        deletedUrls.push(url);
        return new Response(null, { status: 204 });
      }
      if (method === 'PUT' && url.endsWith('/tombstones.json')) {
        uploadedTombstones = JSON.parse(String(init?.body ?? '{}')) as Record<string, number>;
        return new Response(null, { status: 204 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r = await syncAllWithWebDav(cfg, [localNb], { fetchImpl: mockFetch });
    expect(r.deletedNotebookIds).toEqual(['nb-del-remote']);
    expect(r.uploaded).toBe(0);
    expect(deletedUrls.some((u) => u.endsWith('/nb-del-local.inkfolio.json'))).toBe(true);
    expect(uploadedTombstones).toMatchObject({
      'nb-del-local': now - 1000,
      'nb-del-remote': now - 2000,
    });
  });

  it('fetches and compares contentHash instead of blind PUT when server omits ETag', async () => {
    const cfg: WebDavConfig = { ...baseCfg, remotePath: '/InkFolio-noetag' };
    const nbBase: Notebook = {
      id: 'nb-noetag-1',
      title: 'Shared Note',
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
          lineSpacing: 28,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    };

    // 1. First sync uploads nbBase; server returns no ETag
    const seedFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        return new Response(
          `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"></d:multistatus>`,
          { status: 207 }
        );
      }
      if (method === 'PUT') return new Response(null, { status: 201 });
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;
    await syncAllWithWebDav(cfg, [nbBase], { fetchImpl: seedFetch });

    // 2. Both local and remote changed; server still returns NO ETag in PROPFIND
    const nbLocalEdited: Notebook = { ...structuredClone(nbBase), title: 'Local Edit', updatedAt: 5000 };
    const nbRemoteEdited: Notebook = { ...structuredClone(nbBase), title: 'Remote Edit', updatedAt: 4000 };
    const putCount = { n: 0 };

    const conflictFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        return new Response(
          `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">
            <d:response><d:href>/dav/InkFolio-noetag/nb-noetag-1.inkfolio.json</d:href><d:propstat><d:prop><d:resourcetype/></d:prop></d:propstat></d:response>
          </d:multistatus>`,
          { status: 207 }
        );
      }
      if (method === 'GET' && url.endsWith('/nb-noetag-1.inkfolio.json')) {
        return new Response(
          JSON.stringify({ format: 'inkfolio-v1', exportedAt: 4000, notebook: nbRemoteEdited, assets: [] }),
          { status: 200 }
        );
      }
      if (method === 'PUT') {
        putCount.n += 1;
        return new Response(null, { status: 204 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r = await syncAllWithWebDav(cfg, [nbLocalEdited], { fetchImpl: conflictFetch });
    expect(putCount.n).toBe(0);
    expect(r.downloaded).toBe(1);
    expect(r.importedNotebooks.some((n) => n.id === 'nb-noetag-1' && n.title === 'Remote Edit')).toBe(true);
    expect(r.importedNotebooks.some((n) => n.id.startsWith('nb-conflict-') && n.title.includes('Local Edit'))).toBe(true);
  });

  it('preserves conflict copy instead of blindly deleting renamed legacy slug file in Loop 2', async () => {
    memAssets.clear();
    const cfg: WebDavConfig = { ...baseCfg, remotePath: '/InkFolio-legacy-rename' };
    const nbLocal: Notebook = {
      id: 'nb-ren-1',
      title: 'Renamed Local Title',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'blank',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1000,
      updatedAt: 5000,
      pages: [
        {
          id: 'p1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 28,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    };
    const nbRemoteLegacy: Notebook = {
      ...structuredClone(nbLocal),
      title: 'Remote Device Title',
      updatedAt: 6000,
    };
    const deletedUrls: string[] = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        // Server only has the legacy slug file under the other device's title
        return new Response(
          `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">
            <d:response><d:href>/dav/InkFolio-legacy-rename/remote-device-title-nb-ren-1.inkfolio.json</d:href><d:propstat><d:prop><d:resourcetype/></d:prop></d:propstat></d:response>
          </d:multistatus>`,
          { status: 207 }
        );
      }
      if (method === 'PUT' && url.endsWith('/nb-ren-1.inkfolio.json')) {
        return new Response(null, { status: 201 });
      }
      if (method === 'GET' && url.endsWith('/remote-device-title-nb-ren-1.inkfolio.json')) {
        return new Response(
          JSON.stringify({ format: 'inkfolio-v1', exportedAt: 6000, notebook: nbRemoteLegacy, assets: [] }),
          { status: 200 }
        );
      }
      if (method === 'DELETE') {
        deletedUrls.push(url);
        return new Response(null, { status: 204 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r = await syncAllWithWebDav(cfg, [nbLocal], { fetchImpl: mockFetch });
    // Remote edits are preserved (pulled) AND local edits kept as conflict copy, while legacy slug is cleaned up
    expect(r.importedNotebooks.some((n) => n.id === 'nb-ren-1' && n.title === 'Remote Device Title')).toBe(true);
    expect(r.importedNotebooks.some((n) => n.id.startsWith('nb-conflict-') && n.title.includes('Renamed Local Title'))).toBe(true);
    expect(deletedUrls.some((u) => u.endsWith('/remote-device-title-nb-ren-1.inkfolio.json'))).toBe(true);
  });

  it('warns and continues syncing other notebooks when one notebook has missing local assets', async () => {
    memAssets.clear();
    const cfg: WebDavConfig = { ...baseCfg, remotePath: '/InkFolio-missing-asset' };
    const nbBroken: Notebook = {
      id: 'nb-miss-1',
      title: 'Missing Asset Note',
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
          lineSpacing: 28,
          strokes: [],
          textBlocks: [],
          imageBlocks: [{ id: 'ib1', assetId: 'missing-asset-id', x: 0, y: 0, width: 100, height: 100 }],
        },
      ],
    };
    const nbHealthy: Notebook = {
      ...structuredClone(nbBroken),
      id: 'nb-ok-2',
      title: 'Healthy Note',
      pages: [{ ...structuredClone(nbBroken.pages[0]), imageBlocks: [] }],
    };

    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"></d:multistatus>`, { status: 207 });
      }
      if (method === 'PUT') return new Response(null, { status: 201 });
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r = await syncAllWithWebDav(cfg, [nbBroken, nbHealthy], { fetchImpl: mockFetch });
    expect(r.uploaded).toBe(1);
    expect(r.warnings.some((w) => w.includes('Missing Asset Note'))).toBe(true);
  });

  it('skips corrupt remote JSON files with a warning instead of aborting the entire sync', async () => {
    memAssets.clear();
    const cfg: WebDavConfig = { ...baseCfg, remotePath: '/InkFolio-corrupt-json' };
    const nbHealthy: Notebook = {
      id: 'nb-good-1',
      title: 'Healthy Remote Note',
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
          lineSpacing: 28,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    };

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        return new Response(
          `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">
            <d:response><d:href>/dav/InkFolio-corrupt-json/nb-corrupt.inkfolio.json</d:href><d:propstat><d:prop><d:resourcetype/></d:prop></d:propstat></d:response>
            <d:response><d:href>/dav/InkFolio-corrupt-json/nb-good-1.inkfolio.json</d:href><d:propstat><d:prop><d:resourcetype/></d:prop></d:propstat></d:response>
          </d:multistatus>`,
          { status: 207 }
        );
      }
      if (method === 'GET' && url.endsWith('/nb-corrupt.inkfolio.json')) {
        return new Response('{ truncated json', { status: 200 });
      }
      if (method === 'GET' && url.endsWith('/nb-good-1.inkfolio.json')) {
        return new Response(
          JSON.stringify({ format: 'inkfolio-v1', exportedAt: 2000, notebook: nbHealthy, assets: [] }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r = await syncAllWithWebDav(cfg, [], { fetchImpl: mockFetch });
    expect(r.downloaded).toBe(1);
    expect(r.importedNotebooks.some((n) => n.id === 'nb-good-1')).toBe(true);
    expect(r.warnings.some((w) => w.includes('nb-corrupt.inkfolio.json'))).toBe(true);
  });

  it('auto-merges disjoint page edits across local and remote without creating conflict copies', async () => {
    lsMap.clear();
    const cfg: WebDavConfig = { ...baseCfg, remotePath: '/InkFolio-delta-merge' };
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

    const baseNb: Notebook = {
      id: 'nb-delta-1',
      title: 'Delta Book',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'ruled',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1000,
      updatedAt: 2000,
      pages: [makePage('p1'), makePage('p2')],
    };

    // Seed baseline (stores per-page hashes)
    const seedFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        return new Response(
          `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/InkFolio-delta-merge/nb-delta-1.inkfolio.json</d:href><d:propstat><d:prop><d:resourcetype/><d:getetag>"v1"</d:getetag></d:prop></d:propstat></d:response></d:multistatus>`,
          { status: 207 }
        );
      }
      return new Response(
        JSON.stringify({ format: 'inkfolio-v1', exportedAt: 2000, notebook: baseNb, assets: [] }),
        { status: 200, headers: { ETag: '"v1"' } }
      );
    }) as unknown as typeof fetch;
    await syncAllWithWebDav(cfg, [baseNb], { fetchImpl: seedFetch });

    // Local edits p1; remote edits p2
    const localNb: Notebook = {
      ...baseNb,
      updatedAt: 3000,
      pages: [makePage('p1', 'local-s1'), makePage('p2')],
    };
    const remoteNb: Notebook = {
      ...baseNb,
      updatedAt: 3500,
      pages: [makePage('p1'), makePage('p2', 'remote-s2')],
    };

    let uploadedPayload: { notebook: Notebook } | null = null;
    const mergeFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        return new Response(
          `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/InkFolio-delta-merge/nb-delta-1.inkfolio.json</d:href><d:propstat><d:prop><d:resourcetype/><d:getetag>"v2"</d:getetag></d:prop></d:propstat></d:response></d:multistatus>`,
          { status: 207 }
        );
      }
      if (method === 'GET') {
        return new Response(
          JSON.stringify({ format: 'inkfolio-v1', exportedAt: 3500, notebook: remoteNb, assets: [] }),
          { status: 200, headers: { ETag: '"v2"' } }
        );
      }
      if (method === 'PUT') {
        uploadedPayload = JSON.parse(String(init?.body)) as { notebook: Notebook };
        return new Response(null, { status: 204, headers: { ETag: '"v3"' } });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r = await syncAllWithWebDav(cfg, [localNb], { fetchImpl: mergeFetch });
    expect(r.uploaded).toBe(1);
    expect(r.importedNotebooks.some((n) => n.id.startsWith('nb-conflict-'))).toBe(false);
    const merged = r.importedNotebooks.find((n) => n.id === 'nb-delta-1')!;
    expect(merged.pages[0].strokes.map((s) => s.id)).toEqual(['local-s1']);
    expect(merged.pages[1].strokes.map((s) => s.id)).toEqual(['remote-s2']);
    expect(uploadedPayload!.notebook.pages[0].strokes.map((s) => s.id)).toEqual(['local-s1']);
    expect(uploadedPayload!.notebook.pages[1].strokes.map((s) => s.id)).toEqual(['remote-s2']);
  });

  it('catches network errors in testWebDavConnection and accepts HTTP 302 in ensureWebDavDirectory', async () => {
    const netErrFetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const connRes = await testWebDavConnection(baseCfg, netErrFetch);
    expect(connRes).toEqual({ ok: false, status: 0, message: 'Failed to fetch' });

    const mkcol302Fetch = vi.fn(async () => new Response(null, { status: 302 })) as unknown as typeof fetch;
    await expect(ensureWebDavDirectory(baseCfg, mkcol302Fetch)).resolves.toBeUndefined();
  });

  it('prevents silent E2EE-to-plaintext downgrade on WebDAV after restart for existing and new notebooks', async () => {
    const cfgWithPass: WebDavConfig = {
      ...baseCfg,
      remotePath: '/InkFolio-e2ee-downgrade',
      rememberPassword: true,
      e2eePassphrase: 'webdav-secret-pass',
      rememberE2eePassphrase: false,
      autoSync: true,
    };
    saveWebDavConfig(cfgWithPass);

    const reloaded = loadWebDavConfig();
    expect(reloaded.e2eePassphrase).toBe('');
    expect(reloaded.e2eeEnabled).toBe(true);

    const existingNb: Notebook = {
      id: 'nb-dav-e2ee-1',
      title: 'Confidential WebDAV Note',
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
          lineSpacing: 28,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    };

    const seedFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 201 });
      if (method === 'PROPFIND') {
        return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"></d:multistatus>`, { status: 207 });
      }
      if (method === 'PUT') return new Response(null, { status: 201, headers: { ETag: '"e-enc-1"' } });
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;
    const r1 = await syncAllWithWebDav(cfgWithPass, [existingNb], { fetchImpl: seedFetch });
    expect(r1.uploaded).toBe(1);

    const editedNb: Notebook = { ...existingNb, title: 'Confidential Edited', updatedAt: 5000 };
    const brandNewNb: Notebook = { ...existingNb, id: 'nb-dav-e2ee-new', title: 'Brand New Confidential', updatedAt: 6000 };
    const putCalls: string[] = [];

    const restartFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        return new Response(
          `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/InkFolio-e2ee-downgrade/nb-dav-e2ee-1.inkfolio.json</d:href><d:propstat><d:prop><d:resourcetype/><d:getetag>"e-enc-1"</d:getetag></d:prop></d:propstat></d:response></d:multistatus>`,
          { status: 207 }
        );
      }
      if (method === 'PUT') {
        putCalls.push(String(input));
        return new Response(null, { status: 204 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const r2 = await syncAllWithWebDav(reloaded, [editedNb, brandNewNb], { fetchImpl: restartFetch });
    expect(r2.uploaded).toBe(0);
    expect(putCalls).toHaveLength(0);
    expect(r2.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('does not double-count downloaded when WebDAV 3-way auto-merge hits a mid-sync HTTP 412', async () => {
    const cfg: WebDavConfig = { ...baseCfg, remotePath: '/InkFolio-merge-412' };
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

    const baseNb: Notebook = {
      id: 'nb-dav-m412',
      title: 'Merge 412',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'ruled',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1000,
      updatedAt: 2000,
      pages: [makePage('p1'), makePage('p2')],
    };

    const seedFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        return new Response(
          `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/InkFolio-merge-412/nb-dav-m412.inkfolio.json</d:href><d:propstat><d:prop><d:resourcetype/><d:getetag>"v1"</d:getetag></d:prop></d:propstat></d:response></d:multistatus>`,
          { status: 207 }
        );
      }
      return new Response(
        JSON.stringify({ format: 'inkfolio-v1', exportedAt: 2000, notebook: baseNb, assets: [] }),
        { status: 200, headers: { ETag: '"v1"' } }
      );
    }) as unknown as typeof fetch;
    await syncAllWithWebDav(cfg, [baseNb], { fetchImpl: seedFetch });

    const localNb: Notebook = { ...baseNb, updatedAt: 3000, pages: [makePage('p1', 'ls1'), makePage('p2')] };
    const remoteV2: Notebook = { ...baseNb, updatedAt: 3500, pages: [makePage('p1'), makePage('p2', 'rs2')] };
    const remoteV3: Notebook = { ...baseNb, title: 'Remote V3', updatedAt: 4000, pages: [makePage('p1'), makePage('p2', 'rs3')] };
    let gets = 0;

    const raceFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'MKCOL') return new Response(null, { status: 405 });
      if (method === 'PROPFIND') {
        return new Response(
          `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/InkFolio-merge-412/nb-dav-m412.inkfolio.json</d:href><d:propstat><d:prop><d:resourcetype/><d:getetag>"v2"</d:getetag></d:prop></d:propstat></d:response></d:multistatus>`,
          { status: 207 }
        );
      }
      if (method === 'GET') {
        gets++;
        const nb = gets === 1 ? remoteV2 : remoteV3;
        return new Response(
          JSON.stringify({ format: 'inkfolio-v1', exportedAt: nb.updatedAt, notebook: nb, assets: [] }),
          { status: 200, headers: { ETag: gets === 1 ? '"v2"' : '"v3"' } }
        );
      }
      if (method === 'PUT') {
        return new Response('Precondition Failed', { status: 412 });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const res = await syncAllWithWebDav(cfg, [localNb], { fetchImpl: raceFetch });
    expect(res.uploaded).toBe(0);
    expect(res.downloaded).toBe(1);
    expect(res.importedNotebooks.some((n) => n.id === 'nb-dav-m412' && n.title === 'Remote V3')).toBe(true);
  });
});
