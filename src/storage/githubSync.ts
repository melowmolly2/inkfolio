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
  base64ToBlob,
  blobToBase64,
  buildConflictCopy,
  cloudNotebookFileName,
  computeNotebookContentHash,
  loadLocalTombstones,
  mergeTombstones,
  restoreSerializedPackage,
  restoreSerializedPackageV2,
  saveLocalTombstones,
  serializeNotebookPackageV2,
  type AnySerializedNotebookPackage,
  type ExternalAssetRef,
  type TombstoneMap,
} from './localSync';

import { getCachedSecret, isUsingOsKeychain, persistSecret } from './secureSecrets';

export interface GitHubSyncConfig {
  repo: string; // "owner/repo" or full GitHub URL
  branch: string;
  basePath: string;
  token: string;
  rememberToken: boolean;
  e2eePassphrase?: string;
  rememberE2eePassphrase?: boolean;
  e2eeEnabled?: boolean;
  autoSync?: boolean;
  autoSyncIntervalMin?: number;
}

export interface GitHubSyncResult {
  uploaded: number;
  downloaded: number;
  skipped: number;
  syncedAt: number;
  importedNotebooks: Notebook[];
  deletedNotebookIds: string[];
  warnings: string[];
}

export const GITHUB_CONFIG_STORAGE_KEY = 'inkfolio:github:config';
const GITHUB_SYNC_STATE_KEY = 'inkfolio:github:syncState:v3';
const GITHUB_MAX_EXTERNAL_ASSET_BYTES = 45 * 1024 * 1024; // ~45 MB raw (~60 MB base64)
const TOMBSTONES_FILE_NAME = 'tombstones.json';

interface GitHubNotebookSyncMeta {
  hash: string;
  pageHashes?: Record<string, string>;
  pageOrder?: string[];
  metaHash?: string;
  sha?: string;
  path?: string;
  encrypted?: boolean;
}

function makeGitHubScopeKey(owner: string, repo: string, branch: string, basePath: string): string {
  return `${owner.toLowerCase()}/${repo.toLowerCase()}@${branch}/${basePath}`;
}

function loadGitHubSyncState(scopeKey: string): Record<string, GitHubNotebookSyncMeta> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(GITHUB_SYNC_STATE_KEY);
    if (!raw) return {};
    const all = JSON.parse(raw) as Record<string, Record<string, GitHubNotebookSyncMeta>>;
    const scoped = all?.[scopeKey];
    return scoped && typeof scoped === 'object' ? { ...scoped } : {};
  } catch {
    return {};
  }
}

function saveGitHubSyncState(scopeKey: string, state: Record<string, GitHubNotebookSyncMeta>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(GITHUB_SYNC_STATE_KEY);
    const all: Record<string, Record<string, GitHubNotebookSyncMeta>> =
      raw ? (JSON.parse(raw) as Record<string, Record<string, GitHubNotebookSyncMeta>>) : {};
    all[scopeKey] = state;
    localStorage.setItem(GITHUB_SYNC_STATE_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota errors
  }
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

async function fetchRemoteAssetBlob(
  owner: string,
  repo: string,
  branch: string,
  fullPath: string,
  mimeType: string,
  token: string,
  fetchImpl: typeof fetch
): Promise<Blob | null> {
  const fileUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeRepoFilePath(fullPath)}?ref=${encodeURIComponent(branch)}`;
  const res = await fetchImpl(fileUrl, {
    method: 'GET',
    headers: buildGitHubHeaders(token),
  });
  if (!res.ok) return null;

  const data = (await res.json()) as GitHubContentEntry;
  if (typeof data.content === 'string' && data.content.trim().length > 0) {
    return base64ToBlob(data.content, mimeType);
  }
  if (data.sha) {
    const blobUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(data.sha)}`;
    const blobRes = await fetchImpl(blobUrl, {
      method: 'GET',
      headers: buildGitHubHeaders(token),
    });
    if (!blobRes.ok) return null;
    const blobData = (await blobRes.json()) as { content?: string };
    if (typeof blobData.content === 'string' && blobData.content.trim().length > 0) {
      return base64ToBlob(blobData.content, mimeType);
    }
  }
  return null;
}

async function putGitHubBinaryAsset(
  owner: string,
  repo: string,
  branch: string,
  filePath: string,
  base64Content: string,
  token: string,
  fetchImpl: typeof fetch
): Promise<void> {
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeRepoFilePath(filePath)}`;
  const res = await fetchImpl(url, {
    method: 'PUT',
    headers: buildGitHubHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      message: `sync(inkfolio): upload asset ${filePath.split('/').pop() ?? filePath}`,
      content: base64Content,
      branch,
    }),
  });
  if (!res.ok) {
    let apiMessage = '';
    try {
      const errJson = (await res.json()) as { message?: string };
      apiMessage = errJson?.message ?? '';
    } catch {
      // Non-JSON error body
    }
    // Only treat 422 as "content-addressed asset already exists" when GitHub specifically reports missing sha
    if (res.status === 422 && /"sha"\s*wasn't\s*supplied|sha\s+wasn't\s+supplied/i.test(apiMessage)) {
      return;
    }
    throw new GitHubHttpError(
      `Không thể tải tệp đính kèm "${filePath}" (${res.status} ${res.statusText}${apiMessage ? `: ${apiMessage}` : ''}).`,
      res.status,
      apiMessage
    );
  }
}

async function deleteGitHubFile(
  owner: string,
  repo: string,
  branch: string,
  filePath: string,
  sha: string,
  commitMessage: string,
  token: string,
  fetchImpl: typeof fetch
): Promise<void> {
  if (!sha) return;
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeRepoFilePath(filePath)}`;
  try {
    await fetchImpl(url, {
      method: 'DELETE',
      headers: buildGitHubHeaders(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        message: commitMessage,
        sha,
        branch,
      }),
    });
  } catch {
    // Best-effort remote cleanup
  }
}

