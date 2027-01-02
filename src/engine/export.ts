import type { PDFDocument, PDFFont } from 'pdf-lib';
import type { Notebook, Page } from '../types/note';
import { getAsset } from '../storage/db';
import {
  computeCenterRotatedPdfDrawCoords,
  computeRotatedPdfClipEmbedParams,
  convertBlobToPngArrayBuffer,
  drawImageBlockOnContext,
  getImageBlockDrawable,
  renderDrawableToPngBlob,
} from './imageRender';
import { renderMarkdownWithMath } from './markdownMath';
import { clampLineSpacing, renderPaperBackground } from './paperRenderer';
import { isClosedShapeKind } from './shapeBuilder';
import { adaptInkColor } from './smartColor';
import {
  buildStrokeOutline,
  getSvgPathFromStrokeOutline,
  renderStroke,
} from './strokeRenderer';
import { saveExportedBlob, type SaveFileResult } from './saveFile';
import { buildPageSvgString, escapeXml, resolveTheme } from './svgSerializer';
import type { ThemeId } from './themes';

export { buildPageSvgString };

function triggerDownload(blob: Blob, filename: string): Promise<SaveFileResult> {
  return saveExportedBlob(blob, filename);
}

function drawWrappedTextFallback(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  fontSize: number,
  color: string,
  fontFamily: 'sans' | 'mono' | 'serif' = 'sans'
): void {
  ctx.save();
  ctx.fillStyle = color;
  const familyCss =
    fontFamily === 'mono'
      ? "'JetBrains Mono', Consolas, 'Courier New', monospace"
      : fontFamily === 'serif'
        ? "Georgia, 'Times New Roman', serif"
        : "'Segoe UI', system-ui, sans-serif";
  ctx.font = `${fontSize}px ${familyCss}`;
  ctx.textBaseline = 'top';
  const lineHeight = fontSize * 1.45;
  let cy = y + 8;

  for (const para of text.split('\n')) {
    const clean = para.replace(/^#+\s*/, '').replace(/\*\*/g, '');
    const words = clean.split(/\s+/);
    let line = '';
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth - 16 && line) {
        ctx.fillText(line, x + 8, cy);
        cy += lineHeight;
        line = word;
      } else {
        line = test;
      }
    }
    if (line) {
      ctx.fillText(line, x + 8, cy);
      cy += lineHeight;
    } else {
      cy += lineHeight * 0.5;
    }
  }
  ctx.restore();
}

const MAX_EXPORT_CANVAS_DIM = 8192;
const MAX_EXPORT_CANVAS_AREA = 64_000_000;

export function computeSafeExportCanvasScale(
  pageWidth: number,
  pageHeight: number,
  requestedScale = 2
): number {
  const safeW = Math.max(1, Number.isFinite(pageWidth) ? pageWidth : 1);
  const safeH = Math.max(1, Number.isFinite(pageHeight) ? pageHeight : 1);
  const safeReq = Number.isFinite(requestedScale) && requestedScale > 0 ? requestedScale : 2;
  const dimCap = Math.min(MAX_EXPORT_CANVAS_DIM / safeW, MAX_EXPORT_CANVAS_DIM / safeH);
  const areaCap = Math.sqrt(MAX_EXPORT_CANVAS_AREA / (safeW * safeH));
  return Math.max(0.1, Math.min(safeReq, dimCap, areaCap));
}

export async function renderPageCompositeCanvas(
  page: Page,
  themeOrDark: boolean | ThemeId,
  scale = 2
): Promise<HTMLCanvasElement> {
  const theme = resolveTheme(themeOrDark);
  const darkMode = theme.isDark;
  const effectiveScale = computeSafeExportCanvasScale(page.width, page.height, scale);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(page.width * effectiveScale));
  canvas.height = Math.max(1, Math.round(page.height * effectiveScale));
  const ctx = canvas.getContext('2d')!;

  ctx.save();
  ctx.scale(effectiveScale, effectiveScale);
  renderPaperBackground(ctx, page.width, page.height, page.template, page.lineSpacing, theme.id);
  ctx.restore();

  if (!page.pdfAssetId && page.customTemplateAssetId) {
    const { loadCustomPaperTemplateBitmap } = await import('./customPaperTemplate');
    const loaded = await loadCustomPaperTemplateBitmap(page.customTemplateAssetId);
    if (loaded) {
      try {
        ctx.save();
        ctx.scale(effectiveScale, effectiveScale);
        if (darkMode) {
          ctx.filter = 'invert(0.88) hue-rotate(180deg)';
        }
        ctx.drawImage(loaded.img, 0, 0, page.width, page.height);
        ctx.restore();
      } finally {
        loaded.revoke();
      }
    }
  } else if (page.pdfAssetId && page.pdfPageIndex) {
    const pdfCanvas = document.createElement('canvas');
    try {
      const { renderPdfPageToCanvas } = await import('./pdfImport');
      pdfCanvas.width = canvas.width;
      pdfCanvas.height = canvas.height;
      await renderPdfPageToCanvas(
        page.pdfAssetId,
        page.pdfPageIndex,
        pdfCanvas,
        page.width,
        effectiveScale,
        () => false
      );
      ctx.drawImage(pdfCanvas, 0, 0);
    } catch {
      // Skip PDF background if asset is missing or rendering fails
    } finally {
      pdfCanvas.width = 0;
      pdfCanvas.height = 0;
    }
  }

  ctx.save();
  ctx.scale(effectiveScale, effectiveScale);

  // Embedded images & zero-byte PDF clips
  for (const ib of page.imageBlocks) {
    try {
      const drawable = await getImageBlockDrawable(ib, Math.max(2, effectiveScale));
      if (!drawable) continue;
      drawImageBlockOnContext(ctx, ib, drawable, darkMode);
    } catch {
      // Skip unreadable image
    }
  }

  // Strokes & shapes
  for (const stroke of page.strokes) {
    renderStroke(ctx, stroke, darkMode);
  }

  // Text blocks
  for (const tb of page.textBlocks) {
    if (tb.bgColor && tb.bgColor !== 'transparent') {
      ctx.save();
      ctx.fillStyle = tb.bgColor;
      ctx.beginPath();
      ctx.roundRect(tb.x, tb.y, tb.width, tb.height, 8);
      ctx.fill();
      ctx.restore();
    }
    const textColor = adaptInkColor(tb.color, darkMode);
    drawWrappedTextFallback(
      ctx,
      tb.content,
      tb.x,
      tb.y,
      tb.width,
      tb.fontSize,
      textColor,
      tb.fontFamily ?? 'sans'
    );
  }

  ctx.restore();
  return canvas;
}

