import { describe, expect, it, vi } from 'vitest';
import {
  buildBasicAuthHeader,
  buildWebDavUrl,
  normalizeRemotePath,
  normalizeWebDavBaseUrl,
  parsePropfindResponse,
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
});
