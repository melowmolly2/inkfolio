import { describe, expect, it } from 'vitest';
import {
  COLORBLIND_INK_SWATCHES,
  INK_SWATCHES,
  adaptInkColor,
  getContrastRatio,
} from '../smartColor';

const DARK_BACKGROUNDS = ['#000000', '#1a1c21', '#282a36', '#272822', '#2e3440'];

describe('smartColor dark-mode ink adaptation', () => {
  it('ensures every ink swatch meets WCAG AA (>= 4.5:1) across all dark paper themes', () => {
    const allSwatches = [...INK_SWATCHES, ...COLORBLIND_INK_SWATCHES];
    for (const sw of allSwatches) {
      const adapted = adaptInkColor(sw.hex, true);
      for (const bg of DARK_BACKGROUNDS) {
        expect(
          getContrastRatio(adapted, bg),
          `${sw.name} (${sw.hex} -> ${adapted}) vs ${bg}`
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('preserves vivid green chroma for Forest Green (#15803d) instead of desaturating to gray', () => {
    const adapted = adaptInkColor('#15803d', true);
    const r = parseInt(adapted.slice(1, 3), 16);
    const g = parseInt(adapted.slice(3, 5), 16);
    const b = parseInt(adapted.slice(5, 7), 16);
    // Green channel must clearly dominate red & blue (vivid green, not grayish mint)
    expect(g - r).toBeGreaterThan(80);
    expect(g - b).toBeGreaterThan(50);
  });

  it('inverts neutral dark inks to crisp off-white in dark mode and light inks to dark in light mode', () => {
    const charcoalDark = adaptInkColor('#18181b', true);
    expect(getContrastRatio(charcoalDark, '#1a1c21')).toBeGreaterThan(10);

    const whiteLight = adaptInkColor('#f4f4f5', false);
    expect(getContrastRatio(whiteLight, '#ffffff')).toBeGreaterThan(10);
  });

  it('keeps custom dark chromatic colors vivid and readable on dark paper', () => {
    for (const customHex of ['#1e3a8a', '#991b1b', '#581c87', '#065f46']) {
      const adapted = adaptInkColor(customHex, true);
      expect(getContrastRatio(adapted, '#2e3440')).toBeGreaterThanOrEqual(4.5);
    }
  });
});
