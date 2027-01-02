import type { StrokePoint } from '../types/note';

/** Minimum tilt (degrees) before pencil switches from tip writing to side-lead shading. */
export const PENCIL_SHADING_TILT_START_DEG = 20;
/** Tilt (degrees) at which pencil side-lead shading reaches maximum contact width. */
export const PENCIL_SHADING_TILT_MAX_DEG = 70;
/** Maximum width multiplier for tilted pencil shading. */
export const PENCIL_SHADING_MAX_WIDTH_FACTOR = 3.2;

/** Default italic fountain nib angle (40° in radians) when no stylus tilt/twist is present. */
export const DEFAULT_FOUNTAIN_NIB_ANGLE_RAD = (40 * Math.PI) / 180;

export interface PencilShadingMetrics {
  tiltDeg: number;
  /** Normalized shading intensity in [0, 1] */
  shadeRatio: number;
  /** Stroke width multiplier in [1.0, PENCIL_SHADING_MAX_WIDTH_FACTOR] */
  widthFactor: number;
  /** Opacity multiplier in [0.38, 0.85] (softer graphite as lead tilts flat) */
  opacityFactor: number;
  /** Subtle directional shading offset along the tilt azimuth (px) */
  shadeOffsetX: number;
  shadeOffsetY: number;
}

export interface CalligraphyNibMetrics {
  nibAngleRad: number;
  /** Cross-section width multiplier in [0.28, 1.0] */
  widthFactor: number;
}

export interface StylusPointerLike {
  pointerType: string;
  button: number;
  buttons: number;
}

/**
 * Computes clamped stylus tilt magnitude in degrees [0, 90] from W3C PointerEvent tiltX/tiltY.
 */
export function computeTiltMagnitude(tiltX: number, tiltY: number): number {
  const tx = Number.isFinite(tiltX) ? tiltX : 0;
  const ty = Number.isFinite(tiltY) ? tiltY : 0;
  return Math.min(90, Math.hypot(tx, ty));
}

/**
 * Computes realistic graphite pencil shading response from stylus tilt angle.
 * - Upright (< 20°): crisp graphite tip (1.0x width, 0.85 opacity).
 * - Tilted (20°..70°): smooth quadratic broadening up to 3.2x width and softer 0.38 opacity,
 *   matching physical side-of-lead shading on paper.
 */
export function computePencilTiltShading(
  point: Pick<StrokePoint, 'tiltX' | 'tiltY'>,
  baseSize: number
): PencilShadingMetrics {
  const tiltDeg = computeTiltMagnitude(point.tiltX, point.tiltY);
  const rawRatio =
    (tiltDeg - PENCIL_SHADING_TILT_START_DEG) /
    (PENCIL_SHADING_TILT_MAX_DEG - PENCIL_SHADING_TILT_START_DEG);
  const clamped = Math.max(0, Math.min(1, rawRatio));
  // Smooth ease-in curve so light unintentional tilt doesn't bloat handwriting
  const shadeRatio = clamped * clamped * (2 - clamped);
  const widthFactor = 1 + shadeRatio * (PENCIL_SHADING_MAX_WIDTH_FACTOR - 1);
  const opacityFactor = 0.85 - shadeRatio * 0.47;

  let shadeOffsetX = 0;
  let shadeOffsetY = 0;
  if (shadeRatio > 0.01 && tiltDeg > 0.001) {
    const offsetMag = baseSize * 0.35 * shadeRatio;
    shadeOffsetX = (point.tiltX / tiltDeg) * offsetMag;
    shadeOffsetY = (point.tiltY / tiltDeg) * offsetMag;
  }

  return {
    tiltDeg,
    shadeRatio,
    widthFactor,
    opacityFactor,
    shadeOffsetX,
    shadeOffsetY,
  };
}

/**
 * Computes calligraphic chisel-nib width modulation for fountain pen strokes.
 * Uses barrel `twist` when supported, falls back to stylus tilt azimuth when tilted >= 8°,
 * or classic 40° italic nib angle otherwise.
 *
 * Moving perpendicular to the nib produces full width (1.0); moving parallel produces
 * a crisp hairline (0.28).
 */
export function computeCalligraphyNibFactor(
  prevPt: StrokePoint | undefined,
  currPt: StrokePoint,
  nextPt: StrokePoint | undefined
): CalligraphyNibMetrics {
  const tiltDeg = computeTiltMagnitude(currPt.tiltX, currPt.tiltY);
  let nibAngleRad = DEFAULT_FOUNTAIN_NIB_ANGLE_RAD;
  if (typeof currPt.twist === 'number' && Number.isFinite(currPt.twist) && currPt.twist !== 0) {
    nibAngleRad = (currPt.twist * Math.PI) / 180;
  } else if (tiltDeg >= 8) {
    nibAngleRad = Math.atan2(currPt.tiltY, currPt.tiltX);
  }

  const from = prevPt ?? currPt;
  const to = nextPt ?? currPt;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.hypot(dx, dy) < 0.05) {
    return { nibAngleRad, widthFactor: 0.65 };
  }

  const strokeAngle = Math.atan2(dy, dx);
  const crossRatio = Math.abs(Math.sin(strokeAngle - nibAngleRad));
  const widthFactor = 0.28 + 0.72 * crossRatio;
  return { nibAngleRad, widthFactor };
}

/**
 * Returns true if any point in the stroke carries non-trivial stylus tilt or barrel twist.
 */
export function hasStylusTiltOrTwist(points: StrokePoint[]): boolean {
  for (const p of points) {
    if (computeTiltMagnitude(p.tiltX, p.tiltY) >= 8) return true;
    if (typeof p.twist === 'number' && p.twist !== 0) return true;
  }
  return false;
}

/**
 * Detects stylus tail/eraser end or dedicated eraser button per W3C Pointer Events spec
 * (Surface Pen tail eraser, Wacom eraser tip, S-Pen eraser mapping: button 5 or buttons bit 32).
 */
export function isStylusTailEraserEvent(e: StylusPointerLike): boolean {
  return e.pointerType === 'pen' && ((e.buttons & 32) === 32 || e.button === 5);
}

/**
 * Detects stylus side/barrel button (used for instant Lasso selection: button 2 or buttons bit 2).
 */
export function isStylusBarrelButtonEvent(e: StylusPointerLike): boolean {
  return (
    e.pointerType === 'pen' &&
    !isStylusTailEraserEvent(e) &&
    ((e.buttons & 2) === 2 || e.button === 2)
  );
}
