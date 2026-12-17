import type { PaperTemplate } from '../types/note';

export const PAPER_TEMPLATES: { id: PaperTemplate; label: string }[] = [
  { id: 'blank', label: 'Trắng trơn' },
  { id: 'ruled', label: 'Kẻ ngang' },
  { id: 'grid', label: 'Ô vuông' },
  { id: 'dot', label: 'Chấm bi (Dot)' },
  { id: 'cornell', label: 'Cornell Notes' },
];

export function renderPaperBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  template: PaperTemplate,
  lineSpacing: number,
  darkMode: boolean
): void {
  const bg = darkMode ? '#1a1c21' : '#ffffff';
  ctx.save();
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  if (template === 'blank') {
    ctx.restore();
    return;
  }

  const spacing = Math.max(16, lineSpacing || 28);
  const lineColor = darkMode ? 'rgba(255, 255, 255, 0.08)' : 'rgba(24, 24, 27, 0.085)';
  const marginColor = darkMode ? 'rgba(248, 113, 113, 0.28)' : 'rgba(220, 38, 38, 0.24)';
  const dotColor = darkMode ? 'rgba(255, 255, 255, 0.22)' : 'rgba(24, 24, 27, 0.22)';

  ctx.lineWidth = 1;

  if (template === 'ruled') {
    const marginX = 76;
    const startY = 84;
    ctx.strokeStyle = lineColor;
    ctx.beginPath();
    for (let y = startY; y < height - 36; y += spacing) {
      const py = Math.round(y) + 0.5;
      ctx.moveTo(28, py);
      ctx.lineTo(width - 28, py);
    }
    ctx.stroke();

    ctx.strokeStyle = marginColor;
    ctx.beginPath();
    ctx.moveTo(marginX + 0.5, 0);
    ctx.lineTo(marginX + 0.5, height);
    ctx.stroke();
  } else if (template === 'grid') {
    ctx.strokeStyle = lineColor;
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
    ctx.fillStyle = dotColor;
    for (let y = spacing; y < height - spacing / 2; y += spacing) {
      for (let x = spacing; x < width - spacing / 2; x += spacing) {
        ctx.fillRect(Math.round(x) - 0.75, Math.round(y) - 0.75, 1.5, 1.5);
      }
    }
  } else if (template === 'cornell') {
    const topBand = 96;
    const cueX = Math.round(width * 0.27);
    const summaryY = Math.round(height - 165);

    ctx.strokeStyle = lineColor;
    ctx.beginPath();
    for (let y = topBand + spacing; y < summaryY; y += spacing) {
      const py = Math.round(y) + 0.5;
      ctx.moveTo(cueX + 12, py);
      ctx.lineTo(width - 28, py);
    }
    ctx.stroke();

    ctx.strokeStyle = darkMode ? 'rgba(96, 165, 250, 0.35)' : 'rgba(37, 99, 235, 0.32)';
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
