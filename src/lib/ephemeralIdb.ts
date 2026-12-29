const DB_NAME = 'aggronews-cache-v1';
const STORE_NAME = 'kv';

let purgeEpoch = 0;

export function getPurgeEpoch(): number {
  return purgeEpoch;
}

export function bumpPurgeEpoch(): number {
  purgeEpoch += 1;
  return purgeEpoch;
}

function openEphemeralDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {}
        };
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function runTx<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T | undefined> {
  return openEphemeralDb().then((db) => {
    if (!db) return undefined;
    return new Promise<T | undefined>((resolve) => {
      let result: T | undefined;
      let finished = false;
      const closeAndResolve = (val: T | undefined) => {
        if (finished) return;
        finished = true;
        try {
          db.close();
        } catch {}
        resolve(val);
      };

      try {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        const req = fn(store);
        req.onsuccess = () => {
          result = req.result;
        };
        tx.oncomplete = () => closeAndResolve(result);
        tx.onerror = () => closeAndResolve(undefined);
        tx.onabort = () => closeAndResolve(undefined);
      } catch {
        closeAndResolve(undefined);
      }
    });
  });
}

export async function ephemeralIdbGet<T>(key: string): Promise<T | undefined> {
  return runTx<T>('readonly', (store) => store.get(key));
}

export async function ephemeralIdbSet(key: string, val: unknown): Promise<void> {
  await runTx('readwrite', (store) => store.put(val, key));
}

export async function ephemeralIdbDel(key: string): Promise<void> {
  await runTx('readwrite', (store) => store.delete(key));
}

export async function ephemeralIdbClear(): Promise<void> {
  await runTx('readwrite', (store) => store.clear());
}
