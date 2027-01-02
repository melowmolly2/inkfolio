import type { Notebook } from '../types/note';
import {
  decryptBytesWithPassphrase,
  decryptJsonWithPassphrase,
  deriveEncryptedAssetKey,
  encryptBytesWithPassphrase,
  encryptJsonWithPassphrase,
  isEncryptedBinaryAsset,
  isEncryptedEnvelope,
} from './e2ee';
import {
  computeNotebookMetadataHash,
  computeNotebookPageHashes,
  mergeNotebookPagesThreeWay,
} from './pageDelta';
import {
  areTombstoneMapsEqual,
  buildConflictCopy,
  cloudNotebookFileName,
  computeNotebookContentHash,
  loadLocalTombstones,
  mergeTombstones,
  notebookBaseName,
  restoreSerializedPackage,
  restoreSerializedPackageV2,
  saveLocalTombstones,
  serializeNotebookPackageV2,
  type AnySerializedNotebookPackage,
  type ExternalAssetRef,
  type TombstoneMap,
} from './localSync';

import { getCachedSecret, isUsingOsKeychain, persistSecret } from './secureSecrets';

export interface WebDavConfig {
  serverUrl: string;
  remotePath: string;
  username: string;
  password: string;
  rememberPassword: boolean;
  e2eePassphrase?: string;
  rememberE2eePassphrase?: boolean;
  e2eeEnabled?: boolean;
  autoSync: boolean;
  autoSyncIntervalMin?: number;
}

export interface WebDavRemoteFile {
  href: string;
  name: string;
  lastModified: number;
  contentLength: number;
  isCollection: boolean;
  etag?: string;
}

export interface WebDavSyncResult {
  uploaded: number;
  downloaded: number;
  skipped: number;
  syncedAt: number;
  importedNotebooks: Notebook[];
  deletedNotebookIds: string[];
  warnings: string[];
}

export const WEBDAV_CONFIG_STORAGE_KEY = 'inkfolio:webdav:config';
const WEBDAV_SYNC_STATE_KEY = 'inkfolio:webdav:syncState:v3';
const TOMBSTONES_FILE_NAME = 'tombstones.json';

interface WebDavNotebookSyncState {
  etag?: string;
  contentHash?: string;
  pageHashes?: Record<string, string>;
  pageOrder?: string[];
  metaHash?: string;
  fileName?: string;
  encrypted?: boolean;
}

function makeWebDavScopeKey(config: WebDavConfig): string {
  return `${normalizeWebDavBaseUrl(config.serverUrl).toLowerCase()}|${normalizeRemotePath(config.remotePath)}`;
}

function loadWebDavSyncState(scopeKey: string): Record<string, WebDavNotebookSyncState> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(WEBDAV_SYNC_STATE_KEY);
    if (!raw) return {};
    const all = JSON.parse(raw) as Record<string, Record<string, WebDavNotebookSyncState>>;
    const scoped = all?.[scopeKey];
    return scoped && typeof scoped === 'object' ? { ...scoped } : {};
  } catch {
    return {};
  }
}

function saveWebDavSyncState(scopeKey: string, state: Record<string, WebDavNotebookSyncState>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(WEBDAV_SYNC_STATE_KEY);
    const all: Record<string, Record<string, WebDavNotebookSyncState>> =
      raw ? (JSON.parse(raw) as Record<string, Record<string, WebDavNotebookSyncState>>) : {};
    all[scopeKey] = state;
    localStorage.setItem(WEBDAV_SYNC_STATE_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota errors
  }
}

function isStrongEtag(etag?: string): boolean {
  if (!etag) return false;
  const trimmed = etag.trim();
  return trimmed.length > 0 && !trimmed.startsWith('W/') && !trimmed.startsWith('w/');
}

function isAnySerializedPackage(val: unknown): val is AnySerializedNotebookPackage {
  if (!val || typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  return (
    (obj.format === 'inkfolio-v1' || obj.format === 'inkfolio-v2') &&
    Boolean(obj.notebook) &&
    typeof (obj.notebook as { id?: unknown }).id === 'string'
  );
}

class WebDavHttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const DEFAULT_WEBDAV_CONFIG: WebDavConfig = {
  serverUrl: '',
  remotePath: '/InkFolio',
  username: '',
  password: '',
  rememberPassword: false,
  e2eeEnabled: false,
  autoSync: false,
  autoSyncIntervalMin: 5,
};

function clampAutoSyncInterval(val: unknown): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? Math.round(val) : 5;
  return Math.max(1, Math.min(120, n));
}

