import { compressImageBlobToWebp } from '../engine/imageRender';
import {
  INFINITE_BOTTOM_MARGIN,
  INFINITE_BOTTOM_PAD,
  INFINITE_EDGE_MARGIN,
  INFINITE_EXPAND_PAD,
  INFINITE_MAX_HEIGHT,
  INFINITE_MAX_WIDTH,
  INFINITE_STEP,
  computeInfiniteExpansion,
  shiftPageContent,
} from '../engine/infiniteCanvas';
import {
  clampLineSpacing,
  findExactSpacingPreset,
  getSpacingForTemplate,
} from '../engine/paperRenderer';
import {
  createStampStrokes,
  instantiateCustomStampStrokes,
  type StampKind,
} from '../engine/stamps';
import { hitTestStroke, splitStrokeByEraser } from '../engine/strokeRenderer';
import { queryStrokeIndexSetInRect, queryStrokesInRect } from '../engine/spatialIndex';
import { translate } from '../i18n/translations';
import { saveAsset } from '../storage/db';
import {
  PAGE_DIMENSIONS,
  type AudioRecording,
  type BBox,
  type EraserMode,
  type ImageBlock,
  type Notebook,
  type Page,
  type PaperTemplate,
  type Stroke,
  type TapeBlock,
  type TextBlock,
} from '../types/note';
import { scheduleNotebookSave } from './saveScheduler';
import { syncImageBlockToOsClipboard } from './selectionActions';
import {
  MAX_HISTORY,
  clonePages,
  fitImageDimensions,
  getImageBlockVisualBBox,
  pruneHistoryMap,
  reconcileSelectionWithPage,
} from './storeHelpers';
import type { MutateActiveNotebookPages, StoreGet, StoreSet } from './storeTypes';

