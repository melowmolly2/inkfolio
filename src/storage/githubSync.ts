import type { Notebook } from '../types/note';
import {
  buildConflictCopy,
  cloudNotebookFileName,
  computeNotebookContentHash,
  restoreSerializedPackage,
  serializeNotebookPackage,
  type SerializedNotebookPackage,
} from './localSync';

export interface GitHubSyncConfig {
  repo: string; // "owner/repo" or full GitHub URL
  branch: string;
  basePath: string;
  token: string;
  rememberToken: boolean;
}

export interface GitHubSyncResult {
  uploaded: number;
  downloaded: number;
  skipped: number;
  syncedAt: number;
  importedNotebooks: Notebook[];
  warnings: string[];
}

export const GITHUB_CONFIG_STORAGE_KEY = 'inkfolio:github:config';
const GITHUB_SYNC_STATE_KEY = 'inkfolio:github:syncState:v2';

interface GitHubNotebookSyncMeta {
  hash: string;
  sha?: string;
  path?: string;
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

function collectSkippedAssetWarnings(nbTitle: string, pkg: SerializedNotebookPackage): string[] {
  if (!pkg.skippedAssets || pkg.skippedAssets.length === 0) return [];
  return pkg.skippedAssets.map((a) => {
    const mb = (a.sizeBytes / (1024 * 1024)).toFixed(1);
    return `"${nbTitle}": bỏ qua tệp "${a.name}" (${mb} MB > 18 MB).`;
  });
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
    const msg = err.apiMessage.toLowerCase();
    return msg.includes('sha') || msg.includes('does not match') || msg.includes('conflict');
  }
  return false;
}

const DEFAULT_GITHUB_CONFIG: GitHubSyncConfig = {
  repo: '',
  branch: 'main',
  basePath: 'inkfolio',
  token: '',
  rememberToken: false,
};

const GITHUB_API_BASE = 'https://api.github.com';

export function loadGitHubConfig(): GitHubSyncConfig {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_GITHUB_CONFIG };
    const raw = localStorage.getItem(GITHUB_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_GITHUB_CONFIG };
    const parsed = JSON.parse(raw) as Partial<GitHubSyncConfig>;
    return {
      repo: typeof parsed.repo === 'string' ? parsed.repo : '',
      branch: typeof parsed.branch === 'string' && parsed.branch.trim() ? parsed.branch.trim() : 'main',
      basePath: typeof parsed.basePath === 'string' ? parsed.basePath : 'inkfolio',
      token: parsed.rememberToken && typeof parsed.token === 'string' ? parsed.token : '',
      rememberToken: Boolean(parsed.rememberToken),
    };
  } catch {
    return { ...DEFAULT_GITHUB_CONFIG };
  }
}

