import { translate, type Language } from '../i18n/translations';
import { saveNotebook, setMeta } from '../storage/db';
import {
  clearNotebookTombstone,
  getLocalServerSyncStatus,
  importNotebookBackupJSON,
  importNotebooksFromFolder,
  importNotebooksViaLocalServer,
  isDirectoryPickerSupported,
  loadLocalTombstones,
  pickFolderViaLocalServer,
  pickSyncFolder,
  syncNotebookToFolder,
  syncNotebookViaLocalServer,
} from '../storage/localSync';
import type { Folder, Notebook, Page, SelectionState } from '../types/note';
import { scheduleNotebookSave, type SaveSchedulerState } from './saveScheduler';
import { MAX_HISTORY, pruneHistoryMap } from './storeHelpers';

export interface ImportSliceState extends SaveSchedulerState {
  activeNotebookId: string | null;
  activePageId: string | null;
  openTabIds: string[];
  historyByNotebook: Record<string, { past: Page[][]; future: Page[][] }>;
  selection: SelectionState | null;
  language: Language;
  localServerSyncAvailable: boolean;
  showToast: (message: string) => void;
  importPdfIntoNewNotebook: (file: File) => Promise<void>;
  importJsonBackup: (file: File) => Promise<void>;
  importExternalFile: (file: File) => Promise<void>;
  importExternalPath: (filePath: string) => Promise<void>;
}

