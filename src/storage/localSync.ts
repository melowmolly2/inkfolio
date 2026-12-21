import { buildPageSvgString } from '../engine/export';
import { getFolderPathLabel, getFolderPathSegments } from '../engine/folders';
import { saveExportedBlob, type SaveFileResult } from '../engine/saveFile';
import type { AssetRecord, Folder, Notebook } from '../types/note';
import { getAsset, saveAsset, saveNotebook } from './db';

export interface SerializedAsset {
  id: string;
  mimeType: string;
  name: string;
  base64: string;
  createdAt: number;
}

export interface SkippedAssetInfo {
  id: string;
  name: string;
  sizeBytes: number;
  reason: 'too_large';
}

export interface SerializedNotebookPackage {
  format: 'inkfolio-v1';
  exportedAt: number;
  notebook: Notebook;
  assets: SerializedAsset[];
  skippedAssets?: SkippedAssetInfo[];
}

export interface ExternalAssetRef {
  id: string;
  sha256: string;
  mimeType: string;
  name: string;
  sizeBytes: number;
  createdAt: number;
  ext: string;
  remotePath: string; // e.g. "assets/<sha256>.pdf"
}

export interface SerializedNotebookPackageV2 {
  format: 'inkfolio-v2';
  exportedAt: number;
  notebook: Notebook;
  assetRefs: ExternalAssetRef[];
}

export type AnySerializedNotebookPackage = SerializedNotebookPackage | SerializedNotebookPackageV2;

export type TombstoneMap = Record<string, number>;

export const MAX_SYNC_ASSET_BYTES = 18 * 1024 * 1024;
const TOMBSTONES_STORAGE_KEY = 'inkfolio:sync:tombstones';
const TOMBSTONE_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days

export function loadLocalTombstones(): TombstoneMap {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(TOMBSTONES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: TombstoneMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveLocalTombstones(map: TombstoneMap): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(TOMBSTONES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function recordNotebookTombstone(notebookId: string, deletedAt = Date.now()): void {
  const map = loadLocalTombstones();
  map[notebookId] = Math.max(map[notebookId] ?? 0, deletedAt);
  saveLocalTombstones(map);
}

export function clearNotebookTombstone(notebookId: string): void {
  const map = loadLocalTombstones();
  if (notebookId in map) {
    delete map[notebookId];
    saveLocalTombstones(map);
  }
}

export function mergeTombstones(local: TombstoneMap, remote: TombstoneMap, now = Date.now()): TombstoneMap {
  const merged: TombstoneMap = {};
  const cutoff = now - TOMBSTONE_TTL_MS;
  for (const [id, ts] of Object.entries(local)) {
    if (typeof ts === 'number' && Number.isFinite(ts) && ts >= cutoff) {
      merged[id] = Math.max(merged[id] ?? 0, ts);
    }
  }
  for (const [id, ts] of Object.entries(remote)) {
    if (typeof ts === 'number' && Number.isFinite(ts) && ts >= cutoff) {
      merged[id] = Math.max(merged[id] ?? 0, ts);
    }
  }
  return merged;
}

function slugify(input: string): string {
  return (
    input
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'so-tay'
  );
}

export function notebookBaseName(nb: Notebook): string {
  return `${slugify(nb.title)}-${nb.id.slice(0, 6)}`;
}

/** Stable ID-based filename for cloud sync (WebDAV / GitHub) so renaming a notebook never creates duplicate remote files. */
export function cloudNotebookFileName(notebookId: string): string {
  const safeId = notebookId.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'notebook';
  return `${safeId}.inkfolio.json`;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = result.indexOf(',');
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () => reject(reader.error ?? new Error('Không thể đọc dữ liệu đính kèm'));
      reader.readAsDataURL(blob);
    });
  }
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunks: string[] = [];
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(''));
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const cleaned = base64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function assetExtensionFromMime(mimeType: string, name?: string): string {
  const mime = mimeType.toLowerCase().split(';')[0].trim();
  const map: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
    'audio/webm': 'webm',
    'audio/ogg': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
    'audio/mp4': 'm4a',
  };
  if (map[mime]) return map[mime];
  if (name) {
    const dot = name.lastIndexOf('.');
    if (dot > 0 && dot < name.length - 1) {
      const ext = name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (ext.length >= 2 && ext.length <= 6) return ext;
    }
  }
  return 'bin';
}

