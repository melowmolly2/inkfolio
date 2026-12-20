import type { Notebook } from '../types/note';
import {
  hasDivergedNotebookContent,
  notebookBaseName,
  restoreSerializedPackage,
  serializeNotebookPackage,
} from './localSync';

export interface WebDavConfig {
  serverUrl: string;
  remotePath: string;
  username: string;
  password: string;
  rememberPassword: boolean;
  autoSync: boolean;
}

export interface WebDavRemoteFile {
  href: string;
  name: string;
  lastModified: number;
  contentLength: number;
  isCollection: boolean;
}

export interface WebDavSyncResult {
  uploaded: number;
  downloaded: number;
  skipped: number;
  syncedAt: number;
  importedNotebooks: Notebook[];
}

export const WEBDAV_CONFIG_STORAGE_KEY = 'inkfolio:webdav:config';

const DEFAULT_WEBDAV_CONFIG: WebDavConfig = {
  serverUrl: '',
  remotePath: '/InkFolio',
  username: '',
  password: '',
  rememberPassword: false,
  autoSync: false,
};

export function loadWebDavConfig(): WebDavConfig {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_WEBDAV_CONFIG };
    const raw = localStorage.getItem(WEBDAV_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_WEBDAV_CONFIG };
    const parsed = JSON.parse(raw) as Partial<WebDavConfig>;
    return {
      serverUrl: typeof parsed.serverUrl === 'string' ? parsed.serverUrl : '',
      remotePath: typeof parsed.remotePath === 'string' && parsed.remotePath.trim() ? parsed.remotePath : '/InkFolio',
      username: typeof parsed.username === 'string' ? parsed.username : '',
      password: parsed.rememberPassword && typeof parsed.password === 'string' ? parsed.password : '',
      rememberPassword: Boolean(parsed.rememberPassword),
      autoSync: Boolean(parsed.autoSync),
    };
  } catch {
    return { ...DEFAULT_WEBDAV_CONFIG };
  }
}

export function saveWebDavConfig(config: WebDavConfig): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const toPersist: WebDavConfig = {
      ...config,
      password: config.rememberPassword ? config.password : '',
    };
    localStorage.setItem(WEBDAV_CONFIG_STORAGE_KEY, JSON.stringify(toPersist));
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

export function normalizeWebDavBaseUrl(serverUrl: string): string {
  return serverUrl.trim().replace(/\/+$/, '');
}

export function normalizeRemotePath(remotePath: string): string {
  const cleaned = remotePath
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '');
  return cleaned;
}

export function buildWebDavUrl(serverUrl: string, remotePath: string, fileName?: string): string {
  const base = normalizeWebDavBaseUrl(serverUrl);
  const dir = normalizeRemotePath(remotePath);
  const segments: string[] = [];
  if (dir) {
    for (const part of dir.split('/')) {
      if (part && part !== '.' && part !== '..') {
        segments.push(encodeURIComponent(part));
      }
    }
  }
  if (fileName) {
    segments.push(encodeURIComponent(fileName));
  }
  return segments.length > 0 ? `${base}/${segments.join('/')}` : `${base}/`;
}