export function createImportActions(
  get: () => ImportSliceState,
  set: (
    partial:
      | Partial<ImportSliceState>
      | ((state: ImportSliceState) => Partial<ImportSliceState> | ImportSliceState)
  ) => void
) {
  return {
    importPdfIntoNewNotebook: async (file: File) => {
      const lang = get().language;
      get().showToast(translate(lang, 'toast.pdfReading'));
      const { importPdfFile } = await import('../engine/pdfImport');
      const { pages, title } = await importPdfFile(file);
      const now = Date.now();
      const nb: Notebook = {
        id: `nb-${crypto.randomUUID()}`,
        title,
        folderId: null,
        tags: ['pdf'],
        coverColor: '#dc2626',
        defaultTemplate: 'blank',
        defaultPageSize: 'a4',
        starred: false,
        createdAt: now,
        updatedAt: now,
        pages,
      };
      set((s) => ({
        notebooks: [nb, ...s.notebooks],
        openTabIds: s.openTabIds.includes(nb.id) ? s.openTabIds : [...s.openTabIds, nb.id],
        activeNotebookId: nb.id,
        activePageId: nb.pages[0]?.id ?? null,
        selection: null,
      }));
      await saveNotebook(nb);
      scheduleNotebookSave(nb, get, set);
      await setMeta('activeNotebookId', nb.id);
      get().showToast(translate(get().language, 'toast.pdfImported', { count: pages.length }));
    },

    appendPdfToCurrentNotebook: async (file: File) => {
      const targetNotebookId = get().activeNotebookId;
      if (!targetNotebookId) {
        await get().importPdfIntoNewNotebook(file);
        return;
      }
      const lang = get().language;
      get().showToast(translate(lang, 'toast.pdfAppending'));
      const { importPdfFile } = await import('../engine/pdfImport');
      const { pages } = await importPdfFile(file);
      if (pages.length === 0) return;

      const state = get();
      const targetNb = state.notebooks.find((n) => n.id === targetNotebookId);
      if (!targetNb) return;

      const updatedNb: Notebook = {
        ...targetNb,
        pages: [...targetNb.pages, ...pages],
        updatedAt: Date.now(),
      };
      const stack = state.historyByNotebook[targetNb.id] ?? { past: [], future: [] };
      const past = [...stack.past, targetNb.pages].slice(-MAX_HISTORY);
      const nextHistory = pruneHistoryMap(state.historyByNotebook, targetNb.id, {
        past,
        future: [],
      });

      set((s) => ({
        notebooks: s.notebooks.map((n) => (n.id === targetNotebookId ? updatedNb : n)),
        historyByNotebook: nextHistory,
        ...(s.activeNotebookId === targetNotebookId && pages[0]
          ? { activePageId: pages[0].id }
          : {}),
      }));
      scheduleNotebookSave(updatedNb, get, set);
      get().showToast(translate(get().language, 'toast.pdfAppended', { count: pages.length }));
    },

    importJsonBackup: async (file: File) => {
      const rawNb = await importNotebookBackupJSON(file);
      const nb: Notebook = {
        ...rawNb,
        updatedAt: Math.max(rawNb.updatedAt, Date.now()),
      };
      clearNotebookTombstone(nb.id);
      set((s) => {
        const exists = s.notebooks.some((n) => n.id === nb.id);
        const notebooks = exists
          ? s.notebooks.map((n) => (n.id === nb.id ? nb : n))
          : [nb, ...s.notebooks];
        const nextHistory = exists ? { ...s.historyByNotebook } : s.historyByNotebook;
        if (exists) delete nextHistory[nb.id];
        return {
          notebooks,
          openTabIds: s.openTabIds.includes(nb.id) ? s.openTabIds : [...s.openTabIds, nb.id],
          activeNotebookId: nb.id,
          activePageId: nb.pages[0]?.id ?? null,
          selection: null,
          historyByNotebook: nextHistory,
        };
      });
      await saveNotebook(nb);
      scheduleNotebookSave(nb, get, set);
      await setMeta('activeNotebookId', nb.id);
      get().showToast(translate(get().language, 'toast.notebookImported', { title: nb.title }));
    },

    importExternalFile: async (file: File) => {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.pdf')) {
        await get().importPdfIntoNewNotebook(file);
        return;
      }

      const addOrFocusNotebook = async (nb: Notebook) => {
        clearNotebookTombstone(nb.id);
        set((s) => {
          const exists = s.notebooks.some((n) => n.id === nb.id);
          const notebooks = exists
            ? s.notebooks.map((n) => (n.id === nb.id ? nb : n))
            : [nb, ...s.notebooks];
          const nextHistory = exists ? { ...s.historyByNotebook } : s.historyByNotebook;
          if (exists) delete nextHistory[nb.id];
          return {
            notebooks,
            openTabIds: s.openTabIds.includes(nb.id) ? s.openTabIds : [...s.openTabIds, nb.id],
            activeNotebookId: nb.id,
            activePageId: nb.pages[0]?.id ?? null,
            selection: null,
            historyByNotebook: nextHistory,
          };
        });
        await saveNotebook(nb);
        scheduleNotebookSave(nb, get, set);
        await setMeta('activeNotebookId', nb.id);
      };

      if (lower.endsWith('.ink')) {
        if (file.size > 150 * 1024 * 1024) {
          throw new Error(translate(get().language, 'toast.inkTooLargeWeb'));
        }
        get().showToast(
          translate(get().language, 'toast.importingFormat', {
            format: 'MS Journal',
            name: file.name,
          })
        );
        const buf = new Uint8Array(await file.arrayBuffer());
        const { importMsJournalInkBuffer } = await import('../engine/formats/msJournalInk');
        const nb = await importMsJournalInkBuffer(buf, file.name);
        await addOrFocusNotebook(nb);
        const totalStrokes = nb.pages.reduce((acc, p) => acc + p.strokes.length, 0);
        get().showToast(
          translate(get().language, 'toast.importedFormatPagesStrokes', {
            format: 'MS Journal',
            title: nb.title,
            pages: nb.pages.length,
            strokes: totalStrokes,
          })
        );
        return;
      }

      if (lower.endsWith('.xopp') || lower.endsWith('.xoj')) {
        const buf = new Uint8Array(await file.arrayBuffer());
        const { importXoppBuffer } = await import('../engine/formats/xournalpp');
        const nb = await importXoppBuffer(buf, file.name);
        await addOrFocusNotebook(nb);
        get().showToast(
          translate(get().language, 'toast.importedFormatPages', {
            format: 'Xournal++',
            title: nb.title,
            pages: nb.pages.length,
          })
        );
        return;
      }

      if (lower.endsWith('.excalidraw')) {
        const { importExcalidrawJson } = await import('../engine/formats/excalidraw');
        const nb = importExcalidrawJson(await file.text(), file.name);
        await addOrFocusNotebook(nb);
        get().showToast(
          translate(get().language, 'toast.importedFormatTitle', {
            format: 'Excalidraw',
            title: nb.title,
          })
        );
        return;
      }

      if (lower.endsWith('.inkml')) {
        const { importInkMLString } = await import('../engine/formats/inkml');
        const nb = importInkMLString(await file.text(), file.name);
        await addOrFocusNotebook(nb);
        get().showToast(
          translate(get().language, 'toast.importedFormatTitle', {
            format: 'InkML',
            title: nb.title,
          })
        );
        return;
      }

      if (lower.endsWith('.note')) {
        get().showToast(
          translate(get().language, 'toast.importingFormat', {
            format: 'Notability',
            name: file.name,
          })
        );
        const buf = new Uint8Array(await file.arrayBuffer());
        const { importNotabilityNoteBuffer } = await import('../engine/formats/notability');
        const nb = importNotabilityNoteBuffer(buf, file.name);
        await addOrFocusNotebook(nb);
        const totalStrokes = nb.pages.reduce((acc, p) => acc + p.strokes.length, 0);
        get().showToast(
          translate(get().language, 'toast.importedFormatPagesStrokes', {
            format: 'Notability',
            title: nb.title,
            pages: nb.pages.length,
            strokes: totalStrokes,
          })
        );
        return;
      }

      if (lower.endsWith('.goodnotes')) {
        get().showToast(
          translate(get().language, 'toast.importingFormat', {
            format: 'GoodNotes',
            name: file.name,
          })
        );
        const buf = new Uint8Array(await file.arrayBuffer());
        const { importGoodNotesBuffer } = await import('../engine/formats/goodnotes');
        const nb = importGoodNotesBuffer(buf, file.name);
        await addOrFocusNotebook(nb);
        const totalStrokes = nb.pages.reduce((acc, p) => acc + p.strokes.length, 0);
        get().showToast(
          translate(get().language, 'toast.importedFormatPagesStrokes', {
            format: 'GoodNotes',
            title: nb.title,
            pages: nb.pages.length,
            strokes: totalStrokes,
          })
        );
        return;
      }

      if (lower.endsWith('.sdocx')) {
        get().showToast(
          translate(get().language, 'toast.importingFormat', {
            format: 'Samsung Notes',
            name: file.name,
          })
        );
        const buf = new Uint8Array(await file.arrayBuffer());
        const { importSamsungNotesBuffer } = await import('../engine/formats/samsungNotes');
        const nb = importSamsungNotesBuffer(buf, file.name);
        await addOrFocusNotebook(nb);
        const totalStrokes = nb.pages.reduce((acc, p) => acc + p.strokes.length, 0);
        get().showToast(
          translate(get().language, 'toast.importedFormatPagesStrokes', {
            format: 'Samsung Notes',
            title: nb.title,
            pages: nb.pages.length,
            strokes: totalStrokes,
          })
        );
        return;
      }

      if (lower.endsWith('.canvas')) {
        const { importObsidianCanvasJson } = await import('../engine/formats/obsidianCanvas');
        const nb = importObsidianCanvasJson(await file.text(), file.name);
        await addOrFocusNotebook(nb);
        const count = (nb.pages[0]?.textBlocks.length ?? 0) + (nb.pages[0]?.strokes.length ?? 0);
        get().showToast(
          translate(get().language, 'toast.importedFormatItems', {
            format: 'Obsidian Canvas',
            title: nb.title,
            count,
          })
        );
        return;
      }

      if (lower.endsWith('.svg')) {
        const { importSvgString } = await import('../engine/formats/svgImport');
        const nb = importSvgString(await file.text(), file.name);
        await addOrFocusNotebook(nb);
        const totalStrokes = nb.pages.reduce((acc, p) => acc + p.strokes.length, 0);
        get().showToast(
          translate(get().language, 'toast.importedFormatVector', {
            format: 'SVG',
            title: nb.title,
            count: totalStrokes,
          })
        );
        return;
      }

      if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
        const { importMarkdownString } = await import('../engine/formats/markdownImport');
        const nb = importMarkdownString(await file.text(), file.name);
        await addOrFocusNotebook(nb);
        get().showToast(
          translate(get().language, 'toast.importedFormatPages', {
            format: 'Markdown',
            title: nb.title,
            pages: nb.pages.length,
          })
        );
        return;
      }

      if (lower.endsWith('.json')) {
        const text = await file.text();
        try {
          const obj = JSON.parse(text) as { type?: string };
          if (obj.type === 'excalidraw') {
            const { importExcalidrawJson } = await import('../engine/formats/excalidraw');
            const nb = importExcalidrawJson(text, file.name);
            await addOrFocusNotebook(nb);
            get().showToast(
              translate(get().language, 'toast.importedFormatTitle', {
                format: 'Excalidraw',
                title: nb.title,
              })
            );
            return;
          }
        } catch {
          // Let importJsonBackup raise clear error if invalid JSON
        }
        await get().importJsonBackup(file);
        return;
      }

      get().showToast(translate(get().language, 'toast.unsupportedFormat', { name: file.name }));
    },

    importExternalFiles: async (files: File[]) => {
      if (files.length === 0) return;
      if (files.length === 1) {
        try {
          await get().importExternalFile(files[0]);
        } catch (err) {
          get().showToast(
            translate(get().language, 'toast.importError', {
              name: files[0].name,
              message: (err as Error).message,
            })
          );
        }
        return;
      }

      let success = 0;
      for (const f of files) {
        try {
          await get().importExternalFile(f);
          success++;
        } catch {
          // Continue importing remaining files
        }
      }
      get().showToast(
        translate(get().language, 'toast.importBatchDone', { success, total: files.length })
      );
    },

    importExternalPath: async (filePath: string) => {
      const name = filePath.split(/[/\\]/).pop() || 'so-tay';
      const lower = name.toLowerCase();
      if (lower.endsWith('.ink')) {
        get().showToast(
          translate(get().language, 'toast.importingFormat', { format: 'SQLite', name })
        );
        const { importMsJournalInkFromTauriPath } = await import('../engine/formats/msJournalInk');
        const { notebook, omittedRasters } = await importMsJournalInkFromTauriPath(filePath);
        clearNotebookTombstone(notebook.id);
        set((s) => ({
          notebooks: [notebook, ...s.notebooks],
          openTabIds: s.openTabIds.includes(notebook.id)
            ? s.openTabIds
            : [...s.openTabIds, notebook.id],
          activeNotebookId: notebook.id,
          activePageId: notebook.pages[0]?.id ?? null,
          selection: null,
        }));
        await saveNotebook(notebook);
        scheduleNotebookSave(notebook, get, set);
        await setMeta('activeNotebookId', notebook.id);
        const totalStrokes = notebook.pages.reduce((acc, p) => acc + p.strokes.length, 0);
        const lang = get().language;
        const warn =
          omittedRasters > 0
            ? translate(lang, 'toast.importedOmittedRasters', { count: omittedRasters })
            : '';
        get().showToast(
          translate(lang, 'toast.importedFormatPagesStrokes', {
            format: 'MS Journal',
            title: notebook.title,
            pages: notebook.pages.length,
            strokes: totalStrokes,
          }) + warn
        );
        return;
      }

      const { invoke } = await import('@tauri-apps/api/core');
      const rawBytes = await invoke<number[]>('read_local_file_bytes', { path: filePath });
      const file = new File([new Uint8Array(rawBytes)], name);
      await get().importExternalFile(file);
    },

    importExternalPaths: async (paths: string[]) => {
      if (paths.length === 0) return;
      if (paths.length === 1) {
        try {
          await get().importExternalPath(paths[0]);
        } catch (err) {
          const name = paths[0].split(/[/\\]/).pop() || paths[0];
          get().showToast(
            translate(get().language, 'toast.importError', {
              name,
              message: (err as Error).message,
            })
          );
        }
        return;
      }
      let success = 0;
      for (const p of paths) {
        try {
          await get().importExternalPath(p);
          success++;
        } catch {
          // Continue remaining paths
        }
      }
      get().showToast(
        translate(get().language, 'toast.importBatchDone', { success, total: paths.length })
      );
    },

    connectLocalSyncFolder: async () => {
      const mergeImportedLocalNotebooks = (imported: Notebook[]) => {
        if (imported.length === 0) return;
        const importedMap = new Map(imported.map((n) => [n.id, n]));
        set((s) => {
          const currentIds = new Set(s.notebooks.map((n) => n.id));
          const nextHistory = { ...s.historyByNotebook };
          const updatedIds = new Set<string>();
          const merged = s.notebooks.map((n) => {
            const incoming = importedMap.get(n.id);
            if (!incoming) return n;
            updatedIds.add(n.id);
            delete nextHistory[n.id];
            return incoming;
          });
          for (const n of imported) {
            if (!currentIds.has(n.id)) {
              merged.unshift(n);
            }
          }
          merged.sort((a, b) => b.updatedAt - a.updatedAt);

          let nextActivePageId = s.activePageId;
          let nextSelection = s.selection;
          if (s.activeNotebookId && updatedIds.has(s.activeNotebookId)) {
            nextSelection = null;
            const activeNb = merged.find((n) => n.id === s.activeNotebookId);
            if (activeNb && !activeNb.pages.some((p) => p.id === nextActivePageId)) {
              nextActivePageId = activeNb.pages[0]?.id ?? null;
            }
          }

          return {
            notebooks: merged,
            historyByNotebook: nextHistory,
            activePageId: nextActivePageId,
            selection: nextSelection,
          };
        });
      };

      try {
        let useLocalServer = get().localServerSyncAvailable;
        if (!useLocalServer) {
          const probe = await getLocalServerSyncStatus();
          useLocalServer = probe.available;
          if (useLocalServer) {
            set({ localServerSyncAvailable: true });
          }
        }

        if (useLocalServer) {
          const picked = await pickFolderViaLocalServer();
          if (picked.cancelled || !picked.syncDir) return;

          set({ syncDirPath: picked.syncDir, syncStatus: 'syncing' });

          const existingMap = new Map(get().notebooks.map((n) => [n.id, n]));
          const imported = await importNotebooksViaLocalServer(existingMap, loadLocalTombstones());
          mergeImportedLocalNotebooks(imported);

          for (const nb of get().notebooks) {
            await syncNotebookViaLocalServer(nb, get().folders as Folder[]);
          }

          set({ syncStatus: 'synced' });
          const folderName = picked.syncDir.split(/[\\/]/).filter(Boolean).pop() || picked.syncDir;
          get().showToast(translate(get().language, 'toast.folderLinked', { name: folderName }));
          return;
        }

        if (!isDirectoryPickerSupported()) {
          get().showToast(translate(get().language, 'toast.folderUnsupported'));
          return;
        }

        const dir = await pickSyncFolder();
        set({ syncDirHandle: dir, syncStatus: 'syncing' });

        const existingMap = new Map(get().notebooks.map((n) => [n.id, n]));
        const imported = await importNotebooksFromFolder(dir, existingMap, loadLocalTombstones());
        mergeImportedLocalNotebooks(imported);

        for (const nb of get().notebooks) {
          await syncNotebookToFolder(dir, nb, get().folders as Folder[]);
        }
        set({ syncStatus: 'synced' });
        get().showToast(translate(get().language, 'toast.folderConnected'));
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        set({ syncStatus: 'error' });
        get().showToast(translate(get().language, 'toast.folderConnectError'));
      }
    },
  };
}
