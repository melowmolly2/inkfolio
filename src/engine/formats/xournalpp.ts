import { saveAsset } from '../../storage/db';
import { saveExportedBlob, type SaveFileResult } from '../saveFile';
import type {
  ImageBlock,
  Notebook,
  Page,
  PaperTemplate,
  PenTool,
  Stroke,
  StrokePoint,
  TextBlock,
} from '../../types/note';
import { isClosedShapeKind } from '../shapeBuilder';
import { computeBBox } from '../strokeRenderer';

const PT_PER_PX = 0.75; // 72pt / 96px
const PX_PER_PT = 1 / PT_PER_PX;

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function unescapeXml(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function mapTemplateToXopp(template: PaperTemplate): string {
  switch (template) {
    case 'blank':
      return 'plain';
    case 'grid':
    case 'engineering':
    case 'hanzi':
      return 'graph';
    case 'dot':
      return 'dotted';
    case 'isometric':
      return 'isometric';
    case 'music':
      return 'staves';
    case 'ruled':
    case 'cornell':
    default:
      return 'lined';
  }
}

function mapXoppToTemplate(style: string): PaperTemplate {
  switch (style.toLowerCase()) {
    case 'plain':
      return 'blank';
    case 'graph':
      return 'grid';
    case 'dotted':
      return 'dot';
    case 'isometric':
      return 'isometric';
    case 'staves':
      return 'music';
    case 'lined':
    case 'ruled':
    default:
      return 'ruled';
  }
}

function hexToXoppColor(hex: string, alpha = 1): string {
  const clean = hex.trim().replace(/^#/, '');
  const rgb =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean.slice(0, 6).padEnd(6, '0');
  const aa = Math.round(Math.max(0, Math.min(1, alpha)) * 255)
    .toString(16)
    .padStart(2, '0');
  return `#${rgb}${aa}`;
}

function parseXoppColor(raw: string): { hex: string; opacity: number } {
  const named: Record<string, string> = {
    black: '#18181b',
    blue: '#2563eb',
    red: '#dc2626',
    green: '#15803d',
    gray: '#71717a',
    lightblue: '#38bdf8',
    lightgreen: '#4ade80',
    magenta: '#d946ef',
    orange: '#f97316',
    yellow: '#fde047',
    white: '#ffffff',
  };
  const low = raw.trim().toLowerCase();
  if (Object.hasOwn(named, low)) return { hex: named[low], opacity: 1 };
  if (low.startsWith('#')) {
    const clean = low.slice(1);
    if (clean.length === 8) {
      const a = parseInt(clean.slice(6, 8), 16) / 255;
      return { hex: `#${clean.slice(0, 6)}`, opacity: Number.isFinite(a) ? a : 1 };
    }
    if (clean.length === 6) {
      return { hex: `#${clean}`, opacity: 1 };
    }
  }
  return { hex: '#18181b', opacity: 1 };
}

function strokeToSampledPoints(stroke: Stroke): { x: number; y: number; pressure: number }[] {
  if (!stroke.shape) {
    return stroke.points.map((p) => ({ x: p.x, y: p.y, pressure: p.pressure }));
  }
  const s = stroke.shape;
  if (s.kind === 'circle' || s.kind === 'ellipse') {
    const cx = s.cx ?? 0;
    const cy = s.cy ?? 0;
    const rx = s.rx ?? 20;
    const ry = s.ry ?? rx;
    const rot = s.rotation ?? 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const out: { x: number; y: number; pressure: number }[] = [];
    for (let i = 0; i <= 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const lx = rx * Math.cos(a);
      const ly = ry * Math.sin(a);
      out.push({ x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos, pressure: 0.5 });
    }
    return out;
  }
  const pts = [...s.points];
  if (isClosedShapeKind(s.kind) && pts.length > 0) {
    pts.push(pts[0]);
  }
  return pts.map((p) => ({ x: p.x, y: p.y, pressure: 0.5 }));
}

export function exportNotebookToXoppXml(notebook: Notebook): string {
  const lines: string[] = [
    '<?xml version="1.0" standalone="no"?>',
    '<xournal creator="InkFolio" fileversion="4">',
    `<title>${escapeXml(notebook.title)}</title>`,
  ];

  for (const page of notebook.pages) {
    const wPt = (page.width * PT_PER_PX).toFixed(2);
    const hPt = (page.height * PT_PER_PX).toFixed(2);
    const style = mapTemplateToXopp(page.template);

    lines.push(`<page width="${wPt}" height="${hPt}">`);
    lines.push(`<background type="solid" color="#ffffffff" style="${style}" />`);
    lines.push('<layer>');

    for (const stroke of page.strokes) {
      const pts = strokeToSampledPoints(stroke);
      if (pts.length === 0) continue;
      const tool = stroke.tool === 'highlighter' ? 'highlighter' : 'pen';
      const alpha = stroke.tool === 'highlighter' ? Math.min(0.45, stroke.opacity) : stroke.opacity;
      const col = hexToXoppColor(stroke.color, alpha);
      const baseWidthPt = (stroke.tool === 'highlighter' ? stroke.size * 2.5 : stroke.size) * PT_PER_PX;

      const widths = [baseWidthPt.toFixed(2)];
      if (pts.length > 1) {
        for (let i = 1; i < pts.length; i++) {
          const w = baseWidthPt * (0.65 + pts[i].pressure * 0.7);
          widths.push(w.toFixed(2));
        }
      }

      const coords: string[] = [];
      for (const p of pts) {
        coords.push((p.x * PT_PER_PX).toFixed(2), (p.y * PT_PER_PX).toFixed(2));
      }

      lines.push(
        `<stroke tool="${tool}" ts="0" fn="" color="${col}" width="${widths.join(' ')}">${coords.join(' ')}</stroke>`
      );

      if (
        (stroke.shape?.kind === 'arrow' || stroke.shape?.kind === 'doubleArrow') &&
        stroke.shape.points.length >= 2
      ) {
        const sPts = stroke.shape.points;
        const headLen = Math.max(11, Math.max(1.2, stroke.size * 0.72) * 4.2);
        const spread = Math.PI / 6.5;
        const emitHead = (p1: { x: number; y: number }, p2: { x: number; y: number }) => {
          const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
          const ax = p2.x - headLen * Math.cos(angle - spread);
          const ay = p2.y - headLen * Math.sin(angle - spread);
          const bx = p2.x - headLen * Math.cos(angle + spread);
          const by = p2.y - headLen * Math.sin(angle + spread);
          const hCoords = [ax, ay, p2.x, p2.y, bx, by].map((v) => (v * PT_PER_PX).toFixed(2));
          lines.push(
            `<stroke tool="${tool}" ts="0" fn="" color="${col}" width="${baseWidthPt.toFixed(2)}">${hCoords.join(' ')}</stroke>`
          );
        };
        emitHead(sPts[sPts.length - 2], sPts[sPts.length - 1]);
        if (stroke.shape.kind === 'doubleArrow') {
          emitHead(sPts[1], sPts[0]);
        }
      }
    }

    for (const tb of page.textBlocks) {
      const col = hexToXoppColor(tb.color, 1);
      const xPt = (tb.x * PT_PER_PX).toFixed(2);
      const yPt = (tb.y * PT_PER_PX).toFixed(2);
      const sizePt = (tb.fontSize * PT_PER_PX).toFixed(2);
      lines.push(
        `<text font="Sans" size="${sizePt}" x="${xPt}" y="${yPt}" color="${col}">${escapeXml(tb.content)}</text>`
      );
    }

    lines.push('</layer>');
    lines.push('</page>');
  }

  lines.push('</xournal>');
  return lines.join('\n');
}

async function gzipBytes(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined') {
    const copy = new Uint8Array(raw.length);
    copy.set(raw);
    const cs = new CompressionStream('gzip');
    const stream = new Blob([copy]).stream().pipeThrough(cs);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return raw;
}

const MAX_XOPP_DECOMPRESSED_BYTES = 64 * 1024 * 1024;

async function gunzipIfNeeded(raw: Uint8Array): Promise<Uint8Array> {
  if (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b) {
    if (typeof DecompressionStream !== 'undefined') {
      const copy = new Uint8Array(raw.length);
      copy.set(raw);
      const ds = new DecompressionStream('gzip');
      const stream = new Blob([copy]).stream().pipeThrough(ds);
      const reader = stream.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          total += value.byteLength;
          if (total > MAX_XOPP_DECOMPRESSED_BYTES) {
            await reader.cancel();
            throw new Error('Tệp Xournal++ vượt quá giới hạn giải nén an toàn (64 MB).');
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return out;
    }
  }
  return raw;
}

export async function exportNotebookToXoppBytes(notebook: Notebook): Promise<Uint8Array> {
  const xml = exportNotebookToXoppXml(notebook);
  return gzipBytes(new TextEncoder().encode(xml));
}

export async function exportNotebookToXopp(notebook: Notebook): Promise<SaveFileResult> {
  const bytes = await exportNotebookToXoppBytes(notebook);
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/x-xopp' });
  return saveExportedBlob(blob, `${notebook.title || 'InkFolio'}.xopp`);
}

function getAttr(attrStr: string, name: string, fallback = ''): string {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrStr);
  return m ? (m[1] ?? m[2] ?? fallback) : fallback;
}

function parseFiniteFloat(raw: string, fallback: number): number {
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function base64ToUint8(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function importXoppBuffer(
  buffer: Uint8Array,
  filename: string
): Promise<Notebook> {
  const xmlBytes = await gunzipIfNeeded(buffer);
  const xml = new TextDecoder('utf-8').decode(xmlBytes);

  const pages: Page[] = [];
  const pageRegex = /<page\s+([^>]*)>([\s\S]*?)<\/page>/gi;
  let pageMatch: RegExpExecArray | null;

  while ((pageMatch = pageRegex.exec(xml)) !== null) {
    const pAttrs = pageMatch[1];
    const pBody = pageMatch[2];
    const widthPt = parseFloat(getAttr(pAttrs, 'width', '595')) || 595;
    const heightPt = parseFloat(getAttr(pAttrs, 'height', '842')) || 842;

    const bgMatch = /<background\s+([^>]*)\/?>/i.exec(pBody);
    const bgStyle = bgMatch ? getAttr(bgMatch[1], 'style', 'lined') : 'lined';
    const template = mapXoppToTemplate(bgStyle);

    const strokes: Stroke[] = [];
    const textBlocks: TextBlock[] = [];
    const imageBlocks: ImageBlock[] = [];

    const strokeRegex = /<stroke\s+([^>]*)>([\s\S]*?)<\/stroke>/gi;
    let sMatch: RegExpExecArray | null;
    while ((sMatch = strokeRegex.exec(pBody)) !== null) {
      const sAttrs = sMatch[1];
      const coordsRaw = sMatch[2].trim();
      if (!coordsRaw) continue;

      const toolStr = getAttr(sAttrs, 'tool', 'pen').toLowerCase();
      const tool: PenTool = toolStr === 'highlighter' ? 'highlighter' : 'ballpoint';
      const { hex, opacity } = parseXoppColor(getAttr(sAttrs, 'color', '#18181b'));
      const widthTokens = getAttr(sAttrs, 'width', '2')
        .trim()
        .split(/\s+/)
        .map(Number)
        .filter((n) => Number.isFinite(n) && n > 0);
      const basePt = widthTokens[0] ?? 2;
      const sizePx =
        tool === 'highlighter'
          ? Math.max(4, (basePt * PX_PER_PT) / 2.5)
          : Math.max(1.5, basePt * PX_PER_PT);

      const nums = coordsRaw
        .split(/\s+/)
        .map(Number)
        .filter((n) => Number.isFinite(n));
      const points: StrokePoint[] = [];
      const t0 = Date.now();

      for (let i = 0; i + 1 < nums.length; i += 2) {
        const ptIdx = i / 2;
        const wSample = widthTokens[ptIdx] ?? basePt;
        const pressure =
          widthTokens.length > 1
            ? Math.max(0.15, Math.min(1, wSample / Math.max(0.5, basePt * 1.4)))
            : 0.5;
        points.push({
          x: nums[i] * PX_PER_PT,
          y: nums[i + 1] * PX_PER_PT,
          pressure,
          tiltX: 0,
          tiltY: 0,
          t: t0 + ptIdx * 12,
        });
      }

      if (points.length > 0) {
        strokes.push({
          id: `xopp-${crypto.randomUUID()}`,
          tool,
          color: hex,
          size: sizePx,
          opacity: tool === 'highlighter' ? Math.min(0.42, opacity) : opacity,
          points,
          bbox: computeBBox(points, Math.max(8, sizePx * 2)),
        });
      }
    }

    const textRegex = /<text\s+([^>]*)>([\s\S]*?)<\/text>/gi;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = textRegex.exec(pBody)) !== null) {
      const tAttrs = tMatch[1];
      const content = unescapeXml(tMatch[2]);
      const x = parseFiniteFloat(getAttr(tAttrs, 'x', '40'), 40) * PX_PER_PT;
      const y = parseFiniteFloat(getAttr(tAttrs, 'y', '40'), 40) * PX_PER_PT;
      const rawSizePt = parseFiniteFloat(getAttr(tAttrs, 'size', '12'), 12);
      const sizePt = rawSizePt > 0 ? rawSizePt : 12;
      const { hex } = parseXoppColor(getAttr(tAttrs, 'color', '#18181b'));
      textBlocks.push({
        id: `txt-${crypto.randomUUID()}`,
        x,
        y,
        width: 320,
        height: 80,
        content,
        fontSize: Math.max(11, Math.round(sizePt * PX_PER_PT)),
        color: hex,
        bgColor: 'transparent',
      });
    }

    const imgRegex = /<image\s+([^>]*)>([\s\S]*?)<\/image>/gi;
    let iMatch: RegExpExecArray | null;
    while ((iMatch = imgRegex.exec(pBody)) !== null) {
      const iAttrs = iMatch[1];
      const b64 = iMatch[2].trim();
      if (!b64) continue;
      const left = parseFiniteFloat(getAttr(iAttrs, 'left', '40'), 40) * PX_PER_PT;
      const top = parseFiniteFloat(getAttr(iAttrs, 'top', '40'), 40) * PX_PER_PT;
      const right = parseFiniteFloat(getAttr(iAttrs, 'right', '340'), 340) * PX_PER_PT;
      const bottom = parseFiniteFloat(getAttr(iAttrs, 'bottom', '240'), 240) * PX_PER_PT;
      try {
        const bytes = base64ToUint8(b64);
        const assetId = `xopp-img-${crypto.randomUUID()}`;
        if (typeof indexedDB !== 'undefined') {
          const copy = new Uint8Array(bytes.length);
          copy.set(bytes);
          await saveAsset({
            id: assetId,
            mimeType: 'image/png',
            name: `${assetId}.png`,
            blob: new Blob([copy], { type: 'image/png' }),
            createdAt: Date.now(),
          });
        }
        imageBlocks.push({
          id: `ib-${crypto.randomUUID()}`,
          assetId,
          x: left,
          y: top,
          width: Math.max(32, right - left),
          height: Math.max(32, bottom - top),
        });
      } catch {
        // Ignore corrupt base64 image
      }
    }

    pages.push({
      id: `page-${crypto.randomUUID()}`,
      width: Math.round(widthPt * PX_PER_PT),
      height: Math.round(heightPt * PX_PER_PT),
      template,
      lineSpacing: template === 'ruled' ? 32 : 28,
      strokes,
      textBlocks,
      imageBlocks,
    });
  }

  if (pages.length === 0) {
    throw new Error('Không tìm thấy trang hợp lệ trong tệp Xournal++');
  }

  const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(xml);
  const title =
    (titleMatch ? unescapeXml(titleMatch[1]).trim() : '') ||
    filename.replace(/\.(xopp|xoj)$/i, '') ||
    'Sổ Xournal++';
  const now = Date.now();

  return {
    id: `nb-${crypto.randomUUID()}`,
    title,
    folderId: null,
    tags: ['xournalpp'],
    coverColor: '#15803d',
    defaultTemplate: pages[0].template,
    defaultPageSize: 'a4',
    starred: false,
    createdAt: now,
    updatedAt: now,
    pages,
  };
}