export function buildBasicAuthHeader(username: string, password: string): string | null {
  if (!username && !password) return null;
  const raw = `${username}:${password}`;
  const bytes = new TextEncoder().encode(raw);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `Basic ${btoa(binary)}`;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractTagContent(block: string, localTagName: string): string | null {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localTagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localTagName}>`,
    'i'
  );
  const match = regex.exec(block);
  return match ? decodeXmlEntities(match[1].trim()) : null;
}

export function parsePropfindResponse(xmlText: string): WebDavRemoteFile[] {
  const files: WebDavRemoteFile[] = [];
  const responseRegex =
    /<(?:[a-zA-Z0-9_-]+:)?response(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?response>/gi;
  let match: RegExpExecArray | null;

  while ((match = responseRegex.exec(xmlText)) !== null) {
    const block = match[1];
    const hrefRaw = extractTagContent(block, 'href');
    if (!hrefRaw) continue;

    const isCollection =
      /<(?:[a-zA-Z0-9_-]+:)?collection(?:\s[^>]*)?\/?>/i.test(block) || hrefRaw.endsWith('/');
    const trimmedHref = hrefRaw.replace(/\/+$/, '');
    const lastSeg = trimmedHref.split('/').pop() ?? '';
    let decodedName = lastSeg;
    try {
      decodedName = decodeURIComponent(lastSeg);
    } catch {
      // Keep raw segment if invalid percent encoding
    }

    const lastModRaw = extractTagContent(block, 'getlastmodified');
    const parsedTime = lastModRaw ? Date.parse(lastModRaw) : Number.NaN;
    const lastModified = Number.isFinite(parsedTime) ? parsedTime : 0;

    const lenRaw = extractTagContent(block, 'getcontentlength');
    const parsedLen = lenRaw ? Number.parseInt(lenRaw, 10) : 0;
    const contentLength = Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : 0;

    files.push({
      href: hrefRaw,
      name: decodedName,
      lastModified,
      contentLength,
      isCollection,
    });
  }

  return files;
}

function makeHeaders(config: WebDavConfig, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  const auth = buildBasicAuthHeader(config.username, config.password);
  if (auth) headers.Authorization = auth;
  return headers;
}

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8" ?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
    <d:getlastmodified/>
    <d:getcontentlength/>
  </d:prop>
</d:propfind>`;

export async function ensureWebDavDirectory(
  config: WebDavConfig,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const base = normalizeWebDavBaseUrl(config.serverUrl);
  const dir = normalizeRemotePath(config.remotePath);
  if (!base || !dir) return;

  const parts = dir.split('/').filter(Boolean);
  let current = '';
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    const url = buildWebDavUrl(base, current);
    const res = await fetchImpl(url, {
      method: 'MKCOL',
      headers: makeHeaders(config),
    });
    // 201 Created, 405 Method Not Allowed (already exists), 301/302/409 (already exists on some servers)
    if (!res.ok && res.status !== 405 && res.status !== 301 && res.status !== 409) {
      throw new Error(`WebDAV MKCOL thất bại (${res.status} ${res.statusText})`);
    }
  }
}

export async function testWebDavConnection(
  config: WebDavConfig,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; status: number; message: string }> {
  const base = normalizeWebDavBaseUrl(config.serverUrl);
  if (!base) {
    return { ok: false, status: 0, message: 'Chưa nhập địa chỉ máy chủ WebDAV' };
  }
  const url = `${base}/`;
  const res = await fetchImpl(url, {
    method: 'PROPFIND',
    headers: makeHeaders(config, {
      Depth: '0',
      'Content-Type': 'application/xml; charset=utf-8',
    }),
    body: PROPFIND_BODY,
  });

  if (res.status === 207 || res.ok) {
    return { ok: true, status: res.status, message: 'Kết nối WebDAV thành công' };
  }
  if (res.status === 401 || res.status === 403) {
    return { ok: false, status: res.status, message: 'Sai tên đăng nhập hoặc mật khẩu ứng dụng' };
  }
  return { ok: false, status: res.status, message: `Máy chủ trả về HTTP ${res.status}` };
}

export async function listWebDavFiles(
  config: WebDavConfig,
  fetchImpl: typeof fetch = fetch
): Promise<WebDavRemoteFile[]> {
  const dirUrl = `${buildWebDavUrl(config.serverUrl, config.remotePath)}/`;
  const res = await fetchImpl(dirUrl, {
    method: 'PROPFIND',
    headers: makeHeaders(config, {
      Depth: '1',
      'Content-Type': 'application/xml; charset=utf-8',
    }),
    body: PROPFIND_BODY,
  });

  if (res.status === 404) {
    await ensureWebDavDirectory(config, fetchImpl);
    return [];
  }

  if (res.status !== 207 && !res.ok) {
    throw new Error(`WebDAV PROPFIND thất bại (HTTP ${res.status})`);
  }

  const xml = await res.text();
  return parsePropfindResponse(xml).filter((f) => !f.isCollection && f.name.endsWith('.inkfolio.json'));
}

