export interface SnipRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SnipResizeHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e';

export function computeClampedSnipRect(
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  pageWidth: number,
  pageHeight: number
): SnipRect {
  const maxW = Math.max(0, pageWidth);
  const maxH = Math.max(0, pageHeight);
  const x0 = Math.max(0, Math.min(maxW, Math.min(p0.x, p1.x)));
  const x1 = Math.max(0, Math.min(maxW, Math.max(p0.x, p1.x)));
  const y0 = Math.max(0, Math.min(maxH, Math.min(p0.y, p1.y)));
  const y1 = Math.max(0, Math.min(maxH, Math.max(p0.y, p1.y)));
  return {
    x: x0,
    y: y0,
    width: Math.max(0, x1 - x0),
    height: Math.max(0, y1 - y0),
  };
}

export function resizeSnipRect(
  origin: SnipRect,
  handle: SnipResizeHandle,
  dx: number,
  dy: number,
  pageWidth: number,
  pageHeight: number,
  minSize = 24
): SnipRect {
  const safeMinW = Math.min(minSize, Math.max(1, pageWidth));
  const safeMinH = Math.min(minSize, Math.max(1, pageHeight));

  if (handle === 'move') {
    const x = Math.max(0, Math.min(pageWidth - origin.width, origin.x + dx));
    const y = Math.max(0, Math.min(pageHeight - origin.height, origin.y + dy));
    return { x, y, width: origin.width, height: origin.height };
  }

  let left = origin.x;
  let right = origin.x + origin.width;
  let top = origin.y;
  let bottom = origin.y + origin.height;

  if (handle.includes('w')) {
    left = Math.max(0, Math.min(right - safeMinW, origin.x + dx));
  }
  if (handle.includes('e')) {
    right = Math.min(pageWidth, Math.max(left + safeMinW, origin.x + origin.width + dx));
  }
  if (handle.includes('n')) {
    top = Math.max(0, Math.min(bottom - safeMinH, origin.y + dy));
  }
  if (handle.includes('s')) {
    bottom = Math.min(pageHeight, Math.max(top + safeMinH, origin.y + origin.height + dy));
  }

  return {
    x: left,
    y: top,
    width: Math.max(safeMinW, right - left),
    height: Math.max(safeMinH, bottom - top),
  };
}
