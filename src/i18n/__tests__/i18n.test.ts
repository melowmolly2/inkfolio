import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSeedData } from '../../storage/seed';
import {
  LANGUAGE_OPTIONS,
  LANGUAGE_STORAGE_KEY,
  TRANSLATIONS,
  detectInitialLanguage,
  getLocaleCode,
  isSupportedLanguage,
  loadLocale,
  translate,
  type Language,
  type TranslationKey,
} from '../translations';

const PLACEHOLDER_RE = /\{[a-zA-Z0-9_]+\}/g;

function extractPlaceholders(value: string): string[] {
  return (value.match(PLACEHOLDER_RE) ?? []).sort();
}

describe('i18n translations', () => {
  beforeAll(async () => {
    await Promise.all(LANGUAGE_OPTIONS.map((o) => loadLocale(o.id)));
  });

  beforeEach(() => {
    try {
      localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    } catch {
      // Ignore if localStorage is unavailable in test env
    }
  });

  it('defines all 16 supported languages with 100% key parity and non-empty strings', () => {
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

    const allKeys = Object.keys(TRANSLATIONS.vi!) as TranslationKey[];
    expect(allKeys.length).toBeGreaterThanOrEqual(480);

    for (const lang of languages) {
      const dict = TRANSLATIONS[lang];
      expect(dict, `Missing loaded dict for ${lang}`).toBeDefined();
      const langKeys = Object.keys(dict!);
      expect(langKeys.length).toBe(allKeys.length);
      for (const key of allKeys) {
        const value = dict![key];
        expect(typeof value).toBe('string');
        expect(value.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('preserves exact {placeholder} parity across all 16 languages', () => {
    const allKeys = Object.keys(TRANSLATIONS.en!) as TranslationKey[];
    const languages = LANGUAGE_OPTIONS.map((o) => o.id);

    for (const key of allKeys) {
      const expectedPlaceholders = extractPlaceholders(TRANSLATIONS.en![key]);
      for (const lang of languages) {
        expect(
          extractPlaceholders(TRANSLATIONS[lang]![key]),
          `Placeholder mismatch for ${lang}.${key}`
        ).toEqual(expectedPlaceholders);
      }
    }
  });

  it('provides native translations across all non-English languages without EN fallback bloat', () => {
    const allKeys = Object.keys(TRANSLATIONS.en!) as TranslationKey[];
    const nonEnLanguages = LANGUAGE_OPTIONS.map((o) => o.id).filter((id) => id !== 'en');

    for (const lang of nonEnLanguages) {
      let localizedCount = 0;
      for (const key of allKeys) {
        if (TRANSLATIONS[lang]![key] !== TRANSLATIONS.en![key]) {
          localizedCount++;
        }
      }
      // At least 90% of keys must differ from EN (allowing brand/tech acronyms like PDF, SVG, WebDAV, OCR)
      expect(
        localizedCount / allKeys.length,
        `${lang} has too many untranslated EN strings (${localizedCount}/${allKeys.length})`
      ).toBeGreaterThan(0.9);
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

  it('localizes seed data for EN and preserves Vietnamese defaults for VI', () => {
    const enSeed = createSeedData('en');
    expect(enSeed.folders[0].name).toBe('Quick Notes');
    expect(enSeed.notebooks[0].title).toBe('Welcome Notebook — InkFolio');
    expect(enSeed.notebooks[0].tags).toEqual(['guide', 'handwriting']);

    const viSeed = createSeedData('vi');
    expect(viSeed.folders[0].name).toBe('Ghi chú nhanh');
    expect(viSeed.notebooks[0].title).toBe('Sổ tay mẫu — InkFolio');
  });

  it('preserves $ replacement patterns and literal braces in interpolated parameter values', () => {
    expect(
      translate('en', 'conflict.resolvedToast', {
        title: "Math $$x^2$$ price $100 $& $' $` $1",
      })
    ).toBe('Resolved sync conflict for "Math $$x^2$$ price $100 $& $\' $` $1"');

    // Prevent chained re-substitution of earlier param values into subsequent placeholders
    expect(
      translate('en', 'page.of', {
        current: '{total}',
        total: 5,
      })
    ).toBe('Page {total} / 5');
  });

  it('loads lazy locale packs on demand from an uncached module state', async () => {
    vi.resetModules();
    const fresh = await import('../translations');
    expect(fresh.isLocaleLoaded('vi')).toBe(true);
    expect(fresh.isLocaleLoaded('en')).toBe(true);
    expect(fresh.isLocaleLoaded('ja')).toBe(false);

    const revBefore = fresh.getLocaleRevision();
    let notified = 0;
    const unsub = fresh.subscribeLocaleLoaded(() => {
      notified++;
    });
    try {
      const jaDict = await fresh.loadLocale('ja');
      expect(jaDict['updater.title'].length).toBeGreaterThan(0);
      expect(fresh.isLocaleLoaded('ja')).toBe(true);
      expect(fresh.getLocaleRevision()).toBe(revBefore + 1);
      expect(notified).toBe(1);
    } finally {
      unsub();
    }
  });
});
