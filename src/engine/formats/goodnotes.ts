import { unzipSync } from 'fflate';
import type { Notebook, Page, PenTool, Stroke, StrokePoint } from '../../types/note';
import { PAGE_DIMENSIONS } from '../../types/note';
import { computeBBox } from '../strokeRenderer';

const TARGET_WIDTH = PAGE_DIMENSIONS.a4.width;
const A4_PT_W = 595.28;
const A4_PT_H = 841.89;
const MAX_COORD = 2000;
const MAX_WIDTH = 60;

interface ProtoField {
  number: number;
  wireType: number;
  value: number | Uint8Array;
}

function readVarint(buf: Uint8Array, startPos: number): { value: number; nextPos: number } {
  let result = 0;
  let multiplier = 1;
  let pos = startPos;
  for (let i = 0; i < 10; i++) {
    if (pos >= buf.length) {
      throw new Error('Protobuf varint vượt quá giới hạn dữ liệu.');
    }
    const b = buf[pos++];
    result += (b & 0x7f) * multiplier;
    if ((b & 0x80) === 0) {
      return { value: result, nextPos: pos };
    }
    multiplier *= 128;
  }
  throw new Error('Protobuf varint quá dài.');
}

function parseProtoMessage(buf: Uint8Array): ProtoField[] {
  const fields: ProtoField[] = [];
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let pos = 0;

  while (pos < buf.length) {
    const { value: key, nextPos } = readVarint(buf, pos);
    pos = nextPos;
    const number = Math.floor(key / 8);
    const wireType = key & 7;
    if (number === 0) {
      throw new Error('Protobuf field number 0 không hợp lệ.');
    }

    if (wireType === 0) {
      const res = readVarint(buf, pos);
      pos = res.nextPos;
      fields.push({ number, wireType, value: res.value });
    } else if (wireType === 1) {
      if (pos + 8 > buf.length) throw new Error('Protobuf fixed64 bị cắt.');
      const val = view.getFloat64(pos, true);
      pos += 8;
      fields.push({ number, wireType, value: val });
    } else if (wireType === 2) {
      const lenRes = readVarint(buf, pos);
      pos = lenRes.nextPos;
      if (pos + lenRes.value > buf.length) throw new Error('Protobuf bytes bị cắt.');
      const bytes = buf.subarray(pos, pos + lenRes.value);
      pos += lenRes.value;
      fields.push({ number, wireType, value: bytes });
    } else if (wireType === 5) {
      if (pos + 4 > buf.length) throw new Error('Protobuf fixed32 bị cắt.');
      const val = view.getFloat32(pos, true);
      pos += 4;
      fields.push({ number, wireType, value: val });
    } else {
      throw new Error(`Protobuf wireType ${wireType} chưa hỗ trợ.`);
    }
  }

  return fields;
}

function fieldsByNumber(buf: Uint8Array): Map<number, ProtoField[]> {
  const map = new Map<number, ProtoField[]>();
  for (const f of parseProtoMessage(buf)) {
    const list = map.get(f.number);
    if (list) list.push(f);
    else map.set(f.number, [f]);
  }
  return map;
}

function splitDelimited(buf: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const { value: len, nextPos } = readVarint(buf, pos);
    pos = nextPos;
    if (pos + len > buf.length) {
      throw new Error(`Record tại ${pos} vượt kích thước buffer.`);
    }
    out.push(buf.subarray(pos, pos + len));
    pos += len;
  }
  return out;
}

function lz4BlockDecompress(src: Uint8Array, expectedSize: number): Uint8Array {
  const out = new Uint8Array(expectedSize);
  let outPos = 0;
  let pos = 0;

  while (pos < src.length) {
    const token = src[pos++];
    let litLen = token >> 4;
    if (litLen === 15) {
      while (pos < src.length) {
        const b = src[pos++];
        litLen += b;
        if (b !== 255) break;
      }
    }
    for (let i = 0; i < litLen && pos < src.length && outPos < expectedSize; i++) {
      out[outPos++] = src[pos++];
    }
    if (pos >= src.length) break;

    if (pos + 2 > src.length) break;
    const offset = src[pos] | (src[pos + 1] << 8);
    pos += 2;
    if (offset === 0) throw new Error('LZ4 match offset = 0.');

    let matchLen = (token & 0x0f) + 4;
    if ((token & 0x0f) === 15) {
      while (pos < src.length) {
        const b = src[pos++];
        matchLen += b;
        if (b !== 255) break;
      }
    }

    const start = outPos - offset;
    if (start < 0) throw new Error('LZ4 match trước vùng đệm đầu ra.');
    for (let i = 0; i < matchLen && outPos < expectedSize; i++) {
      out[outPos++] = out[start + i];
    }
  }

  return outPos === out.length ? out : out.slice(0, outPos);
}