export function createPageAndContentActions(
  get: StoreGet,
  set: StoreSet,
  mutateActiveNotebookPages: MutateActiveNotebookPages
) {
  const syncSelectionAfterPageEdit = (pageId: string) => {
    const state = get();
    const sel = state.selection;
    if (!sel || sel.pageId !== pageId) return;
    const nb = state.notebooks.find((n) => n.id === state.activeNotebookId);
    const page = nb?.pages.find((p) => p.id === pageId);
    const nextSelection = reconcileSelectionWithPage(sel, page);
    if (
      nextSelection === null ||
      nextSelection.strokeIds.length !== sel.strokeIds.length ||
      nextSelection.textIds.length !== sel.textIds.length ||
      nextSelection.imageIds.length !== sel.imageIds.length ||
      nextSelection.bbox.minX !== sel.bbox.minX ||
      nextSelection.bbox.minY !== sel.bbox.minY ||
      nextSelection.bbox.maxX !== sel.bbox.maxX ||
      nextSelection.bbox.maxY !== sel.bbox.maxY
    ) {
      set({ selection: nextSelection });
    }
  };

  return {
    setTapeColor: (color: string) => set({ tapeColor: color }),

    addTapeBlock: (pageId: string, block: Omit<TapeBlock, 'id'>) => {
      const id = `tape-${crypto.randomUUID()}`;
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId ? { ...p, tapeBlocks: [...(p.tapeBlocks ?? []), { ...block, id }] } : p
        )
      );
      return id;
    },

    toggleTapeRevealed: (pageId: string, tapeId: string) => {
      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) =>
            p.id === pageId
              ? {
                  ...p,
                  tapeBlocks: (p.tapeBlocks ?? []).map((tb) =>
                    tb.id === tapeId ? { ...tb, revealed: !tb.revealed } : tb
                  ),
                }
              : p
          ),
        false
      );
    },

    setAllTapesRevealed: (pageId: string, revealed: boolean) => {
      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) =>
            p.id === pageId && (p.tapeBlocks?.length ?? 0) > 0
              ? {
                  ...p,
                  tapeBlocks: (p.tapeBlocks ?? []).map((tb) => ({ ...tb, revealed })),
                }
              : p
          ),
        false
      );
    },

    deleteTapeBlock: (pageId: string, tapeId: string) => {
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId
            ? { ...p, tapeBlocks: (p.tapeBlocks ?? []).filter((tb) => tb.id !== tapeId) }
            : p
        )
      );
    },

    setAudioPlaybackTime: (ts: number | null) => set({ audioPlaybackTime: ts }),

    setAudioPlaybackRecordingId: (recId: string | null) =>
      set({ audioPlaybackRecordingId: recId }),

    setAudioReplayInkEnabled: (enabled: boolean) =>
      set({ audioReplayInkEnabled: enabled }),

    setActiveAudioRecording: (
      rec: { id: string; pageId: string; startedAt: number } | null
    ) => set({ activeAudioRecording: rec }),

    requestAudioSeek: (
      pageId: string,
      timestamp: number,
      recordingId?: string,
      offsetMs?: number
    ) =>
      set((s) => ({
        audioSeekRequest: {
          pageId,
          timestamp,
          recordingId,
          offsetMs,
          seq: (s.audioSeekRequest?.seq ?? 0) + 1,
        },
      })),

    setActivePage: (pageId: string) => set({ activePageId: pageId }),

    addPage: (afterPageId?: string, template?: PaperTemplate) => {
      let createdId: string | null = null;
      mutateActiveNotebookPages((pages, nb) => {
        const refPage = pages.find((p) => p.id === afterPageId) ?? pages[pages.length - 1];
        const dim = PAGE_DIMENSIONS[nb.defaultPageSize];
        const tpl =
          template ??
          (refPage && !refPage.pdfAssetId ? refPage.template : nb.defaultTemplate);
        const lineSpacing =
          refPage && !refPage.pdfAssetId
            ? (refPage.lineSpacing ?? getSpacingForTemplate(tpl, 'medium'))
            : clampLineSpacing(nb.defaultLineSpacing ?? getSpacingForTemplate(tpl, 'medium'));
        const newPage: Page = {
          id: `page-${crypto.randomUUID()}`,
          width: refPage?.width ?? dim.width,
          height: refPage?.height ?? dim.height,
          template: tpl,
          lineSpacing,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        };
        createdId = newPage.id;
        if (!afterPageId) return [...pages, newPage];
        const idx = pages.findIndex((p) => p.id === afterPageId);
        if (idx === -1) return [...pages, newPage];
        const next = [...pages];
        next.splice(idx + 1, 0, newPage);
        return next;
      });
      if (createdId) set({ activePageId: createdId });
      return createdId;
    },

    addPageBefore: (beforePageId: string, template?: PaperTemplate) => {
      let createdId: string | null = null;
      mutateActiveNotebookPages((pages, nb) => {
        const refPage = pages.find((p) => p.id === beforePageId) ?? pages[0];
        const dim = PAGE_DIMENSIONS[nb.defaultPageSize];
        const tpl =
          template ??
          (refPage && !refPage.pdfAssetId ? refPage.template : nb.defaultTemplate);
        const lineSpacing =
          refPage && !refPage.pdfAssetId
            ? (refPage.lineSpacing ?? getSpacingForTemplate(tpl, 'medium'))
            : clampLineSpacing(nb.defaultLineSpacing ?? getSpacingForTemplate(tpl, 'medium'));
        const newPage: Page = {
          id: `page-${crypto.randomUUID()}`,
          width: refPage?.width ?? dim.width,
          height: refPage?.height ?? dim.height,
          template: tpl,
          lineSpacing,
          strokes: [],
          textBlocks: [],
          imageBlocks: [],
        };
        createdId = newPage.id;
        const idx = pages.findIndex((p) => p.id === beforePageId);
        if (idx === -1) return [newPage, ...pages];
        const next = [...pages];
        next.splice(idx, 0, newPage);
        return next;
      });
      if (createdId) set({ activePageId: createdId });
      return createdId;
    },

    autoAppendLastPage: () => {
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      if (!nb || nb.pages.length === 0) return;
      const last = nb.pages[nb.pages.length - 1];
      // Avoid appending if last page is already empty
      if (
        !last.pdfAssetId &&
        last.strokes.length === 0 &&
        last.textBlocks.length === 0 &&
        last.imageBlocks.length === 0 &&
        (last.tapeBlocks?.length ?? 0) === 0
      ) {
        return;
      }
      const newPageId = get().addPage(last.id);
      if (newPageId) {
        get().showToast(translate(get().language, 'toast.autoPageAdded'));
      }
    },

    duplicatePage: (pageId: string) => {
      mutateActiveNotebookPages((pages) => {
        const idx = pages.findIndex((p) => p.id === pageId);
        if (idx === -1) return null;
        const copy: Page = {
          ...clonePages([pages[idx]])[0],
          id: `page-${crypto.randomUUID()}`,
        };
        const next = [...pages];
        next.splice(idx + 1, 0, copy);
        return next;
      });
    },

    deletePage: (pageId: string) => {
      let nextActive: string | null = get().activePageId;
      let deleted = false;
      mutateActiveNotebookPages((pages) => {
        if (pages.length <= 1) return null;
        const idx = pages.findIndex((p) => p.id === pageId);
        if (idx === -1) return null;
        deleted = true;
        const filtered = pages.filter((p) => p.id !== pageId);
        if (nextActive === pageId) {
          nextActive = filtered[Math.min(idx, filtered.length - 1)]?.id ?? filtered[0]?.id ?? null;
        }
        return filtered;
      });
      if (deleted) {
        set((s) => ({
          activePageId: nextActive,
          selection: s.selection?.pageId === pageId ? null : s.selection,
        }));
      }
    },

    togglePageBookmark: (pageId: string) => {
      let marked = false;
      mutateActiveNotebookPages((pages) =>
        pages.map((p) => {
          if (p.id !== pageId) return p;
          marked = !p.bookmarked;
          return { ...p, bookmarked: marked };
        })
      );
      get().showToast(
        translate(get().language, marked ? 'toast.pageBookmarked' : 'toast.pageUnbookmarked')
      );
    },

    setPageBookmarkTitle: (pageId: string, title: string) => {
      const cleaned = title.trim();
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId
            ? {
                ...p,
                bookmarked: cleaned ? true : p.bookmarked,
                bookmarkTitle: cleaned || undefined,
              }
            : p
        )
      );
    },

    expandInfinitePage: (pageId: string, minWidth: number, minHeight: number) => {
      mutateActiveNotebookPages(
        (pages, nb) => {
          if (nb.defaultPageSize !== 'infinite') return null;
          let changed = false;
          const next = pages.map((p) => {
            if (p.id !== pageId) return p;
            const nextW = Math.min(
              INFINITE_MAX_WIDTH,
              Math.max(p.width, Math.ceil(minWidth / INFINITE_STEP) * INFINITE_STEP)
            );
            const nextH = Math.min(
              INFINITE_MAX_HEIGHT,
              Math.max(p.height, Math.ceil(minHeight / INFINITE_STEP) * INFINITE_STEP)
            );
            if (nextW === p.width && nextH === p.height) return p;
            changed = true;
            return { ...p, width: nextW, height: nextH };
          });
          return changed ? next : null;
        },
        false
      );
    },

    expandInfinitePageBounds: (pageId: string, box: BBox) => {
      let result = { padLeft: 0, padTop: 0 };
      mutateActiveNotebookPages(
        (pages, nb) => {
          if (nb.defaultPageSize !== 'infinite') return null;
          let changed = false;
          const next = pages.map((p) => {
            if (p.id !== pageId) return p;
            const exp = computeInfiniteExpansion(p.width, p.height, box);
            if (!exp) return p;
            changed = true;
            result = { padLeft: exp.padLeft, padTop: exp.padTop };
            const shifted = shiftPageContent(p, exp.padLeft, exp.padTop);
            return { ...shifted, width: exp.nextWidth, height: exp.nextHeight };
          });
          return changed ? next : null;
        },
        false
      );
      if (result.padLeft > 0 || result.padTop > 0) {
        const sel = get().selection;
        if (sel && sel.pageId === pageId) {
          set({
            selection: {
              ...sel,
              bbox: {
                minX: sel.bbox.minX + result.padLeft,
                minY: sel.bbox.minY + result.padTop,
                maxX: sel.bbox.maxX + result.padLeft,
                maxY: sel.bbox.maxY + result.padTop,
              },
            },
          });
        }
      }
      return result;
    },

    addAudioRecording: (
      pageId: string,
      recording: AudioRecording,
      targetNotebookId?: string
    ) => {
      const nbId = targetNotebookId ?? get().activeNotebookId;
      if (!nbId) return;
      const state = get();
      const targetNb = state.notebooks.find((n) => n.id === nbId);
      if (!targetNb) return;
      if (!targetNb.pages.some((p) => p.id === pageId)) return;
      const nextPages = targetNb.pages.map((p) =>
        p.id === pageId
          ? { ...p, audioRecordings: [...(p.audioRecordings ?? []), recording] }
          : p
      );
      const updatedNb: Notebook = {
        ...targetNb,
        pages: nextPages,
        updatedAt: Date.now(),
      };
      const prevHist = state.historyByNotebook[nbId] ?? { past: [], future: [] };
      const nextPast = [...prevHist.past, targetNb.pages].slice(-40);
      set({
        notebooks: state.notebooks.map((n) => (n.id === nbId ? updatedNb : n)),
        historyByNotebook: {
          ...state.historyByNotebook,
          [nbId]: { past: nextPast, future: [] },
        },
      });
      scheduleNotebookSave(updatedNb, get, set);
      get().showToast(translate(get().language, 'toast.audioSaved', { name: recording.name }));
    },

    deleteAudioRecording: (pageId: string, recordingId: string) => {
      mutateActiveNotebookPages((pages) =>
        pages.map((p) => {
          if (p.id !== pageId) return p;
          return {
            ...p,
            audioRecordings: (p.audioRecordings ?? []).filter((r) => r.id !== recordingId),
          };
        })
      );
      // Keep the IndexedDB audio blob intact while this deletion remains undoable;
      // unreferenced blobs are cleaned up by pruneOrphanAssets on next startup.
      get().showToast(translate(get().language, 'toast.audioDeleted'));
    },

    reorderPage: (pageId: string, toIndex: number) => {
      mutateActiveNotebookPages((pages) => {
        const fromIndex = pages.findIndex((p) => p.id === pageId);
        if (fromIndex === -1 || toIndex < 0 || toIndex >= pages.length || fromIndex === toIndex) {
          return null;
        }
        const next = [...pages];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        return next;
      });
    },

    setPageTemplate: (pageId: string, template: PaperTemplate) => {
      let updatedNonPdf = false;
      let nextDefaultSpacing: number | undefined;
      mutateActiveNotebookPages((pages) => {
        let changed = false;
        const next = pages.map((p) => {
          if (p.id !== pageId) return p;
          if (p.template === template && !p.customTemplateAssetId) return p;
          changed = true;
          if (!p.pdfAssetId) updatedNonPdf = true;
          const isRuledScale = (t: PaperTemplate) =>
            t === 'ruled' || t === 'cornell' || t === 'isometric' || t === 'two-column';
          const isGridScale = (t: PaperTemplate) => t === 'grid' || t === 'dot';
          let nextSpacing: number;
          if (template === 'blank') {
            nextSpacing = p.lineSpacing;
          } else if (p.template === 'blank') {
            nextSpacing = getSpacingForTemplate(template, 'medium');
          } else if (
            (isRuledScale(p.template) && isRuledScale(template)) ||
            (isGridScale(p.template) && isGridScale(template))
          ) {
            nextSpacing = clampLineSpacing(p.lineSpacing || getSpacingForTemplate(template, 'medium'));
          } else {
            const exact = findExactSpacingPreset(p.template, p.lineSpacing);
            if (exact) {
              nextSpacing = getSpacingForTemplate(template, exact);
            } else {
              const oldMed = getSpacingForTemplate(p.template, 'medium') || 28;
              const newMed = getSpacingForTemplate(template, 'medium') || 28;
              const ratio = newMed / oldMed;
              nextSpacing = clampLineSpacing(Math.round((p.lineSpacing || oldMed) * ratio));
            }
          }
          if (!p.pdfAssetId) nextDefaultSpacing = nextSpacing;
          return {
            ...p,
            template,
            customTemplateAssetId: undefined,
            lineSpacing: nextSpacing,
          };
        });
        return changed ? next : null;
      });
      if (updatedNonPdf) {
        const state = get();
        const activeNb = state.notebooks.find((n) => n.id === state.activeNotebookId);
        if (
          activeNb &&
          (activeNb.defaultTemplate !== template ||
            (nextDefaultSpacing !== undefined &&
              activeNb.defaultLineSpacing !== nextDefaultSpacing))
        ) {
          const updatedNb: Notebook = {
            ...activeNb,
            defaultTemplate: template,
            ...(nextDefaultSpacing !== undefined
              ? { defaultLineSpacing: nextDefaultSpacing }
              : {}),
            updatedAt: Date.now(),
          };
          set({
            notebooks: state.notebooks.map((n) => (n.id === updatedNb.id ? updatedNb : n)),
          });
          scheduleNotebookSave(updatedNb, get, set);
        }
      }
    },

    applyCustomPaperTemplate: (pageId: string, templateId: string) => {
      const tpl = get().customPaperTemplates.find((item) => item.id === templateId);
      if (!tpl) return;
      mutateActiveNotebookPages((pages) => {
        let changed = false;
        const next = pages.map((p) => {
          if (p.id !== pageId) return p;
          if (p.customTemplateAssetId === tpl.assetId && p.template === 'blank') return p;
          changed = true;
          return {
            ...p,
            template: 'blank' as PaperTemplate,
            customTemplateAssetId: tpl.assetId,
          };
        });
        return changed ? next : null;
      });
    },

    setPageLineSpacing: (pageId: string, lineSpacing: number, recordHistory = true) => {
      const clamped = clampLineSpacing(lineSpacing);
      mutateActiveNotebookPages((pages) => {
        let changed = false;
        const next = pages.map((p) => {
          if (p.id !== pageId || p.lineSpacing === clamped) return p;
          changed = true;
          return { ...p, lineSpacing: clamped };
        });
        return changed ? next : null;
      }, recordHistory);
    },

    addStroke: (pageId: string, stroke: Stroke) => {
      mutateActiveNotebookPages((pages) =>
        pages.map((p) => (p.id === pageId ? { ...p, strokes: [...p.strokes, stroke] } : p))
      );
    },

    addStrokes: (pageId: string, strokes: Stroke[]) => {
      if (strokes.length === 0) return;
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId ? { ...p, strokes: [...p.strokes, ...strokes] } : p
        )
      );
    },

    insertStamp: (pageId: string, kind: StampKind, cx?: number, cy?: number) => {
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === pageId);
      if (!page) return;
      const color = get().toolConfigs.ballpoint.color;

      const marginX = Math.min(120, page.width / 2);
      const marginY = Math.min(120, page.height / 2);
      let targetX = Math.max(marginX, Math.min(page.width - marginX, cx ?? page.width / 2));
      let targetY = Math.max(marginY, Math.min(page.height - marginY, cy ?? page.height / 2));

      // Offset slightly if inserting repeatedly at the same spot as the active selection
      const prevSel = get().selection;
      if (prevSel && prevSel.pageId === pageId) {
        const selCx = (prevSel.bbox.minX + prevSel.bbox.maxX) / 2;
        const selCy = (prevSel.bbox.minY + prevSel.bbox.maxY) / 2;
        if (Math.hypot(selCx - targetX, selCy - targetY) < 16) {
          targetX = Math.min(page.width - marginX, targetX + 24);
          targetY = Math.min(page.height - marginY, targetY + 24);
        }
      }

      const strokes = createStampStrokes(kind, targetX, targetY, color);
      mutateActiveNotebookPages((pages) =>
        pages.map((p) => (p.id === pageId ? { ...p, strokes: [...p.strokes, ...strokes] } : p))
      );

      if (strokes.length > 0) {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const s of strokes) {
          if (s.bbox.minX < minX) minX = s.bbox.minX;
          if (s.bbox.minY < minY) minY = s.bbox.minY;
          if (s.bbox.maxX > maxX) maxX = s.bbox.maxX;
          if (s.bbox.maxY > maxY) maxY = s.bbox.maxY;
        }
        set({
          activePageId: pageId,
          selection: {
            pageId,
            strokeIds: strokes.map((s) => s.id),
            textIds: [],
            imageIds: [],
            bbox: { minX, minY, maxX, maxY },
          },
        });
      }

      get().showToast(translate(get().language, 'toast.stampInserted'));
    },

    insertCustomStamp: (pageId: string, stampId: string, cx?: number, cy?: number) => {
      const state = get();
      const stamp = state.customStamps.find((st) => st.id === stampId);
      const nb = state.notebooks.find((n) => n.id === state.activeNotebookId);
      const page = nb?.pages.find((p) => p.id === pageId);
      if (!stamp || !page) return;

      const marginX = Math.min(Math.max(48, stamp.width / 2 + 12), page.width / 2);
      const marginY = Math.min(Math.max(48, stamp.height / 2 + 12), page.height / 2);
      let targetX = Math.max(marginX, Math.min(page.width - marginX, cx ?? page.width / 2));
      let targetY = Math.max(marginY, Math.min(page.height - marginY, cy ?? page.height / 2));

      const prevSel = state.selection;
      if (prevSel && prevSel.pageId === pageId) {
        const selCx = (prevSel.bbox.minX + prevSel.bbox.maxX) / 2;
        const selCy = (prevSel.bbox.minY + prevSel.bbox.maxY) / 2;
        if (Math.hypot(selCx - targetX, selCy - targetY) < 16) {
          targetX = Math.min(page.width - marginX, targetX + 24);
          targetY = Math.min(page.height - marginY, targetY + 24);
        }
      }

      const strokes = instantiateCustomStampStrokes(stamp, targetX, targetY);
      if (strokes.length === 0) return;

      mutateActiveNotebookPages((pages) =>
        pages.map((p) => (p.id === pageId ? { ...p, strokes: [...p.strokes, ...strokes] } : p))
      );

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const s of strokes) {
        if (s.bbox.minX < minX) minX = s.bbox.minX;
        if (s.bbox.minY < minY) minY = s.bbox.minY;
        if (s.bbox.maxX > maxX) maxX = s.bbox.maxX;
        if (s.bbox.maxY > maxY) maxY = s.bbox.maxY;
      }
      set({
        activePageId: pageId,
        activeTool: 'lasso',
        selection: {
          pageId,
          strokeIds: strokes.map((s) => s.id),
          textIds: [],
          imageIds: [],
          bbox: { minX, minY, maxX, maxY },
        },
      });

      get().showToast(translate(get().language, 'toast.stampInserted'));
    },

    eraseStrokesByIds: (pageId: string, strokeIds: string[], recordHistory = true) => {
      if (strokeIds.length === 0) return;
      const idSet = new Set(strokeIds);
      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) =>
            p.id === pageId
              ? { ...p, strokes: p.strokes.filter((s) => !idSet.has(s.id)) }
              : p
          ),
        recordHistory
      );
      syncSelectionAfterPageEdit(pageId);
    },

    eraseStrokesAtPoints: (
      pageId: string,
      points: { x: number; y: number }[],
      radius = 12,
      mode: EraserMode = 'stroke',
      recordHistory = true
    ) => {
      if (points.length === 0) return false;
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === pageId);
      if (!page) return false;

      let pMinX = Infinity;
      let pMinY = Infinity;
      let pMaxX = -Infinity;
      let pMaxY = -Infinity;
      for (const pt of points) {
        if (pt.x < pMinX) pMinX = pt.x;
        if (pt.y < pMinY) pMinY = pt.y;
        if (pt.x > pMaxX) pMaxX = pt.x;
        if (pt.y > pMaxY) pMaxY = pt.y;
      }

      if (mode === 'partial') {
        const candidateIndices = queryStrokeIndexSetInRect(
          page.strokes,
          pMinX - radius,
          pMinY - radius,
          pMaxX + radius,
          pMaxY + radius
        );
        if (candidateIndices && candidateIndices.size === 0) return false;

        let didSplitOrErase = false;
        const nextStrokes: Stroke[] = [];
        for (let i = 0; i < page.strokes.length; i++) {
          const s = page.strokes[i];
          if (candidateIndices && !candidateIndices.has(i)) {
            nextStrokes.push(s);
            continue;
          }
          const split = splitStrokeByEraser(s, points, radius);
          if (split === null) {
            nextStrokes.push(s);
          } else {
            didSplitOrErase = true;
            nextStrokes.push(...split);
          }
        }
        if (!didSplitOrErase) return false;
        mutateActiveNotebookPages(
          (pages) =>
            pages.map((p) => (p.id === pageId ? { ...p, strokes: nextStrokes } : p)),
          recordHistory
        );
        syncSelectionAfterPageEdit(pageId);
        return true;
      }

      const onlyHighlighter = mode === 'highlighter';
      const candidates = queryStrokesInRect(
        page.strokes,
        pMinX - radius,
        pMinY - radius,
        pMaxX + radius,
        pMaxY + radius
      );
      const hitIds: string[] = [];
      for (const s of candidates) {
        if (onlyHighlighter && s.tool !== 'highlighter') continue;
        const pad = radius + s.size * (s.tool === 'highlighter' ? 1.55 : 0.6);
        if (
          s.bbox.maxX < pMinX - pad ||
          s.bbox.minX > pMaxX + pad ||
          s.bbox.maxY < pMinY - pad ||
          s.bbox.minY > pMaxY + pad
        ) {
          continue;
        }
        for (const pt of points) {
          if (hitTestStroke(s, pt.x, pt.y, radius)) {
            hitIds.push(s.id);
            break;
          }
        }
      }

      if (hitIds.length === 0) return false;
      get().eraseStrokesByIds(pageId, hitIds, recordHistory);
      return true;
    },

    eraseStrokesAtPoint: (
      pageId: string,
      x: number,
      y: number,
      radius = 12,
      mode: EraserMode = 'stroke',
      recordHistory = true
    ) => get().eraseStrokesAtPoints(pageId, [{ x, y }], radius, mode, recordHistory),

    addSpaceAt: (
      pageId: string,
      splitY: number,
      deltaY = 120,
      opts?: {
        recordHistory?: boolean;
        silent?: boolean;
        targetIds?: {
          strokeIds: Set<string>;
          textIds: Set<string>;
          imageIds: Set<string>;
          tapeIds?: Set<string>;
        };
      }
    ) => {
      const recordHistory = opts?.recordHistory ?? true;
      const silent = opts?.silent ?? false;
      const targetIds = opts?.targetIds;

      let didChange = false;
      mutateActiveNotebookPages(
        (pages, nb) => {
          const maxPageHeight = nb.defaultPageSize === 'infinite' ? INFINITE_MAX_HEIGHT : 2800;
          const next = pages.map((p) => {
            if (p.id !== pageId) return p;

            const shouldMoveStroke = (s: Stroke) =>
              targetIds ? targetIds.strokeIds.has(s.id) : s.bbox.minY >= splitY - 4;
            const shouldMoveText = (tb: TextBlock) =>
              targetIds ? targetIds.textIds.has(tb.id) : tb.y >= splitY - 4;
            const shouldMoveImage = (ib: ImageBlock) =>
              targetIds ? targetIds.imageIds.has(ib.id) : ib.y >= splitY - 4;
            const shouldMoveTape = (tp: TapeBlock) =>
              targetIds?.tapeIds ? targetIds.tapeIds.has(tp.id) : tp.y >= splitY - 4;

            let minMovedY = Infinity;
            for (const s of p.strokes) {
              if (shouldMoveStroke(s)) minMovedY = Math.min(minMovedY, s.bbox.minY);
            }
            for (const tb of p.textBlocks) {
              if (shouldMoveText(tb)) minMovedY = Math.min(minMovedY, tb.y);
            }
            for (const ib of p.imageBlocks) {
              if (shouldMoveImage(ib)) minMovedY = Math.min(minMovedY, ib.y);
            }
            for (const tp of p.tapeBlocks ?? []) {
              if (shouldMoveTape(tp)) minMovedY = Math.min(minMovedY, tp.y);
            }

            const effectiveDelta =
              deltaY < 0 && Number.isFinite(minMovedY)
                ? Math.max(deltaY, 12 - minMovedY)
                : deltaY;
            if (Math.abs(effectiveDelta) < 0.01 || !Number.isFinite(minMovedY)) return p;

            didChange = true;
            let maxContentY = p.height;
            const strokes = p.strokes.map((s) => {
              if (!shouldMoveStroke(s)) {
                maxContentY = Math.max(maxContentY, s.bbox.maxY);
                return s;
              }
              const nextBBox = {
                ...s.bbox,
                minY: s.bbox.minY + effectiveDelta,
                maxY: s.bbox.maxY + effectiveDelta,
              };
              maxContentY = Math.max(maxContentY, nextBBox.maxY + 40);
              return {
                ...s,
                points: s.points.map((pt) => ({ ...pt, y: pt.y + effectiveDelta })),
                shape: s.shape
                  ? {
                      ...s.shape,
                      points: s.shape.points.map((pt) => ({ x: pt.x, y: pt.y + effectiveDelta })),
                      cy: s.shape.cy !== undefined ? s.shape.cy + effectiveDelta : undefined,
                    }
                  : undefined,
                bbox: nextBBox,
              };
            });
            const textBlocks = p.textBlocks.map((tb) => {
              if (!shouldMoveText(tb)) {
                maxContentY = Math.max(maxContentY, tb.y + tb.height);
                return tb;
              }
              const ny = tb.y + effectiveDelta;
              maxContentY = Math.max(maxContentY, ny + tb.height + 40);
              return { ...tb, y: ny };
            });
            const imageBlocks = p.imageBlocks.map((ib) => {
              if (!shouldMoveImage(ib)) {
                maxContentY = Math.max(maxContentY, ib.y + ib.height);
                return ib;
              }
              const ny = ib.y + effectiveDelta;
              maxContentY = Math.max(maxContentY, ny + ib.height + 40);
              return { ...ib, y: ny };
            });
            const tapeBlocks = p.tapeBlocks
              ? p.tapeBlocks.map((tp) => {
                  if (!shouldMoveTape(tp)) {
                    maxContentY = Math.max(maxContentY, tp.y + tp.height);
                    return tp;
                  }
                  const ny = tp.y + effectiveDelta;
                  maxContentY = Math.max(maxContentY, ny + tp.height + 40);
                  return { ...tp, y: ny };
                })
              : undefined;
            return {
              ...p,
              height: Math.min(maxPageHeight, Math.max(p.height, Math.ceil(maxContentY))),
              strokes,
              textBlocks,
              imageBlocks,
              ...(tapeBlocks ? { tapeBlocks } : {}),
            };
          });
          return didChange ? next : null;
        },
        recordHistory
      );
      if (didChange) {
        set({ selection: null });
        if (!silent) {
          get().showToast(translate(get().language, 'toast.spaceInserted'));
        }
      }
    },

    splitPageAt: (pageId: string, splitY: number) => {
      let createdPageId: string | null = null;
      mutateActiveNotebookPages((pages, nb) => {
        const idx = pages.findIndex((p) => p.id === pageId);
        if (idx === -1) return null;
        const src = pages[idx];
        const baseHeight = PAGE_DIMENSIONS[nb.defaultPageSize].height;

        const keptStrokes: Stroke[] = [];
        const rawMovedStrokes: Stroke[] = [];
        for (const s of src.strokes) {
          const cy = (s.bbox.minY + s.bbox.maxY) / 2;
          if (cy < splitY) keptStrokes.push(s);
          else rawMovedStrokes.push(s);
        }

        const keptTexts: TextBlock[] = [];
        const rawMovedTexts: TextBlock[] = [];
        for (const tb of src.textBlocks) {
          if (tb.y + tb.height / 2 < splitY) keptTexts.push(tb);
          else rawMovedTexts.push(tb);
        }

        const keptImages: ImageBlock[] = [];
        const rawMovedImages: ImageBlock[] = [];
        for (const ib of src.imageBlocks) {
          if (ib.y + ib.height / 2 < splitY) keptImages.push(ib);
          else rawMovedImages.push(ib);
        }

        const keptTapes: TapeBlock[] = [];
        const rawMovedTapes: TapeBlock[] = [];
        for (const tp of src.tapeBlocks ?? []) {
          if (tp.y + tp.height / 2 < splitY) keptTapes.push(tp);
          else rawMovedTapes.push(tp);
        }

        let minMovedY = Infinity;
        for (const s of rawMovedStrokes) minMovedY = Math.min(minMovedY, s.bbox.minY);
        for (const tb of rawMovedTexts) minMovedY = Math.min(minMovedY, tb.y);
        for (const ib of rawMovedImages) minMovedY = Math.min(minMovedY, ib.y);
        for (const tp of rawMovedTapes) minMovedY = Math.min(minMovedY, tp.y);

        const shiftUp = Number.isFinite(minMovedY) ? minMovedY - 48 : 0;

        let maxMovedBottom = 0;
        const movedStrokes: Stroke[] = rawMovedStrokes.map((s) => {
          const nextBBox = {
            ...s.bbox,
            minY: s.bbox.minY - shiftUp,
            maxY: s.bbox.maxY - shiftUp,
          };
          maxMovedBottom = Math.max(maxMovedBottom, nextBBox.maxY);
          return {
            ...s,
            points: s.points.map((pt) => ({ ...pt, y: pt.y - shiftUp })),
            shape: s.shape
              ? {
                  ...s.shape,
                  points: s.shape.points.map((pt) => ({ x: pt.x, y: pt.y - shiftUp })),
                  cy: s.shape.cy !== undefined ? s.shape.cy - shiftUp : undefined,
                }
              : undefined,
            bbox: nextBBox,
          };
        });
        const movedTexts: TextBlock[] = rawMovedTexts.map((tb) => {
          const ny = tb.y - shiftUp;
          maxMovedBottom = Math.max(maxMovedBottom, ny + tb.height);
          return { ...tb, y: ny };
        });
        const movedImages: ImageBlock[] = rawMovedImages.map((ib) => {
          const ny = ib.y - shiftUp;
          maxMovedBottom = Math.max(maxMovedBottom, ny + ib.height);
          return { ...ib, y: ny };
        });
        const movedTapes: TapeBlock[] = rawMovedTapes.map((tp) => {
          const ny = tp.y - shiftUp;
          maxMovedBottom = Math.max(maxMovedBottom, ny + tp.height);
          return { ...tp, y: ny };
        });

        let maxKeptBottom = 0;
        for (const s of keptStrokes) maxKeptBottom = Math.max(maxKeptBottom, s.bbox.maxY);
        for (const tb of keptTexts) maxKeptBottom = Math.max(maxKeptBottom, tb.y + tb.height);
        for (const ib of keptImages) maxKeptBottom = Math.max(maxKeptBottom, ib.y + ib.height);
        for (const tp of keptTapes) maxKeptBottom = Math.max(maxKeptBottom, tp.y + tp.height);

        const maxSplitHeight = nb.defaultPageSize === 'infinite' ? INFINITE_MAX_HEIGHT : 2800;
        const updatedSrc: Page = {
          ...src,
          height: Math.min(maxSplitHeight, Math.max(baseHeight, Math.ceil(maxKeptBottom + 60))),
          strokes: keptStrokes,
          textBlocks: keptTexts,
          imageBlocks: keptImages,
          ...(src.tapeBlocks ? { tapeBlocks: keptTapes } : {}),
        };

        createdPageId = `page-${crypto.randomUUID()}`;
        const newPage: Page = {
          id: createdPageId,
          width: src.width,
          height: Math.min(maxSplitHeight, Math.max(baseHeight, Math.ceil(maxMovedBottom + 60))),
          template: src.template,
          lineSpacing: src.lineSpacing,
          strokes: movedStrokes,
          textBlocks: movedTexts,
          imageBlocks: movedImages,
          ...(movedTapes.length > 0 ? { tapeBlocks: movedTapes } : {}),
        };

        const next = [...pages];
        next.splice(idx, 1, updatedSrc, newPage);
        return next;
      });

      if (createdPageId) {
        set({ selection: null });
        get().showToast(translate(get().language, 'toast.pageSplit'));
      }
      return createdPageId;
    },

    clearPage: (pageId: string) => {
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId
            ? { ...p, strokes: [], textBlocks: [], imageBlocks: [], tapeBlocks: [] }
            : p
        )
      );
      set((s) => ({ selection: s.selection?.pageId === pageId ? null : s.selection }));
      get().showToast(translate(get().language, 'toast.pageCleared'));
    },

    addTextBlock: (pageId: string, block: Omit<TextBlock, 'id'>) => {
      const id = `txt-${crypto.randomUUID()}`;
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId ? { ...p, textBlocks: [...p.textBlocks, { ...block, id }] } : p
        )
      );
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const page = nb?.pages.find((p) => p.id === pageId);
      if (nb?.defaultPageSize === 'infinite' && page) {
        const right = block.x + block.width;
        const bottom = block.y + block.height;
        if (
          right >= page.width - INFINITE_EDGE_MARGIN ||
          bottom >= page.height - INFINITE_BOTTOM_MARGIN
        ) {
          get().expandInfinitePage(pageId, right + INFINITE_EXPAND_PAD, bottom + INFINITE_BOTTOM_PAD);
        }
      }
      return id;
    },

    updateTextBlock: (
      pageId: string,
      blockId: string,
      patch: Partial<TextBlock>,
      recordHistory = true
    ) => {
      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) =>
            p.id === pageId
              ? {
                  ...p,
                  textBlocks: p.textBlocks.map((tb) => (tb.id === blockId ? { ...tb, ...patch } : tb)),
                }
              : p
          ),
        recordHistory
      );
      if (
        patch.x !== undefined ||
        patch.y !== undefined ||
        patch.width !== undefined ||
        patch.height !== undefined
      ) {
        syncSelectionAfterPageEdit(pageId);
        const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
        const page = nb?.pages.find((p) => p.id === pageId);
        const updated = page?.textBlocks.find((tb) => tb.id === blockId);
        if (nb?.defaultPageSize === 'infinite' && page && updated) {
          const right = updated.x + updated.width;
          const bottom = updated.y + updated.height;
          if (
            right >= page.width - INFINITE_EDGE_MARGIN ||
            bottom >= page.height - INFINITE_BOTTOM_MARGIN
          ) {
            get().expandInfinitePage(
              pageId,
              right + INFINITE_EXPAND_PAD,
              bottom + INFINITE_BOTTOM_PAD
            );
          }
        }
      }
    },

    moveTextBlockToPage: (
      fromPageId: string,
      toPageId: string,
      blockId: string,
      x: number,
      y: number,
      recordHistory = true
    ) => {
      if (fromPageId === toPageId) {
        get().updateTextBlock(fromPageId, blockId, { x: Math.max(8, x), y: Math.max(8, y) }, recordHistory);
        return;
      }
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const sourcePage = nb?.pages.find((p) => p.id === fromPageId);
      const targetPage = nb?.pages.find((p) => p.id === toPageId);
      const block = sourcePage?.textBlocks.find((tb) => tb.id === blockId);
      if (!block || !targetPage) return;

      const clampedX = Math.max(8, Math.min(Math.max(8, targetPage.width - 40), x));
      const clampedY = Math.max(8, Math.min(Math.max(8, targetPage.height - 40), y));
      const movedBlock: TextBlock = { ...block, x: clampedX, y: clampedY };

      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) => {
            if (p.id === fromPageId) {
              return { ...p, textBlocks: p.textBlocks.filter((tb) => tb.id !== blockId) };
            }
            if (p.id === toPageId) {
              return { ...p, textBlocks: [...p.textBlocks, movedBlock] };
            }
            return p;
          }),
        recordHistory
      );
      set((state) => ({
        activePageId: toPageId,
        selection:
          state.selection &&
          state.selection.pageId === fromPageId &&
          state.selection.textIds.includes(blockId)
            ? {
                pageId: toPageId,
                strokeIds: [],
                textIds: [blockId],
                imageIds: [],
                bbox: {
                  minX: movedBlock.x,
                  minY: movedBlock.y,
                  maxX: movedBlock.x + movedBlock.width,
                  maxY: movedBlock.y + movedBlock.height,
                },
              }
            : state.selection,
      }));
      if (nb?.defaultPageSize === 'infinite') {
        const right = movedBlock.x + movedBlock.width;
        const bottom = movedBlock.y + movedBlock.height;
        if (
          right >= targetPage.width - INFINITE_EDGE_MARGIN ||
          bottom >= targetPage.height - INFINITE_BOTTOM_MARGIN
        ) {
          get().expandInfinitePage(
            toPageId,
            right + INFINITE_EXPAND_PAD,
            bottom + INFINITE_BOTTOM_PAD
          );
        }
      }
    },

    deleteTextBlock: (pageId: string, blockId: string) => {
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId
            ? { ...p, textBlocks: p.textBlocks.filter((tb) => tb.id !== blockId) }
            : p
        )
      );
      syncSelectionAfterPageEdit(pageId);
    },

    addImageFromFile: async (
      pageId: string,
      file: File,
      x = 80,
      y = 120,
      options?: { centerAt?: boolean }
    ) => {
      const targetNotebookId = get().activeNotebookId;
      if (!targetNotebookId) return;
      const initialNb = get().notebooks.find((n) => n.id === targetNotebookId);
      if (!initialNb?.pages.some((p) => p.id === pageId)) return;

      const compressed = await compressImageBlobToWebp(file);
      const finalBlob = compressed.blob;
      const finalMime = compressed.mimeType || file.type || 'image/png';
      const finalName = compressed.compressed
        ? file.name.replace(/\.png$/i, '.webp')
        : file.name;

      const assetId = `img-${crypto.randomUUID()}`;
      await saveAsset({
        id: assetId,
        mimeType: finalMime,
        name: finalName,
        blob: finalBlob,
        createdAt: Date.now(),
      });

      const dims =
        compressed.width && compressed.height
          ? fitImageDimensions(compressed.width, compressed.height)
          : await new Promise<{ w: number; h: number }>((resolve) => {
              const url = URL.createObjectURL(finalBlob);
              const img = new Image();
              img.onload = () => {
                URL.revokeObjectURL(url);
                resolve(fitImageDimensions(img.naturalWidth, img.naturalHeight));
              };
              img.onerror = () => {
                URL.revokeObjectURL(url);
                resolve({ w: 280, h: 200 });
              };
              img.src = url;
            });

      const state = get();
      const targetNb = state.notebooks.find((n) => n.id === targetNotebookId);
      const targetPage = targetNb?.pages.find((p) => p.id === pageId);
      if (!targetNb || !targetPage) {
        return;
      }

      const finalX = options?.centerAt
        ? Math.max(12, Math.min(Math.max(12, targetPage.width - dims.w - 12), Math.round(x - dims.w / 2)))
        : x;
      const finalY = options?.centerAt
        ? Math.max(12, Math.min(Math.max(12, targetPage.height - dims.h - 12), Math.round(y - dims.h / 2)))
        : y;

      const block: ImageBlock = {
        id: `ib-${crypto.randomUUID()}`,
        assetId,
        x: finalX,
        y: finalY,
        width: dims.w,
        height: dims.h,
      };

      const updatedNb: Notebook = {
        ...targetNb,
        pages: targetNb.pages.map((p) =>
          p.id === pageId ? { ...p, imageBlocks: [...p.imageBlocks, block] } : p
        ),
        updatedAt: Date.now(),
      };
      const stack = state.historyByNotebook[targetNb.id] ?? { past: [], future: [] };
      const past = [...stack.past, targetNb.pages].slice(-MAX_HISTORY);
      const nextHistory = pruneHistoryMap(state.historyByNotebook, targetNb.id, {
        past,
        future: [],
      });
      const isStillActive = state.activeNotebookId === targetNotebookId;

      set((s) => ({
        notebooks: s.notebooks.map((n) => (n.id === targetNotebookId ? updatedNb : n)),
        historyByNotebook: nextHistory,
        ...(isStillActive
          ? {
              selection: {
                pageId,
                strokeIds: [],
                textIds: [],
                imageIds: [block.id],
                bbox: {
                  minX: block.x,
                  minY: block.y,
                  maxX: block.x + block.width,
                  maxY: block.y + block.height,
                },
              },
            }
          : {}),
      }));
      scheduleNotebookSave(updatedNb, get, set);

      if (isStillActive && updatedNb.defaultPageSize === 'infinite') {
        const right = block.x + block.width;
        const bottom = block.y + block.height;
        if (
          right >= targetPage.width - INFINITE_EDGE_MARGIN ||
          bottom >= targetPage.height - INFINITE_BOTTOM_MARGIN
        ) {
          get().expandInfinitePage(pageId, right + INFINITE_EXPAND_PAD, bottom + INFINITE_BOTTOM_PAD);
        }
      }
      get().showToast(translate(get().language, 'toast.imageInserted'));
    },

    copySnipBlock: (
      blockDraft: Omit<ImageBlock, 'id' | 'x' | 'y'>,
      x: number,
      y: number,
      options?: {
        preRenderedPngBlob?: Blob | null;
        browserWritePromise?: Promise<{ imageSynced: boolean; customFormatSynced: boolean }>;
        copiedAt?: number;
        silentToast?: boolean;
      }
    ) => {
      const copiedAt = options?.copiedAt ?? Date.now();
      const block: ImageBlock = {
        ...blockDraft,
        id: `ib-${crypto.randomUUID()}`,
        x,
        y,
        smartDarkInvert: blockDraft.smartDarkInvert ?? true,
      };
      set({
        clipboard: {
          strokes: [],
          textBlocks: [],
          imageBlocks: [block],
          copiedAt,
          markerSynced: false,
          customFormatSynced: false,
        },
      });
      void syncImageBlockToOsClipboard(
        block,
        copiedAt,
        (patch) => {
          set((s) =>
            s.clipboard && s.clipboard.copiedAt === copiedAt
              ? { clipboard: { ...s.clipboard, ...patch } }
              : s
          );
        },
        {
          preRenderedPngBlob: options?.preRenderedPngBlob,
          browserWritePromise: options?.browserWritePromise,
        }
      );
      if (!options?.silentToast) {
        get().showToast(translate(get().language, 'snip.copiedToast'));
      }
    },

    pasteSnipToPageBelow: (
      sourcePageId: string,
      blockDraft: Omit<ImageBlock, 'id' | 'x' | 'y'>
    ) => {
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      if (!nb) return null;
      const sourceIdx = nb.pages.findIndex((p) => p.id === sourcePageId);
      if (sourceIdx < 0) return null;

      const sourcePage = nb.pages[sourceIdx];
      const nextPage = nb.pages[sourceIdx + 1];
      const isNextBlank =
        nextPage &&
        !nextPage.pdfAssetId &&
        nextPage.strokes.length === 0 &&
        nextPage.textBlocks.length === 0 &&
        nextPage.imageBlocks.length === 0 &&
        (nextPage.tapeBlocks?.length ?? 0) === 0;

      const targetPageId = isNextBlank ? nextPage.id : `page-${crypto.randomUUID()}`;
      const targetW = isNextBlank ? nextPage.width : sourcePage.width;
      const targetH = isNextBlank ? nextPage.height : sourcePage.height;
      const maxW = Math.max(80, targetW - 96);
      const maxH = Math.max(80, targetH - 120);
      const scale = Math.min(
        1,
        maxW / Math.max(1, blockDraft.width),
        maxH / Math.max(1, blockDraft.height)
      );
      const w = Math.max(24, Math.round(blockDraft.width * scale));
      const h = Math.max(24, Math.round(blockDraft.height * scale));
      const block: ImageBlock = {
        ...blockDraft,
        id: `ib-${crypto.randomUUID()}`,
        x: 48,
        y: 56,
        width: w,
        height: h,
        smartDarkInvert: blockDraft.smartDarkInvert ?? true,
      };

      mutateActiveNotebookPages((pages) => {
        if (isNextBlank) {
          return pages.map((p) =>
            p.id === targetPageId ? { ...p, imageBlocks: [...p.imageBlocks, block] } : p
          );
        }
        let refWritingPage: Page | undefined = !sourcePage.pdfAssetId ? sourcePage : undefined;
        if (!refWritingPage) {
          for (let dist = 1; dist < pages.length; dist++) {
            const before = pages[sourceIdx - dist];
            if (before && !before.pdfAssetId) {
              refWritingPage = before;
              break;
            }
            const after = pages[sourceIdx + dist];
            if (after && !after.pdfAssetId) {
              refWritingPage = after;
              break;
            }
          }
        }
        const tpl = refWritingPage?.template ?? nb.defaultTemplate;
        const spacing = clampLineSpacing(
          refWritingPage?.lineSpacing ??
            nb.defaultLineSpacing ??
            getSpacingForTemplate(tpl, 'medium')
        );
        const freshPage: Page = {
          id: targetPageId,
          width: targetW,
          height: targetH,
          template: tpl,
          lineSpacing: spacing,
          strokes: [],
          textBlocks: [],
          imageBlocks: [block],
        };
        const out = [...pages];
        out.splice(sourceIdx + 1, 0, freshPage);
        return out;
      });

      set({
        activePageId: targetPageId,
        selection: {
          pageId: targetPageId,
          strokeIds: [],
          textIds: [],
          imageIds: [block.id],
          bbox: {
            minX: block.x,
            minY: block.y,
            maxX: block.x + block.width,
            maxY: block.y + block.height,
          },
        },
      });
      get().showToast(translate(get().language, 'snip.pastedBelowToast'));
      return targetPageId;
    },

    pasteSnipToPage: (targetPageId: string, blockDraft: Omit<ImageBlock, 'id' | 'x' | 'y'>) => {
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      if (!nb || nb.pages.length === 0) return false;
      const targetPage = nb.pages.find((p) => p.id === targetPageId) ?? nb.pages[0];

      const maxW = Math.max(80, targetPage.width - 96);
      const maxH = Math.max(80, targetPage.height - 120);
      const scale = Math.min(
        1,
        maxW / Math.max(1, blockDraft.width),
        maxH / Math.max(1, blockDraft.height)
      );
      const w = Math.max(24, Math.round(blockDraft.width * scale));
      const h = Math.max(24, Math.round(blockDraft.height * scale));

      let nextY = 56;
      if (targetPage.imageBlocks.length > 0) {
        const lowestBottom = targetPage.imageBlocks.reduce(
          (max, ib) => Math.max(max, ib.y + ib.height),
          0
        );
        if (lowestBottom + 20 + h <= targetPage.height - 32) {
          nextY = Math.round(lowestBottom + 20);
        }
      }

      const block: ImageBlock = {
        ...blockDraft,
        id: `ib-${crypto.randomUUID()}`,
        x: 48,
        y: nextY,
        width: w,
        height: h,
        smartDarkInvert: blockDraft.smartDarkInvert ?? true,
      };

      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === targetPage.id ? { ...p, imageBlocks: [...p.imageBlocks, block] } : p
        )
      );

      set({
        activePageId: targetPage.id,
        selection: {
          pageId: targetPage.id,
          strokeIds: [],
          textIds: [],
          imageIds: [block.id],
          bbox: {
            minX: block.x,
            minY: block.y,
            maxX: block.x + block.width,
            maxY: block.y + block.height,
          },
        },
      });
      get().showToast(translate(get().language, 'toast.imageInserted'));
      return true;
    },

    updateImageBlock: (
      pageId: string,
      blockId: string,
      patch: Partial<ImageBlock>,
      recordHistory = true
    ) => {
      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) =>
            p.id === pageId
              ? {
                  ...p,
                  imageBlocks: p.imageBlocks.map((ib) =>
                    ib.id === blockId ? { ...ib, ...patch } : ib
                  ),
                }
              : p
          ),
        recordHistory
      );
      if (
        patch.x !== undefined ||
        patch.y !== undefined ||
        patch.width !== undefined ||
        patch.height !== undefined ||
        patch.rotation !== undefined
      ) {
        syncSelectionAfterPageEdit(pageId);
      }
      if (
        patch.x !== undefined ||
        patch.y !== undefined ||
        patch.width !== undefined ||
        patch.height !== undefined
      ) {
        const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
        const page = nb?.pages.find((p) => p.id === pageId);
        const updated = page?.imageBlocks.find((ib) => ib.id === blockId);
        if (nb?.defaultPageSize === 'infinite' && page && updated) {
          const right = updated.x + updated.width;
          const bottom = updated.y + updated.height;
          if (
            right >= page.width - INFINITE_EDGE_MARGIN ||
            bottom >= page.height - INFINITE_BOTTOM_MARGIN
          ) {
            get().expandInfinitePage(
              pageId,
              right + INFINITE_EXPAND_PAD,
              bottom + INFINITE_BOTTOM_PAD
            );
          }
        }
      }
    },

    moveImageBlockToPage: (
      fromPageId: string,
      toPageId: string,
      blockId: string,
      x: number,
      y: number,
      recordHistory = true
    ) => {
      if (fromPageId === toPageId) {
        get().updateImageBlock(fromPageId, blockId, { x: Math.max(0, x), y: Math.max(0, y) }, recordHistory);
        return;
      }
      const nb = get().notebooks.find((n) => n.id === get().activeNotebookId);
      const sourcePage = nb?.pages.find((p) => p.id === fromPageId);
      const targetPage = nb?.pages.find((p) => p.id === toPageId);
      const block = sourcePage?.imageBlocks.find((ib) => ib.id === blockId);
      if (!block || !targetPage) return;

      const clampedX = Math.max(0, Math.min(Math.max(0, targetPage.width - 32), x));
      const clampedY = Math.max(0, Math.min(Math.max(0, targetPage.height - 32), y));
      const movedBlock: ImageBlock = { ...block, x: clampedX, y: clampedY };

      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) => {
            if (p.id === fromPageId) {
              return { ...p, imageBlocks: p.imageBlocks.filter((ib) => ib.id !== blockId) };
            }
            if (p.id === toPageId) {
              return { ...p, imageBlocks: [...p.imageBlocks, movedBlock] };
            }
            return p;
          }),
        recordHistory
      );
      set((state) => ({
        activePageId: toPageId,
        selection:
          state.selection &&
          state.selection.pageId === fromPageId &&
          state.selection.imageIds.includes(blockId)
            ? {
                pageId: toPageId,
                strokeIds: [],
                textIds: [],
                imageIds: [blockId],
                bbox: getImageBlockVisualBBox(movedBlock),
              }
            : state.selection,
      }));
      if (nb?.defaultPageSize === 'infinite') {
        const right = movedBlock.x + movedBlock.width;
        const bottom = movedBlock.y + movedBlock.height;
        if (
          right >= targetPage.width - INFINITE_EDGE_MARGIN ||
          bottom >= targetPage.height - INFINITE_BOTTOM_MARGIN
        ) {
          get().expandInfinitePage(
            toPageId,
            right + INFINITE_EXPAND_PAD,
            bottom + INFINITE_BOTTOM_PAD
          );
        }
      }
    },

    deleteImageBlock: (pageId: string, blockId: string) => {
      mutateActiveNotebookPages((pages) =>
        pages.map((p) =>
          p.id === pageId
            ? { ...p, imageBlocks: p.imageBlocks.filter((ib) => ib.id !== blockId) }
            : p
        )
      );
      syncSelectionAfterPageEdit(pageId);
    },
  };
}
