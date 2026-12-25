import type { Language } from '../i18n/translations';
import type { BBox, Folder, Notebook, StrokePoint } from '../types/note';

function makePoints(coords: [number, number, number?][]): StrokePoint[] {
  const t0 = Date.now() - 10000;
  return coords.map(([x, y, p = 0.55], i) => ({
    x,
    y,
    pressure: p,
    tiltX: 0,
    tiltY: 0,
    t: t0 + i * 16,
  }));
}

function bboxOf(pts: { x: number; y: number }[], pad = 10): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
}

export function createSeedData(lang: Language = 'vi'): { folders: Folder[]; notebooks: Notebook[] } {
  const now = Date.now();
  const isVi = lang === 'vi';
  const folderId = 'folder-study';

  const folders: Folder[] = [
    {
      id: folderId,
      name: isVi ? 'Ghi chú nhanh' : 'Quick Notes',
      color: '#2563eb',
      createdAt: now,
    },
  ];

  // Sample handwritten-like strokes ("Ink" + wave + underline + recognized shape diagram)
  const wavePts = makePoints([
    [68, 128, 0.35],
    [95, 114, 0.65],
    [130, 126, 0.72],
    [168, 112, 0.68],
    [206, 125, 0.62],
    [245, 114, 0.5],
    [282, 123, 0.38],
  ]);

  const highlightPts = makePoints([
    [64, 92, 0.5],
    [140, 91, 0.5],
    [220, 92, 0.5],
    [295, 91, 0.5],
  ]);

  const box1Pts = [
    { x: 76, y: 210 },
    { x: 246, y: 210 },
    { x: 246, y: 292 },
    { x: 76, y: 292 },
  ];
  const arrowPts = [
    { x: 256, y: 251 },
    { x: 356, y: 251 },
  ];
  const circleCx = 420;
  const circleCy = 251;
  const circleR = 46;

  const notebook: Notebook = {
    id: 'nb-welcome',
    title: isVi ? 'Sổ tay mẫu — InkFolio' : 'Welcome Notebook — InkFolio',
    folderId,
    tags: isVi ? ['huong-dan', 'viet-tay'] : ['guide', 'handwriting'],
    coverColor: '#2563eb',
    defaultTemplate: 'dot',
    defaultPageSize: 'a4',
    starred: true,
    createdAt: now,
    updatedAt: now,
    pages: [
      {
        id: 'page-welcome-1',
        width: 794,
        height: 1123,
        template: 'dot',
        lineSpacing: 28,
        strokes: [
          {
            id: 'seed-highlight-1',
            tool: 'highlighter',
            color: '#fde047',
            size: 11,
            opacity: 0.42,
            points: highlightPts,
            bbox: bboxOf(highlightPts, 18),
          },
          {
            id: 'seed-wave-1',
            tool: 'fountain',
            color: '#2563eb',
            size: 4.5,
            opacity: 1,
            points: wavePts,
            bbox: bboxOf(wavePts, 8),
          },
          {
            id: 'seed-rect-1',
            tool: 'ballpoint',
            color: '#18181b',
            size: 3,
            opacity: 1,
            points: makePoints(box1Pts.map((p) => [p.x, p.y, 0.55])),
            bbox: bboxOf(box1Pts, 6),
            shape: {
              kind: 'rectangle',
              points: box1Pts,
            },
          },
          {
            id: 'seed-arrow-1',
            tool: 'ballpoint',
            color: '#2563eb',
            size: 3,
            opacity: 1,
            points: makePoints(arrowPts.map((p) => [p.x, p.y, 0.55])),
            bbox: bboxOf(arrowPts, 12),
            shape: {
              kind: 'arrow',
              points: arrowPts,
            },
          },
          {
            id: 'seed-circle-1',
            tool: 'ballpoint',
            color: '#15803d',
            size: 3,
            opacity: 1,
            points: makePoints([
              [circleCx - circleR, circleCy, 0.55],
              [circleCx + circleR, circleCy, 0.55],
            ]),
            bbox: {
              minX: circleCx - circleR - 6,
              minY: circleCy - circleR - 6,
              maxX: circleCx + circleR + 6,
              maxY: circleCy + circleR + 6,
            },
            shape: {
              kind: 'circle',
              points: [],
              cx: circleCx,
              cy: circleCy,
              rx: circleR,
              ry: circleR,
            },
          },
        ],
        textBlocks: [
          {
            id: 'seed-txt-title',
            x: 64,
            y: 52,
            width: 660,
            height: 76,
            content: isVi
              ? '# Chào mừng đến với **InkFolio**\nViết tay siêu nhẹ như *Microsoft Journal*, nâng cấp Markdown, LaTeX & PDF.'
              : '# Welcome to **InkFolio**\nLightweight handwriting inspired by *Microsoft Journal*, powered by Markdown, LaTeX & PDF.',
            fontSize: 16,
            color: '#18181b',
            bgColor: 'transparent',
          },
          {
            id: 'seed-txt-tips',
            x: 64,
            y: 330,
            width: 660,
            height: 330,
            content: isVi
              ? [
                  '### Mẹo dùng nhanh',
                  '- **Gạch xóa (Scratch-out):** Quệt qua lại 3 nhịp lên nét chữ để xóa tức thì như MS Journal.',
                  '- **Giữ tay nắn hình (Hold-to-Shape):** Vẽ đường thẳng, mũi tên, tròn, vuông, tam giác rồi giữ bút ~0.4s.',
                  '- **Khoanh vùng Lasso:** Khoanh quanh nét vẽ / chữ để di chuyển, phóng to thu nhỏ, đổi màu hoặc OCR.',
                  '- **Học bài & PDF:** Dùng **Băng che (Study Tape)** để tự kiểm tra, mở **Split View**, **Bảng vô hạn** hoặc nhập PDF chú thích.',
                  '- **Dark Mode thông minh & Chống tỳ tay:** Mực đen tự đổi sáng trên nền tối; bút viết ngay còn ngón tay cuộn/zoom mượt.',
                  '- **Đồng bộ & Trợ giúp:** Đồng bộ Obsidian / WebDAV / GitHub (có E2EE). Nhấn phím **`?`** bất cứ lúc nào để mở Hướng dẫn & Phím tắt!',
                ].join('\n')
              : [
                  '### Quick Tips',
                  '- **Scratch-out:** Scribble back and forth 3 times over any stroke to erase it instantly.',
                  '- **Hold-to-Shape:** Draw a line, arrow, circle, box, or triangle and hold ~0.4s to snap.',
                  '- **Lasso Selection:** Circle strokes or text to move, resize, duplicate, recolor, or run OCR.',
                  '- **Study & PDF:** Use **Study Tape** masks for active recall, open **Split View**, try **Infinite Canvas**, or annotate PDFs.',
                  '- **Smart Dark Mode & Palm Rejection:** Dark ink adapts automatically; draw with stylus while fingers scroll & zoom.',
                  '- **Sync & Help:** Sync with Obsidian, WebDAV, or GitHub (with E2EE). Press **`?`** anytime for the Quick Guide & Shortcuts!',
                ].join('\n'),
            fontSize: 14,
            color: '#18181b',
            bgColor: 'rgba(37, 99, 235, 0.05)',
          },
          {
            id: 'seed-txt-math',
            x: 64,
            y: 685,
            width: 660,
            height: 155,
            content: isVi
              ? [
                  '### Ghi chú kết hợp Toán học (KaTeX)',
                  'Nhấp đúp vào khung này để sửa trực tiếp Markdown & LaTeX, ví dụ $E = mc^2$:',
                  '',
                  '$$\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}$$',
                ].join('\n')
              : [
                  '### Mixed Notes with Math (KaTeX)',
                  'Double-click this block to edit Markdown & LaTeX live, e.g. $E = mc^2$:',
                  '',
                  '$$\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}$$',
                ].join('\n'),
            fontSize: 14,
            color: '#18181b',
            bgColor: 'rgba(250, 204, 21, 0.14)',
          },
        ],
        imageBlocks: [],
      },
      {
        id: 'page-welcome-2',
        width: 794,
        height: 1123,
        template: 'ruled',
        lineSpacing: 32,
        strokes: [],
        textBlocks: [],
        imageBlocks: [],
      },
    ],
  };

  return { folders, notebooks: [notebook] };
}
