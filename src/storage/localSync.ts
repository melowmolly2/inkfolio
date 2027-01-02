import { buildPageSvgString } from '../engine/svgSerializer';
import { getFolderPathLabel, getFolderPathSegments } from '../engine/folders';
import {
  mergeObsidianMarkdownIntoNotebook,
  parseObsidianMarkdownToPages,
} from '../engine/obsidianMdSync';
import { saveExportedBlob, type SaveFileResult } from '../engine/saveFile';
import { LANGUAGE_STORAGE_KEY } from '../i18n/translations';
import type { AssetRecord, Folder, Notebook } from '../types/note';
import { getAsset, saveAsset, saveNotebook } from './db';
import { computeNotebookPageHashes, computePageContentHash } from './pageDelta';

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
  remotePath: string; // e.g. "assets/<sha256>.pdf" or "assets/<sha256>.enc"
  encrypted?: boolean;
  skippedRemote?: boolean;
}

export interface SerializedNotebookPackageV2 {
  format: 'inkfolio-v2';
  exportedAt: number;
  notebook: Notebook;
  assetRefs: ExternalAssetRef[];
  pageHashes?: Record<string, string>;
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
  const raw: TombstoneMap = {};
  const cutoff = now - TOMBSTONE_TTL_MS;
  for (const [id, ts] of Object.entries(local)) {
    if (typeof ts === 'number' && Number.isFinite(ts) && ts >= cutoff) {
      raw[id] = Math.max(raw[id] ?? 0, ts);
    }
  }
  for (const [id, ts] of Object.entries(remote)) {
    if (typeof ts === 'number' && Number.isFinite(ts) && ts >= cutoff) {
      raw[id] = Math.max(raw[id] ?? 0, ts);
    }
  }
  const merged: TombstoneMap = {};
  for (const id of Object.keys(raw).sort()) {
    merged[id] = raw[id];
  }
  return merged;
}

export function areTombstoneMapsEqual(a: TombstoneMap, b: TombstoneMap): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a[k] !== b[k]) return false;
  }
  return true;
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

/**
 * Extracts a collision-resistant alphanumeric suffix from a notebook ID so
 * prefixed IDs (`nb-<uuid>`, `nb-conflict-<uuid>`) never collapse to `-nb-con`
 * or 12-bit prefixes, while preserving legacy 6-char suffixes for plain IDs.
 */
export function notebookIdSuffix(id: string): string {
  const stripped = id.replace(/^nb-(?:conflict-)?/i, '');
  const clean = stripped.replace(/[^a-zA-Z0-9]/g, '');
  if (stripped !== id && clean.length >= 6) {
    return clean.slice(0, 8);
  }
  return (clean || id.replace(/[^a-zA-Z0-9]/g, '') || '000000').slice(0, 6);
}