class GitHubHttpError extends Error {
  status: number;
  apiMessage: string;
  constructor(message: string, status: number, apiMessage = '') {
    super(message);
    this.status = status;
    this.apiMessage = apiMessage;
  }
}

function isGitHubShaConflictError(err: GitHubHttpError): boolean {
  if (err.status === 409) return true;
  if (err.status === 422) {
    const msg = err.apiMessage;
    return /\bsha\b/i.test(msg) || /does not match/i.test(msg) || /\bconflict\b/i.test(msg);
  }
  return false;
}

let githubSyncInFlight = false;

const DEFAULT_GITHUB_CONFIG: GitHubSyncConfig = {
  repo: '',
  branch: 'main',
  basePath: 'inkfolio',
  token: '',
  rememberToken: false,
  e2eeEnabled: false,
  autoSync: false,
  autoSyncIntervalMin: 5,
};

function clampAutoSyncInterval(val: unknown): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? Math.round(val) : 5;
  return Math.max(1, Math.min(120, n));
}

const GITHUB_API_BASE = 'https://api.github.com';

export function loadGitHubConfig(): GitHubSyncConfig {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_GITHUB_CONFIG };
    const raw = localStorage.getItem(GITHUB_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_GITHUB_CONFIG };
    const parsed = JSON.parse(raw) as Partial<GitHubSyncConfig>;
    const cachedToken = parsed.rememberToken ? getCachedSecret('github_token') : undefined;
    const cachedPassphrase = parsed.rememberE2eePassphrase
      ? getCachedSecret('github_e2ee_passphrase')
      : undefined;
    const rememberedPassphrase = parsed.rememberE2eePassphrase
      ? (cachedPassphrase ?? (typeof parsed.e2eePassphrase === 'string' ? parsed.e2eePassphrase : ''))
      : '';
    return {
      repo: typeof parsed.repo === 'string' ? parsed.repo : '',
      branch: typeof parsed.branch === 'string' && parsed.branch.trim() ? parsed.branch.trim() : 'main',
      basePath: typeof parsed.basePath === 'string' ? parsed.basePath : 'inkfolio',
      token: parsed.rememberToken
        ? (cachedToken ?? (typeof parsed.token === 'string' ? parsed.token : ''))
        : '',
      rememberToken: Boolean(parsed.rememberToken),
      e2eePassphrase: rememberedPassphrase,
      rememberE2eePassphrase: Boolean(parsed.rememberE2eePassphrase),
      e2eeEnabled: Boolean(parsed.e2eeEnabled || rememberedPassphrase.trim()),
      autoSync: Boolean(parsed.autoSync),
      autoSyncIntervalMin: clampAutoSyncInterval(parsed.autoSyncIntervalMin),
    };
  } catch {
    return { ...DEFAULT_GITHUB_CONFIG };
  }
}

export function saveGitHubConfig(config: GitHubSyncConfig): void {
  try {
    persistSecret('github_token', config.token, Boolean(config.rememberToken));
    persistSecret(
      'github_e2ee_passphrase',
      config.e2eePassphrase ?? '',
      Boolean(config.rememberE2eePassphrase)
    );
    if (typeof localStorage === 'undefined') return;
    const storeInKeychain = isUsingOsKeychain();
    const toPersist: GitHubSyncConfig = {
      ...config,
      token: !storeInKeychain && config.rememberToken ? config.token : '',
      e2eePassphrase:
        !storeInKeychain && config.rememberE2eePassphrase ? (config.e2eePassphrase ?? '') : '',
      e2eeEnabled: Boolean(config.e2eePassphrase?.trim()) || Boolean(config.e2eeEnabled),
      autoSync: Boolean(config.autoSync),
      autoSyncIntervalMin: clampAutoSyncInterval(config.autoSyncIntervalMin),
    };
    localStorage.setItem(GITHUB_CONFIG_STORAGE_KEY, JSON.stringify(toPersist));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('inkfolio:cloud:config-changed'));
    }
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

export function parseGitHubRepo(input: string): { owner: string; repo: string } | null {
  let cleaned = input.trim();
  if (!cleaned) return null;
  cleaned = cleaned
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, '')
    .replace(/^git@github\.com:/i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0].trim();
  const repo = parts[1].trim();
  if (!/^[a-zA-Z0-9._-]+$/.test(owner) || !/^[a-zA-Z0-9._-]+$/.test(repo)) {
    return null;
  }
  return { owner, repo };
}

export function normalizeGitHubBasePath(basePath: string): string {
  return basePath
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
}

function encodeRepoFilePath(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    let chunk = '';
    for (let j = 0; j < slice.length; j++) {
      chunk += String.fromCharCode(slice[j]);
    }
    binary += chunk;
  }
  return btoa(binary);
}

export function decodeBase64ToUtf8(base64: string): string {
  const cleaned = base64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function buildGitHubHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra,
  };
  const trimmed = token.trim();
  if (trimmed) {
    headers.Authorization = `Bearer ${trimmed}`;
  }
  return headers;
}

interface GitHubContentEntry {
  type: 'file' | 'dir' | string;
  name: string;
  path: string;
  sha: string;
  size?: number;
  content?: string;
  encoding?: string;
}

