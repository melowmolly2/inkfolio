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
  kind?: 'tape';
  cardKey: string;
  notebookId: string;
  pageId: string;
  pageIndex: number; // 0-based
  tapeId: string;
  page: Page;
  tape: TapeBlock;
  progress: RecallCardProgress | null;
}

export type NoteFlashcardSourceKind = 'qa' | 'definition' | 'heading' | 'callout';

export interface NoteFlashcard {
  kind: 'note';
  cardKey: string;
  notebookId: string;
  pageId: string;
  pageIndex: number; // 0-based
  blockId: string;
  question: string;
  answer: string;
  sourceKind: NoteFlashcardSourceKind;
  x: number;
  y: number;
  progress: RecallCardProgress | null;
}

export type RecallCard = TapeFlashcard | NoteFlashcard;

export interface ExtractedNotePair {
  question: string;
  answer: string;
  sourceKind: NoteFlashcardSourceKind;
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

export function makeNoteRecallCardKey(
  notebookId: string,
  pageId: string,
  blockId: string,
  index: number
): string {
  return `${notebookId}:md:${pageId}:${blockId}:${index}`;
}

/**
 * Extracts structured Q&A flashcards automatically from Markdown notes:
 * 1) Explicit Q:/A: (or Vietnamese Hỏi:/Đáp:) pairs
 * 2) Term :: Definition lines (Obsidian/RemNote style)
 * 3) Bullet definitions: "- **Term**: Definition" or "- **Term** — Definition"
 * 4) Callouts: "> [!type] Title" + body
 * 5) Concise heading sections ("## Heading" + paragraph body)
 */
export function extractFlashcardsFromMarkdown(markdown: string): ExtractedNotePair[] {
  const src = markdown.replace(/\r\n/g, '\n').trim();
  if (!src) return [];

  const results: ExtractedNotePair[] = [];
  const seenQuestions = new Set<string>();
  const pushUnique = (question: string, answer: string, sourceKind: NoteFlashcardSourceKind) => {
    const q = question.trim();
    const a = answer.trim();
    if (q.length < 2 || a.length < 2) return;
    const norm = q.toLowerCase();
    if (seenQuestions.has(norm)) return;
    seenQuestions.add(norm);
    results.push({ question: q, answer: a, sourceKind });
  };

  const lines = src.split('\n');
  let i = 0;
  let inCodeFence = false;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (trimmed.startsWith('```')) {
      inCodeFence = !inCodeFence;
      i++;
      continue;
    }
    if (inCodeFence || !trimmed) {
      i++;
      continue;
    }

    // 1. Explicit Q: / A: (or Hỏi: / Đáp:)
    const qMatch = trimmed.match(/^(?:Q|Question|Hỏi)\s*[:：]\s*(.+)$/i);
    if (qMatch) {
      const qText = qMatch[1].trim();
      const ansLines: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const nextTrim = lines[j].trim();
        if (!nextTrim) break;
        const aMatch = nextTrim.match(/^(?:A|Answer|Đáp|Trả lời)\s*[:：]\s*(.+)$/i);
        if (aMatch) {
          ansLines.push(aMatch[1].trim());
          j++;
          while (j < lines.length && lines[j].trim() && !/^(?:Q|Question|Hỏi)\s*[:：]/i.test(lines[j].trim())) {
            ansLines.push(lines[j].trim());
            j++;
          }
          break;
        }
        break;
      }
      if (ansLines.length > 0) {
        pushUnique(qText, ansLines.join('\n'), 'qa');
        i = j;
        continue;
      }
    }

    // 2. Term :: Definition
    const doubleColonMatch = trimmed.match(/^(?:[-*]\s+)?(.+?)\s*::\s*(.+)$/);
    if (doubleColonMatch) {
      pushUnique(doubleColonMatch[1].replace(/^\*\*|\*\*$/g, ''), doubleColonMatch[2], 'definition');
      i++;
      continue;
    }