const MAX_LZ4_BLOCK_BYTES = 32 * 1024 * 1024;
const MAX_LZ4_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_GOODNOTES_LZ4_NOTEBOOK_BYTES = 128 * 1024 * 1024;

class GoodNotesBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoodNotesBudgetError';
  }
}

interface Lz4Budget {
  used: number;
  limit: number;
}

function appleLz4Decompress(buf: Uint8Array, budget?: Lz4Budget): Uint8Array {
  const chunks: Uint8Array[] = [];
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let pos = 0;
  let totalDecoded = 0;
  let totalAllocated = 0;

  while (pos + 4 <= buf.length) {
    const m0 = buf[pos];
    const m1 = buf[pos + 1];
    const m2 = buf[pos + 2];
    const m3 = buf[pos + 3];
    // 'bv4' = 0x62, 0x76, 0x34
    if (m0 !== 0x62 || m1 !== 0x76 || m2 !== 0x34) {
      throw new Error(`Header LZ4 Apple không hợp lệ tại vị trí ${pos}.`);
    }
    if (m3 === 0x24) {
      // bv4$ end marker
      break;
    }
    if (m3 === 0x31) {
      // bv41 compressed block
      if (pos + 12 > buf.length) break;
      const decSize = view.getUint32(pos + 4, true);
      const compSize = view.getUint32(pos + 8, true);
      if (budget && budget.used + decSize > budget.limit) {
        throw new GoodNotesBudgetError('Dữ liệu nét vẽ GoodNotes vượt giới hạn giải nén LZ4 an toàn.');
      }
      if (
        decSize > MAX_LZ4_BLOCK_BYTES ||
        totalAllocated + decSize > MAX_LZ4_TOTAL_BYTES ||
        pos + 12 + compSize > buf.length ||
        (compSize === 0 && decSize > 0) ||
        decSize > compSize * 255 + 16
      ) {
        throw new Error('Khối dữ liệu LZ4 Apple bị lỗi hoặc vượt giới hạn kích thước.');
      }
      if (budget) {
        budget.used += decSize;
      }
      totalAllocated += decSize;
      const src = buf.subarray(pos + 12, pos + 12 + compSize);
      const decoded = lz4BlockDecompress(src, decSize);
      if (decoded.length !== decSize) {
        throw new Error('Kích thước giải nén LZ4 Apple không khớp với header.');
      }
      chunks.push(decoded);
      totalDecoded += decoded.length;
      pos += 12 + compSize;
    } else if (m3 === 0x2d) {
      // bv4- raw uncompressed block
      if (pos + 8 > buf.length) break;
      const size = view.getUint32(pos + 4, true);
      if (budget && budget.used + size > budget.limit) {
        throw new GoodNotesBudgetError('Dữ liệu nét vẽ GoodNotes vượt giới hạn giải nén LZ4 an toàn.');
      }
      if (totalAllocated + size > MAX_LZ4_TOTAL_BYTES || pos + 8 + size > buf.length) {
        throw new Error('Khối dữ liệu LZ4 thô bị lỗi hoặc vượt giới hạn kích thước.');
      }
      if (budget) budget.used += size;
      totalAllocated += size;
      chunks.push(buf.subarray(pos + 8, pos + 8 + size));
      totalDecoded += size;
      pos += 8 + size;
    } else {
      throw new Error(`Magic LZ4 lạ: bv4${String.fromCharCode(m3)}`);
    }
  }

  const out = new Uint8Array(totalDecoded);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

type Triplet = [number, number, number];

function isPlausible(x: number, y: number, w: number): boolean {
  return (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(w) &&
    x >= 0 &&
    x <= MAX_COORD &&
    y >= 0 &&
    y <= MAX_COORD &&
    w > 0.01 &&
    w <= MAX_WIDTH
  );
}

function isBreak(x: number, y: number): boolean {
  return Math.abs(x) < 0.01 && Math.abs(y) < 0.01;
}

function splitSubpaths(path: Triplet[]): Triplet[][] {
  const out: Triplet[][] = [[]];
  for (const t of path) {
    if (isBreak(t[0], t[1])) {
      if (out[out.length - 1].length > 0) out.push([]);
    } else {
      out[out.length - 1].push(t);
    }
  }
  return out.filter((s) => s.length > 0);
}

interface TplSection {
  kind: 'scalar' | 'array' | 'struct_array';
  spec: string;
  numbers?: number[];
  structs?: number[][];
}

function parseTplSignature(sig: string): { kind: 'scalar' | 'array' | 'struct_array'; spec: string }[] {
  const tokens: { kind: 'scalar' | 'array' | 'struct_array'; spec: string }[] = [];
  let i = 0;
  while (i < sig.length) {
    if (sig.startsWith('A(S(', i)) {
      const j = sig.indexOf(')', i + 4);
      if (j === -1) throw new Error(`Invalid struct signature in ${sig}`);
      tokens.push({ kind: 'struct_array', spec: sig.slice(i + 4, j) });
      i = j + 2;
    } else if (sig.startsWith('A(', i)) {
      const ch = sig[i + 2];
      const j = sig.indexOf(')', i);
      if (j === -1 || !ch) throw new Error(`Invalid array signature in ${sig}`);
      tokens.push({ kind: 'array', spec: ch });
      i = j + 1;
    } else {
      const ch = sig[i++];
      if (ch !== 'v' && ch !== 'u' && ch !== 'f') {
        throw new Error(`Unknown tpl token ${ch} in ${sig}`);
      }
      tokens.push({ kind: 'scalar', spec: ch });
    }
  }
  return tokens;
}

function parseTpl(blob: Uint8Array): TplSection[] {
  if (
    blob.length < 10 ||
    blob[0] !== 0x74 ||
    blob[1] !== 0x70 ||
    blob[2] !== 0x6c ||
    blob[3] !== 0x00
  ) {
    throw new Error('Geometry blob không có header tpl.');
  }
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const total = view.getUint32(4, true);
  if (total !== blob.length) {
    throw new Error(`tpl length mismatch ${total} != ${blob.length}`);
  }
  const end = blob.indexOf(0, 8);
  if (end === -1) throw new Error('Thiếu chuỗi chữ ký tpl.');

  let sig = '';
  for (let i = 8; i < end; i++) sig += String.fromCharCode(blob[i]);
  let pos = end + 1;

  const sections: TplSection[] = [];
  for (const tok of parseTplSignature(sig)) {
    if (tok.kind === 'scalar') {
      const byteSize = tok.spec === 'v' ? 2 : 4;
      if (pos + byteSize > blob.length) {
        throw new Error('Dữ liệu scalar tpl bị cắt.');
      }
      if (tok.spec === 'v') {
        sections.push({ kind: 'scalar', spec: 'v', numbers: [view.getUint16(pos, true)] });
      } else {
        sections.push({ kind: 'scalar', spec: tok.spec, numbers: [view.getFloat32(pos, true)] });
      }
      pos += byteSize;
    } else if (tok.kind === 'array') {
      if (pos + 4 > blob.length) throw new Error('Thiếu độ dài mảng tpl.');
      const count = view.getUint32(pos, true);
      pos += 4;
      const elemBytes = tok.spec === 'v' ? 2 : 4;
      if (count > 1_000_000 || count * elemBytes > blob.length - pos) {
        throw new Error('Độ dài mảng tpl vượt quá kích thước dữ liệu.');
      }
      const vals = new Array<number>(count);
      if (tok.spec === 'v') {
        for (let i = 0; i < count; i++) {
          vals[i] = view.getUint16(pos, true);
          pos += 2;
        }
      } else {
        for (let i = 0; i < count; i++) {
          vals[i] = view.getFloat32(pos, true);
          pos += 4;
        }
      }
      sections.push({ kind: 'array', spec: tok.spec, numbers: vals });
    } else {
      if (pos + 4 > blob.length) throw new Error('Thiếu độ dài struct_array tpl.');
      const count = view.getUint32(pos, true);
      pos += 4;
      const width = tok.spec.length;
      let strideBytes = 0;
      for (let j = 0; j < width; j++) {
        strideBytes += tok.spec[j] === 'v' ? 2 : 4;
      }
      if (count > 1_000_000 || strideBytes === 0 || count * strideBytes > blob.length - pos) {
        throw new Error('Độ dài struct_array tpl vượt quá kích thước dữ liệu.');
      }
      const structs: number[][] = new Array(count);
      for (let i = 0; i < count; i++) {
        const tuple = new Array<number>(width);
        for (let j = 0; j < width; j++) {
          tuple[j] = tok.spec[j] === 'v' ? view.getUint16(pos, true) : view.getFloat32(pos, true);
          pos += tok.spec[j] === 'v' ? 2 : 4;
        }
        structs[i] = tuple;
      }
      sections.push({ kind: 'struct_array', spec: tok.spec, structs });
    }
  }
  return sections;
}

function scanFallback(blob: Uint8Array): Triplet[] {
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  let off = 8;
  while (off + 24 <= blob.length) {
    const run: Triplet[] = [];
    let pos = off;
    while (pos + 12 <= blob.length) {
      const x = view.getFloat32(pos, true);
      const y = view.getFloat32(pos + 4, true);
      const w = view.getFloat32(pos + 8, true);
      if (!isPlausible(x, y, w)) break;
      run.push([x, y, w]);
      pos += 12;
    }
    if (run.length >= 2) return run;
    off += 4;
  }
  return [];
}

function extractPath(blob: Uint8Array): { path: Triplet[]; constantWidth: boolean } {
  let sections: TplSection[];
  try {
    sections = parseTpl(blob);
  } catch {
    return { path: scanFallback(blob), constantWidth: false };
  }

  let scalarWidth: number | null = null;
  const flagBits = new Set<number>();

  for (const s of sections) {
    if (s.kind === 'scalar' && s.spec === 'u' && s.numbers && scalarWidth === null) {
      scalarWidth = s.numbers[0];
    } else if (s.kind === 'array' && s.spec === 'v' && s.numbers && flagBits.size === 0) {
      for (const f of s.numbers) flagBits.add(f);
    }
  }

  let hasTilt = false;
  for (const f of flagBits) {
    if ((f & 4) !== 0) {
      hasTilt = true;
      break;
    }
  }

  const ptOk = (x: number, y: number, w: number) => isPlausible(x, y, w) || isBreak(x, y);

  for (const s of sections) {
    if (s.kind !== 'array' || s.spec !== 'u' || !s.numbers || s.numbers.length < 6) continue;
    const vals = s.numbers;

    // 9-float pairs
    if (vals.length >= 9 && vals.length % 9 === 0) {
      let allMatch = true;
      const groups: number[][] = [];
      for (let i = 0; i < vals.length; i += 9) {
        const g = vals.slice(i, i + 9);
        groups.push(g);
        if (!ptOk(g[0], g[1], g[2]) || !ptOk(g[3], g[4], g[5])) {
          allMatch = false;
          break;
        }
      }
      const zeroTrail = groups.every((g) => isBreak(g[6], g[7]));
      if (allMatch && (hasTilt || zeroTrail)) {
        const path: Triplet[] = [];
        for (const g of groups) {
          for (const t of [
            [g[0], g[1], g[2]] as Triplet,
            [g[3], g[4], g[5]] as Triplet,
          ]) {
            const last = path[path.length - 1];
            if (!last || Math.abs(last[0] - t[0]) > 1e-6 || Math.abs(last[1] - t[1]) > 1e-6) {
              path.push(t);
            }
          }
        }
        if (path.filter((t) => !isBreak(t[0], t[1])).length >= 2) {
          return { path, constantWidth: false };
        }
      }
    }

    // Flat (x, y, w) triplets
    if (!hasTilt && vals.length % 3 === 0) {
      const triplets: Triplet[] = [];
      let allValid = true;
      for (let i = 0; i < vals.length; i += 3) {
        const x = vals[i];
        const y = vals[i + 1];
        const w = vals[i + 2];
        if (!isPlausible(x, y, w)) {
          allValid = false;
          break;
        }
        triplets.push([x, y, w]);
      }
      if (allValid && triplets.length >= 2) {
        return { path: triplets, constantWidth: false };
      }
    }
  }

  const w = scalarWidth !== null && scalarWidth > 0 && scalarWidth <= MAX_WIDTH ? scalarWidth : 1.0;
  const structArrays = sections
    .filter((s) => s.kind === 'struct_array' && s.structs && s.structs.length > 0)
    .sort((a, b) => (b.structs?.length ?? 0) - (a.structs?.length ?? 0) || b.spec.length - a.spec.length);

  for (const sa of structArrays) {
    const vals = sa.structs ?? [];
    const n = sa.spec.length;
    for (const [i, j, k, l] of [
      [0, 1, 2, 3],
      [1, 2, 6, 7],
    ]) {
      if (Math.max(k, l) >= n) continue;
      const pts: Triplet[] = vals.map((t) => [t[i], t[j], w]);
      const tail = vals[vals.length - 1];
      pts.push([tail[k], tail[l], w]);
      if (pts.every(([x, y]) => x >= 0 && x <= MAX_COORD && y >= 0 && y <= MAX_COORD)) {
        return { path: pts, constantWidth: true };
      }
    }
    if (n === 2 && vals.length >= 2) {
      const pts: Triplet[] = vals.map((t) => [t[0], t[1], w]);
      if (pts.every(([x, y]) => x >= 0 && x <= MAX_COORD && y >= 0 && y <= MAX_COORD)) {
        return { path: pts, constantWidth: true };
      }
    }
  }

  return { path: [], constantWidth: scalarWidth !== null };
}

function asciiField(fields: Map<number, ProtoField[]>, num: number): string | null {
  const arr = fields.get(num);
  if (!arr) return null;
  for (const f of arr) {
    if (f.value instanceof Uint8Array) {
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(f.value);
      } catch {
        return null;
      }
    }
  }
  return null;
}

