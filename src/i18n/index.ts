import { useCallback } from 'react';
import { useAppStore } from '../store/useAppStore';
import {
  LANGUAGE_OPTIONS,
  detectInitialLanguage,
  getLocaleCode,
  isSupportedLanguage,
  translate,
  type Language,
  type LanguageOption,
  type TranslationKey,
} from './translations';

export {
  LANGUAGE_OPTIONS,
  detectInitialLanguage,
  getLocaleCode,
  isSupportedLanguage,
  translate,
  type Language,
  type LanguageOption,
  type TranslationKey,
};

export function useT() {
  const lang = useAppStore((s) => s.language);
  const setLanguage = useAppStore((s) => s.setLanguage);
  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) => translate(lang, key, params),
    [lang]
  );
  return { t, lang, setLanguage };
}
