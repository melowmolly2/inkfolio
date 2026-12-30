import { describe, expect, it } from 'vitest';
import type { Notebook, Page, Stroke } from '../../types/note';
import {
  computeNotebookMetadataHash,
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

  it('detects smartDarkInvert toggles and pdfClip region edits in computePageContentHash', () => {
    const baseClip = {
      pageIndex: 1,
      sourcePageWidth: 794,
      sourcePageHeight: 1123,
      x: 40,
      y: 60,
      width: 300,
      height: 180,
    };
    const basePage: Page = {
      ...makePage('p-clip'),
      imageBlocks: [
        {
          id: 'ib-1',
          assetId: 'pdf-asset-1',
          x: 48,
          y: 56,
          width: 300,
          height: 180,
          smartDarkInvert: true,
          pdfClip: baseClip,
        },
      ],
    };
    const baseHash = computePageContentHash(basePage);

    const toggledDark: Page = {
      ...basePage,
      imageBlocks: [{ ...basePage.imageBlocks[0], smartDarkInvert: false }],
    };
    expect(computePageContentHash(toggledDark)).not.toBe(baseHash);

    const movedClipPage: Page = {
      ...basePage,
      imageBlocks: [
        {
          ...basePage.imageBlocks[0],
          pdfClip: { ...baseClip, pageIndex: 2 },
        },
      ],
    };
    expect(computePageContentHash(movedClipPage)).not.toBe(baseHash);

    const resizedClip: Page = {
      ...basePage,
      imageBlocks: [
        {
          ...basePage.imageBlocks[0],
          pdfClip: { ...baseClip, x: 52, width: 280 },
        },
      ],
    };
    expect(computePageContentHash(resizedClip)).not.toBe(baseHash);
  });

  it('tracks defaultTemplate/defaultLineSpacing in metadata hash and 3-way merge', () => {
    const base = makeNb('nb-meta', [makePage('p1')]);
    const hBase = computeNotebookMetadataHash(base);

    const local = { ...base, defaultTemplate: 'hanzi' as const, defaultLineSpacing: 46 };
    expect(computeNotebookMetadataHash(local)).not.toBe(hBase);

    const baseHashes = computeNotebookPageHashes(base);
    const res = mergeNotebookPagesThreeWay(local, base, baseHashes, hBase);
    expect(res.canAutoMerge).toBe(true);
    expect(res.metaConflict).toBe(false);
    expect(res.merged.defaultTemplate).toBe('hanzi');
    expect(res.merged.defaultLineSpacing).toBe(46);
  });

  it('flags conflict instead of silently resurrecting when both sides delete all pages', () => {
    const base = makeNb('nb-del', [makePage('p1'), makePage('p2')]);
    const baseHashes = computeNotebookPageHashes(base);

    const localDeletedP1 = makeNb('nb-del', [makePage('p2')]);
    const remoteDeletedP2 = makeNb('nb-del', [makePage('p1')]);

    const res = mergeNotebookPagesThreeWay(localDeletedP1, remoteDeletedP2, baseHashes);
    expect(res.canAutoMerge).toBe(false);
    expect(res.conflictingPageIds.length).toBeGreaterThan(0);
  });

  it('includes ocrText and ocrFingerprint in computePageContentHash and diffNotebookPages', () => {
    const pBase = makePage('p-ocr', [makeStroke('s1')]);
    const hBase = computePageContentHash(pBase);

    const pWithOcr: Page = { ...pBase, ocrText: 'Pythagorean theorem', ocrFingerprint: 'fp-1' };
    const hWithOcr = computePageContentHash(pWithOcr);
    expect(hWithOcr).not.toBe(hBase);

    const pWithNewFp: Page = { ...pWithOcr, ocrFingerprint: 'fp-2' };
    expect(computePageContentHash(pWithNewFp)).not.toBe(hWithOcr);

    const diff = diffNotebookPages(makeNb('nb-ocr', [pBase]), makeNb('nb-ocr', [pWithOcr]));
    expect(diff[0].status).toBe('modified');
  });

  it('preserves single-sided page reordering and flags conflicting reorders in 3-way merge', () => {
    const base = makeNb('nb-ord', [makePage('p1'), makePage('p2'), makePage('p3')]);
    const baseHashes = computeNotebookPageHashes(base);
    const baseOrder = base.pages.map((p) => p.id);

    // Local edits p1 (keeps order); remote reorders [p2, p3, p1]
    const localEdit = makeNb('nb-ord', [makePage('p1', [makeStroke('l1')]), makePage('p2'), makePage('p3')]);
    const remoteReorder = makeNb('nb-ord', [makePage('p2'), makePage('p3'), makePage('p1')]);
    const resRemoteOrd = mergeNotebookPagesThreeWay(localEdit, remoteReorder, baseHashes, undefined, baseOrder);
    expect(resRemoteOrd.canAutoMerge).toBe(true);
    expect(resRemoteOrd.orderConflict).toBe(false);
    expect(resRemoteOrd.merged.pages.map((p) => p.id)).toEqual(['p2', 'p3', 'p1']);
    expect(resRemoteOrd.merged.pages[2].strokes.map((s) => s.id)).toEqual(['l1']);

    // Both sides reorder differently -> conflict!
    const localReorder = makeNb('nb-ord', [makePage('p3'), makePage('p1'), makePage('p2')]);
    const resConflict = mergeNotebookPagesThreeWay(localReorder, remoteReorder, baseHashes, undefined, baseOrder);
    expect(resConflict.canAutoMerge).toBe(false);
    expect(resConflict.orderConflict).toBe(true);
  });
});