export function loadWebDavConfig(): WebDavConfig {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_WEBDAV_CONFIG };
    const raw = localStorage.getItem(WEBDAV_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_WEBDAV_CONFIG };
    const parsed = JSON.parse(raw) as Partial<WebDavConfig>;
    const cachedPassword = parsed.rememberPassword ? getCachedSecret('webdav_password') : undefined;
    const cachedPassphrase = parsed.rememberE2eePassphrase
      ? getCachedSecret('webdav_e2ee_passphrase')
      : undefined;
    const rememberedPassphrase = parsed.rememberE2eePassphrase
      ? (cachedPassphrase ?? (typeof parsed.e2eePassphrase === 'string' ? parsed.e2eePassphrase : ''))
      : '';
    return {
      serverUrl: typeof parsed.serverUrl === 'string' ? parsed.serverUrl : '',
      remotePath: typeof parsed.remotePath === 'string' && parsed.remotePath.trim() ? parsed.remotePath : '/InkFolio',
      username: typeof parsed.username === 'string' ? parsed.username : '',
      password: parsed.rememberPassword
        ? (cachedPassword ?? (typeof parsed.password === 'string' ? parsed.password : ''))
        : '',
      rememberPassword: Boolean(parsed.rememberPassword),
      e2eePassphrase: rememberedPassphrase,
      rememberE2eePassphrase: Boolean(parsed.rememberE2eePassphrase),
      e2eeEnabled: Boolean(parsed.e2eeEnabled || rememberedPassphrase.trim()),
      autoSync: Boolean(parsed.autoSync),
      autoSyncIntervalMin: clampAutoSyncInterval(parsed.autoSyncIntervalMin),
    };
  } catch {
    return { ...DEFAULT_WEBDAV_CONFIG };
  }
}