export async function exportPageToPNG(
  page: Page,
  filename: string,
  themeOrDark: boolean | ThemeId
): Promise<SaveFileResult> {
  const canvas = await renderPageCompositeCanvas(page, themeOrDark, 2);
  let blob: Blob;
  try {
    blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Không thể tạo PNG'))), 'image/png')
    );
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
  return triggerDownload(blob, filename.endsWith('.png') ? filename : `${filename}.png`);
}

export async function exportPageToSVG(
  page: Page,
  filename: string,
  themeOrDark: boolean | ThemeId
): Promise<SaveFileResult> {
  const svg = await buildPageSvgString(page, themeOrDark);
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  return triggerDownload(blob, filename.endsWith('.svg') ? filename : `${filename}.svg`);
}

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

/**
 * Parses CSS color strings (#rgb, #rgba, #rrggbb, #rrggbbaa, rgb(...), rgba(...))
 * into normalized [r, g, b, opacity] components in [0, 1].
 */
export function parseCssColorRgba(input: string): [number, number, number, number] {
  const trimmed = input.trim();
  if (trimmed.toLowerCase() === 'transparent') {
    return [0, 0, 0, 0];
  }

  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (/^[0-9a-f]{3}$/i.test(hex)) {
      return [
        parseInt(hex[0] + hex[0], 16) / 255,
        parseInt(hex[1] + hex[1], 16) / 255,
        parseInt(hex[2] + hex[2], 16) / 255,
        1,
      ];
    }
    if (/^[0-9a-f]{4}$/i.test(hex)) {
      return [
        parseInt(hex[0] + hex[0], 16) / 255,
        parseInt(hex[1] + hex[1], 16) / 255,
        parseInt(hex[2] + hex[2], 16) / 255,
        parseInt(hex[3] + hex[3], 16) / 255,
      ];
    }
    if (/^[0-9a-f]{6}$/i.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16) / 255,
        parseInt(hex.slice(2, 4), 16) / 255,
        parseInt(hex.slice(4, 6), 16) / 255,
        1,
      ];
    }
    if (/^[0-9a-f]{8}$/i.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16) / 255,
        parseInt(hex.slice(2, 4), 16) / 255,
        parseInt(hex.slice(4, 6), 16) / 255,
        parseInt(hex.slice(6, 8), 16) / 255,
      ];
    }
    return [0.1, 0.1, 0.1, 1];
  }

  const rgbMatch = /^rgba?\(\s*([^)]+)\s*\)$/i.exec(trimmed);
  if (rgbMatch) {
    const body = rgbMatch[1].replace(/\s*\/\s*/g, ',').trim();
    const parts = body.includes(',') ? body.split(/\s*,\s*/) : body.split(/\s+/);
    if (parts.length >= 3) {
      const parseChannel = (tok: string): number => {
        const t = tok.trim();
        if (t.endsWith('%')) {
          return clamp01(parseFloat(t.slice(0, -1)) / 100);
        }
        return clamp01(parseFloat(t) / 255);
      };
      const parseAlpha = (tok: string | undefined): number => {
        if (tok === undefined) return 1;
        const t = tok.trim();
        if (t.endsWith('%')) {
          return clamp01(parseFloat(t.slice(0, -1)) / 100);
        }
        return clamp01(parseFloat(t));
      };
      const r = parseChannel(parts[0]);
      const g = parseChannel(parts[1]);
      const b = parseChannel(parts[2]);
      const a = parseAlpha(parts[3]);
      if (
        Number.isFinite(r) &&
        Number.isFinite(g) &&
        Number.isFinite(b) &&
        Number.isFinite(a)
      ) {
        return [r, g, b, a];
      }
    }
  }

  return [0.1, 0.1, 0.1, 1];
}

function buildRotatedEllipseSvgPath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rot: number,
  sx: number,
  sy: number
): string {
  const k = 0.5522847498307936;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const mapPt = (u: number, v: number): [number, number] => {
    const lx = u * rx;
    const ly = v * ry;
    const px = (cx + lx * cos - ly * sin) * sx;
    const py = (cy + lx * sin + ly * cos) * sy;
    return [px, py];
  };
  const fmt = ([x, y]: [number, number]) => `${x.toFixed(2)} ${y.toFixed(2)}`;
  const p0 = mapPt(1, 0);
  const c0a = mapPt(1, k);
  const c0b = mapPt(k, 1);
  const p1 = mapPt(0, 1);
  const c1a = mapPt(-k, 1);
  const c1b = mapPt(-1, k);
  const p2 = mapPt(-1, 0);
  const c2a = mapPt(-1, -k);
  const c2b = mapPt(-k, -1);
  const p3 = mapPt(0, -1);
  const c3a = mapPt(k, -1);
  const c3b = mapPt(1, -k);
  return (
    `M ${fmt(p0)} ` +
    `C ${fmt(c0a)} ${fmt(c0b)} ${fmt(p1)} ` +
    `C ${fmt(c1a)} ${fmt(c1b)} ${fmt(p2)} ` +
    `C ${fmt(c2a)} ${fmt(c2b)} ${fmt(p3)} ` +
    `C ${fmt(c3a)} ${fmt(c3b)} ${fmt(p0)} Z`
  );
}

const cachedFontBytesMap = new Map<string, Uint8Array>();

async function loadBundledFontBytes(fileName: string): Promise<Uint8Array | null> {
  const cached = cachedFontBytesMap.get(fileName);
  if (cached) return cached;
  if (typeof fetch === 'undefined') return null;
  const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
  const candidates = [`${base}fonts/${fileName}`, `./fonts/${fileName}`];
  for (const url of candidates) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      if (buf.byteLength > 1000) {
        const bytes = new Uint8Array(buf);
        cachedFontBytesMap.set(fileName, bytes);
        return bytes;
      }
    } catch {
      // Try next URL
    }
  }
  return null;
}

