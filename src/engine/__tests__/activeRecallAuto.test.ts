import { describe, expect, it } from 'vitest';
import {
  collectNotebookNoteCards,
  extractFlashcardsFromMarkdown,
  sortCardsForReview,
} from '../activeRecall';
import type { Notebook } from '../../types/note';

describe('activeRecall auto markdown flashcards', () => {
  it('extracts Q/A, double-colon definitions, bold bullets, callouts, and heading sections', () => {
    const md = [
      'Q: What is the derivative of sin(x)?',
      'A: cos(x)',
      '',
      'Eigenvalue :: Scalar λ such that Av = λv',
      '- **Bayes Theorem**: P(A|B) = P(B|A)P(A)/P(B)',
      '',
      '> [!tip] Cauchy-Schwarz',
      '> |<u, v>| <= ||u|| ||v||',
      '',
      '## Euler Identity',
      'e^(iπ) + 1 = 0 links five fundamental constants.',
    ].join('\n');

    const cards = extractFlashcardsFromMarkdown(md);
    expect(cards).toHaveLength(5);
    expect(cards[0]).toMatchObject({
      sourceKind: 'qa',
      question: 'What is the derivative of sin(x)?',
      answer: 'cos(x)',
    });
    expect(cards[1]).toMatchObject({
      sourceKind: 'definition',
      question: 'Eigenvalue',
      answer: 'Scalar λ such that Av = λv',
    });
    expect(cards[2]).toMatchObject({
      sourceKind: 'definition',
      question: 'Bayes Theorem',
      answer: 'P(A|B) = P(B|A)P(A)/P(B)',
    });
    expect(cards[3]).toMatchObject({
      sourceKind: 'callout',
      question: 'Cauchy-Schwarz',
      answer: '|<u, v>| <= ||u|| ||v||',
    });
    expect(cards[4]).toMatchObject({
      sourceKind: 'heading',
      question: 'Euler Identity',
    });
  });

  it('collects note cards across notebook pages and sorts cleanly', () => {
    const nb: Notebook = {
      id: 'nb-1',
      title: 'Math',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'ruled',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1,
      updatedAt: 1,
      pages: [
        {
          id: 'p1',
          width: 794,
          height: 1123,
          template: 'ruled',
          lineSpacing: 28,
          strokes: [],
          imageBlocks: [],
          textBlocks: [
            {
              id: 'tb1',
              x: 40,
              y: 120,
              width: 300,
              height: 100,
              content: 'Hỏi: Đạo hàm của e^x?\nĐáp: e^x',
              fontSize: 15,
              color: '#18181b',
              bgColor: 'transparent',
            },
          ],
        },
      ],
    };

    const noteCards = collectNotebookNoteCards(nb, {});
    expect(noteCards).toHaveLength(1);
    expect(noteCards[0].kind).toBe('note');
    expect(noteCards[0].cardKey).toBe('nb-1:md:p1:tb1:0');
    expect(sortCardsForReview(noteCards, true)).toHaveLength(1);
  });
});
