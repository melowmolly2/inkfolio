import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderMarkdownWithMath } from '../../../engine/markdownMath';
import { hasMermaidCodeBlock, MERMAID_SNIPPET } from '../../../engine/mermaidRender';
import { useAppStore } from '../../../store/useAppStore';
import { buildPastedTextBlock, handleWindowPasteEvent } from '../canvasClipboard';

describe('paste plain text -> TextBlock', () => {
  it('computes sensible clamped dimensions for pasted text', () => {
    const block = buildPastedTextBlock('Hello InkFolio\nLine 2', 794, 1123, 700, 1080);
    expect(block.content).toBe('Hello InkFolio\nLine 2');
    expect(block.width).toBeGreaterThanOrEqual(240);
    expect(block.height).toBeGreaterThanOrEqual(64);
    expect(block.x + block.width).toBeLessThanOrEqual(794 - 12);
    expect(block.y + block.height).toBeLessThanOrEqual(1123 - 12);
  });

  it('creates a TextBlock on Ctrl+V with external plain text', () => {
    const addTextFromClipboard = vi.fn();
    const pasteClipboard = vi.fn();
    const addImageFromFile = vi.fn(async () => {});
    const preventDefault = vi.fn();

    const fakeEvent = {
      target: null,
      preventDefault,
      clipboardData: {
        items: [],
        getData: (mime: string) => (mime === 'text/plain' ? 'Định lý Cauchy' : ''),
      },
    } as unknown as ClipboardEvent;

    handleWindowPasteEvent(fakeEvent, {
      targetPageId: 'page-1',
      getInternalClip: () => null,
      pasteClipboard,
      addImageFromFile,
      addTextFromClipboard,
    });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(addTextFromClipboard).toHaveBeenCalledWith('page-1', 'Định lý Cauchy');
    expect(pasteClipboard).not.toHaveBeenCalled();
  });

  it('prefers internal InkFolio selection when inkfolio:selection marker is present', () => {
    const addTextFromClipboard = vi.fn();
    const pasteClipboard = vi.fn();
    const addImageFromFile = vi.fn(async () => {});
    const preventDefault = vi.fn();

    const fakeEvent = {
      target: null,
      preventDefault,
      clipboardData: {
        items: [],
        getData: (mime: string) => (mime === 'text/plain' ? 'inkfolio:selection:123' : ''),
      },
    } as unknown as ClipboardEvent;

    handleWindowPasteEvent(fakeEvent, {
      targetPageId: 'page-1',
      getInternalClip: () => ({
        strokes: [],
        textBlocks: [],
        imageBlocks: [],
        bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
        copiedAt: Date.now(),
        markerSynced: true,
        customFormatSynced: false,
      }),
      pasteClipboard,
      addImageFromFile,
      addTextFromClipboard,
    });

    expect(pasteClipboard).toHaveBeenCalledWith('page-1');
    expect(addTextFromClipboard).not.toHaveBeenCalled();
  });
});