function canFontEncodeText(font: PDFFont, text: string): boolean {
  try {
    for (const para of text.split('\n')) {
      const clean = para.replace(/^#+\s*/, '').replace(/\*\*/g, '');
      if (!clean) continue;
      // Throws if any codepoint is missing from the embedded TTF glyph table
      // (e.g., emoji or rare math Unicode symbols outside BeVietnamPro).
      font.encodeText(clean);
    }
    return true;
  } catch {
    return false;
  }
}

interface PdfStyledRun {
  text: string;
  bold: boolean;
}

interface PdfStyledLine {
  runs: PdfStyledRun[];
  fontSize: number;
}

function parseBoldRuns(line: string, forceBold: boolean): PdfStyledRun[] {
  if (forceBold) {
    return [{ text: line.replace(/\*\*/g, ''), bold: true }];
  }
  const runs: PdfStyledRun[] = [];
  const regex = /\*\*([^*]+)\*\*/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIdx) {
      runs.push({ text: line.slice(lastIdx, match.index), bold: false });
    }
    runs.push({ text: match[1], bold: true });
    lastIdx = regex.lastIndex;
  }
  if (lastIdx < line.length) {
    runs.push({ text: line.slice(lastIdx), bold: false });
  }
  return runs.length > 0 ? runs : [{ text: line, bold: false }];
}

function wrapStyledTextForPdf(
  text: string,
  regularFont: PDFFont,
  boldFont: PDFFont,
  baseFontSize: number,
  maxWidth: number
): PdfStyledLine[] {
  const result: PdfStyledLine[] = [];
  for (const para of text.split('\n')) {
    const headingMatch = /^(#{1,3})\s+(.*)$/.exec(para);
    const headingLevel = headingMatch ? headingMatch[1].length : 0;
    const rawBody = headingMatch ? headingMatch[2] : para;
    const fontSize =
      headingLevel === 1
        ? baseFontSize * 1.32
        : headingLevel === 2
          ? baseFontSize * 1.18
          : headingLevel === 3
            ? baseFontSize * 1.08
            : baseFontSize;

    if (!rawBody.trim()) {
      result.push({ runs: [], fontSize });
      continue;
    }

    const runs = parseBoldRuns(rawBody, headingLevel > 0);
    // Tokenize into words preserving bold flag
    const words: { word: string; bold: boolean }[] = [];
    for (const run of runs) {
      for (const w of run.text.split(/\s+/)) {
        if (w) words.push({ word: w, bold: run.bold });
      }
    }

    let lineRuns: PdfStyledRun[] = [];
    let lineWidth = 0;
    const spaceW = regularFont.widthOfTextAtSize(' ', fontSize);

    const appendWord = (word: string, bold: boolean) => {
      const f = bold ? boldFont : regularFont;
      const wWidth = f.widthOfTextAtSize(word, fontSize);
      const needsSpace = lineRuns.length > 0;
      const addWidth = (needsSpace ? spaceW : 0) + wWidth;

      if (needsSpace && lineWidth + addWidth > maxWidth) {
        result.push({ runs: lineRuns, fontSize });
        lineRuns = [{ text: word, bold }];
        lineWidth = wWidth;
        return;
      }

      const prev = lineRuns[lineRuns.length - 1];
      if (prev && prev.bold === bold) {
        prev.text = needsSpace ? `${prev.text} ${word}` : word;
      } else {
        lineRuns.push({ text: needsSpace ? ` ${word}` : word, bold });
      }
      lineWidth += addWidth;
    };

    for (const item of words) {
      appendWord(item.word, item.bold);
    }
    if (lineRuns.length > 0) {
      result.push({ runs: lineRuns, fontSize });
    }
  }
  return result;
}

async function renderHtmlMathOverlayToCanvas(
  ctx: CanvasRenderingContext2D,
  content: string,
  width: number,
  height: number,
  fontSize: number,
  color: string,
  fontFamily: 'sans' | 'mono' | 'serif'
): Promise<boolean> {
  if (typeof document === 'undefined' || typeof XMLSerializer === 'undefined') return false;
  try {
    const html = renderMarkdownWithMath(content, 'mathml');
    const wrapper = document.createElement('div');
    wrapper.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    const familyCss =
      fontFamily === 'mono'
        ? "'Cascadia Code', Consolas, monospace"
        : fontFamily === 'serif'
          ? "Georgia, 'Times New Roman', serif"
          : "'Segoe UI', system-ui, sans-serif";
    wrapper.setAttribute(
      'style',
      `width:${width}px;height:${height}px;padding:6px 8px;box-sizing:border-box;color:${color};font-size:${fontSize}px;line-height:1.45;font-family:${familyCss};overflow:hidden;word-wrap:break-word;`
    );
    wrapper.innerHTML = html;
    const serialized = new XMLSerializer().serializeToString(wrapper);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.max(1, Math.round(width))}" height="${Math.max(1, Math.round(height))}"><foreignObject width="100%" height="100%"><style xmlns="http://www.w3.org/1999/xhtml">p,ul,ol,pre,blockquote,h1,h2,h3{margin:0 0 0.35em 0;}h1{font-size:1.35em;font-weight:700;}h2{font-size:1.2em;font-weight:700;}h3{font-size:1.08em;font-weight:700;}strong{font-weight:700;}ul,ol{padding-left:1.25em;}math{font-family:'Cambria Math','Segoe UI Symbol',serif;}math[display="block"]{display:block;text-align:center;margin:0.35em 0;}</style>${serialized}</foreignObject></svg>`;
    const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = dataUrl;
    });
    ctx.drawImage(img, 0, 0, width, height);
    return true;
  } catch {
    return false;
  }
}

