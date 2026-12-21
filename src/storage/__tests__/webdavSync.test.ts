import { describe, expect, it, vi } from 'vitest';
import type { Notebook } from '../../types/note';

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
    const localNb: Notebook = {
      id: 'nb-dav-1',
      title: 'Toán rời rạc (local)',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'dot',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1000,
      updatedAt: Date.parse('Sun, 20 Dec 2026 14:00:00 GMT'),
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
    const remoteNb: Notebook = {
      ...localNb,
      title: 'Toán rời rạc (server updated)',
      updatedAt: Date.parse('Sun, 20 Dec 2026 15:00:00 GMT'),
    };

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
    <d:href>/dav/InkFolio/nb-dav-1.inkfolio.json</d:href>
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

    const result = await syncAllWithWebDav(baseCfg, [localNb], { fetchImpl: mockFetch });
    expect(observedIfMatch).toBe('"etag-v1"');
    expect(result.downloaded).toBe(1);
    expect(result.warnings.length).toBeGreaterThanOrEqual(1);
    expect(result.importedNotebooks.some((n) => n.id.startsWith('nb-conflict-'))).toBe(true);
    expect(result.importedNotebooks.some((n) => n.id === 'nb-dav-1' && n.title === 'Toán rời rạc (server updated)')).toBe(true);
  });
});
