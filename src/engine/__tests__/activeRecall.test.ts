import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notebook } from '../../types/note';
import {
  ACTIVE_RECALL_STORAGE_KEY,
  collectNotebookTapeCards,
  computeNextRecallProgress,
  computeRecallDeckStats,
  countNotebookTapes,
  formatIntervalLabel,
  makeRecallCardKey,
  recordCardReview,
  resetNotebookRecallProgress,
  sortCardsForReview,
} from '../activeRecall';

function makeSampleNotebook(): Notebook {
  return {
    id: 'nb-1',
    title: 'Giải tích 2',
    folderId: null,
    tags: ['math'],
    coverColor: '#2563eb',
    defaultTemplate: 'grid',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: 1000,
    updatedAt: 1000,
    pages: [
      {
        id: 'p-1',
        width: 794,
        height: 1123,
        template: 'grid',
        lineSpacing: 28,
        strokes: [],
        textBlocks: [],
        imageBlocks: [],
        tapeBlocks: [
          { id: 't-1', x: 100, y: 120, width: 180, height: 48, color: '#f59e0b' },
          { id: 't-2', x: 100, y: 240, width: 200, height: 48, color: '#3b82f6' },
        ],
      },
      {
        id: 'p-2',
        width: 794,
        height: 1123,
        template: 'blank',
        lineSpacing: 28,
        strokes: [],
        textBlocks: [],
        imageBlocks: [],
        tapeBlocks: [
          { id: 't-3', x: 80, y: 80, width: 150, height: 40, color: '#10b981' },
        ],
      },
    ],
  };
}

describe('activeRecall SM-2 engine', () => {
  const memStore = new Map<string, string>();
  beforeEach(() => {
    memStore.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => memStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStore.set(k, v);
      },
      removeItem: (k: string) => {
        memStore.delete(k);
      },
      clear: () => {
        memStore.clear();
      },
    });
    localStorage.removeItem(ACTIVE_RECALL_STORAGE_KEY);
  });

  it('collects and counts all Tape blocks across notebook pages', () => {
    const nb = makeSampleNotebook();
    expect(countNotebookTapes(nb)).toBe(3);
    const cards = collectNotebookTapeCards(nb, {});
    expect(cards).toHaveLength(3);
    expect(cards[0].pageIndex).toBe(0);
    expect(cards[2].pageIndex).toBe(1);
    expect(cards[0].cardKey).toBe(makeRecallCardKey('nb-1', 'p-1', 't-1'));
  });

  it('schedules intervals properly for again / hard / good / easy', () => {
    const now = 1_700_000_000_000;
    const key = 'nb-1:p-1:t-1';

    const again = computeNextRecallProgress(key, null, 'again', now);
    expect(again.reps).toBe(0);
    expect(again.lapses).toBe(1);
    expect(again.dueAt).toBe(now + 10 * 60_000);
    expect(again.ease).toBeLessThan(2.5);

    const good1 = computeNextRecallProgress(key, null, 'good', now);
    expect(good1.reps).toBe(1);
    expect(good1.intervalDays).toBe(1);

    const good2 = computeNextRecallProgress(key, good1, 'good', now);
    expect(good2.reps).toBe(2);
    expect(good2.intervalDays).toBe(6);

    const good3 = computeNextRecallProgress(key, good2, 'good', now);
    expect(good3.reps).toBe(3);
    expect(good3.intervalDays).toBeGreaterThanOrEqual(14);

    const easy1 = computeNextRecallProgress(key, null, 'easy', now);
    expect(easy1.intervalDays).toBe(4);
    expect(easy1.ease).toBeGreaterThan(2.5);
  });

  it('computes deck stats and filters due-only queue', () => {
    const nb = makeSampleNotebook();
    const now = 1_700_000_000_000;
    const key1 = makeRecallCardKey('nb-1', 'p-1', 't-1');
    const key2 = makeRecallCardKey('nb-1', 'p-1', 't-2');

    // Card 1: mastered (future dueAt)
    const mastered = computeNextRecallProgress(
      key1,
      computeNextRecallProgress(
        key1,
        computeNextRecallProgress(key1, null, 'good', now),
        'good',
        now
      ),
      'good',
      now
    );
    // Card 2: due right now
    const overdue = computeNextRecallProgress(key2, null, 'again', now - 20 * 60_000);

    const cards = collectNotebookTapeCards(nb, { [key1]: mastered, [key2]: overdue });
    const stats = computeRecallDeckStats(cards, now);
    expect(stats.total).toBe(3);
    expect(stats.newCount).toBe(1);
    expect(stats.masteredCount).toBe(1);
    expect(stats.learningCount).toBe(1);
    expect(stats.due).toBe(2);

    const dueQueue = sortCardsForReview(cards, true, now);
    expect(dueQueue).toHaveLength(2);
    expect(dueQueue.map((c) => c.tapeId)).toContain('t-2');
    expect(dueQueue.map((c) => c.tapeId)).toContain('t-3');
  });

  it('persists reviews and resets progress per notebook', () => {
    const k1 = makeRecallCardKey('nb-1', 'p-1', 't-1');
    const kOther = makeRecallCardKey('nb-2', 'p-1', 't-1');
    recordCardReview(k1, 'good', 1000);
    recordCardReview(kOther, 'easy', 1000);

    const removed = resetNotebookRecallProgress('nb-1');
    expect(removed).toBe(1);
    expect(formatIntervalLabel(null, 'good', 1000, 'vi')).toBe('1 ngày');
    expect(formatIntervalLabel(null, 'again', 1000, 'en')).toBe('10m');
  });
});