export function saveGitHubConfig(config: GitHubSyncConfig): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const toPersist: GitHubSyncConfig = {
      ...config,
      token: config.rememberToken ? config.token : '',
    };
    localStorage.setItem(GITHUB_CONFIG_STORAGE_KEY, JSON.stringify(toPersist));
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

  let remoteEntries: GitHubContentEntry[] = [];
  if (listRes.status === 404) {
    // Folder or branch does not exist yet — start with empty remote list
    remoteEntries = [];
  } else if (!listRes.ok) {
    throw new Error(`Không thể đọc danh sách file trên GitHub (${listRes.status} ${listRes.statusText}).`);
  } else {
    const json = (await listRes.json()) as unknown;
    if (Array.isArray(json)) {
      remoteEntries = (json as GitHubContentEntry[]).filter(
        (item) => item.type === 'file' && item.name.toLowerCase().endsWith('.inkfolio.json')
      );
    }
  }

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
  const warnings: string[] = [];
  let uploaded = 0;
  let downloaded = 0;
  let skipped = 0;

  const preserveConflictAndPullRemote = async (
    localNb: Notebook,
    remotePkg: SerializedNotebookPackage,
    remoteSha: string | undefined,
    remotePath: string
  ) => {
    const conflictCopy = buildConflictCopy(localNb, 'GitHub conflict');
    importedById.set(conflictCopy.id, conflictCopy);
    const restored = await restoreSerializedPackage(remotePkg, { persistNotebook: false });
    importedById.set(restored.id, restored);
    syncState[restored.id] = {
      hash: computeNotebookContentHash(restored),
      ...(remoteSha ? { sha: remoteSha } : {}),
      path: remotePath,
    };
    downloaded++;
    warnings.push(`Xung đột trên "${localNb.title}" — đã giữ bản sao cục bộ và tải bản GitHub.`);
  };

  const uploadWithConflictRecovery = async (
    localNb: Notebook,
    targetPath: string,
    sha: string | undefined,
    commitMsg: string
  ) => {
    const serialized = await serializeNotebookPackage(localNb);
    warnings.push(...collectSkippedAssetWarnings(localNb.title, serialized));
    try {
      const nextSha = await putGitHubFile(
        owner,
        repo,
        branch,
        targetPath,
        JSON.stringify(serialized),
        commitMsg,
        config.token,
        sha,
        fetchImpl
      );
      syncState[localNb.id] = {
        hash: computeNotebookContentHash(localNb),
        ...(nextSha ?? sha ? { sha: nextSha ?? sha } : {}),
        path: targetPath,
      };
      uploaded++;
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
          try {
            const latestPkg = JSON.parse(latestRaw) as SerializedNotebookPackage;
            if (latestPkg.format === 'inkfolio-v1' && latestPkg.notebook) {
              const latestHash = computeNotebookContentHash(latestPkg.notebook);
              if (latestHash === computeNotebookContentHash(localNb)) {
                syncState[localNb.id] = { hash: latestHash, path: targetPath };
                skipped++;
                return;
              }
              await preserveConflictAndPullRemote(localNb, latestPkg, undefined, targetPath);
              return;
            }
          } catch {
            // Fall through to warning
          }
        }
        warnings.push(`"${localNb.title}": tệp trên GitHub vừa thay đổi (HTTP ${err.status}), hãy đồng bộ lại.`);
        return;
      }
      if (err instanceof GitHubHttpError && err.status === 422) {
        warnings.push(
          `"${localNb.title}": GitHub từ chối dữ liệu (HTTP 422${err.apiMessage ? `: ${err.apiMessage}` : ''}).`
        );
        return;
      }
      throw err;
    }
  };

  // 2. Reconcile remote notebooks with local notebooks
  for (const entry of remoteEntries) {
    // Fast path: if this path belongs to a known local notebook whose remote SHA hasn't changed, skip downloading!
    const mappedId = idByRemotePath.get(entry.path);
    if (mappedId) {
      const knownLocal = localById.get(mappedId);
      const prevMeta = syncState[mappedId];
      if (knownLocal && prevMeta?.sha && entry.sha && prevMeta.sha === entry.sha) {
        handledLocalIds.add(knownLocal.id);
        const localHash = computeNotebookContentHash(knownLocal);
        if (localHash === prevMeta.hash) {
          skipped++;
        } else {
          await uploadWithConflictRecovery(
            knownLocal,
            entry.path,
            entry.sha,
            `sync(inkfolio): update ${knownLocal.title}`
          );
        }
        continue;
      }
    }

    const rawText = await fetchRemoteFileContent(owner, repo, branch, entry, config.token, fetchImpl);
    if (!rawText) continue;

    let pkg: SerializedNotebookPackage;
    try {
      pkg = JSON.parse(rawText) as SerializedNotebookPackage;
    } catch {
      continue;
    }
    if (pkg.format !== 'inkfolio-v1' || !pkg.notebook || typeof pkg.notebook.id !== 'string') {
      continue;
    }

    const remoteNb = pkg.notebook;
    const localNb = localById.get(remoteNb.id);

    if (!localNb) {
      const restored = await restoreSerializedPackage(pkg, { persistNotebook: false });
      importedById.set(restored.id, restored);
      syncState[restored.id] = {
        hash: computeNotebookContentHash(restored),
        sha: entry.sha,
        path: entry.path,
      };
      downloaded++;
      continue;
    }

    handledLocalIds.add(localNb.id);

    const localHash = computeNotebookContentHash(localNb);
    const remoteHash = computeNotebookContentHash(remoteNb);
    const baseHash = syncState[localNb.id]?.hash;

    if (localHash === remoteHash) {
      syncState[localNb.id] = { hash: localHash, sha: entry.sha, path: entry.path };
      skipped++;
      continue;
    }

    if (baseHash) {
      const localChanged = localHash !== baseHash;
      const remoteChanged = remoteHash !== baseHash;
      if (!localChanged && remoteChanged) {
        const restored = await restoreSerializedPackage(pkg, { persistNotebook: false });
        importedById.set(restored.id, restored);
        syncState[restored.id] = { hash: remoteHash, sha: entry.sha, path: entry.path };
        downloaded++;
      } else if (localChanged && !remoteChanged) {
        await uploadWithConflictRecovery(
          localNb,
          entry.path,
          entry.sha,
          `sync(inkfolio): update ${localNb.title}`
        );
      } else {
        // Both sides diverged since last sync — never silently overwrite
        await preserveConflictAndPullRemote(localNb, pkg, entry.sha, entry.path);
      }
      continue;
    }

    // No baseline hash yet (first sync on this device) and content differs: always preserve conflict copy
    await preserveConflictAndPullRemote(localNb, pkg, entry.sha, entry.path);
  }

  // 3. Upload local notebooks that do not exist remotely yet (stable ID-based filename)
  for (const nb of localNotebooks) {
    if (handledLocalIds.has(nb.id)) continue;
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
    warnings,
  };
}
