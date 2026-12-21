import type { PaperTemplate } from '../types/note';
import { getTheme, type ThemeId } from './themes';

export const PAPER_TEMPLATES: { id: PaperTemplate; label: string }[] = [
  { id: 'blank', label: 'Trắng trơn' },
  { id: 'ruled', label: 'Kẻ ngang' },
  { id: 'grid', label: 'Ô vuông' },
  { id: 'dot', label: 'Chấm bi (Dot)' },
  { id: 'cornell', label: 'Cornell Notes' },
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
};

export function getSpacingForTemplate(
  template: PaperTemplate,
  preset: LineSpacingPreset
): number {
  return SPACING_PRESETS[template][preset];
}

export function findExactSpacingPreset(
  template: PaperTemplate,
  lineSpacing: number
): LineSpacingPreset | null {
  const map = SPACING_PRESETS[template];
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
  const map = SPACING_PRESETS[template];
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
  darkModeOrTheme: boolean | ThemeId
): void {
  const themeId: ThemeId =
    typeof darkModeOrTheme === 'boolean'
      ? darkModeOrTheme
        ? 'dark'
        : 'light'
      : darkModeOrTheme;
  const theme = getTheme(themeId);

  ctx.save();
  ctx.fillStyle = theme.paperBg;
  ctx.fillRect(0, 0, width, height);

  if (template === 'blank') {
    ctx.restore();
    return;
  }

  const spacing = clampLineSpacing(lineSpacing || 28);
  ctx.lineWidth = 1;

  if (template === 'ruled') {
    const marginX = 76;
    const startY = 84;
    ctx.strokeStyle = theme.lineColor;
    ctx.beginPath();
    for (let y = startY; y < height - 36; y += spacing) {
      const py = Math.round(y) + 0.5;
      ctx.moveTo(28, py);
      ctx.lineTo(width - 28, py);
    }
    ctx.stroke();

    ctx.strokeStyle = theme.marginColor;
    ctx.beginPath();
    ctx.moveTo(marginX + 0.5, 0);
    ctx.lineTo(marginX + 0.5, height);
    ctx.stroke();
  } else if (template === 'grid') {
    ctx.strokeStyle = theme.lineColor;
    ctx.beginPath();
    for (let x = spacing; x < width; x += spacing) {
      const px = Math.round(x) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
    }
    for (let y = spacing; y < height; y += spacing) {
      const py = Math.round(y) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
    }
    ctx.stroke();
  } else if (template === 'dot') {
    ctx.fillStyle = theme.dotColor;
    for (let y = spacing; y < height - spacing / 2; y += spacing) {
      for (let x = spacing; x < width - spacing / 2; x += spacing) {
        ctx.fillRect(Math.round(x) - 0.75, Math.round(y) - 0.75, 1.5, 1.5);
      }
    }
  } else if (template === 'cornell') {
    const topBand = 96;
    const cueX = Math.round(width * 0.27);
    const summaryY = Math.round(height - 165);

    ctx.strokeStyle = theme.lineColor;
    ctx.beginPath();
    for (let y = topBand + spacing; y < summaryY; y += spacing) {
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
  }

  ctx.restore();
}
