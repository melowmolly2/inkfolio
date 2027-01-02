export const MIN_TOUCH_TARGET_PX = 44;
export const LONG_PRESS_DELAY_MS = 520;
export const LONG_PRESS_MOVE_TOLERANCE_PX = 10;
export const KEYBOARD_INSET_THRESHOLD_PX = 80;

export function hasExceededLongPressTolerance(
  startX: number,
  startY: number,
  curX: number,
  curY: number,
  tolerancePx = LONG_PRESS_MOVE_TOLERANCE_PX
): boolean {
  return Math.hypot(curX - startX, curY - startY) > tolerancePx;
}

/**
 * Computes the height (in CSS pixels) occluded by a mobile/tablet virtual keyboard
 * using window.innerHeight and VisualViewport metrics. Small shifts (< 80px) such as
 * browser URL bars are ignored.
 */
export function computeVirtualKeyboardInset(
  windowInnerHeight: number,
  visualViewportHeight: number,
  visualViewportOffsetTop = 0
): number {
  if (
    !Number.isFinite(windowInnerHeight) ||
    !Number.isFinite(visualViewportHeight) ||
    !Number.isFinite(visualViewportOffsetTop) ||
    windowInnerHeight <= 0 ||
    visualViewportHeight <= 0
  ) {
    return 0;
  }
  const rawInset = Math.round(windowInnerHeight - (visualViewportHeight + visualViewportOffsetTop));
  return rawInset >= KEYBOARD_INSET_THRESHOLD_PX ? rawInset : 0;
}

/**
 * Calculates how many pixels a scrollable container should scroll vertically so a caret
 * rect stays comfortably visible above the virtual keyboard.
 */
export function computeScrollDeltaForCaretAboveKeyboard(
  caretTop: number,
  caretBottom: number,
  visibleTop: number,
  visibleBottom: number,
  marginPx = 28
): number {
  const safeBottom = visibleBottom - marginPx;
  const safeTop = visibleTop + marginPx;
  if (caretBottom > safeBottom) {
    return Math.ceil(caretBottom - safeBottom);
  }
  if (caretTop < safeTop) {
    return Math.floor(caretTop - safeTop);
  }
  return 0;
}

function findScrollableAncestor(el: HTMLElement | null): HTMLElement | null {
  let cur = el?.parentElement ?? null;
  while (cur) {
    const style = window.getComputedStyle(cur);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      cur.scrollHeight > cur.clientHeight + 4
    ) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

/**
 * Smoothly scrolls the nearest scrollable ancestor so the active editor caret stays
 * visible above the mobile/tablet virtual keyboard.
 */
export function scrollElementAboveVirtualKeyboard(
  el: HTMLElement | null,
  caretRect?: { top: number; bottom: number } | null
): void {
  if (!el || typeof window === 'undefined') return;
  const vv = window.visualViewport;
  const visibleTop = vv ? vv.offsetTop : 0;
  const visibleBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;

  const targetRect = caretRect ?? el.getBoundingClientRect();
  const delta = computeScrollDeltaForCaretAboveKeyboard(
    targetRect.top,
    targetRect.bottom,
    visibleTop,
    visibleBottom,
    32
  );
  if (Math.abs(delta) < 4) return;

  const scroller = findScrollableAncestor(el);
  if (scroller) {
    scroller.scrollBy({ top: delta, behavior: 'smooth' });
  } else {
    window.scrollBy({ top: delta, behavior: 'smooth' });
  }
}