export async function computeBlobSha256(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function serializeNotebookPackageV2(notebook: Notebook): Promise<{
  pkg: SerializedNotebookPackageV2;
  blobs: Map<string, Blob>;
}> {
  const assetIds = new Set<string>();
  for (const page of notebook.pages) {
    if (page.pdfAssetId) assetIds.add(page.pdfAssetId);
    for (const img of page.imageBlocks) {
      assetIds.add(img.assetId);
    }
    if (page.audioRecordings) {
      for (const rec of page.audioRecordings) {
        assetIds.add(rec.assetId);
      }
    }
  }

  const assetRefs: ExternalAssetRef[] = [];
  const blobs = new Map<string, Blob>();
  for (const id of assetIds) {
    const record = await getAsset(id);
    if (!record) continue;
    const sha256 = await computeBlobSha256(record.blob);
    const ext = assetExtensionFromMime(record.mimeType, record.name);
    const remotePath = `assets/${sha256}.${ext}`;
    assetRefs.push({
      id: record.id,
      sha256,
      mimeType: record.mimeType,
      name: record.name || `${sha256.slice(0, 12)}.${ext}`,
      sizeBytes: record.blob.size,
      createdAt: record.createdAt,
      ext,
      remotePath,
    });
    if (!blobs.has(remotePath)) {
      blobs.set(remotePath, record.blob);
    }
  }

  return {
    pkg: {
      format: 'inkfolio-v2',
      exportedAt: Date.now(),
      notebook,
      assetRefs,
    },
    blobs,
  };
}

export async function restoreSerializedPackageV2(
  pkg: SerializedNotebookPackageV2,
  fetchAssetBlob: (ref: ExternalAssetRef) => Promise<Blob | null>,
  opts?: { persistNotebook?: boolean }
): Promise<{ notebook: Notebook; missingAssets: ExternalAssetRef[] }> {
  if (pkg.format !== 'inkfolio-v2' || !pkg.notebook) {
    throw new Error('Định dạng tệp InkFolio v2 không hợp lệ.');
  }
  const missingAssets: ExternalAssetRef[] = [];
  for (const ref of pkg.assetRefs ?? []) {
    const existing = await getAsset(ref.id);
    if (existing) continue;
    const blob = await fetchAssetBlob(ref);
    if (!blob) {
      missingAssets.push(ref);
      continue;
    }
    await saveAsset({
      id: ref.id,
      mimeType: ref.mimeType,
      name: ref.name,
      blob,
      createdAt: ref.createdAt,
    });
  }
  if (opts?.persistNotebook !== false) {
    await saveNotebook(pkg.notebook);
  }
  return { notebook: pkg.notebook, missingAssets };
}

export async function serializeNotebookPackage(notebook: Notebook): Promise<SerializedNotebookPackage> {
  const assetIds = new Set<string>();
  for (const page of notebook.pages) {
    if (page.pdfAssetId) assetIds.add(page.pdfAssetId);
    for (const img of page.imageBlocks) {
      assetIds.add(img.assetId);
    }
    if (page.audioRecordings) {
      for (const rec of page.audioRecordings) {
        assetIds.add(rec.assetId);
      }
    }
  }

  const assets: SerializedAsset[] = [];
  const skippedAssets: SkippedAssetInfo[] = [];
  for (const id of assetIds) {
    const record = await getAsset(id);
    if (!record) continue;
    // Keep reasonable size limit (~18MB per asset) and report skipped files instead of failing silently
    if (record.blob.size > MAX_SYNC_ASSET_BYTES) {
      skippedAssets.push({
        id: record.id,
        name: record.name || record.id,
        sizeBytes: record.blob.size,
        reason: 'too_large',
      });
      continue;
    }
    assets.push({
      id: record.id,
      mimeType: record.mimeType,
      name: record.name,
      base64: await blobToBase64(record.blob),
      createdAt: record.createdAt,
    });
  }

  return {
    format: 'inkfolio-v1',
    exportedAt: Date.now(),
    notebook,
    assets,
    ...(skippedAssets.length > 0 ? { skippedAssets } : {}),
  };
}

function escapeYamlDoubleQuoted(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ');
}

export function notebookToObsidianMarkdown(
  notebook: Notebook,
  opts: { includeSvgEmbeds?: boolean; folderPath?: string } = {}
): string {
  const { includeSvgEmbeds = true, folderPath } = opts;
  const base = notebookBaseName(notebook);
  const tagsYaml =
    notebook.tags.length > 0
      ? `[${notebook.tags.map((t) => `"${escapeYamlDoubleQuoted(t)}"`).join(', ')}]`
      : '[]';
  const lines: string[] = [
    '---',
    `title: "${escapeYamlDoubleQuoted(notebook.title)}"`,
    ...(folderPath ? [`folder: "${escapeYamlDoubleQuoted(folderPath)}"`] : []),
    `tags: ${tagsYaml}`,
    `updated: ${new Date(notebook.updatedAt).toISOString()}`,
    `pages: ${notebook.pages.length}`,
    '---',
    '',
    `# ${notebook.title}`,
    '',
  ];

  notebook.pages.forEach((page, idx) => {
    const heading = page.bookmarkTitle
      ? `## Trang ${idx + 1} — ${page.bookmarkTitle}`
      : `## Trang ${idx + 1}`;
    lines.push(heading);
    lines.push('');
    const hasVisualContent = page.strokes.length > 0 || page.imageBlocks.length > 0;
    if (includeSvgEmbeds && hasVisualContent) {
      lines.push(`![[attachments/${base}-p${idx + 1}.svg]]`);
      lines.push('');
    }
    if (page.textBlocks.length > 0) {
      const sorted = [...page.textBlocks].sort((a, b) => a.y - b.y || a.x - b.x);
      for (const block of sorted) {
        lines.push(block.content.trim());
        lines.push('');
      }
    } else {
      lines.push(`_(Trang viết tay — ${page.strokes.length} nét vẽ)_`);
      lines.push('');
    }
  });

  return lines.join('\n');
}

export async function buildObsidianSvgAttachments(
  notebook: Notebook
): Promise<{ name: string; content: string }[]> {
  const base = notebookBaseName(notebook);
  const attachments: { name: string; content: string }[] = [];
  for (let idx = 0; idx < notebook.pages.length; idx++) {
    const page = notebook.pages[idx];
    if (page.strokes.length === 0 && page.imageBlocks.length === 0) continue;
    try {
      const svg = await buildPageSvgString(page, 'light', {
        includePdfBg: false,
        includeImages: true,
      });
      attachments.push({
        name: `${base}-p${idx + 1}.svg`,
        content: svg,
      });
    } catch {
      // Skip page if SVG generation fails
    }
  }
  return attachments;
}

function fnv1aUpdate(hash: number, str: string): number {
  let h = hash;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic content fingerprint covering additions, deletions, stroke moves/edits, and text/image changes. */
export function computeNotebookContentHash(notebook: Notebook): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const feed = (part: string) => {
    h1 = fnv1aUpdate(h1, part);
    h2 = fnv1aUpdate(h2, `${part.length}:${part}`);
  };

  feed(`t:${notebook.title}|f:${notebook.folderId ?? ''}|g:${notebook.tags.join(',')}|pc:${notebook.pages.length}`);
  for (const p of notebook.pages) {
    feed(
      `|p:${p.id}:${p.template}:${p.pdfAssetId ?? ''}:${p.pdfPageIndex ?? ''}:${p.bookmarkTitle ?? ''}:${p.strokes.length}:${p.textBlocks.length}:${p.imageBlocks.length}:${p.audioRecordings?.length ?? 0}`
    );
    for (const s of p.strokes) {
      const pts = s.points;
      const first = pts[0];
      const mid = pts[pts.length >> 1];
      const last = pts[pts.length - 1];
      const shapeKey = s.shape ? JSON.stringify(s.shape) : '';
      feed(
        `|s:${s.id}:${s.tool}:${s.color}:${s.size}:${s.opacity}:${pts.length}:${Math.round(s.bbox.minX * 10)},${Math.round(s.bbox.minY * 10)},${Math.round(s.bbox.maxX * 10)},${Math.round(s.bbox.maxY * 10)}:${first ? `${Math.round(first.x * 10)},${Math.round(first.y * 10)}` : ''}:${mid ? `${Math.round(mid.x * 10)},${Math.round(mid.y * 10)}` : ''}:${last ? `${Math.round(last.x * 10)},${Math.round(last.y * 10)}` : ''}:${shapeKey}`
      );
    }
    for (const t of p.textBlocks) {
      feed(`|tb:${t.id}:${Math.round(t.x)},${Math.round(t.y)},${Math.round(t.width)},${Math.round(t.height)}:${t.fontSize}:${t.color}:${t.content}`);
    }
    for (const img of p.imageBlocks) {
      feed(`|ib:${img.id}:${img.assetId}:${Math.round(img.x)},${Math.round(img.y)},${Math.round(img.width)},${Math.round(img.height)}:${img.rotation ?? 0}`);
    }
    if (p.audioRecordings) {
      for (const rec of p.audioRecordings) {
        feed(`|ar:${rec.id}:${rec.assetId}:${rec.durationMs}`);
      }
    }
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function hasDivergedNotebookContent(local: Notebook, incoming: Notebook): boolean {
  return computeNotebookContentHash(local) !== computeNotebookContentHash(incoming);
}

export function buildConflictCopy(local: Notebook, label?: string): Notebook {
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const suffix = label ? `${label} ${stamp}` : `Conflict ${stamp}`;
  return {
    ...local,
    id: `nb-conflict-${crypto.randomUUID()}`,
    title: `${local.title} (${suffix})`,
    updatedAt: Date.now(),
  };
}

export function isDirectoryPickerSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export async function pickSyncFolder(): Promise<FileSystemDirectoryHandle> {
  const picker = (window as unknown as {
    showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  }).showDirectoryPicker;
  return picker({ mode: 'readwrite' });
}

export async function syncNotebookToFolder(
  dirHandle: FileSystemDirectoryHandle,
  notebook: Notebook,
  folders: Folder[] = []
): Promise<void> {
  const base = notebookBaseName(notebook);
  const idSuffix = notebook.id.slice(0, 6);
  const pkg = await serializeNotebookPackage(notebook);
  const folderSegments = getFolderPathSegments(notebook.folderId, folders);
  const folderPath = getFolderPathLabel(notebook.folderId, folders);

  let targetDir = dirHandle;
  for (const seg of folderSegments) {
    try {
      targetDir = await targetDir.getDirectoryHandle(seg, { create: true });
    } catch {
      targetDir = dirHandle;
      break;
    }
  }

  const jsonName = `${base}.inkfolio.json`;
  const mdName = `${base}.md`;

  const jsonHandle = await targetDir.getFileHandle(jsonName, { create: true });
  const jsonWritable = await jsonHandle.createWritable();
  await jsonWritable.write(JSON.stringify(pkg, null, 2));
  await jsonWritable.close();

  const mdHandle = await targetDir.getFileHandle(mdName, { create: true });
  const mdWritable = await mdHandle.createWritable();
  await mdWritable.write(
    notebookToObsidianMarkdown(notebook, { includeSvgEmbeds: true, folderPath })
  );
  await mdWritable.close();

  const svgAttachments = await buildObsidianSvgAttachments(notebook);
  if (svgAttachments.length > 0) {
    try {
      const attDir = await dirHandle.getDirectoryHandle('attachments', { create: true });
      for (const att of svgAttachments) {
        const svgHandle = await attDir.getFileHandle(att.name, { create: true });
        const svgWritable = await svgHandle.createWritable();
        await svgWritable.write(att.content);
        await svgWritable.close();
      }
    } catch {
      // Directory creation unsupported in this browser handle
    }
  }

  // Recursively remove stale renamed or moved copies for the same notebook ID suffix
  if (idSuffix) {
    const targetPathKey = folderSegments.join('/');
    const cleanupStaleRecursive = async (
      currentDir: FileSystemDirectoryHandle,
      pathPrefix: string[],
      depth: number
    ) => {
      if (depth > 8) return;
      try {
        const entries = (currentDir as unknown as {
          values: () => AsyncIterable<FileSystemHandle>;
        }).values();
        const curPathKey = pathPrefix.join('/');
        const staleNames: string[] = [];
        for await (const entry of entries) {
          if (entry.kind === 'directory') {
            if (entry.name === 'attachments' || entry.name.startsWith('.')) continue;
            await cleanupStaleRecursive(
              entry as FileSystemDirectoryHandle,
              [...pathPrefix, entry.name],
              depth + 1
            );
            continue;
          }
          if (entry.kind !== 'file') continue;
          const isSameDir = curPathKey === targetPathKey;
          if (
            (entry.name.endsWith(`-${idSuffix}.inkfolio.json`) &&
              (!isSameDir || entry.name !== jsonName)) ||
            (entry.name.endsWith(`-${idSuffix}.md`) && (!isSameDir || entry.name !== mdName))
          ) {
            staleNames.push(entry.name);
          }
        }
        for (const stale of staleNames) {
          await currentDir.removeEntry(stale).catch(() => {});
        }
      } catch {
        // Directory iteration or removal unsupported
      }
    };
    await cleanupStaleRecursive(dirHandle, [], 0);
  }
}

export async function restoreSerializedPackage(
  pkg: SerializedNotebookPackage,
  opts?: { persistNotebook?: boolean }
): Promise<Notebook> {
  if (pkg.format !== 'inkfolio-v1' || !pkg.notebook) {
    throw new Error('Định dạng tệp InkFolio không hợp lệ.');
  }
  for (const a of pkg.assets ?? []) {
    const record: AssetRecord = {
      id: a.id,
      mimeType: a.mimeType,
      name: a.name,
      blob: base64ToBlob(a.base64, a.mimeType),
      createdAt: a.createdAt,
    };
    await saveAsset(record);
  }
  if (opts?.persistNotebook !== false) {
    await saveNotebook(pkg.notebook);
  }
  return pkg.notebook;
}

export async function importNotebooksFromFolder(
  dirHandle: FileSystemDirectoryHandle,
  existingMap: Map<string, Notebook>
): Promise<Notebook[]> {
  const imported: Notebook[] = [];

  const scanDir = async (currentDir: FileSystemDirectoryHandle, depth: number) => {
    if (depth > 8) return;
    const entries = (currentDir as unknown as {
      values: () => AsyncIterable<FileSystemHandle>;
    }).values();

    for await (const entry of entries) {
      if (entry.kind === 'directory') {
        if (entry.name === 'attachments' || entry.name.startsWith('.')) continue;
        await scanDir(entry as FileSystemDirectoryHandle, depth + 1);
        continue;
      }
      if (entry.kind !== 'file' || !entry.name.endsWith('.inkfolio.json')) continue;
      const fileHandle = entry as FileSystemFileHandle;
      const file = await fileHandle.getFile();
      const raw = await file.text();
      const pkg = JSON.parse(raw) as SerializedNotebookPackage;
      if (pkg.format !== 'inkfolio-v1' || !pkg.notebook) continue;

      const current = existingMap.get(pkg.notebook.id);
      if (!current || pkg.notebook.updatedAt > current.updatedAt) {
        if (current && hasDivergedNotebookContent(current, pkg.notebook)) {
          const conflictCopy = buildConflictCopy(current);
          await saveNotebook(conflictCopy);
          imported.push(conflictCopy);
        }
        const nb = await restoreSerializedPackage(pkg);
        imported.push(nb);
      }
    }
  };

  await scanDir(dirHandle, 0);
  return imported;
}

export async function exportNotebookBackupJSON(notebook: Notebook): Promise<SaveFileResult> {
  const pkg = await serializeNotebookPackage(notebook);
  const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
  return saveExportedBlob(blob, `${notebookBaseName(notebook)}.inkfolio.json`);
}

export async function importNotebookBackupJSON(file: File): Promise<Notebook> {
  const raw = await file.text();
  const pkg = JSON.parse(raw) as SerializedNotebookPackage;
  return restoreSerializedPackage(pkg);
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function getLocalServerSyncStatus(): Promise<{
  available: boolean;
  syncDir: string | null;
}> {
  if (isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const syncDir = await invoke<string | null>('get_sync_dir');
      return { available: true, syncDir: syncDir ?? null };
    } catch {
      return { available: true, syncDir: null };
    }
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { available: false, syncDir: null };
  }

  try {
    const res = await fetch('/api/local-sync/status', { cache: 'no-store' });
    if (!res.ok) return { available: false, syncDir: null };
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return { available: false, syncDir: null };
    const data = (await res.json()) as { available?: boolean; syncDir?: string | null };
    return {
      available: Boolean(data?.available),
      syncDir: typeof data?.syncDir === 'string' ? data.syncDir : null,
    };
  } catch {
    return { available: false, syncDir: null };
  }
}

export async function pickFolderViaLocalServer(): Promise<{
  ok: boolean;
  cancelled?: boolean;
  syncDir: string | null;
}> {
  if (isTauriRuntime()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const { invoke } = await import('@tauri-apps/api/core');
    const selected = await open({
      directory: true,
      multiple: false,
      title: 'Chọn thư mục đồng bộ InkFolio (OneDrive, Obsidian...)',
    });
    if (!selected || typeof selected !== 'string') {
      const current = await invoke<string | null>('get_sync_dir');
      return { ok: false, cancelled: true, syncDir: current ?? null };
    }
    const saved = await invoke<string | null>('set_sync_dir', { syncDir: selected });
    return { ok: true, syncDir: saved ?? selected };
  }

  const res = await fetch('/api/local-sync/pick-folder', {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error('Không thể mở hộp thoại chọn thư mục');
  }
  return (await res.json()) as { ok: boolean; cancelled?: boolean; syncDir: string | null };
}

export async function syncNotebookViaLocalServer(
  notebook: Notebook,
  folders: Folder[] = []
): Promise<void> {
  const pkg = await serializeNotebookPackage(notebook);
  const baseName = notebookBaseName(notebook);
  const jsonContent = JSON.stringify(pkg, null, 2);
  const svgAttachments = await buildObsidianSvgAttachments(notebook);
  const folderSegments = getFolderPathSegments(notebook.folderId, folders);
  const folderPath = getFolderPathLabel(notebook.folderId, folders);
  const mdContent = notebookToObsidianMarkdown(notebook, {
    includeSvgEmbeds: svgAttachments.length > 0,
    folderPath,
  });

  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('sync_notebook_files', {
      baseName,
      jsonContent,
      mdContent,
      svgAttachments,
      folderSegments,
    });
    return;
  }

  const res = await fetch('/api/local-sync/sync-notebook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseName,
      jsonContent,
      mdContent,
      svgAttachments,
      folderSegments,
    }),
  });
  if (!res.ok) {
    throw new Error('Lỗi khi đồng bộ sổ tay qua local server');
  }
}

export async function importNotebooksViaLocalServer(
  existingMap: Map<string, Notebook>
): Promise<Notebook[]> {
  let files: { name: string; content: string }[] = [];

  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    files = await invoke<{ name: string; content: string }[]>('list_synced_notebooks');
  } else {
    const res = await fetch('/api/local-sync/list', { cache: 'no-store' });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      ok?: boolean;
      files?: { name: string; content: string }[];
    };
    if (!data?.ok || !Array.isArray(data.files)) return [];
    files = data.files;
  }

  const imported: Notebook[] = [];
  for (const file of files) {
    try {
      const pkg = JSON.parse(file.content) as SerializedNotebookPackage;
      if (pkg.format !== 'inkfolio-v1' || !pkg.notebook) continue;
      const current = existingMap.get(pkg.notebook.id);
      if (!current || pkg.notebook.updatedAt > current.updatedAt) {
        if (current && hasDivergedNotebookContent(current, pkg.notebook)) {
          const conflictCopy = buildConflictCopy(current);
          await saveNotebook(conflictCopy);
          imported.push(conflictCopy);
        }
        const nb = await restoreSerializedPackage(pkg);
        imported.push(nb);
      }
    } catch {
      // Skip malformed json
    }
  }
  return imported;
}
