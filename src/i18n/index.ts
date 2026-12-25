import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useAppStore } from '../store/useAppStore';
import {
  LANGUAGE_OPTIONS,
  detectInitialLanguage,
  getLocaleCode,
  getLocaleRevision,
  isLocaleLoaded,
  isSupportedLanguage,
  loadLocale,
  subscribeLocaleLoaded,
  translate,
  type Language,
  type LanguageOption,
  type TranslationKey,
} from './translations';

export {
  LANGUAGE_OPTIONS,
  detectInitialLanguage,
  getLocaleCode,
  isLocaleLoaded,
  isSupportedLanguage,
  loadLocale,
  translate,
  type Language,
  type LanguageOption,
  type TranslationKey,
};

export function useT() {
  const lang = useAppStore((s) => s.language);
  const setLanguage = useAppStore((s) => s.setLanguage);
  const rev = useSyncExternalStore(subscribeLocaleLoaded, getLocaleRevision, getLocaleRevision);

  useEffect(() => {
    if (!isLocaleLoaded(lang)) {
      void loadLocale(lang).catch(() => undefined);
    }
  }, [lang]);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) => {
      void rev;
      return translate(lang, key, params);
    },
    [lang, rev]
  );
  return { t, lang, setLanguage };
}