export async function uploadNotebookToWebDav(
  config: WebDavConfig,
  notebook: Notebook,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const fileName = `${notebookBaseName(notebook)}.inkfolio.json`;
  const url = buildWebDavUrl(config.serverUrl, config.remotePath, fileName);
  const pkg = await serializeNotebookPackage(notebook);
  const res = await fetchImpl(url, {
    method: 'PUT',
    headers: makeHeaders(config, {
      'Content-Type': 'application/json; charset=utf-8',
    }),
    body: JSON.stringify(pkg),
  });
  if (!res.ok) {
    throw new Error(`Không thể tải lên "${notebook.title}" (HTTP ${res.status})`);
  }
}

export async function syncAllWithWebDav(
  config: WebDavConfig,
  localNotebooks: Notebook[],
  opts?: { fetchImpl?: typeof fetch }
): Promise<WebDavSyncResult> {
  const fetchImpl = opts?.fetchImpl ?? fetch;
  await ensureWebDavDirectory(config, fetchImpl);
  const remoteFiles = await listWebDavFiles(config, fetchImpl);

  const remoteByName = new Map<string, WebDavRemoteFile>();
  for (const rf of remoteFiles) {
    remoteByName.set(rf.name, rf);
  }

  const localById = new Map<string, Notebook>();
  for (const nb of localNotebooks) {
    localById.set(nb.id, nb);
  }

  const handledRemoteNames = new Set<string>();
  const importedNotebooks: Notebook[] = [];
  let uploaded = 0;
  let downloaded = 0;
  let skipped = 0;

  // 1. Compare local notebooks against remote files
  for (const local of localNotebooks) {
    const fileName = `${notebookBaseName(local)}.inkfolio.json`;
    const remote = remoteByName.get(fileName);
    if (remote) handledRemoteNames.add(fileName);

    // 2s tolerance for HTTP Last-Modified second precision
    if (!remote || local.updatedAt > remote.lastModified + 2000) {
      await uploadNotebookToWebDav(config, local, fetchImpl);
      uploaded++;
    } else if (remote.lastModified > local.updatedAt + 2000) {
      const url = buildWebDavUrl(config.serverUrl, config.remotePath, fileName);
      const res = await fetchImpl(url, { method: 'GET', headers: makeHeaders(config) });
      if (!res.ok) continue;
      const pkg = await res.json();
      if (pkg?.format === 'inkfolio-v1' && pkg?.notebook) {
        const incoming = pkg.notebook as Notebook;
        if (incoming.updatedAt > local.updatedAt) {
          const restored = await restoreSerializedPackage(pkg);
          importedNotebooks.push(restored);
          downloaded++;
        } else if (hasDivergedNotebookContent(local, incoming)) {
          // Conflict-safe duplicate if both changed around the same timestamp
          const copyPkg = {
            ...pkg,
            notebook: {
              ...incoming,
              id: `nb-${crypto.randomUUID()}`,
              title: `${incoming.title} (WebDAV conflict)`,
            },
          };
          const restored = await restoreSerializedPackage(copyPkg);
          importedNotebooks.push(restored);
          downloaded++;
        } else {
          skipped++;
        }
      }
    } else {
      skipped++;
    }
  }

  // 2. Pull any remote notebooks that don't exist locally yet
  for (const remote of remoteFiles) {
    if (handledRemoteNames.has(remote.name)) continue;
    const url = buildWebDavUrl(config.serverUrl, config.remotePath, remote.name);
    const res = await fetchImpl(url, { method: 'GET', headers: makeHeaders(config) });
    if (!res.ok) continue;
    const pkg = await res.json();
    if (pkg?.format !== 'inkfolio-v1' || !pkg?.notebook) continue;
    const incoming = pkg.notebook as Notebook;
    const existing = localById.get(incoming.id);
    if (!existing || incoming.updatedAt > existing.updatedAt) {
      const restored = await restoreSerializedPackage(pkg);
      importedNotebooks.push(restored);
      downloaded++;
    } else {
      skipped++;
    }
  }

  return {
    uploaded,
    downloaded,
    skipped,
    syncedAt: Date.now(),
    importedNotebooks,
  };
}
