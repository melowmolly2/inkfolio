export interface PlistUid {
  __uid: number;
}

export type PlistDict = { [key: string]: PlistValue };

export type PlistValue =
  | null
  | boolean
  | number
  | string
  | Uint8Array
  | PlistUid
  | PlistValue[]
  | PlistDict;

export function isPlistUid(val: PlistValue | undefined): val is PlistUid {
  return (
    typeof val === 'object' &&
    val !== null &&
    !Array.isArray(val) &&
    !(val instanceof Uint8Array) &&
    '__uid' in val
  );
}

export function isPlistDict(val: PlistValue | undefined): val is PlistDict {
  return (
    typeof val === 'object' &&
    val !== null &&
    !Array.isArray(val) &&
    !(val instanceof Uint8Array) &&
    !('__uid' in val)
  );
}

function readUIntBE(data: Uint8Array, offset: number, byteLen: number): number {
  let val = 0;
  for (let i = 0; i < byteLen; i++) {
    val = val * 256 + data[offset + i];
  }
  return val;
}

function decodeUtf16BE(data: Uint8Array, offset: number, byteLen: number): string {
  const codeUnits = Math.floor(byteLen / 2);
  let out = '';
  for (let i = 0; i < codeUnits; i++) {
    const code = (data[offset + i * 2] << 8) | data[offset + i * 2 + 1];
    out += String.fromCharCode(code);
  }
  return out;
}

function decodeAscii(data: Uint8Array, offset: number, byteLen: number): string {
  let out = '';
  for (let i = 0; i < byteLen; i++) {
    out += String.fromCharCode(data[offset + i]);
  }
  return out;
}

/**
 * Pure TypeScript Apple Binary Property List (`bplist00`) parser.
 */
export function parseBinaryPlist(data: Uint8Array): PlistValue {
  if (data.length < 40) {
    throw new Error('Dữ liệu bplist không hợp lệ (quá ngắn).');
  }
  const magic = decodeAscii(data, 0, 6);
  if (magic !== 'bplist') {
    throw new Error(`Không phải định dạng binary plist (${magic}).`);
  }

  const trailerOffset = data.length - 32;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const offsetSize = data[trailerOffset + 6];
  const objectRefSize = data[trailerOffset + 7];
  const numObjects = Number(view.getBigUint64(trailerOffset + 8, false));
  const topObject = Number(view.getBigUint64(trailerOffset + 16, false));
  const offsetTableOffset = Number(view.getBigUint64(trailerOffset + 24, false));

  const MAX_BPLIST_OBJECTS = 500_000;
  if (
    offsetSize === 0 ||
    offsetSize > 8 ||
    objectRefSize === 0 ||
    objectRefSize > 8 ||
    numObjects <= 0 ||
    numObjects > MAX_BPLIST_OBJECTS ||
    offsetTableOffset < 8 ||
    offsetTableOffset > trailerOffset ||
    offsetTableOffset + numObjects * offsetSize > trailerOffset
  ) {
    throw new Error('Bảng offset bplist không hợp lệ.');
  }

  const offsets = new Array<number>(numObjects);
  for (let i = 0; i < numObjects; i++) {
    offsets[i] = readUIntBE(data, offsetTableOffset + i * offsetSize, offsetSize);
  }

  const cache = new Map<number, PlistValue>();
  const visiting = new Set<number>();

  const readSizedInt = (pos: number): { value: number; nextPos: number } => {
    if (pos < 8 || pos >= offsetTableOffset) {
      throw new Error(`Integer marker out of bounds at ${pos}`);
    }
    const marker = data[pos];
    if ((marker & 0xf0) !== 0x10) {
      throw new Error(`Expected integer length marker at ${pos}`);
    }
    const sizeExp = marker & 0x0f;
    if (sizeExp > 3) {
      throw new Error(`Unsupported integer byte width 2^${sizeExp} at ${pos}`);
    }
    const byteCount = 1 << sizeExp;
    const start = pos + 1;
    if (start + byteCount > offsetTableOffset) {
      throw new Error(`Integer length overflows bplist data at ${pos}`);
    }
    let value: number;
    if (byteCount === 8) {
      value = Number(view.getBigInt64(start, false));
    } else {
      value = readUIntBE(data, start, byteCount);
    }
    return { value, nextPos: start + byteCount };
  };

  const readLength = (lowNibble: number, afterMarkerPos: number): { len: number; dataPos: number } => {
    if (lowNibble !== 0x0f) {
      return { len: lowNibble, dataPos: afterMarkerPos };
    }
    const { value, nextPos } = readSizedInt(afterMarkerPos);
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`Invalid bplist length ${value}`);
    }
    return { len: value, dataPos: nextPos };
  };

  const MAX_PLIST_DEPTH = 64;

  const parseObject = (index: number, depth = 0): PlistValue => {
    if (depth > MAX_PLIST_DEPTH) return null;
    if (index < 0 || index >= numObjects) return null;
    const cached = cache.get(index);
    if (cached !== undefined) return cached;
    if (visiting.has(index)) return null;
    visiting.add(index);

    const pos = offsets[index];
    if (pos < 8 || pos >= offsetTableOffset) {
      visiting.delete(index);
      return null;
    }

    const marker = data[pos];
    const kind = marker & 0xf0;
    const low = marker & 0x0f;
    let result: PlistValue = null;

    switch (kind) {
      case 0x00: {
        if (low === 0x08) result = false;
        else if (low === 0x09) result = true;
        else result = null;
        break;
      }
      case 0x10: {
        if (low > 3) break;
        const byteCount = 1 << low;
        if (pos + 1 + byteCount <= offsetTableOffset) {
          result =
            byteCount === 8
              ? Number(view.getBigInt64(pos + 1, false))
              : readUIntBE(data, pos + 1, byteCount);
        }
        break;
      }
      case 0x20: {
        const byteCount = 1 << low;
        if (byteCount === 4 && pos + 5 <= offsetTableOffset) {
          result = view.getFloat32(pos + 1, false);
        } else if (byteCount === 8 && pos + 9 <= offsetTableOffset) {
          result = view.getFloat64(pos + 1, false);
        }
        break;
      }
      case 0x30: {
        if (low === 0x03 && pos + 9 <= offsetTableOffset) {
          result = view.getFloat64(pos + 1, false);
        }
        break;
      }
      case 0x40: {
        const { len, dataPos } = readLength(low, pos + 1);
        result = data.slice(dataPos, Math.min(offsetTableOffset, dataPos + len));
        break;
      }
      case 0x50: {
        const { len, dataPos } = readLength(low, pos + 1);
        result = decodeAscii(data, dataPos, Math.min(len, offsetTableOffset - dataPos));
        break;
      }
      case 0x60: {
        const { len, dataPos } = readLength(low, pos + 1);
        const bytes = Math.min(len * 2, offsetTableOffset - dataPos);
        result = decodeUtf16BE(data, dataPos, bytes);
        break;
      }
      case 0x80: {
        const byteCount = low + 1;
        if (byteCount <= 8 && pos + 1 + byteCount <= offsetTableOffset) {
          result = { __uid: readUIntBE(data, pos + 1, byteCount) };
        }
        break;
      }
      case 0xa0:
      case 0xc0: {
        const { len, dataPos } = readLength(low, pos + 1);
        const arr: PlistValue[] = [];
        // Register placeholder early for cyclic object graphs
        cache.set(index, arr);
        for (let i = 0; i < len; i++) {
          const refPos = dataPos + i * objectRefSize;
          if (refPos + objectRefSize > offsetTableOffset) break;
          const refIdx = readUIntBE(data, refPos, objectRefSize);
          arr.push(parseObject(refIdx, depth + 1));
        }
        visiting.delete(index);
        return arr;
      }
      case 0xd0: {
        const { len, dataPos } = readLength(low, pos + 1);
        const dict: PlistDict = Object.create(null) as PlistDict;
        cache.set(index, dict);
        const valsBase = dataPos + len * objectRefSize;
        for (let i = 0; i < len; i++) {
          const kPos = dataPos + i * objectRefSize;
          const vPos = valsBase + i * objectRefSize;
          if (vPos + objectRefSize > offsetTableOffset) break;
          const kObj = parseObject(readUIntBE(data, kPos, objectRefSize), depth + 1);
          const val = parseObject(readUIntBE(data, vPos, objectRefSize), depth + 1);
          if (
            typeof kObj !== 'string' &&
            typeof kObj !== 'number' &&
            typeof kObj !== 'boolean'
          ) {
            continue;
          }
          const key = typeof kObj === 'string' ? kObj : String(kObj);
          if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
          dict[key] = val;
        }
        visiting.delete(index);
        return dict;
      }
      default:
        result = null;
    }

    cache.set(index, result);
    visiting.delete(index);
    return result;
  };

  return parseObject(topObject);
}

