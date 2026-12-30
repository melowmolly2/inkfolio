import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ArrowRight,
  Check,
  CloudArrowUp,
  Columns,
  CompassTool,
  Copy,
  DownloadSimple,
  Eraser,
  Feather,
  FilePdf,
  FolderSimple,
  GithubLogo,
  Globe,
  MagicWand,
  Monitor,
  Palette,
  PenNib,
  ShieldCheck,
  Storefront,
  Swap,
} from '@phosphor-icons/react';
import {
  APP_THEMES,
  getTheme,
  resolveSystemTheme,
  type ThemeId,
} from '../engine/themes';
import {
  LANGUAGE_OPTIONS,
  LANGUAGE_STORAGE_KEY,
  detectInitialLanguage,
  getLocaleRevision,
  isLocaleLoaded,
  loadLocale,
  subscribeLocaleLoaded,
  translate,
  type Language,
  type TranslationKey,
} from '../i18n/translations';
import { applyLandingLocaleMeta, getLandingCopy } from './landingI18n';

const LANDING_THEME_STORAGE_KEY = 'inkfolio:landing:theme';
const MS_STORE_URL = 'https://apps.microsoft.com/detail/9NSXBKWG69RB';
const WINGET_CMD = 'winget install melowmolly2.InkFolio';

type LandingThemePref = 'system' | ThemeId;

function loadInitialThemePref(): LandingThemePref {
  try {
    const saved =
      typeof localStorage !== 'undefined'
        ? localStorage.getItem(LANDING_THEME_STORAGE_KEY)
        : null;
    if (saved === 'system') return 'system';
    if (saved && APP_THEMES.some((t) => t.id === saved)) return saved as ThemeId;
  } catch {
    // Ignore storage failures
  }
  return 'system';
}

function getRepoLinks() {
  const defaultRepo = 'https://github.com/melowmolly2/inkfolio';
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io')) {
    const owner = window.location.hostname.split('.')[0];
    const seg = window.location.pathname.split('/').filter(Boolean)[0] || 'inkfolio';
    const repoUrl = `https://github.com/${owner}/${seg}`;
    return {
      repoUrl,
      releasesUrl: `${repoUrl}/releases/latest`,
    };
  }
  return {
    repoUrl: defaultRepo,
    releasesUrl: `${defaultRepo}/releases/latest`,
  };
}

function getAccentForegroundColor(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#ffffff';
  const toLinear = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const r = toLinear(parseInt(clean.slice(0, 2), 16));
  const g = toLinear(parseInt(clean.slice(2, 4), 16));
  const b = toLinear(parseInt(clean.slice(4, 6), 16));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const contrastWhite = (1.0 + 0.05) / (lum + 0.05);
  const contrastDark = (lum + 0.05) / (0.003 + 0.05);
  return contrastDark >= contrastWhite ? '#09090b' : '#ffffff';
}