export function saveWebDavConfig(config: WebDavConfig): void {
  try {
    persistSecret('webdav_password', config.password, Boolean(config.rememberPassword));
    persistSecret(
      'webdav_e2ee_passphrase',
      config.e2eePassphrase ?? '',
      Boolean(config.rememberE2eePassphrase)
    );
    if (typeof localStorage === 'undefined') return;
    const storeInKeychain = isUsingOsKeychain();
    const toPersist: WebDavConfig = {
      ...config,
      password: !storeInKeychain && config.rememberPassword ? config.password : '',
      e2eePassphrase:
        !storeInKeychain && config.rememberE2eePassphrase ? (config.e2eePassphrase ?? '') : '',
      e2eeEnabled: Boolean(config.e2eePassphrase?.trim()) || Boolean(config.e2eeEnabled),
      autoSyncIntervalMin: clampAutoSyncInterval(config.autoSyncIntervalMin),
    };
    localStorage.setItem(WEBDAV_CONFIG_STORAGE_KEY, JSON.stringify(toPersist));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('inkfolio:cloud:config-changed'));
    }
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
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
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

    const etagRaw = extractTagContent(block, 'getetag');
    const etag = etagRaw ? etagRaw.trim() : undefined;

    files.push({
      href: hrefRaw,
      name: decodedName,
      lastModified,
      contentLength,
      isCollection,
      ...(etag ? { etag } : {}),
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
    <d:getetag/>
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
    if (!res.ok && res.status !== 405 && res.status !== 301 && res.status !== 302 && res.status !== 409) {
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
  try {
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
  } catch (err) {
    return {
      ok: false,
      status: 0,
      message: err instanceof Error ? err.message : 'Không thể kết nối máy chủ WebDAV',
    };
  }
}

function ensureTrailingSlash(url: string): string {
  return url.endsWith('/') ? url : `${url}/`;
}

function normalizeEtag(etag: string | undefined): string {
  if (!etag) return '';
  return etag.trim().replace(/^W\//i, '').replace(/^"(.*)"$/, '$1');
}

let webdavSyncInFlight = false;

export async function listWebDavFiles(
  config: WebDavConfig,
  fetchImpl: typeof fetch = fetch
): Promise<WebDavRemoteFile[]> {
  const dirUrl = ensureTrailingSlash(buildWebDavUrl(config.serverUrl, config.remotePath));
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
  return parsePropfindResponse(xml).filter(
    (f) => !f.isCollection && f.name.toLowerCase().endsWith('.inkfolio.json')
  );
}

async function ensureWebDavAssetsDirectory(
  config: WebDavConfig,
  fetchImpl: typeof fetch
): Promise<void> {
  const url = buildWebDavUrl(config.serverUrl, `${normalizeRemotePath(config.remotePath)}/assets`);
  const res = await fetchImpl(url, {
    method: 'MKCOL',
    headers: makeHeaders(config),
  });
  if (!res.ok && res.status !== 405 && res.status !== 301 && res.status !== 302 && res.status !== 409) {
    throw new Error(`WebDAV MKCOL assets thất bại (${res.status} ${res.statusText})`);
  }
}

async function deleteWebDavFile(
  config: WebDavConfig,
  fileName: string,
  fetchImpl: typeof fetch
): Promise<void> {
  const url = buildWebDavUrl(config.serverUrl, config.remotePath, fileName);
  try {
    await fetchImpl(url, {
      method: 'DELETE',
      headers: makeHeaders(config),
    });
  } catch {
    // Best-effort remote cleanup
  }
}

async function uploadExternalAssetToWebDav(
  config: WebDavConfig,
  ref: ExternalAssetRef,
  blob: Blob,
  fetchImpl: typeof fetch
): Promise<ExternalAssetRef> {
  const assetsDir = `${normalizeRemotePath(config.remotePath)}/assets`;
  const e2eePass = config.e2eePassphrase?.trim() ?? '';
  const uploadEncrypted = Boolean(e2eePass);
  const assetName = uploadEncrypted
    ? `${await deriveEncryptedAssetKey(e2eePass, ref.sha256)}.enc`
    : `${ref.sha256}.${ref.ext}`;
  const nextRef: ExternalAssetRef = uploadEncrypted
    ? { ...ref, encrypted: true, remotePath: `assets/${assetName}` }
    : ref;
  const url = buildWebDavUrl(config.serverUrl, assetsDir, assetName);
  // Check HEAD first so identical assets under the current key are never re-uploaded
  try {
    const headRes = await fetchImpl(url, {
      method: 'HEAD',
      headers: makeHeaders(config),
    });
    if (headRes.ok) return nextRef;
  } catch {
    // Fall through to PUT
  }

  const bodyBlob = uploadEncrypted
    ? new Blob([await encryptBytesWithPassphrase(new Uint8Array(await blob.arrayBuffer()), e2eePass)], {
        type: 'application/octet-stream',
      })
    : blob;

  const putRes = await fetchImpl(url, {
    method: 'PUT',
    headers: makeHeaders(config, {
      'Content-Type': uploadEncrypted ? 'application/octet-stream' : ref.mimeType || 'application/octet-stream',
      'If-None-Match': '*',
    }),
    body: bodyBlob,
  });
  // 412 means identical content-addressed asset already exists on server
  if (!putRes.ok && putRes.status !== 412) {
    throw new WebDavHttpError(`Không thể tải tệp đính kèm "${ref.name}" (HTTP ${putRes.status})`, putRes.status);
  }
  return nextRef;
}

export async function uploadNotebookToWebDav(
  config: WebDavConfig,
  notebook: Notebook,
  fetchImpl: typeof fetch = fetch,
  opts?: {
    fileName?: string;
    ifMatchEtag?: string;
    ifNoneMatch?: boolean;
    ensuredAssetsDir?: { done: boolean };
    preservedRefs?: ReadonlyMap<string, ExternalAssetRef>;
  }
): Promise<{ etag?: string; missingLocalAssetIds?: string[] }> {
  if (config.e2eeEnabled && !config.e2eePassphrase?.trim()) {
    throw new Error('E2EE đang bật nhưng chưa nhập mật khẩu E2EE — từ chối tải lên bản rõ.');
  }
  const fileName = opts?.fileName ?? cloudNotebookFileName(notebook.id);
  const url = buildWebDavUrl(config.serverUrl, config.remotePath, fileName);
  const { pkg, blobs, missingLocalAssetIds } = await serializeNotebookPackageV2(notebook, opts?.preservedRefs);
  if (missingLocalAssetIds.length > 0) {
    return { missingLocalAssetIds };
  }

  if (pkg.assetRefs.length > 0) {
    if (!opts?.ensuredAssetsDir?.done) {
      await ensureWebDavAssetsDirectory(config, fetchImpl);
      if (opts?.ensuredAssetsDir) opts.ensuredAssetsDir.done = true;
    }
    const nextRefs: ExternalAssetRef[] = [];
    for (const ref of pkg.assetRefs) {
      const blob = blobs.get(ref.remotePath);
      if (blob) {
        nextRefs.push(await uploadExternalAssetToWebDav(config, ref, blob, fetchImpl));
      } else {
        nextRefs.push(ref);
      }
    }
    pkg.assetRefs = nextRefs;
  }

  // Use inkfolio-v1 when notebook has no external assets so v1 clients remain compatible
  const payloadToUpload: AnySerializedNotebookPackage =
    pkg.assetRefs.length > 0
      ? pkg
      : {
          format: 'inkfolio-v1',
          exportedAt: pkg.exportedAt,
          notebook: pkg.notebook,
          assets: [],
        };

  const extraHeaders: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
  };
  if (opts?.ifNoneMatch) {
    extraHeaders['If-None-Match'] = '*';
  } else if (isStrongEtag(opts?.ifMatchEtag)) {
    extraHeaders['If-Match'] = opts!.ifMatchEtag!.trim();
  }
  const rawBody = JSON.stringify(payloadToUpload);
  const bodyToSend = config.e2eePassphrase?.trim()
    ? JSON.stringify(await encryptJsonWithPassphrase(rawBody, config.e2eePassphrase))
    : rawBody;
  const res = await fetchImpl(url, {
    method: 'PUT',
    headers: makeHeaders(config, extraHeaders),
    body: bodyToSend,
  });
  if (!res.ok) {
    throw new WebDavHttpError(
      `Không thể tải lên "${notebook.title}" (HTTP ${res.status})`,
      res.status
    );
  }
  let responseEtag = res.headers?.get?.('etag') ?? undefined;
  // Best-effort Depth: 0 PROPFIND fallback if the server omitted ETag on PUT
  if (!responseEtag) {
    try {
      const propRes = await fetchImpl(url, {
        method: 'PROPFIND',
        headers: makeHeaders(config, {
          Depth: '0',
          'Content-Type': 'application/xml; charset=utf-8',
        }),
        body: PROPFIND_BODY,
      });
      if (propRes.status === 207 || propRes.ok) {
        const propXml = await propRes.text();
        const parsed = parsePropfindResponse(propXml);
        responseEtag = parsed[0]?.etag;
      }
    } catch {
      // Ignore optional ETag fetch errors
    }
  }
  return {
    ...(responseEtag ? { etag: responseEtag } : {}),
  };
}

export async function syncAllWithWebDav(
  config: WebDavConfig,
  localNotebooks: Notebook[],
  opts?: { fetchImpl?: typeof fetch }
): Promise<WebDavSyncResult> {
  if (webdavSyncInFlight) {
    throw new Error('Đang có một phiên đồng bộ WebDAV khác đang chạy. Vui lòng đợi hoàn tất.');
  }
  webdavSyncInFlight = true;
  try {
    return await syncAllWithWebDavImpl(config, localNotebooks, opts);
  } finally {
    webdavSyncInFlight = false;
  }
}

async function syncAllWithWebDavImpl(
  config: WebDavConfig,
  localNotebooks: Notebook[],
  opts?: { fetchImpl?: typeof fetch }
): Promise<WebDavSyncResult> {
  const fetchImpl = opts?.fetchImpl ?? fetch;
  await ensureWebDavDirectory(config, fetchImpl);

  // List directory once (notebooks + tombstones.json)
  const dirUrl = ensureTrailingSlash(buildWebDavUrl(config.serverUrl, config.remotePath));
  const propRes = await fetchImpl(dirUrl, {
    method: 'PROPFIND',
    headers: makeHeaders(config, {
      Depth: '1',
      'Content-Type': 'application/xml; charset=utf-8',
    }),
    body: PROPFIND_BODY,
  });
  if (propRes.status !== 207 && !propRes.ok) {
    throw new Error(`WebDAV PROPFIND thất bại (HTTP ${propRes.status})`);
  }
  const allRemoteItems = parsePropfindResponse(await propRes.text()).filter((f) => !f.isCollection);
  const remoteFiles = allRemoteItems.filter((f) => f.name.toLowerCase().endsWith('.inkfolio.json'));
  const remoteTombstoneItem = allRemoteItems.find((f) => f.name.toLowerCase() === TOMBSTONES_FILE_NAME);

  // Reconcile deletion tombstones
  let remoteTombstones: TombstoneMap = {};
  let remoteTombstoneEtag = remoteTombstoneItem?.etag;
  if (remoteTombstoneItem) {
    try {
      const tombUrl = buildWebDavUrl(config.serverUrl, config.remotePath, TOMBSTONES_FILE_NAME);
      const tRes = await fetchImpl(tombUrl, { method: 'GET', headers: makeHeaders(config) });
      if (tRes.ok) {
        remoteTombstoneEtag = tRes.headers?.get?.('etag') ?? remoteTombstoneEtag;
        const parsed = (await tRes.json()) as unknown;
        if (parsed && typeof parsed === 'object') {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof v === 'number' && Number.isFinite(v)) remoteTombstones[k] = v;
          }
        }
      }
    } catch {
      remoteTombstones = {};
    }
  }
  // Re-read local tombstones right after await so deletions during fetch are never clobbered
  const mergedTombstones = mergeTombstones(loadLocalTombstones(), remoteTombstones);
  saveLocalTombstones(mergedTombstones);
  const shouldWriteTombstones =
    !areTombstoneMapsEqual(mergedTombstones, remoteTombstones) &&
    (Object.keys(mergedTombstones).length > 0 ||
      Boolean(remoteTombstoneItem && Object.keys(remoteTombstones).length > 0));
  if (shouldWriteTombstones) {
    try {
      const tombUrl = buildWebDavUrl(config.serverUrl, config.remotePath, TOMBSTONES_FILE_NAME);
      const tombHeaders: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8' };
      if (isStrongEtag(remoteTombstoneEtag)) {
        tombHeaders['If-Match'] = remoteTombstoneEtag!.trim();
      }
      await fetchImpl(tombUrl, {
        method: 'PUT',
        headers: makeHeaders(config, tombHeaders),
        body: JSON.stringify(mergedTombstones),
      });
    } catch {
      // Non-fatal; will retry on next sync
    }
  }

  const remoteByName = new Map<string, WebDavRemoteFile>();
  for (const rf of remoteFiles) {
    remoteByName.set(rf.name, rf);
  }

  const localById = new Map<string, Notebook>();
  for (const nb of localNotebooks) {
    localById.set(nb.id, nb);
  }

  const scopeKey = makeWebDavScopeKey(config);
  const syncState = loadWebDavSyncState(scopeKey);
  const ensuredAssetsDir = { done: false };
  const handledRemoteNames = new Set<string>();
  const importedById = new Map<string, Notebook>();
  const deletedNotebookIds: string[] = [];
  const warnings: string[] = [];
  let uploaded = 0;
  let downloaded = 0;
  let skipped = 0;

  const fetchRemotePackage = async (
    fileName: string
  ): Promise<{ pkg: AnySerializedNotebookPackage; etag?: string; encrypted: boolean } | null> => {
    const url = buildWebDavUrl(config.serverUrl, config.remotePath, fileName);
    const res = await fetchImpl(url, { method: 'GET', headers: makeHeaders(config) });
    if (!res.ok) return null;
    let pkg: unknown;
    let encrypted = false;
    try {
      const rawText = await res.text();
      const parsed = JSON.parse(rawText) as unknown;
      if (isEncryptedEnvelope(parsed)) {
        encrypted = true;
        const pass = config.e2eePassphrase?.trim() ?? '';
        if (!pass) {
          warnings.push(`"${fileName}" đã mã hóa E2EE nhưng chưa nhập mật khẩu — bỏ qua tải về.`);
          return null;
        }
        try {
          const decrypted = await decryptJsonWithPassphrase(parsed, pass);
          pkg = JSON.parse(decrypted);
        } catch {
          warnings.push(`Không giải mã được "${fileName}" (sai mật khẩu E2EE hoặc dữ liệu lỗi).`);
          return null;
        }
      } else {
        pkg = parsed;
      }
    } catch {
      warnings.push(`Bỏ qua tệp WebDAV hỏng hoặc không đúng định dạng JSON (${fileName}).`);
      return null;
    }
    if (!isAnySerializedPackage(pkg)) return null;
    const etag = res.headers?.get?.('etag') ?? undefined;
    return { pkg, ...(etag ? { etag } : {}), encrypted };
  };

  const restoreAnyPackage = async (
    pkg: AnySerializedNotebookPackage
  ): Promise<{ notebook: Notebook; hasMissingAssets: boolean }> => {
    if (pkg.format === 'inkfolio-v2') {
      const assetsDir = `${normalizeRemotePath(config.remotePath)}/assets`;
      const { notebook, missingAssets } = await restoreSerializedPackageV2(
        pkg,
        async (ref: ExternalAssetRef) => {
          const safeSha = /^[0-9a-f]{64}$/i.test(ref.sha256) ? ref.sha256 : null;
          const safeExt = /^[a-z0-9]{1,8}$/i.test(ref.ext) ? ref.ext : null;
          let assetFile: string | null = null;
          if (ref.encrypted) {
            if (typeof ref.remotePath === 'string' && /^assets\/([0-9a-f]{64}\.enc)$/i.test(ref.remotePath)) {
              assetFile = ref.remotePath.slice('assets/'.length);
            } else if (safeSha) {
              assetFile = `${safeSha}.enc`;
            }
          } else if (safeSha && safeExt) {
            assetFile = `${safeSha}.${safeExt}`;
          }
          if (!assetFile) return null;
          const assetUrl = buildWebDavUrl(config.serverUrl, assetsDir, assetFile);
          const res = await fetchImpl(assetUrl, { method: 'GET', headers: makeHeaders(config) });
          if (!res.ok) return null;
          const rawBlob = await res.blob();
          const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
          if (ref.encrypted || isEncryptedBinaryAsset(rawBytes)) {
            const pass = config.e2eePassphrase?.trim() ?? '';
            if (!pass) return null;
            try {
              const decrypted = await decryptBytesWithPassphrase(rawBytes, pass);
              return new Blob([decrypted], { type: ref.mimeType || 'application/octet-stream' });
            } catch {
              return null;
            }
          }
          if (ref.mimeType && rawBlob.type !== ref.mimeType) {
            return new Blob([rawBytes], { type: ref.mimeType });
          }
          return rawBlob;
        },
        { persistNotebook: false }
      );
      if (missingAssets.length > 0) {
        warnings.push(
          `"${notebook.title}": thiếu ${missingAssets.length} tệp đính kèm trên WebDAV (${missingAssets.map((a) => a.name).join(', ')}).`
        );
      }
      return { notebook, hasMissingAssets: missingAssets.length > 0 };
    }
    const notebook = await restoreSerializedPackage(pkg, { persistNotebook: false });
    return { notebook, hasMissingAssets: false };
  };

  const recordSyncState = (nb: Notebook, fileName: string, etag?: string, encrypted?: boolean) => {
    syncState[nb.id] = {
      ...(etag ? { etag } : {}),
      contentHash: computeNotebookContentHash(nb),
      pageHashes: computeNotebookPageHashes(nb),
      pageOrder: nb.pages.map((p) => p.id),
      metaHash: computeNotebookMetadataHash(nb),
      fileName,
      ...(encrypted ? { encrypted: true } : {}),
    };
  };

  const preserveConflictAndPullRemote = async (
    local: Notebook,
    remotePkg: AnySerializedNotebookPackage,
    fileName: string,
    etag?: string,
    encrypted?: boolean,
    preRestored?: { notebook: Notebook; hasMissingAssets: boolean }
  ) => {
    const conflictCopy = buildConflictCopy(local, 'WebDAV conflict');
    importedById.set(conflictCopy.id, conflictCopy);
    const { notebook: restored, hasMissingAssets } = preRestored ?? (await restoreAnyPackage(remotePkg));
    importedById.set(restored.id, restored);
    if (!hasMissingAssets) {
      recordSyncState(restored, fileName, etag, encrypted);
    } else {
      delete syncState[restored.id];
    }
    downloaded++;
    warnings.push(`Xung đột trên "${local.title}" — đã giữ bản sao cục bộ và tải bản WebDAV.`);
  };

  const matchedRemoteIds = new Set<string>();

  const applyRemoteTombstoneToLocal = (local: Notebook) => {
    const prevState = syncState[local.id];
    const localHash = computeNotebookContentHash(local);
    if (prevState?.contentHash && localHash !== prevState.contentHash) {
      const conflictCopy = buildConflictCopy(local, 'Deleted remotely');
      importedById.set(conflictCopy.id, conflictCopy);
      warnings.push(
        `"${local.title}" đã bị xóa trên máy khác nhưng có chỉnh sửa cục bộ chưa đồng bộ — đã giữ lại thành "${conflictCopy.title}".`
      );
    }
    delete syncState[local.id];
    deletedNotebookIds.push(local.id);
  };

  const uploadWithPreconditionRecovery = async (
    local: Notebook,
    fileName: string,
    putOpts?: {
      ifMatchEtag?: string;
      ifNoneMatch?: boolean;
      legacyFileNameToDelete?: string;
      preservedRefs?: ReadonlyMap<string, ExternalAssetRef>;
      remoteSourceFileName?: string;
    }
  ): Promise<'uploaded' | 'conflict-pulled' | 'skipped'> => {
    const prevState = syncState[local.id];
    const e2eePass = config.e2eePassphrase?.trim() ?? '';
    if ((config.e2eeEnabled || prevState?.encrypted) && !e2eePass) {
      warnings.push(
        `"${local.title}": đồng bộ E2EE đang bật nhưng chưa nhập mật khẩu E2EE — đã bỏ qua tải lên để tránh ghi đè bản rõ.`
      );
      return 'skipped';
    }
    const localHash = computeNotebookContentHash(local);
    try {
      let preservedRefs = putOpts?.preservedRefs;
      let putResult = await uploadNotebookToWebDav(config, local, fetchImpl, {
        fileName,
        ifMatchEtag: putOpts?.ifMatchEtag,
        ifNoneMatch: putOpts?.ifNoneMatch,
        ensuredAssetsDir,
        preservedRefs,
      });
      if (
        putResult.missingLocalAssetIds &&
        putResult.missingLocalAssetIds.length > 0 &&
        !preservedRefs &&
        putOpts?.remoteSourceFileName
      ) {
        const remoteForRefs = await fetchRemotePackage(putOpts.remoteSourceFileName);
        if (remoteForRefs?.pkg.format === 'inkfolio-v2' && remoteForRefs.pkg.assetRefs.length > 0) {
          preservedRefs = new Map(remoteForRefs.pkg.assetRefs.map((r) => [r.id, r]));
          putResult = await uploadNotebookToWebDav(config, local, fetchImpl, {
            fileName,
            ifMatchEtag: putOpts?.ifMatchEtag,
            ifNoneMatch: putOpts?.ifNoneMatch,
            ensuredAssetsDir,
            preservedRefs,
          });
        }
      }
      if (putResult.missingLocalAssetIds && putResult.missingLocalAssetIds.length > 0) {
        warnings.push(
          `"${local.title}": chưa thể tải lên vì thiếu ${putResult.missingLocalAssetIds.length} tệp đính kèm trên máy (hãy đồng bộ lại để tải bù trước).`
        );
        return 'skipped';
      }
      recordSyncState(local, fileName, putResult.etag, Boolean(e2eePass));
      if (putOpts?.legacyFileNameToDelete && putOpts.legacyFileNameToDelete !== fileName) {
        await deleteWebDavFile(config, putOpts.legacyFileNameToDelete, fetchImpl);
      }
      uploaded++;
      return 'uploaded';
    } catch (err) {
      if (err instanceof WebDavHttpError && err.status === 412) {
        // Remote file changed on server (or already created on another device) — fetch and preserve conflict copy
        const fetched = await fetchRemotePackage(fileName);
        if (fetched) {
          const remoteHash = computeNotebookContentHash(fetched.pkg.notebook);
          if (remoteHash === localHash) {
            recordSyncState(local, fileName, fetched.etag, fetched.encrypted);
            skipped++;
            return 'skipped';
          }
          await preserveConflictAndPullRemote(
            local,
            fetched.pkg,
            fileName,
            fetched.etag,
            fetched.encrypted
          );
          return 'conflict-pulled';
        }
        warnings.push(`"${local.title}": máy chủ báo xung đột ETag (HTTP 412), hãy đồng bộ lại.`);
        return 'skipped';
      }
      throw err;
    }
  };

  // 1. Compare local notebooks against remote files (ID-based first, legacy slug fallback)
  for (const local of localNotebooks) {
    const idFileName = cloudNotebookFileName(local.id);
    const prevState = syncState[local.id];
    const legacyFileName = `${notebookBaseName(local)}.inkfolio.json`;
    const remote =
      remoteByName.get(idFileName) ??
      (prevState?.fileName ? remoteByName.get(prevState.fileName) : undefined) ??
      remoteByName.get(legacyFileName);

    const isLegacyRemote = Boolean(remote && remote.name !== idFileName);
    const targetFileName = remote ? remote.name : idFileName;
    if (remote) {
      handledRemoteNames.add(remote.name);
      matchedRemoteIds.add(local.id);
    }

    const etagMatches = Boolean(
      prevState?.etag && remote?.etag && normalizeEtag(prevState.etag) === normalizeEtag(remote.etag)
    );

    // Respect deletion tombstones safely (verify remote has not been updated after tombstone before deleting)
    const tombTs = mergedTombstones[local.id];
    if (tombTs && tombTs > local.updatedAt) {
      if (remote) {
        if (etagMatches) {
          await deleteWebDavFile(config, remote.name, fetchImpl);
        } else {
          const fetchedRemote = await fetchRemotePackage(remote.name);
          if (!fetchedRemote) {
            // Remote could not be fetched or decrypted — never blindly delete local notebook
            continue;
          }
          if (tombTs > fetchedRemote.pkg.notebook.updatedAt) {
            await deleteWebDavFile(config, remote.name, fetchImpl);
          } else {
            // Remote was updated AFTER the tombstone -> pull newer remote version, preserving any unsynced offline local edits
            const localHashNow = computeNotebookContentHash(local);
            const remoteHashNow = computeNotebookContentHash(fetchedRemote.pkg.notebook);
            const hasOfflineLocalEdits = Boolean(
              prevState?.contentHash && localHashNow !== prevState.contentHash && localHashNow !== remoteHashNow
            );
            if (hasOfflineLocalEdits) {
              await preserveConflictAndPullRemote(
                local,
                fetchedRemote.pkg,
                targetFileName,
                fetchedRemote.etag ?? remote.etag,
                fetchedRemote.encrypted
              );
            } else {
              const { notebook: restored, hasMissingAssets } = await restoreAnyPackage(fetchedRemote.pkg);
              importedById.set(restored.id, restored);
              if (!hasMissingAssets) {
                recordSyncState(
                  restored,
                  targetFileName,
                  fetchedRemote.etag ?? remote.etag,
                  fetchedRemote.encrypted
                );
              } else {
                delete syncState[restored.id];
              }
              downloaded++;
            }
            continue;
          }
        }
      }
      applyRemoteTombstoneToLocal(local);
      continue;
    }

    const localHash = computeNotebookContentHash(local);

    if (!remote) {
      await uploadWithPreconditionRecovery(local, idFileName, { ifNoneMatch: true });
      continue;
    }

    // Fast path via ETag when remote has not changed since our last sync
    const wantEncrypted = Boolean(config.e2eePassphrase?.trim());
    if (etagMatches) {
      const encryptionMismatch = wantEncrypted && !prevState?.encrypted;
      if (prevState?.contentHash && (localHash !== prevState.contentHash || encryptionMismatch)) {
        await uploadWithPreconditionRecovery(
          local,
          idFileName,
          isLegacyRemote
            ? { ifNoneMatch: true, legacyFileNameToDelete: remote.name, remoteSourceFileName: remote.name }
            : { ifMatchEtag: remote.etag, remoteSourceFileName: targetFileName }
        );
      } else {
        skipped++;
      }
      continue;
    }

    const localChangedSinceSync = Boolean(prevState?.contentHash && localHash !== prevState.contentHash);

    // Whenever ETag does not match (or server omits ETag), always fetch remote for true 3-way hash comparison
    const fetched = await fetchRemotePackage(targetFileName);
    if (!fetched) continue;
    const incoming = fetched.pkg.notebook;
    const remoteHash = computeNotebookContentHash(incoming);
    const effectiveEtag = fetched.etag ?? remote.etag;

    if (localHash === remoteHash) {
      if (wantEncrypted && !fetched.encrypted) {
        const preservedRefs =
          fetched.pkg.format === 'inkfolio-v2' && fetched.pkg.assetRefs.length > 0
            ? new Map(fetched.pkg.assetRefs.map((r) => [r.id, r]))
            : undefined;
        await uploadWithPreconditionRecovery(
          local,
          idFileName,
          isLegacyRemote
            ? { ifNoneMatch: true, legacyFileNameToDelete: remote.name, preservedRefs }
            : { ifMatchEtag: effectiveEtag, preservedRefs }
        );
        continue;
      }
      let hasMissingAssets = false;
      if (fetched.pkg.format === 'inkfolio-v2' && fetched.pkg.assetRefs.length > 0) {
        const res = await restoreAnyPackage(fetched.pkg);
        hasMissingAssets = res.hasMissingAssets;
      }
      if (!hasMissingAssets) {
        recordSyncState(local, targetFileName, effectiveEtag, fetched.encrypted);
      } else {
        delete syncState[local.id];
      }
      skipped++;
      continue;
    }

    if (prevState?.contentHash) {
      // True 3-way comparison by content hash (avoids false conflicts from weak or omitted PUT ETags)
      const remoteContentChanged = remoteHash !== prevState.contentHash;
      if (remoteContentChanged && localChangedSinceSync) {
        const preservedRefs =
          fetched.pkg.format === 'inkfolio-v2' && fetched.pkg.assetRefs.length > 0
            ? new Map(fetched.pkg.assetRefs.map((r) => [r.id, r]))
            : undefined;
        if (prevState.pageHashes) {
          const preRestored = await restoreAnyPackage(fetched.pkg);
          const mergeRes = mergeNotebookPagesThreeWay(
            local,
            preRestored.notebook,
            prevState.pageHashes,
            prevState.metaHash,
            prevState.pageOrder
          );
          if (mergeRes.canAutoMerge && !preRestored.hasMissingAssets) {
            const outcome = await uploadWithPreconditionRecovery(
              mergeRes.merged,
              idFileName,
              isLegacyRemote
                ? { ifNoneMatch: true, legacyFileNameToDelete: remote.name, preservedRefs }
                : { ifMatchEtag: effectiveEtag, preservedRefs }
            );
            if (outcome === 'uploaded') {
              importedById.set(mergeRes.merged.id, mergeRes.merged);
              downloaded++;
            }
            continue;
          }
          await preserveConflictAndPullRemote(
            local,
            fetched.pkg,
            targetFileName,
            effectiveEtag,
            fetched.encrypted,
            preRestored
          );
          continue;
        }
        await preserveConflictAndPullRemote(
          local,
          fetched.pkg,
          targetFileName,
          effectiveEtag,
          fetched.encrypted
        );
      } else if (remoteContentChanged && !localChangedSinceSync) {
        const { notebook: restored, hasMissingAssets } = await restoreAnyPackage(fetched.pkg);
        importedById.set(restored.id, restored);
        if (!hasMissingAssets) {
          recordSyncState(restored, targetFileName, effectiveEtag, fetched.encrypted);
        } else {
          delete syncState[restored.id];
        }
        downloaded++;
      } else if (!remoteContentChanged && localChangedSinceSync) {
        const preservedRefs =
          fetched.pkg.format === 'inkfolio-v2' && fetched.pkg.assetRefs.length > 0
            ? new Map(fetched.pkg.assetRefs.map((r) => [r.id, r]))
            : undefined;
        await uploadWithPreconditionRecovery(
          local,
          idFileName,
          isLegacyRemote
            ? { ifNoneMatch: true, legacyFileNameToDelete: remote.name, preservedRefs }
            : { ifMatchEtag: effectiveEtag, preservedRefs }
        );
      } else {
        skipped++;
      }
    } else {
      // First sync on this device with differing content: preserve conflict copy safely
      await preserveConflictAndPullRemote(
        local,
        fetched.pkg,
        targetFileName,
        effectiveEtag,
        fetched.encrypted
      );
    }
  }

  // 2. Pull any remaining remote notebooks (new from other devices or renamed legacy files), deduplicated by ID
  for (const remote of remoteFiles) {
    if (handledRemoteNames.has(remote.name)) continue;
    const fetched = await fetchRemotePackage(remote.name);
    if (!fetched) continue;
    const incoming = fetched.pkg.notebook;

    // Duplicate legacy slug file for a notebook already reconciled against a remote file in Loop 1
    if (matchedRemoteIds.has(incoming.id)) {
      if (remote.name !== cloudNotebookFileName(incoming.id)) {
        await deleteWebDavFile(config, remote.name, fetchImpl);
      }
      continue;
    }

    // Respect deletion tombstones on remote-only files (delete from server, do not resurrect!)
    const tombTs = mergedTombstones[incoming.id];
    if (tombTs && tombTs > incoming.updatedAt) {
      await deleteWebDavFile(config, remote.name, fetchImpl);
      delete syncState[incoming.id];
      continue;
    }

    const effectiveEtag = fetched.etag ?? remote.etag;
    const remoteHash = computeNotebookContentHash(incoming);
    const alreadyImported = importedById.get(incoming.id);
    if (alreadyImported && alreadyImported.updatedAt >= incoming.updatedAt) {
      continue;
    }
    const existing = localById.get(incoming.id);

    if (!existing) {
      const { notebook: restored, hasMissingAssets } = await restoreAnyPackage(fetched.pkg);
      importedById.set(restored.id, restored);
      matchedRemoteIds.add(restored.id);
      if (!hasMissingAssets) {
        recordSyncState(restored, remote.name, effectiveEtag, fetched.encrypted);
      }
      downloaded++;
    } else if (computeNotebookContentHash(existing) === remoteHash) {
      let hasMissingAssets = false;
      if (fetched.pkg.format === 'inkfolio-v2' && fetched.pkg.assetRefs.length > 0) {
        const res = await restoreAnyPackage(fetched.pkg);
        hasMissingAssets = res.hasMissingAssets;
      }
      if (remote.name !== cloudNotebookFileName(existing.id)) {
        await deleteWebDavFile(config, remote.name, fetchImpl);
      }
      if (!hasMissingAssets && !syncState[existing.id]) {
        recordSyncState(existing, cloudNotebookFileName(existing.id), effectiveEtag, fetched.encrypted);
      }
      skipped++;
    } else {
      // Loop 1 did not match this renamed legacy file and uploaded canonical ID file;
      // preserve conflict copy instead of blindly deleting remote edits, then clean up the legacy slug file.
      await preserveConflictAndPullRemote(
        existing,
        fetched.pkg,
        cloudNotebookFileName(existing.id),
        undefined,
        fetched.encrypted
      );
      delete syncState[existing.id];
      if (remote.name !== cloudNotebookFileName(existing.id)) {
        await deleteWebDavFile(config, remote.name, fetchImpl);
      }
    }
  }

  saveWebDavSyncState(scopeKey, syncState);

  return {
    uploaded,
    downloaded,
    skipped,
    syncedAt: Date.now(),
    importedNotebooks: Array.from(importedById.values()),
    deletedNotebookIds,
    warnings,
  };
}
