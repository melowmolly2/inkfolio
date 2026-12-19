import type { AssetRecord, Folder, Notebook } from '../types/note';

const DB_NAME = 'inkfolio-db';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('notebooks')) {
        db.createObjectStore('notebooks', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('folders')) {
        db.createObjectStore('folders', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('assets')) {
        db.createObjectStore('assets', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

function txPromise<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = fn(store);
        let result: T;
        if (mode === 'readwrite') {
          req.onsuccess = () => {
            result = req.result;
          };
          req.onerror = () => reject(req.error);
          tx.oncomplete = () => resolve(result);
        } else {
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        }
        tx.onerror = () => reject(tx.error ?? req.error);
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      })
  );
}

export async function getAllNotebooks(): Promise<Notebook[]> {
  const list = await txPromise<Notebook[]>('notebooks', 'readonly', (s) => s.getAll());
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveNotebook(notebook: Notebook): Promise<void> {
  await txPromise('notebooks', 'readwrite', (s) => s.put(notebook));
}

export async function deleteNotebookFromDB(id: string): Promise<void> {
  await txPromise('notebooks', 'readwrite', (s) => s.delete(id));
}

export async function getAllFolders(): Promise<Folder[]> {
  const list = await txPromise<Folder[]>('folders', 'readonly', (s) => s.getAll());
  return list.sort((a, b) => a.createdAt - b.createdAt);
}

export async function saveFolder(folder: Folder): Promise<void> {
  await txPromise('folders', 'readwrite', (s) => s.put(folder));
}

export async function deleteFolderFromDB(id: string): Promise<void> {
  await txPromise('folders', 'readwrite', (s) => s.delete(id));
}

export async function saveAsset(asset: AssetRecord): Promise<void> {
  await txPromise('assets', 'readwrite', (s) => s.put(asset));
}

export async function saveAssetsBatch(assets: AssetRecord[]): Promise<void> {
  if (assets.length === 0) return;
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('assets', 'readwrite');
    const store = tx.objectStore('assets');
    for (const asset of assets) {
      store.put(asset);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function getAsset(id: string): Promise<AssetRecord | undefined> {
  return txPromise<AssetRecord | undefined>('assets', 'readonly', (s) => s.get(id));
}

export async function deleteAsset(id: string): Promise<void> {
  await txPromise('assets', 'readwrite', (s) => s.delete(id));
}

export async function deleteAssetsBatch(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('assets', 'readwrite');
    const store = tx.objectStore('assets');
    for (const id of ids) {
      store.delete(id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function pruneOrphanAssets(referencedIds: Set<string>): Promise<number> {
  const db = await openDB();
  return new Promise<number>((resolve, reject) => {
    const tx = db.transaction('assets', 'readwrite');
    const store = tx.objectStore('assets');
    const keysReq = store.getAllKeys();
    let deleted = 0;
    keysReq.onsuccess = () => {
      for (const rawKey of keysReq.result) {
        const key = String(rawKey);
        if (!referencedIds.has(key)) {
          store.delete(rawKey);
          deleted++;
        }
      }
    };
    tx.oncomplete = () => resolve(deleted);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const res = await txPromise<{ key: string; value: T } | undefined>('meta', 'readonly', (s) =>
    s.get(key)
  );
  return res?.value;
}

export async function setMeta<T>(key: string, value: T): Promise<void> {
  await txPromise('meta', 'readwrite', (s) => s.put({ key, value }));
}