describe('cross-page block movement in store', () => {
  beforeEach(() => {
    useAppStore.setState({
      notebooks: [
        {
          id: 'nb-cross',
          title: 'Cross Page Test',
          folderId: null,
          tags: [],
          coverColor: '#2563eb',
          defaultTemplate: 'blank',
          defaultPageSize: 'a4',
          starred: false,
          createdAt: 1,
          updatedAt: 1,
          pages: [
            {
              id: 'p1',
              width: 794,
              height: 1123,
              template: 'blank',
              lineSpacing: 28,
              strokes: [],
              textBlocks: [
                {
                  id: 'tb-1',
                  x: 50,
                  y: 60,
                  width: 240,
                  height: 80,
                  content: 'Move me',
                  fontSize: 16,
                  color: '#1e293b',
                  bgColor: 'transparent',
                },
              ],
              imageBlocks: [
                {
                  id: 'ib-1',
                  assetId: 'asset-1',
                  x: 40,
                  y: 40,
                  width: 180,
                  height: 120,
                  rotation: 0,
                  opacity: 1,
                },
              ],
            },
            {
              id: 'p2',
              width: 794,
              height: 1123,
              template: 'blank',
              lineSpacing: 28,
              strokes: [],
              textBlocks: [],
              imageBlocks: [],
            },
          ],
        },
      ],
      activeNotebookId: 'nb-cross',
      activePageId: 'p1',
      historyByNotebook: {},
    });
  });

  it('moves TextBlock and ImageBlock from page 1 to page 2 and supports undo', () => {
    const st = useAppStore.getState();
    st.moveTextBlockToPage('p1', 'p2', 'tb-1', 120, 200, true);
    st.moveImageBlockToPage('p1', 'p2', 'ib-1', 150, 250, true);

    const afterMove = useAppStore.getState().notebooks[0];
    expect(afterMove.pages[0].textBlocks).toHaveLength(0);
    expect(afterMove.pages[0].imageBlocks).toHaveLength(0);
    expect(afterMove.pages[1].textBlocks).toHaveLength(1);
    expect(afterMove.pages[1].textBlocks[0]).toMatchObject({ id: 'tb-1', x: 120, y: 200 });
    expect(afterMove.pages[1].imageBlocks).toHaveLength(1);
    expect(afterMove.pages[1].imageBlocks[0]).toMatchObject({ id: 'ib-1', x: 150, y: 250 });

    useAppStore.getState().undo();
    const afterUndoImage = useAppStore.getState().notebooks[0];
    expect(afterUndoImage.pages[0].imageBlocks).toHaveLength(1);
    expect(afterUndoImage.pages[1].imageBlocks).toHaveLength(0);
  });

  it('moves a mixed Lasso selection (stroke + TextBlock + ImageBlock) from page 1 to page 2 and supports undo', () => {
    useAppStore.setState((s) => ({
      notebooks: s.notebooks.map((nb) => ({
        ...nb,
        pages: nb.pages.map((p) =>
          p.id === 'p1'
            ? {
                ...p,
                strokes: [
                  {
                    id: 'st-1',
                    tool: 'ballpoint',
                    color: '#111111',
                    size: 3,
                    opacity: 1,
                    points: [
                      { x: 20, y: 30, pressure: 0.5, tiltX: 0, tiltY: 0, t: 1 },
                      { x: 60, y: 70, pressure: 0.5, tiltX: 0, tiltY: 0, t: 2 },
                    ],
                    bbox: { minX: 20, minY: 30, maxX: 60, maxY: 70 },
                  },
                ],
              }
            : p
        ),
      })),
      selection: {
        pageId: 'p1',
        strokeIds: ['st-1'],
        textIds: ['tb-1'],
        imageIds: ['ib-1'],
        bbox: { minX: 10, minY: 10, maxX: 220, maxY: 160 },
      },
    }));

    useAppStore.getState().moveSelectionToPage('p2', 110, 210, true);

    const stateAfter = useAppStore.getState();
    const nb = stateAfter.notebooks[0];
    expect(nb.pages[0].strokes).toHaveLength(0);
    expect(nb.pages[0].textBlocks).toHaveLength(0);
    expect(nb.pages[0].imageBlocks).toHaveLength(0);
    expect(nb.pages[1].strokes).toHaveLength(1);
    expect(nb.pages[1].strokes[0].points[0]).toMatchObject({ x: 120, y: 230 });
    expect(nb.pages[1].textBlocks).toHaveLength(1);
    expect(nb.pages[1].textBlocks[0]).toMatchObject({ id: 'tb-1', x: 150, y: 260 });
    expect(nb.pages[1].imageBlocks).toHaveLength(1);
    expect(nb.pages[1].imageBlocks[0]).toMatchObject({ id: 'ib-1', x: 140, y: 240 });
    expect(stateAfter.activePageId).toBe('p2');
    expect(stateAfter.selection?.pageId).toBe('p2');

    useAppStore.getState().undo();
    const nbAfterUndo = useAppStore.getState().notebooks[0];
    expect(nbAfterUndo.pages[0].strokes).toHaveLength(1);
    expect(nbAfterUndo.pages[0].textBlocks).toHaveLength(1);
    expect(nbAfterUndo.pages[0].imageBlocks).toHaveLength(1);
    expect(nbAfterUndo.pages[1].strokes).toHaveLength(0);
  });
});

describe('Mermaid block detection in Markdown output', () => {
  it('emits language-mermaid fenced block for Mermaid snippet and not for plain code', () => {
    const mmdHtml = renderMarkdownWithMath(MERMAID_SNIPPET);
    expect(hasMermaidCodeBlock(mmdHtml)).toBe(true);

    const jsHtml = renderMarkdownWithMath('```ts\nconst x = 1;\n```');
    expect(hasMermaidCodeBlock(jsHtml)).toBe(false);
  });
});
