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
  buildBasicAuthHeader,
  buildWebDavUrl,
  normalizeRemotePath,
  normalizeWebDavBaseUrl,
  parsePropfindResponse,
  syncAllWithWebDav,
  testWebDavConnection,
  type WebDavConfig,
} from '../webdavSync';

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
});

describe('testWebDavConnection', () => {
  beforeEach(() => {
    lsMap.clear();
  });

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
});
