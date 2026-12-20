export type ThemeId =
  | 'light'
  | 'sepia'
  | 'matcha'
  | 'catppuccin'
  | 'dark'
  | 'oled'
  | 'dracula'
  | 'monokai'
  | 'nord'
  | 'high-contrast-light'
  | 'high-contrast-dark';

export interface AppTheme {
  id: ThemeId;
  label: string;
  isDark: boolean;
  isHighContrast?: boolean;
  paperBg: string;
  deskBg: string;
  chromeBg: string;
  chromeBorder: string;
  lineColor: string;
  dotColor: string;
  marginColor: string;
  cornellLineColor: string;
  accent: string;
  swatchPreview: [string, string, string];
}

export const APP_THEMES: AppTheme[] = [
  {
    id: 'light',
    label: 'Giấy sáng',
    isDark: false,
    paperBg: '#ffffff',
    deskBg: '#e4e4e7',
    chromeBg: '#ffffff',
    chromeBorder: '#e4e4e7',
    lineColor: 'rgba(24, 24, 27, 0.085)',
    dotColor: 'rgba(24, 24, 27, 0.22)',
    marginColor: 'rgba(220, 38, 38, 0.24)',
    cornellLineColor: 'rgba(37, 99, 235, 0.32)',
    accent: '#2563eb',
    swatchPreview: ['#ffffff', '#e4e4e7', '#2563eb'],
  },
  {
    id: 'sepia',
    label: 'Sepia ấm',
    isDark: false,
    paperBg: '#f6f0e2',
    deskBg: '#e6dcc8',
    chromeBg: '#faf5ea',
    chromeBorder: '#ded2bc',
    lineColor: 'rgba(92, 71, 44, 0.12)',
    dotColor: 'rgba(92, 71, 44, 0.28)',
    marginColor: 'rgba(180, 83, 9, 0.28)',
    cornellLineColor: 'rgba(180, 83, 9, 0.34)',
    accent: '#b45309',
    swatchPreview: ['#f6f0e2', '#e6dcc8', '#b45309'],
  },
  {
    id: 'matcha',
    label: 'Xanh Matcha dịu',
    isDark: false,
    paperBg: '#f1f6f1',
    deskBg: '#dfe8df',
    chromeBg: '#f6faf6',
    chromeBorder: '#cddccd',
    lineColor: 'rgba(34, 71, 49, 0.11)',
    dotColor: 'rgba(34, 71, 49, 0.26)',
    marginColor: 'rgba(21, 128, 61, 0.28)',
    cornellLineColor: 'rgba(13, 148, 136, 0.34)',
    accent: '#15803d',
    swatchPreview: ['#f1f6f1', '#dfe8df', '#15803d'],
  },
  {
    id: 'catppuccin',
    label: 'Catppuccin Latte',
    isDark: false,
    paperBg: '#eff1f5',
    deskBg: '#dce0e8',
    chromeBg: '#e6e9ef',
    chromeBorder: '#ccd0da',
    lineColor: 'rgba(76, 79, 105, 0.11)',
    dotColor: 'rgba(76, 79, 105, 0.26)',
    marginColor: 'rgba(210, 15, 57, 0.26)',
    cornellLineColor: 'rgba(30, 102, 245, 0.32)',
    accent: '#1e66f5',
    swatchPreview: ['#eff1f5', '#ccd0da', '#8839ef'],
  },
  {
    id: 'dark',
    label: 'Tối Charcoal',
    isDark: true,
    paperBg: '#1a1c21',
    deskBg: '#09090b',
    chromeBg: '#18181b',
    chromeBorder: '#27272a',
    lineColor: 'rgba(255, 255, 255, 0.08)',
    dotColor: 'rgba(255, 255, 255, 0.22)',
    marginColor: 'rgba(248, 113, 113, 0.28)',
    cornellLineColor: 'rgba(96, 165, 250, 0.35)',
    accent: '#60a5fa',
    swatchPreview: ['#1a1c21', '#09090b', '#60a5fa'],
  },
  {
    id: 'oled',
    label: 'OLED Đen tuyền',
    isDark: true,
    paperBg: '#000000',
    deskBg: '#000000',
    chromeBg: '#050505',
    chromeBorder: '#1f1f23',
    lineColor: 'rgba(255, 255, 255, 0.11)',
    dotColor: 'rgba(255, 255, 255, 0.28)',
    marginColor: 'rgba(248, 113, 113, 0.36)',
    cornellLineColor: 'rgba(56, 189, 248, 0.42)',
    accent: '#38bdf8',
    swatchPreview: ['#000000', '#18181b', '#38bdf8'],
  },
  {
    id: 'dracula',
    label: 'Dracula',
    isDark: true,
    paperBg: '#282a36',
    deskBg: '#1e1f29',
    chromeBg: '#21222c',
    chromeBorder: '#44475a',
    lineColor: 'rgba(248, 248, 242, 0.085)',
    dotColor: 'rgba(189, 147, 249, 0.32)',
    marginColor: 'rgba(255, 121, 198, 0.34)',
    cornellLineColor: 'rgba(139, 233, 253, 0.38)',
    accent: '#bd93f9',
    swatchPreview: ['#282a36', '#44475a', '#bd93f9'],
  },
  {
    id: 'monokai',
    label: 'Monokai',
    isDark: true,
    paperBg: '#272822',
    deskBg: '#1d1e19',
    chromeBg: '#22231e',
    chromeBorder: '#3e3d32',
    lineColor: 'rgba(248, 248, 242, 0.08)',
    dotColor: 'rgba(166, 226, 46, 0.28)',
    marginColor: 'rgba(249, 38, 114, 0.32)',
    cornellLineColor: 'rgba(102, 217, 239, 0.36)',
    accent: '#a6e22e',
    swatchPreview: ['#272822', '#3e3d32', '#a6e22e'],
  },
  {
    id: 'nord',
    label: 'Nord',
    isDark: true,
    paperBg: '#2e3440',
    deskBg: '#242933',
    chromeBg: '#272c36',
    chromeBorder: '#3b4252',
    lineColor: 'rgba(236, 239, 244, 0.085)',
    dotColor: 'rgba(136, 192, 208, 0.30)',
    marginColor: 'rgba(191, 97, 106, 0.34)',
    cornellLineColor: 'rgba(136, 192, 208, 0.40)',
    accent: '#88c0d0',
    swatchPreview: ['#2e3440', '#3b4252', '#88c0d0'],
  },
  {
    id: 'high-contrast-light',
    label: 'Tương phản cao (Sáng)',
    isDark: false,
    isHighContrast: true,
    paperBg: '#ffffff',
    deskBg: '#d4d4d8',
    chromeBg: '#ffffff',
    chromeBorder: '#000000',
    lineColor: 'rgba(0, 0, 0, 0.22)',
    dotColor: 'rgba(0, 0, 0, 0.55)',
    marginColor: 'rgba(185, 28, 28, 0.72)',
    cornellLineColor: 'rgba(0, 68, 204, 0.78)',
    accent: '#0044cc',
    swatchPreview: ['#ffffff', '#000000', '#0044cc'],
  },
  {
    id: 'high-contrast-dark',
    label: 'Tương phản cao (Tối)',
    isDark: true,
    isHighContrast: true,
    paperBg: '#000000',
    deskBg: '#000000',
    chromeBg: '#000000',
    chromeBorder: '#ffffff',
    lineColor: 'rgba(255, 255, 255, 0.28)',
    dotColor: 'rgba(255, 255, 255, 0.62)',
    marginColor: 'rgba(255, 255, 0, 0.75)',
    cornellLineColor: 'rgba(0, 255, 255, 0.75)',
    accent: '#ffff00',
    swatchPreview: ['#000000', '#ffffff', '#ffff00'],
  },
];

export function getTheme(id: ThemeId): AppTheme {
  return APP_THEMES.find((t) => t.id === id) ?? APP_THEMES[0];
}

/**
 * Resolves the best theme matching the OS color scheme and contrast preferences.
 */
export function resolveSystemTheme(): ThemeId {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const prefersMoreContrast = window.matchMedia('(prefers-contrast: more)').matches;
  if (prefersMoreContrast) {
    return prefersDark ? 'high-contrast-dark' : 'high-contrast-light';
  }
  return prefersDark ? 'dark' : 'light';
}
