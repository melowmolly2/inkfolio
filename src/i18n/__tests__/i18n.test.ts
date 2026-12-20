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

  it('defines all 5 supported languages with complete keys', () => {
    const languages: Language[] = ['vi', 'en', 'ja', 'ko', 'zh'];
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
    expect(translate('ja', 'page.of', { current: 2, total: 5 })).toBe('ページ 2 / 5');
    expect(translate('ko', 'page.of', { current: 2, total: 5 })).toBe('페이지 2 / 5');
    expect(translate('zh', 'page.of', { current: 2, total: 5 })).toBe('第 2 / 5 页');
  });

  it('validates language codes and maps locale codes', () => {
    expect(isSupportedLanguage('vi')).toBe(true);
    expect(isSupportedLanguage('en')).toBe(true);
    expect(isSupportedLanguage('ja')).toBe(true);
    expect(isSupportedLanguage('ko')).toBe(true);
    expect(isSupportedLanguage('zh')).toBe(true);
    expect(isSupportedLanguage('fr')).toBe(false);
    expect(isSupportedLanguage(null)).toBe(false);

    expect(getLocaleCode('vi')).toBe('vi-VN');
    expect(getLocaleCode('en')).toBe('en-US');
    expect(getLocaleCode('ja')).toBe('ja-JP');
    expect(getLocaleCode('ko')).toBe('ko-KR');
    expect(getLocaleCode('zh')).toBe('zh-CN');
  });

  it('detects initial language from localStorage when present', () => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, 'ja');
      expect(detectInitialLanguage()).toBe('ja');
    }
  });
});
