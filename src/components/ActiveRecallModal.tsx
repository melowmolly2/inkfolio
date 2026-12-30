import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  ArrowSquareOut,
  Cards,
  CheckCircle,
  DownloadSimple,
  Eye,
  EyeSlash,
  FrameCorners,
  X,
} from '@phosphor-icons/react';
import {
  collectNotebookTapeCards,
  computeRecallDeckStats,
  formatIntervalLabel,
  loadRecallProgressMap,
  recordCardReview,
  resetNotebookRecallProgress,
  sortCardsForReview,
  type RecallCardProgress,
  type ReviewRating,
} from '../engine/activeRecall';
import { renderPageCompositeCanvas } from '../engine/export';
import { renderTapeCardCropCanvas } from '../engine/formats/ankiApkg';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';

export function ActiveRecallModal() {
  const open = useAppStore((s) => s.activeRecallOpen);
  if (!open) return null;
  return <ActiveRecallModalContent />;
}

function ActiveRecallModalContent() {
  const { lang: uiLang } = useT();
  const isVi = uiLang === 'vi';
  const lang: 'vi' | 'en' = isVi ? 'vi' : 'en';

  const {
    setActiveRecallOpen,
    notebooks,
    activeNotebookId,
    setActivePage,
    themeId,
    showToast,
  } = useAppStore();

  const activeNb = notebooks.find((n) => n.id === activeNotebookId) ?? null;

  const [progressMap, setProgressMap] = useState<Record<string, RecallCardProgress>>(() =>
    loadRecallProgressMap()
  );
  const [dueOnly, setDueOnly] = useState(true);
  const [fullPageView, setFullPageView] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [useLightPaper, setUseLightPaper] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [cardImageUrl, setCardImageUrl] = useState<string | null>(null);
  const [renderLoading, setRenderLoading] = useState(false);

  const pageCanvasCacheRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pageCanvasCacheRef.current.clear();
    };
  }, []);

  // Invalidate cached page renders when paper theme toggles
  useEffect(() => {
    pageCanvasCacheRef.current.clear();
  }, [useLightPaper, themeId]);

  const effectiveTheme = useLightPaper ? 'light' : themeId;

  const allCards = useMemo(() => {
    if (!activeNb) return [];
    return collectNotebookTapeCards(activeNb, progressMap);
  }, [activeNb, progressMap]);

  const stats = useMemo(() => computeRecallDeckStats(allCards), [allCards]);

  const queue = useMemo(
    () => sortCardsForReview(allCards, dueOnly),
    [allCards, dueOnly]
  );

  const currentCard = queue[cursor] ?? queue[0] ?? null;

  // Keep cursor in bounds if queue shrinks
  useEffect(() => {
    if (cursor >= queue.length && queue.length > 0) {
      setCursor(0);
    }
  }, [cursor, queue.length]);

  // Render current card preview image (using cached page composite canvas)
  useEffect(() => {
    if (!currentCard) {
      setCardImageUrl(null);
      return;
    }
    let cancelled = false;
    const cacheKey = `${currentCard.pageId}:${effectiveTheme}`;

    const run = async () => {
      let pageCanvas = pageCanvasCacheRef.current.get(cacheKey);
      if (!pageCanvas) {
        setRenderLoading(true);
        try {
          pageCanvas = await renderPageCompositeCanvas(currentCard.page, effectiveTheme, 1.5);
          if (cancelled) return;
          pageCanvasCacheRef.current.set(cacheKey, pageCanvas);
        } catch {
          if (!cancelled) setRenderLoading(false);
          return;
        }
      }
      if (cancelled) return;
      const cropCanvas = renderTapeCardCropCanvas(pageCanvas, currentCard.page, currentCard.tape, {
        revealed,
        fullPage: fullPageView,
        maxOutputWidth: 1100,
      });
      setCardImageUrl(cropCanvas.toDataURL('image/png'));
      setRenderLoading(false);
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [currentCard, revealed, fullPageView, effectiveTheme]);

  const handleRate = useCallback(
    (rating: ReviewRating) => {
      if (!currentCard) return;
      const next = recordCardReview(currentCard.cardKey, rating);
      setProgressMap((prev) => ({ ...prev, [currentCard.cardKey]: next }));
      setRevealed(false);
      if (!dueOnly) {
        setCursor((c) => (queue.length > 0 ? (c + 1) % queue.length : 0));
      } else {
        setCursor(0);
      }
    },
    [currentCard, dueOnly, queue.length]
  );

  const handleReset = useCallback(() => {
    if (!activeNb) return;
    resetNotebookRecallProgress(activeNb.id);
    setProgressMap(loadRecallProgressMap());
    setCursor(0);
    setRevealed(false);
    showToast(
      isVi
        ? 'Đã đặt lại tiến độ ôn tập cho sổ này.'
        : 'Reset review progress for this notebook.'
    );
  }, [activeNb, isVi, showToast]);

  const handleExportAnki = useCallback(async () => {
    if (!activeNb || exporting) return;
    if (allCards.length === 0) {
      showToast(
        isVi
          ? 'Chưa có miếng che Tape nào để xuất sang Anki.'
          : 'No study tape blocks found to export to Anki.'
      );
      return;
    }
    setExporting(true);
    try {
      const { exportNotebookToAnkiApkg } = await import('../engine/formats/ankiApkg');
      const res = await exportNotebookToAnkiApkg(activeNb, effectiveTheme);
      if (!res.saved) return;
      showToast(
        isVi
          ? `Đã xuất ${res.cardCount} thẻ Anki (.apkg)${res.path ? ` tại ${res.path}` : ''}.`
          : `Exported ${res.cardCount} Anki cards (.apkg)${res.path ? ` to ${res.path}` : ''}.`
      );
    } catch (err) {
      showToast(
        isVi
          ? `Lỗi xuất Anki: ${(err as Error).message}`
          : `Anki export failed: ${(err as Error).message}`
      );
    } finally {
      if (mountedRef.current) setExporting(false);
    }
  }, [activeNb, allCards.length, effectiveTheme, exporting, isVi, showToast]);

  // Keyboard shortcuts: Escape, Space/Enter to flip, 1-4 to rate
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        if (!exporting) setActiveRecallOpen(false);
        return;
      }
      if (!currentCard) return;
      if (ev.key === ' ' || ev.key === 'Enter') {
        ev.preventDefault();
        setRevealed((v) => !v);
        return;
      }
      if (revealed) {
        if (ev.key === '1') {
          ev.preventDefault();
          handleRate('again');
        } else if (ev.key === '2') {
          ev.preventDefault();
          handleRate('hard');
        } else if (ev.key === '3') {
          ev.preventDefault();
          handleRate('good');
        } else if (ev.key === '4') {
          ev.preventDefault();
          handleRate('easy');
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [currentCard, exporting, handleRate, revealed, setActiveRecallOpen]);

  if (!activeNb) return null;

  const ratingButtons: {
    rating: ReviewRating;
    keyNum: string;
    label: string;
    cls: string;
  }[] = [
    {
      rating: 'again',
      keyNum: '1',
      label: isVi ? 'Học lại' : 'Again',
      cls: 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950',
    },
    {
      rating: 'hard',
      keyNum: '2',
      label: isVi ? 'Khó' : 'Hard',
      cls: 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-950',
    },
    {
      rating: 'good',
      keyNum: '3',
      label: isVi ? 'Tốt' : 'Good',
      cls: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950',
    },
    {
      rating: 'easy',
      keyNum: '4',
      label: isVi ? 'Dễ' : 'Easy',
      cls: 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950',
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isVi ? 'Ôn tập chủ động từ Tape' : 'Active Recall from Tape'}
      onClick={() => {
        if (!exporting) setActiveRecallOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-900"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
              <Cards size={18} weight="duotone" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {isVi ? 'Ôn tập chủ động (Tape)' : 'Active Recall (Tape)'}
              </h2>
              <p className="truncate text-[11px] text-zinc-500">{activeNb.title}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={exporting || allCards.length === 0}
              onClick={() => void handleExportAnki()}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-xs font-medium text-zinc-700 hover:border-blue-400 hover:bg-blue-50/60 hover:text-blue-700 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              <DownloadSimple size={14} />
              <span>
                {exporting
                  ? isVi
                    ? 'Đang xuất...'
                    : 'Exporting...'
                  : 'Anki (.apkg)'}
              </span>
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => setActiveRecallOpen(false)}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800"
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Stats & Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 bg-zinc-50/70 px-5 py-2 text-[11px] dark:border-zinc-800/80 dark:bg-zinc-900/60">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
              {isVi ? `Cần ôn: ${stats.due}` : `Due: ${stats.due}`}
            </span>
            <span className="rounded-full bg-blue-100 px-2 py-0.5 font-medium text-blue-800 dark:bg-blue-900/40 dark:text-blue-300">
              {isVi ? `Mới: ${stats.newCount}` : `New: ${stats.newCount}`}
            </span>
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-medium text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
              {isVi ? `Thuộc: ${stats.masteredCount}` : `Mastered: ${stats.masteredCount}`}
            </span>
            <span className="text-zinc-400">
              {isVi ? `Tổng ${stats.total} thẻ` : `${stats.total} total`}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setDueOnly((v) => !v);
                setCursor(0);
                setRevealed(false);
              }}
              className="rounded-md border border-zinc-200 bg-white px-2 py-1 font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              {dueOnly
                ? isVi
                  ? 'Đang lọc: Cần ôn'
                  : 'Filter: Due only'
                : isVi
                  ? 'Đang lọc: Tất cả'
                  : 'Filter: All cards'}
            </button>
            <button
              type="button"
              onClick={() => setFullPageView((v) => !v)}
              title={isVi ? 'Chuyển khung cắt / toàn trang' : 'Toggle crop / full page'}
              className="flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              <FrameCorners size={13} />
              <span>
                {fullPageView
                  ? isVi
                    ? 'Toàn trang'
                    : 'Full page'
                  : isVi
                    ? 'Cắt ngữ cảnh'
                    : 'Context crop'}
              </span>
            </button>
            <label className="hidden items-center gap-1 text-zinc-500 sm:flex cursor-pointer">
              <input
                type="checkbox"
                checked={useLightPaper}
                onChange={(e) => setUseLightPaper(e.target.checked)}
                className="accent-blue-600"
              />
              <span>{isVi ? 'Giấy sáng' : 'Light paper'}</span>
            </label>
            {stats.total > 0 && (
              <button
                type="button"
                onClick={handleReset}
                title={isVi ? 'Đặt lại tiến độ' : 'Reset progress'}
                className="rounded-md p-1 text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <ArrowCounterClockwise size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {allCards.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
              <Cards size={44} className="text-zinc-300 dark:text-zinc-600" />
              <div className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
                {isVi
                  ? 'Sổ tay này chưa có miếng che Tape nào'
                  : 'No study tape blocks in this notebook yet'}
              </div>
              <p className="max-w-sm text-xs text-zinc-500">
                {isVi
                  ? 'Chọn công cụ Tape trên thanh vẽ để che định nghĩa, đáp án hoặc công thức. Mỗi miếng che sẽ tự động trở thành một thẻ ôn tập và xuất được sang Anki (.apkg).'
                  : 'Select the Tape tool to cover definitions, answers, or formulas. Each tape block automatically becomes a spaced-repetition flashcard and can be exported to Anki (.apkg).'}
              </p>
            </div>
          ) : !currentCard ? (
            <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
              <CheckCircle size={48} weight="duotone" className="text-emerald-500" />
              <div className="text-base font-semibold text-zinc-800 dark:text-zinc-100">
                {isVi
                  ? 'Bạn đã hoàn thành các thẻ cần ôn hôm nay!'
                  : "You're all caught up for today!"}
              </div>
              <p className="max-w-sm text-xs text-zinc-500">
                {isVi
                  ? `Tổng cộng ${stats.total} thẻ trong sổ này đã được lên lịch lặp lại ngắt quãng.`
                  : `All ${stats.total} cards in this notebook are scheduled for later review.`}
              </p>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDueOnly(false);
                    setCursor(0);
                    setRevealed(false);
                  }}
                  className="rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                >
                  {isVi ? 'Ôn lại tất cả thẻ' : 'Review all cards'}
                </button>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleExportAnki()}
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <DownloadSimple size={14} />
                  <span>{isVi ? 'Xuất Anki (.apkg)' : 'Export Anki (.apkg)'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {/* Card metadata */}
              <div className="flex items-center justify-between text-xs text-zinc-500">
                <span>
                  {isVi
                    ? `Trang ${currentCard.pageIndex + 1} · Thẻ ${cursor + 1}/${queue.length}`
                    : `Page ${currentCard.pageIndex + 1} · Card ${cursor + 1}/${queue.length}`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setActivePage(currentCard.pageId);
                    setActiveRecallOpen(false);
                  }}
                  className="flex items-center gap-1 text-blue-600 hover:underline dark:text-blue-400"
                >
                  <ArrowSquareOut size={13} />
                  <span>{isVi ? 'Mở trang này' : 'Jump to page'}</span>
                </button>
              </div>

              {/* Card image viewport */}
              <button
                type="button"
                onClick={() => setRevealed((v) => !v)}
                className="group relative flex min-h-[240px] w-full items-center justify-center overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100 p-3 shadow-inner transition-colors hover:border-blue-400 dark:border-zinc-700 dark:bg-zinc-950"
              >
                {renderLoading || !cardImageUrl ? (
                  <div className="text-xs text-zinc-400">
                    {isVi ? 'Đang dựng thẻ...' : 'Rendering card...'}
                  </div>
                ) : (
                  <img
                    src={cardImageUrl}
                    alt={revealed ? 'Answer' : 'Question'}
                    className="max-h-[50vh] w-auto rounded-lg object-contain shadow-sm"
                  />
                )}
                <span className="absolute right-3 bottom-3 flex items-center gap-1 rounded-full bg-zinc-900/75 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-xs">
                  {revealed ? <EyeSlash size={12} /> : <Eye size={12} />}
                  <span>
                    {revealed
                      ? isVi
                        ? 'Che lại (Space)'
                        : 'Hide (Space)'
                      : isVi
                        ? 'Hiện đáp án (Space)'
                        : 'Reveal (Space)'}
                  </span>
                </span>
              </button>

              {/* Action / Rating bar */}
              {!revealed ? (
                <button
                  type="button"
                  onClick={() => setRevealed(true)}
                  className="w-full rounded-xl bg-blue-600 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-blue-700 active:scale-[0.99] transition-all"
                >
                  {isVi ? 'Hiện đáp án (Space)' : 'Show Answer (Space)'}
                </button>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {ratingButtons.map((btn) => (
                    <button
                      key={btn.rating}
                      type="button"
                      onClick={() => handleRate(btn.rating)}
                      className={`flex flex-col items-center rounded-xl border px-3 py-2 text-center transition-all active:scale-[0.98] ${btn.cls}`}
                    >
                      <span className="text-xs font-semibold">
                        [{btn.keyNum}] {btn.label}
                      </span>
                      <span className="text-[11px] opacity-80">
                        {formatIntervalLabel(currentCard.progress, btn.rating, Date.now(), lang)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
