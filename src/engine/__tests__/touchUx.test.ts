import { describe, expect, it } from 'vitest';
import {
  KEYBOARD_INSET_THRESHOLD_PX,
  LONG_PRESS_MOVE_TOLERANCE_PX,
  MIN_TOUCH_TARGET_PX,
  computeScrollDeltaForCaretAboveKeyboard,
  computeVirtualKeyboardInset,
  hasExceededLongPressTolerance,
} from '../touchUx';

describe('touchUx tablet/mobile helpers', () => {
  it('enforces >= 44px minimum touch target constant and accurate long-press movement tolerance', () => {
    expect(MIN_TOUCH_TARGET_PX).toBeGreaterThanOrEqual(44);
    expect(hasExceededLongPressTolerance(100, 100, 106, 106)).toBe(false);
    expect(
      hasExceededLongPressTolerance(100, 100, 100 + LONG_PRESS_MOVE_TOLERANCE_PX + 1, 100)
    ).toBe(true);
  });

  it('computes virtual keyboard inset accurately while ignoring small browser chrome shifts', () => {
    // 50px URL bar shift -> ignored (0)
    expect(computeVirtualKeyboardInset(900, 850, 0)).toBe(0);
    // 320px virtual keyboard open -> returns 320
    expect(computeVirtualKeyboardInset(900, 580, 0)).toBe(320);
    // Threshold boundary
    expect(
      computeVirtualKeyboardInset(900, 900 - KEYBOARD_INSET_THRESHOLD_PX, 0)
    ).toBe(KEYBOARD_INSET_THRESHOLD_PX);
    // Invalid inputs fail safely to 0
    expect(computeVirtualKeyboardInset(0, 500, 0)).toBe(0);
  });

  it('computes vertical scroll delta to keep active caret visible above virtual keyboard', () => {
    // Caret already visible inside [0, 520] -> 0
    expect(computeScrollDeltaForCaretAboveKeyboard(200, 224, 0, 520, 28)).toBe(0);
    // Caret occluded below keyboard at y=580 when visibleBottom=520 -> scrolls down by 88px
    expect(computeScrollDeltaForCaretAboveKeyboard(556, 580, 0, 520, 28)).toBe(88);
    // Caret clipped above viewport top -> scrolls up (negative delta)
    expect(computeScrollDeltaForCaretAboveKeyboard(4, 24, 0, 520, 28)).toBe(-24);
  });
});
