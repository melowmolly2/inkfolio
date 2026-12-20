import { beforeEach, describe, expect, it } from 'vitest';
import {
  LANGUAGE_OPTIONS,
  LANGUAGE_STORAGE_KEY,
  TRANSLATIONS,
  detectInitialLanguage,
  getLocaleCode,
  isSupportedLanguage,
  translate,
  type Language,
  type TranslationKey,
} from '../translations';

describe('i18n translations', () => {
  beforeEach(() => {
    try {
      localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    } catch {
      // Ignore if localStorage is unavailable in test env
    }
  });

  it('defines all 16 supported languages with complete keys', () => {
    const languages: Language[] = [
      'vi',
      'en',
      'es',
      'pt',
      'fr',
      'de',
      'it',
      'ru',
      'ja',
      'ko',
      'zh',
      'zh-TW',
      'id',
      'th',
      'hi',
      'tr',
    ];
    expect(LANGUAGE_OPTIONS.map((o) => o.id)).toEqual(languages);

    const allKeys = Object.keys(TRANSLATIONS.vi) as TranslationKey[];
    expect(allKeys.length).toBeGreaterThan(150);

    for (const lang of languages) {
      for (const key of allKeys) {
        const value = TRANSLATIONS[lang][key];
        expect(typeof value).toBe('string');
        expect(value.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('interpolates parameters cleanly across languages', () => {
    expect(translate('vi', 'page.of', { current: 2, total: 5 })).toBe('Trang 2 / 5');
    expect(translate('en', 'page.of', { current: 2, total: 5 })).toBe('Page 2 / 5');
    expect(translate('es', 'page.of', { current: 2, total: 5 })).toBe('Página 2 / 5');
    expect(translate('de', 'page.of', { current: 2, total: 5 })).toBe('Seite 2 / 5');
    expect(translate('ja', 'page.of', { current: 2, total: 5 })).toBe('ページ 2 / 5');
    expect(translate('ko', 'page.of', { current: 2, total: 5 })).toBe('페이지 2 / 5');
    expect(translate('zh', 'page.of', { current: 2, total: 5 })).toBe('第 2 / 5 页');
    expect(translate('zh-TW', 'page.of', { current: 2, total: 5 })).toBe('第 2 / 5 頁');
    expect(translate('ru', 'page.of', { current: 2, total: 5 })).toBe('Стр. 2 / 5');
    expect(translate('th', 'page.of', { current: 2, total: 5 })).toBe('หน้า 2 / 5');
  });

  it('validates language codes and maps locale codes', () => {
    for (const opt of LANGUAGE_OPTIONS) {
      expect(isSupportedLanguage(opt.id)).toBe(true);
      expect(getLocaleCode(opt.id)).toBe(opt.locale);
    }
    expect(isSupportedLanguage('xx')).toBe(false);
    expect(isSupportedLanguage(null)).toBe(false);
  });

  it('detects initial language from localStorage when present', () => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, 'zh-TW');
      expect(detectInitialLanguage()).toBe('zh-TW');
    }
  });
});