function contentUuidFromEntity(entity: string): string | null {
  const idx = entity.lastIndexOf('-');
  if (idx <= 0 || idx === entity.length - 1) return null;
  const head = entity.slice(0, idx);
  const tail = entity.slice(idx + 1);
  if (!/^[0-9a-fA-F]+$/.test(tail)) return null;
  const nextVal = BigInt(`0x${tail}`) + 1n;
  return `${head}-${nextVal.toString(16).toUpperCase().padStart(tail.length, '0')}`;
}

function getEventsPageModel(
  files: Record<string, Uint8Array>
): { pageUuid: string; size: [number, number] | null }[] | null {
  const eventsRaw = files['index.events.pb'];
  if (!eventsRaw) return null;

  let records: Uint8Array[];
  try {
    records = splitDelimited(eventsRaw);
  } catch {
    return null;
  }

  const papers = new Map<string, [number, number]>();
  const created: { order: string; entity: string; paper: string | null }[] = [];

  for (const rec of records) {
    try {
      const fields = fieldsByNumber(rec);
      const f2 = fields.get(2)?.[0]?.value;
      const f54 = fields.get(54)?.[0]?.value;
      if (f2 instanceof Uint8Array) {
        const body = fieldsByNumber(f2);
        const paperUuid = asciiField(body, 2);
        const f8 = body.get(8)?.[0]?.value;
        if (paperUuid && f8 instanceof Uint8Array) {
          const dims = fieldsByNumber(f8);
          const w = dims.get(1)?.[0]?.value;
          const h = dims.get(2)?.[0]?.value;
          if (typeof w === 'number' && typeof h === 'number' && w > 0 && w <= MAX_COORD && h > 0 && h <= MAX_COORD) {
            papers.set(paperUuid, [w, h]);
          }
        }
      } else if (f54 instanceof Uint8Array) {
        const body = fieldsByNumber(f54);
        const entity = asciiField(body, 2);
        const f4 = body.get(4)?.[0]?.value;
        const f3 = body.get(3)?.[0]?.value;
        const order = f4 instanceof Uint8Array ? asciiField(fieldsByNumber(f4), 1) : null;
        const paper = f3 instanceof Uint8Array ? asciiField(fieldsByNumber(f3), 1) : null;
        if (entity) {
          created.push({ order: order ?? '', entity, paper });
        }
      }
    } catch {
      // Skip unrecognized event record
    }
  }

  if (created.length === 0) return null;
  created.sort((a, b) => a.order.localeCompare(b.order));
  const model: { pageUuid: string; size: [number, number] | null }[] = [];
  for (const c of created) {
    const contentId = contentUuidFromEntity(c.entity);
    if (contentId) {
      model.push({ pageUuid: contentId, size: c.paper ? (papers.get(c.paper) ?? null) : null });
    }
  }
  return model.length > 0 ? model : null;
}