export async function testGitHubConnection(
  config: GitHubSyncConfig,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; message: string }> {
  const parsed = parseGitHubRepo(config.repo);
  if (!parsed) {
    return { ok: false, message: 'Định dạng repo không hợp lệ (dùng dạng owner/repo).' };
  }
  if (!config.token.trim()) {
    return { ok: false, message: 'Vui lòng nhập GitHub Personal Access Token (PAT).' };
  }

  const branch = config.branch.trim() || 'main';
  const repoUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`;

  try {
    const res = await fetchImpl(repoUrl, {
      method: 'GET',
      headers: buildGitHubHeaders(config.token),
    });

    if (res.status === 401) {
      return { ok: false, message: 'Token GitHub không hợp lệ hoặc đã hết hạn (401).' };
    }
    if (res.status === 403) {
      return { ok: false, message: 'Token không đủ quyền truy cập repo này (403).' };
    }
    if (res.status === 404) {
      return { ok: false, message: `Không tìm thấy repo ${parsed.owner}/${parsed.repo} (404).` };
    }
    if (!res.ok) {
      return { ok: false, message: `Lỗi GitHub API (${res.status} ${res.statusText}).` };
    }

    const repoData = (await res.json()) as {
      full_name?: string;
      private?: boolean;
      default_branch?: string;
      permissions?: { push?: boolean };
    };

    if (repoData.permissions && repoData.permissions.push === false) {
      return {
        ok: false,
        message: 'Token chỉ có quyền đọc — cần cấp quyền Contents: Read & Write.',
      };
    }

    const branchRes = await fetchImpl(
      `${repoUrl}/branches/${encodeURIComponent(branch)}`,
      {
        method: 'GET',
        headers: buildGitHubHeaders(config.token),
      }
    );

    if (branchRes.status === 404) {
      return {
        ok: true,
        message: `Đã kết nối ${repoData.full_name ?? `${parsed.owner}/${parsed.repo}`} (nhánh "${branch}" chưa có commit — sẽ được tạo khi đồng bộ).`,
      };
    }

    return {
      ok: true,
      message: `Kết nối thành công: ${repoData.full_name ?? `${parsed.owner}/${parsed.repo}`} (${branch})`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Không thể kết nối GitHub API.',
    };
  }
}

async function fetchRemoteFileContent(
  owner: string,
  repo: string,
  branch: string,
  entry: GitHubContentEntry,
  token: string,
  fetchImpl: typeof fetch
): Promise<string | null> {
  const fileUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeRepoFilePath(entry.path)}?ref=${encodeURIComponent(branch)}`;
  const res = await fetchImpl(fileUrl, {
    method: 'GET',
    headers: buildGitHubHeaders(token),
  });
  if (!res.ok) return null;

  const data = (await res.json()) as GitHubContentEntry;
  if (typeof data.content === 'string' && data.content.trim().length > 0) {
    return decodeBase64ToUtf8(data.content);
  }

  // Files > 1MB return empty content in /contents; fall back to Git Blobs API
  if (data.sha) {
    const blobUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(data.sha)}`;
    const blobRes = await fetchImpl(blobUrl, {
      method: 'GET',
      headers: buildGitHubHeaders(token),
    });
    if (!blobRes.ok) return null;
    const blobData = (await blobRes.json()) as { content?: string };
    if (typeof blobData.content === 'string' && blobData.content.trim().length > 0) {
      return decodeBase64ToUtf8(blobData.content);
    }
  }

  return null;
}

async function putGitHubFile(
  owner: string,
  repo: string,
  branch: string,
  filePath: string,
  textContent: string,
  commitMessage: string,
  token: string,
  sha: string | undefined,
  fetchImpl: typeof fetch
): Promise<string | undefined> {
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeRepoFilePath(filePath)}`;
  const body: Record<string, string> = {
    message: commitMessage,
    content: encodeUtf8ToBase64(textContent),
    branch,
  };
  if (sha) {
    body.sha = sha;
  }

  const res = await fetchImpl(url, {
    method: 'PUT',
    headers: buildGitHubHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let apiMessage = '';
    try {
      const errJson = (await res.json()) as { message?: string };
      if (typeof errJson?.message === 'string') apiMessage = errJson.message;
    } catch {
      // Non-JSON error body
    }
    throw new GitHubHttpError(
      `Không thể tải lên "${filePath}" (${res.status} ${res.statusText}${apiMessage ? `: ${apiMessage}` : ''}).`,
      res.status,
      apiMessage
    );
  }
  try {
    const okJson = (await res.json()) as { content?: { sha?: string } };
    return okJson?.content?.sha;
  } catch {
    return undefined;
  }
}

export async function syncAllWithGitHub(
  config: GitHubSyncConfig,
  localNotebooks: Notebook[],
  fetchImpl: typeof fetch = fetch
): Promise<GitHubSyncResult> {
  if (githubSyncInFlight) {
    throw new Error('Đang có một phiên đồng bộ GitHub khác đang chạy. Vui lòng đợi hoàn tất.');
  }
  githubSyncInFlight = true;
  try {
    return await syncAllWithGitHubImpl(config, localNotebooks, fetchImpl);
  } finally {
    githubSyncInFlight = false;
  }
}

async function syncAllWithGitHubImpl(
  config: GitHubSyncConfig,
  localNotebooks: Notebook[],
  fetchImpl: typeof fetch
): Promise<GitHubSyncResult> {
  const parsed = parseGitHubRepo(config.repo);
  if (!parsed) {
    throw new Error('Định dạng repo GitHub không hợp lệ (dùng dạng owner/repo).');
  }
  if (!config.token.trim()) {
    throw new Error('Vui lòng nhập GitHub Personal Access Token (PAT).');
  }

  const branch = config.branch.trim() || 'main';
  const basePath = normalizeGitHubBasePath(config.basePath);
  const { owner, repo } = parsed;
  const scopeKey = makeGitHubScopeKey(owner, repo, branch, basePath);

  // 1. List existing remote *.inkfolio.json files in basePath
  const listPath = basePath ? `/${encodeRepoFilePath(basePath)}` : '';
  const listUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents${listPath}?ref=${encodeURIComponent(branch)}`;

  const listRes = await fetchImpl(listUrl, {
    method: 'GET',
    headers: buildGitHubHeaders(config.token),
  });

  let allEntries: GitHubContentEntry[] = [];
  if (listRes.status === 404) {
    // Folder or branch does not exist yet — start with empty remote list
    allEntries = [];
  } else if (!listRes.ok) {
    throw new Error(`Không thể đọc danh sách file trên GitHub (${listRes.status} ${listRes.statusText}).`);
  } else {
    const json = (await listRes.json()) as unknown;
    if (Array.isArray(json)) {
      allEntries = json as GitHubContentEntry[];
    }
  }

  const remoteEntries = allEntries.filter(
    (item) => item.type === 'file' && item.name.toLowerCase().endsWith('.inkfolio.json')
  );
  const tombstonesEntry = allEntries.find(
    (item) => item.type === 'file' && item.name.toLowerCase() === TOMBSTONES_FILE_NAME
  );

  // 1b. Reconcile deletion tombstones (tombstones.json)
  let remoteTombstones: TombstoneMap = {};
  if (tombstonesEntry) {
    const rawTomb = await fetchRemoteFileContent(owner, repo, branch, tombstonesEntry, config.token, fetchImpl);
    if (rawTomb) {
      try {
        const parsedTomb = JSON.parse(rawTomb) as unknown;
        if (parsedTomb && typeof parsedTomb === 'object') {
          for (const [k, v] of Object.entries(parsedTomb as Record<string, unknown>)) {
            if (typeof v === 'number' && Number.isFinite(v)) remoteTombstones[k] = v;
          }
        }
      } catch {
        remoteTombstones = {};
      }
    }
  }
  // Re-read local tombstones right after await so deletions during fetch are never clobbered
  const mergedTombstones = mergeTombstones(loadLocalTombstones(), remoteTombstones);
  saveLocalTombstones(mergedTombstones);

  const tombstonesChanged = !areTombstoneMapsEqual(mergedTombstones, remoteTombstones);
  const shouldWriteTombstones =
    tombstonesChanged &&
    (Object.keys(mergedTombstones).length > 0 || Boolean(tombstonesEntry && Object.keys(remoteTombstones).length > 0));
  if (shouldWriteTombstones) {
    const tombPath = basePath ? `${basePath}/${TOMBSTONES_FILE_NAME}` : TOMBSTONES_FILE_NAME;
    try {
      await putGitHubFile(
        owner,
        repo,
        branch,
        tombPath,
        JSON.stringify(mergedTombstones),
        'sync(inkfolio): update tombstones',
        config.token,
        tombstonesEntry?.sha,
        fetchImpl
      );
    } catch {
      // Non-fatal; will retry on next sync
    }
  }

  // 1c. List existing content-addressed external assets under <basePath>/assets (lazy-loaded on first upload)
  let existingRemoteAssets: Set<string> | null = null;
  const ensureExistingAssetsListed = async (): Promise<Set<string>> => {
    if (existingRemoteAssets) return existingRemoteAssets;
    existingRemoteAssets = new Set<string>();
    const assetsDirPath = basePath ? `${basePath}/assets` : 'assets';
    const assetsUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeRepoFilePath(assetsDirPath)}?ref=${encodeURIComponent(branch)}`;
    try {
      const res = await fetchImpl(assetsUrl, {
        method: 'GET',
        headers: buildGitHubHeaders(config.token),
      });
      if (res.ok) {
        const arr = (await res.json()) as unknown;
        if (Array.isArray(arr)) {
          for (const item of arr as GitHubContentEntry[]) {
            if (item.type === 'file' && item.name) existingRemoteAssets.add(item.name);
          }
        }
      }
    } catch {
      // Treat as empty set
    }
    return existingRemoteAssets;
  };

  const localById = new Map<string, Notebook>();
  for (const nb of localNotebooks) {
    localById.set(nb.id, nb);
  }

  const syncState = loadGitHubSyncState(scopeKey);
  const idByRemotePath = new Map<string, string>();
  for (const [nbId, meta] of Object.entries(syncState)) {
    if (meta.path) idByRemotePath.set(meta.path, nbId);
  }

  const handledLocalIds = new Set<string>();
  const importedById = new Map<string, Notebook>();
  const deletedNotebookIds: string[] = [];
  const warnings: string[] = [];
  let uploaded = 0;
  let downloaded = 0;
  let skipped = 0;

  const restoreAnyPackage = async (
    pkg: AnySerializedNotebookPackage
  ): Promise<{ notebook: Notebook; hasMissingAssets: boolean }> => {
    if (pkg.format === 'inkfolio-v2') {
      const { notebook, missingAssets } = await restoreSerializedPackageV2(
        pkg,
        async (ref: ExternalAssetRef) => {
          const safeSha = /^[0-9a-f]{64}$/i.test(ref.sha256) ? ref.sha256 : null;
          const safeExt = /^[a-z0-9]{1,8}$/i.test(ref.ext) ? ref.ext : null;
          let relPath: string | null = null;
          if (ref.encrypted) {
            if (typeof ref.remotePath === 'string' && /^assets\/[0-9a-f]{64}\.enc$/i.test(ref.remotePath)) {
              relPath = ref.remotePath;
            } else if (safeSha) {
              relPath = `assets/${safeSha}.enc`;
            }
          } else if (safeSha && safeExt) {
            relPath = `assets/${safeSha}.${safeExt}`;
          }
          if (!relPath) return null;
          const fullAssetPath = basePath ? `${basePath}/${relPath}` : relPath;
          const fetched = await fetchRemoteAssetBlob(owner, repo, branch, fullAssetPath, ref.mimeType, config.token, fetchImpl);
          if (!fetched) return null;
          const rawBytes = new Uint8Array(await fetched.arrayBuffer());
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
          return fetched;
        },
        { persistNotebook: false }
      );
      if (missingAssets.length > 0) {
        const skippedTooLarge = missingAssets.filter((a) => a.skippedRemote);
        const genuinelyMissing = missingAssets.filter((a) => !a.skippedRemote);
        if (skippedTooLarge.length > 0) {
          warnings.push(
            `"${notebook.title}": ${skippedTooLarge.length} tệp đính kèm vượt quá giới hạn 45 MB của GitHub nên chưa được đồng bộ (${skippedTooLarge.map((a) => a.name).join(', ')}).`
          );
        }
        if (genuinelyMissing.length > 0) {
          warnings.push(
            `"${notebook.title}": thiếu ${genuinelyMissing.length} tệp đính kèm trên GitHub (${genuinelyMissing.map((a) => a.name).join(', ')}).`
          );
        }
        return { notebook, hasMissingAssets: genuinelyMissing.length > 0 };
      }
      return { notebook, hasMissingAssets: false };
    }
    const notebook = await restoreSerializedPackage(pkg, { persistNotebook: false });
    return { notebook, hasMissingAssets: false };
  };

  const recordSyncMeta = (nb: Notebook, path: string, sha?: string, encrypted?: boolean) => {
    syncState[nb.id] = {
      hash: computeNotebookContentHash(nb),
      pageHashes: computeNotebookPageHashes(nb),
      pageOrder: nb.pages.map((p) => p.id),
      metaHash: computeNotebookMetadataHash(nb),
      ...(sha ? { sha } : {}),
      path,
      ...(encrypted ? { encrypted: true } : {}),
    };
  };

  const preserveConflictAndPullRemote = async (
    localNb: Notebook,
    remotePkg: AnySerializedNotebookPackage,
    remoteSha: string | undefined,
    remotePath: string,
    encrypted?: boolean,
    preRestored?: { notebook: Notebook; hasMissingAssets: boolean }
  ) => {
    const conflictCopy = buildConflictCopy(localNb, 'GitHub conflict');
    importedById.set(conflictCopy.id, conflictCopy);
    const { notebook: restored, hasMissingAssets } = preRestored ?? (await restoreAnyPackage(remotePkg));
    importedById.set(restored.id, restored);
    if (!hasMissingAssets) {
      recordSyncMeta(restored, remotePath, remoteSha, encrypted);
    } else {
      delete syncState[restored.id];
    }
    downloaded++;
    warnings.push(`Xung đột trên "${localNb.title}" — đã giữ bản sao cục bộ và tải bản GitHub.`);
  };

  const parseRemoteNotebookPackage = async (
    rawText: string,
    displayName: string,
    opts?: { warnOnFailure?: boolean }
  ): Promise<{ pkg: AnySerializedNotebookPackage; encrypted: boolean } | null> => {
    try {
      const rawParsed = JSON.parse(rawText) as unknown;
      if (isEncryptedEnvelope(rawParsed)) {
        const pass = config.e2eePassphrase?.trim() ?? '';
        if (!pass) {
          if (opts?.warnOnFailure) {
            warnings.push(`"${displayName}" đã mã hóa E2EE nhưng chưa nhập mật khẩu — bỏ qua tải về.`);
          }
          return null;
        }
        try {
          const decrypted = await decryptJsonWithPassphrase(rawParsed, pass);
          const parsed = JSON.parse(decrypted) as unknown;
          return isAnySerializedPackage(parsed) ? { pkg: parsed, encrypted: true } : null;
        } catch {
          if (opts?.warnOnFailure) {
            warnings.push(`Không giải mã được "${displayName}" (sai mật khẩu E2EE hoặc dữ liệu lỗi).`);
          }
          return null;
        }
      }
      return isAnySerializedPackage(rawParsed) ? { pkg: rawParsed, encrypted: false } : null;
    } catch {
      return null;
    }
  };

  const uploadWithConflictRecovery = async (
    localNb: Notebook,
    targetPath: string,
    sha: string | undefined,
    commitMsg: string,
    legacyPathToDelete?: { path: string; sha: string },
    uploadOpts?: {
      preservedRefs?: ReadonlyMap<string, ExternalAssetRef>;
      remoteEntryForRefs?: GitHubContentEntry;
    }
  ): Promise<'uploaded' | 'conflict-pulled' | 'skipped'> => {
    const prevMeta = syncState[localNb.id];
    const e2eePass = config.e2eePassphrase?.trim() ?? '';
    if ((config.e2eeEnabled || prevMeta?.encrypted) && !e2eePass) {
      warnings.push(
        `"${localNb.title}": đồng bộ E2EE đang bật nhưng chưa nhập mật khẩu E2EE — đã bỏ qua tải lên để tránh ghi đè bản rõ.`
      );
      return 'skipped';
    }

    let preservedRefs = uploadOpts?.preservedRefs;
    let serialized = await serializeNotebookPackageV2(localNb, preservedRefs);
    if (serialized.missingLocalAssetIds.length > 0 && !preservedRefs && uploadOpts?.remoteEntryForRefs) {
      const rawRemote = await fetchRemoteFileContent(
        owner,
        repo,
        branch,
        uploadOpts.remoteEntryForRefs,
        config.token,
        fetchImpl
      );
      if (rawRemote) {
        const parsedRemote = await parseRemoteNotebookPackage(rawRemote, localNb.title);
        if (parsedRemote && parsedRemote.pkg.format === 'inkfolio-v2') {
          preservedRefs = new Map(parsedRemote.pkg.assetRefs.map((r) => [r.id, r]));
          serialized = await serializeNotebookPackageV2(localNb, preservedRefs);
        }
      }
    }
    const { pkg, blobs, missingLocalAssetIds } = serialized;
    if (missingLocalAssetIds.length > 0) {
      warnings.push(
        `"${localNb.title}": chưa thể tải lên vì thiếu ${missingLocalAssetIds.length} tệp đính kèm trên máy (hãy đồng bộ lại để tải bù trước).`
      );
      return 'skipped';
    }

    // Upload content-addressed external assets first (single base64, skipped if asset file already exists)
    if (pkg.assetRefs.length > 0) {
      const hasUploadableBlobs = pkg.assetRefs.some((ref) => !ref.skippedRemote && blobs.has(ref.remotePath));
      const existingAssets = hasUploadableBlobs ? await ensureExistingAssetsListed() : new Set<string>();
      const keptRefs: ExternalAssetRef[] = [];
      for (const ref of pkg.assetRefs) {
        if (ref.skippedRemote) {
          keptRefs.push(ref);
          continue;
        }
        if (ref.sizeBytes > GITHUB_MAX_EXTERNAL_ASSET_BYTES) {
          const mb = (ref.sizeBytes / (1024 * 1024)).toFixed(1);
          warnings.push(`"${localNb.title}": bỏ qua tệp "${ref.name}" (${mb} MB > 45 MB giới hạn GitHub API).`);
          keptRefs.push({ ...ref, skippedRemote: true });
          continue;
        }
        const blob = blobs.get(ref.remotePath);
        if (blob) {
          const uploadEncrypted = Boolean(e2eePass);
          let assetFileName: string;
          let nextRef: ExternalAssetRef;
          if (uploadEncrypted) {
            const encKey = await deriveEncryptedAssetKey(e2eePass, ref.sha256);
            assetFileName = `${encKey}.enc`;
            nextRef = {
              ...ref,
              encrypted: true,
              remotePath: `assets/${assetFileName}`,
            };
          } else {
            assetFileName = `${ref.sha256}.${ref.ext}`;
            nextRef = ref;
          }
          if (!existingAssets.has(assetFileName)) {
            const uploadBlob = uploadEncrypted
              ? new Blob(
                  [await encryptBytesWithPassphrase(new Uint8Array(await blob.arrayBuffer()), e2eePass)],
                  { type: 'application/octet-stream' }
                )
              : blob;
            const b64 = await blobToBase64(uploadBlob);
            const fullAssetPath = basePath ? `${basePath}/${nextRef.remotePath}` : nextRef.remotePath;
            await putGitHubBinaryAsset(owner, repo, branch, fullAssetPath, b64, config.token, fetchImpl);
            existingAssets.add(assetFileName);
          }
          keptRefs.push(nextRef);
        } else {
          // Preserve remote asset ref untouched when blob is absent locally
          keptRefs.push(ref);
        }
      }
      pkg.assetRefs = keptRefs;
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

    try {
      const rawPayload = JSON.stringify(payloadToUpload);
      const bodyToSend = e2eePass
        ? JSON.stringify(await encryptJsonWithPassphrase(rawPayload, e2eePass))
        : rawPayload;
      const safeCommitMsg = e2eePass
        ? `sync(inkfolio): update encrypted notebook ${localNb.id.slice(0, 8)}`
        : commitMsg;
      const nextSha = await putGitHubFile(
        owner,
        repo,
        branch,
        targetPath,
        bodyToSend,
        safeCommitMsg,
        config.token,
        sha,
        fetchImpl
      );
      recordSyncMeta(localNb, targetPath, nextSha, Boolean(e2eePass));
      if (legacyPathToDelete && legacyPathToDelete.path !== targetPath && legacyPathToDelete.sha) {
        const safeMigrateMsg = e2eePass
          ? `sync(inkfolio): migrate encrypted notebook ${localNb.id.slice(0, 8)} to ID filename`
          : `sync(inkfolio): migrate ${localNb.title} to ID filename`;
        await deleteGitHubFile(
          owner,
          repo,
          branch,
          legacyPathToDelete.path,
          legacyPathToDelete.sha,
          safeMigrateMsg,
          config.token,
          fetchImpl
        );
      }
      uploaded++;
      return 'uploaded';
    } catch (err) {
      if (err instanceof GitHubHttpError && isGitHubShaConflictError(err)) {
        // Remote file changed mid-sync; refetch remote and preserve local as a conflict copy
        const latestRaw = await fetchRemoteFileContent(
          owner,
          repo,
          branch,
          { name: targetPath.split('/').pop() ?? targetPath, path: targetPath, sha: '', type: 'file' },
          config.token,
          fetchImpl
        );
        if (latestRaw) {
          const latestParsed = await parseRemoteNotebookPackage(latestRaw, localNb.title, {
            warnOnFailure: true,
          });
          if (latestParsed) {
            const latestHash = computeNotebookContentHash(latestParsed.pkg.notebook);
            if (latestHash === computeNotebookContentHash(localNb)) {
              recordSyncMeta(localNb, targetPath, undefined, latestParsed.encrypted);
              skipped++;
              return 'skipped';
            }
            await preserveConflictAndPullRemote(
              localNb,
              latestParsed.pkg,
              undefined,
              targetPath,
              latestParsed.encrypted
            );
            return 'conflict-pulled';
          }
        }
        warnings.push(`"${localNb.title}": tệp trên GitHub vừa thay đổi (HTTP ${err.status}), hãy đồng bộ lại.`);
        return 'skipped';
      }
      if (err instanceof GitHubHttpError && err.status === 422) {
        warnings.push(
          `"${localNb.title}": GitHub từ chối dữ liệu (HTTP 422${err.apiMessage ? `: ${err.apiMessage}` : ''}).`
        );
        return 'skipped';
      }
      throw err;
    }
  };

  // Helper to delete a local notebook on tombstone while preserving unsynced offline edits as a conflict copy
  const applyRemoteTombstoneToLocal = (localNb: Notebook) => {
    const prevMeta = syncState[localNb.id];
    const localHash = computeNotebookContentHash(localNb);
    if (prevMeta?.hash && localHash !== prevMeta.hash) {
      const conflictCopy = buildConflictCopy(localNb, 'Deleted remotely');
      importedById.set(conflictCopy.id, conflictCopy);
      warnings.push(
        `"${localNb.title}" đã bị xóa trên máy khác nhưng có chỉnh sửa cục bộ chưa đồng bộ — đã giữ lại thành "${conflictCopy.title}".`
      );
    }
    handledLocalIds.add(localNb.id);
    deletedNotebookIds.push(localNb.id);
    delete syncState[localNb.id];
  };

  // Sort remoteEntries so canonical ID-named files are processed BEFORE legacy slug files
  const canonicalNames = new Set(localNotebooks.map((n) => cloudNotebookFileName(n.id)));
  const sortedRemoteEntries = [...remoteEntries].sort((a, b) => {
    const aCanon = canonicalNames.has(a.name) || a.name.startsWith('nb-') ? 0 : 1;
    const bCanon = canonicalNames.has(b.name) || b.name.startsWith('nb-') ? 0 : 1;
    return aCanon - bCanon;
  });

  // 2. Reconcile remote notebooks with local notebooks
  for (const entry of sortedRemoteEntries) {
    // Fast path: if this path belongs to a known local notebook whose remote SHA hasn't changed, skip downloading!
    const mappedId = idByRemotePath.get(entry.path);
    if (mappedId) {
      const prevMeta = syncState[mappedId];
      const shaUnchanged = Boolean(prevMeta?.sha && entry.sha && prevMeta.sha === entry.sha);
      const tombTs = mergedTombstones[mappedId];
      const knownLocal = localById.get(mappedId);
      if (tombTs && shaUnchanged && (!knownLocal || tombTs > knownLocal.updatedAt)) {
        // Safe to delete remote without fetching ONLY because remote SHA is unchanged since last sync
        await deleteGitHubFile(
          owner,
          repo,
          branch,
          entry.path,
          entry.sha,
          `sync(inkfolio): remove deleted notebook ${mappedId}`,
          config.token,
          fetchImpl
        );
        if (knownLocal) {
          applyRemoteTombstoneToLocal(knownLocal);
        } else {
          delete syncState[mappedId];
        }
        continue;
      }
      if (knownLocal && shaUnchanged && !tombTs) {
        handledLocalIds.add(knownLocal.id);
        const localHash = computeNotebookContentHash(knownLocal);
        const encryptionMismatch = Boolean(config.e2eePassphrase?.trim()) && !prevMeta?.encrypted;
        if (localHash === prevMeta.hash && !encryptionMismatch) {
          skipped++;
        } else {
          const canonicalPath = basePath
            ? `${basePath}/${cloudNotebookFileName(knownLocal.id)}`
            : cloudNotebookFileName(knownLocal.id);
          const isLegacy = entry.path !== canonicalPath;
          await uploadWithConflictRecovery(
            knownLocal,
            canonicalPath,
            isLegacy ? undefined : entry.sha,
            `sync(inkfolio): update ${knownLocal.title}`,
            isLegacy ? { path: entry.path, sha: entry.sha } : undefined,
            { remoteEntryForRefs: entry }
          );
        }
        continue;
      }
    }

    const markRemoteFetchFailedHandled = () => {
      if (mappedId) handledLocalIds.add(mappedId);
      for (const localCandidate of localNotebooks) {
        if (cloudNotebookFileName(localCandidate.id) === entry.name) {
          handledLocalIds.add(localCandidate.id);
        }
      }
    };

    const rawText = await fetchRemoteFileContent(owner, repo, branch, entry, config.token, fetchImpl);
    if (!rawText) {
      markRemoteFetchFailedHandled();
      continue;
    }

    const parsedPkg = await parseRemoteNotebookPackage(rawText, entry.name, {
      warnOnFailure: true,
    });
    if (!parsedPkg) {
      markRemoteFetchFailedHandled();
      continue;
    }
    const { pkg, encrypted: remoteEncrypted } = parsedPkg;
    const remoteNb = pkg.notebook;
    const redactCommitTitles = Boolean(config.e2eePassphrase?.trim() || remoteEncrypted);

    // Duplicate legacy slug file when canonical file for the same notebook ID was already processed
    if (handledLocalIds.has(remoteNb.id)) {
      const canonicalPath = basePath
        ? `${basePath}/${cloudNotebookFileName(remoteNb.id)}`
        : cloudNotebookFileName(remoteNb.id);
      if (entry.path !== canonicalPath) {
        const dupMsg = redactCommitTitles
          ? `sync(inkfolio): remove duplicate legacy file for encrypted notebook ${remoteNb.id.slice(0, 8)}`
          : `sync(inkfolio): remove duplicate legacy file for ${remoteNb.title}`;
        await deleteGitHubFile(
          owner,
          repo,
          branch,
          entry.path,
          entry.sha,
          dupMsg,
          config.token,
          fetchImpl
        );
      }
      continue;
    }

    // Check deletion tombstone before importing or reconciling
    const tombTs = mergedTombstones[remoteNb.id];
    if (tombTs && tombTs > remoteNb.updatedAt) {
      const delMsg = redactCommitTitles
        ? `sync(inkfolio): remove deleted encrypted notebook ${remoteNb.id.slice(0, 8)}`
        : `sync(inkfolio): remove deleted notebook ${remoteNb.title}`;
      await deleteGitHubFile(
        owner,
        repo,
        branch,
        entry.path,
        entry.sha,
        delMsg,
        config.token,
        fetchImpl
      );
      const localDel = localById.get(remoteNb.id);
      if (localDel && tombTs > localDel.updatedAt) {
        applyRemoteTombstoneToLocal(localDel);
      } else {
        delete syncState[remoteNb.id];
      }
      continue;
    }

    const localNb = localById.get(remoteNb.id);

    if (!localNb) {
      const { notebook: restored, hasMissingAssets } = await restoreAnyPackage(pkg);
      importedById.set(restored.id, restored);
      handledLocalIds.add(restored.id);
      if (!hasMissingAssets) {
        recordSyncMeta(restored, entry.path, entry.sha, remoteEncrypted);
      }
      downloaded++;
      continue;
    }

    handledLocalIds.add(localNb.id);

    const localHash = computeNotebookContentHash(localNb);
    const remoteHash = computeNotebookContentHash(remoteNb);
    const baseMeta = syncState[localNb.id];
    const baseHash = baseMeta?.hash;

    if (localHash === remoteHash) {
      const encryptionMismatch = Boolean(config.e2eePassphrase?.trim()) && !remoteEncrypted;
      if (encryptionMismatch) {
        const canonicalPath = basePath
          ? `${basePath}/${cloudNotebookFileName(localNb.id)}`
          : cloudNotebookFileName(localNb.id);
        const isLegacy = entry.path !== canonicalPath;
        const preservedRefs =
          pkg.format === 'inkfolio-v2' && pkg.assetRefs.length > 0
            ? new Map(pkg.assetRefs.map((r) => [r.id, r]))
            : undefined;
        await uploadWithConflictRecovery(
          localNb,
          canonicalPath,
          isLegacy ? undefined : entry.sha,
          `sync(inkfolio): encrypt ${localNb.id.slice(0, 8)}`,
          isLegacy ? { path: entry.path, sha: entry.sha } : undefined,
          { preservedRefs }
        );
        continue;
      }
      let hasMissingAssets = false;
      if (pkg.format === 'inkfolio-v2' && pkg.assetRefs.length > 0) {
        const res = await restoreAnyPackage(pkg);
        hasMissingAssets = res.hasMissingAssets;
      }
      if (!hasMissingAssets) {
        recordSyncMeta(localNb, entry.path, entry.sha, remoteEncrypted);
      } else {
        delete syncState[localNb.id];
      }
      skipped++;
      continue;
    }

    if (baseHash) {
      const localChanged = localHash !== baseHash;
      const remoteChanged = remoteHash !== baseHash;
      if (!localChanged && remoteChanged) {
        const { notebook: restored, hasMissingAssets } = await restoreAnyPackage(pkg);
        importedById.set(restored.id, restored);
        if (!hasMissingAssets) {
          recordSyncMeta(restored, entry.path, entry.sha, remoteEncrypted);
        } else {
          delete syncState[restored.id];
        }
        downloaded++;
      } else if (localChanged && !remoteChanged) {
        const canonicalPath = basePath
          ? `${basePath}/${cloudNotebookFileName(localNb.id)}`
          : cloudNotebookFileName(localNb.id);
        const isLegacy = entry.path !== canonicalPath;
        const preservedRefs =
          pkg.format === 'inkfolio-v2' && pkg.assetRefs.length > 0
            ? new Map(pkg.assetRefs.map((r) => [r.id, r]))
            : undefined;
        await uploadWithConflictRecovery(
          localNb,
          canonicalPath,
          isLegacy ? undefined : entry.sha,
          `sync(inkfolio): update ${localNb.title}`,
          isLegacy ? { path: entry.path, sha: entry.sha } : undefined,
          { preservedRefs }
        );
      } else {
        // Attempt 3-way page-level auto-merge when both sides diverged on disjoint pages
        if (baseMeta?.pageHashes) {
          const preRestored = await restoreAnyPackage(pkg);
          const mergeRes = mergeNotebookPagesThreeWay(
            localNb,
            preRestored.notebook,
            baseMeta.pageHashes,
            baseMeta.metaHash,
            baseMeta.pageOrder
          );
          if (mergeRes.canAutoMerge && !preRestored.hasMissingAssets) {
            const canonicalPath = basePath
              ? `${basePath}/${cloudNotebookFileName(localNb.id)}`
              : cloudNotebookFileName(localNb.id);
            const isLegacy = entry.path !== canonicalPath;
            const preservedRefs =
              pkg.format === 'inkfolio-v2' && pkg.assetRefs.length > 0
                ? new Map(pkg.assetRefs.map((r) => [r.id, r]))
                : undefined;
            const outcome = await uploadWithConflictRecovery(
              mergeRes.merged,
              canonicalPath,
              isLegacy ? undefined : entry.sha,
              `sync(inkfolio): merge ${mergeRes.merged.title}`,
              isLegacy ? { path: entry.path, sha: entry.sha } : undefined,
              { preservedRefs }
            );
            if (outcome === 'uploaded') {
              importedById.set(mergeRes.merged.id, mergeRes.merged);
              downloaded++;
            }
            continue;
          }
          await preserveConflictAndPullRemote(
            localNb,
            pkg,
            entry.sha,
            entry.path,
            remoteEncrypted,
            preRestored
          );
          continue;
        }
        // Both sides diverged on the same page or metadata — never silently overwrite
        await preserveConflictAndPullRemote(localNb, pkg, entry.sha, entry.path, remoteEncrypted);
      }
      continue;
    }

    // No baseline hash yet (first sync on this device) and content differs: always preserve conflict copy
    await preserveConflictAndPullRemote(localNb, pkg, entry.sha, entry.path, remoteEncrypted);
  }

  // 3. Upload local notebooks that do not exist remotely yet (respecting tombstones)
  for (const nb of localNotebooks) {
    if (handledLocalIds.has(nb.id)) continue;
    const tombTs = mergedTombstones[nb.id];
    if (tombTs && tombTs > nb.updatedAt) {
      applyRemoteTombstoneToLocal(nb);
      continue;
    }
    const fileName = cloudNotebookFileName(nb.id);
    const targetPath = basePath ? `${basePath}/${fileName}` : fileName;
    await uploadWithConflictRecovery(nb, targetPath, undefined, `sync(inkfolio): add ${nb.title}`);
  }

  saveGitHubSyncState(scopeKey, syncState);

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
