import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetRecord, Folder, Notebook, Stroke } from '../../types/note';

const memStore = vi.hoisted(() => ({
  notebooks: new Map<string, Notebook>(),
  folders: new Map<string, Folder>(),
  assets: new Map<string, AssetRecord>(),
  meta: new Map<string, unknown>(),
}));

function createWindowStub() {
  return {
    innerWidth: 1280,
    setTimeout: (...args: Parameters<typeof globalThis.setTimeout>) =>
      globalThis.setTimeout(...args),
    clearTimeout: (...args: Parameters<typeof globalThis.clearTimeout>) =>
      globalThis.clearTimeout(...args),
  };
}

vi.stubGlobal('window', createWindowStub());

vi.mock('../../storage/db', () => ({
  getAllNotebooks: vi.fn(async () => Array.from(memStore.notebooks.values())),
  saveNotebook: vi.fn(async (nb: Notebook) => {
    memStore.notebooks.set(nb.id, structuredClone(nb));
  }),
  deleteNotebookFromDB: vi.fn(async (id: string) => {
    memStore.notebooks.delete(id);
  }),
  getAllFolders: vi.fn(async () => Array.from(memStore.folders.values())),
  saveFolder: vi.fn(async (f: Folder) => {
    memStore.folders.set(f.id, structuredClone(f));
  }),
  deleteFolderFromDB: vi.fn(async (id: string) => {
    memStore.folders.delete(id);
  }),
  saveAsset: vi.fn(async (a: AssetRecord) => {
    memStore.assets.set(a.id, a);
  }),
  getAsset: vi.fn(async (id: string) => memStore.assets.get(id)),
  deleteAssetsBatch: vi.fn(async (ids: string[]) => {
    for (const id of ids) memStore.assets.delete(id);
  }),
  pruneOrphanAssets: vi.fn(async () => 0),
  getMeta: vi.fn(async (key: string) => memStore.meta.get(key)),
  setMeta: vi.fn(async (key: string, val: unknown) => {
    memStore.meta.set(key, val);
  }),
}));

vi.mock('../../storage/localSync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../storage/localSync')>();
  return {
    ...actual,
    getLocalServerSyncStatus: vi.fn(async () => ({ available: false, syncDir: null })),
    importNotebookBackupJSON: vi.fn(),
    importNotebooksFromFolder: vi.fn(async () => []),
    importNotebooksViaLocalServer: vi.fn(async () => []),
    isDirectoryPickerSupported: vi.fn(() => false),
    pickFolderViaLocalServer: vi.fn(),
    pickSyncFolder: vi.fn(),
    syncNotebookToFolder: vi.fn(),
    syncNotebookViaLocalServer: vi.fn(),
  };
});

vi.mock('../../engine/pdfImport', () => ({
  importPdfFile: vi.fn(),
}));

vi.mock('../../engine/formats/msJournalInk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../engine/formats/msJournalInk')>();
  return {
    ...actual,
    importMsJournalInkFromTauriPath: vi.fn(),
  };
});

vi.mock('../../engine/imageRender', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../engine/imageRender')>();
  return {
    ...actual,
    compressImageBlobToWebp: vi.fn(actual.compressImageBlobToWebp),
  };
});

import { buildFolderTreeOptions, getDescendantFolderIds } from '../../engine/folders';
import { importMsJournalInkFromTauriPath } from '../../engine/formats/msJournalInk';
import { compressImageBlobToWebp } from '../../engine/imageRender';
import { importPdfFile } from '../../engine/pdfImport';
import {
  clearNotebookTombstone,
  importNotebooksFromFolder,
  importNotebooksViaLocalServer,
  isDirectoryPickerSupported,
  loadLocalTombstones,
  pickFolderViaLocalServer,
  pickSyncFolder,
  recordNotebookTombstone,
  syncNotebookToFolder,
  syncNotebookViaLocalServer,
} from '../../storage/localSync';
import { deleteNotebookFromDB, saveNotebook } from '../../storage/db';
import {
  cancelPendingNotebookSave,
  scheduleNotebookSave,
} from '../saveScheduler';
import { computeUnionBBox } from '../storeHelpers';
import { fitImageDimensions, flushPendingNotebookSaves, useAppStore } from '../useAppStore';

const INITIAL_STORE_DATA = (() => {
  const s = useAppStore.getState();
  const snapshot: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(s)) {
    if (typeof value !== 'function') {
      snapshot[key] = value;
    }
  }
  return snapshot;
})();

function makeStroke(id: string, x1 = 100, y1 = 100, x2 = 160, y2 = 100): Stroke {
  return {
    id,
    tool: 'ballpoint',
    color: '#18181b',
    size: 3,
    opacity: 1,
    points: [
      { x: x1, y: y1, pressure: 0.5, tiltX: 0, tiltY: 0, t: 10 },
      { x: x2, y: y2, pressure: 0.5, tiltX: 0, tiltY: 0, t: 20 },
    ],
    bbox: {
      minX: Math.min(x1, x2) - 8,
      minY: Math.min(y1, y2) - 8,
      maxX: Math.max(x1, x2) + 8,
      maxY: Math.max(y1, y2) + 8,
    },
  };
}

