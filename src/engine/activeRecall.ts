import { translate, type Language } from '../i18n/translations';
import type { Notebook, Page, TapeBlock } from '../types/note';

export type ReviewRating = 'again' | 'hard' | 'good' | 'easy';

export interface RecallCardProgress {
  cardKey: string;
  reps: number;
  intervalDays: number;
  ease: number;
  lapses: number;
  dueAt: number;
  lastReviewedAt: number;
}

export interface TapeFlashcard {
  cardKey: string;
  notebookId: string;
  pageId: string;
  pageIndex: number; // 0-based
  tapeId: string;
  page: Page;
  tape: TapeBlock;
  progress: RecallCardProgress | null;
}

export interface RecallDeckStats {
  total: number;
  due: number;
  newCount: number;
  learningCount: number;
  masteredCount: number;
}

export const ACTIVE_RECALL_STORAGE_KEY = 'inkfolio:active-recall:v1';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export function makeRecallCardKey(
  notebookId: string,
  pageId: string,
  tapeId: string
): string {
  return `${notebookId}:${pageId}:${tapeId}`;
}

export function loadRecallProgressMap(): Record<string, RecallCardProgress> {
  try {
    const raw = localStorage.getItem(ACTIVE_RECALL_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, RecallCardProgress> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object') {
        const rec = v as Partial<RecallCardProgress>;
        if (
          typeof rec.reps === 'number' &&
          typeof rec.intervalDays === 'number' &&
          typeof rec.ease === 'number' &&
          typeof rec.dueAt === 'number'
        ) {
          out[k] = {
            cardKey: typeof rec.cardKey === 'string' ? rec.cardKey : k,
            reps: Math.max(0, Math.floor(rec.reps)),
            intervalDays: Math.max(0, rec.intervalDays),
            ease: Math.max(1.3, rec.ease),
            lapses: typeof rec.lapses === 'number' ? Math.max(0, Math.floor(rec.lapses)) : 0,
            dueAt: rec.dueAt,
            lastReviewedAt: typeof rec.lastReviewedAt === 'number' ? rec.lastReviewedAt : 0,
          };
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveRecallProgressMap(
  map: Record<string, RecallCardProgress>
): void {
  try {
    localStorage.setItem(ACTIVE_RECALL_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota or unavailable storage errors
  }
}

/**
 * Lightweight SM-2 spaced repetition scheduler.
 * Keeps card progress strictly in localStorage so `.inkfolio.json` v1/v2 stays 100% compatible.
 */
export function computeNextRecallProgress(
  cardKey: string,
  prev: RecallCardProgress | null | undefined,
  rating: ReviewRating,
  now = Date.now()
): RecallCardProgress {
  const baseReps = prev?.reps ?? 0;
  const baseInterval = prev?.intervalDays ?? 0;
  const baseEase = prev?.ease ?? 2.5;
  const baseLapses = prev?.lapses ?? 0;

  let reps = baseReps;
  let intervalDays = baseInterval;
  let ease = baseEase;
  let lapses = baseLapses;
  let dueAt = now;

  switch (rating) {
    case 'again': {
      reps = 0;
      lapses = baseLapses + 1;
      intervalDays = 0;
      ease = Math.max(1.3, Number((baseEase - 0.2).toFixed(2)));
      dueAt = now + 10 * MINUTE_MS;
      break;
    }
    case 'hard': {
      if (baseReps === 0) {
        reps = 1;
        intervalDays = 0.5;
        dueAt = now + 12 * 60 * MINUTE_MS;
      } else {
        reps = baseReps;
        intervalDays = Math.max(1, Math.round(Math.max(1, baseInterval) * 1.2));
        dueAt = now + intervalDays * DAY_MS;
      }
      ease = Math.max(1.3, Number((baseEase - 0.15).toFixed(2)));
      break;
    }
    case 'good': {
      reps = baseReps + 1;
      if (baseReps === 0) {
        intervalDays = 1;
      } else if (baseReps === 1) {
        intervalDays = 6;
      } else {
        intervalDays = Math.max(
          Math.round(baseInterval) + 1,
          Math.round(baseInterval * baseEase)
        );
      }
      dueAt = now + intervalDays * DAY_MS;
      break;
    }
    case 'easy': {
      reps = baseReps + 1;
      if (baseReps === 0) {
        intervalDays = 4;
      } else if (baseReps === 1) {
        intervalDays = 10;
      } else {
        intervalDays = Math.max(
          Math.round(baseInterval) + 2,
          Math.round(baseInterval * baseEase * 1.3)
        );
      }
      ease = Number((baseEase + 0.15).toFixed(2));
      dueAt = now + intervalDays * DAY_MS;
      break;
    }
  }

  return {
    cardKey,
    reps,
    intervalDays,
    ease,
    lapses,
    dueAt,
    lastReviewedAt: now,
  };
}

export function formatIntervalLabel(
  progress: RecallCardProgress | null | undefined,
  rating: ReviewRating,
  now = Date.now(),
  lang: Language = 'en'
): string {
  const next = computeNextRecallProgress(progress?.cardKey ?? '', progress, rating, now);
  const diffMs = Math.max(0, next.dueAt - now);
  if (diffMs < 60 * MINUTE_MS) {
    const mins = Math.max(1, Math.round(diffMs / MINUTE_MS));
    return translate(lang, 'recall.intervalMin', { n: mins });
  }
  if (diffMs < DAY_MS) {
    const hours = Math.max(1, Math.round(diffMs / (60 * MINUTE_MS)));
    return translate(lang, 'recall.intervalHour', { n: hours });
  }
  const days = Math.max(1, Math.round(diffMs / DAY_MS));
  if (days >= 30) {
    const months = Number((days / 30).toFixed(1));
    return translate(lang, 'recall.intervalMonth', { n: months });
  }
  return translate(lang, 'recall.intervalDay', { n: days });
}

export function recordCardReview(
  cardKey: string,
  rating: ReviewRating,
  now = Date.now()
): RecallCardProgress {
  const map = loadRecallProgressMap();
  const next = computeNextRecallProgress(cardKey, map[cardKey], rating, now);
  map[cardKey] = next;
  saveRecallProgressMap(map);
  return next;
}

export function resetNotebookRecallProgress(notebookId: string): number {
  const map = loadRecallProgressMap();
  const prefix = `${notebookId}:`;
  let removed = 0;
  for (const key of Object.keys(map)) {
    if (key.startsWith(prefix)) {
      delete map[key];
      removed++;
    }
  }
  if (removed > 0) saveRecallProgressMap(map);
  return removed;
}

export function collectNotebookTapeCards(
  notebook: Notebook,
  progressMap: Record<string, RecallCardProgress> = loadRecallProgressMap()
): TapeFlashcard[] {
  const cards: TapeFlashcard[] = [];
  notebook.pages.forEach((page, pageIndex) => {
    const tapes = page.tapeBlocks ?? [];
    for (const tape of tapes) {
      const cardKey = makeRecallCardKey(notebook.id, page.id, tape.id);
      cards.push({
        cardKey,
        notebookId: notebook.id,
        pageId: page.id,
        pageIndex,
        tapeId: tape.id,
        page,
        tape,
        progress: progressMap[cardKey] ?? null,
      });
    }
  });
  return cards;
}

export function computeRecallDeckStats(
  cards: TapeFlashcard[],
  now = Date.now()
): RecallDeckStats {
  let due = 0;
  let newCount = 0;
  let learningCount = 0;
  let masteredCount = 0;

  for (const c of cards) {
    if (!c.progress) {
      newCount++;
      due++;
    } else {
      if (c.progress.dueAt <= now) {
        due++;
      }
      if (c.progress.intervalDays >= 14 && c.progress.reps >= 2) {
        masteredCount++;
      } else {
        learningCount++;
      }
    }
  }

  return {
    total: cards.length,
    due,
    newCount,
    learningCount,
    masteredCount,
  };
}

export function isCardDue(card: TapeFlashcard, now = Date.now()): boolean {
  return !card.progress || card.progress.dueAt <= now;
}

export function sortCardsForReview(
  cards: TapeFlashcard[],
  dueOnly: boolean,
  now = Date.now()
): TapeFlashcard[] {
  const filtered = dueOnly ? cards.filter((c) => isCardDue(c, now)) : [...cards];
  return filtered.sort((a, b) => {
    const aDue = isCardDue(a, now) ? 0 : 1;
    const bDue = isCardDue(b, now) ? 0 : 1;
    if (aDue !== bDue) return aDue - bDue;
    if (a.progress && b.progress) {
      return a.progress.dueAt - b.progress.dueAt;
    }
    if (a.progress && !b.progress) return 1;
    if (!a.progress && b.progress) return -1;
    if (a.pageIndex !== b.pageIndex) return a.pageIndex - b.pageIndex;
    return a.tape.y - b.tape.y || a.tape.x - b.tape.x;
  });
}

export function countNotebookTapes(notebook: Notebook | undefined | null): number {
  if (!notebook) return 0;
  let total = 0;
  for (const p of notebook.pages) {
    total += p.tapeBlocks?.length ?? 0;
  }
  return total;
}
