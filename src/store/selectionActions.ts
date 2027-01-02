import {
  computeImageSignatureFromBlob,
  renderImageBlockToOpaquePngBlob,
  type ImageSignature,
} from '../engine/imageRender';
import {
  isTauriWindowsDesktop,
  writePngBlobToNativeWindowsClipboard,
  writePngToBrowserClipboard,
  type BrowserClipboardWriteResult,
} from '../engine/osClipboard';
import {
  INFINITE_BOTTOM_MARGIN,
  INFINITE_BOTTOM_PAD,
  INFINITE_EDGE_MARGIN,
  INFINITE_EXPAND_PAD,
} from '../engine/infiniteCanvas';
import { computeBBox, computeShapeBBox } from '../engine/strokeRenderer';
import { translate, type Language } from '../i18n/translations';
import type {
  ActiveTool,
  BBox,
  ImageBlock,
  Notebook,
  Page,
  SelectionState,
  Stroke,
  TextBlock,
} from '../types/note';
import { computeUnionBBox, getImageBlockVisualBBox } from './storeHelpers';

export interface SelectionClipboard {
  strokes: Stroke[];
  textBlocks: TextBlock[];
  imageBlocks: ImageBlock[];
  copiedAt: number;
  markerSynced: boolean;
  customFormatSynced?: boolean;
  osImageSig?: ImageSignature;
}

