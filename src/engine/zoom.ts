export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2.5;

/**
 * Clamp zoom factor cleanly without intermediate decimal rounding so tiny
 * Windows Precision Touchpad pinch deltas accumulate smoothly.
 */
export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

/**
 * Compute the next zoom value from a wheel event emitted by either a discrete
 * mouse wheel (`Ctrl + Wheel`) or a precision trackpad pinch (`ctrlKey: true`).
 */
export function computeWheelZoom(prevZoom: number, deltaY: number, deltaMode: number): number {
  const dy = deltaMode === 1 ? deltaY * 24 : deltaMode === 2 ? deltaY * 120 : deltaY;
  if (!Number.isFinite(dy) || dy === 0) return prevZoom;

  const absDy = Math.abs(dy);
  const isDiscreteMouseWheel =
    deltaMode !== 0 ||
    (Number.isInteger(dy) && absDy >= 50 && (absDy % 100 === 0 || absDy % 120 === 0));

  const factor = isDiscreteMouseWheel
    ? Math.exp(-Math.max(-240, Math.min(240, dy)) * 0.0015)
    : Math.exp(-Math.max(-80, Math.min(80, dy)) * 0.011);

  return clampZoom(prevZoom * factor);
}
