export function computeRotatedImageResize(
  origin: { x: number; y: number; width: number; height: number; rotation?: number },
  rawDx: number,
  rawDy: number,
  shiftKey: boolean
): { x: number; y: number; width: number; height: number } {
  const ow = origin.width;
  const oh = origin.height;
  const ratio = ow / Math.max(1, oh);
  const rotDeg = origin.rotation ?? 0;
  const rotRad = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(rotRad);
  const sin = Math.sin(rotRad);
  const dx = rawDx * cos + rawDy * sin;
  const dy = -rawDx * sin + rawDy * cos;
  const minSide = 16;

  let width: number;
  let height: number;
  if (shiftKey) {
    width = Math.max(minSide, Math.round(ow + dx));
    height = Math.max(minSide, Math.round(oh + dy));
  } else if (Math.abs(dx) >= Math.abs(dy)) {
    const minW = Math.max(minSide, Math.round(minSide * ratio));
    width = Math.max(minW, Math.round(ow + dx));
    height = Math.max(minSide, Math.round(width / ratio));
  } else {
    const minH = Math.max(minSide, Math.round(minSide / ratio));
    height = Math.max(minH, Math.round(oh + dy));
    width = Math.max(minSide, Math.round(height * ratio));
  }

  if (!rotDeg) {
    return { x: origin.x, y: origin.y, width, height };
  }

  const dw = width - ow;
  const dh = height - oh;
  return {
    x: origin.x + (dw * cos - dh * sin - dw) / 2,
    y: origin.y + (dw * sin + dh * cos - dh) / 2,
    width,
    height,
  };
}
