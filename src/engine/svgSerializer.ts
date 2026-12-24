import type { Page } from '../types/note';
import { getAsset } from '../storage/db';
import { clampLineSpacing } from './paperRenderer';
import { adaptInkColor } from './smartColor';
import { buildStrokeOutline, getSvgPathFromStrokeOutline } from './strokeRenderer';
import { getTheme, type ThemeId } from './themes';

export function resolveTheme(themeOrDark: boolean | ThemeId) {
  const id: ThemeId =
    typeof themeOrDark === 'boolean' ? (themeOrDark ? 'dark' : 'light') : themeOrDark;
  return getTheme(id);
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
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
      const { renderPdfPageToCanvas } = await import('./pdfImport');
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
