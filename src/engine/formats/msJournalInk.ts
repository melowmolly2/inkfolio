import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { saveAssetsBatch } from '../../storage/db';
import type {
  AssetRecord,
  ImageBlock,
  Notebook,
  Page,
  PaperTemplate,
  PenTool,
  Stroke,
  StrokePoint,
} from '../../types/note';
import { computeBBox } from '../strokeRenderer';

function readVarint(buf: Uint8Array, startPos: number): { val: number; pos: number } {
  let val = 0n;
  let shift = 0n;
  let pos = startPos;
  while (pos < buf.length && shift <= 63n) {
    const byte = buf[pos++];
    val |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7n;
  }
  const num = Number(val);
  return { val: Number.isSafeInteger(num) ? num : 0, pos };
}

function readFloat32LE(buf: Uint8Array, view: DataView, pos: number): number {
  if (pos + 4 > buf.length) return 0;
  return view.getFloat32(pos, true);
}

function isPngBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length > 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  );
}

function isJpegBytes(bytes: Uint8Array): boolean {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

interface ParsedStyle {
  color: string;
  size: number;
  opacity: number;
  tool: PenTool;
}

type Affine2D = [number, number, number, number, number, number];

/**
 * Parses a Microsoft Journal `blobs.bytes` (`ordinal = 2`) binary ink payload.
 * Strips the 2-byte framing markers inserted every 255 bytes (253 payload + 2 framing)
 * and decodes styles, affine transforms, and per-stroke `(x, y, pressure, tiltX, tiltY, t)` points.
 */
export function parseMsJournalInkBlob(raw: Uint8Array): Stroke[] {
  if (raw.length < 24) return [];

  const chunks: Uint8Array[] = [];
  let totalLen = 0;
  for (let i = 0; i < raw.length; i += 255) {
    const slice = raw.subarray(i, Math.min(raw.length, i + 253));
    chunks.push(slice);
    totalLen += slice.length;
  }

  const clean = new Uint8Array(totalLen);
  let writeOff = 0;
  for (const c of chunks) {
    clean.set(c, writeOff);
    writeOff += c.length;
  }

  if (clean.length < 24) return [];
  const view = new DataView(clean.buffer, clean.byteOffset, clean.byteLength);

  let pos = 18;
  const styleCountRes = readVarint(clean, pos);
  pos = styleCountRes.pos;
  const styleCount = Math.min(styleCountRes.val, 256);

  const styles: ParsedStyle[] = [];
  for (let i = 0; i < styleCount && pos + 46 <= clean.length; i++) {
    const flags = clean[pos];
    const a = clean[pos + 1];
    const r = clean[pos + 2];
    const g = clean[pos + 3];
    const b = clean[pos + 4];
    const w = readFloat32LE(clean, view, pos + 5);
    const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    const isHighlighter = (flags & 0x02) !== 0;

    styles.push({
      color: hex,
      size: isHighlighter
        ? Math.max(4, Math.min(18, (w > 0 ? w : 18) * 0.45))
        : Math.max(1.8, Math.min(12, (w > 0 ? w : 2) * 1.35)),
      opacity: isHighlighter ? 0.42 : a > 0 ? Math.max(0.25, a / 255) : 1,
      tool: isHighlighter ? 'highlighter' : 'ballpoint',
    });
    pos += 46;
  }

  const xformCountRes = readVarint(clean, pos);
  pos = xformCountRes.pos;
  const xformCount = Math.min(xformCountRes.val, 256);

  const xforms: Affine2D[] = [];
  for (let i = 0; i < xformCount && pos + 24 <= clean.length; i++) {
    xforms.push([
      readFloat32LE(clean, view, pos),
      readFloat32LE(clean, view, pos + 4),
      readFloat32LE(clean, view, pos + 8),
      readFloat32LE(clean, view, pos + 12),
      readFloat32LE(clean, view, pos + 16),
      readFloat32LE(clean, view, pos + 20),
    ]);
    pos += 24;
  }

  const strokeCountRes = readVarint(clean, pos);
  pos = strokeCountRes.pos;
  const strokeCount = Math.min(strokeCountRes.val, 50000);

  const strokes: Stroke[] = [];
  const tBase = Date.now();

  for (let s = 0; s < strokeCount && pos < clean.length - 8; s++) {
    const idRes = readVarint(clean, pos);
    pos = idRes.pos;
    const styleIdxRes = readVarint(clean, pos);
    pos = styleIdxRes.pos;
    const xformIdxRes = readVarint(clean, pos);
    pos = xformIdxRes.pos;

    if (pos >= clean.length) break;
    const pointFormat = clean[pos++];
    const durRes = readVarint(clean, pos);
    pos = durRes.pos;
    const tsRes = readVarint(clean, pos);
    pos = tsRes.pos;
    const ptCountRes = readVarint(clean, pos);
    pos = ptCountRes.pos;

    const ptCount = ptCountRes.val;
    // Standard Microsoft Journal ink point payload stride (28 bytes per point)
    void pointFormat;
    const stride = 28;
    if (ptCount <= 0 || ptCount > 50000 || pos + ptCount * stride > clean.length) {
      break;
    }

    const style = styles[styleIdxRes.val] ?? {
      color: '#18181b',
      size: 2.8,
      opacity: 1,
      tool: 'ballpoint' as PenTool,
    };
    const xf = xforms[xformIdxRes.val];

    const points: StrokePoint[] = [];
    let lastX = 0;
    let lastY = 0;
    let lastP = 0.5;
    for (let k = 0; k < ptCount; k++) {
      const pOff = pos + k * stride;
      const rx = readFloat32LE(clean, view, pOff);
      const ry = readFloat32LE(clean, view, pOff + 4);
      const rp = readFloat32LE(clean, view, pOff + 8);
      const tx = readFloat32LE(clean, view, pOff + 12);
      const ty = readFloat32LE(clean, view, pOff + 16);

      let x = rx;
      let y = ry;
      if (xf) {
        x = rx * xf[0] + ry * xf[2] + xf[4];
        y = rx * xf[1] + ry * xf[3] + xf[5];
      }

      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

      const pressure = Number.isFinite(rp) ? Math.max(0.05, Math.min(1, rp)) : 0.5;
      if (points.length > 0 && k < ptCount - 1) {
        const dx = x - lastX;
        const dy = y - lastY;
        if (dx * dx + dy * dy < 0.64 && Math.abs(pressure - lastP) <= 0.12) {
          continue;
        }
      }

      lastX = x;
      lastY = y;
      lastP = pressure;
      points.push({
        x,
        y,
        pressure,
        tiltX: Number.isFinite(tx) ? tx : 0,
        tiltY: Number.isFinite(ty) ? ty : 0,
        t: tBase + k * 12,
      });
    }
    pos += ptCount * stride;

    if (points.length > 0) {
      strokes.push({
        id: `ink-${idRes.val}-${s}-${crypto.randomUUID().slice(0, 6)}`,
        tool: style.tool,
        color: style.color,
        size: style.size,
        opacity: style.opacity,
        points,
        bbox: computeBBox(points, Math.max(8, style.size * 2)),
      });
    }
  }

  return strokes;
}

async function getSqlEngine() {
  const mod = await import('sql.js');
  const initSqlJs = mod.default;
  const maybeNode = (
    globalThis as unknown as { process?: { versions?: { node?: string } } }
  ).process?.versions?.node;

  if (maybeNode) {
    return initSqlJs();
  }
  return initSqlJs({
    locateFile: () => sqlWasmUrl,
  });
}

function mapJournalTemplate(pageTypeId: number, styleId: string): PaperTemplate {
  if (pageTypeId === 2) return 'blank';
  const upper = styleId.toUpperCase();
  if (upper.startsWith('C07')) return 'dot';
  if (upper.startsWith('C05')) return 'ruled';
  return 'ruled';
}

function makeAssetRecord(
  id: string,
  mimeType: string,
  name: string,
  bytes: Uint8Array
): AssetRecord {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return {
    id,
    mimeType,
    name,
    blob: new Blob([copy], { type: mimeType }),
    createdAt: Date.now(),
  };
}

export async function importMsJournalInkBuffer(
  buffer: Uint8Array,
  filename: string
): Promise<Notebook> {
  const SQL = await getSqlEngine();
  const db = new SQL.Database(buffer);

  try {
    let coverColor = '#2563eb';
    try {
      const metaRes = db.exec('SELECT color FROM metadata LIMIT 1');
      const rawColor = metaRes[0]?.values?.[0]?.[0];
      if (typeof rawColor === 'string') {
        if (/^#[0-9a-f]{8}$/i.test(rawColor)) {
          coverColor = `#${rawColor.slice(3)}`;
        } else if (/^#[0-9a-f]{6}$/i.test(rawColor)) {
          coverColor = rawColor;
        }
      }
    } catch {
      // Default cover color
    }

    const pagesRes = db.exec(
      'SELECT id, hex(id) as id_hex, page_order, page_type_id, style_id FROM pages ORDER BY page_order ASC'
    );
    const pageRows = pagesRes[0]?.values ?? [];

    const inkMap = new Map<string, Uint8Array>();
    const inkRes = db.exec('SELECT hex(owner_id) as owner, bytes FROM blobs WHERE ordinal = 2');
    for (const row of inkRes[0]?.values ?? []) {
      const owner = String(row[0]);
      const bytes = row[1] as Uint8Array | null;
      if (bytes) {
        inkMap.set(owner, bytes);
      }
    }

    const rasterStmt = db.prepare(
      'SELECT bytes FROM blobs WHERE owner_id = ? AND ordinal IN (0, 1) ORDER BY ordinal ASC LIMIT 1'
    );
    const readRasterBytes = (ownerId: Uint8Array | string | null): Uint8Array | null => {
      if (ownerId === null) return null;
      try {
        rasterStmt.bind([ownerId]);
        if (rasterStmt.step()) {
          const row = rasterStmt.get();
          return (row[0] as Uint8Array | null) ?? null;
        }
        return null;
      } finally {
        rasterStmt.reset();
      }
    };

    // Embedded PDF raster pages per page_id
    const pdfImagesByPage = new Map<
      string,
      {
        ownerId: Uint8Array | string | null;
        ownerHex: string;
        x: number;
        y: number;
        width: number;
        height: number;
      }[]
    >();
    try {
      const pdfRes = db.exec(
        'SELECT hex(page_id), pdf_page_id, hex(pdf_page_id), x, y, width, height FROM pdf_pages'
      );
      for (const row of pdfRes[0]?.values ?? []) {
        const pageHex = String(row[0]);
        const list = pdfImagesByPage.get(pageHex) ?? [];
        list.push({
          ownerId: (row[1] as Uint8Array | string | null) ?? null,
          ownerHex: String(row[2]),
          x: Number(row[3]) || 0,
          y: Number(row[4]) || 0,
          width: Number(row[5]) || 644,
          height: Number(row[6]) || 912,
        });
        pdfImagesByPage.set(pageHex, list);
      }
    } catch {
      // No pdf_pages
    }

    // Embedded image content objects per page_id
    const objectsByPage = new Map<
      string,
      {
        ownerId: Uint8Array | string | null;
        ownerHex: string;
        x: number;
        y: number;
        width: number;
        height: number;
      }[]
    >();
    try {
      const objRes = db.exec(
        'SELECT hex(page_id), id, hex(id), x, y, width, height FROM content_objects'
      );
      for (const row of objRes[0]?.values ?? []) {
        const pageHex = String(row[0]);
        const list = objectsByPage.get(pageHex) ?? [];
        list.push({
          ownerId: (row[1] as Uint8Array | string | null) ?? null,
          ownerHex: String(row[2]),
          x: Number(row[3]) || 40,
          y: Number(row[4]) || 40,
          width: Number(row[5]) || 300,
          height: Number(row[6]) || 200,
        });
        objectsByPage.set(pageHex, list);
      }
    } catch {
      // No content_objects
    }

    const pages: Page[] = [];
    const pendingAssets: AssetRecord[] = [];
    const MAX_RASTER_BUDGET_BYTES = 180 * 1024 * 1024;
    let totalRasterBytes = 0;

    try {
      for (const row of pageRows) {
        const pageIdRaw = (row[0] as Uint8Array | string | null) ?? null;
        const pageHex = String(row[1]);
        const pageTypeId = Number(row[3]) || 0;
        const styleId = String(row[4] ?? '');

        const inkBytes = inkMap.get(pageHex);
        const strokes = inkBytes ? parseMsJournalInkBlob(inkBytes) : [];

        const imageBlocks: ImageBlock[] = [];
        const attachRaster = (
          ownerId: Uint8Array | string | null,
          ownerHex: string,
          x: number,
          y: number,
          width: number,
          height: number
        ) => {
          const imgBytes = readRasterBytes(ownerId);
          if (!imgBytes || (!isPngBytes(imgBytes) && !isJpegBytes(imgBytes))) return;
          if (totalRasterBytes + imgBytes.byteLength > MAX_RASTER_BUDGET_BYTES) return;
          totalRasterBytes += imgBytes.byteLength;
          const mime = isPngBytes(imgBytes) ? 'image/png' : 'image/jpeg';
          const ext = mime === 'image/png' ? 'png' : 'jpg';
          const assetId = `ink-img-${crypto.randomUUID()}`;
          pendingAssets.push(makeAssetRecord(assetId, mime, `${ownerHex}.${ext}`, imgBytes));
          imageBlocks.push({
            id: `ib-${crypto.randomUUID()}`,
            assetId,
            x,
            y,
            width,
            height,
          });
        };

        for (const pImg of pdfImagesByPage.get(pageHex) ?? []) {
          attachRaster(pImg.ownerId, pImg.ownerHex, pImg.x, pImg.y, pImg.width, pImg.height);
        }
        for (const obj of objectsByPage.get(pageHex) ?? []) {
          attachRaster(obj.ownerId, obj.ownerHex, obj.x, obj.y, obj.width, obj.height);
        }

        // Fallback: if page had no vector strokes and no embedded PDF/photo, attach ordinal 0 PNG snapshot
        if (strokes.length === 0 && imageBlocks.length === 0) {
          const previewPng = readRasterBytes(pageIdRaw);
          if (
            previewPng &&
            isPngBytes(previewPng) &&
            totalRasterBytes + previewPng.byteLength <= MAX_RASTER_BUDGET_BYTES
          ) {
            totalRasterBytes += previewPng.byteLength;
            const assetId = `ink-snap-${crypto.randomUUID()}`;
            pendingAssets.push(
              makeAssetRecord(assetId, 'image/png', `page-${pages.length + 1}.png`, previewPng)
            );
            imageBlocks.push({
              id: `ib-${crypto.randomUUID()}`,
              assetId,
              x: 0,
              y: 0,
              width: 816,
              height: 1056,
            });
          }
        }

        let maxX = 816;
        let maxY = 1056;
        for (const s of strokes) {
          if (s.bbox.maxX + 32 > maxX) maxX = Math.ceil(s.bbox.maxX + 32);
          if (s.bbox.maxY + 48 > maxY) maxY = Math.ceil(s.bbox.maxY + 48);
        }

        pages.push({
          id: `page-${crypto.randomUUID()}`,
          width: Math.min(1400, maxX),
          height: Math.min(2600, maxY),
          template: mapJournalTemplate(pageTypeId, styleId),
          lineSpacing: 32,
          strokes,
          textBlocks: [],
          imageBlocks,
        });

        if (pages.length % 3 === 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }
    } finally {
      rasterStmt.free();
    }

    if (pages.length === 0) {
      pages.push({
        id: `page-${crypto.randomUUID()}`,
        width: 816,
        height: 1056,
        template: 'ruled',
        lineSpacing: 32,
        strokes: [],
        textBlocks: [],
        imageBlocks: [],
      });
    }

    if (typeof indexedDB !== 'undefined' && pendingAssets.length > 0) {
      await saveAssetsBatch(pendingAssets);
    }

    const title = filename.replace(/\.ink$/i, '') || 'Sổ MS Journal';
    const now = Date.now();
    return {
      id: `nb-${crypto.randomUUID()}`,
      title,
      folderId: null,
      tags: ['ms-journal'],
      coverColor,
      defaultTemplate: pages[0].template,
      defaultPageSize: 'letter',
      starred: false,
      createdAt: now,
      updatedAt: now,
      pages,
    };
  } finally {
    db.close();
  }
}

interface NativeInkPayload {
  title: string;
  coverColor: string;
  defaultTemplate: PaperTemplate;
  pages: {
    width: number;
    height: number;
    template: PaperTemplate;
    lineSpacing: number;
    strokes: Stroke[];
    imageBlocks: ImageBlock[];
  }[];
  assets: {
    id: string;
    mimeType: string;
    name: string;
    dataBase64: string;
  }[];
  omittedRasters: number;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function importMsJournalInkFromTauriPath(
  filePath: string
): Promise<{ notebook: Notebook; omittedRasters: number }> {
  const { invoke } = await import('@tauri-apps/api/core');
  const payload = await invoke<NativeInkPayload>('import_ms_journal_ink_path', { path: filePath });

  if (typeof indexedDB !== 'undefined' && payload.assets.length > 0) {
    const records: AssetRecord[] = payload.assets.map((a) => ({
      id: a.id,
      mimeType: a.mimeType,
      name: a.name,
      blob: new Blob([base64ToUint8Array(a.dataBase64) as BlobPart], { type: a.mimeType }),
      createdAt: Date.now(),
    }));
    await saveAssetsBatch(records);
  }

  const pages: Page[] = payload.pages.map((p) => ({
    id: `page-${crypto.randomUUID()}`,
    width: p.width,
    height: p.height,
    template: p.template,
    lineSpacing: p.lineSpacing,
    strokes: p.strokes,
    textBlocks: [],
    imageBlocks: p.imageBlocks,
  }));

  const now = Date.now();
  const notebook: Notebook = {
    id: `nb-${crypto.randomUUID()}`,
    title: payload.title,
    folderId: null,
    tags: ['ms-journal'],
    coverColor: payload.coverColor,
    defaultTemplate: payload.defaultTemplate,
    defaultPageSize: 'letter',
    starred: false,
    createdAt: now,
    updatedAt: now,
    pages,
  };

  return {
    notebook,
    omittedRasters: payload.omittedRasters,
  };
}