export function notebookBaseName(nb: Notebook): string {
  return `${slugify(nb.title)}-${notebookIdSuffix(nb.id)}`;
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

function sha256PureJs(data: Uint8Array): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const bitLen = data.length * 8;
  const paddedLen = (((data.length + 9 + 63) >> 6) << 6);
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const W = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      W[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((W[i - 15] >>> 7) | (W[i - 15] << 25)) ^ ((W[i - 15] >>> 18) | (W[i - 15] << 14)) ^ (W[i - 15] >>> 3);
      const s1 = ((W[i - 2] >>> 17) | (W[i - 2] << 15)) ^ ((W[i - 2] >>> 19) | (W[i - 2] << 13)) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeBlobSha256(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    const bytes = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }
  return sha256PureJs(new Uint8Array(buffer));
}

const assetSha256Cache = new Map<string, { size: number; sha256: string }>();

async function getOrComputeAssetSha256(record: AssetRecord): Promise<string> {
  if (record.sha256 && /^[0-9a-f]{64}$/i.test(record.sha256)) {
    assetSha256Cache.set(record.id, { size: record.blob.size, sha256: record.sha256 });
    return record.sha256;
  }
  const cached = assetSha256Cache.get(record.id);
  if (cached && cached.size === record.blob.size) {
    return cached.sha256;
  }
  const sha256 = await computeBlobSha256(record.blob);
  assetSha256Cache.set(record.id, { size: record.blob.size, sha256 });
  try {
    await saveAsset({ ...record, sha256 });
  } catch {
    // Best-effort persistence; in-memory cache still avoids redundant hashing in this session
  }
  return sha256;
}

export async function serializeNotebookPackageV2(
  notebook: Notebook,
  preservedRefs?: ReadonlyMap<string, ExternalAssetRef>
): Promise<{
  pkg: SerializedNotebookPackageV2;
  blobs: Map<string, Blob>;
  missingLocalAssetIds: string[];
}> {
  const assetIds = new Set<string>();
  for (const page of notebook.pages) {
    if (page.pdfAssetId) assetIds.add(page.pdfAssetId);
    for (const img of page.imageBlocks) {
      if (img.assetId) assetIds.add(img.assetId);
    }
    if (page.audioRecordings) {
      for (const rec of page.audioRecordings) {
        assetIds.add(rec.assetId);
      }
    }
  }

  const assetRefs: ExternalAssetRef[] = [];
  const blobs = new Map<string, Blob>();
  const missingLocalAssetIds: string[] = [];
  for (const id of assetIds) {
    const record = await getAsset(id);
    if (!record) {
      const preserved = preservedRefs?.get(id);
      if (preserved) {
        assetRefs.push(preserved);
      } else {
        missingLocalAssetIds.push(id);
      }
      continue;
    }
    const sha256 = await getOrComputeAssetSha256(record);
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
      pageHashes: computeNotebookPageHashes(notebook),
    },
    blobs,
    missingLocalAssetIds,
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
    if (ref.skippedRemote) {
      missingAssets.push(ref);
      continue;
    }
    const blob = await fetchAssetBlob(ref);
    if (!blob) {
      missingAssets.push(ref);
      continue;
    }
    const validSha = /^[0-9a-f]{64}$/i.test(ref.sha256) ? ref.sha256 : undefined;
    await saveAsset({
      id: ref.id,
      mimeType: ref.mimeType,
      name: ref.name,
      blob,
      createdAt: ref.createdAt,
      ...(validSha ? { sha256: validSha } : {}),
    });
    if (validSha) {
      assetSha256Cache.set(ref.id, { size: blob.size, sha256: validSha });
    }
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
      if (img.assetId) assetIds.add(img.assetId);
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
  opts: { includeSvgEmbeds?: boolean; folderPath?: string; lang?: string } = {}
): string {
  const { includeSvgEmbeds = true, folderPath } = opts;
  const resolvedLang =
    opts.lang ??
    (typeof localStorage !== 'undefined' ? localStorage.getItem(LANGUAGE_STORAGE_KEY) : null);
  const isVi = !resolvedLang || resolvedLang === 'vi';
  const base = notebookBaseName(notebook);
  const tagsYaml =
    notebook.tags.length > 0
      ? `[${notebook.tags.map((t) => `"${escapeYamlDoubleQuoted(t)}"`).join(', ')}]`
      : '[]';
  const lines: string[] = [
    '---',
    `inkfolio_id: "${escapeYamlDoubleQuoted(notebook.id)}"`,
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
    const pageLabel = isVi ? `Trang ${idx + 1}` : `Page ${idx + 1}`;
    const heading = page.bookmarkTitle
      ? `## ${pageLabel} — ${page.bookmarkTitle}`
      : `## ${pageLabel}`;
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
      lines.push(
        isVi
          ? `_(Trang viết tay — ${page.strokes.length} nét vẽ)_`
          : `_(Handwritten page — ${page.strokes.length} strokes)_`
      );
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
    if (idx < notebook.pages.length - 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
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

/** Deterministic content fingerprint reusing WeakMap per-page hashes for O(changed pages) speed. */
export function computeNotebookContentHash(notebook: Notebook): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const feed = (part: string) => {
    h1 = fnv1aUpdate(h1, part);
    h2 = fnv1aUpdate(h2, `${part.length}:${part}`);
  };

  feed(
    `t:${notebook.title}|f:${notebook.folderId ?? ''}|st:${notebook.starred ? 1 : 0}|cc:${notebook.coverColor}|g:${notebook.tags.join(',')}|dt:${notebook.defaultTemplate}|dp:${notebook.defaultPageSize}|dl:${notebook.defaultLineSpacing ?? ''}|tr:${notebook.trashedAt ?? ''}|pc:${notebook.pages.length}`
  );
  for (const p of notebook.pages) {
    feed(`|${p.id}:${computePageContentHash(p)}`);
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
    conflictOfNotebookId: local.id,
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
  const idSuffix = notebookIdSuffix(notebook.id);
  const pkg = await serializeNotebookPackage(notebook);
  const folderSegments = getFolderPathSegments(notebook.folderId, folders);
  const folderPath = getFolderPathLabel(notebook.folderId, folders);

  let targetDir = dirHandle;
  let actualFolderSegments: string[] = [];
  for (const seg of folderSegments) {
    try {
      targetDir = await targetDir.getDirectoryHandle(seg, { create: true });
      actualFolderSegments.push(seg);
    } catch {
      targetDir = dirHandle;
      actualFolderSegments = [];
      break;
    }
  }

  const jsonName = `${base}.inkfolio.json`;
  const mdName = `${base}.md`;

  const jsonHandle = await targetDir.getFileHandle(jsonName, { create: true });
  const jsonWritable = await jsonHandle.createWritable();
  await jsonWritable.write(JSON.stringify(pkg));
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
    const targetPathKey = actualFolderSegments.join('/').toLowerCase();
    const jsonNameLower = jsonName.toLowerCase();
    const mdNameLower = mdName.toLowerCase();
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
        const curPathKey = pathPrefix.join('/').toLowerCase();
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
          const entryLower = entry.name.toLowerCase();
          if (
            (entry.name.endsWith(`-${idSuffix}.inkfolio.json`) &&
              (!isSameDir || entryLower !== jsonNameLower)) ||
            (entry.name.endsWith(`-${idSuffix}.md`) && (!isSameDir || entryLower !== mdNameLower))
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
  recordLocalSyncBaseline(notebook);
}

export async function restoreSerializedPackage(
  pkg: AnySerializedNotebookPackage,
  opts?: {
    persistNotebook?: boolean;
    fetchAssetBlob?: (ref: ExternalAssetRef) => Promise<Blob | null>;
  }
): Promise<Notebook> {
  if ((pkg.format !== 'inkfolio-v1' && pkg.format !== 'inkfolio-v2') || !pkg.notebook) {
    throw new Error('Định dạng tệp InkFolio không hợp lệ.');
  }
  if (pkg.format === 'inkfolio-v2') {
    const refs = pkg.assetRefs ?? [];
    if (refs.length > 0) {
      if (opts?.fetchAssetBlob) {
        const { notebook, missingAssets } = await restoreSerializedPackageV2(
          pkg,
          opts.fetchAssetBlob,
          { persistNotebook: opts.persistNotebook }
        );
        if (missingAssets.length > 0) {
          console.warn(
            `[InkFolio] Thiếu ${missingAssets.length} tệp đính kèm khi nhập gói inkfolio-v2 (${missingAssets.map((a) => a.name).join(', ')}).`
          );
        }
        return notebook;
      }
      const uncachedRefs: ExternalAssetRef[] = [];
      for (const ref of refs) {
        if (ref.skippedRemote) continue;
        const existing = await getAsset(ref.id);
        if (!existing) {
          uncachedRefs.push(ref);
        }
      }
      if (uncachedRefs.length > 0) {
        throw new Error(
          `Tệp InkFolio v2 tham chiếu ${uncachedRefs.length} tệp đính kèm ngoài (${uncachedRefs.map((r) => r.name).join(', ')}) nhưng thiếu thư mục assets/ hoặc nguồn tải đính kèm.`
        );
      }
    }
  } else if (pkg.format === 'inkfolio-v1') {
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
  }
  if (opts?.persistNotebook !== false) {
    await saveNotebook(pkg.notebook);
  }
  return pkg.notebook;
}

const LOCAL_SYNC_BASELINE_KEY = 'inkfolio:localSync:baselineHashes:v1';

function loadLocalSyncBaselines(): Record<string, string> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LOCAL_SYNC_BASELINE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v.length > 0) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function saveLocalSyncBaselines(map: Record<string, string>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LOCAL_SYNC_BASELINE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function recordLocalSyncBaseline(notebook: Notebook): void {
  const map = loadLocalSyncBaselines();
  map[notebook.id] = computeNotebookContentHash(notebook);
  saveLocalSyncBaselines(map);
}

async function fetchFolderExternalAsset(
  rootDir: FileSystemDirectoryHandle,
  currentDir: FileSystemDirectoryHandle,
  ref: ExternalAssetRef
): Promise<Blob | null> {
  const safeSha = /^[0-9a-f]{64}$/i.test(ref.sha256) ? ref.sha256 : null;
  const safeExt = /^[a-z0-9]{1,8}$/i.test(ref.ext) ? ref.ext : null;
  if (!safeSha || !safeExt) return null;
  const fileName = `${safeSha}.${safeExt}`;
  const dirsToTry = currentDir === rootDir ? [rootDir] : [rootDir, currentDir];
  for (const dir of dirsToTry) {
    try {
      const assetsDir = await dir.getDirectoryHandle('assets');
      const fileHandle = await assetsDir.getFileHandle(fileName);
      const file = await fileHandle.getFile();
      if (ref.mimeType && file.type !== ref.mimeType) {
        return new Blob([await file.arrayBuffer()], { type: ref.mimeType });
      }
      return file;
    } catch {
      // Try next candidate directory
    }
  }
  return null;
}

export async function importNotebooksFromFolder(
  dirHandle: FileSystemDirectoryHandle,
  existingMap: Map<string, Notebook>,
  tombstones?: Readonly<Record<string, number>>
): Promise<Notebook[]> {
  const seenMap = new Map(existingMap);
  const imported: Notebook[] = [];
  const deadIds = tombstones ?? loadLocalTombstones();
  const baselines = loadLocalSyncBaselines();
  let baselinesDirty = false;

  const scanDir = async (currentDir: FileSystemDirectoryHandle, depth: number) => {
    if (depth > 8) return;
    const entries = (currentDir as unknown as {
      values: () => AsyncIterable<FileSystemHandle>;
    }).values();

    for await (const entry of entries) {
      if (entry.kind === 'directory') {
        if (entry.name === 'attachments' || entry.name === 'assets' || entry.name.startsWith('.')) continue;
        await scanDir(entry as FileSystemDirectoryHandle, depth + 1);
        continue;
      }
      if (entry.kind !== 'file' || !entry.name.endsWith('.inkfolio.json')) continue;
      try {
        const fileHandle = entry as FileSystemFileHandle;
        const file = await fileHandle.getFile();
        const raw = await file.text();
        const pkg = JSON.parse(raw) as AnySerializedNotebookPackage;
        if ((pkg.format !== 'inkfolio-v1' && pkg.format !== 'inkfolio-v2') || !pkg.notebook) continue;
        const deadAt = deadIds[pkg.notebook.id];
        if (typeof deadAt === 'number' && pkg.notebook.updatedAt <= deadAt) continue;

        const current = seenMap.get(pkg.notebook.id);
        const incomingHash = computeNotebookContentHash(pkg.notebook);
        if (!current || pkg.notebook.updatedAt > current.updatedAt) {
          if (current) {
            const localHash = computeNotebookContentHash(current);
            if (localHash !== incomingHash) {
              const baseHash = baselines[current.id];
              const localChanged = baseHash === undefined || localHash !== baseHash;
              const incomingChanged = baseHash === undefined || incomingHash !== baseHash;
              if (localChanged && incomingChanged) {
                const conflictCopy = buildConflictCopy(current);
                await saveNotebook(conflictCopy);
                imported.push(conflictCopy);
              }
            }
          }
          const nb = await restoreSerializedPackage(pkg, {
            fetchAssetBlob: (ref) => fetchFolderExternalAsset(dirHandle, currentDir, ref),
          });
          seenMap.set(nb.id, nb);
          baselines[nb.id] = incomingHash;
          baselinesDirty = true;
          imported.push(nb);
        } else if (!baselines[current.id] && computeNotebookContentHash(current) === incomingHash) {
          baselines[current.id] = incomingHash;
          baselinesDirty = true;
        }
      } catch {
        // Skip unreadable or malformed json file without blocking remaining notebooks
      }
    }
  };

  await scanDir(dirHandle, 0);

  // Two-way Obsidian sync: check .md files edited externally in Obsidian after InkFolio's last write
  const mdUpdated = await pullObsidianMarkdownChangesFromFolder(dirHandle, seenMap, deadIds);
  for (const nb of mdUpdated) {
    seenMap.set(nb.id, nb);
    baselines[nb.id] = computeNotebookContentHash(nb);
    baselinesDirty = true;
    const existingIdx = imported.findIndex((item) => item.id === nb.id);
    if (existingIdx >= 0) {
      imported[existingIdx] = nb;
    } else {
      imported.push(nb);
    }
  }

  if (baselinesDirty) {
    saveLocalSyncBaselines(baselines);
  }
  return imported;
}

/**
 * Scans a connected local/Obsidian folder for `.md` files whose `lastModified` is newer than
 * the matching InkFolio notebook, merging Markdown edits back while preserving handwritten ink.
 */
export async function pullObsidianMarkdownChangesFromFolder(
  dirHandle: FileSystemDirectoryHandle,
  existingMap: ReadonlyMap<string, Notebook>,
  tombstones?: Readonly<Record<string, number>>
): Promise<Notebook[]> {
  const updated: Notebook[] = [];
  const deadIds = tombstones ?? loadLocalTombstones();
  const byBaseName = new Map<string, Notebook>();
  for (const nb of existingMap.values()) {
    byBaseName.set(`${notebookBaseName(nb).toLowerCase()}.md`, nb);
  }

  const scanMdDir = async (currentDir: FileSystemDirectoryHandle, depth: number) => {
    if (depth > 8) return;
    const entries = (currentDir as unknown as {
      values: () => AsyncIterable<FileSystemHandle>;
    }).values();
    for await (const entry of entries) {
      if (entry.kind === 'directory') {
        if (entry.name === 'attachments' || entry.name === 'assets' || entry.name.startsWith('.')) {
          continue;
        }
        await scanMdDir(entry as FileSystemDirectoryHandle, depth + 1);
        continue;
      }
      if (entry.kind !== 'file' || !entry.name.toLowerCase().endsWith('.md')) continue;
      try {
        const fileHandle = entry as FileSystemFileHandle;
        const file = await fileHandle.getFile();
        const candidateByName = byBaseName.get(entry.name.toLowerCase());
        // Skip reading if matched by filename and mtime is not newer than notebook.updatedAt
        if (candidateByName && file.lastModified <= candidateByName.updatedAt + 1500) {
          continue;
        }
        const mdText = await file.text();
        const parsed = parseObsidianMarkdownToPages(mdText);
        const targetNb =
          (parsed.inkfolioId ? existingMap.get(parsed.inkfolioId) : undefined) ?? candidateByName;
        if (!targetNb) continue;
        const deadAt = deadIds[targetNb.id];
        if (typeof deadAt === 'number' && file.lastModified <= deadAt) continue;
        if (file.lastModified <= targetNb.updatedAt + 1500) continue;

        const merged = mergeObsidianMarkdownIntoNotebook(targetNb, mdText, file.lastModified);
        if (merged.changed) {
          await saveNotebook(merged.notebook);
          updated.push(merged.notebook);
        }
      } catch {
        // Ignore unreadable .md files
      }
    }
  };

  await scanMdDir(dirHandle, 0);
  return updated;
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
    const { invoke } = await import('@tauri-apps/api/core');
    const selected = await invoke<string | null>('pick_sync_dir_dialog');
    if (!selected) {
      const current = await invoke<string | null>('get_sync_dir');
      return { ok: false, cancelled: true, syncDir: current ?? null };
    }
    return { ok: true, syncDir: selected };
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
  const jsonContent = JSON.stringify(pkg);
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
    recordLocalSyncBaseline(notebook);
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
  recordLocalSyncBaseline(notebook);
}

interface SyncedFileEntry {
  relPath: string;
  name: string;
  modifiedMs: number;
  sizeBytes: number;
}

interface LocalSyncImportedMeta {
  modifiedMs: number;
  sizeBytes: number;
  notebookId: string;
  updatedAt: number;
}

const LOCAL_SYNC_IMPORTED_META_KEY = 'inkfolio:localSync:importedMeta:v1';

function loadLocalSyncImportedMeta(): Record<string, LocalSyncImportedMeta> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LOCAL_SYNC_IMPORTED_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, LocalSyncImportedMeta>)
      : {};
  } catch {
    return {};
  }
}

function saveLocalSyncImportedMeta(map: Record<string, LocalSyncImportedMeta>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LOCAL_SYNC_IMPORTED_META_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export async function importNotebooksViaLocalServer(
  existingMap: Map<string, Notebook>,
  tombstones?: Readonly<Record<string, number>>
): Promise<Notebook[]> {
  const seenMap = new Map(existingMap);
  const imported: Notebook[] = [];
  const deadIds = tombstones ?? loadLocalTombstones();
  const baselines = loadLocalSyncBaselines();
  let baselinesDirty = false;

  const processPackageJson = async (
    rawContent: string
  ): Promise<{ notebookId: string; updatedAt: number } | null> => {
    const pkg = JSON.parse(rawContent) as AnySerializedNotebookPackage;
    if ((pkg.format !== 'inkfolio-v1' && pkg.format !== 'inkfolio-v2') || !pkg.notebook) return null;
    const deadAt = deadIds[pkg.notebook.id];
    if (typeof deadAt === 'number' && pkg.notebook.updatedAt <= deadAt) {
      return { notebookId: pkg.notebook.id, updatedAt: pkg.notebook.updatedAt };
    }
    const current = seenMap.get(pkg.notebook.id);
    const incomingHash = computeNotebookContentHash(pkg.notebook);
    if (!current || pkg.notebook.updatedAt > current.updatedAt) {
      if (current) {
        const localHash = computeNotebookContentHash(current);
        if (localHash !== incomingHash) {
          const baseHash = baselines[current.id];
          const localChanged = baseHash === undefined || localHash !== baseHash;
          const incomingChanged = baseHash === undefined || incomingHash !== baseHash;
          if (localChanged && incomingChanged) {
            const conflictCopy = buildConflictCopy(current);
            await saveNotebook(conflictCopy);
            imported.push(conflictCopy);
          }
        }
      }
      const nb = await restoreSerializedPackage(pkg);
      seenMap.set(nb.id, nb);
      baselines[nb.id] = incomingHash;
      baselinesDirty = true;
      imported.push(nb);
    } else if (!baselines[current.id] && computeNotebookContentHash(current) === incomingHash) {
      baselines[current.id] = incomingHash;
      baselinesDirty = true;
    }
    return { notebookId: pkg.notebook.id, updatedAt: pkg.notebook.updatedAt };
  };

  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const entries = await invoke<SyncedFileEntry[]>('list_synced_notebook_entries');
    const metaCache = loadLocalSyncImportedMeta();
    const nextMetaCache: Record<string, LocalSyncImportedMeta> = {};
    let metaDirty = false;

    for (const entry of entries) {
      const cached = metaCache[entry.relPath];
      if (
        cached &&
        cached.modifiedMs === entry.modifiedMs &&
        cached.sizeBytes === entry.sizeBytes
      ) {
        const existing = seenMap.get(cached.notebookId);
        if (existing && existing.updatedAt >= cached.updatedAt) {
          nextMetaCache[entry.relPath] = cached;
          continue;
        }
      }
      try {
        const content = await invoke<string>('read_synced_notebook_file', {
          relPath: entry.relPath,
        });
        const info = await processPackageJson(content);
        if (info) {
          nextMetaCache[entry.relPath] = {
            modifiedMs: entry.modifiedMs,
            sizeBytes: entry.sizeBytes,
            notebookId: info.notebookId,
            updatedAt: info.updatedAt,
          };
          metaDirty = true;
        }
      } catch {
        // Skip unreadable or malformed json file without blocking remaining notebooks
      }
      // Yield between large IPC file reads so WebView2 UI & GC stay responsive
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    if (metaDirty || Object.keys(nextMetaCache).length !== Object.keys(metaCache).length) {
      saveLocalSyncImportedMeta(nextMetaCache);
    }
    if (baselinesDirty) {
      saveLocalSyncBaselines(baselines);
    }
    return imported;
  }

  const res = await fetch('/api/local-sync/list', { cache: 'no-store' });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    ok?: boolean;
    files?: { name: string; content: string }[];
  };
  if (!data?.ok || !Array.isArray(data.files)) return [];

  for (const file of data.files) {
    try {
      await processPackageJson(file.content);
    } catch {
      // Skip malformed json
    }
  }
  if (baselinesDirty) {
    saveLocalSyncBaselines(baselines);
  }
  return imported;
}
