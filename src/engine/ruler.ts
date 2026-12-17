import type { RulerState } from '../types/note';

export const RULER_HEIGHT = 56;
export const SNAP_ANGLES = [-90, -60, -45, -30, 0, 30, 45, 60, 90];

export function normalizeRulerAngle(deg: number): number {
  let a = ((deg + 180) % 360 + 360) % 360 - 180;
  if (a > 90) a -= 180;
  if (a < -90) a += 180;
  return a;
}

export function snapRulerAngle(
  deg: number,
  threshold = 2.5
): { angle: number; snapped: boolean } {
  const norm = normalizeRulerAngle(deg);
  for (const target of SNAP_ANGLES) {
    if (Math.abs(norm - target) <= threshold) {
      return { angle: target, snapped: true };
    }
  }
  return { angle: Math.round(norm * 10) / 10, snapped: false };
}

export function detectRulerEdgeLock(
  pt: { x: number; y: number },
  ruler: RulerState,
  lockRadius = 18
): 'top' | 'bottom' | null {
  const rad = (-ruler.angle * Math.PI) / 180;
  const dx = pt.x - ruler.x;
  const dy = pt.y - ruler.y;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;

  const halfLen = ruler.length / 2 + 16;
  const halfH = RULER_HEIGHT / 2;
  if (Math.abs(lx) > halfLen) return null;

  if (Math.abs(ly + halfH) <= lockRadius) return 'top';
  if (Math.abs(ly - halfH) <= lockRadius) return 'bottom';
  return null;
}

export function projectPointOntoRulerEdge(
  pt: { x: number; y: number },
  ruler: RulerState,
  edge: 'top' | 'bottom',
  offset = 0
): { x: number; y: number } {
  const rad = (ruler.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = pt.x - ruler.x;
  const dy = pt.y - ruler.y;

  // Dot along ruler tangent (cos, sin)
  const rawLx = dx * cos + dy * sin;
  const maxLx = ruler.length / 2 + 8;
  const lx = Math.max(-maxLx, Math.min(maxLx, rawLx));
  const ly = edge === 'top' ? -RULER_HEIGHT / 2 - offset : RULER_HEIGHT / 2 + offset;

  return {
    x: ruler.x + lx * cos - ly * sin,
    y: ruler.y + lx * sin + ly * cos,
  };
}