describe('useAppStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', createWindowStub());
    vi.clearAllMocks();
    memStore.notebooks.clear();
    memStore.folders.clear();
    memStore.assets.clear();
    memStore.meta.clear();

    useAppStore.setState({
      ...structuredClone(INITIAL_STORE_DATA),
      initialized: true,
      penPresets: [
        { id: 'preset-black', name: 'Mực đen', tool: 'ballpoint', color: '#18181b', size: 3.2, opacity: 1 },
      ],
    });
  });

  afterEach(async () => {
    useAppStore.getState().dismissToast();
    for (const nb of useAppStore.getState().notebooks) {
      cancelPendingNotebookSave(nb.id);
    }
    vi.runOnlyPendingTimers();
    await Promise.resolve();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('handles CRUD for Folders and Notebooks including tags, star, move, and delete', () => {
    const store = useAppStore.getState();

    store.createFolder('Toán học', '#2563eb');
    expect(useAppStore.getState().folders).toHaveLength(1);
    const folderId = useAppStore.getState().folders[0].id;

    store.renameFolder(folderId, 'Đại số tuyến tính');
    expect(useAppStore.getState().folders[0].name).toBe('Đại số tuyến tính');

    store.createNotebook({
      title: 'Chương 1',
      folderId,
      coverColor: '#1e3a8a',
      template: 'ruled',
      pageSize: 'a4',
    });

    let nb = useAppStore.getState().notebooks[0];
    expect(nb.title).toBe('Chương 1');
    expect(nb.folderId).toBe(folderId);
    expect(useAppStore.getState().activeNotebookId).toBe(nb.id);

    store.renameNotebook(nb.id, 'Chương 1 - Ma trận');
    store.toggleStarNotebook(nb.id);
    store.addTagToNotebook(nb.id, '#giải-tích');
    store.addTagToNotebook(nb.id, 'giải-tích'); // duplicate tag ignored
    store.addTagToNotebook(nb.id, 'ôn-thi');

    nb = useAppStore.getState().notebooks[0];
    expect(nb.title).toBe('Chương 1 - Ma trận');
    expect(nb.starred).toBe(true);
    expect(nb.tags).toEqual(['giải-tích', 'ôn-thi']);

    store.removeTagFromNotebook(nb.id, 'ôn-thi');
    expect(useAppStore.getState().notebooks[0].tags).toEqual(['giải-tích']);

    // Move out of folder and delete folder clears folderId on member notebooks
    store.moveNotebookToFolder(nb.id, null);
    expect(useAppStore.getState().notebooks[0].folderId).toBeNull();
    store.moveNotebookToFolder(nb.id, folderId);
    store.deleteFolder(folderId);
    expect(useAppStore.getState().folders).toHaveLength(0);
    expect(useAppStore.getState().notebooks[0].folderId).toBeNull();

    // Delete notebook updates activeNotebookId
    store.deleteNotebook(nb.id);
    expect(useAppStore.getState().notebooks).toHaveLength(0);
    expect(useAppStore.getState().activeNotebookId).toBeNull();
  });

  it('supports multi-level nested folders, cycle prevention, and safe re-parenting on delete', () => {
    const store = useAppStore.getState();

    store.createFolder('Học kỳ 1', '#2563eb');
    const rootId = useAppStore.getState().folders[0].id;

    store.createFolder('Giải tích', '#16a34a', rootId);
    const midId = useAppStore.getState().folders[1].id;

    store.createFolder('Chương 1', '#d97706', midId);
    const leafId = useAppStore.getState().folders[2].id;

    const tree = buildFolderTreeOptions(useAppStore.getState().folders);
    expect(tree.map((t) => ({ name: t.folder.name, depth: t.depth, path: t.pathLabel }))).toEqual([
      { name: 'Học kỳ 1', depth: 0, path: 'Học kỳ 1' },
      { name: 'Giải tích', depth: 1, path: 'Học kỳ 1 / Giải tích' },
      { name: 'Chương 1', depth: 2, path: 'Học kỳ 1 / Giải tích / Chương 1' },
    ]);

    const descendants = getDescendantFolderIds(rootId, useAppStore.getState().folders);
    expect(Array.from(descendants).sort()).toEqual([rootId, midId, leafId].sort());

    // Cycle prevention: moving root into its own descendant must be ignored
    store.moveFolder(rootId, leafId);
    expect(useAppStore.getState().folders.find((f) => f.id === rootId)?.parentId).toBeNull();

    // Moving leaf directly to root works
    store.moveFolder(leafId, null);
    expect(useAppStore.getState().folders.find((f) => f.id === leafId)?.parentId).toBeNull();

    // Move leaf back under mid, put a notebook in mid, then delete mid -> leaf & notebook promote to rootId
    store.moveFolder(leafId, midId);
    store.createNotebook({
      title: 'Đề cương giữa kỳ',
      folderId: midId,
      coverColor: '#2563eb',
      template: 'grid',
      pageSize: 'a4',
    });
    const nbId = useAppStore.getState().notebooks[0].id;

    store.deleteFolder(midId);
    expect(useAppStore.getState().folders.find((f) => f.id === midId)).toBeUndefined();
    expect(useAppStore.getState().folders.find((f) => f.id === leafId)?.parentId).toBe(rootId);
    expect(useAppStore.getState().notebooks.find((n) => n.id === nbId)?.folderId).toBe(rootId);
  });

  it('fitImageDimensions preserves exact crop aspect ratio for thin horizontal, tall vertical, and normal images', () => {
    // Thin 1-line equation crop (600x40 -> 360x24, never stretched to 60px tall)
    expect(fitImageDimensions(600, 40)).toEqual({ w: 360, h: 24 });
    // Small crop stays 1:1
    expect(fitImageDimensions(200, 30)).toEqual({ w: 200, h: 30 });
    // Tall vertical crop scales down to maxH=480 proportionally (200x1600 -> 60x480)
    expect(fitImageDimensions(200, 1600)).toEqual({ w: 60, h: 480 });
    // Standard 4:3 photo
    expect(fitImageDimensions(1200, 900)).toEqual({ w: 360, h: 270 });
  });

  it('handles page operations: add, autoAppend, duplicate, delete, bookmark, reorder, template & spacing', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Pages Test',
      folderId: null,
      coverColor: '#0f172a',
      template: 'ruled',
      pageSize: 'a4',
    });

    const firstPageId = useAppStore.getState().activePageId!;

    // Last page is empty -> autoAppendLastPage should NOT append
    store.autoAppendLastPage();
    expect(useAppStore.getState().notebooks[0].pages).toHaveLength(1);

    // Draw a stroke on last page -> autoAppendLastPage appends 2nd page
    store.addStroke(firstPageId, makeStroke('s1'));
    store.autoAppendLastPage();
    expect(useAppStore.getState().notebooks[0].pages).toHaveLength(2);

    // addPage & duplicatePage
    const thirdId = store.addPage(firstPageId, 'grid')!;
    expect(useAppStore.getState().notebooks[0].pages).toHaveLength(3);
    store.duplicatePage(firstPageId);
    const pagesAfterDup = useAppStore.getState().notebooks[0].pages;
    expect(pagesAfterDup).toHaveLength(4);
    // Cloned page has independent strokes array (no shared ref)
    expect(pagesAfterDup[1].strokes).not.toBe(pagesAfterDup[0].strokes);
    expect(pagesAfterDup[1].strokes[0].id).toBe('s1');

    // Bookmark, reorder, template & spacing
    store.togglePageBookmark(thirdId);
    expect(useAppStore.getState().notebooks[0].pages.find((p) => p.id === thirdId)?.bookmarked).toBe(true);

    store.reorderPage(thirdId, 0);
    expect(useAppStore.getState().notebooks[0].pages[0].id).toBe(thirdId);

    store.setPageTemplate(thirdId, 'cornell');
    store.setPageLineSpacing(thirdId, 36);
    const updatedThird = useAppStore.getState().notebooks[0].pages[0];
    expect(updatedThird.template).toBe('cornell');
    expect(updatedThird.lineSpacing).toBe(36);

    // Cannot delete down below 1 page
    const allIds = useAppStore.getState().notebooks[0].pages.map((p) => p.id);
    for (const id of allIds) {
      store.deletePage(id);
    }
    expect(useAppStore.getState().notebooks[0].pages).toHaveLength(1);
  });

  it('maintains per-notebook undo/redo history, clears redo on new edit, and keeps structural independence', () => {
    const store = useAppStore.getState();

    store.createNotebook({
      title: 'Notebook A',
      folderId: null,
      coverColor: '#111827',
      template: 'blank',
      pageSize: 'a4',
    });
    const nbA = useAppStore.getState().activeNotebookId!;
    const pageA = useAppStore.getState().activePageId!;

    store.createNotebook({
      title: 'Notebook B',
      folderId: null,
      coverColor: '#1e293b',
      template: 'blank',
      pageSize: 'a4',
    });
    const nbB = useAppStore.getState().activeNotebookId!;
    const pageB = useAppStore.getState().activePageId!;

    // Edit Notebook B
    store.addStroke(pageB, makeStroke('b1'));
    store.addStroke(pageB, makeStroke('b2'));

    // Switch to Notebook A and edit it
    store.selectNotebook(nbA);
    store.addStroke(pageA, makeStroke('a1'));
    store.addStroke(pageA, makeStroke('a2'));

    expect(useAppStore.getState().notebooks.find((n) => n.id === nbA)?.pages[0].strokes).toHaveLength(2);
    expect(useAppStore.getState().notebooks.find((n) => n.id === nbB)?.pages[0].strokes).toHaveLength(2);

    // Undo in A does not affect B
    store.undo();
    expect(useAppStore.getState().notebooks.find((n) => n.id === nbA)?.pages[0].strokes).toHaveLength(1);
    expect(useAppStore.getState().notebooks.find((n) => n.id === nbB)?.pages[0].strokes).toHaveLength(2);

    // Redo restores a2
    store.redo();
    expect(useAppStore.getState().notebooks.find((n) => n.id === nbA)?.pages[0].strokes).toHaveLength(2);

    // Undo then new stroke clears redo stack
    store.undo();
    expect(useAppStore.getState().historyByNotebook[nbA].future).toHaveLength(1);
    store.addStroke(pageA, makeStroke('a3'));
    expect(useAppStore.getState().historyByNotebook[nbA].future).toHaveLength(0);

    // Switching back to B retains B's independent undo stack
    store.selectNotebook(nbB);
    store.undo();
    expect(useAppStore.getState().notebooks.find((n) => n.id === nbB)?.pages[0].strokes.map((s) => s.id)).toEqual([
      'b1',
    ]);

    // Structural independence: snapshot in past was not mutated when b2 was added/moved
    const bPastFirst = useAppStore.getState().historyByNotebook[nbB].past[0];
    expect(bPastFirst[0].strokes).toHaveLength(0);
  });

  it('handles selection copy, paste, duplicate, and delete', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Selection Test',
      folderId: null,
      coverColor: '#1e3a8a',
      template: 'blank',
      pageSize: 'a4',
    });
    const pageId = useAppStore.getState().activePageId!;
    const s1 = makeStroke('s1', 50, 50, 100, 50);
    store.addStroke(pageId, s1);
    const t1Id = store.addTextBlock(pageId, {
      x: 50,
      y: 80,
      width: 150,
      height: 60,
      content: 'Hello',
      fontSize: 16,
      color: '#18181b',
      bgColor: 'transparent',
    });

    store.setSelection({
      pageId,
      strokeIds: ['s1'],
      textIds: [t1Id],
      imageIds: [],
      bbox: { minX: 42, minY: 42, maxX: 200, maxY: 140 },
    });

    store.copySelection();
    expect(useAppStore.getState().clipboard?.strokes).toHaveLength(1);
    expect(useAppStore.getState().clipboard?.textBlocks).toHaveLength(1);
    expect(useAppStore.getState().clipboard?.copiedAt).toBeGreaterThan(0);

    store.pasteClipboard(pageId);
    let page = useAppStore.getState().notebooks[0].pages[0];
    expect(page.strokes).toHaveLength(2);
    expect(page.textBlocks).toHaveLength(2);

    store.duplicateSelection();
    page = useAppStore.getState().notebooks[0].pages[0];
    expect(page.strokes).toHaveLength(3);
    expect(page.textBlocks).toHaveLength(3);

    store.deleteSelection();
    page = useAppStore.getState().notebooks[0].pages[0];
    expect(page.strokes).toHaveLength(2);
    expect(page.textBlocks).toHaveLength(2);
    expect(useAppStore.getState().selection).toBeNull();
  });

  it('saves, applies, and deletes pen presets', () => {
    const store = useAppStore.getState();
    store.setActiveTool('fountain');
    store.updateToolConfig('fountain', { color: '#7c3aed', size: 5.5, opacity: 0.9 });
    store.saveCurrentAsPreset('Tím ghi chú');

    const presets = useAppStore.getState().penPresets;
    const added = presets.find((p) => p.name === 'Tím ghi chú');
    expect(added).toBeDefined();

    store.setActiveTool('ballpoint');
    store.applyPenPreset(added!.id);
    expect(useAppStore.getState().activeTool).toBe('fountain');
    expect(useAppStore.getState().toolConfigs.fountain.color).toBe('#7c3aed');

    store.deletePenPreset(added!.id);
    expect(useAppStore.getState().penPresets.find((p) => p.id === added!.id)).toBeUndefined();
  });

  it('supports image selection/copy, anchored paste at cursor, addSpaceAt, and clearPage', async () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Journal Menu Features',
      folderId: null,
      coverColor: '#1e3a8a',
      template: 'ruled',
      pageSize: 'a4',
    });
    const pageId = useAppStore.getState().activePageId!;

    // Seed an image block, top stroke, and bottom stroke directly onto the page
    useAppStore.setState((s) => ({
      notebooks: s.notebooks.map((nb) => ({
        ...nb,
        pages: nb.pages.map((p) =>
          p.id === pageId
            ? {
                ...p,
                strokes: [makeStroke('top', 50, 80, 120, 80), makeStroke('bottom', 50, 300, 120, 300)],
                imageBlocks: [{ id: 'ib-1', assetId: 'asset-img-1', x: 60, y: 120, width: 100, height: 80 }],
              }
            : p
        ),
      })),
    }));

    // Select & copy image block, then paste at exact cursor coordinates (320, 400)
    store.selectImageBlock(pageId, 'ib-1');
    expect(useAppStore.getState().selection?.imageIds).toEqual(['ib-1']);

    await store.copyImageBlock(pageId, 'ib-1');
    expect(useAppStore.getState().clipboard?.imageBlocks).toHaveLength(1);

    store.pasteClipboard(pageId, { x: 320, y: 400 });
    let page = useAppStore.getState().notebooks[0].pages[0];
    expect(page.imageBlocks).toHaveLength(2);
    expect(page.imageBlocks[1].x).toBe(320);
    expect(page.imageBlocks[1].y).toBe(400);

    // Add Space at y=200 shifts bottom items down by 120px while leaving top items unchanged
    store.addSpaceAt(pageId, 200, 120);
    page = useAppStore.getState().notebooks[0].pages[0];
    expect(page.strokes.find((st) => st.id === 'top')?.bbox.minY).toBe(72);
    expect(page.strokes.find((st) => st.id === 'bottom')?.bbox.minY).toBe(412);
    expect(page.imageBlocks[1].y).toBe(520);

    // Clear page wipes items and supports Undo
    store.clearPage(pageId);
    page = useAppStore.getState().notebooks[0].pages[0];
    expect(page.strokes).toHaveLength(0);
    expect(page.imageBlocks).toHaveLength(0);

    store.undo();
    page = useAppStore.getState().notebooks[0].pages[0];
    expect(page.strokes).toHaveLength(2);
    expect(page.imageBlocks).toHaveLength(2);
  });

  it('supports pulling space up with negative deltaY, targetIds, and splitPageAt with single-step Undo', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Split & AddSpace Test',
      folderId: null,
      coverColor: '#0f172a',
      template: 'ruled',
      pageSize: 'a4',
    });
    const pageId = useAppStore.getState().activePageId!;

    useAppStore.setState((s) => ({
      notebooks: s.notebooks.map((nb) => ({
        ...nb,
        pages: nb.pages.map((p) =>
          p.id === pageId
            ? {
                ...p,
                strokes: [
                  makeStroke('upper', 40, 100, 140, 100),
                  makeStroke('lower', 40, 500, 140, 500),
                ],
                textBlocks: [
                  {
                    id: 'tb-lower',
                    x: 40,
                    y: 540,
                    width: 200,
                    height: 60,
                    content: 'Bottom text',
                    fontSize: 15,
                    color: '#18181b',
                    bgColor: 'transparent',
                  },
                ],
                imageBlocks: [
                  { id: 'ib-lower', assetId: 'img-a', x: 40, y: 630, width: 100, height: 80 },
                ],
              }
            : p
        ),
      })),
    }));

    // Negative addSpaceAt pulls lower items up, without crossing into upper items if targetIds is set
    store.addSpaceAt(pageId, 400, -80, {
      recordHistory: true,
      silent: true,
      targetIds: {
        strokeIds: new Set(['lower']),
        textIds: new Set(['tb-lower']),
        imageIds: new Set(['ib-lower']),
      },
    });
    let page1 = useAppStore.getState().notebooks[0].pages[0];
    expect(page1.strokes.find((s) => s.id === 'upper')?.bbox.minY).toBe(92);
    expect(page1.strokes.find((s) => s.id === 'lower')?.bbox.minY).toBe(412); // shifted -80 from 492
    expect(page1.textBlocks[0].y).toBe(460); // shifted -80 from 540

    // Split page at y=300: upper stays on Page 1, lower moves to top (y=48) of Page 2
    const newPageId = store.splitPageAt(pageId, 300);
    expect(newPageId).toBeTruthy();

    const pagesAfterSplit = useAppStore.getState().notebooks[0].pages;
    expect(pagesAfterSplit).toHaveLength(2);
    page1 = pagesAfterSplit[0];
    const page2 = pagesAfterSplit[1];
    expect(page2.id).toBe(newPageId);

    expect(page1.strokes.map((s) => s.id)).toEqual(['upper']);
    expect(page1.textBlocks).toHaveLength(0);
    expect(page1.imageBlocks).toHaveLength(0);

    // minMovedY on page1 was lower.bbox.minY = 412, so shiftUp = 412 - 48 = 364
    expect(page2.strokes.map((s) => s.id)).toEqual(['lower']);
    expect(page2.strokes[0].bbox.minY).toBe(48);
    expect(page2.textBlocks[0].y).toBe(460 - 364); // preserved relative spacing (96)
    expect(page2.imageBlocks[0].y).toBe(630 - 80 - 364); // preserved relative spacing (186)

    // Undo merges back into 1 page cleanly
    store.undo();
    const pagesAfterUndo = useAppStore.getState().notebooks[0].pages;
    expect(pagesAfterUndo).toHaveLength(1);
    expect(pagesAfterUndo[0].strokes).toHaveLength(2);
    expect(pagesAfterUndo[0].textBlocks).toHaveLength(1);
    expect(pagesAfterUndo[0].imageBlocks).toHaveLength(1);
  });

  it('supports addPageBefore and toggleInstantLasso persistence', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Journal Page & Gesture Meta',
      folderId: null,
      coverColor: '#1e3a8a',
      template: 'ruled',
      pageSize: 'a4',
    });
    const firstId = useAppStore.getState().activePageId!;
    const aboveId = store.addPageBefore(firstId);
    expect(aboveId).toBeTruthy();
    const pages = useAppStore.getState().notebooks[0].pages;
    expect(pages).toHaveLength(2);
    expect(pages[0].id).toBe(aboveId);
    expect(pages[1].id).toBe(firstId);

    expect(useAppStore.getState().instantLassoEnabled).toBe(true);
    store.toggleInstantLasso();
    expect(useAppStore.getState().instantLassoEnabled).toBe(false);
    expect(memStore.meta.get('instantLassoEnabled')).toBe(false);
  });

  it('persists and restores activeTool, toolConfigs, and eraserMode across init()', async () => {
    const store = useAppStore.getState();

    store.setActiveTool('fountain');
    store.updateToolConfig('fountain', { color: '#dc2626', size: 6.5, opacity: 0.95 });
    store.updateToolConfig('highlighter', { color: '#f9a8d4', size: 16 });
    store.setEraserMode('partial');

    // Temporary pan (e.g. holding Space) must NOT overwrite persisted activeTool
    store.setActiveTool('pan');
    expect(memStore.meta.get('activeTool')).toBe('fountain');
    expect(memStore.meta.get('eraserMode')).toBe('partial');

    // Apply preset also persists both activeTool and toolConfigs
    useAppStore.setState({
      penPresets: [
        { id: 'p-green', name: 'Bút xanh lá', tool: 'pencil', color: '#15803d', size: 4, opacity: 0.85 },
      ],
    });
    store.applyPenPreset('p-green');
    expect(memStore.meta.get('activeTool')).toBe('pencil');

    // Simulate app restart with defaults and re-run init()
    useAppStore.setState({
      initialized: false,
      activeTool: 'ballpoint',
      eraserMode: 'stroke',
      toolConfigs: {
        ballpoint: { color: '#18181b', size: 3.2, opacity: 1 },
        fountain: { color: '#2563eb', size: 4.8, opacity: 1 },
        pencil: { color: '#18181b', size: 3.5, opacity: 0.9 },
        highlighter: { color: '#fde047', size: 10, opacity: 0.42 },
      },
    });

    await useAppStore.getState().init();

    const restored = useAppStore.getState();
    expect(restored.activeTool).toBe('pencil');
    expect(restored.eraserMode).toBe('partial');
    expect(restored.toolConfigs.fountain).toEqual({ color: '#dc2626', size: 6.5, opacity: 0.95 });
    expect(restored.toolConfigs.highlighter).toEqual({ color: '#f9a8d4', size: 16, opacity: 0.42 });
    expect(restored.toolConfigs.pencil).toEqual({ color: '#15803d', size: 4, opacity: 0.85 });
  });

  it('manages multi-tabs, split view, OCR index text, and WebDAV notebook merging', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Giải tích 1',
      folderId: null,
      coverColor: '#2563eb',
      template: 'grid',
      pageSize: 'a4',
    });
    const nb1 = useAppStore.getState().activeNotebookId!;
    const p1 = useAppStore.getState().activePageId!;

    store.createNotebook({
      title: 'Đề cương PDF',
      folderId: null,
      coverColor: '#16a34a',
      template: 'blank',
      pageSize: 'a4',
    });
    const nb2 = useAppStore.getState().activeNotebookId!;

    expect(useAppStore.getState().openTabIds).toContain(nb1);
    expect(useAppStore.getState().openTabIds).toContain(nb2);

    // Split view & ratio clamping
    store.openInSplitView(nb1);
    store.setSplitRatio(0.95);
    expect(useAppStore.getState().splitRatio).toBe(0.7);
    store.setSplitRatio(0.05);
    expect(useAppStore.getState().splitRatio).toBe(0.25);

    // Swap left <-> right
    store.swapSplitView();
    expect(useAppStore.getState().activeNotebookId).toBe(nb1);
    expect(useAppStore.getState().splitNotebookId).toBe(nb2);

    // OCR index text saved on page
    store.setPageOcrText(p1, 'Định lý Lagrange f(b) - f(a)');
    const updatedPage = useAppStore
      .getState()
      .notebooks.find((n) => n.id === nb1)
      ?.pages.find((p) => p.id === p1);
    expect(updatedPage?.ocrText).toBe('Định lý Lagrange f(b) - f(a)');

    // Close active tab falls back to remaining tab
    store.closeTab(nb1);
    expect(useAppStore.getState().activeNotebookId).toBe(nb2);
    expect(useAppStore.getState().openTabIds).not.toContain(nb1);

    // Merge synced notebook from WebDAV
    store.mergeSyncedNotebooks([
      {
        id: 'nb-remote-1',
        title: 'Đồng bộ từ máy tính khác',
        folderId: null,
        tags: [],
        coverColor: '#9333ea',
        defaultTemplate: 'ruled',
        defaultPageSize: 'a4',
        starred: false,
        createdAt: Date.now(),
        updatedAt: Date.now() + 5000,
        pages: [
          {
            id: 'page-r1',
            width: 794,
            height: 1123,
            template: 'ruled',
            lineSpacing: 28,
            strokes: [],
            textBlocks: [],
            imageBlocks: [],
          },
        ],
      },
    ]);
    expect(useAppStore.getState().notebooks.some((n) => n.id === 'nb-remote-1')).toBe(true);
  });

  it('mergeSyncedNotebooks preserves mid-sync local edits as a conflict copy and resets undo history', async () => {
    const { computeNotebookContentHash } = await import('../../storage/localSync');
    const store = useAppStore.getState();

    store.createNotebook({
      title: 'Sync Target',
      folderId: null,
      coverColor: '#111827',
      template: 'blank',
      pageSize: 'a4',
    });
    const nbId = useAppStore.getState().activeNotebookId!;
    const pageId = useAppStore.getState().activePageId!;

    // Snapshot hash before sync starts
    const beforeNb = useAppStore.getState().notebooks.find((n) => n.id === nbId)!;
    const snapHashes = { [nbId]: computeNotebookContentHash(beforeNb) };

    // User draws a stroke WHILE sync is running
    store.addStroke(pageId, makeStroke('mid-sync-stroke'));
    expect(useAppStore.getState().historyByNotebook[nbId]?.past.length).toBeGreaterThan(0);

    // Sync returns a remote version of the same notebook
    const remoteNb = {
      ...structuredClone(beforeNb),
      title: 'Sync Target (remote)',
      updatedAt: beforeNb.updatedAt + 10000,
    };
    store.mergeSyncedNotebooks([remoteNb], snapHashes);

    const stateAfter = useAppStore.getState();
    // Remote version applied AND mid-sync local edit preserved as conflict copy
    expect(stateAfter.notebooks.find((n) => n.id === nbId)?.title).toBe('Sync Target (remote)');
    const conflictCopy = stateAfter.notebooks.find(
      (n) => n.id.startsWith('nb-conflict-') && n.title.includes('Mid-sync edit')
    );
    expect(conflictCopy).toBeDefined();
    expect(conflictCopy?.pages[0].strokes.some((s) => s.id === 'mid-sync-stroke')).toBe(true);
    // Undo history for synced notebook was reset so Undo cannot revert remote pull
    expect(stateAfter.historyByNotebook[nbId]).toBeUndefined();
  });

  it('mergeSyncedNotebooks removes remotely tombstoned notebooks while protecting mid-sync edits', async () => {
    const { computeNotebookContentHash } = await import('../../storage/localSync');
    const store = useAppStore.getState();

    store.createNotebook({
      title: 'Will Be Deleted Remotely',
      folderId: null,
      coverColor: '#111827',
      template: 'blank',
      pageSize: 'a4',
    });
    const nbDeletedId = useAppStore.getState().activeNotebookId!;

    store.createNotebook({
      title: 'Edited Mid-Sync Before Remote Delete',
      folderId: null,
      coverColor: '#1e3a8a',
      template: 'blank',
      pageSize: 'a4',
    });
    const nbEditedId = useAppStore.getState().activeNotebookId!;
    const nbEditedPageId = useAppStore.getState().activePageId!;

    const snapHashes: Record<string, string> = {};
    for (const n of useAppStore.getState().notebooks) {
      snapHashes[n.id] = computeNotebookContentHash(n);
    }

    // User draws a stroke in nbEditedId while sync is running
    store.addStroke(nbEditedPageId, makeStroke('save-me'));

    // Remote tombstones both notebooks
    store.mergeSyncedNotebooks([], snapHashes, [nbDeletedId, nbEditedId]);

    const after = useAppStore.getState();
    // Unedited notebook is cleanly removed
    expect(after.notebooks.find((n) => n.id === nbDeletedId)).toBeUndefined();
    expect(after.openTabIds).not.toContain(nbDeletedId);
    // Mid-sync edited notebook's old ID is removed, but edits are preserved under a fresh conflict copy
    expect(after.notebooks.find((n) => n.id === nbEditedId)).toBeUndefined();
    const preserved = after.notebooks.find(
      (n) => n.id.startsWith('nb-conflict-') && n.pages[0].strokes.some((s) => s.id === 'save-me')
    );
    expect(preserved).toBeDefined();
    expect(after.activeNotebookId).toBe(preserved!.id);
  });

  it('mergeSyncedNotebooks does not resurrect notebooks deleted mid-sync and resets invalid activePageId', async () => {
    const { computeNotebookContentHash } = await import('../../storage/localSync');
    const store = useAppStore.getState();

    store.createNotebook({
      title: 'Deleted Mid-Sync',
      folderId: null,
      coverColor: '#111827',
      template: 'blank',
      pageSize: 'a4',
    });
    const deletedMidSyncId = useAppStore.getState().activeNotebookId!;
    const deletedMidSyncNb = useAppStore.getState().notebooks.find((n) => n.id === deletedMidSyncId)!;

    store.createNotebook({
      title: 'Active Updated Remote',
      folderId: null,
      coverColor: '#2563eb',
      template: 'ruled',
      pageSize: 'a4',
    });
    const activeId = useAppStore.getState().activeNotebookId!;
    const activeNb = useAppStore.getState().notebooks.find((n) => n.id === activeId)!;
    store.addPage();
    const secondPageId = useAppStore.getState().activePageId!;

    const snapHashes = {
      [deletedMidSyncId]: computeNotebookContentHash(deletedMidSyncNb),
      [activeId]: computeNotebookContentHash(activeNb),
    };

    // User deletes deletedMidSyncId while sync is in flight
    store.deleteNotebook(deletedMidSyncId);

    // Sync returns both notebooks, with activeNb having only a brand new page ID
    const remoteActive: Notebook = {
      ...structuredClone(activeNb),
      updatedAt: activeNb.updatedAt + 5000,
      pages: [{ ...structuredClone(activeNb.pages[0]), id: 'remote-page-1' }],
    };
    store.mergeSyncedNotebooks([deletedMidSyncNb, remoteActive], snapHashes);

    const after = useAppStore.getState();
    expect(after.notebooks.find((n) => n.id === deletedMidSyncId)).toBeUndefined();
    expect(secondPageId).not.toBe('remote-page-1');
    expect(after.activePageId).toBe('remote-page-1');
    expect(after.selection).toBeNull();
  });

  it('setPageTemplate preserves spacing within scale family, defaults blank to medium, and scales custom values across families', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Template Spacing Test',
      folderId: null,
      coverColor: '#2563eb',
      template: 'blank',
      pageSize: 'a4',
    });
    const pageId = useAppStore.getState().activePageId!;
    const getPage = () =>
      useAppStore.getState().notebooks.find((n) => n.id === useAppStore.getState().activeNotebookId)!
        .pages.find((p) => p.id === pageId)!;

    // Leaving blank -> medium (32px for ruled)
    store.setPageTemplate(pageId, 'ruled');
    expect(getPage().lineSpacing).toBe(32);

    // Custom spacing 40px preserved between ruled <-> cornell
    store.setPageLineSpacing(pageId, 40);
    store.setPageTemplate(pageId, 'cornell');
    expect(getPage().lineSpacing).toBe(40);

    // Custom spacing 40px scales proportionally when switching cornell -> grid (40 * 28/32 = 35)
    store.setPageTemplate(pageId, 'grid');
    expect(getPage().lineSpacing).toBe(35);

    // Slider drag with 1 snapshot collapses multiple updates into a single undo step
    store.snapshotHistory();
    store.setPageLineSpacing(pageId, 44, false);
    store.setPageLineSpacing(pageId, 48, false);
    store.setPageLineSpacing(pageId, 52, false);
    expect(getPage().lineSpacing).toBe(52);
    store.undo();
    expect(getPage().lineSpacing).toBe(35);
  });

  it('addStrokes batches into one undo step and setPageOcrIndex preserves redo history', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Wave 2 OCR & Highlights',
      folderId: null,
      coverColor: '#2563eb',
      template: 'blank',
      pageSize: 'a4',
    });
    const nbId = useAppStore.getState().activeNotebookId!;
    const pageId = useAppStore.getState().activePageId!;

    store.addStrokes(pageId, [
      makeStroke('hl-1', 10, 20, 100, 20),
      makeStroke('hl-2', 10, 50, 100, 50),
    ]);
    expect(useAppStore.getState().notebooks.find((n) => n.id === nbId)?.pages[0].strokes).toHaveLength(2);

    // One undo removes both batched highlight strokes
    store.undo();
    expect(useAppStore.getState().notebooks.find((n) => n.id === nbId)?.pages[0].strokes).toHaveLength(0);
    expect(useAppStore.getState().historyByNotebook[nbId].future).toHaveLength(1);

    // Background OCR index updates ocrText & ocrFingerprint without clearing redo stack
    store.setPageOcrIndex(nbId, pageId, 'Indexed handwriting', '2:abc123');
    const pageAfter = useAppStore.getState().notebooks.find((n) => n.id === nbId)?.pages[0];
    expect(pageAfter?.ocrText).toBe('Indexed handwriting');
    expect(pageAfter?.ocrFingerprint).toBe('2:abc123');
    expect(useAppStore.getState().historyByNotebook[nbId].future).toHaveLength(1);

    // Redo still restores both strokes cleanly
    store.redo();
    expect(useAppStore.getState().notebooks.find((n) => n.id === nbId)?.pages[0].strokes).toHaveLength(2);
  });

  it('resolveConflictNotebook handles merge, use-conflict, keep-original, and keep-both', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Original NB',
      folderId: null,
      coverColor: '#2563eb',
      template: 'ruled',
      pageSize: 'a4',
    });
    const orig = useAppStore.getState().notebooks[0];
    const origPage = orig.pages[0];
    store.addStroke(origPage.id, makeStroke('orig-s1'));

    const conflictCopy = {
      ...orig,
      id: 'nb-conflict-test-1',
      title: 'Original NB (WebDAV conflict 2026-12-22 10:00)',
      conflictOfNotebookId: orig.id,
      pages: [
        { ...origPage, strokes: [makeStroke('conf-s1')] },
        { ...origPage, id: 'page-extra-2', strokes: [makeStroke('conf-s2')] },
      ],
    };

    useAppStore.setState((s) => ({ notebooks: [...s.notebooks, conflictCopy] }));

    // 1. Keep-both turns conflict copy into a clean standalone notebook
    store.resolveConflictNotebook(conflictCopy.id, { mode: 'keep-both' });
    const afterKeepBoth = useAppStore.getState().notebooks;
    expect(afterKeepBoth.some((n) => n.id === conflictCopy.id)).toBe(false);
    const standalone = afterKeepBoth.find((n) => n.title === 'Original NB (Copy)');
    expect(standalone).toBeDefined();
    expect(standalone?.conflictOfNotebookId).toBeUndefined();

    // 2. Merge replaces original pages with merged result and removes conflict copy
    const conflict2 = { ...conflictCopy, id: 'nb-conflict-test-2' };
    useAppStore.setState((s) => ({ notebooks: [...s.notebooks, conflict2] }));
    store.resolveConflictNotebook(conflict2.id, {
      mode: 'merge',
      targetNotebookId: orig.id,
      mergedPages: [
        { ...origPage, strokes: [makeStroke('orig-s1'), makeStroke('conf-s1')] },
        { ...origPage, id: 'page-extra-2', strokes: [makeStroke('conf-s2')] },
      ],
    });
    const updatedOrig = useAppStore.getState().notebooks.find((n) => n.id === orig.id)!;
    expect(updatedOrig.pages).toHaveLength(2);
    expect(updatedOrig.pages[0].strokes.map((s) => s.id)).toEqual(['orig-s1', 'conf-s1']);
    expect(useAppStore.getState().notebooks.some((n) => n.id === conflict2.id)).toBe(false);

    // 3. Use-conflict replaces original pages with conflict copy pages
    const conflict3 = { ...conflictCopy, id: 'nb-conflict-test-3' };
    useAppStore.setState((s) => ({ notebooks: [...s.notebooks, conflict3] }));
    store.resolveConflictNotebook(conflict3.id, {
      mode: 'use-conflict',
      targetNotebookId: orig.id,
    });
    expect(
      useAppStore.getState().notebooks.find((n) => n.id === orig.id)!.pages[0].strokes.map((s) => s.id)
    ).toEqual(['conf-s1']);

    // 4. Keep-original discards conflict copy without changing original
    const conflict4 = { ...conflictCopy, id: 'nb-conflict-test-4' };
    useAppStore.setState((s) => ({ notebooks: [...s.notebooks, conflict4] }));
    store.resolveConflictNotebook(conflict4.id, {
      mode: 'keep-original',
      targetNotebookId: orig.id,
    });
    expect(useAppStore.getState().notebooks.some((n) => n.id === conflict4.id)).toBe(false);
    expect(useAppStore.getState().notebooks.find((n) => n.id === orig.id)).toBeDefined();
  });

  it('shifts tapeBlocks on addSpaceAt and moves them properly on splitPageAt', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Study Tape Layout Test',
      folderId: null,
      coverColor: '#f59e0b',
      template: 'ruled',
      pageSize: 'a4',
    });
    const pageId = useAppStore.getState().activePageId!;
    const upperTapeId = store.addTapeBlock(pageId, {
      x: 100,
      y: 120,
      width: 140,
      height: 30,
      color: '#f59e0b',
      revealed: false,
    });
    const lowerTapeId = store.addTapeBlock(pageId, {
      x: 100,
      y: 420,
      width: 160,
      height: 36,
      color: '#3b82f6',
      revealed: false,
    });

    // Insert space at y=300 by +80px: upper stays at 120, lower shifts to 500
    store.addSpaceAt(pageId, 300, 80);
    let p1 = useAppStore.getState().notebooks[0].pages[0];
    expect(p1.tapeBlocks?.find((tp) => tp.id === upperTapeId)?.y).toBe(120);
    expect(p1.tapeBlocks?.find((tp) => tp.id === lowerTapeId)?.y).toBe(500);

    // Split page at y=350: upper stays on page 1, lower moves to page 2 shifted up to y=48
    const newPageId = store.splitPageAt(pageId, 350);
    expect(newPageId).toBeTruthy();
    const pages = useAppStore.getState().notebooks[0].pages;
    expect(pages).toHaveLength(2);
    expect(pages[0].tapeBlocks?.map((tp) => tp.id)).toEqual([upperTapeId]);
    expect(pages[1].tapeBlocks?.map((tp) => tp.id)).toEqual([lowerTapeId]);
    expect(pages[1].tapeBlocks?.[0].y).toBe(48);
  });

  it('syncs inkfolio:selection marker when copying an image-only pdfClip via copySelection and preserves it on paste', async () => {
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const writeText = vi.fn(async () => {});
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText } },
    });

    try {
      const store = useAppStore.getState();
      store.createNotebook({
        title: 'PDF Clip Copy Test',
        folderId: null,
        coverColor: '#2563eb',
        template: 'blank',
        pageSize: 'a4',
      });
      const pageId = useAppStore.getState().activePageId!;
      const pdfClip = {
        pageIndex: 1,
        sourcePageWidth: 794,
        sourcePageHeight: 1123,
        x: 80,
        y: 120,
        width: 240,
        height: 120,
      };
      useAppStore.setState((s) => ({
        notebooks: s.notebooks.map((nb) =>
          nb.id === s.activeNotebookId
            ? {
                ...nb,
                pages: nb.pages.map((p) =>
                  p.id === pageId
                    ? {
                        ...p,
                        imageBlocks: [
                          {
                            id: 'ib-clip-1',
                            assetId: '',
                            x: 40,
                            y: 60,
                            width: 240,
                            height: 120,
                            smartDarkInvert: true,
                            pdfClip,
                          },
                        ],
                      }
                    : p
                ),
              }
            : nb
        ),
      }));

      store.selectImageBlock(pageId, 'ib-clip-1');
      store.copySelection();
      for (let i = 0; i < 6; i++) await Promise.resolve();

      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^inkfolio:selection:\d+$/));
      expect(useAppStore.getState().clipboard?.markerSynced).toBe(true);

      store.pasteClipboard(pageId, { x: 120, y: 180 });
      const blocks = useAppStore.getState().notebooks[0].pages[0].imageBlocks;
      expect(blocks).toHaveLength(2);
      const pasted = blocks[1];
      expect(pasted.id).not.toBe('ib-clip-1');
      expect(pasted.x).toBe(120);
      expect(pasted.y).toBe(180);
      expect(pasted.smartDarkInvert).toBe(true);
      expect(pasted.pdfClip).toEqual(pdfClip);
    } finally {
      if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
      else Reflect.deleteProperty(globalThis, 'navigator');
    }
  });

  it('syncs inkfolio:selection marker via writeText when calling copyImageBlock on a 0-byte pdfClip', async () => {
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const origClipItem = Object.getOwnPropertyDescriptor(globalThis, 'ClipboardItem');
    const writeText = vi.fn(async () => {});
    const write = vi.fn(async () => {});
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText, write } },
    });
    Object.defineProperty(globalThis, 'ClipboardItem', {
      configurable: true,
      value: class FakeClipboardItem {
        data: Record<string, Blob>;
        constructor(data: Record<string, Blob>) {
          this.data = data;
        }
      },
    });

    try {
      const store = useAppStore.getState();
      store.createNotebook({
        title: 'PDF Clip CopyImageBlock Test',
        folderId: null,
        coverColor: '#2563eb',
        template: 'blank',
        pageSize: 'a4',
      });
      const pageId = useAppStore.getState().activePageId!;
      useAppStore.setState((s) => ({
        notebooks: s.notebooks.map((nb) =>
          nb.id === s.activeNotebookId
            ? {
                ...nb,
                pages: nb.pages.map((p) =>
                  p.id === pageId
                    ? {
                        ...p,
                        imageBlocks: [
                          {
                            id: 'ib-clip-2',
                            assetId: '',
                            x: 30,
                            y: 40,
                            width: 200,
                            height: 100,
                            smartDarkInvert: true,
                            pdfClip: {
                              pageIndex: 2,
                              sourcePageWidth: 794,
                              sourcePageHeight: 1123,
                              x: 40,
                              y: 100,
                              width: 200,
                              height: 100,
                            },
                          },
                        ],
                      }
                    : p
                ),
              }
            : nb
        ),
      }));

      await store.copyImageBlock(pageId, 'ib-clip-2');

      expect(write).not.toHaveBeenCalled();
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^inkfolio:selection:\d+$/));
      expect(useAppStore.getState().clipboard?.markerSynced).toBe(true);
    } finally {
      if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
      else Reflect.deleteProperty(globalThis, 'navigator');
      if (origClipItem) Object.defineProperty(globalThis, 'ClipboardItem', origClipItem);
      else Reflect.deleteProperty(globalThis, 'ClipboardItem');
    }
  });

  it('writes PNG + custom web MIME (no text/plain) in copyImageBlock and falls back cleanly', async () => {
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const origClipItem = Object.getOwnPropertyDescriptor(globalThis, 'ClipboardItem');
    const writeText = vi.fn(async () => {});
    const write = vi.fn(async () => {});
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText, write } },
    });
    Object.defineProperty(globalThis, 'ClipboardItem', {
      configurable: true,
      value: class FakeClipboardItem {
        data: Record<string, Blob>;
        constructor(data: Record<string, Blob>) {
          this.data = data;
        }
      },
    });

    try {
      const store = useAppStore.getState();
      store.createNotebook({
        title: 'PNG CopyImageBlock Test',
        folderId: null,
        coverColor: '#16a34a',
        template: 'blank',
        pageSize: 'a4',
      });
      const pageId = useAppStore.getState().activePageId!;
      const pngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
      memStore.assets.set('img-png-1', {
        id: 'img-png-1',
        mimeType: 'image/png',
        name: 'snip.png',
        blob: pngBlob,
        createdAt: Date.now(),
      });
      useAppStore.setState((s) => ({
        notebooks: s.notebooks.map((nb) =>
          nb.id === s.activeNotebookId
            ? {
                ...nb,
                pages: nb.pages.map((p) =>
                  p.id === pageId
                    ? {
                        ...p,
                        imageBlocks: [
                          {
                            id: 'ib-png-1',
                            assetId: 'img-png-1',
                            x: 10,
                            y: 20,
                            width: 180,
                            height: 90,
                            smartDarkInvert: true,
                          },
                        ],
                      }
                    : p
                ),
              }
            : nb
        ),
      }));

      // Tier 1: PNG + custom web MIME (no text/plain)
      await store.copyImageBlock(pageId, 'ib-png-1');
      expect(write).toHaveBeenCalledTimes(1);
      expect(writeText).not.toHaveBeenCalled();
      const firstCallArg = (write.mock.calls[0] as unknown as [{ data: Record<string, Blob> }[]])[0][0];
      expect(Object.keys(firstCallArg.data).sort()).toEqual([
        'image/png',
        'web application/x-inkfolio-clip',
      ]);
      expect(await firstCallArg.data['web application/x-inkfolio-clip'].text()).toMatch(
        /^inkfolio:selection:\d+$/
      );
      expect(firstCallArg.data['image/png'].type).toBe('image/png');
      expect(useAppStore.getState().clipboard?.markerSynced).toBe(true);
      expect(useAppStore.getState().clipboard?.customFormatSynced).toBe(true);

      // Tier 2: custom web MIME rejected -> retries pure image/png
      write.mockClear();
      write.mockRejectedValueOnce(new Error('Custom web MIME unsupported'));
      await store.copyImageBlock(pageId, 'ib-png-1');
      expect(write).toHaveBeenCalledTimes(2);
      expect(writeText).not.toHaveBeenCalled();
      const retryArg = (write.mock.calls[1] as unknown as [{ data: Record<string, Blob> }[]])[0][0];
      expect(Object.keys(retryArg.data)).toEqual(['image/png']);
      expect(useAppStore.getState().clipboard?.markerSynced).toBe(true);
      expect(useAppStore.getState().clipboard?.customFormatSynced).toBe(false);

      // Tier 3: both clipboard.write calls throw -> do NOT overwrite OS clipboard with marker text
      write.mockClear();
      write.mockRejectedValueOnce(new Error('Blocked 1'));
      write.mockRejectedValueOnce(new Error('Blocked 2'));
      await store.copyImageBlock(pageId, 'ib-png-1');
      expect(writeText).not.toHaveBeenCalled();
      expect(useAppStore.getState().clipboard?.markerSynced).toBe(false);
      expect(useAppStore.getState().clipboard?.customFormatSynced).toBe(false);
    } finally {
      if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
      else Reflect.deleteProperty(globalThis, 'navigator');
      if (origClipItem) Object.defineProperty(globalThis, 'ClipboardItem', origClipItem);
      else Reflect.deleteProperty(globalThis, 'ClipboardItem');
    }
  });

  it('copySnipBlock syncs PNG + custom web MIME to OS clipboard for sharing outside InkFolio', async () => {
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const origClipItem = Object.getOwnPropertyDescriptor(globalThis, 'ClipboardItem');
    const writeText = vi.fn(async () => {});
    const write = vi.fn(async () => {});
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText, write } },
    });
    Object.defineProperty(globalThis, 'ClipboardItem', {
      configurable: true,
      value: class FakeClipboardItem {
        data: Record<string, Blob>;
        constructor(data: Record<string, Blob>) {
          this.data = data;
        }
      },
    });

    try {
      const pngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
      memStore.assets.set('img-snip-os-1', {
        id: 'img-snip-os-1',
        mimeType: 'image/png',
        name: 'snip.png',
        blob: pngBlob,
        createdAt: Date.now(),
      });

      useAppStore.getState().copySnipBlock(
        {
          assetId: 'img-snip-os-1',
          width: 240,
          height: 120,
          smartDarkInvert: true,
        },
        30,
        40
      );
      for (let i = 0; i < 8; i++) await Promise.resolve();

      expect(write).toHaveBeenCalledTimes(1);
      expect(writeText).not.toHaveBeenCalled();
      const arg = (write.mock.calls[0] as unknown as [{ data: Record<string, Blob> }[]])[0][0];
      expect(Object.keys(arg.data).sort()).toEqual([
        'image/png',
        'web application/x-inkfolio-clip',
      ]);
      expect(useAppStore.getState().clipboard?.customFormatSynced).toBe(true);
    } finally {
      if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
      else Reflect.deleteProperty(globalThis, 'navigator');
      if (origClipItem) Object.defineProperty(globalThis, 'ClipboardItem', origClipItem);
      else Reflect.deleteProperty(globalThis, 'ClipboardItem');
    }
  });

  it('selectTextBlock selects a single text block with exact bbox and activePageId', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Select Text Test',
      folderId: null,
      coverColor: '#2563eb',
      template: 'ruled',
      pageSize: 'a4',
    });
    const pageId = useAppStore.getState().activePageId!;
    const textId = store.addTextBlock(pageId, {
      x: 120,
      y: 200,
      width: 280,
      height: 90,
      content: 'Hello',
      fontSize: 18,
      color: '#18181b',
      bgColor: 'transparent',
    });

    store.selectTextBlock(pageId, textId);
    const state = useAppStore.getState();
    expect(state.activePageId).toBe(pageId);
    expect(state.selection).toEqual({
      pageId,
      strokeIds: [],
      textIds: [textId],
      imageIds: [],
      bbox: { minX: 120, minY: 200, maxX: 400, maxY: 290 },
    });
  });

  it('createNotebook clamps and persists defaultLineSpacing and uses it on fallback addPage', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Custom Spacing Notebook',
      folderId: null,
      coverColor: '#2563eb',
      template: 'ruled',
      pageSize: 'a4',
      lineSpacing: 42,
    });
    const nb = useAppStore.getState().notebooks[0];
    expect(nb.defaultLineSpacing).toBe(42);
    expect(nb.pages[0].lineSpacing).toBe(42);

    // Simulate adding a page after a PDF page -> falls back to nb.defaultLineSpacing
    useAppStore.setState((s) => ({
      notebooks: s.notebooks.map((n) =>
        n.id === nb.id
          ? {
              ...n,
              pages: n.pages.map((p, idx) =>
                idx === 0 ? { ...p, pdfAssetId: 'pdf-1', pdfPageIndex: 1 } : p
              ),
            }
          : n
      ),
    }));
    const newPageId = store.addPage(nb.pages[0].id);
    const updatedNb = useAppStore.getState().notebooks.find((n) => n.id === nb.id)!;
    const added = updatedNb.pages.find((p) => p.id === newPageId)!;
    expect(added.lineSpacing).toBe(42);

    // Out-of-range spacing is clamped cleanly
    store.createNotebook({
      title: 'Clamped Spacing Notebook',
      folderId: null,
      coverColor: '#2563eb',
      template: 'grid',
      pageSize: 'a4',
      lineSpacing: 999,
    });
    const clampedNb = useAppStore.getState().notebooks[0];
    expect(clampedNb.defaultLineSpacing).toBe(64);
    expect(clampedNb.pages[0].lineSpacing).toBe(64);
  });

  it('restores activeTool "shape" on init, protects clipboard/history assets on deleteNotebook, and scales spacing across new templates', async () => {
    memStore.meta.set('activeTool', 'shape');
    useAppStore.setState({ initialized: false });
    await useAppStore.getState().init();
    expect(useAppStore.getState().activeTool).toBe('shape');

    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Keep NB',
      folderId: null,
      coverColor: '#2563eb',
      template: 'ruled',
      pageSize: 'a4',
    });
    const keepNb = useAppStore.getState().notebooks[0];
    const keepPageId = keepNb.pages[0].id;

    store.createNotebook({
      title: 'Delete NB',
      folderId: null,
      coverColor: '#dc2626',
      template: 'ruled',
      pageSize: 'a4',
    });
    const delNb = useAppStore.getState().notebooks.find((n) => n.title === 'Delete NB')!;

    memStore.assets.set('asset-clip', {
      id: 'asset-clip',
      mimeType: 'image/png',
      blob: new Blob(['clip'], { type: 'image/png' }),
      createdAt: 1,
      name: 'clip.png',
    });
    memStore.assets.set('asset-hist', {
      id: 'asset-hist',
      mimeType: 'image/png',
      blob: new Blob(['hist'], { type: 'image/png' }),
      createdAt: 2,
      name: 'hist.png',
    });
    memStore.assets.set('asset-orphan', {
      id: 'asset-orphan',
      mimeType: 'image/png',
      blob: new Blob(['orphan'], { type: 'image/png' }),
      createdAt: 3,
      name: 'orphan.png',
    });

    useAppStore.setState((s) => ({
      notebooks: s.notebooks.map((n) =>
        n.id === delNb.id
          ? {
              ...n,
              pages: [
                {
                  ...n.pages[0],
                  imageBlocks: [
                    { id: 'ib-1', assetId: 'asset-clip', x: 0, y: 0, width: 50, height: 50 },
                    { id: 'ib-2', assetId: 'asset-hist', x: 60, y: 0, width: 50, height: 50 },
                    { id: 'ib-3', assetId: 'asset-orphan', x: 120, y: 0, width: 50, height: 50 },
                  ],
                },
              ],
            }
          : n
      ),
      clipboard: {
        strokes: [],
        textBlocks: [],
        imageBlocks: [{ id: 'ib-c', assetId: 'asset-clip', x: 0, y: 0, width: 50, height: 50 }],
        copiedAt: Date.now(),
        markerSynced: false,
      },
      historyByNotebook: {
        [keepNb.id]: {
          past: [
            [
              {
                ...keepNb.pages[0],
                imageBlocks: [{ id: 'ib-h', assetId: 'asset-hist', x: 0, y: 0, width: 50, height: 50 }],
              },
            ],
          ],
          future: [],
        },
      },
    }));

    store.deleteNotebook(delNb.id);
    expect(memStore.assets.has('asset-clip')).toBe(true);
    expect(memStore.assets.has('asset-hist')).toBe(true);
    expect(memStore.assets.has('asset-orphan')).toBe(false);

    // setPageTemplate scales spacing for new templates (hanzi/music/weekly/engineering)
    store.selectNotebook(keepNb.id, keepPageId);
    for (const tpl of ['hanzi', 'music', 'weekly', 'engineering'] as const) {
      store.setPageTemplate(keepPageId, tpl);
      const p = useAppStore.getState().notebooks.find((n) => n.id === keepNb.id)!.pages[0];
      expect(p.template).toBe(tpl);
      expect(p.lineSpacing).toBeGreaterThanOrEqual(16);
      expect(p.lineSpacing).toBeLessThanOrEqual(64);
    }
  });

  it('deleteNotebook preserves activePageId/selection on non-active delete, adds fallback to openTabIds, and clears conflictModalNotebookId', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'NB 1',
      folderId: null,
      coverColor: '#2563eb',
      template: 'ruled',
      pageSize: 'a4',
    });
    const nb1Id = useAppStore.getState().activeNotebookId!;
    const nb1Page2Id = store.addPage()!;
    store.addStroke(nb1Page2Id, makeStroke('s-keep', 20, 20, 80, 20));
    const sel = {
      pageId: nb1Page2Id,
      strokeIds: ['s-keep'],
      textIds: [],
      imageIds: [],
      bbox: { minX: 12, minY: 12, maxX: 88, maxY: 28 },
    };
    store.setSelection(sel);

    store.createNotebook({
      title: 'NB 2',
      folderId: null,
      coverColor: '#16a34a',
      template: 'blank',
      pageSize: 'a4',
    });
    const nb2Id = useAppStore.getState().activeNotebookId!;

    // Switch back to NB 1 on page 2 with active selection, and open conflict modal for NB 2
    store.selectNotebook(nb1Id, nb1Page2Id);
    store.setSelection(sel);
    store.setConflictModalNotebookId(nb2Id);

    // Deleting non-active NB 2 must NOT reset NB 1's activePageId or selection, and must clear conflictModalNotebookId
    store.deleteNotebook(nb2Id);
    let state = useAppStore.getState();
    expect(state.activeNotebookId).toBe(nb1Id);
    expect(state.activePageId).toBe(nb1Page2Id);
    expect(state.selection).toEqual(sel);
    expect(state.conflictModalNotebookId).toBeNull();

    // Create NB 3, close NB 1 tab so NB 1 is not in openTabIds, then delete active NB 3 -> NB 1 fallback added to openTabIds
    store.createNotebook({
      title: 'NB 3',
      folderId: null,
      coverColor: '#dc2626',
      template: 'blank',
      pageSize: 'a4',
    });
    const nb3Id = useAppStore.getState().activeNotebookId!;
    store.closeTab(nb1Id);
    expect(useAppStore.getState().openTabIds).toEqual([nb3Id]);

    store.deleteNotebook(nb3Id);
    state = useAppStore.getState();
    expect(state.activeNotebookId).toBe(nb1Id);
    expect(state.openTabIds).toContain(nb1Id);
  });

  it('resolveConflictNotebook persists resolved target before deleting conflict from IDB and updates split/history/meta in keep-both', async () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Target NB',
      folderId: null,
      coverColor: '#2563eb',
      template: 'ruled',
      pageSize: 'a4',
    });
    const orig = useAppStore.getState().notebooks[0];
    const conflictKeepBoth: Notebook = {
      ...structuredClone(orig),
      id: 'nb-conflict-kb',
      title: 'Target NB (WebDAV conflict 2026-12-22 10:00)',
      conflictOfNotebookId: orig.id,
    };

    useAppStore.setState((s) => ({
      notebooks: [...s.notebooks, conflictKeepBoth],
      openTabIds: [...s.openTabIds, conflictKeepBoth.id],
      activeNotebookId: conflictKeepBoth.id,
      splitNotebookId: conflictKeepBoth.id,
      historyByNotebook: {
        ...s.historyByNotebook,
        [conflictKeepBoth.id]: { past: [conflictKeepBoth.pages], future: [] },
      },
    }));

    store.resolveConflictNotebook(conflictKeepBoth.id, { mode: 'keep-both' });
    await Promise.resolve();

    const stateAfterKb = useAppStore.getState();
    const standalone = stateAfterKb.notebooks.find((n) => n.title === 'Target NB (Copy)')!;
    expect(standalone).toBeDefined();
    expect(stateAfterKb.splitNotebookId).toBe(standalone.id);
    expect(stateAfterKb.historyByNotebook[conflictKeepBoth.id]).toBeUndefined();
    expect(stateAfterKb.historyByNotebook[standalone.id]?.past).toHaveLength(1);
    expect(memStore.meta.get('activeNotebookId')).toBe(standalone.id);

    // For use-conflict, saveNotebook(updatedTarget) must be called immediately before deleteNotebookFromDB(conflictId)
    const conflictUse: Notebook = {
      ...structuredClone(orig),
      id: 'nb-conflict-use',
      title: 'Target NB (GitHub conflict)',
      conflictOfNotebookId: orig.id,
      pages: [{ ...structuredClone(orig.pages[0]), strokes: [makeStroke('conf-use-stroke')] }],
    };
    useAppStore.setState((s) => ({ notebooks: [...s.notebooks, conflictUse] }));
    const callOrder: string[] = [];
    vi.mocked(saveNotebook).mockImplementationOnce(async (nb) => {
      callOrder.push(`save:${nb.id}`);
      memStore.notebooks.set(nb.id, structuredClone(nb));
    });
    vi.mocked(deleteNotebookFromDB).mockImplementationOnce(async (id) => {
      callOrder.push(`delete:${id}`);
      memStore.notebooks.delete(id);
    });

    store.resolveConflictNotebook(conflictUse.id, {
      mode: 'use-conflict',
      targetNotebookId: orig.id,
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(callOrder).toEqual([`save:${orig.id}`, `delete:${conflictUse.id}`]);
    expect(memStore.notebooks.get(orig.id)?.pages[0].strokes.map((s) => s.id)).toEqual([
      'conf-use-stroke',
    ]);
  });

  it('deleteFolder bumps updatedAt on reparented notebooks', () => {
    vi.setSystemTime(new Date('2026-12-30T10:00:00Z'));
    const store = useAppStore.getState();
    store.createFolder('To Delete', '#2563eb');
    const folderId = useAppStore.getState().folders[0].id;
    store.createNotebook({
      title: 'Child NB',
      folderId,
      coverColor: '#1e3a8a',
      template: 'ruled',
      pageSize: 'a4',
    });
    const beforeUpdatedAt = useAppStore.getState().notebooks[0].updatedAt;

    vi.advanceTimersByTime(5000);
    store.deleteFolder(folderId);

    const nb = useAppStore.getState().notebooks[0];
    expect(nb.folderId).toBeNull();
    expect(nb.updatedAt).toBeGreaterThan(beforeUpdatedAt);
  });

  it('mergeSyncedNotebooks clears conflictModalNotebookId and resurrects newer notebook while clearing stale tombstone', () => {
    const lsMap = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => lsMap.get(k) ?? null,
      setItem: (k: string, v: string) => lsMap.set(k, v),
      removeItem: (k: string) => lsMap.delete(k),
      clear: () => lsMap.clear(),
    });

    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Conflict Modal NB',
      folderId: null,
      coverColor: '#2563eb',
      template: 'blank',
      pageSize: 'a4',
    });
    const nbId = useAppStore.getState().activeNotebookId!;
    store.setConflictModalNotebookId(nbId);

    // Record a tombstone for a resurrected notebook with an older timestamp
    recordNotebookTombstone('nb-resurrected', 1000);
    const resurrected: Notebook = {
      id: 'nb-resurrected',
      title: 'Resurrected Newer',
      folderId: null,
      tags: [],
      coverColor: '#16a34a',
      defaultTemplate: 'blank',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1000,
      updatedAt: 2000,
      pages: [
        {
          id: 'p-res-1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 28,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    };

    store.mergeSyncedNotebooks([resurrected], {}, [nbId]);
    expect(useAppStore.getState().conflictModalNotebookId).toBeNull();
    expect(useAppStore.getState().notebooks.some((n) => n.id === 'nb-resurrected')).toBe(true);
    expect(loadLocalTombstones()['nb-resurrected']).toBeUndefined();
    clearNotebookTombstone('nb-resurrected');
  });

  it('deleteImageBlock, deleteTextBlock, eraseStrokesByIds, and partial erase prune ghost selection', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Ghost Selection Test',
      folderId: null,
      coverColor: '#2563eb',
      template: 'blank',
      pageSize: 'a4',
    });
    const pageId = useAppStore.getState().activePageId!;

    // Image block delete clears selection
    useAppStore.setState((s) => ({
      notebooks: s.notebooks.map((nb) => ({
        ...nb,
        pages: nb.pages.map((p) =>
          p.id === pageId
            ? {
                ...p,
                imageBlocks: [{ id: 'ib-del', assetId: 'a1', x: 10, y: 10, width: 100, height: 80 }],
              }
            : p
        ),
      })),
    }));
    store.selectImageBlock(pageId, 'ib-del');
    expect(useAppStore.getState().selection?.imageIds).toEqual(['ib-del']);
    store.deleteImageBlock(pageId, 'ib-del');
    expect(useAppStore.getState().selection).toBeNull();

    // Text block delete prunes only that text block while keeping remaining selected stroke with updated bbox
    const sKeep = makeStroke('s-stay', 200, 200, 260, 200);
    store.addStroke(pageId, sKeep);
    const txtId = store.addTextBlock(pageId, {
      x: 10,
      y: 10,
      width: 100,
      height: 50,
      content: 'remove me',
      fontSize: 16,
      color: '#18181b',
      bgColor: 'transparent',
    });
    store.setSelection({
      pageId,
      strokeIds: ['s-stay'],
      textIds: [txtId],
      imageIds: [],
      bbox: { minX: 10, minY: 10, maxX: 268, maxY: 208 },
    });
    store.deleteTextBlock(pageId, txtId);
    expect(useAppStore.getState().selection).toEqual({
      pageId,
      strokeIds: ['s-stay'],
      textIds: [],
      imageIds: [],
      bbox: sKeep.bbox,
    });

    // eraseStrokesByIds clears selection when last selected stroke is erased
    store.eraseStrokesByIds(pageId, ['s-stay']);
    expect(useAppStore.getState().selection).toBeNull();

    // Partial eraser prunes split/removed stroke from selection
    const sLong = makeStroke('s-partial', 100, 100, 200, 100);
    store.addStroke(pageId, sLong);
    store.setSelection({
      pageId,
      strokeIds: ['s-partial'],
      textIds: [],
      imageIds: [],
      bbox: sLong.bbox,
    });
    const erased = store.eraseStrokesAtPoints(pageId, [{ x: 150, y: 100 }], 16, 'partial');
    expect(erased).toBe(true);
    expect(useAppStore.getState().selection).toBeNull();
  });

  it('autoAppendLastPage handles PDF/tape pages as non-empty and preserves addPage PDF template fallback', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'PDF AutoAppend Test',
      folderId: null,
      coverColor: '#2563eb',
      template: 'ruled',
      pageSize: 'a4',
    });
    const nbId = useAppStore.getState().activeNotebookId!;
    const p1Id = useAppStore.getState().activePageId!;

    // Turn page 1 into an unannotated PDF page with template 'blank'
    useAppStore.setState((s) => ({
      notebooks: s.notebooks.map((n) =>
        n.id === nbId
          ? {
              ...n,
              pages: n.pages.map((p) =>
                p.id === p1Id ? { ...p, template: 'blank', pdfAssetId: 'pdf-a', pdfPageIndex: 1 } : p
              ),
            }
          : n
      ),
    }));

    store.autoAppendLastPage();
    let pages = useAppStore.getState().notebooks[0].pages;
    expect(pages).toHaveLength(2);
    // Should fall back to notebook defaultTemplate ('ruled'), NOT 'blank'
    expect(pages[1].template).toBe('ruled');

    // Add only a tape block on page 2 -> autoAppendLastPage should treat it as non-empty
    store.addTapeBlock(pages[1].id, {
      x: 50,
      y: 50,
      width: 120,
      height: 30,
      color: '#f59e0b',
      revealed: false,
    });
    store.autoAppendLastPage();
    pages = useAppStore.getState().notebooks[0].pages;
    expect(pages).toHaveLength(3);
  });

  it('no-op mutators and missing pageId in pasteClipboard/moveSelection do not push duplicate undo snapshots', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'No-Op History Test',
      folderId: null,
      coverColor: '#2563eb',
      template: 'ruled',
      pageSize: 'a4',
      lineSpacing: 32,
    });
    const nbId = useAppStore.getState().activeNotebookId!;
    const pageId = useAppStore.getState().activePageId!;

    const historyLen = () => useAppStore.getState().historyByNotebook[nbId]?.past.length ?? 0;

    // No-op template, spacing, deletePage (missing), addSpaceAt (zero delta / empty page)
    store.setPageTemplate(pageId, 'ruled');
    store.setPageLineSpacing(pageId, 32);
    store.deletePage('non-existent-page');
    store.addSpaceAt(pageId, 100, 0);
    store.addSpaceAt(pageId, 100, 120); // no items to move
    expect(historyLen()).toBe(0);

    // Missing pageId in moveSelection & pasteClipboard should not push history or mutate selection bbox
    const ghostBBox = { minX: 10, minY: 10, maxX: 50, maxY: 50 };
    store.setSelection({
      pageId: 'missing-page',
      strokeIds: ['s-x'],
      textIds: [],
      imageIds: [],
      bbox: ghostBBox,
    });
    store.moveSelection(25, 25);
    expect(historyLen()).toBe(0);
    expect(useAppStore.getState().selection?.bbox).toEqual(ghostBBox);

    useAppStore.setState({
      clipboard: {
        strokes: [makeStroke('clip-s')],
        textBlocks: [],
        imageBlocks: [],
        copiedAt: Date.now(),
        markerSynced: false,
      },
    });
    store.pasteClipboard('missing-page');
    expect(historyLen()).toBe(0);
  });

  it('undo and redo keep activePageId valid when undoing addPage or redoing deletePage', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Undo Page Valid Test',
      folderId: null,
      coverColor: '#2563eb',
      template: 'ruled',
      pageSize: 'a4',
    });
    const page1Id = useAppStore.getState().activePageId!;
    const page2Id = store.addPage()!;
    expect(useAppStore.getState().activePageId).toBe(page2Id);

    // Undo addPage -> activePageId must fall back to page1Id (not dangling page2Id)
    store.undo();
    expect(useAppStore.getState().notebooks[0].pages.map((p) => p.id)).toEqual([page1Id]);
    expect(useAppStore.getState().activePageId).toBe(page1Id);

    // Redo restores page2, delete page2, undo delete, select page2, redo delete -> activePageId must be valid
    store.redo();
    store.deletePage(page2Id);
    store.undo();
    store.setActivePage(page2Id);
    store.redo();
    expect(useAppStore.getState().notebooks[0].pages.map((p) => p.id)).toEqual([page1Id]);
    expect(useAppStore.getState().activePageId).toBe(page1Id);
  });

  it('init syncs lastPenTool when restoring a pen tool and passes loadLocalTombstones to local server import', async () => {
    const lsMap = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => lsMap.get(k) ?? null,
      setItem: (k: string, v: string) => lsMap.set(k, v),
      removeItem: (k: string) => lsMap.delete(k),
      clear: () => lsMap.clear(),
    });
    recordNotebookTombstone('nb-deleted-locally', 9999);

    const localSync = await import('../../storage/localSync');
    vi.mocked(localSync.getLocalServerSyncStatus).mockResolvedValueOnce({
      available: true,
      syncDir: '/tmp/sync',
    });
    vi.mocked(importNotebooksViaLocalServer).mockResolvedValueOnce([]);

    memStore.meta.set('activeTool', 'fountain');
    useAppStore.setState({ initialized: false, lastPenTool: 'ballpoint' });

    await useAppStore.getState().init();

    expect(useAppStore.getState().activeTool).toBe('fountain');
    expect(useAppStore.getState().lastPenTool).toBe('fountain');
    useAppStore.getState().togglePenEraser();
    expect(useAppStore.getState().activeTool).toBe('eraser');
    useAppStore.getState().togglePenEraser();
    expect(useAppStore.getState().activeTool).toBe('fountain');

    expect(importNotebooksViaLocalServer).toHaveBeenCalledWith(
      expect.any(Map),
      expect.objectContaining({ 'nb-deleted-locally': 9999 })
    );
  });

  it('applyCollabNotebookUpdate prunes deleted selection items and recomputes bbox for moved items', () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Collab Selection Test',
      folderId: null,
      coverColor: '#2563eb',
      template: 'blank',
      pageSize: 'a4',
    });
    const nbId = useAppStore.getState().activeNotebookId!;
    const pageId = useAppStore.getState().activePageId!;
    const s1 = makeStroke('s1', 20, 20, 60, 20);
    const s2 = makeStroke('s2', 100, 100, 140, 100);
    store.addStrokes(pageId, [s1, s2]);
    store.setSelection({
      pageId,
      strokeIds: ['s1', 's2'],
      textIds: [],
      imageIds: [],
      bbox: computeUnionBBox(useAppStore.getState().notebooks[0].pages[0], ['s1', 's2'], [], []),
    });

    // Remote peer deletes s1 and moves s2 to (300, 300)
    const movedS2 = makeStroke('s2', 300, 300, 360, 300);
    const remotePages = [
      {
        ...structuredClone(useAppStore.getState().notebooks[0].pages[0]),
        strokes: [movedS2],
      },
    ];
    store.applyCollabNotebookUpdate(nbId, remotePages);

    expect(useAppStore.getState().selection).toEqual({
      pageId,
      strokeIds: ['s2'],
      textIds: [],
      imageIds: [],
      bbox: movedS2.bbox,
    });

    // Remote peer deletes s2 as well -> selection becomes null
    store.applyCollabNotebookUpdate(nbId, [
      { ...remotePages[0], strokes: [] },
    ]);
    expect(useAppStore.getState().selection).toBeNull();
  });

  it('connectLocalSyncFolder passes local tombstones, clears history/selection, fixes activePageId, and syncs all notebooks', async () => {
    const lsMap = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => lsMap.get(k) ?? null,
      setItem: (k: string, v: string) => lsMap.set(k, v),
      removeItem: (k: string) => lsMap.delete(k),
      clear: () => lsMap.clear(),
    });
    recordNotebookTombstone('nb-tombstoned', 5000);

    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Local Active',
      folderId: null,
      coverColor: '#2563eb',
      template: 'blank',
      pageSize: 'a4',
    });
    const nb1Id = useAppStore.getState().activeNotebookId!;
    const p1Id = useAppStore.getState().activePageId!;
    store.addStroke(p1Id, makeStroke('old-s'));
    store.setSelection({
      pageId: p1Id,
      strokeIds: ['old-s'],
      textIds: [],
      imageIds: [],
      bbox: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
    });

    store.createNotebook({
      title: 'Local Second',
      folderId: null,
      coverColor: '#16a34a',
      template: 'blank',
      pageSize: 'a4',
    });
    store.selectNotebook(nb1Id, p1Id);
    store.setSelection({
      pageId: p1Id,
      strokeIds: ['old-s'],
      textIds: [],
      imageIds: [],
      bbox: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
    });

    const overwrittenNb1: Notebook = {
      ...structuredClone(useAppStore.getState().notebooks.find((n) => n.id === nb1Id)!),
      title: 'Local Active (Updated From Disk)',
      updatedAt: Date.now() + 99_000,
      pages: [
        {
          id: 'disk-page-new',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 28,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    };

    // Test File System Access API branch
    vi.mocked(isDirectoryPickerSupported).mockReturnValueOnce(true);
    const fakeDir = {} as FileSystemDirectoryHandle;
    vi.mocked(pickSyncFolder).mockResolvedValueOnce(fakeDir);
    vi.mocked(importNotebooksFromFolder).mockResolvedValueOnce([overwrittenNb1]);
    vi.mocked(syncNotebookToFolder).mockResolvedValue(undefined);

    await store.connectLocalSyncFolder();

    expect(importNotebooksFromFolder).toHaveBeenCalledWith(
      fakeDir,
      expect.any(Map),
      expect.objectContaining({ 'nb-tombstoned': 5000 })
    );
    expect(useAppStore.getState().historyByNotebook[nb1Id]).toBeUndefined();
    expect(useAppStore.getState().selection).toBeNull();
    expect(useAppStore.getState().activePageId).toBe('disk-page-new');
    expect(useAppStore.getState().notebooks[0].id).toBe(nb1Id); // sorted by updatedAt desc
    expect(syncNotebookToFolder).toHaveBeenCalledTimes(2); // synced ALL notebooks, not just active

    // Test local-server branch passes tombstones
    useAppStore.setState({ localServerSyncAvailable: true });
    vi.mocked(pickFolderViaLocalServer).mockResolvedValueOnce({
      ok: true,
      syncDir: '/sync/dir',
    });
    vi.mocked(importNotebooksViaLocalServer).mockResolvedValueOnce([]);
    vi.mocked(syncNotebookViaLocalServer).mockResolvedValue(undefined);

    await store.connectLocalSyncFolder();
    expect(importNotebooksViaLocalServer).toHaveBeenCalledWith(
      expect.any(Map),
      expect.objectContaining({ 'nb-tombstoned': 5000 })
    );
  });

  it('saveScheduler catches IndexedDB save errors and tracks concurrent folder sync status accurately', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const store = useAppStore.getState();
      store.createNotebook({
        title: 'Save Error NB',
        folderId: null,
        coverColor: '#2563eb',
        template: 'blank',
        pageSize: 'a4',
      });
      const nb1 = useAppStore.getState().notebooks[0];

      // 1. IndexedDB saveNotebook failure sets syncStatus: 'error' without unhandled rejection
      vi.mocked(saveNotebook).mockRejectedValueOnce(new Error('QuotaExceededError'));
      scheduleNotebookSave(nb1, useAppStore.getState, useAppStore.setState);
      await vi.advanceTimersByTimeAsync(1600);
      expect(useAppStore.getState().syncStatus).toBe('error');

      // 2. flushPendingNotebookSaves also catches IndexedDB failure cleanly
      useAppStore.setState({ syncStatus: 'idle' });
      vi.mocked(saveNotebook).mockRejectedValueOnce(new Error('IDB closed'));
      scheduleNotebookSave(nb1, useAppStore.getState, useAppStore.setState);
      flushPendingNotebookSaves({ includeFolderSync: false });
      await Promise.resolve();
      await Promise.resolve();
      expect(useAppStore.getState().syncStatus).toBe('error');

      // 3. Concurrent folder syncs across two notebooks preserve 'syncing' until both complete, and keep 'error' if one fails
      store.createNotebook({
        title: 'Second Sync NB',
        folderId: null,
        coverColor: '#16a34a',
        template: 'blank',
        pageSize: 'a4',
      });
      const nb2 = useAppStore.getState().notebooks[0];
      useAppStore.setState({ syncDirPath: '/tmp/sync', syncStatus: 'idle' });

      let rejectFirst!: (err: Error) => void;
      let resolveSecond!: () => void;
      vi.mocked(syncNotebookViaLocalServer)
        .mockImplementationOnce(
          () =>
            new Promise<void>((_res, rej) => {
              rejectFirst = rej;
            })
        )
        .mockImplementationOnce(
          () =>
            new Promise<void>((res) => {
              resolveSecond = res;
            })
        );

      scheduleNotebookSave(nb1, useAppStore.getState, useAppStore.setState);
      scheduleNotebookSave(nb2, useAppStore.getState, useAppStore.setState);
      flushPendingNotebookSaves({ includeFolderSync: true });

      expect(useAppStore.getState().syncStatus).toBe('syncing');
      rejectFirst(new Error('disk full'));
      await Promise.resolve();
      await Promise.resolve();
      // Still syncing because nb2 is in-flight
      expect(useAppStore.getState().syncStatus).toBe('syncing');

      resolveSecond();
      await Promise.resolve();
      await Promise.resolve();
      // Both finished, one errored -> final status must be 'error', NOT overwritten with 'synced'
      expect(useAppStore.getState().syncStatus).toBe('error');

      // 4. Cancelling pending save prevents writing deleted notebook to folder sync
      vi.mocked(syncNotebookViaLocalServer).mockClear();
      scheduleNotebookSave(nb1, useAppStore.getState, useAppStore.setState);
      cancelPendingNotebookSave(nb1.id);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(syncNotebookViaLocalServer).not.toHaveBeenCalled();
    } finally {
      errSpy.mockRestore();
    }
  });

  it('appendPdfToCurrentNotebook handles mid-import notebook switch and deletion safely', async () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'PDF Target',
      folderId: null,
      coverColor: '#2563eb',
      template: 'blank',
      pageSize: 'a4',
    });
    const nb1Id = useAppStore.getState().activeNotebookId!;

    store.createNotebook({
      title: 'Other NB',
      folderId: null,
      coverColor: '#16a34a',
      template: 'blank',
      pageSize: 'a4',
    });
    const nb2Id = useAppStore.getState().activeNotebookId!;
    const nb2PageId = useAppStore.getState().activePageId!;

    // Switch back to nb1, start PDF append, then switch to nb2 while import is in flight
    store.selectNotebook(nb1Id);
    let resolvePdf1!: (v: { assetId: string; title: string; pages: Notebook['pages'] }) => void;
    const pdf1Promise = new Promise<{ assetId: string; title: string; pages: Notebook['pages'] }>((res) => {
      resolvePdf1 = res;
    });
    vi.mocked(importPdfFile).mockReturnValueOnce(pdf1Promise);
    const pdfFile = new File(['%PDF'], 'lecture.pdf', { type: 'application/pdf' });
    const pending1 = store.appendPdfToCurrentNotebook(pdfFile);
    store.selectNotebook(nb2Id);

    resolvePdf1({
      assetId: 'pdf-asset-1',
      title: 'lecture',
      pages: [
        {
          id: 'pdf-page-1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 28,
          pdfAssetId: 'pdf-asset-1',
          pdfPageIndex: 1,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    });
    await pending1;

    // Appended to nb1 (original target), NOT nb2; nb2 activePageId untouched
    expect(
      useAppStore.getState().notebooks.find((n) => n.id === nb1Id)?.pages.map((p) => p.id)
    ).toContain('pdf-page-1');
    expect(useAppStore.getState().notebooks.find((n) => n.id === nb2Id)?.pages).toHaveLength(1);
    expect(useAppStore.getState().activeNotebookId).toBe(nb2Id);
    expect(useAppStore.getState().activePageId).toBe(nb2PageId);

    // Now delete target notebook while import is in flight -> must abort without corrupting activePageId or showing success toast
    store.selectNotebook(nb1Id);
    let resolvePdf2!: (v: { assetId: string; title: string; pages: Notebook['pages'] }) => void;
    const pdf2Promise = new Promise<{ assetId: string; title: string; pages: Notebook['pages'] }>((res) => {
      resolvePdf2 = res;
    });
    vi.mocked(importPdfFile).mockReturnValueOnce(pdf2Promise);
    const pending2 = store.appendPdfToCurrentNotebook(pdfFile);
    store.deleteNotebook(nb1Id);
    useAppStore.getState().dismissToast();

    resolvePdf2({
      assetId: 'pdf-asset-2',
      title: 'lecture2',
      pages: [
        {
          id: 'pdf-page-orphan',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 28,
          pdfAssetId: 'pdf-asset-2',
          pdfPageIndex: 1,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    });
    await pending2;

    expect(useAppStore.getState().activeNotebookId).toBe(nb2Id);
    expect(useAppStore.getState().activePageId).toBe(nb2PageId);
    expect(useAppStore.getState().notebooks.find((n) => n.id === nb2Id)?.pages).toHaveLength(1);
    expect(useAppStore.getState().toast).toBeNull();
  });

  it('importExternalPath (.ink) adds imported notebook to openTabIds', async () => {
    const inkNb: Notebook = {
      id: 'nb-ink-tauri-1',
      title: 'Journal Note',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'blank',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      pages: [
        {
          id: 'ink-p1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 28,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    };
    vi.mocked(importMsJournalInkFromTauriPath).mockResolvedValueOnce({
      notebook: inkNb,
      omittedRasters: 0,
    });

    await useAppStore.getState().importExternalPath('C:/notes/sample.ink');
    const state = useAppStore.getState();
    expect(state.activeNotebookId).toBe(inkNb.id);
    expect(state.openTabIds).toContain(inkNb.id);
  });

  it('addImageFromFile handles notebook switch and page deletion during async compression safely', async () => {
    const store = useAppStore.getState();
    store.createNotebook({
      title: 'Image Target',
      folderId: null,
      coverColor: '#2563eb',
      template: 'blank',
      pageSize: 'a4',
    });
    const nb1Id = useAppStore.getState().activeNotebookId!;
    const nb1PageId = useAppStore.getState().activePageId!;

    store.createNotebook({
      title: 'Image Other',
      folderId: null,
      coverColor: '#16a34a',
      template: 'blank',
      pageSize: 'a4',
    });
    const nb2Id = useAppStore.getState().activeNotebookId!;

    store.selectNotebook(nb1Id, nb1PageId);

    // 1. Switch to nb2 while compressing image -> inserts into nb1 without clobbering nb2 selection
    let resolveImg1!: (v: {
      blob: Blob;
      mimeType: string;
      compressed: boolean;
      width: number;
      height: number;
    }) => void;
    vi.mocked(compressImageBlobToWebp).mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveImg1 = res;
        })
    );
    const file = new File([new Uint8Array([1, 2, 3])], 'pic.png', { type: 'image/png' });
    const p1 = store.addImageFromFile(nb1PageId, file, 40, 50);
    store.selectNotebook(nb2Id);

    resolveImg1({
      blob: file,
      mimeType: 'image/png',
      compressed: false,
      width: 200,
      height: 100,
    });
    await p1;

    expect(
      useAppStore.getState().notebooks.find((n) => n.id === nb1Id)?.pages[0].imageBlocks
    ).toHaveLength(1);
    expect(
      useAppStore.getState().notebooks.find((n) => n.id === nb2Id)?.pages[0].imageBlocks
    ).toHaveLength(0);
    expect(useAppStore.getState().selection).toBeNull();

    // 2. Delete target page while compressing -> aborts cleanly with no history push, selection, or toast
    store.selectNotebook(nb1Id, nb1PageId);
    const extraPageId = store.addPage()!;
    let resolveImg2!: (v: {
      blob: Blob;
      mimeType: string;
      compressed: boolean;
      width: number;
      height: number;
    }) => void;
    vi.mocked(compressImageBlobToWebp).mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveImg2 = res;
        })
    );
    const p2 = store.addImageFromFile(extraPageId, file, 40, 50);
    store.deletePage(extraPageId);
    const histBefore = useAppStore.getState().historyByNotebook[nb1Id]?.past.length ?? 0;
    useAppStore.getState().dismissToast();

    resolveImg2({
      blob: file,
      mimeType: 'image/png',
      compressed: false,
      width: 200,
      height: 100,
    });
    await p2;

    expect(useAppStore.getState().historyByNotebook[nb1Id]?.past.length ?? 0).toBe(histBefore);
    expect(useAppStore.getState().selection).toBeNull();
    expect(useAppStore.getState().toast).toBeNull();
  });
});