    // 3. Bullet bold definition: - **Term**: Definition
    const bulletDefMatch = trimmed.match(/^[-*]\s+\*\*([^*]{2,120})\*\*\s*(?::|：|—|–|-)\s+(.+)$/);
    if (bulletDefMatch) {
      pushUnique(bulletDefMatch[1], bulletDefMatch[2], 'definition');
      i++;
      continue;
    }

    // 4. Callout: > [!info] Title + body lines
    const calloutMatch = trimmed.match(/^>\s*\[!([a-zA-Z0-9_-]+)\]\s*(.*)$/);
    if (calloutMatch) {
      const title = calloutMatch[2].trim() || calloutMatch[1];
      const bodyLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && lines[j].trim().startsWith('>')) {
        bodyLines.push(lines[j].trim().replace(/^>\s?/, ''));
        j++;
      }
      const body = bodyLines.join('\n').trim();
      if (body && body.length <= 600) {
        pushUnique(title, body, 'callout');
      }
      i = j;
      continue;
    }

    // 5. Heading + concise body (only if body has no nested bullets/Q&A already extracted)
    const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      const title = headingMatch[1].trim();
      const bodyLines: string[] = [];
      let j = i + 1;
      let hasExplicitItems = false;
      while (j < lines.length) {
        const nextLine = lines[j];
        const nextTrim = nextLine.trim();
        if (/^#{1,4}\s+/.test(nextTrim) || nextTrim.startsWith('```')) break;
        if (
          /^(?:Q|Question|Hỏi)\s*[:：]/i.test(nextTrim) ||
          /^[-*]\s+\*\*[^*]+\*\*\s*(?::|：|—|–|-)\s+/.test(nextTrim) ||
          /\s::\s/.test(nextTrim)
        ) {
          hasExplicitItems = true;
        }
        if (nextTrim) bodyLines.push(nextLine.trimEnd());
        j++;
      }
      const body = bodyLines.join('\n').trim();
      if (!hasExplicitItems && body.length >= 6 && body.length <= 600) {
        pushUnique(title, body, 'heading');
        i = j;
        continue;
      }
    }

    i++;
  }

  return results;
}

export function collectNotebookNoteCards(
  notebook: Notebook,
  progressMap: Record<string, RecallCardProgress> = loadRecallProgressMap()
): NoteFlashcard[] {
  const cards: NoteFlashcard[] = [];
  notebook.pages.forEach((page, pageIndex) => {
    for (const tb of page.textBlocks ?? []) {
      const pairs = extractFlashcardsFromMarkdown(tb.content);
      pairs.forEach((pair, idx) => {
        const cardKey = makeNoteRecallCardKey(notebook.id, page.id, tb.id, idx);
        cards.push({
          kind: 'note',
          cardKey,
          notebookId: notebook.id,
          pageId: page.id,
          pageIndex,
          blockId: tb.id,
          question: pair.question,
          answer: pair.answer,
          sourceKind: pair.sourceKind,
          x: tb.x,
          y: tb.y + idx * 0.01,
          progress: progressMap[cardKey] ?? null,
        });
      });
    }
  });
  return cards;
}

export function computeRecallDeckStats(
  cards: RecallCard[],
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

export function isCardDue(card: RecallCard, now = Date.now()): boolean {
  return !card.progress || card.progress.dueAt <= now;
}

function getCardOrderPos(card: RecallCard): { x: number; y: number } {
  return card.kind === 'note' ? { x: card.x, y: card.y } : { x: card.tape.x, y: card.tape.y };
}

export function sortCardsForReview<T extends RecallCard>(
  cards: T[],
  dueOnly: boolean,
  now = Date.now()
): T[] {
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
    const posA = getCardOrderPos(a);
    const posB = getCardOrderPos(b);
    return posA.y - posB.y || posA.x - posB.x;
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
