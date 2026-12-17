export type ThemeId = 'light' | 'sepia' | 'dark' | 'dracula' | 'monokai' | 'nord';

export interface AppTheme {
  id: ThemeId;
  label: string;
  isDark: boolean;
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
];

export function getTheme(id: ThemeId): AppTheme {
  return APP_THEMES.find((t) => t.id === id) ?? APP_THEMES[0];
}
