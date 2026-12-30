import { unzipSync } from 'fflate';
import type { Notebook, Page, PenTool, Stroke, StrokePoint, TextBlock } from '../../types/note';
import { PAGE_DIMENSIONS } from '../../types/note';
import { computeBBox } from '../strokeRenderer';
import { KeyedArchive, parseBinaryPlist, type PlistDict } from './bplist';

const TARGET_WIDTH = PAGE_DIMENSIONS.a4.width;

function toHexColor(r: number, g: number, b: number): string {
  const hex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function unpackInt32LE(bytes: Uint8Array | null): number[] {
  if (!bytes || bytes.byteLength < 4) return [];
  const count = Math.floor(bytes.byteLength / 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    out[i] = view.getInt32(i * 4, true);
  }
  return out;
}

function unpackFloat32LE(bytes: Uint8Array | null): number[] {
  if (!bytes || bytes.byteLength < 4) return [];
  const count = Math.floor(bytes.byteLength / 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    out[i] = view.getFloat32(i * 4, true);
  }
  return out;
}

function bezierSampleCount(pointCount: number): number {
  if (pointCount >= 4 && (pointCount - 1) % 3 === 0) {
    return Math.floor((pointCount - 1) / 3) + 1;
  }
  return pointCount;
}

function mapStrokeNumbers(uuids: Uint8Array, curveCount: number, styleCount: number): number[] {
  if (uuids.length === curveCount * 16 && styleCount > 0 && styleCount !== curveCount) {
    let strokeIdx = 0;
    const numbers = new Array<number>(curveCount);
    for (let i = 0; i < curveCount; i++) {
      if (i > 0) {
        let same = true;
        const base = i * 16;
        const prev = base - 16;
        for (let b = 0; b < 16; b++) {
          if (uuids[base + b] !== uuids[prev + b]) {
            same = false;
            break;
          }
        }
        if (!same) strokeIdx++;
      }
      numbers[i] = strokeIdx;
    }
    if (numbers.length > 0 && numbers[numbers.length - 1] + 1 === styleCount) {
      return numbers;
    }
  }
  return Array.from({ length: curveCount }, (_, i) => i);
}

function parseSpatialHashStrokes(
  archive: KeyedArchive,
  spatialHash: PlistDict,
  pageHeightDoc: number,
  scale: number,
  strokesByPage: Map<number, Stroke[]>
): void {
  const counts = unpackInt32LE(archive.getBytes(spatialHash.curvesnumpoints));
  const pointsBlob = unpackFloat32LE(archive.getBytes(spatialHash.curvespoints));
  const widths = unpackFloat32LE(archive.getBytes(spatialHash.curveswidth));
  const forces = unpackFloat32LE(archive.getBytes(spatialHash.curvesforces));
  const colors = archive.getBytes(spatialHash.curvescolors) ?? new Uint8Array(0);
  const styles = archive.getBytes(spatialHash.curvesstyles) ?? new Uint8Array(0);
  const uuids = archive.getBytes(spatialHash.curveUUIDs) ?? new Uint8Array(0);

  if (counts.length === 0 || pointsBlob.length < 2) return;

  const strokeNums = mapStrokeNumbers(uuids, counts.length, styles.length);
  const sampleCounts = counts.map((c) => bezierSampleCount(Math.max(0, c)));
  const totalSamples = sampleCounts.reduce((acc, v) => acc + v, 0);
  const hasForces = forces.length === totalSamples && totalSamples > 0;

  let ptFloatIdx = 0;
  let forceIdx = 0;

  for (let cIdx = 0; cIdx < counts.length; cIdx++) {
    const rawCount = counts[cIdx];
    const sampleCount = sampleCounts[cIdx];
    if (rawCount <= 0) {
      forceIdx += sampleCount;
      continue;
    }

    const rawPts: { x: number; y: number }[] = [];
    for (let k = 0; k < rawCount; k++) {
      if (ptFloatIdx + 1 >= pointsBlob.length) break;
      const x = pointsBlob[ptFloatIdx++];
      const y = pointsBlob[ptFloatIdx++];
      if (Number.isFinite(x) && Number.isFinite(y)) {
        rawPts.push({ x, y });
      }
    }

    const curveForces: number[] = [];
    if (hasForces) {
      for (let k = 0; k < sampleCount; k++) {
        curveForces.push(forces[forceIdx + k] ?? 0.5);
      }
      forceIdx += sampleCount;
    }

    if (rawPts.length === 0) continue;

    // Convert cubic Bezier tuples (count = 1 + 3n) into dense smooth points
    const isBezierChain = rawPts.length >= 4 && (rawPts.length - 1) % 3 === 0;
    const densePts: StrokePoint[] = [];

    if (isBezierChain) {
      const segs = (rawPts.length - 1) / 3;
      const f0 = Math.max(0.15, Math.min(1, curveForces[0] ?? 0.5));
      densePts.push({
        x: rawPts[0].x,
        y: rawPts[0].y,
        pressure: f0,
        tiltX: 0,
        tiltY: 0,
        t: 0,
      });

      let tMs = 12;
      for (let s = 0; s < segs; s++) {
        const p0 = rawPts[s * 3];
        const p1 = rawPts[s * 3 + 1];
        const p2 = rawPts[s * 3 + 2];
        const p3 = rawPts[s * 3 + 3];
        const fa = curveForces[s] ?? 0.5;
        const fb = curveForces[s + 1] ?? fa;
        for (const t of [0.33, 0.67, 1.0]) {
          const mt = 1 - t;
          const x =
            mt * mt * mt * p0.x +
            3 * mt * mt * t * p1.x +
            3 * mt * t * t * p2.x +
            t * t * t * p3.x;
          const y =
            mt * mt * mt * p0.y +
            3 * mt * mt * t * p1.y +
            3 * mt * t * t * p2.y +
            t * t * t * p3.y;
          const p = Math.max(0.15, Math.min(1, fa + (fb - fa) * t));
          densePts.push({ x, y, pressure: p, tiltX: 0, tiltY: 0, t: tMs });
          tMs += 8;
        }
      }
    } else {
      for (let i = 0; i < rawPts.length; i++) {
        const f = Math.max(0.15, Math.min(1, curveForces[i] ?? 0.5));
        densePts.push({
          x: rawPts[i].x,
          y: rawPts[i].y,
          pressure: f,
          tiltX: 0,
          tiltY: 0,
          t: i * 12,
        });
      }
    }

    if (densePts.length === 0) continue;

    // Assign stroke to page based on median/mean Y
    let ySum = 0;
    for (const p of densePts) ySum += p.y;
    const meanY = ySum / densePts.length;
    const rawPageIdx = Number.isFinite(meanY) ? Math.floor(meanY / Math.max(1, pageHeightDoc)) : 0;
    const pageIdx = Math.max(0, Math.min(MAX_NOTABILITY_PAGES - 1, rawPageIdx));
    const pageOffsetY = pageIdx * pageHeightDoc;

    const scaledPts: StrokePoint[] = densePts.map((p) => ({
      ...p,
      x: p.x * scale,
      y: (p.y - pageOffsetY) * scale,
    }));

    const baseCol = cIdx * 4;
    const r = baseCol + 3 < colors.length ? colors[baseCol] : 24;
    const g = baseCol + 3 < colors.length ? colors[baseCol + 1] : 24;
    const b = baseCol + 3 < colors.length ? colors[baseCol + 2] : 27;
    const a = baseCol + 3 < colors.length ? colors[baseCol + 3] : 255;

    const strokeStyle = styles[strokeNums[cIdx]] ?? 3;
    const isHighlighter = a < 220 || strokeStyle === 1;
    const rawWidth = Math.max(0.5, widths[cIdx] ?? 2.2) * scale;
    const tool: PenTool = isHighlighter ? 'highlighter' : hasForces ? 'fountain' : 'ballpoint';
    const size = isHighlighter
      ? Math.max(4, Math.min(20, rawWidth / 3))
      : Math.max(1.4, Math.min(14, rawWidth));

    const list = strokesByPage.get(pageIdx) ?? [];
    list.push({
      id: `notability-${crypto.randomUUID()}`,
      tool,
      color: toHexColor(r, g, b),
      size,
      opacity: isHighlighter ? 0.42 : Math.max(0.15, a / 255),
      points: scaledPts,
      bbox: computeBBox(scaledPts, Math.max(8, size * 2)),
      usePressure: !isHighlighter && hasForces,
    });
    strokesByPage.set(pageIdx, list);
  }
}

const MAX_NOTABILITY_PLIST_BYTES = 64 * 1024 * 1024;
const MAX_NOTABILITY_PAGES = 1000;
const MAX_NOTABILITY_ZIP_ENTRIES = 5000;

/**
 * Import a Notability `.note` bundle (ZIP containing binary `Session.plist`).
 */
export function importNotabilityNoteBuffer(buffer: Uint8Array, fileName = 'notability.note'): Notebook {
  const isSessionPlist = (name: string): boolean => {
    const normalized = name.replace(/\\/g, '/');
    if (normalized.startsWith('__MACOSX/') || normalized.includes('/__MACOSX/')) return false;
    return normalized === 'Session.plist' || normalized.endsWith('/Session.plist');
  };

  let sessionSize = 0;
  let entryCount = 0;
  const files = unzipSync(buffer, {
    filter(file) {
      entryCount += 1;
      if (entryCount > MAX_NOTABILITY_ZIP_ENTRIES) {
        throw new Error('Tệp Notability (.note) chứa quá nhiều mục ZIP (vượt quá 5000).');
      }
      if (!isSessionPlist(file.name)) return false;
      sessionSize += file.originalSize;
      if (sessionSize > MAX_NOTABILITY_PLIST_BYTES) {
        throw new Error('Session.plist vượt quá giới hạn giải nén an toàn (64 MB).');
      }
      return true;
    },
  });
  const sessionKey = Object.keys(files).find(isSessionPlist);
  if (!sessionKey) {
    throw new Error('Không tìm thấy Session.plist bên trong tệp Notability (.note).');
  }

  const plist = parseBinaryPlist(files[sessionKey]);
  const archive = new KeyedArchive(plist);
  const richText = archive.getDict(archive.root.richText);
  if (!richText) {
    throw new Error('Tệp Notability không chứa dữ liệu richText hợp lệ.');
  }

  const reflowState = archive.getDict(richText.reflowState);
  const rawPageW = archive.getNumber(reflowState?.pageWidthInDocumentCoordsKey);
  const pageWidthDoc = rawPageW !== null && Number.isFinite(rawPageW) && rawPageW > 0 ? rawPageW : 679;

  // Detect paper aspect ratio if Letter is recorded
  let aspectRatio = PAGE_DIMENSIONS.a4.height / PAGE_DIMENSIONS.a4.width;
  const paperLayout = archive.getDict(archive.root.NBNoteTakingSessionDocumentPaperLayoutModelKey);
  const paperAttrs = archive.getDict(paperLayout?.documentPaperAttributes);
  const paperSizeStr = archive.getString(paperAttrs?.paperSize);
  if (paperSizeStr && paperSizeStr.toLowerCase() === 'letter') {
    aspectRatio = 11 / 8.5;
  }

  const pageHeightDoc = pageWidthDoc * aspectRatio;
  const scale = TARGET_WIDTH / Math.max(1, pageWidthDoc);
  const targetHeight = Math.round(pageHeightDoc * scale);

  const strokesByPage = new Map<number, Stroke[]>();

  const overlay = archive.getDict(richText['Handwriting Overlay']);
  const spatialHash = archive.getDict(overlay?.SpatialHash);
  if (spatialHash) {
    parseSpatialHashStrokes(archive, spatialHash, pageHeightDoc, scale, strokesByPage);
  }

  // Extract main typed text from attributedString if present
  const textBlocksByPage = new Map<number, TextBlock[]>();
  const attributed = archive.getDict(richText.attributedString);
  const bodyText = archive.getString(attributed?.stringKey)?.trim();
  if (bodyText) {
    textBlocksByPage.set(0, [
      {
        id: `notability-txt-${crypto.randomUUID()}`,
        x: 42,
        y: 42,
        width: TARGET_WIDTH - 84,
        height: 180,
        content: bodyText,
        fontSize: 15,
        color: '#18181b',
        bgColor: 'transparent',
      },
    ]);
  }

  let maxPageIdx = 0;
  for (const idx of strokesByPage.keys()) {
    if (idx > maxPageIdx) maxPageIdx = idx;
  }

  const pages: Page[] = [];
  for (let i = 0; i <= maxPageIdx; i++) {
    pages.push({
      id: `page-${crypto.randomUUID()}`,
      width: TARGET_WIDTH,
      height: targetHeight,
      template: 'ruled',
      lineSpacing: 32,
      strokes: strokesByPage.get(i) ?? [],
      textBlocks: textBlocksByPage.get(i) ?? [],
      imageBlocks: [],
    });
  }

  const title = fileName.replace(/\.(note|zip)$/i, '') || 'Sổ tay Notability';
  const now = Date.now();
  return {
    id: `nb-${crypto.randomUUID()}`,
    title,
    folderId: null,
    tags: ['notability'],
    coverColor: '#0284c7',
    defaultTemplate: 'ruled',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: now,
    updatedAt: now,
    pages,
  };
}
