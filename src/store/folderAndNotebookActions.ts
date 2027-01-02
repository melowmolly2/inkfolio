import { wouldCreateFolderCycle } from '../engine/folders';
import { clampLineSpacing, getSpacingForTemplate } from '../engine/paperRenderer';
import { translate } from '../i18n/translations';
import {
  deleteAssetsBatch,
  deleteFolderFromDB,
  deleteNotebookFromDB,
  saveFolder,
  saveNotebook,
  setMeta,
} from '../storage/db';
import {
  buildConflictCopy,
  clearNotebookTombstone,
  computeNotebookContentHash,
  loadLocalTombstones,
  recordNotebookTombstone,
} from '../storage/localSync';
import { createSeedData } from '../storage/seed';
import {
  PAGE_DIMENSIONS,
  type Folder,
  type Notebook,
  type Page,
  type PageSize,
  type PaperTemplate,
} from '../types/note';
import { cancelPendingNotebookSave, scheduleNotebookSave } from './saveScheduler';
import {
  MAX_HISTORY,
  clonePages,
  collectNotebookAssetIds,
  collectReferencedAssetIds,
  pruneHistoryMap,
} from './storeHelpers';
import type { MutateActiveNotebookPages, StoreGet, StoreSet } from './storeTypes';

export function createFolderAndNotebookActions(
  get: StoreGet,
  set: StoreSet,
  mutateActiveNotebookPages: MutateActiveNotebookPages
) {
  return {
    createWelcomeNotebook: () => {
      const lang = get().language;
      const seed = createSeedData(lang);
      const base = seed.notebooks[0];
      if (!base) return;
      const now = Date.now();
      const nb: Notebook = {
        ...base,
        id: `nb-${crypto.randomUUID()}`,
        folderId: null,
        createdAt: now,
        updatedAt: now,
        pages: base.pages.map((p) => ({
          ...p,
          id: `page-${crypto.randomUUID()}`,
        })),
      };
      set((s) => ({
        notebooks: [nb, ...s.notebooks],
        openTabIds: [...s.openTabIds, nb.id],
        activeNotebookId: nb.id,
        activePageId: nb.pages[0]?.id ?? null,
        selection: null,
        helpModalOpen: false,
      }));
      void saveNotebook(nb);
      scheduleNotebookSave(nb, get, set);
      get().showToast(translate(lang, 'help.recreateWelcomeToast'));
    },

    setConflictModalNotebookId: (id: string | null) => set({ conflictModalNotebookId: id }),

    resolveConflictNotebook: (
      conflictId: string,
      opts: {
        mode: 'keep-original' | 'use-conflict' | 'keep-both' | 'merge';
        targetNotebookId?: string;
        mergedPages?: Page[];
      }
    ) => {
      const state = get();
      const conflictNb = state.notebooks.find((n) => n.id === conflictId);
      if (!conflictNb) {
        set({ conflictModalNotebookId: null });
        return;
      }

      const lang = state.language;
      if (opts.mode === 'keep-both') {
        const cleanTitle = conflictNb.title
          .replace(/\s*\((?:WebDAV conflict|GitHub conflict|Deleted remotely|Conflict)[^)]*\)\s*$/i, '')
          .trim();
        const standalone: Notebook = {
          ...conflictNb,
          id: `nb-${crypto.randomUUID()}`,
          title: cleanTitle ? `${cleanTitle} (Copy)` : conflictNb.title,
          updatedAt: Date.now(),
        };
        delete standalone.conflictOfNotebookId;
        const wasActive = state.activeNotebookId === conflictId;
        cancelPendingNotebookSave(conflictId);
        clearNotebookTombstone(standalone.id);
        recordNotebookTombstone(conflictId);
        void saveNotebook(standalone)
          .then(() => deleteNotebookFromDB(conflictId))
          .catch((err) => {
            console.error('[InkFolio] Failed to persist standalone conflict copy:', err);
            set({ syncStatus: 'error' });
          });
        scheduleNotebookSave(standalone, get, set);
        set((s) => {
          const nextHistory = { ...s.historyByNotebook };
          if (nextHistory[conflictId]) {
            nextHistory[standalone.id] = nextHistory[conflictId];
            delete nextHistory[conflictId];
          }
          return {
            notebooks: s.notebooks.map((n) => (n.id === conflictId ? standalone : n)),
            openTabIds: s.openTabIds.map((id) => (id === conflictId ? standalone.id : id)),
            activeNotebookId:
              s.activeNotebookId === conflictId ? standalone.id : s.activeNotebookId,
            splitNotebookId:
              s.splitNotebookId === conflictId ? standalone.id : s.splitNotebookId,
            historyByNotebook: nextHistory,
            conflictModalNotebookId: null,
          };
        });
        if (wasActive) {
          void setMeta('activeNotebookId', standalone.id);
        }
        get().showToast(translate(lang, 'conflict.resolvedToast', { title: standalone.title }));
        return;
      }

      const targetId = opts.targetNotebookId ?? conflictNb.conflictOfNotebookId;
      const targetNb = targetId ? state.notebooks.find((n) => n.id === targetId) : undefined;

      if (opts.mode === 'keep-original' || !targetNb) {
        get().deleteNotebook(conflictId);
        if (targetNb) {
          get().selectNotebook(targetNb.id);
        }
        set({ conflictModalNotebookId: null });
        get().showToast(
          translate(lang, 'conflict.resolvedToast', { title: targetNb?.title ?? conflictNb.title })
        );
        return;
      }

      const nextPages =
        opts.mode === 'use-conflict'
          ? clonePages(conflictNb.pages)
          : clonePages(opts.mergedPages ?? targetNb.pages);

      const updatedTarget: Notebook = {
        ...targetNb,
        ...(opts.mode === 'use-conflict'
          ? {
              defaultTemplate: conflictNb.defaultTemplate,
              defaultPageSize: conflictNb.defaultPageSize,
              defaultLineSpacing: conflictNb.defaultLineSpacing,
              tags: [...conflictNb.tags],
              coverColor: conflictNb.coverColor,
            }
          : {}),
        pages: nextPages.length > 0 ? nextPages : targetNb.pages,
        updatedAt: Date.now(),
      };
      delete updatedTarget.conflictOfNotebookId;

      const prevStack = state.historyByNotebook[targetNb.id] ?? { past: [], future: [] };
      const baseHistory = { ...state.historyByNotebook };
      delete baseHistory[conflictId];
      const nextHistory = pruneHistoryMap(baseHistory, targetNb.id, {
        past: [...prevStack.past, targetNb.pages].slice(-MAX_HISTORY),
        future: [],
      });

      cancelPendingNotebookSave(conflictId);
      cancelPendingNotebookSave(targetNb.id);
      recordNotebookTombstone(conflictId);
      void saveNotebook(updatedTarget)
        .then(() => deleteNotebookFromDB(conflictId))
        .catch((err) => {
          console.error('[InkFolio] Failed to persist resolved conflict target:', err);
          set({ syncStatus: 'error' });
        });
      scheduleNotebookSave(updatedTarget, get, set);

      set((s) => {
        const remaining = s.notebooks
          .filter((n) => n.id !== conflictId)
          .map((n) => (n.id === targetNb.id ? updatedTarget : n));
        const nextTabs = s.openTabIds.filter((id) => id !== conflictId);
        const finalTabs = nextTabs.includes(targetNb.id) ? nextTabs : [...nextTabs, targetNb.id];
        return {
          notebooks: remaining,
          openTabIds: finalTabs,
          activeNotebookId: targetNb.id,
          activePageId: updatedTarget.pages[0]?.id ?? null,
          splitNotebookId: s.splitNotebookId === conflictId ? null : s.splitNotebookId,
          historyByNotebook: nextHistory,
          conflictModalNotebookId: null,
          selection: null,
        };
      });
      void setMeta('activeNotebookId', targetNb.id);
      get().showToast(translate(lang, 'conflict.resolvedToast', { title: updatedTarget.title }));
    },

    openTab: (notebookId: string) => {
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (!nb) return;
      const existing = get().openTabIds;
      const nextTabs = existing.includes(notebookId) ? existing : [...existing, notebookId];
      void setMeta('activeNotebookId', notebookId);
      set({
        openTabIds: nextTabs,
        activeNotebookId: notebookId,
        activePageId: nb.pages[0]?.id ?? null,
        selection: null,
      });
    },

    closeTab: (notebookId: string) => {
      const state = get();
      const remainingTabs = state.openTabIds.filter((id) => id !== notebookId);
      let nextActiveId = state.activeNotebookId;
      let nextActivePageId = state.activePageId;
      if (state.activeNotebookId === notebookId) {
        const closedIdx = state.openTabIds.indexOf(notebookId);
        const fallbackId =
          remainingTabs[Math.max(0, closedIdx - 1)] ?? remainingTabs[0] ?? null;
        nextActiveId = fallbackId;
        const fallbackNb = state.notebooks.find((n) => n.id === fallbackId) ?? null;
        nextActivePageId = fallbackNb?.pages[0]?.id ?? null;
        if (fallbackId) void setMeta('activeNotebookId', fallbackId);
      }
      set({
        openTabIds: remainingTabs,
        activeNotebookId: nextActiveId,
        activePageId: nextActivePageId,
        selection: null,
      });
    },

    openInSplitView: (notebookId: string | null) => {
      if (!notebookId) {
        set({ splitNotebookId: null });
        return;
      }
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (!nb) return;
      set({ splitNotebookId: notebookId });
    },

    swapSplitView: () => {
      const state = get();
      if (!state.splitNotebookId || !state.activeNotebookId) return;
      const nextMainId = state.splitNotebookId;
      const nextSplitId = state.activeNotebookId;
      const nextMainNb = state.notebooks.find((n) => n.id === nextMainId);
      if (!nextMainNb) return;
      const nextTabs = state.openTabIds.includes(nextMainId)
        ? state.openTabIds
        : [...state.openTabIds, nextMainId];
      void setMeta('activeNotebookId', nextMainId);
      set({
        activeNotebookId: nextMainId,
        activePageId: nextMainNb.pages[0]?.id ?? null,
        splitNotebookId: nextSplitId,
        openTabIds: nextTabs,
        selection: null,
      });
    },

    setSplitRatio: (ratio: number) => {
      const clamped = Math.max(0.25, Math.min(0.7, ratio));
      set({ splitRatio: clamped });
    },

    setPageOcrText: (pageId: string, ocrText: string, ocrFingerprint?: string) => {
      mutateActiveNotebookPages(
        (pages) =>
          pages.map((p) =>
            p.id === pageId
              ? {
                  ...p,
                  ocrText,
                  ...(ocrFingerprint !== undefined ? { ocrFingerprint } : {}),
                }
              : p
          ),
        false
      );
    },

    setPageOcrIndex: (
      notebookId: string,
      pageId: string,
      ocrText: string,
      ocrFingerprint: string
    ) => {
      const target = get().notebooks.find((n) => n.id === notebookId);
      if (!target) return;
      const page = target.pages.find((p) => p.id === pageId);
      if (!page) return;
      if (page.ocrText === ocrText && page.ocrFingerprint === ocrFingerprint) return;
      const updatedNb: Notebook = {
        ...target,
        pages: target.pages.map((p) =>
          p.id === pageId ? { ...p, ocrText, ocrFingerprint } : p
        ),
      };
      set((s) => ({
        notebooks: s.notebooks.map((n) => (n.id === notebookId ? updatedNb : n)),
      }));
      scheduleNotebookSave(updatedNb, get, set);
    },

    mergeSyncedNotebooks: (
      incoming: Notebook[],
      snapshotHashes?: Record<string, string>,
      deletedIds?: string[]
    ) => {
      const toDelete = deletedIds ?? [];
      if (incoming.length === 0 && toDelete.length === 0) return;
      const localTombstones = loadLocalTombstones();
      set((s) => {
        const byId = new Map(s.notebooks.map((n) => [n.id, n]));
        const nextHistory = { ...s.historyByNotebook };
        const updatedIds = new Set<string>();
        for (const nb of incoming) {
          const current = byId.get(nb.id);
          const snapHash = snapshotHashes?.[nb.id];
          // Do not resurrect a notebook the user deleted while sync was in-flight
          if (!current && ((snapHash !== undefined) || (localTombstones[nb.id] ?? 0) > nb.updatedAt)) {
            continue;
          }
          if (nb.id in localTombstones) {
            clearNotebookTombstone(nb.id);
          }
          if (current && snapHash) {
            const currentHash = computeNotebookContentHash(current);
            const incomingHash = computeNotebookContentHash(nb);
            if (currentHash !== snapHash && currentHash !== incomingHash) {
              // User edited this notebook while sync was in-flight: preserve their edits as a conflict copy
              const midSyncCopy = buildConflictCopy(current, 'Mid-sync edit');
              byId.set(midSyncCopy.id, midSyncCopy);
              void saveNotebook(midSyncCopy);
            }
          }
          byId.set(nb.id, nb);
          updatedIds.add(nb.id);
          void saveNotebook(nb);
          // Reset undo/redo history for synced notebooks so Undo cannot revert freshly pulled changes
          if (current) {
            delete nextHistory[nb.id];
          }
        }

        const removedIds = new Set<string>();
        const replacementForDeleted = new Map<string, string>();
        for (const delId of toDelete) {
          const current = byId.get(delId);
          if (!current) continue;
          const snapHash = snapshotHashes?.[delId];
          if (snapHash && computeNotebookContentHash(current) !== snapHash) {
            // User edited this notebook while sync was running: preserve edits under a fresh ID
            // so the remote tombstone for delId does not silently discard them.
            const midSyncCopy = buildConflictCopy(current, 'Mid-sync edit');
            byId.set(midSyncCopy.id, midSyncCopy);
            void saveNotebook(midSyncCopy);
            replacementForDeleted.set(delId, midSyncCopy.id);
          }
          cancelPendingNotebookSave(delId);
          byId.delete(delId);
          delete nextHistory[delId];
          removedIds.add(delId);
          void deleteNotebookFromDB(delId);
        }

        const merged = Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
        const trashedIds = new Set(
          merged.filter((n) => typeof n.trashedAt === 'number').map((n) => n.id)
        );
        const closedIds = new Set([...removedIds, ...trashedIds]);
        const nextOpenTabs = s.openTabIds.filter((id) => !closedIds.has(id));
        const nextSplitId =
          s.splitNotebookId && closedIds.has(s.splitNotebookId) ? null : s.splitNotebookId;
        const nextConflictModalId =
          s.conflictModalNotebookId && removedIds.has(s.conflictModalNotebookId)
            ? null
            : s.conflictModalNotebookId;
        let nextActiveId = s.activeNotebookId;
        let nextActivePageId = s.activePageId;
        let nextSelection = s.selection;

        if (nextActiveId && closedIds.has(nextActiveId)) {
          const replacementId = replacementForDeleted.get(nextActiveId);
          const replacementNb = replacementId ? byId.get(replacementId) : undefined;
          const fallbackNb =
            (replacementNb && !replacementNb.trashedAt ? replacementNb : undefined) ??
            merged.find((n) => !n.trashedAt) ??
            null;
          nextActiveId = fallbackNb?.id ?? null;
          nextActivePageId = fallbackNb?.pages[0]?.id ?? null;
          nextSelection = null;
          if (nextActiveId) {
            if (!nextOpenTabs.includes(nextActiveId)) nextOpenTabs.push(nextActiveId);
            void setMeta('activeNotebookId', nextActiveId);
          }
        } else if (nextActiveId && updatedIds.has(nextActiveId)) {
          const activeNb = byId.get(nextActiveId);
          nextSelection = null;
          if (activeNb && !activeNb.pages.some((p) => p.id === nextActivePageId)) {
            nextActivePageId = activeNb.pages[0]?.id ?? null;
          }
        }

        return {
          notebooks: merged,
          historyByNotebook: nextHistory,
          openTabIds: nextOpenTabs,
          splitNotebookId: nextSplitId,
          conflictModalNotebookId: nextConflictModalId,
          activeNotebookId: nextActiveId,
          activePageId: nextActivePageId,
          selection: nextSelection,
        };
      });
    },

    selectNotebook: (notebookId: string, pageId?: string) => {
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (!nb) return;
      void setMeta('activeNotebookId', notebookId);
      const existingTabs = get().openTabIds;
      const nextTabs = existingTabs.includes(notebookId) ? existingTabs : [...existingTabs, notebookId];
      set((s) => ({
        openTabIds: nextTabs,
        activeNotebookId: notebookId,
        activePageId: pageId ?? nb.pages[0]?.id ?? null,
        selection: null,
        ...(s.toast?.action ? { toast: null } : {}),
      }));
    },

    createNotebook: ({
      title,
      folderId,
      coverColor,
      template,
      pageSize,
      lineSpacing,
      initialPages,
    }: {
      title: string;
      folderId: string | null;
      coverColor: string;
      template: PaperTemplate;
      pageSize: PageSize;
      lineSpacing?: number;
      initialPages?: Page[];
    }) => {
      const dim = PAGE_DIMENSIONS[pageSize];
      const now = Date.now();
      const resolvedLineSpacing = clampLineSpacing(
        lineSpacing ?? getSpacingForTemplate(template, 'medium')
      );
      const pages: Page[] =
        initialPages && initialPages.length > 0
          ? initialPages
          : [
              {
                id: `page-${crypto.randomUUID()}`,
                width: dim.width,
                height: dim.height,
                template,
                lineSpacing: resolvedLineSpacing,
                strokes: [],
                textBlocks: [],
                imageBlocks: [],
              },
            ];
      const firstPage = pages[0];
      const nb: Notebook = {
        id: `nb-${crypto.randomUUID()}`,
        title: title.trim() || translate(get().language, 'newNb.untitled'),
        folderId,
        tags: [],
        coverColor,
        defaultTemplate: template,
        defaultPageSize: pageSize,
        defaultLineSpacing: resolvedLineSpacing,
        starred: false,
        createdAt: now,
        updatedAt: now,
        pages,
      };
      set((s) => ({
        notebooks: [nb, ...s.notebooks],
        openTabIds: [...s.openTabIds, nb.id],
        activeNotebookId: nb.id,
        activePageId: firstPage.id,
        selection: null,
        newNotebookOpen: false,
      }));
      scheduleNotebookSave(nb, get, set);
      void setMeta('activeNotebookId', nb.id);
      get().showToast(translate(get().language, 'toast.notebookCreated', { title: nb.title }));
    },

    renameNotebook: (notebookId: string, title: string) => {
      const clean = title.trim();
      if (!clean) return;
      set((s) => ({
        notebooks: s.notebooks.map((n) =>
          n.id === notebookId ? { ...n, title: clean, updatedAt: Date.now() } : n
        ),
      }));
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (nb) scheduleNotebookSave(nb, get, set);
    },

    toggleStarNotebook: (notebookId: string) => {
      set((s) => ({
        notebooks: s.notebooks.map((n) =>
          n.id === notebookId ? { ...n, starred: !n.starred, updatedAt: Date.now() } : n
        ),
      }));
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (nb) scheduleNotebookSave(nb, get, set);
    },

    moveNotebookToFolder: (notebookId: string, folderId: string | null) => {
      set((s) => ({
        notebooks: s.notebooks.map((n) =>
          n.id === notebookId ? { ...n, folderId, updatedAt: Date.now() } : n
        ),
      }));
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (nb) scheduleNotebookSave(nb, get, set);
    },

    deleteNotebook: (notebookId: string) => {
      const state = get();
      const targetNb = state.notebooks.find((n) => n.id === notebookId);
      const remaining = state.notebooks.filter((n) => n.id !== notebookId);
      const wasActive = state.activeNotebookId === notebookId;
      const activeId = wasActive
        ? (remaining.find((n) => !n.trashedAt)?.id ?? null)
        : state.activeNotebookId;
      const activeNb = remaining.find((n) => n.id === activeId);

      // Cancel any pending debounced/idle save for the deleted notebook
      cancelPendingNotebookSave(notebookId);

      set((s) => {
        const nextHistory = { ...s.historyByNotebook };
        delete nextHistory[notebookId];
        const filteredTabs = s.openTabIds.filter((id) => id !== notebookId);
        const nextTabs =
          wasActive && activeId && !filteredTabs.includes(activeId)
            ? [...filteredTabs, activeId]
            : filteredTabs;
        return {
          notebooks: remaining,
          openTabIds: nextTabs,
          splitNotebookId: s.splitNotebookId === notebookId ? null : s.splitNotebookId,
          conflictModalNotebookId:
            s.conflictModalNotebookId === notebookId ? null : s.conflictModalNotebookId,
          activeNotebookId: activeId,
          ...(wasActive
            ? {
                activePageId: activeNb?.pages[0]?.id ?? null,
                selection: null,
              }
            : {}),
          historyByNotebook: nextHistory,
        };
      });
      void deleteNotebookFromDB(notebookId);
      recordNotebookTombstone(notebookId);
      if (targetNb) {
        const stillUsed = collectReferencedAssetIds(remaining);
        const st = get();
        if (st.clipboard) {
          for (const ib of st.clipboard.imageBlocks) {
            if (ib.assetId) stillUsed.add(ib.assetId);
          }
        }
        for (const remNb of remaining) {
          const hist = st.historyByNotebook[remNb.id];
          if (!hist) continue;
          for (const snap of [...hist.past, ...hist.future]) {
            for (const p of snap) {
              if (p.pdfAssetId) stillUsed.add(p.pdfAssetId);
              for (const ib of p.imageBlocks) {
                if (ib.assetId) stillUsed.add(ib.assetId);
              }
              if (p.audioRecordings) {
                for (const rec of p.audioRecordings) {
                  stillUsed.add(rec.assetId);
                }
              }
            }
          }
        }
        const orphaned = collectNotebookAssetIds(targetNb).filter((id) => !stillUsed.has(id));
        if (orphaned.length > 0) {
          void deleteAssetsBatch(orphaned);
        }
      }
      if (activeId) void setMeta('activeNotebookId', activeId);
    },

    trashNotebook: (notebookId: string) => {
      const state = get();
      const targetNb = state.notebooks.find((n) => n.id === notebookId);
      if (!targetNb || targetNb.trashedAt) return;
      const now = Date.now();
      const updatedNb = { ...targetNb, trashedAt: now, updatedAt: now };
      const nextNotebooks = state.notebooks.map((n) => (n.id === notebookId ? updatedNb : n));
      const activeCandidates = nextNotebooks.filter((n) => !n.trashedAt);
      const wasActive = state.activeNotebookId === notebookId;
      const activeId = wasActive ? (activeCandidates[0]?.id ?? null) : state.activeNotebookId;
      const activeNb = activeCandidates.find((n) => n.id === activeId);

      set((s) => {
        const filteredTabs = s.openTabIds.filter((id) => id !== notebookId);
        const nextTabs =
          wasActive && activeId && !filteredTabs.includes(activeId)
            ? [...filteredTabs, activeId]
            : filteredTabs;
        return {
          notebooks: nextNotebooks,
          openTabIds: nextTabs,
          splitNotebookId: s.splitNotebookId === notebookId ? null : s.splitNotebookId,
          conflictModalNotebookId:
            s.conflictModalNotebookId === notebookId ? null : s.conflictModalNotebookId,
          activeNotebookId: activeId,
          ...(wasActive
            ? {
                activePageId: activeNb?.pages[0]?.id ?? null,
                selection: null,
              }
            : {}),
        };
      });

      scheduleNotebookSave(updatedNb, get, set);
      if (activeId) void setMeta('activeNotebookId', activeId);
      const lang = get().language;
      get().showToast(translate(lang, 'trash.movedToast', { title: targetNb.title }), {
        label: translate(lang, 'trash.restore'),
        onClick: () => get().restoreNotebook(notebookId),
      });
    },

    restoreNotebook: (notebookId: string) => {
      const state = get();
      const targetNb = state.notebooks.find((n) => n.id === notebookId);
      if (!targetNb || !targetNb.trashedAt) return;
      const restored: typeof targetNb = { ...targetNb, updatedAt: Date.now() };
      delete restored.trashedAt;

      set((s) => ({
        notebooks: s.notebooks.map((n) => (n.id === notebookId ? restored : n)),
        activeNotebookId: notebookId,
        activePageId: restored.pages[0]?.id ?? null,
        openTabIds: s.openTabIds.includes(notebookId)
          ? s.openTabIds
          : [...s.openTabIds, notebookId],
        selection: null,
      }));
      scheduleNotebookSave(restored, get, set);
      void setMeta('activeNotebookId', notebookId);
      get().showToast(translate(get().language, 'trash.restoredToast', { title: restored.title }));
    },

    emptyTrash: () => {
      const trashedIds = get()
        .notebooks.filter((n) => Boolean(n.trashedAt))
        .map((n) => n.id);
      for (const id of trashedIds) {
        get().deleteNotebook(id);
      }
      if (trashedIds.length > 0) {
        get().showToast(translate(get().language, 'trash.emptiedToast', { count: trashedIds.length }));
      }
    },

    addTagToNotebook: (notebookId: string, tag: string) => {
      const clean = tag.trim().replace(/^#/, '');
      if (!clean) return;
      set((s) => ({
        notebooks: s.notebooks.map((n) =>
          n.id === notebookId && !n.tags.includes(clean)
            ? { ...n, tags: [...n.tags, clean], updatedAt: Date.now() }
            : n
        ),
      }));
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (nb) scheduleNotebookSave(nb, get, set);
    },

    removeTagFromNotebook: (notebookId: string, tag: string) => {
      set((s) => ({
        notebooks: s.notebooks.map((n) =>
          n.id === notebookId
            ? { ...n, tags: n.tags.filter((t) => t !== tag), updatedAt: Date.now() }
            : n
        ),
      }));
      const nb = get().notebooks.find((n) => n.id === notebookId);
      if (nb) scheduleNotebookSave(nb, get, set);
    },

    createFolder: (name: string, color = '#2563eb', parentId: string | null = null) => {
      const clean = name.trim();
      if (!clean) return;
      const validParentId =
        parentId && get().folders.some((f) => f.id === parentId) ? parentId : null;
      const folder: Folder = {
        id: `folder-${crypto.randomUUID()}`,
        name: clean,
        color,
        parentId: validParentId,
        createdAt: Date.now(),
      };
      set((s) => ({ folders: [...s.folders, folder] }));
      void saveFolder(folder);
    },

    renameFolder: (folderId: string, name: string) => {
      const clean = name.trim();
      if (!clean) return;
      set((s) => ({
        folders: s.folders.map((f) => (f.id === folderId ? { ...f, name: clean } : f)),
      }));
      const updated = get().folders.find((f) => f.id === folderId);
      if (updated) void saveFolder(updated);
    },

    moveFolder: (folderId: string, newParentId: string | null) => {
      const folders = get().folders;
      const target = folders.find((f) => f.id === folderId);
      if (!target) return;
      const validParentId =
        newParentId && folders.some((f) => f.id === newParentId) ? newParentId : null;
      if ((target.parentId ?? null) === validParentId) return;
      if (wouldCreateFolderCycle(folderId, validParentId, folders)) return;
      set((s) => ({
        folders: s.folders.map((f) =>
          f.id === folderId ? { ...f, parentId: validParentId } : f
        ),
      }));
      const updated = get().folders.find((f) => f.id === folderId);
      if (updated) void saveFolder(updated);
    },

    deleteFolder: (folderId: string) => {
      const target = get().folders.find((f) => f.id === folderId);
      const fallbackParentId = target?.parentId ?? null;
      const now = Date.now();
      const affectedNotebookIds = new Set(
        get()
          .notebooks.filter((n) => n.folderId === folderId)
          .map((n) => n.id)
      );
      const affectedChildFolderIds = new Set(
        get()
          .folders.filter((f) => f.parentId === folderId)
          .map((f) => f.id)
      );
      set((s) => ({
        folders: s.folders
          .filter((f) => f.id !== folderId)
          .map((f) => (f.parentId === folderId ? { ...f, parentId: fallbackParentId } : f)),
        notebooks: s.notebooks.map((n) =>
          n.folderId === folderId ? { ...n, folderId: fallbackParentId, updatedAt: now } : n
        ),
      }));
      void deleteFolderFromDB(folderId);
      get()
        .folders.filter((f) => affectedChildFolderIds.has(f.id))
        .forEach((f) => void saveFolder(f));
      get()
        .notebooks.filter((n) => affectedNotebookIds.has(n.id))
        .forEach((n) => scheduleNotebookSave(n, get, set));
    },
  };
}
