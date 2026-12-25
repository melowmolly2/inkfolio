import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetRecord, Folder, Notebook, Stroke } from '../../types/note';

const memStore = vi.hoisted(() => ({
  notebooks: new Map<string, Notebook>(),
  folders: new Map<string, Folder>(),
  assets: new Map<string, AssetRecord>(),
  meta: new Map<string, unknown>(),
}));

vi.stubGlobal('window', {
  innerWidth: 1280,
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
});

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

import { buildFolderTreeOptions, getDescendantFolderIds } from '../../engine/folders';
import { fitImageDimensions, useAppStore } from '../useAppStore';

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
    memStore.notebooks.clear();
    memStore.folders.clear();
    memStore.assets.clear();
    memStore.meta.clear();

    useAppStore.setState({
      initialized: true,
      folders: [],
      notebooks: [],
      activeNotebookId: null,
      activePageId: null,
      historyByNotebook: {},
      selection: null,
      clipboard: null,
      activeTool: 'ballpoint',
      penPresets: [
        { id: 'preset-black', name: 'Mực đen', tool: 'ballpoint', color: '#18181b', size: 3.2, opacity: 1 },
      ],
      toast: null,
    });
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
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
    useAppStore.setState({ openTabIds: [], splitNotebookId: null, splitRatio: 0.45 });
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
});