function getFallbackPageOrder(files: Record<string, Uint8Array>, memberIds: string[]): string[] {
  const memberSet = new Set(memberIds);
  const idxRaw = files['index.notes.pb'];
  if (idxRaw) {
    try {
      const ordered: string[] = [];
      for (const rec of splitDelimited(idxRaw)) {
        const fields = fieldsByNumber(rec);
        for (const f of fields.get(1) ?? []) {
          if (f.value instanceof Uint8Array) {
            const uid = new TextDecoder().decode(f.value);
            if (memberSet.has(uid) && !ordered.includes(uid)) {
              ordered.push(uid);
            }
          }
        }
      }
      if (ordered.length > 0) {
        return [...ordered, ...memberIds.filter((id) => !ordered.includes(id))];
      }
    } catch {
      // Fallback to sorted UUIDs
    }
  }
  return [...memberIds].sort();
}

function toHexColor(r01: number, g01: number, b01: number): string {
  const hex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${hex(r01)}${hex(g01)}${hex(b01)}`;
}

function parseGoodNotesPageStrokes(raw: Uint8Array, scale: number, lz4Budget?: Lz4Budget): Stroke[] {
  if (raw.length === 0) return [];
  let records: Uint8Array[];
  try {
    records = splitDelimited(raw);
  } catch {
    return [];
  }

  const strokes: Stroke[] = [];
  for (const rec of records) {
    try {
      const top = fieldsByNumber(rec);
      const strokeBytes = top.get(7)?.[0]?.value;
      if (!(strokeBytes instanceof Uint8Array)) continue;

      const fields = fieldsByNumber(strokeBytes);
      const geomCompressed = fields.get(2)?.[0]?.value;
      if (!(geomCompressed instanceof Uint8Array)) continue;

      const blob = appleLz4Decompress(geomCompressed, lz4Budget);
      const { path, constantWidth } = extractPath(blob);
      if (path.length === 0) continue;

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      const colBytes = fields.get(4)?.[0]?.value;
      if (colBytes instanceof Uint8Array) {
        for (const [num, arr] of fieldsByNumber(colBytes).entries()) {
          const val = arr[0]?.value;
          if (typeof val !== 'number') continue;
          if (num === 1) r = val;
          else if (num === 2) g = val;
          else if (num === 3) b = val;
          else if (num === 4) a = val;
        }
      }
      const alpha = a > 0 ? Math.min(1, a) : 1;

      const f5 = fields.get(5)?.[0]?.value;
      const f3 = fields.get(3)?.[0]?.value;
      const isHighlighter = f5 === 1;
      const tool: PenTool = isHighlighter
        ? 'highlighter'
        : f3 === 5
          ? 'pencil'
          : f3 === 1
            ? 'fountain'
            : 'ballpoint';

      for (const sub of splitSubpaths(path)) {
        if (sub.length === 0) continue;
        let maxW = 0;
        for (const pt of sub) {
          if (pt[2] > maxW) maxW = pt[2];
        }
        const scaledWidth = Math.max(1.2, maxW * scale);
        const baseSize = isHighlighter
          ? Math.max(5, Math.min(22, scaledWidth / 3))
          : Math.max(1.4, Math.min(16, scaledWidth));

        const points: StrokePoint[] = sub.map(([x, y, w], idx) => ({
          x: x * scale,
          y: y * scale,
          pressure: constantWidth ? 0.5 : Math.max(0.18, Math.min(1, (w * scale) / Math.max(1.2, baseSize))),
          tiltX: 0,
          tiltY: 0,
          t: idx * 12,
        }));

        strokes.push({
          id: `goodnotes-${crypto.randomUUID()}`,
          tool,
          color: toHexColor(r, g, b),
          size: baseSize,
          opacity: isHighlighter ? (alpha >= 0.99 ? 0.42 : alpha) : alpha,
          points,
          bbox: computeBBox(points, Math.max(8, baseSize * 2)),
          usePressure: !constantWidth && !isHighlighter,
        });
      }
    } catch (err) {
      if (err instanceof GoodNotesBudgetError) throw err;
      // Skip unreadable stroke record
    }
  }
  return strokes;
}

const MAX_GOODNOTES_ZIP_BYTES = 128 * 1024 * 1024;
const MAX_GOODNOTES_ZIP_ENTRIES = 5000;

/**
 * Import a GoodNotes 5 / 6 `.goodnotes` package (ZIP + protobuf records + bv41/bv4- LZ4 + tpl blobs).
 */
export function importGoodNotesBuffer(
  buffer: Uint8Array,
  fileName = 'goodnotes.goodnotes',
  options?: { maxLz4Bytes?: number }
): Notebook {
  let totalUncompressed = 0;
  let entryCount = 0;
  const files = unzipSync(buffer, {
    filter(file) {
      entryCount++;
      if (entryCount > MAX_GOODNOTES_ZIP_ENTRIES) {
        throw new Error('Tệp GoodNotes chứa quá nhiều mục (vượt giới hạn an toàn).');
      }
      totalUncompressed += file.originalSize;
      if (totalUncompressed > MAX_GOODNOTES_ZIP_BYTES) {
        throw new Error('Tệp GoodNotes vượt quá giới hạn giải nén an toàn (128 MB).');
      }
      return true;
    },
  });
  const memberIds = Object.keys(files)
    .filter((k) => k.startsWith('notes/') && !k.endsWith('/'))
    .map((k) => k.slice('notes/'.length));

  const hasMetadata = 'index.notes.pb' in files || 'schema.pb' in files || 'index.events.pb' in files;
  if (memberIds.length === 0 && !hasMetadata) {
    throw new Error('Không tìm thấy cấu trúc sổ tay GoodNotes (.goodnotes) hợp lệ.');
  }

  const memberSet = new Set(memberIds);
  const eventModel = getEventsPageModel(files);
  let pageList: { pageUuid: string; size: [number, number] | null }[];

  if (eventModel && eventModel.some((m) => memberSet.has(m.pageUuid))) {
    const claimed = new Set(eventModel.map((m) => m.pageUuid));
    const extras = getFallbackPageOrder(files, memberIds)
      .filter((id) => !claimed.has(id))
      .map((id) => ({ pageUuid: id, size: null as [number, number] | null }));
    pageList = [...eventModel, ...extras];
  } else {
    pageList = getFallbackPageOrder(files, memberIds).map((id) => ({ pageUuid: id, size: null }));
  }

  const pages: Page[] = [];
  const lz4Budget: Lz4Budget = {
    used: 0,
    limit: options?.maxLz4Bytes ?? MAX_GOODNOTES_LZ4_NOTEBOOK_BYTES,
  };
  for (const entry of pageList) {
    const [rawW, rawH] = entry.size ?? [A4_PT_W, A4_PT_H];
    const scale = TARGET_WIDTH / Math.max(1, rawW);
    const pageRaw = files[`notes/${entry.pageUuid}`] ?? new Uint8Array(0);
    const strokes = parseGoodNotesPageStrokes(pageRaw, scale, lz4Budget);

    let maxBottom = Math.round(rawH * scale);
    for (const s of strokes) {
      if (s.bbox.maxY + 24 > maxBottom) {
        maxBottom = Math.ceil(s.bbox.maxY + 24);
      }
    }

    pages.push({
      id: `page-${crypto.randomUUID()}`,
      width: TARGET_WIDTH,
      height: Math.min(2600, maxBottom),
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

  const title = fileName.replace(/\.(goodnotes|zip)$/i, '') || 'Sổ tay GoodNotes';
  const now = Date.now();
  return {
    id: `nb-${crypto.randomUUID()}`,
    title,
    folderId: null,
    tags: ['goodnotes'],
    coverColor: '#7c3aed',
    defaultTemplate: 'ruled',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: now,
    updatedAt: now,
    pages,
  };
}
