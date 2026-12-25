export interface ColorSwatch {
  readonly name: string;
  readonly hex: string;
  readonly labelKey?: string;
}

export const INK_SWATCHES: readonly ColorSwatch[] = [
  { name: 'Charcoal', hex: '#18181b', labelKey: 'swatch.charcoal' },
  { name: 'Cobalt Blue', hex: '#2563eb', labelKey: 'swatch.cobalt' },
  { name: 'Teal', hex: '#0891b2', labelKey: 'swatch.teal' },
  { name: 'Forest Green', hex: '#15803d', labelKey: 'swatch.forest' },
  { name: 'Amber', hex: '#d97706', labelKey: 'swatch.amber' },
  { name: 'Crimson', hex: '#dc2626', labelKey: 'swatch.crimson' },
  { name: 'Rose', hex: '#db2777', labelKey: 'swatch.rose' },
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

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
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
  return [
    Math.round(Math.max(0, Math.min(255, r * 255))),
    Math.round(Math.max(0, Math.min(255, g * 255))),
    Math.round(Math.max(0, Math.min(255, b * 255))),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (x: number) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function relativeLuminance(r: number, g: number, b: number): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatioRgb(a: [number, number, number], b: [number, number, number]): number {
  const la = relativeLuminance(a[0], a[1], a[2]);
  const lb = relativeLuminance(b[0], b[1], b[2]);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Lightest dark-theme paper background (Nord #2e3440) used as the WCAG floor. */
const DARK_PAPER_FLOOR_RGB: [number, number, number] = [46, 52, 64];
const DARK_MODE_MIN_CONTRAST = 4.7;

export function getContrastRatio(hexA: string, hexB: string): number {
  const a = parseHex(hexA);
  const b = parseHex(hexB);
  if (!a || !b) return 1;
  return contrastRatioRgb(a, b);
}

/**
 * Adapts an ink hex color so dark inks stay crisp and vivid on every dark paper
 * theme (#000000 AMOLED, #1a1c21 Dark, #282a36 Dracula, #272822 Monokai, #2e3440 Nord)
 * while preserving chroma for saturated dark colors (e.g. Forest Green, Navy, Maroon),
 * and keeping very light neutral inks readable on light paper (#ffffff).
 */
export function adaptInkColor(hex: string, darkMode: boolean): string {
  const rgb = parseHex(hex);
  if (!rgb) return hex;
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);

  if (darkMode) {
    // True neutral / near-black ink -> crisp soft white/silver
    if (s < 0.18 && l < 0.45) {
      const targetL = Math.min(0.94, 0.92 - l * 0.45);
      const [r, g, b] = hslToRgb(h, Math.min(s, 0.12), targetL);
      return rgbToHex(r, g, b);
    }

    // Already high-contrast light colors (e.g. white or bright neon chosen by user)
    if (contrastRatioRgb(rgb, DARK_PAPER_FLOOR_RGB) >= DARK_MODE_MIN_CONTRAST) {
      return hex;
    }

    // Chromatic colors (including deep greens, blues, reds) -> preserve vivid chroma
    // and lift lightness until WCAG AA+ contrast is guaranteed on all dark themes.
    const targetS = Math.min(0.95, Math.max(s * 1.18, 0.68));
    let targetL = Math.max(l, 0.56);
    let cand = hslToRgb(h, targetS, targetL);
    while (contrastRatioRgb(cand, DARK_PAPER_FLOOR_RGB) < DARK_MODE_MIN_CONTRAST && targetL < 0.86) {
      targetL = Math.min(0.86, targetL + 0.015);
      cand = hslToRgb(h, targetS, targetL);
    }
    return rgbToHex(cand[0], cand[1], cand[2]);
  }

  if (l > 0.85 && s < 0.25) {
    const [r, g, b] = hslToRgb(h, s, 0.15);
    return rgbToHex(r, g, b);
  }
  return hex;
}

export function getHighlighterComposite(darkMode: boolean): GlobalCompositeOperation {
  return darkMode ? 'screen' : 'multiply';
}
