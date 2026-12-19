import { PDFDocument } from 'pdf-lib';
import type { Notebook, Page } from '../types/note';
import { getAsset } from '../storage/db';
import { renderPaperBackground } from './paperRenderer';
import { renderPdfPageToCanvas } from './pdfImport';
import { adaptInkColor } from './smartColor';
import {
  buildStrokeOutline,
  getSvgPathFromStrokeOutline,
  renderStroke,
} from './strokeRenderer';
import { getTheme, type ThemeId } from './themes';

function resolveTheme(themeOrDark: boolean | ThemeId) {
  const id: ThemeId =
    typeof themeOrDark === 'boolean' ? (themeOrDark ? 'dark' : 'light') : themeOrDark;
  return getTheme(id);
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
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
  }

  ctx.save();
  ctx.scale(scale, scale);

  // Embedded images
  for (const ib of page.imageBlocks) {
    const asset = await getAsset(ib.assetId);
    if (!asset) continue;
    try {
      const img = await loadImageFromBlob(asset.blob);
      ctx.drawImage(img, ib.x, ib.y, ib.width, ib.height);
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
): Promise<void> {
  const canvas = await renderPageCompositeCanvas(page, themeOrDark, 2);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Không thể tạo PNG'))), 'image/png')
  );
  triggerDownload(blob, filename.endsWith('.png') ? filename : `${filename}.png`);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function exportPageToSVG(
  page: Page,
  filename: string,
  themeOrDark: boolean | ThemeId
): Promise<void> {
  const theme = resolveTheme(themeOrDark);
  const darkMode = theme.isDark;
  const bg = theme.paperBg;
  const elements: string[] = [];
  elements.push(`<rect width="${page.width}" height="${page.height}" fill="${bg}" />`);

  // Paper pattern lines
  const spacing = Math.max(14, page.lineSpacing || 28);
  const lineCol = theme.lineColor;
  if (page.template === 'ruled') {
    for (let y = 84; y < page.height - 36; y += spacing) {
      elements.push(`<line x1="28" y1="${y}" x2="${page.width - 28}" y2="${y}" stroke="${lineCol}" stroke-width="1" />`);
    }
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
  }

  if (page.pdfAssetId && page.pdfPageIndex && typeof document !== 'undefined') {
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

  for (const ib of page.imageBlocks) {
    const asset = await getAsset(ib.assetId);
    if (!asset) continue;
    const dataUrl = await blobToDataUrl(asset.blob);
    elements.push(
      `<image href="${dataUrl}" x="${ib.x}" y="${ib.y}" width="${ib.width}" height="${ib.height}" preserveAspectRatio="none" />`
    );
  }

  for (const stroke of page.strokes) {
    const color = stroke.tool === 'highlighter' ? stroke.color : adaptInkColor(stroke.color, darkMode);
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
    const col = adaptInkColor(tb.color, darkMode);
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
      `<rect x="${tb.x}" y="${tb.y}" width="${tb.width}" height="${tb.height}" rx="8" fill="${tb.bgColor}" />`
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

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${page.width} ${page.height}" width="${page.width}" height="${page.height}">
${elements.join('\n')}
</svg>`;

  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownload(blob, filename.endsWith('.svg') ? filename : `${filename}.svg`);
}

export async function exportNotebookToPDF(
  notebook: Notebook,
  themeOrDark: boolean | ThemeId
): Promise<void> {
  const pdfDoc = await PDFDocument.create();
  for (const page of notebook.pages) {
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
  }
  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes as unknown as BlobPart], { type: 'application/pdf' });
  triggerDownload(blob, `${notebook.title || 'InkFolio'}.pdf`);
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