export async function syncImageBlockToOsClipboard(
  block: ImageBlock,
  copiedAt: number,
  updateClipboardMeta: (
    patch: Partial<Pick<SelectionClipboard, 'markerSynced' | 'customFormatSynced' | 'osImageSig'>>
  ) => void,
  options?: {
    preRenderedPngBlob?: Blob | null;
    browserWritePromise?: Promise<BrowserClipboardWriteResult>;
  }
): Promise<boolean> {
  const marker = `inkfolio:selection:${copiedAt}`;
  const pngBlob = options?.preRenderedPngBlob ?? (await renderImageBlockToOpaquePngBlob(block, 2));

  if (pngBlob) {
    const sig = await computeImageSignatureFromBlob(pngBlob);
    if (sig) {
      updateClipboardMeta({ osImageSig: sig });
    }
    if (isTauriWindowsDesktop()) {
      const nativeOk = await writePngBlobToNativeWindowsClipboard(pngBlob);
      if (nativeOk) {
        updateClipboardMeta({ markerSynced: true, customFormatSynced: false });
        return true;
      }
    }
    const res = options?.browserWritePromise
      ? await options.browserWritePromise
      : await writePngToBrowserClipboard(pngBlob, marker);
    if (res.imageSynced) {
      updateClipboardMeta({
        markerSynced: true,
        customFormatSynced: res.customFormatSynced,
      });
      return true;
    }
    // Never overwrite the OS clipboard with internal marker text when an image write fails.
    return false;
  }

  // Headless / non-DOM 0-byte pdfClip fallback where canvas rendering is unavailable
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(marker);
      updateClipboardMeta({ markerSynced: true, customFormatSynced: false });
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

export interface SelectionSliceState {
  notebooks: Notebook[];
  activeNotebookId: string | null;
  activePageId: string | null;
  activeTool: ActiveTool;
  selection: SelectionState | null;
  clipboard: SelectionClipboard | null;
  language: Language;
  showToast: (message: string) => void;
  expandInfinitePage: (pageId: string, minWidth: number, minHeight: number) => void;
}

export function createSelectionActions(
  get: () => SelectionSliceState,
  set: (
    partial:
      | Partial<SelectionSliceState>
      | ((state: SelectionSliceState) => Partial<SelectionSliceState> | SelectionSliceState)
  ) => void,
  mutateActiveNotebookPages: (
    mutator: (pages: Page[], nb: Notebook) => Page[] | null,
    recordHistory?: boolean
  ) => void
) {
  return {
    setSelection: (selection: SelectionState | null) => set({ selection }),
    clearSelection: () => set({ selection: null }),

    moveSelection: (dx: number, dy: number, recordHistory = true) => {
      const sel = get().selection;
      if (!sel) return;
      let moved = false;
      mutateActiveNotebookPages((pages) => {
        if (!pages.some((p) => p.id === sel.pageId)) return null;
        moved = true;
        return pages.map((p) => {
          if (p.id !== sel.pageId) return p;
          const sSet = new Set(sel.strokeIds);
          const tSet = new Set(sel.textIds);
          const iSet = new Set(sel.imageIds);

          const strokes = p.strokes.map((s) => {
            if (!sSet.has(s.id)) return s;
            const points = s.points.map((pt) => ({ ...pt, x: pt.x + dx, y: pt.y + dy }));
            const shape = s.shape
              ? {
                  ...s.shape,
                  points: s.shape.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })),
                  cx: s.shape.cx !== undefined ? s.shape.cx + dx : undefined,
                  cy: s.shape.cy !== undefined ? s.shape.cy + dy : undefined,
                }
              : undefined;
            return {
              ...s,
              points,
              shape,
              bbox: {
                minX: s.bbox.minX + dx,
                minY: s.bbox.minY + dy,
                maxX: s.bbox.maxX + dx,
                maxY: s.bbox.maxY + dy,
              },
            };
          });

          const textBlocks = p.textBlocks.map((tb) =>
            tSet.has(tb.id) ? { ...tb, x: tb.x + dx, y: tb.y + dy } : tb
          );
          const imageBlocks = p.imageBlocks.map((ib) =>
            iSet.has(ib.id) ? { ...ib, x: ib.x + dx, y: ib.y + dy } : ib
          );
          return { ...p, strokes, textBlocks, imageBlocks };
        });
      }, recordHistory);

      if (moved) {
        set({
          selection: {
            ...sel,
            bbox: {
              minX: sel.bbox.minX + dx,
              minY: sel.bbox.minY + dy,
              maxX: sel.bbox.maxX + dx,
              maxY: sel.bbox.maxY + dy,
            },
          },
        });
      }
    },

    moveSelectionToPage: (
      targetPageId: string,
      targetMinX: number,
      targetMinY: number,
      recordHistory = true
    ) => {
      const sel = get().selection;
      if (!sel || sel.pageId === targetPageId) return;
      const dx = Math.max(0, targetMinX) - sel.bbox.minX;
      const dy = Math.max(0, targetMinY) - sel.bbox.minY;
      let movedBBox: BBox | null = null;

      mutateActiveNotebookPages((pages) => {
        const src = pages.find((p) => p.id === sel.pageId);
        const dst = pages.find((p) => p.id === targetPageId);
        if (!src || !dst) return null;

        const sSet = new Set(sel.strokeIds);
        const tSet = new Set(sel.textIds);
        const iSet = new Set(sel.imageIds);

        const movedStrokes = src.strokes
          .filter((s) => sSet.has(s.id))
          .map((s) => {
            const points = s.points.map((pt) => ({ ...pt, x: pt.x + dx, y: pt.y + dy }));
            const shape = s.shape
              ? {
                  ...s.shape,
                  points: s.shape.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })),
                  cx: s.shape.cx !== undefined ? s.shape.cx + dx : undefined,
                  cy: s.shape.cy !== undefined ? s.shape.cy + dy : undefined,
                }
              : undefined;
            return {
              ...s,
              points,
              shape,
              bbox: {
                minX: s.bbox.minX + dx,
                minY: s.bbox.minY + dy,
                maxX: s.bbox.maxX + dx,
                maxY: s.bbox.maxY + dy,
              },
            };
          });

        const movedTextBlocks = src.textBlocks
          .filter((tb) => tSet.has(tb.id))
          .map((tb) => ({ ...tb, x: tb.x + dx, y: tb.y + dy }));

        const movedImageBlocks = src.imageBlocks
          .filter((ib) => iSet.has(ib.id))
          .map((ib) => ({ ...ib, x: ib.x + dx, y: ib.y + dy }));

        if (
          movedStrokes.length === 0 &&
          movedTextBlocks.length === 0 &&
          movedImageBlocks.length === 0
        ) {
          return null;
        }

        const updatedDst: Page = {
          ...dst,
          strokes: [...dst.strokes, ...movedStrokes],
          textBlocks: [...dst.textBlocks, ...movedTextBlocks],
          imageBlocks: [...dst.imageBlocks, ...movedImageBlocks],
        };
        movedBBox = computeUnionBBox(updatedDst, sel.strokeIds, sel.textIds, sel.imageIds);

        return pages.map((p) => {
          if (p.id === sel.pageId) {
            return {
              ...p,
              strokes: p.strokes.filter((s) => !sSet.has(s.id)),
              textBlocks: p.textBlocks.filter((tb) => !tSet.has(tb.id)),
              imageBlocks: p.imageBlocks.filter((ib) => !iSet.has(ib.id)),
            };
          }
          if (p.id === targetPageId) {
            return updatedDst;
          }
          return p;
        });
      }, recordHistory);

      if (movedBBox) {
        set({
          activePageId: targetPageId,
          selection: {
            ...sel,
            pageId: targetPageId,
            bbox: movedBBox,
          },
        });
      }
    },

    scaleSelection: (
      scaleX: number,
      scaleY: number,
      anchorX: number,
      anchorY: number,
      recordHistory = true
    ) => {
      const sel = get().selection;
      if (!sel) return;
      let nextBBox: BBox | null = null;
      mutateActiveNotebookPages((pages) => {
        if (!pages.some((p) => p.id === sel.pageId)) return null;
        return pages.map((p) => {
          if (p.id !== sel.pageId) return p;
          const sSet = new Set(sel.strokeIds);
          const tSet = new Set(sel.textIds);
          const iSet = new Set(sel.imageIds);

          const tx = (v: number) => anchorX + (v - anchorX) * scaleX;
          const ty = (v: number) => anchorY + (v - anchorY) * scaleY;

          const strokes = p.strokes.map((s) => {
            if (!sSet.has(s.id)) return s;
            const points = s.points.map((pt) => ({ ...pt, x: tx(pt.x), y: ty(pt.y) }));
            const shape = s.shape
              ? {
                  ...s.shape,
                  points: s.shape.points.map((pt) => ({ x: tx(pt.x), y: ty(pt.y) })),
                  cx: s.shape.cx !== undefined ? tx(s.shape.cx) : undefined,
                  cy: s.shape.cy !== undefined ? ty(s.shape.cy) : undefined,
                  rx:
                    s.shape.rx !== undefined
                      ? Math.max(4, s.shape.rx * Math.abs(scaleX))
                      : undefined,
                  ry:
                    s.shape.ry !== undefined
                      ? Math.max(4, s.shape.ry * Math.abs(scaleY))
                      : undefined,
                }
              : undefined;
            const bbox = shape ? computeShapeBBox(shape, 10) : computeBBox(points, 8);
            return { ...s, points, shape, bbox };
          });

          const textBlocks = p.textBlocks.map((tb) =>
            tSet.has(tb.id)
              ? {
                  ...tb,
                  x: tx(tb.x),
                  y: ty(tb.y),
                  width: Math.max(120, tb.width * Math.abs(scaleX)),
                  height: Math.max(50, tb.height * Math.abs(scaleY)),
                }
              : tb
          );

          const imageBlocks = p.imageBlocks.map((ib) => {
            if (!iSet.has(ib.id)) return ib;
            const rotNorm = (((ib.rotation ?? 0) % 360) + 360) % 360;
            const isQuarterTurn = rotNorm === 90 || rotNorm === 270;
            if (isQuarterTurn) {
              const cx = ib.x + ib.width / 2;
              const cy = ib.y + ib.height / 2;
              const nextW = Math.max(48, ib.width * Math.abs(scaleY));
              const nextH = Math.max(48, ib.height * Math.abs(scaleX));
              return {
                ...ib,
                x: tx(cx) - nextW / 2,
                y: ty(cy) - nextH / 2,
                width: nextW,
                height: nextH,
              };
            }
            return {
              ...ib,
              x: tx(ib.x),
              y: ty(ib.y),
              width: Math.max(48, ib.width * Math.abs(scaleX)),
              height: Math.max(48, ib.height * Math.abs(scaleY)),
            };
          });

          const updatedPage = { ...p, strokes, textBlocks, imageBlocks };
          nextBBox = computeUnionBBox(updatedPage, sSet, tSet, iSet);
          return updatedPage;
        });
      }, recordHistory);

      if (nextBBox) {
        set({ selection: { ...sel, bbox: nextBBox } });
      }
    },

    recolorSelection: (color: string) => {
      const sel = get().selection;
      if (!sel) return;
      const sSet = new Set(sel.strokeIds);
      const tSet = new Set(sel.textIds);
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id !== sel.pageId
            ? p
            : {
                ...p,
                strokes: p.strokes.map((s) => (sSet.has(s.id) ? { ...s, color } : s)),
                textBlocks: p.textBlocks.map((tb) => (tSet.has(tb.id) ? { ...tb, color } : tb)),
              }
        )
      );
    },

    resizeSelectionStrokes: (deltaSize: number) => {
      const sel = get().selection;
      if (!sel) return;
      const sSet = new Set(sel.strokeIds);
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id !== sel.pageId
            ? p
            : {
                ...p,
                strokes: p.strokes.map((s) =>
                  sSet.has(s.id)
                    ? { ...s, size: Math.max(1.2, Math.min(24, s.size + deltaSize)) }
                    : s
                ),
              }
        )
      );
    },

    duplicateSelection: () => {
      const sel = get().selection;
      if (!sel) return;
      const sSet = new Set(sel.strokeIds);
      const tSet = new Set(sel.textIds);
      const iSet = new Set(sel.imageIds);
      const newStrokeIds: string[] = [];
      const newTextIds: string[] = [];
      const newImageIds: string[] = [];
      let newBBox: BBox | null = null;
      const offset = 24;

      mutateActiveNotebookPages((pages) => {
        if (!pages.some((p) => p.id === sel.pageId)) return null;
        return pages.map((p) => {
          if (p.id !== sel.pageId) return p;
          const dupStrokes: Stroke[] = p.strokes
            .filter((s) => sSet.has(s.id))
            .map((s) => {
              const id = `stroke-${crypto.randomUUID()}`;
              newStrokeIds.push(id);
              return {
                ...s,
                id,
                points: s.points.map((pt) => ({ ...pt, x: pt.x + offset, y: pt.y + offset })),
                shape: s.shape
                  ? {
                      ...s.shape,
                      points: s.shape.points.map((pt) => ({ x: pt.x + offset, y: pt.y + offset })),
                      cx: s.shape.cx !== undefined ? s.shape.cx + offset : undefined,
                      cy: s.shape.cy !== undefined ? s.shape.cy + offset : undefined,
                    }
                  : undefined,
                bbox: {
                  minX: s.bbox.minX + offset,
                  minY: s.bbox.minY + offset,
                  maxX: s.bbox.maxX + offset,
                  maxY: s.bbox.maxY + offset,
                },
              };
            });

          const dupTexts: TextBlock[] = p.textBlocks
            .filter((tb) => tSet.has(tb.id))
            .map((tb) => {
              const id = `txt-${crypto.randomUUID()}`;
              newTextIds.push(id);
              return { ...tb, id, x: tb.x + offset, y: tb.y + offset };
            });

          const dupImages: ImageBlock[] = p.imageBlocks
            .filter((ib) => iSet.has(ib.id))
            .map((ib) => {
              const id = `ib-${crypto.randomUUID()}`;
              newImageIds.push(id);
              return { ...ib, id, x: ib.x + offset, y: ib.y + offset };
            });

          const updatedPage = {
            ...p,
            strokes: [...p.strokes, ...dupStrokes],
            textBlocks: [...p.textBlocks, ...dupTexts],
            imageBlocks: [...p.imageBlocks, ...dupImages],
          };
          newBBox = computeUnionBBox(updatedPage, newStrokeIds, newTextIds, newImageIds);
          return updatedPage;
        });
      });

      if (
        newBBox &&
        (newStrokeIds.length > 0 || newTextIds.length > 0 || newImageIds.length > 0)
      ) {
        set({
          selection: {
            pageId: sel.pageId,
            strokeIds: newStrokeIds,
            textIds: newTextIds,
            imageIds: newImageIds,
            bbox: newBBox,
          },
        });
      }
    },

    deleteSelection: () => {
      const sel = get().selection;
      if (!sel) return;
      const sSet = new Set(sel.strokeIds);
      const tSet = new Set(sel.textIds);
      const iSet = new Set(sel.imageIds);
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id !== sel.pageId
            ? p
            : {
                ...p,
                strokes: p.strokes.filter((s) => !sSet.has(s.id)),
                textBlocks: p.textBlocks.filter((tb) => !tSet.has(tb.id)),
                imageBlocks: p.imageBlocks.filter((ib) => !iSet.has(ib.id)),
              }
        )
      );
      set({ selection: null });
    },

    copySelection: () => {
      const sel = get().selection;
      if (!sel) return;
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === sel.pageId);
      if (!page) return;
      const sSet = new Set(sel.strokeIds);
      const tSet = new Set(sel.textIds);
      const iSet = new Set(sel.imageIds);
      const strokes = structuredClone(page.strokes.filter((s) => sSet.has(s.id)));
      const textBlocks = structuredClone(page.textBlocks.filter((t) => tSet.has(t.id)));
      const imageBlocks = structuredClone(page.imageBlocks.filter((ib) => iSet.has(ib.id)));
      const copiedAt = Date.now();
      set({
        clipboard: {
          strokes,
          textBlocks,
          imageBlocks,
          copiedAt,
          markerSynced: false,
          customFormatSynced: false,
        },
      });

      const updateMeta = (
        patch: Partial<
          Pick<SelectionClipboard, 'markerSynced' | 'customFormatSynced' | 'osImageSig'>
        >
      ) => {
        set((s) =>
          s.clipboard && s.clipboard.copiedAt === copiedAt
            ? { clipboard: { ...s.clipboard, ...patch } }
            : s
        );
      };

      if (strokes.length === 0 && textBlocks.length === 0 && imageBlocks.length === 1) {
        void syncImageBlockToOsClipboard(imageBlocks[0], copiedAt, updateMeta);
      } else if (
        strokes.length + textBlocks.length + imageBlocks.length > 0 &&
        typeof navigator !== 'undefined' &&
        navigator.clipboard?.writeText
      ) {
        void navigator.clipboard
          .writeText(`inkfolio:selection:${copiedAt}`)
          .then(() => {
            updateMeta({ markerSynced: true, customFormatSynced: false });
          })
          .catch(() => {});
      }

      get().showToast(translate(get().language, 'toast.selectionCopied'));
    },

    pasteClipboard: (targetPageId?: string, anchor?: { x: number; y: number }) => {
      const clip = get().clipboard;
      if (
        !clip ||
        (clip.strokes.length === 0 &&
          clip.textBlocks.length === 0 &&
          clip.imageBlocks.length === 0)
      ) {
        return;
      }
      const pageId = targetPageId ?? get().activePageId;
      if (!pageId) return;
      const newStrokeIds: string[] = [];
      const newTextIds: string[] = [];
      const newImageIds: string[] = [];
      let newBBox: BBox | null = null;

      let srcMinX = Infinity;
      let srcMinY = Infinity;
      for (const s of clip.strokes) {
        srcMinX = Math.min(srcMinX, s.bbox.minX);
        srcMinY = Math.min(srcMinY, s.bbox.minY);
      }
      for (const tb of clip.textBlocks) {
        srcMinX = Math.min(srcMinX, tb.x);
        srcMinY = Math.min(srcMinY, tb.y);
      }
      for (const ib of clip.imageBlocks) {
        srcMinX = Math.min(srcMinX, ib.x);
        srcMinY = Math.min(srcMinY, ib.y);
      }

      const dx = anchor && Number.isFinite(srcMinX) ? Math.max(-srcMinX, anchor.x - srcMinX) : 28;
      const dy = anchor && Number.isFinite(srcMinY) ? Math.max(-srcMinY, anchor.y - srcMinY) : 28;

      mutateActiveNotebookPages((pages) => {
        if (!pages.some((p) => p.id === pageId)) return null;
        return pages.map((p) => {
          if (p.id !== pageId) return p;
          const pastedStrokes = clip.strokes.map((s) => {
            const id = `stroke-${crypto.randomUUID()}`;
            newStrokeIds.push(id);
            return {
              ...s,
              id,
              points: s.points.map((pt) => ({ ...pt, x: pt.x + dx, y: pt.y + dy })),
              shape: s.shape
                ? {
                    ...s.shape,
                    points: s.shape.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })),
                    cx: s.shape.cx !== undefined ? s.shape.cx + dx : undefined,
                    cy: s.shape.cy !== undefined ? s.shape.cy + dy : undefined,
                  }
                : undefined,
              bbox: {
                minX: s.bbox.minX + dx,
                minY: s.bbox.minY + dy,
                maxX: s.bbox.maxX + dx,
                maxY: s.bbox.maxY + dy,
              },
            };
          });
          const pastedTexts = clip.textBlocks.map((tb) => {
            const id = `txt-${crypto.randomUUID()}`;
            newTextIds.push(id);
            return { ...tb, id, x: tb.x + dx, y: tb.y + dy };
          });
          const pastedImages = clip.imageBlocks.map((ib) => {
            const id = `ib-${crypto.randomUUID()}`;
            newImageIds.push(id);
            return { ...ib, id, x: ib.x + dx, y: ib.y + dy };
          });
          const updated = {
            ...p,
            strokes: [...p.strokes, ...pastedStrokes],
            textBlocks: [...p.textBlocks, ...pastedTexts],
            imageBlocks: [...p.imageBlocks, ...pastedImages],
          };
          newBBox = computeUnionBBox(updated, newStrokeIds, newTextIds, newImageIds);
          return updated;
        });
      });

      if (newBBox) {
        set({
          activeTool: 'lasso',
          selection: {
            pageId,
            strokeIds: newStrokeIds,
            textIds: newTextIds,
            imageIds: newImageIds,
            bbox: newBBox,
          },
        });
        const pastedBox: BBox = newBBox;
        const activeNb = get().notebooks.find((n) => n.id === get().activeNotebookId);
        const pastedPage = activeNb?.pages.find((p) => p.id === pageId);
        if (
          activeNb?.defaultPageSize === 'infinite' &&
          pastedPage &&
          (pastedBox.maxX >= pastedPage.width - INFINITE_EDGE_MARGIN ||
            pastedBox.maxY >= pastedPage.height - INFINITE_BOTTOM_MARGIN)
        ) {
          get().expandInfinitePage(
            pageId,
            pastedBox.maxX + INFINITE_EXPAND_PAD,
            pastedBox.maxY + INFINITE_BOTTOM_PAD
          );
        }
      }
    },

    selectTextBlock: (pageId: string, textId: string) => {
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === pageId);
      const tb = page?.textBlocks.find((item) => item.id === textId);
      if (!tb) return;
      set({
        activePageId: pageId,
        selection: {
          pageId,
          strokeIds: [],
          textIds: [tb.id],
          imageIds: [],
          bbox: {
            minX: tb.x,
            minY: tb.y,
            maxX: tb.x + tb.width,
            maxY: tb.y + tb.height,
          },
        },
      });
    },

    selectImageBlock: (pageId: string, imageId: string) => {
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === pageId);
      const img = page?.imageBlocks.find((ib) => ib.id === imageId);
      if (!img) return;
      set({
        activePageId: pageId,
        selection: {
          pageId,
          strokeIds: [],
          textIds: [],
          imageIds: [img.id],
          bbox: getImageBlockVisualBBox(img),
        },
      });
    },

    copyImageBlock: async (pageId: string, imageId: string) => {
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === pageId);
      const img = page?.imageBlocks.find((ib) => ib.id === imageId);
      if (!img) return;
      const cloned = structuredClone(img);
      const copiedAt = Date.now();
      set({
        clipboard: {
          strokes: [],
          textBlocks: [],
          imageBlocks: [cloned],
          copiedAt,
          markerSynced: false,
          customFormatSynced: false,
        },
      });

      await syncImageBlockToOsClipboard(cloned, copiedAt, (patch) => {
        set((s) =>
          s.clipboard && s.clipboard.copiedAt === copiedAt
            ? { clipboard: { ...s.clipboard, ...patch } }
            : s
        );
      });
      get().showToast(translate(get().language, 'toast.imageCopied'));
    },
  };
}
