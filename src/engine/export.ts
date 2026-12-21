import type { PDFDocument, PDFFont } from 'pdf-lib';
import type { Notebook, Page } from '../types/note';
import { getAsset } from '../storage/db';
import { renderMarkdownWithMath } from './markdownMath';
import { clampLineSpacing, renderPaperBackground } from './paperRenderer';
import { renderPdfPageToCanvas } from './pdfImport';
import { adaptInkColor } from './smartColor';
import {
  buildStrokeOutline,
  getSvgPathFromStrokeOutline,
  renderStroke,
} from './strokeRenderer';
import { saveExportedBlob, type SaveFileResult } from './saveFile';
import { getTheme, type ThemeId } from './themes';

function resolveTheme(themeOrDark: boolean | ThemeId) {
  const id: ThemeId =
    typeof themeOrDark === 'boolean' ? (themeOrDark ? 'dark' : 'light') : themeOrDark;
  return getTheme(id);
}

function triggerDownload(blob: Blob, filename: string): Promise<SaveFileResult> {
  return saveExportedBlob(blob, filename);
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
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

export async function renderPageCompositeCanvas(
  page: Page,
  themeOrDark: boolean | ThemeId,
  scale = 2
): Promise<HTMLCanvasElement> {
  const theme = resolveTheme(themeOrDark);
  const darkMode = theme.isDark;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(page.width * scale);
  canvas.height = Math.round(page.height * scale);
  const ctx = canvas.getContext('2d')!;

  ctx.save();
  ctx.scale(scale, scale);
  renderPaperBackground(ctx, page.width, page.height, page.template, page.lineSpacing, theme.id);
  ctx.restore();

  if (page.pdfAssetId && page.pdfPageIndex) {
    try {
      const pdfCanvas = document.createElement('canvas');
      pdfCanvas.width = canvas.width;
      pdfCanvas.height = canvas.height;
      await renderPdfPageToCanvas(
        page.pdfAssetId,
        page.pdfPageIndex,
        pdfCanvas,
        page.width,
        scale,
        () => false
      );
      ctx.drawImage(pdfCanvas, 0, 0);
    } catch {
      // Skip PDF background if asset is missing or rendering fails
    }
  }

  ctx.save();
  ctx.scale(scale, scale);

  // Embedded images
  for (const ib of page.imageBlocks) {
    const asset = await getAsset(ib.assetId);
    if (!asset) continue;
    try {
      const img = await loadImageFromBlob(asset.blob);
      ctx.save();
      if (ib.opacity !== undefined && ib.opacity < 1) {
        ctx.globalAlpha = ib.opacity;
      }
      if (ib.rotation) {
        const cx = ib.x + ib.width / 2;
        const cy = ib.y + ib.height / 2;
        ctx.translate(cx, cy);
        ctx.rotate((ib.rotation * Math.PI) / 180);
        ctx.drawImage(img, -ib.width / 2, -ib.height / 2, ib.width, ib.height);
      } else {
        ctx.drawImage(img, ib.x, ib.y, ib.width, ib.height);
      }
      ctx.restore();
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
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Không thể tạo PNG'))), 'image/png')
  );
  return triggerDownload(blob, filename.endsWith('.png') ? filename : `${filename}.png`);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function buildPageSvgString(
  page: Page,
  themeOrDark: boolean | ThemeId,
  opts: { includePdfBg?: boolean; includeImages?: boolean } = {}
): Promise<string> {
  const { includePdfBg = true, includeImages = true } = opts;
  const theme = resolveTheme(themeOrDark);
  const darkMode = theme.isDark;
  const bg = theme.paperBg;
  const elements: string[] = [];
  elements.push(`<rect width="${page.width}" height="${page.height}" fill="${bg}" />`);

  // Paper pattern lines
  const spacing = clampLineSpacing(page.lineSpacing || 28);
  const lineCol = theme.lineColor;
  if (page.template === 'ruled') {
    for (let y = 84; y < page.height - 36; y += spacing) {
      elements.push(`<line x1="28" y1="${y}" x2="${page.width - 28}" y2="${y}" stroke="${lineCol}" stroke-width="1" />`);
    }
    elements.push(`<line x1="76" y1="0" x2="76" y2="${page.height}" stroke="${theme.marginColor}" stroke-width="1" />`);
  } else if (page.template === 'grid') {
    for (let x = spacing; x < page.width; x += spacing) {
      elements.push(`<line x1="${x}" y1="0" x2="${x}" y2="${page.height}" stroke="${lineCol}" stroke-width="1" />`);
    }
    for (let y = spacing; y < page.height; y += spacing) {
      elements.push(`<line x1="0" y1="${y}" x2="${page.width}" y2="${y}" stroke="${lineCol}" stroke-width="1" />`);
    }
  } else if (page.template === 'dot') {
    const dotCol = theme.dotColor;
    for (let y = spacing; y < page.height - spacing / 2; y += spacing) {
      for (let x = spacing; x < page.width - spacing / 2; x += spacing) {
        elements.push(`<circle cx="${x}" cy="${y}" r="0.9" fill="${dotCol}" />`);
      }
    }
  } else if (page.template === 'cornell') {
    const topBand = 96;
    const cueX = Math.round(page.width * 0.27);
    const summaryY = Math.round(page.height - 165);
    for (let y = topBand + spacing; y < summaryY; y += spacing) {
      elements.push(`<line x1="${cueX + 12}" y1="${y}" x2="${page.width - 28}" y2="${y}" stroke="${lineCol}" stroke-width="1" />`);
    }
    const cornellCol = theme.cornellLineColor;
    elements.push(`<line x1="28" y1="${topBand}" x2="${page.width - 28}" y2="${topBand}" stroke="${cornellCol}" stroke-width="1.4" />`);
    elements.push(`<line x1="${cueX}" y1="${topBand}" x2="${cueX}" y2="${summaryY}" stroke="${cornellCol}" stroke-width="1.4" />`);
    elements.push(`<line x1="28" y1="${summaryY}" x2="${page.width - 28}" y2="${summaryY}" stroke="${cornellCol}" stroke-width="1.4" />`);
  }

  if (includePdfBg && page.pdfAssetId && page.pdfPageIndex && typeof document !== 'undefined') {
    try {
      const pdfCanvas = document.createElement('canvas');
      pdfCanvas.width = Math.round(page.width * 2);
      pdfCanvas.height = Math.round(page.height * 2);
      await renderPdfPageToCanvas(
        page.pdfAssetId,
        page.pdfPageIndex,
        pdfCanvas,
        page.width,
        2,
        () => false
      );
      const pdfDataUrl = pdfCanvas.toDataURL('image/png');
      elements.push(
        `<image href="${pdfDataUrl}" x="0" y="0" width="${page.width}" height="${page.height}" preserveAspectRatio="none" />`
      );
    } catch {
      // Skip PDF background if rendering unavailable
    }
  }

  if (includeImages) {
    for (const ib of page.imageBlocks) {
      const asset = await getAsset(ib.assetId);
      if (!asset) continue;
      const dataUrl = await blobToDataUrl(asset.blob);
      const opAttr = ib.opacity !== undefined && ib.opacity < 1 ? ` opacity="${ib.opacity}"` : '';
      const rotAttr = ib.rotation
        ? ` transform="rotate(${ib.rotation} ${(ib.x + ib.width / 2).toFixed(1)} ${(ib.y + ib.height / 2).toFixed(1)})"`
        : '';
      elements.push(
        `<image href="${dataUrl}" x="${ib.x}" y="${ib.y}" width="${ib.width}" height="${ib.height}"${opAttr}${rotAttr} preserveAspectRatio="none" />`
      );
    }
  }

  for (const stroke of page.strokes) {
    const rawColor =
      stroke.tool === 'highlighter' ? stroke.color : adaptInkColor(stroke.color, darkMode);
    const color = escapeXml(rawColor);
    const opacity = stroke.tool === 'highlighter' ? 0.38 : stroke.opacity;

    if (stroke.shape) {
      const s = stroke.shape;
      const sw = Math.max(1.2, stroke.size * 0.72);
      if (s.kind === 'circle' || s.kind === 'ellipse') {
        const cx = s.cx ?? 0;
        const cy = s.cy ?? 0;
        const rotAttr = s.rotation
          ? ` transform="rotate(${((s.rotation * 180) / Math.PI).toFixed(2)} ${cx} ${cy})"`
          : '';
        elements.push(
          `<ellipse cx="${cx}" cy="${cy}" rx="${s.rx ?? 10}" ry="${s.ry ?? 10}"${rotAttr} fill="none" stroke="${color}" stroke-width="${sw}" opacity="${opacity}" />`
        );
      } else if (s.kind === 'rectangle' || s.kind === 'triangle') {
        const ptsAttr = s.points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        elements.push(
          `<polygon points="${ptsAttr}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linejoin="round" opacity="${opacity}" />`
        );
      } else if (s.points.length >= 2) {
        const ptsAttr = s.points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        elements.push(
          `<polyline points="${ptsAttr}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}" />`
        );
        if (s.kind === 'arrow') {
          const p1 = s.points[s.points.length - 2];
          const p2 = s.points[s.points.length - 1];
          const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
          const headLen = Math.max(11, sw * 4.2);
          const spread = Math.PI / 6.5;
          const ax = p2.x - headLen * Math.cos(angle - spread);
          const ay = p2.y - headLen * Math.sin(angle - spread);
          const bx = p2.x - headLen * Math.cos(angle + spread);
          const by = p2.y - headLen * Math.sin(angle + spread);
          const headPts = `${ax.toFixed(1)},${ay.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)} ${bx.toFixed(1)},${by.toFixed(1)}`;
          elements.push(
            `<polyline points="${headPts}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}" />`
          );
        }
      }
      continue;
    }

    const d = getSvgPathFromStrokeOutline(buildStrokeOutline(stroke));
    if (d) {
      elements.push(`<path d="${d}" fill="${color}" opacity="${opacity}" />`);
    }
  }

  for (const tb of page.textBlocks) {
    const col = escapeXml(adaptInkColor(tb.color, darkMode));
    const safeBgColor = escapeXml(tb.bgColor);
    const maxCharsPerLine = Math.max(12, Math.floor((tb.width - 16) / (tb.fontSize * 0.58)));
    const wrappedLines: string[] = [];
    for (const para of tb.content.split('\n')) {
      if (!para) {
        wrappedLines.push('');
        continue;
      }
      const words = para.split(/\s+/);
      let cur = '';
      for (const word of words) {
        const candidate = cur ? `${cur} ${word}` : word;
        if (candidate.length > maxCharsPerLine && cur) {
          wrappedLines.push(cur);
          cur = word;
        } else {
          cur = candidate;
        }
      }
      if (cur) wrappedLines.push(cur);
    }
    elements.push(
      `<rect x="${tb.x}" y="${tb.y}" width="${tb.width}" height="${tb.height}" rx="8" fill="${safeBgColor}" />`
    );
    wrappedLines.forEach((ln, idx) => {
      const y = tb.y + 18 + idx * tb.fontSize * 1.4;
      const svgFont =
        tb.fontFamily === 'mono'
          ? 'Consolas, monospace'
          : tb.fontFamily === 'serif'
            ? 'Georgia, serif'
            : 'Segoe UI, sans-serif';
      elements.push(
        `<text x="${tb.x + 8}" y="${y}" font-family="${svgFont}" font-size="${tb.fontSize}" fill="${col}">${escapeXml(ln)}</text>`
      );
    });
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${page.width} ${page.height}" width="${page.width}" height="${page.height}">
${elements.join('\n')}
</svg>`;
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

function parseHexRgbTuple(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, '');
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned;
  const num = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(num)) return [0.1, 0.1, 0.1];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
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
  return new Promise<ArrayBuffer | null>((resolve) =>
    canvas.toBlob(
      (b) => (b ? b.arrayBuffer().then(resolve, () => resolve(null)) : resolve(null)),
      'image/png'
    )
  );
}

export async function buildNotebookPdfBytes(
  notebook: Notebook,
  themeOrDark: boolean | ThemeId,
  opts: { fontBytes?: Uint8Array; boldFontBytes?: Uint8Array } = {}
): Promise<Uint8Array> {
  const [{ PDFDocument, degrees, rgb }, { default: fontkit }] = await Promise.all([
    import('pdf-lib'),
    import('@pdf-lib/fontkit'),
  ]);
  const hexToPdfRgb = (hex: string) => {
    const [r, g, b] = parseHexRgbTuple(hex);
    return rgb(r, g, b);
  };
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  const theme = resolveTheme(themeOrDark);
  const darkMode = theme.isDark;
  const loadedSourcePdfs = new Map<string, PDFDocument>();

  const hasAnyText = notebook.pages.some((p) => p.textBlocks.length > 0);
  let embeddedFont: PDFFont | null = null;
  let embeddedBoldFont: PDFFont | null = null;
  if (hasAnyText) {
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

  const drawRasterFallback = async (page: Page) => {
    const canvas = await renderPageCompositeCanvas(page, themeOrDark, 2);
    const pngBytes = await new Promise<ArrayBuffer>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? b.arrayBuffer().then(resolve, reject) : reject(new Error('PNG export error'))),
        'image/png'
      )
    );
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
        pdfPage.drawRectangle({
          x: 0,
          y: 0,
          width: pdfW,
          height: pdfH,
          color: hexToPdfRgb(theme.paperBg),
        });
        const spacing = clampLineSpacing(page.lineSpacing || 28);
        const lineRgb = hexToPdfRgb(theme.lineColor);
        if (page.template === 'ruled') {
          for (let y = 84; y < page.height - 36; y += spacing) {
            pdfPage.drawLine({
              start: { x: 28 * sx, y: pdfH - y * sy },
              end: { x: (page.width - 28) * sx, y: pdfH - y * sy },
              thickness: 0.65,
              color: lineRgb,
            });
          }
          pdfPage.drawLine({
            start: { x: 76 * sx, y: 0 },
            end: { x: 76 * sx, y: pdfH },
            thickness: 0.75,
            color: hexToPdfRgb(theme.marginColor),
          });
        } else if (page.template === 'grid') {
          for (let x = spacing; x < page.width; x += spacing) {
            pdfPage.drawLine({
              start: { x: x * sx, y: 0 },
              end: { x: x * sx, y: pdfH },
              thickness: 0.55,
              color: lineRgb,
            });
          }
          for (let y = spacing; y < page.height; y += spacing) {
            pdfPage.drawLine({
              start: { x: 0, y: pdfH - y * sy },
              end: { x: pdfW, y: pdfH - y * sy },
              thickness: 0.55,
              color: lineRgb,
            });
          }
        } else if (page.template === 'dot') {
          const dotRgb = hexToPdfRgb(theme.dotColor);
          for (let y = spacing; y < page.height - spacing / 2; y += spacing) {
            for (let x = spacing; x < page.width - spacing / 2; x += spacing) {
              pdfPage.drawCircle({
                x: x * sx,
                y: pdfH - y * sy,
                size: 0.7,
                color: dotRgb,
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
              color: lineRgb,
            });
          }
          const cornellRgb = hexToPdfRgb(theme.cornellLineColor);
          pdfPage.drawLine({
            start: { x: 28 * sx, y: pdfH - topBand * sy },
            end: { x: (page.width - 28) * sx, y: pdfH - topBand * sy },
            thickness: 1.4,
            color: cornellRgb,
          });
          pdfPage.drawLine({
            start: { x: cueX * sx, y: pdfH - topBand * sy },
            end: { x: cueX * sx, y: pdfH - summaryY * sy },
            thickness: 1.4,
            color: cornellRgb,
          });
          pdfPage.drawLine({
            start: { x: 28 * sx, y: pdfH - summaryY * sy },
            end: { x: (page.width - 28) * sx, y: pdfH - summaryY * sy },
            thickness: 1.4,
            color: cornellRgb,
          });
        }
      }

      // Embedded images
      for (const ib of page.imageBlocks) {
        const asset = await getAsset(ib.assetId);
        if (!asset) continue;
        const buf = await asset.blob.arrayBuffer();
        const isJpg = asset.mimeType.includes('jpeg') || asset.mimeType.includes('jpg');
        const img = isJpg ? await pdfDoc.embedJpg(buf) : await pdfDoc.embedPng(buf);
        const w = ib.width * sx;
        const h = ib.height * sy;
        const x = ib.x * sx;
        const y = pdfH - (ib.y + ib.height) * sy;
        pdfPage.drawImage(img, {
          x,
          y,
          width: w,
          height: h,
          opacity: ib.opacity ?? 1,
          rotate: ib.rotation ? degrees(-ib.rotation) : undefined,
        });
      }

      // Native vector strokes & shapes
      for (const stroke of page.strokes) {
        const colorHex =
          stroke.tool === 'highlighter' ? stroke.color : adaptInkColor(stroke.color, darkMode);
        const pdfColor = hexToPdfRgb(colorHex);
        const opacity = stroke.tool === 'highlighter' ? 0.35 : stroke.opacity;

        if (stroke.shape) {
          const s = stroke.shape;
          const thickness = Math.max(0.9, stroke.size * 0.72 * sx);
          if (s.kind === 'circle' || s.kind === 'ellipse') {
            pdfPage.drawEllipse({
              x: (s.cx ?? 0) * sx,
              y: pdfH - (s.cy ?? 0) * sy,
              xScale: (s.rx ?? 10) * sx,
              yScale: (s.ry ?? 10) * sy,
              borderColor: pdfColor,
              borderWidth: thickness,
              borderOpacity: opacity,
            });
          } else if (s.points.length >= 2) {
            const pts = s.points;
            const closed = s.kind === 'rectangle' || s.kind === 'triangle';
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
              });
            }
            if (s.kind === 'arrow') {
              const p1 = pts[pts.length - 2];
              const p2 = pts[pts.length - 1];
              const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
              const headLen = Math.max(11, stroke.size * 3.1);
              const spread = Math.PI / 6.5;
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
            }
          }
          continue;
        }

        const svgPath = getSvgPathFromStrokeOutline(buildStrokeOutline(stroke));
        if (svgPath) {
          pdfPage.drawSvgPath(svgPath, {
            x: 0,
            y: pdfH,
            scale: sx,
            color: pdfColor,
            opacity,
          });
        }
      }

      // Native Unicode PDF text blocks (with per-block transparent overlay only for KaTeX math)
      for (const tb of page.textBlocks) {
        if (tb.bgColor && tb.bgColor !== 'transparent') {
          pdfPage.drawRectangle({
            x: tb.x * sx,
            y: pdfH - (tb.y + tb.height) * sy,
            width: tb.width * sx,
            height: tb.height * sy,
            color: hexToPdfRgb(tb.bgColor),
          });
        }
        const textHex = adaptInkColor(tb.color, darkMode);
        const hasMath = tb.content.includes('$');
        const canRenderNative = Boolean(
          embeddedFont && !hasMath && canFontEncodeText(embeddedFont, tb.content)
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
          const textColor = hexToPdfRgb(textHex);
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
                color: textColor,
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
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }
  try {
    const canvas = await renderPageCompositeCanvas(page, themeOrDark, 2);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png')
    );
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
    dataUrls.push(canvas.toDataURL('image/png'));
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
