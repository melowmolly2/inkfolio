import { describe, expect, it } from 'vitest';
import type { Notebook, Page, Stroke } from '../../types/note';
import {
  computeNotebookPageHashes,
  computePageContentHash,
  diffNotebookPages,
  mergeNotebookPagesThreeWay,
  mergeTwoPagesCombine,
} from '../pageDelta';

function makeStroke(id: string, x = 10, y = 20): Stroke {
  return {
    id,
    tool: 'ballpoint',
    color: '#18181b',
    size: 3,
    opacity: 1,
    points: [
      { x, y, pressure: 0.5, tiltX: 0, tiltY: 0, t: 1 },
      { x: x + 20, y, pressure: 0.5, tiltX: 0, tiltY: 0, t: 2 },
    ],
    bbox: { minX: x, minY: y, maxX: x + 20, maxY: y },
  };
}

function makePage(id: string, strokes: Stroke[] = [], texts: string[] = []): Page {
  return {
    id,
    width: 794,
    height: 1123,
    template: 'ruled',
    lineSpacing: 32,
    strokes,
    textBlocks: texts.map((content, idx) => ({
      id: `tb-${id}-${idx}`,
      x: 20,
      y: 20 + idx * 40,
      width: 200,
      height: 50,
      content,
      fontSize: 14,
      color: '#18181b',
      bgColor: 'transparent',
    })),
    imageBlocks: [],
  };
}

function makeNb(id: string, pages: Page[], title = 'Delta NB'): Notebook {
  return {
    id,
    title,
    folderId: null,
    tags: [],
    coverColor: '#2563eb',
    defaultTemplate: 'ruled',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: 1000,
    updatedAt: 2000,
    pages,
  };
}

describe('pageDelta helpers', () => {
  it('memoizes immutable page hashes and detects content changes', () => {
    const p1 = makePage('p1', [makeStroke('s1')]);
    const h1 = computePageContentHash(p1);
    const h1Again = computePageContentHash(p1);
    expect(h1).toBe(h1Again);

    const p1Edited = makePage('p1', [makeStroke('s1'), makeStroke('s2')]);
    expect(computePageContentHash(p1Edited)).not.toBe(h1);
  });

  it('diffs notebooks across unchanged, modified, original-only, and incoming-only pages', () => {
    const p1 = makePage('p1', [makeStroke('s1')]);
    const p2Orig = makePage('p2', [makeStroke('s2')]);
    const p2Conf = makePage('p2', [makeStroke('s2'), makeStroke('s2b')]);
    const p3Orig = makePage('p3');
    const p4Conf = makePage('p4', [makeStroke('s4')]);

    const entries = diffNotebookPages(
      makeNb('nb-1', [p1, p2Orig, p3Orig]),
      makeNb('nb-conflict-1', [p1, p2Conf, p4Conf])
    );
    expect(entries.map((e) => [e.pageId, e.status])).toEqual([
      ['p1', 'unchanged'],
      ['p2', 'modified'],
      ['p3', 'only-original'],
      ['p4', 'only-incoming'],
    ]);
  });

  it('combines two modified pages without dropping distinct strokes or diverging text', () => {
    const orig = makePage('p1', [makeStroke('s1')], ['Original note']);
    const inc = makePage('p1', [makeStroke('s1'), makeStroke('s2')], ['Conflicting note']);

    const combined = mergeTwoPagesCombine(orig, inc);
    expect(combined.strokes.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(combined.textBlocks).toHaveLength(2);
    expect(combined.textBlocks.map((t) => t.content)).toContain('Original note');
    expect(combined.textBlocks.map((t) => t.content)).toContain('Conflicting note');
  });

  it('auto-merges disjoint page edits and flags same-page conflicts in 3-way merge', () => {
    const base = makeNb('nb-1', [makePage('p1'), makePage('p2')]);
    const baseHashes = computeNotebookPageHashes(base);

    const localDisjoint = makeNb('nb-1', [makePage('p1', [makeStroke('l1')]), makePage('p2')]);
    const remoteDisjoint = makeNb('nb-1', [makePage('p1'), makePage('p2', [makeStroke('r2')])]);

    const okMerge = mergeNotebookPagesThreeWay(localDisjoint, remoteDisjoint, baseHashes);
    expect(okMerge.canAutoMerge).toBe(true);
    expect(okMerge.autoMergedPages).toBe(2);
    expect(okMerge.conflictingPageIds).toEqual([]);
    expect(okMerge.merged.pages[0].strokes.map((s) => s.id)).toEqual(['l1']);
    expect(okMerge.merged.pages[1].strokes.map((s) => s.id)).toEqual(['r2']);

    const localConflict = makeNb('nb-1', [makePage('p1', [makeStroke('l1')]), makePage('p2')]);
    const remoteConflict = makeNb('nb-1', [makePage('p1', [makeStroke('r1')]), makePage('p2')]);

    const badMerge = mergeNotebookPagesThreeWay(localConflict, remoteConflict, baseHashes);
    expect(badMerge.canAutoMerge).toBe(false);
    expect(badMerge.conflictingPageIds).toEqual(['p1']);
  });
});