export function LandingPage() {
  const base = import.meta.env.BASE_URL;
  const appUrl = `${base}app/`;
  const { repoUrl, releasesUrl } = getRepoLinks();

  const [lang, setLang] = useState<Language>(() => detectInitialLanguage());
  const localeRev = useSyncExternalStore(
    subscribeLocaleLoaded,
    getLocaleRevision,
    getLocaleRevision
  );
  void localeRev;
  const [themePref, setThemePref] = useState<LandingThemePref>(() => loadInitialThemePref());
  const [systemTheme, setSystemTheme] = useState<ThemeId>(() => resolveSystemTheme());
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [copiedWinget, setCopiedWinget] = useState(false);

  const langMenuRef = useRef<HTMLDivElement>(null);
  const themeMenuRef = useRef<HTMLDivElement>(null);

  const copy = useMemo(() => getLandingCopy(lang), [lang]);
  const activeThemeId: ThemeId = themePref === 'system' ? systemTheme : themePref;
  const theme = getTheme(activeThemeId);
  const accentFg = getAccentForegroundColor(theme.accent);

  useEffect(() => {
    if (!isLocaleLoaded(lang)) {
      void loadLocale(lang).catch(() => undefined);
    }
    applyLandingLocaleMeta(lang, copy);
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
    } catch {
      // Ignore storage failures
    }
  }, [lang, copy]);

  useEffect(() => {
    try {
      localStorage.setItem(LANDING_THEME_STORAGE_KEY, themePref);
    } catch {
      // Ignore storage failures
    }
  }, [themePref]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const darkMql = window.matchMedia('(prefers-color-scheme: dark)');
    const contrastMql = window.matchMedia('(prefers-contrast: more)');
    const onChange = () => setSystemTheme(resolveSystemTheme());
    darkMql.addEventListener('change', onChange);
    contrastMql.addEventListener('change', onChange);
    return () => {
      darkMql.removeEventListener('change', onChange);
      contrastMql.removeEventListener('change', onChange);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', theme.isDark);
    document.documentElement.dataset.theme = activeThemeId;
  }, [theme.isDark, activeThemeId]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setThemeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const currentLangOption =
    LANGUAGE_OPTIONS.find((o) => o.id === lang) ?? LANGUAGE_OPTIONS[0];

  const handleCopyWinget = async () => {
    try {
      await navigator.clipboard.writeText(WINGET_CMD);
      setCopiedWinget(true);
      window.setTimeout(() => setCopiedWinget(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const pageBg = theme.isDark ? theme.deskBg : theme.chromeBg;
  const surfaceBg = theme.paperBg;
  const borderCol = theme.chromeBorder;
  const headingCls = theme.isDark ? 'text-zinc-50' : 'text-zinc-900';
  const bodyCls = theme.isDark ? 'text-zinc-300' : 'text-zinc-600';
  const mutedCls = theme.isDark ? 'text-zinc-400' : 'text-zinc-500';
  const dotBg = `radial-gradient(${theme.dotColor} 1px, transparent 1px)`;

  return (
    <div
      style={{ backgroundColor: pageBg }}
      className={`min-h-[100dvh] transition-colors duration-200 ${headingCls}`}
    >
      {/* Navigation */}
      <header
        style={{ backgroundColor: `${pageBg}e8`, borderColor: borderCol }}
        className="sticky top-0 z-30 h-16 border-b backdrop-blur-md"
      >
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <a href={base} className={`flex items-center gap-2.5 ${headingCls}`}>
            <img src={`${base}icon.svg`} alt="InkFolio" className="h-8 w-8 rounded-lg" />
            <span className="text-base font-bold tracking-tight">InkFolio</span>
          </a>

          <nav className={`hidden lg:flex items-center gap-7 text-sm font-medium ${bodyCls}`}>
            <a href="#features" className="hover:opacity-100 opacity-85 transition-opacity">
              {copy.navFeatures}
            </a>
            <a href="#gestures" className="hover:opacity-100 opacity-85 transition-opacity">
              {copy.navGestures}
            </a>
            <a href="#sync" className="hover:opacity-100 opacity-85 transition-opacity">
              {copy.navSync}
            </a>
            <a href="#download" className="hover:opacity-100 opacity-85 transition-opacity">
              {copy.navDownload}
            </a>
          </nav>

          <div className="flex items-center gap-2">
            {/* Theme Switcher */}
            <div ref={themeMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setThemeMenuOpen((o) => !o);
                  setLangMenuOpen(false);
                }}
                title={copy.themeButton}
                style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
                className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors hover:opacity-90 ${headingCls}`}
              >
                <Palette size={16} />
                <span className="hidden sm:inline max-w-[110px] truncate">
                  {themePref === 'system'
                    ? copy.themeSystem
                    : translate(lang, `theme.${activeThemeId}` as TranslationKey)}
                </span>
              </button>

              {themeMenuOpen && (
                <div
                  style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
                  className="absolute right-0 top-11 z-40 w-60 max-h-96 overflow-y-auto rounded-2xl border p-1.5 shadow-xl"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setThemePref('system');
                      setThemeMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium transition-colors ${
                      themePref === 'system'
                        ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
                        : `${headingCls} hover:bg-black/5 dark:hover:bg-white/10`
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Monitor size={14} />
                      <span>{copy.themeSystem}</span>
                    </span>
                    {themePref === 'system' && <Check size={14} weight="bold" />}
                  </button>

                  <div
                    style={{ backgroundColor: borderCol }}
                    className="my-1.5 h-px"
                  />

                  {APP_THEMES.map((item) => {
                    const selected = themePref === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setThemePref(item.id);
                          setThemeMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors ${
                          selected
                            ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
                            : `${headingCls} hover:bg-black/5 dark:hover:bg-white/10`
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span className="flex items-center -space-x-1">
                            {item.swatchPreview.map((col, idx) => (
                              <span
                                key={idx}
                                className="h-3.5 w-3.5 rounded-full border border-zinc-400/70"
                                style={{ backgroundColor: col }}
                              />
                            ))}
                          </span>
                          <span>{translate(lang, `theme.${item.id}` as TranslationKey)}</span>
                        </span>
                        {selected && <Check size={14} weight="bold" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Language Switcher */}
            <div ref={langMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setLangMenuOpen((o) => !o);
                  setThemeMenuOpen(false);
                }}
                title={copy.languageButton}
                style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
                className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors hover:opacity-90 ${headingCls}`}
              >
                <Globe size={16} />
                <span>{currentLangOption.shortLabel}</span>
              </button>

              {langMenuOpen && (
                <div
                  style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
                  className="absolute right-0 top-11 z-40 w-48 max-h-80 overflow-y-auto rounded-2xl border p-1.5 shadow-xl"
                >
                  {LANGUAGE_OPTIONS.map((opt) => {
                    const selected = opt.id === lang;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setLang(opt.id);
                          setLangMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors ${
                          selected
                            ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
                            : `${headingCls} hover:bg-black/5 dark:hover:bg-white/10`
                        }`}
                      >
                        <span>{opt.label}</span>
                        {selected && <Check size={14} weight="bold" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <a
              href={repoUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={copy.githubAria}
              style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
              className={`hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-opacity hover:opacity-85 ${headingCls}`}
            >
              <GithubLogo size={18} />
            </a>

            <a
              href={appUrl}
              style={{ backgroundColor: theme.accent, color: accentFg }}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs sm:text-sm font-semibold hover:opacity-90 active:scale-[0.98] transition-all whitespace-nowrap"
            >
              <span>{copy.openWeb}</span>
              <ArrowRight size={15} weight="bold" />
            </a>
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="mx-auto max-w-6xl px-4 sm:px-6 pt-10 pb-16 lg:pt-14 lg:pb-20">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="lg:col-span-5 space-y-5">
              <div
                style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${bodyCls}`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: theme.accent }}
                />
                <span>{copy.heroBadge}</span>
              </div>

              <h1 className="text-4xl font-bold tracking-tight sm:text-5xl leading-[1.1]">
                {copy.heroTitle}
              </h1>

              <p className={`max-w-[48ch] text-base leading-relaxed ${bodyCls}`}>
                {copy.heroDesc}
              </p>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <a
                  href={MS_STORE_URL}
                  target="_blank"
                  rel="noreferrer"
                  style={{ backgroundColor: theme.accent, color: accentFg }}
                  className="inline-flex h-11 items-center gap-2 rounded-xl px-4.5 text-sm font-semibold shadow-sm hover:opacity-90 active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <Storefront size={18} weight="bold" />
                  <span>{copy.microsoftStore}</span>
                </a>
                <a
                  href={releasesUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
                  className={`inline-flex h-11 items-center gap-2 rounded-xl border px-4 text-sm font-semibold hover:opacity-85 active:scale-[0.98] transition-all whitespace-nowrap ${headingCls}`}
                >
                  <DownloadSimple size={17} weight="bold" />
                  <span>{copy.downloadDesktop}</span>
                </a>
                <a
                  href={appUrl}
                  style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
                  className={`inline-flex h-11 items-center gap-2 rounded-xl border px-4 text-sm font-semibold hover:opacity-85 active:scale-[0.98] transition-all whitespace-nowrap ${headingCls}`}
                >
                  <span>{copy.openWeb}</span>
                  <ArrowRight size={16} />
                </a>
              </div>
            </div>

            <div className="lg:col-span-7">
              <div
                style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
                className="overflow-hidden rounded-2xl border shadow-[0_20px_50px_-15px_rgba(0,0,0,0.2)]"
              >
                <img
                  src={`${base}images/${theme.isDark ? 'hero-workspace-dark.png' : 'hero-workspace-light.png'}`}
                  alt={copy.heroImgAlt}
                  className="block w-full h-auto object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Bento Feature Grid */}
        <section
          id="features"
          style={{ borderColor: borderCol }}
          className="mx-auto max-w-6xl px-4 sm:px-6 py-16 border-t"
        >
          <div className="max-w-2xl space-y-3 mb-10">
            <h2 className="text-3xl font-bold tracking-tight">{copy.featuresHeading}</h2>
            <p className={`text-base leading-relaxed ${bodyCls}`}>{copy.featuresSub}</p>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
            {/* Cell 1 */}
            <div
              className="md:col-span-7 rounded-2xl border p-7 flex flex-col justify-between min-h-[240px]"
              style={{
                backgroundColor: surfaceBg,
                borderColor: borderCol,
                backgroundImage: dotBg,
                backgroundSize: '20px 20px',
              }}
            >
              <div
                style={{ backgroundColor: theme.accent, color: accentFg }}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl"
              >
                <PenNib size={22} />
              </div>
              <div
                style={{ backgroundColor: `${surfaceBg}f2`, borderColor: borderCol }}
                className="mt-8 rounded-xl p-4 border"
              >
                <h3 className="text-lg font-semibold">{copy.feat1Title}</h3>
                <p className={`mt-1.5 text-sm leading-relaxed ${bodyCls}`}>{copy.feat1Desc}</p>
              </div>
            </div>

            {/* Cell 2 */}
            <div
              style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
              className="md:col-span-5 rounded-2xl border p-7 flex flex-col justify-between min-h-[240px]"
            >
              <div
                style={{ backgroundColor: theme.accent, color: accentFg }}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl"
              >
                <Feather size={22} />
              </div>
              <div className="mt-8">
                <h3 className="text-lg font-semibold">{copy.feat2Title}</h3>
                <p className={`mt-1.5 text-sm leading-relaxed ${bodyCls}`}>{copy.feat2Desc}</p>
              </div>
            </div>

            {/* Cell 3 */}
            <div
              style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
              className="md:col-span-5 rounded-2xl border p-7 flex flex-col justify-between min-h-[260px]"
            >
              <div
                style={{ backgroundColor: `${theme.accent}22`, color: theme.accent }}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl"
              >
                <MagicWand size={22} />
              </div>
              <div className="mt-8 space-y-2">
                <h3 className="text-lg font-semibold">{copy.feat3Title}</h3>
                <p className={`text-sm leading-relaxed ${bodyCls}`}>{copy.feat3Desc}</p>
              </div>
            </div>

            {/* Cell 4 */}
            <div
              style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
              className="md:col-span-7 rounded-2xl border overflow-hidden flex flex-col"
            >
              <img
                src={`${base}images/split-view-pdf.png`}
                alt={copy.feat4ImgAlt}
                className="h-56 w-full object-cover object-top"
              />
              <div className="p-6 flex items-start gap-4">
                <div
                  style={{ backgroundColor: `${theme.accent}22`, color: theme.accent }}
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                >
                  <FilePdf size={20} />
                </div>
                <div>
                  <h3 className="text-lg font-semibold">{copy.feat4Title}</h3>
                  <p className={`mt-1 text-sm leading-relaxed ${bodyCls}`}>{copy.feat4Desc}</p>
                </div>
              </div>
            </div>

            {/* Cell 5 */}
            <div
              style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
              className="md:col-span-6 rounded-2xl border p-7 flex items-start gap-4"
            >
              <div
                style={{ backgroundColor: `${theme.accent}22`, color: theme.accent }}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              >
                <Columns size={20} />
              </div>
              <div>
                <h3 className="text-lg font-semibold">{copy.feat5Title}</h3>
                <p className={`mt-1.5 text-sm leading-relaxed ${bodyCls}`}>{copy.feat5Desc}</p>
              </div>
            </div>

            {/* Cell 6 */}
            <div
              style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
              className="md:col-span-6 rounded-2xl border p-7 flex items-start gap-4"
            >
              <div
                style={{ backgroundColor: `${theme.accent}22`, color: theme.accent }}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              >
                <Swap size={20} />
              </div>
              <div>
                <h3 className="text-lg font-semibold">{copy.feat6Title}</h3>
                <p className={`mt-1.5 text-sm leading-relaxed ${bodyCls}`}>{copy.feat6Desc}</p>
              </div>
            </div>
          </div>
        </section>

        {/* Smart Gestures & Live Theme Strip */}
        <section
          id="gestures"
          style={{ borderColor: borderCol }}
          className="mx-auto max-w-6xl px-4 sm:px-6 py-16 border-t"
        >
          <div className="max-w-2xl space-y-3 mb-12">
            <h2 className="text-3xl font-bold tracking-tight">{copy.gesturesHeading}</h2>
            <p className={`text-base leading-relaxed ${bodyCls}`}>{copy.gesturesSub}</p>
          </div>

          <div className="grid grid-cols-1 gap-10 md:grid-cols-3">
            <div className="space-y-3">
              <div
                style={{ backgroundColor: `${theme.accent}22`, color: theme.accent }}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl"
              >
                <Eraser size={22} />
              </div>
              <h3 className="text-base font-semibold">{copy.gesture1Title}</h3>
              <p className={`text-sm leading-relaxed ${bodyCls}`}>{copy.gesture1Desc}</p>
            </div>

            <div className="space-y-3">
              <div
                style={{ backgroundColor: `${theme.accent}22`, color: theme.accent }}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl"
              >
                <CompassTool size={22} />
              </div>
              <h3 className="text-base font-semibold">{copy.gesture2Title}</h3>
              <p className={`text-sm leading-relaxed ${bodyCls}`}>{copy.gesture2Desc}</p>
            </div>

            <div className="space-y-3">
              <div
                style={{ backgroundColor: `${theme.accent}22`, color: theme.accent }}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl"
              >
                <Palette size={22} />
              </div>
              <h3 className="text-base font-semibold">{copy.gesture3Title}</h3>
              <p className={`text-sm leading-relaxed ${bodyCls}`}>{copy.gesture3Desc}</p>
            </div>
          </div>

          {/* Interactive 11-Theme Live Bar */}
          <div
            style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
            className="mt-10 rounded-2xl border p-5"
          >
            <p className={`mb-3 text-xs font-semibold uppercase tracking-wider ${mutedCls}`}>
              {copy.themesLiveHint}
            </p>
            <div className="flex flex-wrap gap-2">
              {APP_THEMES.map((item) => {
                const active = activeThemeId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setThemePref(item.id)}
                    style={{
                      borderColor: active ? item.accent : borderCol,
                      backgroundColor: active ? `${item.accent}1f` : 'transparent',
                    }}
                    className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all ${headingCls}`}
                  >
                    <span className="flex items-center -space-x-1">
                      {item.swatchPreview.map((col, idx) => (
                        <span
                          key={idx}
                          className="h-3 w-3 rounded-full border border-zinc-400/70"
                          style={{ backgroundColor: col }}
                        />
                      ))}
                    </span>
                    <span>{translate(lang, `theme.${item.id}` as TranslationKey)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Storage & Sync */}
        <section
          id="sync"
          style={{ borderColor: borderCol }}
          className="mx-auto max-w-6xl px-4 sm:px-6 py-16 border-t"
        >
          <h2 className="mb-8 text-3xl font-bold tracking-tight">{copy.syncHeading}</h2>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            <div
              style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
              className="rounded-2xl border p-6 space-y-3"
            >
              <div
                style={{ backgroundColor: `${theme.accent}22`, color: theme.accent }}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl"
              >
                <FolderSimple size={20} />
              </div>
              <h3 className="text-base font-semibold">{copy.sync1Title}</h3>
              <p className={`text-sm leading-relaxed ${bodyCls}`}>{copy.sync1Desc}</p>
            </div>

            <div
              style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
              className="rounded-2xl border p-6 space-y-3"
            >
              <div
                style={{ backgroundColor: `${theme.accent}22`, color: theme.accent }}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl"
              >
                <CloudArrowUp size={20} />
              </div>
              <h3 className="text-base font-semibold">{copy.sync2Title}</h3>
              <p className={`text-sm leading-relaxed ${bodyCls}`}>{copy.sync2Desc}</p>
            </div>

            <div
              style={{ backgroundColor: surfaceBg, borderColor: borderCol }}
              className="rounded-2xl border p-6 space-y-3"
            >
              <div
                style={{ backgroundColor: `${theme.accent}22`, color: theme.accent }}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl"
              >
                <ShieldCheck size={20} />
              </div>
              <h3 className="text-base font-semibold">{copy.sync3Title}</h3>
              <p className={`text-sm leading-relaxed ${bodyCls}`}>{copy.sync3Desc}</p>
            </div>
          </div>
        </section>

        {/* Download CTA */}
        <section
          id="download"
          style={{ borderColor: borderCol }}
          className="mx-auto max-w-6xl px-4 sm:px-6 py-16 border-t"
        >
          <div className="rounded-2xl bg-zinc-900 px-6 py-12 text-white sm:px-12 border border-zinc-800">
            <div className="max-w-2xl space-y-4">
              <h2 className="text-3xl font-bold tracking-tight">{copy.ctaTitle}</h2>
              <p className="text-base text-zinc-300 leading-relaxed">{copy.ctaDesc}</p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <a
                  href={MS_STORE_URL}
                  target="_blank"
                  rel="noreferrer"
                  style={{ backgroundColor: theme.accent, color: accentFg }}
                  className="inline-flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-semibold hover:opacity-90 active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <Storefront size={18} weight="bold" />
                  <span>{copy.microsoftStore}</span>
                </a>
                <a
                  href={releasesUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-11 items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800 px-5 text-sm font-semibold text-white hover:bg-zinc-700 active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <DownloadSimple size={18} weight="bold" />
                  <span>{copy.downloadDesktop}</span>
                </a>
                <a
                  href={appUrl}
                  className="inline-flex h-11 items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800/60 px-5 text-sm font-semibold text-white hover:bg-zinc-700 active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <span>{copy.openWeb}</span>
                  <ArrowRight size={16} />
                </a>
                <a
                  href={repoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-11 items-center gap-2 rounded-xl px-4 text-sm font-medium text-zinc-300 hover:text-white transition-colors whitespace-nowrap"
                >
                  <GithubLogo size={18} />
                  <span>{copy.viewSource}</span>
                </a>
              </div>

              <div className="pt-4">
                <p className="mb-1.5 text-xs text-zinc-400">{copy.wingetLabel}</p>
                <div className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200">
                  <code>{WINGET_CMD}</code>
                  <button
                    type="button"
                    onClick={() => void handleCopyWinget()}
                    className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-2 py-1 text-[11px] font-sans font-medium text-zinc-200 hover:bg-zinc-700"
                  >
                    {copiedWinget ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedWinget ? copy.copied : copy.copy}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer
        style={{ backgroundColor: pageBg, borderColor: borderCol }}
        className="border-t py-8"
      >
        <div
          className={`mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 sm:flex-row sm:items-center sm:px-6 text-sm ${mutedCls}`}
        >
          <div className={`flex items-center gap-2 font-medium ${headingCls}`}>
            <img src={`${base}icon.svg`} alt="InkFolio" className="h-5 w-5 rounded" />
            <span>InkFolio</span>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <a href={appUrl} className="hover:opacity-100 opacity-85 transition-opacity">
              {copy.footerWebApp}
            </a>
            <a
              href={MS_STORE_URL}
              target="_blank"
              rel="noreferrer"
              className="hover:opacity-100 opacity-85 transition-opacity"
            >
              {copy.microsoftStore}
            </a>
            <a
              href={releasesUrl}
              target="_blank"
              rel="noreferrer"
              className="hover:opacity-100 opacity-85 transition-opacity"
            >
              GitHub Releases
            </a>
            <a
              href={repoUrl}
              target="_blank"
              rel="noreferrer"
              className="hover:opacity-100 opacity-85 transition-opacity"
            >
              GitHub
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
