import type { Notebook } from '../types/note';
import {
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
const WEBDAV_SYNC_STATE_KEY = 'inkfolio:webdav:syncState:v2';
const TOMBSTONES_FILE_NAME = 'tombstones.json';

interface WebDavNotebookSyncState {
  etag?: string;
  contentHash?: string;
  fileName?: string;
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

async function ensureWebDavAssetsDirectory(
  config: WebDavConfig,
  fetchImpl: typeof fetch
): Promise<void> {
  const url = buildWebDavUrl(config.serverUrl, `${normalizeRemotePath(config.remotePath)}/assets`);
  const res = await fetchImpl(url, {
    method: 'MKCOL',
    headers: makeHeaders(config),
  });
  if (!res.ok && res.status !== 405 && res.status !== 301 && res.status !== 409) {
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
): Promise<void> {
  const assetsDir = `${normalizeRemotePath(config.remotePath)}/assets`;
  const assetName = `${ref.sha256}.${ref.ext}`;
  const url = buildWebDavUrl(config.serverUrl, assetsDir, assetName);
  // Check HEAD first so identical SHA-256 assets are never re-uploaded
  try {
    const headRes = await fetchImpl(url, {
      method: 'HEAD',
      headers: makeHeaders(config),
    });
    if (headRes.ok) return;
  } catch {
    // Fall through to PUT
  }

  const putRes = await fetchImpl(url, {
    method: 'PUT',
    headers: makeHeaders(config, {
      'Content-Type': ref.mimeType || 'application/octet-stream',
      'If-None-Match': '*',
    }),
    body: blob,
  });
  // 412 means identical content-addressed asset already exists on server
  if (!putRes.ok && putRes.status !== 412) {
    throw new WebDavHttpError(`Không thể tải tệp đính kèm "${ref.name}" (HTTP ${putRes.status})`, putRes.status);
  }
}

export async function uploadNotebookToWebDav(
  config: WebDavConfig,
  notebook: Notebook,
  fetchImpl: typeof fetch = fetch,
  opts?: { fileName?: string; ifMatchEtag?: string; ifNoneMatch?: boolean; ensuredAssetsDir?: { done: boolean } }
): Promise<{ etag?: string }> {
  const fileName = opts?.fileName ?? cloudNotebookFileName(notebook.id);
  const url = buildWebDavUrl(config.serverUrl, config.remotePath, fileName);
  const { pkg, blobs } = await serializeNotebookPackageV2(notebook);

  if (pkg.assetRefs.length > 0) {
    if (!opts?.ensuredAssetsDir?.done) {
      await ensureWebDavAssetsDirectory(config, fetchImpl);
      if (opts?.ensuredAssetsDir) opts.ensuredAssetsDir.done = true;
    }
    for (const ref of pkg.assetRefs) {
      const blob = blobs.get(ref.remotePath);
      if (blob) {
        await uploadExternalAssetToWebDav(config, ref, blob, fetchImpl);
      }
    }
  }

  const extraHeaders: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
  };
  if (opts?.ifNoneMatch) {
    extraHeaders['If-None-Match'] = '*';
  } else if (isStrongEtag(opts?.ifMatchEtag)) {
    extraHeaders['If-Match'] = opts!.ifMatchEtag!.trim();
  }
  const res = await fetchImpl(url, {
    method: 'PUT',
    headers: makeHeaders(config, extraHeaders),
    body: JSON.stringify(pkg),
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
  const fetchImpl = opts?.fetchImpl ?? fetch;
  await ensureWebDavDirectory(config, fetchImpl);

  // List directory once (notebooks + tombstones.json)
  const dirUrl = `${buildWebDavUrl(config.serverUrl, config.remotePath)}/`;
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
  const remoteFiles = allRemoteItems.filter((f) => f.name.endsWith('.inkfolio.json'));
  const hasRemoteTombstones = allRemoteItems.some((f) => f.name.toLowerCase() === TOMBSTONES_FILE_NAME);

  // Reconcile deletion tombstones
  const localTombstones = loadLocalTombstones();
  let remoteTombstones: TombstoneMap = {};
  if (hasRemoteTombstones) {
    try {
      const tombUrl = buildWebDavUrl(config.serverUrl, config.remotePath, TOMBSTONES_FILE_NAME);
      const tRes = await fetchImpl(tombUrl, { method: 'GET', headers: makeHeaders(config) });
      if (tRes.ok) {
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
  const mergedTombstones = mergeTombstones(localTombstones, remoteTombstones);
  saveLocalTombstones(mergedTombstones);
  if (
    JSON.stringify(mergedTombstones) !== JSON.stringify(remoteTombstones) &&
    Object.keys(mergedTombstones).length > 0
  ) {
    try {
      const tombUrl = buildWebDavUrl(config.serverUrl, config.remotePath, TOMBSTONES_FILE_NAME);
      await fetchImpl(tombUrl, {
        method: 'PUT',
        headers: makeHeaders(config, { 'Content-Type': 'application/json; charset=utf-8' }),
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
  ): Promise<{ pkg: AnySerializedNotebookPackage; etag?: string } | null> => {
    const url = buildWebDavUrl(config.serverUrl, config.remotePath, fileName);
    const res = await fetchImpl(url, { method: 'GET', headers: makeHeaders(config) });
    if (!res.ok) return null;
    const pkg = (await res.json()) as unknown;
    if (!isAnySerializedPackage(pkg)) return null;
    const etag = res.headers?.get?.('etag') ?? undefined;
    return { pkg, ...(etag ? { etag } : {}) };
  };

  const restoreAnyPackage = async (pkg: AnySerializedNotebookPackage): Promise<Notebook> => {
    if (pkg.format === 'inkfolio-v2') {
      const assetsDir = `${normalizeRemotePath(config.remotePath)}/assets`;
      const { notebook, missingAssets } = await restoreSerializedPackageV2(
        pkg,
        async (ref: ExternalAssetRef) => {
          const assetUrl = buildWebDavUrl(config.serverUrl, assetsDir, `${ref.sha256}.${ref.ext}`);
          const res = await fetchImpl(assetUrl, { method: 'GET', headers: makeHeaders(config) });
          if (!res.ok) return null;
          return res.blob();
        },
        { persistNotebook: false }
      );
      if (missingAssets.length > 0) {
        warnings.push(
          `"${notebook.title}": thiếu ${missingAssets.length} tệp đính kèm trên WebDAV (${missingAssets.map((a) => a.name).join(', ')}).`
        );
      }
      return notebook;
    }
    return restoreSerializedPackage(pkg, { persistNotebook: false });
  };

  const preserveConflictAndPullRemote = async (
    local: Notebook,
    remotePkg: AnySerializedNotebookPackage,
    fileName: string,
    etag?: string
  ) => {
    const conflictCopy = buildConflictCopy(local, 'WebDAV conflict');
    importedById.set(conflictCopy.id, conflictCopy);
    const restored = await restoreAnyPackage(remotePkg);
    importedById.set(restored.id, restored);
    syncState[restored.id] = {
      ...(etag ? { etag } : {}),
      contentHash: computeNotebookContentHash(restored),
      fileName,
    };
    downloaded++;
    warnings.push(`Xung đột trên "${local.title}" — đã giữ bản sao cục bộ và tải bản WebDAV.`);
  };

  const uploadWithPreconditionRecovery = async (
    local: Notebook,
    fileName: string,
    putOpts?: { ifMatchEtag?: string; ifNoneMatch?: boolean; legacyFileNameToDelete?: string }
  ) => {
    const localHash = computeNotebookContentHash(local);
    try {
      const putResult = await uploadNotebookToWebDav(config, local, fetchImpl, {
        fileName,
        ifMatchEtag: putOpts?.ifMatchEtag,
        ifNoneMatch: putOpts?.ifNoneMatch,
        ensuredAssetsDir,
      });
      syncState[local.id] = {
        ...(putResult.etag ? { etag: putResult.etag } : {}),
        contentHash: localHash,
        fileName,
      };
      if (putOpts?.legacyFileNameToDelete && putOpts.legacyFileNameToDelete !== fileName) {
        await deleteWebDavFile(config, putOpts.legacyFileNameToDelete, fetchImpl);
      }
      uploaded++;
    } catch (err) {
      if (err instanceof WebDavHttpError && err.status === 412) {
        // Remote file changed on server (or already created on another device) — fetch and preserve conflict copy
        const fetched = await fetchRemotePackage(fileName);
        if (fetched) {
          const remoteHash = computeNotebookContentHash(fetched.pkg.notebook);
          if (remoteHash === localHash) {
            syncState[local.id] = {
              ...(fetched.etag ? { etag: fetched.etag } : {}),
              contentHash: remoteHash,
              fileName,
            };
            skipped++;
            return;
          }
          await preserveConflictAndPullRemote(local, fetched.pkg, fileName, fetched.etag);
          return;
        }
        warnings.push(`"${local.title}": máy chủ báo xung đột ETag (HTTP 412), hãy đồng bộ lại.`);
        return;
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
    if (remote) handledRemoteNames.add(remote.name);

    // Respect deletion tombstones
    const tombTs = mergedTombstones[local.id];
    if (tombTs && tombTs > local.updatedAt) {
      if (remote) {
        await deleteWebDavFile(config, remote.name, fetchImpl);
      }
      delete syncState[local.id];
      deletedNotebookIds.push(local.id);
      continue;
    }

    const localHash = computeNotebookContentHash(local);

    if (!remote) {
      await uploadWithPreconditionRecovery(local, idFileName, { ifNoneMatch: true });
      continue;
    }

    // Fast path via ETag when remote has not changed since our last sync
    if (prevState?.etag && remote.etag && prevState.etag === remote.etag) {
      if (prevState.contentHash && localHash !== prevState.contentHash) {
        await uploadWithPreconditionRecovery(
          local,
          idFileName,
          isLegacyRemote
            ? { ifNoneMatch: true, legacyFileNameToDelete: remote.name }
            : { ifMatchEtag: remote.etag }
        );
      } else {
        skipped++;
      }
      continue;
    }

    const remoteEtagChanged = Boolean(prevState?.etag && remote.etag && prevState.etag !== remote.etag);
    const localChangedSinceSync = Boolean(prevState?.contentHash && localHash !== prevState.contentHash);

    if (remoteEtagChanged || remote.lastModified > local.updatedAt + 2000 || !prevState?.contentHash) {
      const fetched = await fetchRemotePackage(targetFileName);
      if (!fetched) continue;
      const incoming = fetched.pkg.notebook;
      const remoteHash = computeNotebookContentHash(incoming);
      const effectiveEtag = fetched.etag ?? remote.etag;

      if (localHash === remoteHash) {
        syncState[local.id] = {
          ...(effectiveEtag ? { etag: effectiveEtag } : {}),
          contentHash: localHash,
          fileName: targetFileName,
        };
        skipped++;
        continue;
      }

      if (prevState?.contentHash) {
        // True 3-way comparison by content hash (avoids false conflicts from weak or omitted PUT ETags)
        const remoteContentChanged = remoteHash !== prevState.contentHash;
        if (remoteContentChanged && localChangedSinceSync) {
          await preserveConflictAndPullRemote(local, fetched.pkg, targetFileName, effectiveEtag);
        } else if (remoteContentChanged && !localChangedSinceSync) {
          const restored = await restoreAnyPackage(fetched.pkg);
          importedById.set(restored.id, restored);
          syncState[restored.id] = {
            ...(effectiveEtag ? { etag: effectiveEtag } : {}),
            contentHash: remoteHash,
            fileName: targetFileName,
          };
          downloaded++;
        } else if (!remoteContentChanged && localChangedSinceSync) {
          await uploadWithPreconditionRecovery(
            local,
            idFileName,
            isLegacyRemote
              ? { ifNoneMatch: true, legacyFileNameToDelete: remote.name }
              : { ifMatchEtag: effectiveEtag }
          );
        } else {
          skipped++;
        }
      } else {
        // First sync on this device with differing content: preserve conflict copy safely
        await preserveConflictAndPullRemote(local, fetched.pkg, targetFileName, effectiveEtag);
      }
    } else if (local.updatedAt > remote.lastModified + 2000 || localChangedSinceSync) {
      await uploadWithPreconditionRecovery(
        local,
        idFileName,
        isLegacyRemote
          ? { ifNoneMatch: true, legacyFileNameToDelete: remote.name }
          : { ifMatchEtag: remote.etag }
      );
    } else {
      syncState[local.id] = {
        ...(remote.etag ?? prevState?.etag ? { etag: remote.etag ?? prevState?.etag } : {}),
        contentHash: localHash,
        fileName: targetFileName,
      };
      skipped++;
    }
  }

  // 2. Pull any remaining remote notebooks (new from other devices or renamed legacy files), deduplicated by ID
  for (const remote of remoteFiles) {
    if (handledRemoteNames.has(remote.name)) continue;
    const fetched = await fetchRemotePackage(remote.name);
    if (!fetched) continue;
    const incoming = fetched.pkg.notebook;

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
      const restored = await restoreAnyPackage(fetched.pkg);
      importedById.set(restored.id, restored);
      syncState[restored.id] = {
        ...(effectiveEtag ? { etag: effectiveEtag } : {}),
        contentHash: remoteHash,
        fileName: remote.name,
      };
      downloaded++;
    } else if (computeNotebookContentHash(existing) === remoteHash) {
      syncState[existing.id] = {
        ...(effectiveEtag ? { etag: effectiveEtag } : {}),
        contentHash: remoteHash,
        fileName: remote.name,
      };
      skipped++;
    } else {
      await preserveConflictAndPullRemote(existing, fetched.pkg, remote.name, effectiveEtag);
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
