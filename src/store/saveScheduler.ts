import { saveNotebook } from '../storage/db';
import { syncNotebookToFolder, syncNotebookViaLocalServer } from '../storage/localSync';
import type { Folder, Notebook } from '../types/note';
import { FOLDER_SYNC_DEBOUNCE_MS } from './storeHelpers';

export interface SaveSchedulerState {
  notebooks: Notebook[];
  folders: Folder[];
  syncDirPath: string | null;
  syncDirHandle: FileSystemDirectoryHandle | null;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
}

const saveTimers = new Map<string, number>();
const saveIdleHandles = new Map<string, number>();
const folderSyncTimers = new Map<string, number>();
let pointerDrawingActive = false;
let getStoreRef: (() => SaveSchedulerState) | null = null;

export function bindSaveSchedulerStore(getter: () => SaveSchedulerState): void {
  getStoreRef = getter;
}

export function setPointerDrawingActive(active: boolean): void {
  pointerDrawingActive = active;
}

export function isPointerDrawingActive(): boolean {
  return pointerDrawingActive;
}

export function cancelPendingNotebookSave(notebookId: string): void {
  const timer = saveTimers.get(notebookId);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    saveTimers.delete(notebookId);
  }
  const idleHandle = saveIdleHandles.get(notebookId);
  if (idleHandle !== undefined) {
    if (typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(idleHandle);
    }
    saveIdleHandles.delete(notebookId);
  }
  const folderTimer = folderSyncTimers.get(notebookId);
  if (folderTimer !== undefined) {
    window.clearTimeout(folderTimer);
    folderSyncTimers.delete(notebookId);
  }
}

export function flushPendingNotebookSaves(opts?: { includeFolderSync?: boolean }): void {
  const includeFolderSync = opts?.includeFolderSync !== false;
  if (
    !getStoreRef ||
    (saveTimers.size === 0 &&
      saveIdleHandles.size === 0 &&
      (!includeFolderSync || folderSyncTimers.size === 0))
  ) {
    return;
  }
  const state = getStoreRef();
  const notebooks = state.notebooks;
  const pendingIds = new Set<string>([
    ...saveTimers.keys(),
    ...saveIdleHandles.keys(),
    ...(includeFolderSync ? folderSyncTimers.keys() : []),
  ]);

  for (const nbId of pendingIds) {
    const hadDbSave = saveTimers.has(nbId) || saveIdleHandles.has(nbId);
    const timer = saveTimers.get(nbId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      saveTimers.delete(nbId);
    }
    const idleHandle = saveIdleHandles.get(nbId);
    if (idleHandle !== undefined) {
      if (typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleHandle);
      }
      saveIdleHandles.delete(nbId);
    }
    let hadFolderSync = false;
    if (includeFolderSync) {
      hadFolderSync = folderSyncTimers.has(nbId);
      const folderTimer = folderSyncTimers.get(nbId);
      if (folderTimer !== undefined) {
        window.clearTimeout(folderTimer);
        folderSyncTimers.delete(nbId);
      }
    }
    const latest = notebooks.find((n) => n.id === nbId);
    if (latest) {
      if (hadDbSave) {
        void saveNotebook(latest);
      }
      if (includeFolderSync && (hadFolderSync || hadDbSave)) {
        if (state.syncDirPath) {
          void syncNotebookViaLocalServer(latest, state.folders).catch(() => undefined);
        } else if (state.syncDirHandle) {
          void syncNotebookToFolder(state.syncDirHandle, latest, state.folders).catch(
            () => undefined
          );
        }
      } else if (
        !includeFolderSync &&
        hadDbSave &&
        (state.syncDirPath || state.syncDirHandle) &&
        !folderSyncTimers.has(nbId)
      ) {
        const ft = window.setTimeout(() => {
          folderSyncTimers.delete(nbId);
          if (!getStoreRef) return;
          const s = getStoreRef();
          const nb = s.notebooks.find((n) => n.id === nbId);
          if (!nb) return;
          if (s.syncDirPath) {
            void syncNotebookViaLocalServer(nb, s.folders).catch(() => undefined);
          } else if (s.syncDirHandle) {
            void syncNotebookToFolder(s.syncDirHandle, nb, s.folders).catch(() => undefined);
          }
        }, FOLDER_SYNC_DEBOUNCE_MS);
        folderSyncTimers.set(nbId, ft);
      }
    }
  }
}

export function scheduleNotebookSave(
  notebook: Notebook,
  getState: () => SaveSchedulerState,
  setState: (p: Partial<SaveSchedulerState>) => void
): void {
  const existingTimer = saveTimers.get(notebook.id);
  if (existingTimer !== undefined) {
    window.clearTimeout(existingTimer);
    saveTimers.delete(notebook.id);
  }
  const existingIdle = saveIdleHandles.get(notebook.id);
  if (existingIdle !== undefined) {
    if (typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(existingIdle);
    }
    saveIdleHandles.delete(notebook.id);
  }

  const runFolderSync = async () => {
    if (pointerDrawingActive) {
      scheduleFolderSync();
      return;
    }
    const latest = getState().notebooks.find((n) => n.id === notebook.id);
    if (!latest) return;
    const dirPath = getState().syncDirPath;
    const dir = getState().syncDirHandle;
    if (dirPath) {
      setState({ syncStatus: 'syncing' });
      try {
        await syncNotebookViaLocalServer(latest, getState().folders);
        setState({ syncStatus: 'synced' });
      } catch {
        setState({ syncStatus: 'error' });
      }
    } else if (dir) {
      setState({ syncStatus: 'syncing' });
      try {
        await syncNotebookToFolder(dir, latest, getState().folders);
        setState({ syncStatus: 'synced' });
      } catch {
        setState({ syncStatus: 'error' });
      }
    }
  };

  const scheduleFolderSync = () => {
    const existingFolderTimer = folderSyncTimers.get(notebook.id);
    if (existingFolderTimer !== undefined) {
      window.clearTimeout(existingFolderTimer);
      folderSyncTimers.delete(notebook.id);
    }
    const dirPath = getState().syncDirPath;
    const dir = getState().syncDirHandle;
    if (!dirPath && !dir) return;
    const ft = window.setTimeout(() => {
      folderSyncTimers.delete(notebook.id);
      void runFolderSync();
    }, FOLDER_SYNC_DEBOUNCE_MS);
    folderSyncTimers.set(notebook.id, ft);
  };

  const runPersist = async () => {
    if (pointerDrawingActive) {
      scheduleNotebookSave(notebook, getState, setState);
      return;
    }
    const latest = getState().notebooks.find((n) => n.id === notebook.id);
    if (!latest) return;
    await saveNotebook(latest);
    scheduleFolderSync();
  };

  const timer = window.setTimeout(() => {
    saveTimers.delete(notebook.id);
    if (pointerDrawingActive) {
      scheduleNotebookSave(notebook, getState, setState);
      return;
    }
    if (typeof window.requestIdleCallback === 'function') {
      const idleHandle = window.requestIdleCallback(
        () => {
          saveIdleHandles.delete(notebook.id);
          void runPersist();
        },
        { timeout: 1500 }
      );
      saveIdleHandles.set(notebook.id, idleHandle);
    } else {
      void runPersist();
    }
  }, 1500);

  saveTimers.set(notebook.id, timer);
}
