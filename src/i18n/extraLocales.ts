import type { Language, TranslationKey } from './translations';
import { es } from './locales/es';
import { pt } from './locales/pt';
import { fr } from './locales/fr';
import { de } from './locales/de';
import { it } from './locales/it';
import { ru } from './locales/ru';
import { ja } from './locales/ja';
import { ko } from './locales/ko';
import { zh } from './locales/zh';
import { zhTW } from './locales/zh-TW';
import { id } from './locales/id';
import { th } from './locales/th';
import { hi } from './locales/hi';
import { tr } from './locales/tr';

export const EXTRA_LOCALES: Record<Exclude<Language, 'vi' | 'en'>, Record<TranslationKey, string>> = {
  es,
  pt,
  fr,
  de,
  it,
  ru,
  ja,
  ko,
  zh,
  'zh-TW': zhTW,
  id,
  th,
  hi,
  tr,
};
