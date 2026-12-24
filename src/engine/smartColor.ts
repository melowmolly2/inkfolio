export interface ColorSwatch {
  readonly name: string;
  readonly hex: string;
  readonly labelKey?: string;
}

export const INK_SWATCHES: readonly ColorSwatch[] = [
  { name: 'Charcoal', hex: '#18181b', labelKey: 'swatch.charcoal' },
  { name: 'Cobalt Blue', hex: '#2563eb', labelKey: 'swatch.cobalt' },
  { name: 'Crimson', hex: '#dc2626', labelKey: 'swatch.crimson' },
  { name: 'Forest Green', hex: '#15803d', labelKey: 'swatch.forest' },
  { name: 'Amber', hex: '#d97706', labelKey: 'swatch.amber' },
  { name: 'Plum', hex: '#7c3aed', labelKey: 'swatch.plum' },
];

/**
 * Okabe-Ito colorblind-safe ink palette (distinguishable across
 * Deuteranopia, Protanopia, and Tritanopia).
 */
export const COLORBLIND_INK_SWATCHES: readonly ColorSwatch[] = [
  { name: 'Black (#000000)', hex: '#000000' },
  { name: 'Okabe Blue (#0072B2)', hex: '#0072b2' },
  { name: 'Vermilion (#D55E00)', hex: '#d55e00' },
  { name: 'Bluish Green (#009E73)', hex: '#009e73' },
  { name: 'Orange (#E69F00)', hex: '#e69f00' },
  { name: 'Reddish Purple (#CC79A7)', hex: '#cc79a7' },
];

export const HIGHLIGHTER_SWATCHES: readonly ColorSwatch[] = [
  { name: 'Lemon Yellow', hex: '#fde047', labelKey: 'swatch.hlYellow' },
  { name: 'Mint Green', hex: '#86efac', labelKey: 'swatch.hlMint' },
  { name: 'Sky Blue', hex: '#7dd3fc', labelKey: 'swatch.hlSky' },
  { name: 'Rose Pink', hex: '#f9a8d4', labelKey: 'swatch.hlPink' },
  { name: 'Soft Orange', hex: '#fdba74', labelKey: 'swatch.hlPeach' },
];

export const COLORBLIND_HIGHLIGHTER_SWATCHES: readonly ColorSwatch[] = [
  { name: 'Okabe Yellow (#F0E442)', hex: '#f0e442' },
  { name: 'Sky Blue (#56B4E9)', hex: '#56b4e9' },
  { name: 'Okabe Orange (#E69F00)', hex: '#e69f00' },
  { name: 'Reddish Purple (#CC79A7)', hex: '#cc79a7' },
  { name: 'Bluish Green (#009E73)', hex: '#009e73' },
];

export function getInkSwatches(colorblindSafe: boolean): readonly ColorSwatch[] {
  return colorblindSafe ? COLORBLIND_INK_SWATCHES : INK_SWATCHES;
}

export function getHighlighterSwatches(colorblindSafe: boolean): readonly ColorSwatch[] {
  return colorblindSafe ? COLORBLIND_HIGHLIGHTER_SWATCHES : HIGHLIGHTER_SWATCHES;
}

function parseHex(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r, g, b];
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r, g, b];
  }
  return null;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    default:
      h = (rn - gn) / d + 4;
      break;
  }
  h /= 6;
  return [h, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue2rgb = (p: number, q: number, t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  let r: number;
  let g: number;
  let b: number;
  if (s === 0) {
    r = g = b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }
  const toHex = (x: number) =>
    Math.round(Math.max(0, Math.min(255, x * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Adapts an ink hex color so dark inks stay crisp on dark paper (#1a1c21)
 * and very light inks remain readable on light paper (#ffffff).
 */
export function adaptInkColor(hex: string, darkMode: boolean): string {
  const rgb = parseHex(hex);
  if (!rgb) return hex;
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);

  if (darkMode) {
    if (l < 0.3) {
      const targetL = Math.min(0.94, 0.9 - l * 0.5);
      return hslToHex(h, Math.min(s, 0.25), targetL);
    }
    if (l < 0.62) {
      const targetL = Math.min(0.78, l + 0.18);
      return hslToHex(h, Math.max(s * 0.95, 0.5), targetL);
    }
    return hex;
  }

  if (l > 0.85 && s < 0.25) {
    return hslToHex(h, s, 0.15);
  }
  return hex;
}

export function getHighlighterComposite(darkMode: boolean): GlobalCompositeOperation {
  return darkMode ? 'screen' : 'multiply';
}
