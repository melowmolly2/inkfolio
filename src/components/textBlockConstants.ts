import type { TranslationKey } from '../i18n';

export const MIN_FONT_SIZE = 10;
export const MAX_FONT_SIZE = 72;
export const FONT_SIZE_PRESETS = [10, 12, 14, 15, 16, 18, 20, 24, 28, 32, 36, 48, 64, 72];
export const TEXT_COLOR_OPTIONS = [
  '#18181b',
  '#2563eb',
  '#dc2626',
  '#059669',
  '#7c3aed',
  '#d97706',
];

export const BG_OPTIONS: { labelKey: TranslationKey; value: string }[] = [
  { labelKey: 'text.bgTransparent', value: 'transparent' },
  { labelKey: 'text.bgBlue', value: 'rgba(37, 99, 235, 0.06)' },
  { labelKey: 'text.bgYellow', value: 'rgba(250, 204, 21, 0.16)' },
  { labelKey: 'text.bgGreen', value: 'rgba(34, 197, 94, 0.12)' },
];
