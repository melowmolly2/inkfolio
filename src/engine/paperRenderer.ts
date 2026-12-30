import type { PaperTemplate } from '../types/note';
import { getTheme, type ThemeId } from './themes';

export const PAPER_TEMPLATES: { id: PaperTemplate; label: string }[] = [
  { id: 'blank', label: 'Trắng trơn' },
  { id: 'ruled', label: 'Kẻ ngang' },
  { id: 'grid', label: 'Ô vuông' },
  { id: 'dot', label: 'Chấm bi (Dot)' },
  { id: 'cornell', label: 'Cornell Notes' },
  { id: 'two-column', label: 'Chia 2 cột' },
  { id: 'weekly', label: 'Kế hoạch tuần' },
  { id: 'engineering', label: 'Lưới kỹ thuật' },
  { id: 'isometric', label: 'Isometric 3D' },
  { id: 'music', label: 'Khuông nhạc' },
  { id: 'hanzi', label: 'Ô luyện chữ' },
];

export type LineSpacingPreset = 'xs' | 'small' | 'medium' | 'large' | 'xl';

export const MIN_LINE_SPACING = 16;
export const MAX_LINE_SPACING = 64;
export const LINE_SPACING_STEP = 2;

export function clampLineSpacing(value: number): number {
  if (!Number.isFinite(value)) return 28;
  return Math.max(MIN_LINE_SPACING, Math.min(MAX_LINE_SPACING, Math.round(value)));
}

export const SPACING_PRESET_LABELS: { id: LineSpacingPreset; label: string }[] = [
  { id: 'xs', label: 'Rất nhỏ' },
  { id: 'small', label: 'Nhỏ' },
  { id: 'medium', label: 'Vừa' },
  { id: 'large', label: 'To' },
  { id: 'xl', label: 'Rất to' },
];

export const SPACING_PRESETS: Record<PaperTemplate, Record<LineSpacingPreset, number>> = {
  blank: { xs: 28, small: 28, medium: 28, large: 28, xl: 28 },
  ruled: { xs: 18, small: 24, medium: 32, large: 42, xl: 54 },
  cornell: { xs: 18, small: 24, medium: 32, large: 42, xl: 54 },
  grid: { xs: 16, small: 20, medium: 28, large: 38, xl: 50 },
  dot: { xs: 16, small: 20, medium: 28, large: 38, xl: 50 },
  isometric: { xs: 18, small: 24, medium: 32, large: 42, xl: 54 },
  music: { xs: 16, small: 20, medium: 26, large: 34, xl: 44 },
  'two-column': { xs: 18, small: 24, medium: 32, large: 42, xl: 54 },
  weekly: { xs: 20, small: 24, medium: 28, large: 34, xl: 40 },
  hanzi: { xs: 28, small: 36, medium: 46, large: 56, xl: 64 },
  engineering: { xs: 20, small: 28, medium: 40, large: 50, xl: 60 },
};

export function getSpacingForTemplate(
  template: PaperTemplate,
  preset: LineSpacingPreset
): number {
  const map = SPACING_PRESETS[template] ?? SPACING_PRESETS.ruled;
  return map[preset] ?? map.medium;
}

export function findExactSpacingPreset(
  template: PaperTemplate,
  lineSpacing: number
): LineSpacingPreset | null {
  const map = SPACING_PRESETS[template] ?? SPACING_PRESETS.ruled;
  for (const key of Object.keys(map) as LineSpacingPreset[]) {
    if (map[key] === lineSpacing) return key;
  }
  return null;
}

export function detectSpacingPreset(
  template: PaperTemplate,
  lineSpacing: number
): LineSpacingPreset {
  if (template === 'blank') return 'medium';
  const map = SPACING_PRESETS[template] ?? SPACING_PRESETS.ruled;
  let best: LineSpacingPreset = 'medium';
  let bestDiff = Infinity;
  (Object.keys(map) as LineSpacingPreset[]).forEach((key) => {
    const diff = Math.abs(map[key] - lineSpacing);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = key;
    }
  });
  return best;
}