async function renderTextBlockOverlayPng(
  content: string,
  width: number,
  height: number,
  fontSize: number,
  color: string,
  fontFamily: 'sans' | 'mono' | 'serif' = 'sans'
): Promise<ArrayBuffer | null> {
  if (typeof document === 'undefined') return null;
  const scale = 3;
  const canvas = document.createElement('canvas');
  try {
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(scale, scale);

    const renderedRich = await renderHtmlMathOverlayToCanvas(
      ctx,
      content,
      width,
      height,
      fontSize,
      color,
      fontFamily
    );
    if (!renderedRich) {
      drawWrappedTextFallback(ctx, content, 0, 0, width, fontSize, color, fontFamily);
    }
    return await new Promise<ArrayBuffer | null>((resolve) =>
      canvas.toBlob(
        (b) => (b ? b.arrayBuffer().then(resolve, () => resolve(null)) : resolve(null)),
        'image/png'
      )
    );
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function buildNotebookPdfBytes(
  notebook: Notebook,
  themeOrDark: boolean | ThemeId,
  opts: { fontBytes?: Uint8Array; boldFontBytes?: Uint8Array } = {}
): Promise<Uint8Array> {
  const { PDFDocument, degrees, rgb } = await import('pdf-lib');
  const cssToPdfColor = (css: string) => {
    const [r, g, b, opacity] = parseCssColorRgba(css);
    return { color: rgb(r, g, b), opacity };
  };
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(notebook.title || 'InkFolio');
  pdfDoc.setCreator('InkFolio');
  pdfDoc.setProducer('InkFolio');
  const theme = resolveTheme(themeOrDark);
  const darkMode = theme.isDark;
  const loadedSourcePdfs = new Map<string, PDFDocument>();

  const hasAnyText = notebook.pages.some((p) => p.textBlocks.length > 0);
  const hasWeeklyTemplate = notebook.pages.some((p) => !p.pdfAssetId && p.template === 'weekly');
  let embeddedFont: PDFFont | null = null;
  let embeddedBoldFont: PDFFont | null = null;
  if (hasAnyText) {
    const { default: fontkit } = await import('@pdf-lib/fontkit');
    pdfDoc.registerFontkit(fontkit);
    const rawFont = opts.fontBytes ?? (await loadBundledFontBytes('BeVietnamPro-Regular.ttf'));
    if (rawFont) {
      try {
        embeddedFont = await pdfDoc.embedFont(rawFont, { subset: true });
      } catch {
        embeddedFont = null;
      }
    }
    const rawBold = opts.boldFontBytes ?? (await loadBundledFontBytes('BeVietnamPro-Bold.ttf'));
    if (rawBold) {
      try {
        embeddedBoldFont = await pdfDoc.embedFont(rawBold, { subset: true });
      } catch {
        embeddedBoldFont = null;
      }
    }
  }
  let weeklyLabelFont: PDFFont | null = embeddedBoldFont ?? embeddedFont;
  if (hasWeeklyTemplate && !weeklyLabelFont) {
    const { StandardFonts } = await import('pdf-lib');
    weeklyLabelFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  }

  const drawRasterFallback = async (page: Page) => {
    const canvas = await renderPageCompositeCanvas(page, themeOrDark, 2);
    let pngBytes: ArrayBuffer;
    try {
      pngBytes = await new Promise<ArrayBuffer>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? b.arrayBuffer().then(resolve, reject) : reject(new Error('PNG export error'))),
          'image/png'
        )
      );
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
    const embedded = await pdfDoc.embedPng(pngBytes);
    const pdfPage = pdfDoc.addPage([page.width * 0.75, page.height * 0.75]);
    pdfPage.drawImage(embedded, {
      x: 0,
      y: 0,
      width: page.width * 0.75,
      height: page.height * 0.75,
    });
  };

  for (const page of notebook.pages) {
    try {
      let pdfPage: ReturnType<PDFDocument['addPage']>;
      let sx = 0.75;
      let sy = 0.75;
      let pdfW = page.width * sx;
      let pdfH = page.height * sy;

      if (page.pdfAssetId && page.pdfPageIndex) {
        let srcDoc = loadedSourcePdfs.get(page.pdfAssetId);
        if (!srcDoc) {
          const asset = await getAsset(page.pdfAssetId);
          if (!asset) throw new Error('Missing PDF asset');
          srcDoc = await PDFDocument.load(await asset.blob.arrayBuffer(), { ignoreEncryption: true });
          loadedSourcePdfs.set(page.pdfAssetId, srcDoc);
        }
        const [copied] = await pdfDoc.copyPages(srcDoc, [page.pdfPageIndex - 1]);
        pdfPage = pdfDoc.addPage(copied);
        const size = pdfPage.getSize();
        pdfW = size.width;
        pdfH = size.height;
        sx = pdfW / Math.max(1, page.width);
        sy = pdfH / Math.max(1, page.height);
      } else {
        pdfPage = pdfDoc.addPage([pdfW, pdfH]);
        // Vector paper background
        const paperCol = cssToPdfColor(theme.paperBg);
        pdfPage.drawRectangle({
          x: 0,
          y: 0,
          width: pdfW,
          height: pdfH,
          color: paperCol.color,
          opacity: paperCol.opacity,
        });
        if (page.customTemplateAssetId) {
          const tplAsset = await getAsset(page.customTemplateAssetId);
          if (tplAsset) {
            try {
              const mime = tplAsset.mimeType || tplAsset.blob.type || '';
              const embeddedBg =
                mime.includes('jpeg') || mime.includes('jpg')
                  ? await pdfDoc.embedJpg(await tplAsset.blob.arrayBuffer())
                  : mime.includes('png')
                    ? await pdfDoc.embedPng(await tplAsset.blob.arrayBuffer())
                    : await pdfDoc.embedPng(await convertBlobToPngArrayBuffer(tplAsset.blob));
              pdfPage.drawImage(embeddedBg, {
                x: 0,
                y: 0,
                width: pdfW,
                height: pdfH,
              });
            } catch {
              // Ignore malformed custom paper background during PDF export
            }
          }
        }
        const spacing = clampLineSpacing(page.lineSpacing || 28);
        const lineCol = cssToPdfColor(theme.lineColor);
        if (page.template === 'ruled') {
          for (let y = 84; y < page.height - 36; y += spacing) {
            pdfPage.drawLine({
              start: { x: 28 * sx, y: pdfH - y * sy },
              end: { x: (page.width - 28) * sx, y: pdfH - y * sy },
              thickness: 0.65,
              color: lineCol.color,
              opacity: lineCol.opacity,
            });
          }
        } else if (page.template === 'grid') {
          for (let x = spacing; x < page.width; x += spacing) {
            pdfPage.drawLine({
              start: { x: x * sx, y: 0 },
              end: { x: x * sx, y: pdfH },
              thickness: 0.55,
              color: lineCol.color,
              opacity: lineCol.opacity,
            });
          }
          for (let y = spacing; y < page.height; y += spacing) {
            pdfPage.drawLine({
              start: { x: 0, y: pdfH - y * sy },
              end: { x: pdfW, y: pdfH - y * sy },
              thickness: 0.55,
              color: lineCol.color,
              opacity: lineCol.opacity,
            });
          }
        } else if (page.template === 'dot') {
          const dotCol = cssToPdfColor(theme.dotColor);
          for (let y = spacing; y < page.height - spacing / 2; y += spacing) {
            for (let x = spacing; x < page.width - spacing / 2; x += spacing) {
              pdfPage.drawCircle({
                x: x * sx,
                y: pdfH - y * sy,
                size: 0.7,
                color: dotCol.color,
                opacity: dotCol.opacity,
              });
            }
          }
        } else if (page.template === 'cornell') {
          const topBand = 96;
          const cueX = Math.round(page.width * 0.27);
          const summaryY = Math.round(page.height - 165);
          for (let y = topBand + spacing; y < summaryY; y += spacing) {
            pdfPage.drawLine({
              start: { x: (cueX + 12) * sx, y: pdfH - y * sy },
              end: { x: (page.width - 28) * sx, y: pdfH - y * sy },
              thickness: 0.65,
              color: lineCol.color,
              opacity: lineCol.opacity,
            });
          }
          const cornellCol = cssToPdfColor(theme.cornellLineColor);
          pdfPage.drawLine({
            start: { x: 28 * sx, y: pdfH - topBand * sy },
            end: { x: (page.width - 28) * sx, y: pdfH - topBand * sy },
            thickness: 1.4,
            color: cornellCol.color,
            opacity: cornellCol.opacity,
          });
          pdfPage.drawLine({
            start: { x: cueX * sx, y: pdfH - topBand * sy },
            end: { x: cueX * sx, y: pdfH - summaryY * sy },
            thickness: 1.4,
            color: cornellCol.color,
            opacity: cornellCol.opacity,
          });
          pdfPage.drawLine({
            start: { x: 28 * sx, y: pdfH - summaryY * sy },
            end: { x: (page.width - 28) * sx, y: pdfH - summaryY * sy },
            thickness: 1.4,
            color: cornellCol.color,
            opacity: cornellCol.opacity,
          });
        } else if (page.template === 'isometric') {
          const stepX = spacing * Math.cos(Math.PI / 6);
          const tan30 = Math.tan(Math.PI / 6);
          for (let x = stepX; x < page.width; x += stepX) {
            pdfPage.drawLine({
              start: { x: x * sx, y: 0 },
              end: { x: x * sx, y: pdfH },
              thickness: 0.55,
              color: lineCol.color,
              opacity: lineCol.opacity,
            });
          }
          const maxOffset = page.height + page.width * tan30;
          const clipSeg = (y0: number, slope: number) => {
            // y(x) = y0 + slope * x, clipped to [0, width] x [0, height]
            const pts: { x: number; y: number }[] = [];
            const addIf = (x: number, y: number) => {
              if (x >= -0.01 && x <= page.width + 0.01 && y >= -0.01 && y <= page.height + 0.01) {
                const cx = Math.max(0, Math.min(page.width, x));
                const cy = Math.max(0, Math.min(page.height, y));
                if (!pts.some((p) => Math.hypot(p.x - cx, p.y - cy) < 1e-3)) {
                  pts.push({ x: cx, y: cy });
                }
              }
            };
            addIf(0, y0);
            addIf(page.width, y0 + slope * page.width);
            addIf((0 - y0) / slope, 0);
            addIf((page.height - y0) / slope, page.height);
            if (pts.length >= 2) {
              pdfPage.drawLine({
                start: { x: pts[0].x * sx, y: pdfH - pts[0].y * sy },
                end: { x: pts[pts.length - 1].x * sx, y: pdfH - pts[pts.length - 1].y * sy },
                thickness: 0.55,
                color: lineCol.color,
                opacity: lineCol.opacity,
              });
            }
          };
          for (let y0 = -page.width * tan30; y0 <= maxOffset; y0 += spacing) {
            clipSeg(y0, tan30);
            clipSeg(y0, -tan30);
          }
        } else if (page.template === 'music') {
          const intra = Math.max(5, Math.round(spacing * 0.34));
          const stride = Math.round(spacing * 2.8);
          for (let yTop = 64; yTop + intra * 4 < page.height - 36; yTop += stride) {
            for (let i = 0; i < 5; i++) {
              const py = yTop + i * intra;
              pdfPage.drawLine({
                start: { x: 36 * sx, y: pdfH - py * sy },
                end: { x: (page.width - 36) * sx, y: pdfH - py * sy },
                thickness: 0.65,
                color: lineCol.color,
                opacity: lineCol.opacity,
              });
            }
          }
        } else if (page.template === 'two-column') {
          const topY = 84;
          const midX = Math.round(page.width / 2);
          for (let y = topY + spacing; y < page.height - 36; y += spacing) {
            pdfPage.drawLine({
              start: { x: 28 * sx, y: pdfH - y * sy },
              end: { x: (midX - 14) * sx, y: pdfH - y * sy },
              thickness: 0.65,
              color: lineCol.color,
              opacity: lineCol.opacity,
            });
            pdfPage.drawLine({
              start: { x: (midX + 14) * sx, y: pdfH - y * sy },
              end: { x: (page.width - 28) * sx, y: pdfH - y * sy },
              thickness: 0.65,
              color: lineCol.color,
              opacity: lineCol.opacity,
            });
          }
          const col = cssToPdfColor(theme.cornellLineColor);
          pdfPage.drawLine({
            start: { x: 28 * sx, y: pdfH - topY * sy },
            end: { x: (page.width - 28) * sx, y: pdfH - topY * sy },
            thickness: 1.4,
            color: col.color,
            opacity: col.opacity,
          });
          pdfPage.drawLine({
            start: { x: midX * sx, y: pdfH - topY * sy },
            end: { x: midX * sx, y: pdfH - (page.height - 32) * sy },
            thickness: 1.4,
            color: col.color,
            opacity: col.opacity,
          });
        } else if (page.template === 'weekly') {
          const margin = 28;
          const top = 40;
          const gap = 14;
          const cols = 2;
          const rows = 4;
          const cellW = (page.width - margin * 2 - gap * (cols - 1)) / cols;
          const cellH = (page.height - top - margin - gap * (rows - 1)) / rows;
          const labels = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN', 'NOTES'];
          const lineStep = Math.max(18, Math.round(spacing * 0.85));
          const col = cssToPdfColor(theme.cornellLineColor);
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const cx = margin + c * (cellW + gap);
              const cy = top + r * (cellH + gap);
              pdfPage.drawRectangle({
                x: cx * sx,
                y: pdfH - (cy + cellH) * sy,
                width: cellW * sx,
                height: cellH * sy,
                borderColor: col.color,
                borderOpacity: col.opacity,
                borderWidth: 1,
              });
              pdfPage.drawLine({
                start: { x: cx * sx, y: pdfH - (cy + 26) * sy },
                end: { x: (cx + cellW) * sx, y: pdfH - (cy + 26) * sy },
                thickness: 1,
                color: col.color,
                opacity: col.opacity,
              });
              if (weeklyLabelFont) {
                pdfPage.drawText(labels[r * cols + c], {
                  x: (cx + 10) * sx,
                  y: pdfH - (cy + 17) * sy,
                  size: 8.5,
                  font: weeklyLabelFont,
                  color: col.color,
                  opacity: col.opacity,
                });
              }
              for (let ly = cy + 26 + lineStep; ly < cy + cellH - 8; ly += lineStep) {
                pdfPage.drawLine({
                  start: { x: (cx + 8) * sx, y: pdfH - ly * sy },
                  end: { x: (cx + cellW - 8) * sx, y: pdfH - ly * sy },
                  thickness: 0.65,
                  color: lineCol.color,
                  opacity: lineCol.opacity,
                });
              }
            }
          }
        } else if (page.template === 'hanzi') {
          const box = spacing;
          const colGap = 6;
          const rowGap = 12;
          const usableW = Math.max(box, page.width - 56);
          const cols = Math.max(1, Math.floor((usableW + colGap) / (box + colGap)));
          const gridW = cols * box + (cols - 1) * colGap;
          const startX = Math.round((page.width - gridW) / 2);
          const col = cssToPdfColor(theme.cornellLineColor);
          for (let y = 64; y + box <= page.height - 36; y += box + rowGap) {
            for (let c = 0; c < cols; c++) {
              const x = startX + c * (box + colGap);
              pdfPage.drawLine({
                start: { x: (x + box / 2) * sx, y: pdfH - y * sy },
                end: { x: (x + box / 2) * sx, y: pdfH - (y + box) * sy },
                thickness: 0.5,
                color: lineCol.color,
                opacity: lineCol.opacity,
                dashArray: [3, 3],
              });
              pdfPage.drawLine({
                start: { x: x * sx, y: pdfH - (y + box / 2) * sy },
                end: { x: (x + box) * sx, y: pdfH - (y + box / 2) * sy },
                thickness: 0.5,
                color: lineCol.color,
                opacity: lineCol.opacity,
                dashArray: [3, 3],
              });
              pdfPage.drawRectangle({
                x: x * sx,
                y: pdfH - (y + box) * sy,
                width: box * sx,
                height: box * sy,
                borderColor: col.color,
                borderOpacity: col.opacity,
                borderWidth: 0.8,
              });
            }
          }
        } else if (page.template === 'engineering') {
          const minor = spacing / 5;
          const minorOpacity = lineCol.opacity * 0.5;
          for (let x = minor; x < page.width; x += minor) {
            pdfPage.drawLine({
              start: { x: x * sx, y: 0 },
              end: { x: x * sx, y: pdfH },
              thickness: 0.35,
              color: lineCol.color,
              opacity: minorOpacity,
            });
          }
          for (let y = minor; y < page.height; y += minor) {
            pdfPage.drawLine({
              start: { x: 0, y: pdfH - y * sy },
              end: { x: pdfW, y: pdfH - y * sy },
              thickness: 0.35,
              color: lineCol.color,
              opacity: minorOpacity,
            });
          }
          const majorCol = cssToPdfColor(theme.cornellLineColor);
          const majorOpacity = majorCol.opacity * 0.85;
          for (let x = spacing; x < page.width; x += spacing) {
            pdfPage.drawLine({
              start: { x: x * sx, y: 0 },
              end: { x: x * sx, y: pdfH },
              thickness: 0.75,
              color: majorCol.color,
              opacity: majorOpacity,
            });
          }
          for (let y = spacing; y < page.height; y += spacing) {
            pdfPage.drawLine({
              start: { x: 0, y: pdfH - y * sy },
              end: { x: pdfW, y: pdfH - y * sy },
              thickness: 0.75,
              color: majorCol.color,
              opacity: majorOpacity,
            });
          }
        }
      }

      // Embedded images & zero-byte PDF clips
      for (const ib of page.imageBlocks) {
        const w = ib.width * sx;
        const h = ib.height * sy;
        const x = ib.x * sx;
        const y = pdfH - (ib.y + ib.height) * sy;

        if (ib.pdfClip) {
          const clip = ib.pdfClip;
          let drewVectorClip = false;
          if (!darkMode && !ib.crop) {
            try {
              let srcDoc = loadedSourcePdfs.get(ib.assetId);
              if (!srcDoc) {
                const srcAsset = await getAsset(ib.assetId);
                if (srcAsset) {
                  srcDoc = await PDFDocument.load(await srcAsset.blob.arrayBuffer(), {
                    ignoreEncryption: true,
                  });
                  loadedSourcePdfs.set(ib.assetId, srcDoc);
                }
              }
              const srcPage = srcDoc?.getPage(clip.pageIndex - 1);
              if (srcPage) {
                const media = srcPage.getMediaBox();
                const rot = srcPage.getRotation().angle;
                const params = computeRotatedPdfClipEmbedParams(
                  media,
                  rot,
                  clip,
                  { x, y, width: w, height: h },
                  ib.rotation ?? 0
                );
                if (params) {
                  const embeddedClip = await pdfDoc.embedPage(srcPage, params.boundingBox);
                  pdfPage.drawPage(embeddedClip, {
                    x: params.drawX,
                    y: params.drawY,
                    width: params.drawWidth,
                    height: params.drawHeight,
                    opacity: ib.opacity ?? 1,
                    rotate: params.rotateDegCCW ? degrees(params.rotateDegCCW) : undefined,
                  });
                  drewVectorClip = true;
                }
              }
            } catch {
              drewVectorClip = false;
            }
          }
          if (drewVectorClip) continue;

          try {
            const clipDrawable = await getImageBlockDrawable(ib, 2);
            if (!clipDrawable) continue;
            const pngBlob = await renderDrawableToPngBlob(
              clipDrawable,
              Math.max(1, ib.width * 2),
              Math.max(1, ib.height * 2),
              Boolean(darkMode && ib.smartDarkInvert),
              ib.crop
            );
            if (!pngBlob) continue;
            const img = await pdfDoc.embedPng(await pngBlob.arrayBuffer());
            const rotCoords = computeCenterRotatedPdfDrawCoords(x, y, w, h, ib.rotation ?? 0);
            pdfPage.drawImage(img, {
              x: rotCoords.drawX,
              y: rotCoords.drawY,
              width: w,
              height: h,
              opacity: ib.opacity ?? 1,
              rotate: rotCoords.rotateDegCCW ? degrees(rotCoords.rotateDegCCW) : undefined,
            });
          } catch {
            // Skip unreadable PDF clip
          }
          continue;
        }

        const asset = await getAsset(ib.assetId);
        if (!asset) continue;
        try {
          let img;
          if ((darkMode && ib.smartDarkInvert) || ib.crop) {
            const drawable = await getImageBlockDrawable(ib, 2);
            if (!drawable) continue;
            const pngBlob = await renderDrawableToPngBlob(
              drawable,
              Math.max(1, ib.width * 2),
              Math.max(1, ib.height * 2),
              Boolean(darkMode && ib.smartDarkInvert),
              ib.crop
            );
            if (!pngBlob) continue;
            img = await pdfDoc.embedPng(await pngBlob.arrayBuffer());
          } else if (asset.mimeType.includes('jpeg') || asset.mimeType.includes('jpg')) {
            img = await pdfDoc.embedJpg(await asset.blob.arrayBuffer());
          } else if (asset.mimeType.includes('png')) {
            img = await pdfDoc.embedPng(await asset.blob.arrayBuffer());
          } else {
            const pngBuf = await convertBlobToPngArrayBuffer(asset.blob);
            img = await pdfDoc.embedPng(pngBuf);
          }
          const rotCoords = computeCenterRotatedPdfDrawCoords(x, y, w, h, ib.rotation ?? 0);
          pdfPage.drawImage(img, {
            x: rotCoords.drawX,
            y: rotCoords.drawY,
            width: w,
            height: h,
            opacity: ib.opacity ?? 1,
            rotate: rotCoords.rotateDegCCW ? degrees(rotCoords.rotateDegCCW) : undefined,
          });
        } catch {
          // Skip unreadable image
        }
      }

      // Native vector strokes & shapes
      for (const stroke of page.strokes) {
        const colorHex =
          stroke.tool === 'highlighter' ? stroke.color : adaptInkColor(stroke.color, darkMode);
        const strokeCol = cssToPdfColor(colorHex);
        const pdfColor = strokeCol.color;
        const opacity = (stroke.tool === 'highlighter' ? 0.35 : stroke.opacity) * strokeCol.opacity;

        if (stroke.shape) {
          const s = stroke.shape;
          const thickness = Math.max(0.9, stroke.size * 0.72 * ((sx + sy) / 2));
          const dashArray = s.dashed
            ? [Math.max(4, thickness * 3), Math.max(3, thickness * 2.2)]
            : undefined;
          const hasFill = Boolean(s.fillOpacity && s.fillOpacity > 0 && isClosedShapeKind(s.kind));
          const fillAlpha = hasFill ? (s.fillOpacity ?? 0) * strokeCol.opacity : undefined;
          if (s.kind === 'circle' || s.kind === 'ellipse') {
            const cx = s.cx ?? 0;
            const cy = s.cy ?? 0;
            const rx = Math.max(2, s.rx ?? 10);
            const ry = Math.max(2, s.ry ?? rx);
            const rot = s.rotation ?? 0;
            if (Math.abs(rot) > 1e-6) {
              const ellipsePath = buildRotatedEllipseSvgPath(cx, cy, rx, ry, rot, sx, sy);
              pdfPage.drawSvgPath(ellipsePath, {
                x: 0,
                y: pdfH,
                scale: 1,
                color: hasFill ? pdfColor : undefined,
                opacity: fillAlpha,
                borderColor: pdfColor,
                borderWidth: thickness,
                borderOpacity: opacity,
                borderDashArray: dashArray,
              });
            } else {
              pdfPage.drawEllipse({
                x: cx * sx,
                y: pdfH - cy * sy,
                xScale: rx * sx,
                yScale: ry * sy,
                color: hasFill ? pdfColor : undefined,
                opacity: fillAlpha,
                borderColor: pdfColor,
                borderWidth: thickness,
                borderOpacity: opacity,
                borderDashArray: dashArray,
              });
            }
          } else if (s.points.length >= 2) {
            const pts = s.points;
            const closed = isClosedShapeKind(s.kind);
            if (closed && hasFill) {
              const polyPath =
                pts
                  .map(
                    (p, idx) =>
                      `${idx === 0 ? 'M' : 'L'} ${(p.x * sx).toFixed(2)} ${(p.y * sy).toFixed(2)}`
                  )
                  .join(' ') + ' Z';
              pdfPage.drawSvgPath(polyPath, {
                x: 0,
                y: pdfH,
                scale: 1,
                color: pdfColor,
                opacity: fillAlpha,
              });
            }
            const count = closed ? pts.length : pts.length - 1;
            for (let i = 0; i < count; i++) {
              const a = pts[i];
              const b = pts[(i + 1) % pts.length];
              pdfPage.drawLine({
                start: { x: a.x * sx, y: pdfH - a.y * sy },
                end: { x: b.x * sx, y: pdfH - b.y * sy },
                thickness,
                color: pdfColor,
                opacity,
                dashArray,
              });
            }
            if (s.kind === 'arrow' || s.kind === 'doubleArrow') {
              const headLen = Math.max(11, stroke.size * 3.1);
              const spread = Math.PI / 6.5;
              const drawPdfHead = (
                p1: { x: number; y: number },
                p2: { x: number; y: number }
              ) => {
                const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
                const ax = p2.x - headLen * Math.cos(angle - spread);
                const ay = p2.y - headLen * Math.sin(angle - spread);
                const bx = p2.x - headLen * Math.cos(angle + spread);
                const by = p2.y - headLen * Math.sin(angle + spread);
                pdfPage.drawLine({
                  start: { x: ax * sx, y: pdfH - ay * sy },
                  end: { x: p2.x * sx, y: pdfH - p2.y * sy },
                  thickness,
                  color: pdfColor,
                  opacity,
                });
                pdfPage.drawLine({
                  start: { x: bx * sx, y: pdfH - by * sy },
                  end: { x: p2.x * sx, y: pdfH - p2.y * sy },
                  thickness,
                  color: pdfColor,
                  opacity,
                });
              };
              drawPdfHead(pts[pts.length - 2], pts[pts.length - 1]);
              if (s.kind === 'doubleArrow') {
                drawPdfHead(pts[1], pts[0]);
              }
            }
          }
          continue;
        }

        const scaledOutline = buildStrokeOutline(stroke).map(([px, py]) => [px * sx, py * sy]);
        const svgPath = getSvgPathFromStrokeOutline(scaledOutline);
        if (svgPath) {
          pdfPage.drawSvgPath(svgPath, {
            x: 0,
            y: pdfH,
            scale: 1,
            color: pdfColor,
            opacity,
          });
        }
      }

      // Native Unicode PDF text blocks (with per-block transparent overlay only for KaTeX math)
      for (const tb of page.textBlocks) {
        if (tb.bgColor && tb.bgColor !== 'transparent') {
          const bgCol = cssToPdfColor(tb.bgColor);
          if (bgCol.opacity > 0) {
            pdfPage.drawRectangle({
              x: tb.x * sx,
              y: pdfH - (tb.y + tb.height) * sy,
              width: tb.width * sx,
              height: tb.height * sy,
              color: bgCol.color,
              opacity: bgCol.opacity,
            });
          }
        }
        const textHex = adaptInkColor(tb.color, darkMode);
        const hasMath = tb.content.includes('$');
        const hasRichMarkdown =
          /^\s*\|.+\|\s*$/m.test(tb.content) ||
          /```|~~~/.test(tb.content) ||
          /`[^`]+`/.test(tb.content) ||
          /\[[^\]]+\]\([^)]+\)/.test(tb.content);
        const canRenderNative = Boolean(
          embeddedFont &&
            !hasMath &&
            !hasRichMarkdown &&
            canFontEncodeText(embeddedFont, tb.content)
        );
        if (canRenderNative && embeddedFont) {
          const basePdfFontSize = Math.max(6, tb.fontSize * sy);
          const boldFont = embeddedBoldFont ?? embeddedFont;
          const maxTextW = Math.max(20, (tb.width - 16) * sx);
          const styledLines = wrapStyledTextForPdf(
            tb.content,
            embeddedFont,
            boldFont,
            basePdfFontSize,
            maxTextW
          );
          let cursorY = pdfH - (tb.y + 8) * sy;
          const textCol = cssToPdfColor(textHex);
          for (const line of styledLines) {
            cursorY -= line.fontSize;
            let cursorX = (tb.x + 8) * sx;
            for (const run of line.runs) {
              if (!run.text) continue;
              const runFont = run.bold ? boldFont : embeddedFont;
              pdfPage.drawText(run.text, {
                x: cursorX,
                y: cursorY,
                size: line.fontSize,
                font: runFont,
                color: textCol.color,
                opacity: textCol.opacity,
              });
              cursorX += runFont.widthOfTextAtSize(run.text, line.fontSize);
            }
            cursorY -= line.fontSize * 0.45;
          }
        } else {
          const pngOverlay = await renderTextBlockOverlayPng(
            tb.content,
            tb.width,
            tb.height,
            tb.fontSize,
            textHex,
            tb.fontFamily ?? 'sans'
          );
          if (pngOverlay) {
            const embeddedOverlay = await pdfDoc.embedPng(pngOverlay);
            pdfPage.drawImage(embeddedOverlay, {
              x: tb.x * sx,
              y: pdfH - (tb.y + tb.height) * sy,
              width: tb.width * sx,
              height: tb.height * sy,
            });
          }
        }
      }
    } catch {
      await drawRasterFallback(page);
    }
  }

  const { buildNotebookOutlineTree, attachPdfOutlines } = await import('./pdfOutline');
  const outlineTree = buildNotebookOutlineTree(notebook.pages);
  if (outlineTree.length > 0) {
    attachPdfOutlines(pdfDoc, outlineTree);
  }

  return pdfDoc.save();
}