/**
 * Helper around Apple NSKeyedArchiver (`$objects` / `$top`) plists.
 */
export class KeyedArchive {
  private readonly objects: PlistValue[];
  readonly root: PlistDict;

  constructor(plistRoot: PlistValue) {
    if (!isPlistDict(plistRoot)) {
      throw new Error('NSKeyedArchiver gốc không phải Dictionary.');
    }
    const objs = plistRoot.$objects;
    const top = plistRoot.$top;
    if (!Array.isArray(objs) || !isPlistDict(top)) {
      throw new Error('Thiếu $objects hoặc $top trong NSKeyedArchiver.');
    }
    this.objects = objs;
    const rawRoot = top.root ?? Object.values(top)[0];
    const resolvedRoot = this.getDict(rawRoot);
    if (!resolvedRoot) {
      throw new Error('Không tìm thấy root object trong NSKeyedArchiver.');
    }
    this.root = resolvedRoot;
  }

  deref(val: PlistValue | undefined): PlistValue | undefined {
    let cur = val;
    for (let hop = 0; hop < 16 && isPlistUid(cur); hop++) {
      cur = this.objects[cur.__uid];
    }
    return cur;
  }

  getDict(val: PlistValue | undefined): PlistDict | null {
    const resolved = this.deref(val);
    return isPlistDict(resolved) ? resolved : null;
  }

  getBytes(val: PlistValue | undefined): Uint8Array | null {
    const resolved = this.deref(val);
    if (resolved instanceof Uint8Array) return resolved;
    if (isPlistDict(resolved)) {
      const nested = this.deref(resolved['NS.data'] ?? resolved['NS.bytes']);
      if (nested instanceof Uint8Array) return nested;
    }
    return null;
  }

  getString(val: PlistValue | undefined): string | null {
    const resolved = this.deref(val);
    if (typeof resolved === 'string') return resolved;
    if (isPlistDict(resolved)) {
      const nsStr = this.deref(resolved['NS.string']);
      if (typeof nsStr === 'string') return nsStr;
    }
    return null;
  }

  getNumber(val: PlistValue | undefined): number | null {
    const resolved = this.deref(val);
    return typeof resolved === 'number' && Number.isFinite(resolved) ? resolved : null;
  }

  getArray(val: PlistValue | undefined): PlistValue[] {
    const resolved = this.deref(val);
    if (Array.isArray(resolved)) return resolved;
    if (isPlistDict(resolved)) {
      const nsArr = this.deref(resolved['NS.objects']);
      if (Array.isArray(nsArr)) return nsArr;
    }
    return [];
  }
}
