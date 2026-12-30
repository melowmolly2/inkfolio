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
const notebookGenerations = new Map<string, number>();
let activeFolderSyncCount = 0;
let batchFolderSyncHadError = false;
let pointerDrawingActive = false;
let getStoreRef: (() => SaveSchedulerState) | null = null;
let setStoreRef: ((p: Partial<SaveSchedulerState>) => void) | null = null;

function bumpNotebookGeneration(notebookId: string): number {
  const next = (notebookGenerations.get(notebookId) ?? 0) + 1;
  notebookGenerations.set(notebookId, next);
  return next;
}

function getNotebookGeneration(notebookId: string): number {
  return notebookGenerations.get(notebookId) ?? 0;
}

export function bindSaveSchedulerStore(
  getter: () => SaveSchedulerState,
  setter?: (p: Partial<SaveSchedulerState>) => void
): void {
  getStoreRef = getter;
  if (setter) {
    setStoreRef = setter;
  }
}

export function setPointerDrawingActive(active: boolean): void {
  pointerDrawingActive = active;
}

export function isPointerDrawingActive(): boolean {
  return pointerDrawingActive;
}

const timerHost = () => (typeof window !== 'undefined' ? window : globalThis);

export function cancelPendingNotebookSave(notebookId: string): void {
  bumpNotebookGeneration(notebookId);
  const timer = saveTimers.get(notebookId);
  if (timer !== undefined) {
    timerHost().clearTimeout(timer);
    saveTimers.delete(notebookId);
  }
  const idleHandle = saveIdleHandles.get(notebookId);
  if (idleHandle !== undefined) {
    if (typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(idleHandle);
    }
    saveIdleHandles.delete(notebookId);
  }
  const folderTimer = folderSyncTimers.get(notebookId);
  if (folderTimer !== undefined) {
    timerHost().clearTimeout(folderTimer);
    folderSyncTimers.delete(notebookId);
  }
}

async function runFolderSyncForNotebook(
  notebookId: string,
  expectedGen: number,
  getState: () => SaveSchedulerState,
  setState: (p: Partial<SaveSchedulerState>) => void,
  respectPointerDrawing: boolean
): Promise<void> {
  if (respectPointerDrawing && pointerDrawingActive) {
    scheduleFolderSyncForNotebook(notebookId, expectedGen, getState, setState);
    return;
  }
  if (getNotebookGeneration(notebookId) !== expectedGen) return;

  const state = getState();
  const latest = state.notebooks.find((n) => n.id === notebookId);
  if (!latest) return;

  const dirPath = state.syncDirPath;
  const dir = state.syncDirHandle;
  if (!dirPath && !dir) return;

  if (activeFolderSyncCount === 0) {
    batchFolderSyncHadError = false;
  }
  activeFolderSyncCount++;
  setState({ syncStatus: 'syncing' });

  let failed = false;
  try {
    if (dirPath) {
      await syncNotebookViaLocalServer(latest, state.folders);
    } else if (dir) {
      await syncNotebookToFolder(dir, latest, state.folders);
    }
  } catch (err) {
    failed = true;
    console.error('[InkFolio] Failed to sync notebook to local folder:', err);
  } finally {
    if (failed) {
      batchFolderSyncHadError = true;
    }
    activeFolderSyncCount = Math.max(0, activeFolderSyncCount - 1);
    if (activeFolderSyncCount === 0) {
      const nextStatus = batchFolderSyncHadError ? 'error' : 'synced';
      batchFolderSyncHadError = false;
      setState({ syncStatus: nextStatus });
    }
  }
}

function scheduleFolderSyncForNotebook(
  notebookId: string,
  expectedGen: number,
  getState: () => SaveSchedulerState,
  setState: (p: Partial<SaveSchedulerState>) => void
): void {
  const existingFolderTimer = folderSyncTimers.get(notebookId);
  if (existingFolderTimer !== undefined) {
    timerHost().clearTimeout(existingFolderTimer);
    folderSyncTimers.delete(notebookId);
  }
  if (getNotebookGeneration(notebookId) !== expectedGen) return;
  const state = getState();
  if (!state.syncDirPath && !state.syncDirHandle) return;
  const ft = Number(
    timerHost().setTimeout(() => {
      folderSyncTimers.delete(notebookId);
      void runFolderSyncForNotebook(notebookId, expectedGen, getState, setState, true);
    }, FOLDER_SYNC_DEBOUNCE_MS)
  );
  folderSyncTimers.set(notebookId, ft);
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
  const getState = getStoreRef;
  const setState = setStoreRef ?? (() => undefined);
  const state = getState();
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
      timerHost().clearTimeout(timer);
      saveTimers.delete(nbId);
    }
    const idleHandle = saveIdleHandles.get(nbId);
    if (idleHandle !== undefined) {
      if (typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleHandle);
      }
      saveIdleHandles.delete(nbId);
    }
    let hadFolderSync = false;
    if (includeFolderSync) {
      hadFolderSync = folderSyncTimers.has(nbId);
      const folderTimer = folderSyncTimers.get(nbId);
      if (folderTimer !== undefined) {
        timerHost().clearTimeout(folderTimer);
        folderSyncTimers.delete(nbId);
      }
    }
    const latest = notebooks.find((n) => n.id === nbId);
    if (latest) {
      const gen = getNotebookGeneration(nbId);
      if (hadDbSave) {
        void saveNotebook(latest).catch((err) => {
          console.error('[InkFolio] Failed to flush notebook save to IndexedDB:', err);
          setState({ syncStatus: 'error' });
        });
      }
      if (includeFolderSync && (hadFolderSync || hadDbSave)) {
        void runFolderSyncForNotebook(nbId, gen, getState, setState, false);
      } else if (
        !includeFolderSync &&
        hadDbSave &&
        (state.syncDirPath || state.syncDirHandle) &&
        !folderSyncTimers.has(nbId)
      ) {
        scheduleFolderSyncForNotebook(nbId, gen, getState, setState);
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
    timerHost().clearTimeout(existingTimer);
    saveTimers.delete(notebook.id);
  }
  const existingIdle = saveIdleHandles.get(notebook.id);
  if (existingIdle !== undefined) {
    if (typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(existingIdle);
    }
    saveIdleHandles.delete(notebook.id);
  }

  const gen = getNotebookGeneration(notebook.id);

  const runPersist = async () => {
    if (pointerDrawingActive) {
      scheduleNotebookSave(notebook, getState, setState);
      return;
    }
    if (getNotebookGeneration(notebook.id) !== gen) return;
    const latest = getState().notebooks.find((n) => n.id === notebook.id);
    if (!latest) return;
    try {
      await saveNotebook(latest);
    } catch (err) {
      console.error('[InkFolio] Failed to save notebook to IndexedDB:', err);
      setState({ syncStatus: 'error' });
      return;
    }
    if (getNotebookGeneration(notebook.id) !== gen) return;
    if (!getState().notebooks.some((n) => n.id === notebook.id)) return;
    scheduleFolderSyncForNotebook(notebook.id, gen, getState, setState);
  };

  const timer = Number(
    timerHost().setTimeout(() => {
      saveTimers.delete(notebook.id);
      if (pointerDrawingActive) {
        scheduleNotebookSave(notebook, getState, setState);
        return;
      }
      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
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
    }, 1500)
  );

  saveTimers.set(notebook.id, timer);
}
