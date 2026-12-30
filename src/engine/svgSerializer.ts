import type { Page } from '../types/note';
import { getAsset } from '../storage/db';
import { getImageBlockDrawable, renderDrawableToPngBlob } from './imageRender';
import { clampLineSpacing } from './paperRenderer';
import { isClosedShapeKind } from './shapeBuilder';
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

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i;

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
  } else if (page.template === 'isometric') {
    const stepX = spacing * Math.cos(Math.PI / 6);
    const tan30 = Math.tan(Math.PI / 6);
    for (let x = stepX; x < page.width; x += stepX) {
      elements.push(`<line x1="${x.toFixed(1)}" y1="0" x2="${x.toFixed(1)}" y2="${page.height}" stroke="${lineCol}" stroke-width="1" />`);
    }
    const maxOffset = page.height + page.width * tan30;
    const clipLines: string[] = [];
    for (let y0 = -page.width * tan30; y0 <= maxOffset; y0 += spacing) {
      clipLines.push(`<line x1="0" y1="${y0.toFixed(1)}" x2="${page.width}" y2="${(y0 + page.width * tan30).toFixed(1)}" stroke="${lineCol}" stroke-width="1" />`);
      clipLines.push(`<line x1="0" y1="${y0.toFixed(1)}" x2="${page.width}" y2="${(y0 - page.width * tan30).toFixed(1)}" stroke="${lineCol}" stroke-width="1" />`);
    }
    elements.push(
      `<defs><clipPath id="iso-clip"><rect width="${page.width}" height="${page.height}" /></clipPath></defs>`
    );
    elements.push(`<g clip-path="url(#iso-clip)">${clipLines.join('')}</g>`);
  } else if (page.template === 'music') {
    const intra = Math.max(5, Math.round(spacing * 0.34));
    const stride = Math.round(spacing * 2.8);
    for (let yTop = 64; yTop + intra * 4 < page.height - 36; yTop += stride) {
      for (let i = 0; i < 5; i++) {
        const py = yTop + i * intra;
        elements.push(`<line x1="36" y1="${py}" x2="${page.width - 36}" y2="${py}" stroke="${lineCol}" stroke-width="1" />`);
      }
    }
  } else if (page.template === 'two-column') {
    const topY = 84;
    const midX = Math.round(page.width / 2);
    for (let y = topY + spacing; y < page.height - 36; y += spacing) {
      elements.push(`<line x1="28" y1="${y}" x2="${midX - 14}" y2="${y}" stroke="${lineCol}" stroke-width="1" />`);
      elements.push(`<line x1="${midX + 14}" y1="${y}" x2="${page.width - 28}" y2="${y}" stroke="${lineCol}" stroke-width="1" />`);
    }
    const col = theme.cornellLineColor;
    elements.push(`<line x1="28" y1="${topY}" x2="${page.width - 28}" y2="${topY}" stroke="${col}" stroke-width="1.4" />`);
    elements.push(`<line x1="${midX}" y1="${topY}" x2="${midX}" y2="${page.height - 32}" stroke="${col}" stroke-width="1.4" />`);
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
    const col = theme.cornellLineColor;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = margin + c * (cellW + gap);
        const cy = top + r * (cellH + gap);
        elements.push(`<rect x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" width="${cellW.toFixed(1)}" height="${cellH.toFixed(1)}" fill="none" stroke="${col}" stroke-width="1.2" />`);
        elements.push(`<line x1="${cx.toFixed(1)}" y1="${(cy + 26).toFixed(1)}" x2="${(cx + cellW).toFixed(1)}" y2="${(cy + 26).toFixed(1)}" stroke="${col}" stroke-width="1.2" />`);
        elements.push(`<text x="${(cx + 10).toFixed(1)}" y="${(cy + 17).toFixed(1)}" font-family="Segoe UI, sans-serif" font-size="11" font-weight="600" fill="${col}">${labels[r * cols + c]}</text>`);
        for (let ly = cy + 26 + lineStep; ly < cy + cellH - 8; ly += lineStep) {
          elements.push(`<line x1="${(cx + 8).toFixed(1)}" y1="${ly.toFixed(1)}" x2="${(cx + cellW - 8).toFixed(1)}" y2="${ly.toFixed(1)}" stroke="${lineCol}" stroke-width="1" />`);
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
    const col = theme.cornellLineColor;
    for (let y = 64; y + box <= page.height - 36; y += box + rowGap) {
      for (let c = 0; c < cols; c++) {
        const x = startX + c * (box + colGap);
        elements.push(`<line x1="${x + box / 2}" y1="${y}" x2="${x + box / 2}" y2="${y + box}" stroke="${lineCol}" stroke-width="0.8" stroke-dasharray="3 3" />`);
        elements.push(`<line x1="${x}" y1="${y + box / 2}" x2="${x + box}" y2="${y + box / 2}" stroke="${lineCol}" stroke-width="0.8" stroke-dasharray="3 3" />`);
        elements.push(`<rect x="${x}" y="${y}" width="${box}" height="${box}" fill="none" stroke="${col}" stroke-width="1" />`);
      }
    }
  } else if (page.template === 'engineering') {
    const minor = spacing / 5;
    for (let x = minor; x < page.width; x += minor) {
      elements.push(`<line x1="${x.toFixed(1)}" y1="0" x2="${x.toFixed(1)}" y2="${page.height}" stroke="${lineCol}" stroke-width="0.6" opacity="0.5" />`);
    }
    for (let y = minor; y < page.height; y += minor) {
      elements.push(`<line x1="0" y1="${y.toFixed(1)}" x2="${page.width}" y2="${y.toFixed(1)}" stroke="${lineCol}" stroke-width="0.6" opacity="0.5" />`);
    }
    const majorCol = theme.cornellLineColor;
    for (let x = spacing; x < page.width; x += spacing) {
      elements.push(`<line x1="${x}" y1="0" x2="${x}" y2="${page.height}" stroke="${majorCol}" stroke-width="1.1" opacity="0.85" />`);
    }
    for (let y = spacing; y < page.height; y += spacing) {
      elements.push(`<line x1="0" y1="${y}" x2="${page.width}" y2="${y}" stroke="${majorCol}" stroke-width="1.1" opacity="0.85" />`);
    }
  }

  if (includePdfBg && page.pdfAssetId && page.pdfPageIndex && typeof document !== 'undefined') {
    const pdfCanvas = document.createElement('canvas');
    try {
      const { renderPdfPageToCanvas } = await import('./pdfImport');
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
      const pdfFilterAttr = darkMode ? ' style="filter: invert(0.88) hue-rotate(180deg);"' : '';
      if (SAFE_IMAGE_DATA_URL_RE.test(pdfDataUrl)) {
        elements.push(
          `<image href="${escapeXml(pdfDataUrl)}" x="0" y="0" width="${page.width}" height="${page.height}"${pdfFilterAttr} preserveAspectRatio="none" />`
        );
      }
    } catch {
      // Skip PDF background if rendering unavailable
    } finally {
      pdfCanvas.width = 0;
      pdfCanvas.height = 0;
    }
  }

  if (includeImages) {
    for (const ib of page.imageBlocks) {
      let dataUrl: string | null = null;
      if ((ib.pdfClip || ib.smartDarkInvert) && typeof document !== 'undefined') {
        try {
          const drawable = await getImageBlockDrawable(ib, 2);
          if (drawable) {
            const pngBlob = await renderDrawableToPngBlob(
              drawable,
              Math.max(1, ib.width * 2),
              Math.max(1, ib.height * 2),
              Boolean(darkMode && ib.smartDarkInvert)
            );
            if (pngBlob) dataUrl = await blobToDataUrl(pngBlob);
          }
        } catch {
          dataUrl = null;
        }
      }
      if (!dataUrl && !ib.pdfClip && ib.assetId) {
        const asset = await getAsset(ib.assetId);
        if (asset) {
          dataUrl = await blobToDataUrl(asset.blob);
        }
      }
      if (!dataUrl || !SAFE_IMAGE_DATA_URL_RE.test(dataUrl)) continue;
      const opAttr = ib.opacity !== undefined && ib.opacity < 1 ? ` opacity="${ib.opacity}"` : '';
      const rotAttr = ib.rotation
        ? ` transform="rotate(${ib.rotation} ${(ib.x + ib.width / 2).toFixed(1)} ${(ib.y + ib.height / 2).toFixed(1)})"`
        : '';
      elements.push(
        `<image href="${escapeXml(dataUrl)}" x="${ib.x}" y="${ib.y}" width="${ib.width}" height="${ib.height}"${opAttr}${rotAttr} preserveAspectRatio="none" />`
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
      const sw = stroke.tool === 'highlighter' ? stroke.size * 2.6 : Math.max(1.2, stroke.size * 0.72);
      const dashAttr = s.dashed
        ? ` stroke-dasharray="${Math.max(5, sw * 3).toFixed(1)} ${Math.max(4, sw * 2.2).toFixed(1)}"`
        : '';
      const fillAttr =
        s.fillOpacity && s.fillOpacity > 0 && isClosedShapeKind(s.kind)
          ? `fill="${color}" fill-opacity="${s.fillOpacity}"`
          : 'fill="none"';
      if (s.kind === 'circle' || s.kind === 'ellipse') {
        const cx = s.cx ?? 0;
        const cy = s.cy ?? 0;
        const rx = s.rx ?? 10;
        const ry = s.ry ?? rx;
        const rotAttr = s.rotation
          ? ` transform="rotate(${((s.rotation * 180) / Math.PI).toFixed(2)} ${cx} ${cy})"`
          : '';
        elements.push(
          `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"${rotAttr} ${fillAttr} stroke="${color}" stroke-width="${sw}"${dashAttr} stroke-opacity="${opacity}" />`
        );
      } else if (isClosedShapeKind(s.kind)) {
        const ptsAttr = s.points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        elements.push(
          `<polygon points="${ptsAttr}" ${fillAttr} stroke="${color}" stroke-width="${sw}"${dashAttr} stroke-linejoin="round" stroke-opacity="${opacity}" />`
        );
      } else if (s.points.length >= 2) {
        const ptsAttr = s.points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        elements.push(
          `<polyline points="${ptsAttr}" fill="none" stroke="${color}" stroke-width="${sw}"${dashAttr} stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}" />`
        );
        if (s.kind === 'arrow' || s.kind === 'doubleArrow') {
          const headLen = Math.max(11, sw * 4.2);
          const spread = Math.PI / 6.5;
          const pushHead = (p1: { x: number; y: number }, p2: { x: number; y: number }) => {
            const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
            const ax = p2.x - headLen * Math.cos(angle - spread);
            const ay = p2.y - headLen * Math.sin(angle - spread);
            const bx = p2.x - headLen * Math.cos(angle + spread);
            const by = p2.y - headLen * Math.sin(angle + spread);
            const headPts = `${ax.toFixed(1)},${ay.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)} ${bx.toFixed(1)},${by.toFixed(1)}`;
            elements.push(
              `<polyline points="${headPts}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}" />`
            );
          };
          pushHead(s.points[s.points.length - 2], s.points[s.points.length - 1]);
          if (s.kind === 'doubleArrow') {
            pushHead(s.points[1], s.points[0]);
          }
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