export function renderPaperBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  template: PaperTemplate,
  lineSpacing: number,
  darkModeOrTheme: boolean | ThemeId,
  clipRect?: { x: number; y: number; w: number; h: number }
): void {
  const themeId: ThemeId =
    typeof darkModeOrTheme === 'boolean'
      ? darkModeOrTheme
        ? 'dark'
        : 'light'
      : darkModeOrTheme;
  const theme = getTheme(themeId);

  const visX0 = clipRect ? Math.max(0, clipRect.x) : 0;
  const visY0 = clipRect ? Math.max(0, clipRect.y) : 0;
  const visX1 = clipRect ? Math.min(width, clipRect.x + clipRect.w) : width;
  const visY1 = clipRect ? Math.min(height, clipRect.y + clipRect.h) : height;
  if (visX1 <= visX0 || visY1 <= visY0) return;

  ctx.save();
  ctx.fillStyle = theme.paperBg;
  ctx.fillRect(visX0, visY0, visX1 - visX0, visY1 - visY0);

  if (template === 'blank') {
    ctx.restore();
    return;
  }

  const spacing = clampLineSpacing(lineSpacing || 28);
  ctx.lineWidth = 1;

  if (template === 'ruled') {
    const startY = 84;
    const firstY = startY + Math.max(0, Math.floor((visY0 - startY) / spacing)) * spacing;
    const endY = Math.min(height - 36, visY1);
    const x0 = Math.max(28, visX0);
    const x1 = Math.min(width - 28, visX1);
    if (x1 > x0) {
      ctx.strokeStyle = theme.lineColor;
      ctx.beginPath();
      for (let y = firstY; y < endY; y += spacing) {
        if (y < visY0) continue;
        const py = Math.round(y) + 0.5;
        ctx.moveTo(x0, py);
        ctx.lineTo(x1, py);
      }
      ctx.stroke();
    }
  } else if (template === 'grid') {
    ctx.strokeStyle = theme.lineColor;
    ctx.beginPath();
    const firstX = Math.max(spacing, Math.ceil(visX0 / spacing) * spacing);
    for (let x = firstX; x < Math.min(width, visX1); x += spacing) {
      const px = Math.round(x) + 0.5;
      ctx.moveTo(px, visY0);
      ctx.lineTo(px, visY1);
    }
    const firstY = Math.max(spacing, Math.ceil(visY0 / spacing) * spacing);
    for (let y = firstY; y < Math.min(height, visY1); y += spacing) {
      const py = Math.round(y) + 0.5;
      ctx.moveTo(visX0, py);
      ctx.lineTo(visX1, py);
    }
    ctx.stroke();
  } else if (template === 'dot') {
    ctx.fillStyle = theme.dotColor;
    const firstY = Math.max(spacing, Math.ceil((visY0 - 1) / spacing) * spacing);
    const endY = Math.min(height - spacing / 2, visY1 + 1);
    const firstX = Math.max(spacing, Math.ceil((visX0 - 1) / spacing) * spacing);
    const endX = Math.min(width - spacing / 2, visX1 + 1);
    for (let y = firstY; y < endY; y += spacing) {
      for (let x = firstX; x < endX; x += spacing) {
        ctx.fillRect(Math.round(x) - 0.75, Math.round(y) - 0.75, 1.5, 1.5);
      }
    }
  } else if (template === 'cornell') {
    const topBand = 96;
    const cueX = Math.round(width * 0.27);
    const summaryY = Math.round(height - 165);

    ctx.strokeStyle = theme.lineColor;
    ctx.beginPath();
    const firstY = topBand + spacing + Math.max(0, Math.floor((visY0 - (topBand + spacing)) / spacing)) * spacing;
    const endY = Math.min(summaryY, visY1);
    for (let y = firstY; y < endY; y += spacing) {
      if (y < visY0) continue;
      const py = Math.round(y) + 0.5;
      ctx.moveTo(cueX + 12, py);
      ctx.lineTo(width - 28, py);
    }
    ctx.stroke();

    ctx.strokeStyle = theme.cornellLineColor;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(28, topBand + 0.5);
    ctx.lineTo(width - 28, topBand + 0.5);
    ctx.moveTo(cueX + 0.5, topBand);
    ctx.lineTo(cueX + 0.5, summaryY);
    ctx.moveTo(28, summaryY + 0.5);
    ctx.lineTo(width - 28, summaryY + 0.5);
    ctx.stroke();
  } else if (template === 'isometric') {
    const stepX = spacing * Math.cos(Math.PI / 6);
    const tan30 = Math.tan(Math.PI / 6);
    ctx.strokeStyle = theme.lineColor;
    ctx.beginPath();
    ctx.rect(visX0, visY0, visX1 - visX0, visY1 - visY0);
    ctx.clip();
    ctx.beginPath();
    const firstX = Math.max(stepX, Math.ceil(visX0 / stepX) * stepX);
    for (let x = firstX; x < Math.min(width, visX1); x += stepX) {
      const px = Math.round(x) + 0.5;
      ctx.moveTo(px, visY0);
      ctx.lineTo(px, visY1);
    }
    const baseOffset = -width * tan30;
    const minPosY0 = visY0 - visX1 * tan30;
    const maxPosY0 = visY1 - visX0 * tan30;
    const startPos = baseOffset + Math.max(0, Math.floor((minPosY0 - baseOffset) / spacing)) * spacing;
    for (let y0 = startPos; y0 <= maxPosY0; y0 += spacing) {
      ctx.moveTo(visX0, y0 + visX0 * tan30);
      ctx.lineTo(visX1, y0 + visX1 * tan30);
    }
    const minNegY0 = visY0 + visX0 * tan30;
    const maxNegY0 = visY1 + visX1 * tan30;
    const startNeg = baseOffset + Math.max(0, Math.floor((minNegY0 - baseOffset) / spacing)) * spacing;
    for (let y0 = startNeg; y0 <= maxNegY0; y0 += spacing) {
      ctx.moveTo(visX0, y0 - visX0 * tan30);
      ctx.lineTo(visX1, y0 - visX1 * tan30);
    }
    ctx.stroke();
  } else if (template === 'music') {
    const intra = Math.max(5, Math.round(spacing * 0.34));
    const stride = Math.round(spacing * 2.8);
    ctx.strokeStyle = theme.lineColor;
    ctx.beginPath();
    const firstStaff = 64 + Math.max(0, Math.floor((visY0 - 64 - intra * 4) / stride)) * stride;
    for (let yTop = firstStaff; yTop + intra * 4 < height - 36 && yTop <= visY1; yTop += stride) {
      for (let i = 0; i < 5; i++) {
        const py = Math.round(yTop + i * intra) + 0.5;
        ctx.moveTo(36, py);
        ctx.lineTo(width - 36, py);
      }
    }
    ctx.stroke();
  } else if (template === 'two-column') {
    const topY = 84;
    const midX = Math.round(width / 2);
    ctx.strokeStyle = theme.lineColor;
    ctx.beginPath();
    const firstY = topY + spacing + Math.max(0, Math.floor((visY0 - (topY + spacing)) / spacing)) * spacing;
    const endY = Math.min(height - 36, visY1);
    for (let y = firstY; y < endY; y += spacing) {
      if (y < visY0) continue;
      const py = Math.round(y) + 0.5;
      ctx.moveTo(28, py);
      ctx.lineTo(midX - 14, py);
      ctx.moveTo(midX + 14, py);
      ctx.lineTo(width - 28, py);
    }
    ctx.stroke();
    ctx.strokeStyle = theme.cornellLineColor;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(28, topY + 0.5);
    ctx.lineTo(width - 28, topY + 0.5);
    ctx.moveTo(midX + 0.5, topY);
    ctx.lineTo(midX + 0.5, height - 32);
    ctx.stroke();
  } else if (template === 'weekly') {
    const margin = 28;
    const top = 40;
    const gap = 14;
    const cols = 2;
    const rows = 4;
    const cellW = (width - margin * 2 - gap * (cols - 1)) / cols;
    const cellH = (height - top - margin - gap * (rows - 1)) / rows;
    const labels = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN', 'NOTES'];
    const lineStep = Math.max(18, Math.round(spacing * 0.85));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = margin + c * (cellW + gap);
        const cy = top + r * (cellH + gap);
        if (cx + cellW < visX0 || cx > visX1 || cy + cellH < visY0 || cy > visY1) continue;
        ctx.strokeStyle = theme.cornellLineColor;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(cx + 0.5, cy + 0.5, cellW, cellH);
        ctx.beginPath();
        ctx.moveTo(cx, cy + 26.5);
        ctx.lineTo(cx + cellW, cy + 26.5);
        ctx.stroke();
        ctx.fillStyle = theme.cornellLineColor;
        ctx.font = '600 11px system-ui, -apple-system, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(labels[r * cols + c], cx + 10, cy + 14);
        ctx.strokeStyle = theme.lineColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let ly = cy + 26 + lineStep; ly < cy + cellH - 8; ly += lineStep) {
          const py = Math.round(ly) + 0.5;
          ctx.moveTo(cx + 8, py);
          ctx.lineTo(cx + cellW - 8, py);
        }
        ctx.stroke();
      }
    }
  } else if (template === 'hanzi') {
    const box = spacing;
    const colGap = 6;
    const rowGap = 12;
    const cellStrideX = box + colGap;
    const cellStrideY = box + rowGap;
    const usableW = Math.max(box, width - 56);
    const cols = Math.max(1, Math.floor((usableW + colGap) / cellStrideX));
    const gridW = cols * box + (cols - 1) * colGap;
    const startX = Math.round((width - gridW) / 2);

    const firstRow = Math.max(0, Math.floor((visY0 - 64 - box) / cellStrideY));
    const firstY = 64 + firstRow * cellStrideY;
    const maxY = Math.min(height - 36, visY1 + box);
    const firstCol = Math.max(0, Math.floor((visX0 - startX - box) / cellStrideX));
    const endCol = Math.min(cols - 1, Math.ceil((visX1 - startX) / cellStrideX));

    if (firstCol <= endCol && firstY + box <= height - 36) {
      // Pass 1: batch all dashed crosshairs into a single stroke
      ctx.save();
      ctx.strokeStyle = theme.lineColor;
      ctx.lineWidth = 0.8;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      for (let y = firstY; y + box <= height - 36 && y <= maxY; y += cellStrideY) {
        if (y + box < visY0) continue;
        const midY = y + box / 2;
        for (let c = firstCol; c <= endCol; c++) {
          const x = startX + c * cellStrideX;
          if (x + box < visX0 || x > visX1) continue;
          ctx.moveTo(x + box / 2, y);
          ctx.lineTo(x + box / 2, y + box);
          ctx.moveTo(x, midY);
          ctx.lineTo(x + box, midY);
        }
      }
      ctx.stroke();
      ctx.restore();

      // Pass 2: batch all outer squares into a single stroke
      ctx.strokeStyle = theme.cornellLineColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let y = firstY; y + box <= height - 36 && y <= maxY; y += cellStrideY) {
        if (y + box < visY0) continue;
        for (let c = firstCol; c <= endCol; c++) {
          const x = startX + c * cellStrideX;
          if (x + box < visX0 || x > visX1) continue;
          ctx.rect(x + 0.5, y + 0.5, box, box);
        }
      }
      ctx.stroke();
    }
  } else if (template === 'engineering') {
    const minor = spacing / 5;
    ctx.save();
    ctx.strokeStyle = theme.lineColor;
    ctx.lineWidth = 0.6;
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    const firstMinorX = Math.max(minor, Math.ceil(visX0 / minor) * minor);
    for (let x = firstMinorX; x < Math.min(width, visX1); x += minor) {
      const px = Math.round(x) + 0.5;
      ctx.moveTo(px, visY0);
      ctx.lineTo(px, visY1);
    }
    const firstMinorY = Math.max(minor, Math.ceil(visY0 / minor) * minor);
    for (let y = firstMinorY; y < Math.min(height, visY1); y += minor) {
      const py = Math.round(y) + 0.5;
      ctx.moveTo(visX0, py);
      ctx.lineTo(visX1, py);
    }
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = theme.cornellLineColor;
    ctx.lineWidth = 1.1;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    const firstMajorX = Math.max(spacing, Math.ceil(visX0 / spacing) * spacing);
    for (let x = firstMajorX; x < Math.min(width, visX1); x += spacing) {
      const px = Math.round(x) + 0.5;
      ctx.moveTo(px, visY0);
      ctx.lineTo(px, visY1);
    }
    const firstMajorY = Math.max(spacing, Math.ceil(visY0 / spacing) * spacing);
    for (let y = firstMajorY; y < Math.min(height, visY1); y += spacing) {
      const py = Math.round(y) + 0.5;
      ctx.moveTo(visX0, py);
      ctx.lineTo(visX1, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}