export async function exportNotebookToPDF(
  notebook: Notebook,
  themeOrDark: boolean | ThemeId
): Promise<SaveFileResult> {
  const pdfBytes = await buildNotebookPdfBytes(notebook, themeOrDark);
  const blob = new Blob([pdfBytes as unknown as BlobPart], { type: 'application/pdf' });
  return triggerDownload(blob, `${notebook.title || 'InkFolio'}.pdf`);
}

export async function copyPageAsPNG(
  page: Page,
  themeOrDark: boolean | ThemeId
): Promise<boolean> {
  try {
    const canvas = await renderPageCompositeCanvas(page, themeOrDark, 2);
    let blob: Blob;
    try {
      blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png')
      );
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
    const { isTauriWindowsDesktop, writePngBlobToNativeWindowsClipboard } =
      await import('./osClipboard');
    if (isTauriWindowsDesktop() && (await writePngBlobToNativeWindowsClipboard(blob))) {
      return true;
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.clipboard?.write ||
      typeof ClipboardItem === 'undefined'
    ) {
      return false;
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

export async function printPages(pages: Page[], title = 'InkFolio'): Promise<void> {
  if (pages.length === 0 || typeof document === 'undefined') return;
  const dataUrls: string[] = [];
  for (const page of pages) {
    const canvas = await renderPageCompositeCanvas(page, false, 2);
    try {
      dataUrls.push(canvas.toDataURL('image/png'));
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument;
  const win = iframe.contentWindow;
  if (!doc || !win) {
    iframe.remove();
    return;
  }

  const cleanup = () => {
    setTimeout(() => iframe.remove(), 400);
  };

  doc.open();
  doc.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeXml(title)}</title>
  <style>
    @page { margin: 0; }
    html, body { margin: 0; padding: 0; background: #fff; }
    img { width: 100%; height: auto; display: block; page-break-after: always; }
    img:last-child { page-break-after: auto; }
  </style>
</head>
<body></body>
</html>`);
  doc.close();

  const imgPromises = dataUrls.map(
    (src) =>
      new Promise<void>((resolve) => {
        const img = doc.createElement('img');
        img.onload = () => resolve();
        img.onerror = () => resolve();
        img.src = src;
        doc.body.appendChild(img);
      })
  );

  await Promise.all(imgPromises);
  win.addEventListener('afterprint', cleanup, { once: true });
  setTimeout(cleanup, 60_000);
  win.focus();
  win.print();
}
