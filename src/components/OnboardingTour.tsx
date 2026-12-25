import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Sparkle, X } from '@phosphor-icons/react';
import { useT } from '../i18n';
import type { TranslationKey } from '../i18n/translations';
import { useAppStore } from '../store/useAppStore';

interface TourStep {
  target: string;
  titleKey: TranslationKey;
  descKey: TranslationKey;
}

const TOUR_STEPS: TourStep[] = [
  { target: 'canvas', titleKey: 'tour.s1Title', descKey: 'tour.s1Desc' },
  { target: 'toolbar', titleKey: 'tour.s2Title', descKey: 'tour.s2Desc' },
  { target: 'topbar', titleKey: 'tour.s3Title', descKey: 'tour.s3Desc' },
  { target: 'sidebar', titleKey: 'tour.s4Title', descKey: 'tour.s4Desc' },
  { target: 'help', titleKey: 'tour.s5Title', descKey: 'tour.s5Desc' },
];

export function OnboardingTour() {
  const onboardingOpen = useAppStore((s) => s.onboardingOpen);
  const helpModalOpen = useAppStore((s) => s.helpModalOpen);
  const focusMode = useAppStore((s) => s.focusMode);
  if (!onboardingOpen || helpModalOpen || focusMode) return null;
  return <OnboardingTourCard />;
}

function OnboardingTourCard() {
  const { t } = useT();
  const setOnboardingOpen = useAppStore((s) => s.setOnboardingOpen);
  const [stepIndex, setStepIndex] = useState(0);
  const [spotRect, setSpotRect] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);

  const step = TOUR_STEPS[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  useEffect(() => {
    const updateSpot = () => {
      const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
      if (!el) {
        setSpotRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) {
        setSpotRect(null);
        return;
      }
      setSpotRect({
        top: Math.max(4, r.top - 4),
        left: Math.max(4, r.left - 4),
        width: Math.min(window.innerWidth - 8, r.width + 8),
        height: Math.min(window.innerHeight - 8, r.height + 8),
      });
    };

    updateSpot();
    window.addEventListener('resize', updateSpot);
    return () => window.removeEventListener('resize', updateSpot);
  }, [step.target]);

  return (
    <>
      {spotRect && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-30 rounded-xl ring-2 ring-blue-500/80 ring-offset-2 ring-offset-transparent transition-all duration-300"
          style={{
            top: spotRect.top,
            left: spotRect.left,
            width: spotRect.width,
            height: spotRect.height,
          }}
        />
      )}

      <aside
        role="region"
        aria-label={t(step.titleKey)}
        data-testid="onboarding-tour"
        className="pointer-events-auto fixed top-24 right-5 z-40 w-[336px] max-w-[calc(100vw-2rem)] rounded-2xl border border-zinc-200/90 bg-white/95 p-4 shadow-2xl backdrop-blur-md dark:border-zinc-700/90 dark:bg-zinc-900/95"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-blue-600 dark:text-blue-400">
            <Sparkle size={14} weight="fill" />
            <span>
              {t('tour.stepCounter', { current: stepIndex + 1, total: TOUR_STEPS.length })}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setOnboardingOpen(false)}
            aria-label={t('tour.skip')}
            className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X size={14} />
          </button>
        </div>

        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          {t(step.titleKey)}
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
          {t(step.descKey)}
        </p>

        {/* Progress dots */}
        <div className="mt-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {TOUR_STEPS.map((s, idx) => (
              <button
                key={s.target}
                type="button"
                aria-label={t('tour.stepCounter', { current: idx + 1, total: TOUR_STEPS.length })}
                onClick={() => setStepIndex(idx)}
                className={`h-1.5 rounded-full transition-all ${
                  idx === stepIndex
                    ? 'w-5 bg-blue-600 dark:bg-blue-400'
                    : 'w-1.5 bg-zinc-300 hover:bg-zinc-400 dark:bg-zinc-700 dark:hover:bg-zinc-600'
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            {isFirst ? (
              <button
                type="button"
                onClick={() => setOnboardingOpen(false)}
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
              >
                {t('tour.skip')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                <ArrowLeft size={13} />
                <span>{t('tour.prev')}</span>
              </button>
            )}

            {isLast ? (
              <button
                type="button"
                onClick={() => setOnboardingOpen(false)}
                className="flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                <Check size={13} weight="bold" />
                <span>{t('tour.done')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1))}
                className="flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                <span>{t('tour.next')}</span>
                <ArrowRight size={13} />
              </button>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
