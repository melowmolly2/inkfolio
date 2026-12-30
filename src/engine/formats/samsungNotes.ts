import { unzipSync } from 'fflate';
import type { Notebook, Page, Stroke, StrokePoint } from '../../types/note';
import { PAGE_DIMENSIONS } from '../../types/note';
import { computeBBox } from '../strokeRenderer';

const TARGET_WIDTH = PAGE_DIMENSIONS.a4.width;

const OBJECT_TYPE_STROKE = 1;
const OBJECT_TYPE_CONTAINER = 4;
const OBJECT_TYPE_STROKE_V2 = 15;
const SUPPORTED_TYPES = new Set([1, 2, 3, 4, 7, 8, 10, 11, 13, 14, 15, 17, 19, 20, 21, 23]);

class BinaryReader {
  private pos = 0;
  private readonly view: DataView;
  private readonly data: Uint8Array;

  constructor(data: Uint8Array) {
    this.data = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  tell(): number {
    return this.pos;
  }

  seek(pos: number): void {
    this.pos = Math.max(0, Math.min(this.data.length, pos));
  }

  skip(n: number): void {
    this.seek(this.pos + n);
  }

  remaining(): number {
    return this.data.length - this.pos;
  }

  readBytes(n: number): Uint8Array {
    if (n < 0 || this.pos + n > this.data.length) {
      throw new Error(`Không thể đọc ${n} byte tại vị trí ${this.pos}`);
    }
    const slice = this.data.subarray(this.pos, this.pos + n);
    this.pos += n;
    return slice;
  }

  readByte(): number {
    if (this.pos + 1 > this.data.length) throw new Error('EOF khi đọc uint8');
    return this.data[this.pos++];
  }

  readShort(): number {
    if (this.pos + 2 > this.data.length) throw new Error('EOF khi đọc int16');
    const v = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }

  readInt32(): number {
    if (this.pos + 4 > this.data.length) throw new Error('EOF khi đọc int32');
    const v = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }

  readInt64(): number {
    if (this.pos + 8 > this.data.length) throw new Error('EOF khi đọc int64');
    const v = Number(this.view.getBigInt64(this.pos, true));
    this.pos += 8;
    return v;
  }

  readDouble(): number {
    if (this.pos + 8 > this.data.length) throw new Error('EOF khi đọc float64');
    const v = this.view.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }

  readString(): string {
    if (this.remaining() < 2) return '';
    const len = this.readShort();
    if (len <= 0 || this.remaining() < len * 2) return '';
    let out = '';
    for (let i = 0; i < len; i++) {
      const ch = this.view.getUint16(this.pos, true);
      this.pos += 2;
      out += ch >= 0xd800 && ch <= 0xdfff ? '\ufffd' : String.fromCharCode(ch);
    }
    return out;
  }
}

/**
 * Decode Samsung SPen 5.5 fixed-point signed delta word:
 * bits 0-4 fractional (/32), bits 5-9 integer (0..31), bit 15 sign.
 */
export function decodeSamsungFixed55(word: number): number {
  const frac = word & 0x1f;
  const intPart = (word >> 5) & 0x1f;
  const val = intPart + frac / 32;
  return (word & 0x8000) !== 0 ? -val : val;
}

function parseDeltaStrokePayload(payload: Uint8Array): { x: number; y: number }[] {
  if (payload.length < 64) return [];

  let allZeroPadding = true;
  for (let i = 16; i < 32; i++) {
    if (payload[i] !== 0) {
      allZeroPadding = false;
      break;
    }
  }

  const pointCountOffset = allZeroPadding ? 50 : 34;
  const deltaOffset = allZeroPadding ? 76 : 60;
  if (payload.length < deltaOffset + 4) return [];

  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const pointCount = view.getUint32(pointCountOffset, true);
  if (pointCount < 1 || pointCount > 200_000) return [];

  let x = 0;
  let y = 0;
  const pts: { x: number; y: number }[] = [{ x, y }];
  let off = deltaOffset;

  for (let i = 0; i < pointCount - 1; i++) {
    if (off + 4 > payload.length) break;
    const dxRaw = view.getUint16(off, true);
    const dyRaw = view.getUint16(off + 2, true);
    off += 4;
    x += decodeSamsungFixed55(dxRaw);
    y += decodeSamsungFixed55(dyRaw);
    pts.push({ x, y });
  }

  return pts;
}

function extractNoteTitle(data: Uint8Array): string {
  try {
    const reader = new BinaryReader(data);
    reader.readInt32(); // offsetToData
    reader.skip(1);
    reader.readInt32(); // flags
    reader.skip(1);
    reader.readInt32(); // metaFlags
    reader.readInt32(); // formatVersion
    reader.readString(); // noteId
    reader.readInt32(); // fileRevision
    reader.readInt64(); // createdTime
    reader.readInt64(); // modifiedTime
    reader.readInt32(); // width
    reader.readInt32(); // height
    reader.readInt32(); // hPadding
    reader.readInt32(); // vPadding
    reader.readInt32(); // minFormatVersion
    const titleSize = reader.readInt32();
    if (titleSize <= 20 || reader.remaining() < titleSize) return '';
    const titleData = reader.readBytes(titleSize);
    const view = new DataView(titleData.buffer, titleData.byteOffset, titleData.byteLength);
    for (let i = 0; i <= titleData.length - 10; i++) {
      const len = view.getInt32(i, true);
      if (len >= 2 && len <= 200 && i + 4 + len * 2 <= titleData.length) {
        let valid = true;
        let text = '';
        for (let j = 0; j < len; j++) {
          const ch = view.getUint16(i + 4 + j * 2, true);
          if (ch < 0x20 || ch === 0x7f || (ch >= 0xd800 && ch <= 0xdfff)) {
            valid = false;
            break;
          }
          text += String.fromCharCode(ch);
        }
        if (valid && text.trim().length > 0) {
          return text.trim();
        }
      }
    }
  } catch {
    // Fallback to filename
  }
  return '';
}

function parsePageIdOrder(data: Uint8Array): string[] {
  const reader = new BinaryReader(data);
  if (reader.remaining() < 34) return [];
  reader.skip(32);
  const count = reader.readShort();
  const ids: string[] = [];
  for (let i = 0; i < count && reader.remaining() >= 2; i++) {
    const id = reader.readString();
    if (id) ids.push(id);
    if (reader.remaining() >= 32) reader.skip(32);
  }
  return ids;
}

const MAX_SAMSUNG_DEPTH = 64;

function skipUnknownObject(reader: BinaryReader, childCount: number, depth = 0): void {
  if (depth > MAX_SAMSUNG_DEPTH) return;
  for (let i = 0; i < childCount && reader.remaining() >= 7; i++) {
    const size = reader.readInt32();
    reader.readByte();
    const nested = reader.readShort();
    if (size < 0 || size > reader.remaining()) return;
    reader.skip(size);
    skipUnknownObject(reader, nested, depth + 1);
  }
}

interface RawSamsungStroke {
  points: { x: number; y: number }[];
}

function parseObjectBase(objectType: number, data: Uint8Array): RawSamsungStroke | null {
  if (data.length < 45) return null;
  try {
    const reader = new BinaryReader(data);
    reader.readInt32(); // totalSize
    const dataType = reader.readShort();
    if (dataType !== 0) return null;
    const varDataOffset = reader.readInt32();
    const flagByteLen = reader.readByte();
    reader.readShort();
    if (flagByteLen > 2) reader.skip(flagByteLen - 2);
    reader.readByte(); // fieldByteLen
    reader.readInt32(); // fieldFlags
    reader.readInt32(); // formatVersion

    const uuidLen = reader.readShort();
    if (uuidLen > 0) reader.skip(uuidLen);
    reader.readInt64(); // modifiedTime

    const bLeft = reader.readDouble();
    const bTop = reader.readDouble();
    reader.readDouble(); // bRight
    reader.readDouble(); // bBottom

    const MAX_SAMSUNG_COORD = 50_000;
    if (
      !Number.isFinite(bLeft) ||
      !Number.isFinite(bTop) ||
      Math.abs(bLeft) > MAX_SAMSUNG_COORD ||
      Math.abs(bTop) > MAX_SAMSUNG_COORD
    ) {
      return null;
    }

    reader.readInt32(); // timestamp
    reader.readByte(); // resizable

    if (objectType !== OBJECT_TYPE_STROKE && objectType !== OBJECT_TYPE_STROKE_V2) {
      return null;
    }

    const payloadOff = varDataOffset > 0 && varDataOffset < data.length ? varDataOffset : reader.tell();
    const rawPts = parseDeltaStrokePayload(data.subarray(payloadOff));
    if (rawPts.length === 0) return null;

    let minX = Infinity;
    let minY = Infinity;
    for (const p of rawPts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
    }

    const aligned = rawPts.map((p) => ({
      x: p.x - minX + bLeft,
      y: p.y - minY + bTop,
    }));
    if (aligned.length > 2) {
      aligned.length -= 2; // Trim Samsung termination marker (+12.0 Y delta)
    }

    return aligned.length > 0 ? { points: aligned } : null;
  } catch {
    return null;
  }
}

function parseObjects(reader: BinaryReader, count: number, out: RawSamsungStroke[], depth = 0): void {
  if (depth > MAX_SAMSUNG_DEPTH) return;
  for (let i = 0; i < count && reader.remaining() >= 3; i++) {
    const objectType = reader.readByte();
    const childCount = reader.readShort();

    if (SUPPORTED_TYPES.has(objectType)) {
      if (reader.remaining() < 4) break;
      const binarySize = reader.readInt32();
      if (binarySize > 0 && binarySize <= Math.min(2_097_152, reader.remaining())) {
        const objData = reader.readBytes(binarySize);
        const parsed = parseObjectBase(objectType, objData);
        if (parsed) out.push(parsed);
      } else if (binarySize !== 0) {
        break;
      }
      if (objectType === OBJECT_TYPE_CONTAINER && childCount > 0) {
        parseObjects(reader, childCount, out, depth + 1);
      }
    } else {
      skipUnknownObject(reader, childCount, depth + 1);
    }
  }
}

function parseSamsungPage(data: Uint8Array): { width: number; height: number; rawStrokes: RawSamsungStroke[] } {
  const reader = new BinaryReader(data);
  if (reader.remaining() < 40) {
    return { width: 1440, height: 2036, rawStrokes: [] };
  }

  const layerOffset = reader.readInt32();
  reader.seek(4);
  reader.readInt32(); // varDataOffset
  reader.skip(1);
  reader.readInt32(); // pageFlags
  reader.skip(1);
  reader.readInt32(); // contentFlags
  reader.readInt32(); // orientation
  const width = reader.readInt32();
  const height = reader.readInt32();
  reader.readInt32(); // offsetX
  reader.readInt32(); // offsetY
  reader.readString(); // uuid
  reader.readInt64(); // modifiedTime
  reader.readInt32(); // formatVersion
  reader.readInt32(); // minFormatVersion

  const rawStrokes: RawSamsungStroke[] = [];
  if (layerOffset > 0 && layerOffset < data.length - 4) {
    reader.seek(layerOffset);
    const layerCount = reader.readShort();
    reader.readShort(); // currentLayerIndex

    for (let l = 0; l < layerCount && reader.remaining() >= 16; l++) {
      try {
        reader.skip(4);
        reader.readInt32(); // nextOffset
        reader.readByte();
        reader.readByte(); // flags2
        reader.readByte();
        const contentFlags = reader.readByte();
        reader.readInt32();
        if (contentFlags & 0x01) reader.readByte();
        if (contentFlags & 0x02) reader.readInt32();
        if (contentFlags & 0x04) reader.readString();
        if (contentFlags & 0x08) reader.readString();
        if (contentFlags & 0x10) reader.readInt64();
        if (contentFlags & 0x20) reader.readInt32();
        const objectCount = reader.readInt32();
        parseObjects(reader, objectCount, rawStrokes);
        if (reader.remaining() >= 32) reader.skip(32); // layer SHA hash
      } catch {
        break;
      }
    }
  }

  return {
    width: width > 100 && width < 10_000 ? width : 1440,
    height: height > 100 && height < 20_000 ? height : 2036,
    rawStrokes,
  };
}

const MAX_SAMSUNG_ZIP_BYTES = 128 * 1024 * 1024;
const MAX_SAMSUNG_ZIP_ENTRIES = 5000;

/**
 * Import a Samsung Notes `.sdocx` container (ZIP + binary `.page` + 5.5 fixed-point delta strokes).
 */
export function importSamsungNotesBuffer(buffer: Uint8Array, fileName = 'samsung.sdocx'): Notebook {
  let totalUncompressed = 0;
  let entryCount = 0;
  const files = unzipSync(buffer, {
    filter(file) {
      entryCount++;
      if (entryCount > MAX_SAMSUNG_ZIP_ENTRIES) {
        throw new Error('Tệp Samsung Notes chứa quá nhiều mục (vượt giới hạn an toàn).');
      }
      const needed =
        file.name.endsWith('.page') || file.name === 'note.note' || file.name === 'pageIdInfo.dat';
      if (!needed) return false;
      totalUncompressed += file.originalSize;
      if (totalUncompressed > MAX_SAMSUNG_ZIP_BYTES) {
        throw new Error('Tệp Samsung Notes vượt quá giới hạn giải nén an toàn (128 MB).');
      }
      return true;
    },
  });
  const pageFiles = Object.keys(files).filter((k) => k.endsWith('.page'));
  if (pageFiles.length === 0 && !('note.note' in files)) {
    throw new Error('Không tìm thấy cấu trúc Samsung Notes (.sdocx) hợp lệ.');
  }

  const parsedTitle = files['note.note'] ? extractNoteTitle(files['note.note']) : '';
  const orderedIds = files['pageIdInfo.dat'] ? parsePageIdOrder(files['pageIdInfo.dat']) : [];

  const orderedEntries: string[] = [];
  for (const id of orderedIds) {
    const match = pageFiles.find((p) => p === `${id}.page` || p.endsWith(`/${id}.page`));
    if (match && !orderedEntries.includes(match)) orderedEntries.push(match);
  }
  for (const p of pageFiles) {
    if (!orderedEntries.includes(p)) orderedEntries.push(p);
  }

  const pages: Page[] = [];
  for (const entry of orderedEntries) {
    const parsed = parseSamsungPage(files[entry]);
    let pageW = parsed.width;
    for (const rs of parsed.rawStrokes) {
      for (const pt of rs.points) {
        if (pt.x + 24 > pageW) pageW = pt.x + 24;
      }
    }

    const scale = TARGET_WIDTH / Math.max(1, pageW);
    let targetH = Math.max(PAGE_DIMENSIONS.a4.height, Math.round(parsed.height * scale));
    const strokes: Stroke[] = parsed.rawStrokes.map((rs, sIdx) => {
      const points: StrokePoint[] = rs.points.map((pt, idx) => ({
        x: pt.x * scale,
        y: pt.y * scale,
        pressure: 0.5,
        tiltX: 0,
        tiltY: 0,
        t: sIdx * 200 + idx * 10,
      }));
      const bbox = computeBBox(points, 8);
      if (bbox.maxY + 24 > targetH) targetH = Math.ceil(bbox.maxY + 24);
      return {
        id: `samsung-${crypto.randomUUID()}`,
        tool: 'ballpoint',
        color: '#18181b',
        size: 3.0,
        opacity: 1,
        points,
        bbox,
      };
    });

    pages.push({
      id: `page-${crypto.randomUUID()}`,
      width: TARGET_WIDTH,
      height: Math.min(2800, targetH),
      template: 'ruled',
      lineSpacing: 32,
      strokes,
      textBlocks: [],
      imageBlocks: [],
    });
  }

  if (pages.length === 0) {
    pages.push({
      id: `page-${crypto.randomUUID()}`,
      width: PAGE_DIMENSIONS.a4.width,
      height: PAGE_DIMENSIONS.a4.height,
      template: 'ruled',
      lineSpacing: 32,
      strokes: [],
      textBlocks: [],
      imageBlocks: [],
    });
  }

  const fallbackTitle = fileName.replace(/\.(sdocx|zip)$/i, '') || 'Samsung Notes';
  const now = Date.now();
  return {
    id: `nb-${crypto.randomUUID()}`,
    title: parsedTitle || fallbackTitle,
    folderId: null,
    tags: ['samsung-notes'],
    coverColor: '#ea580c',
    defaultTemplate: 'ruled',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: now,
    updatedAt: now,
    pages,
  };
}
