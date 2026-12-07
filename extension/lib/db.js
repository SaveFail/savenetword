/** Almacén de adjuntos (blobs) en IndexedDB del panel. */

const DB_NAME = 'wasend';
const DB_VER = 1;
let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const s = t.objectStore(store);
        let out;
        try {
          out = fn(s);
        } catch (e) {
          reject(e);
          return;
        }
        t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      })
  );
}

export const assets = {
  async put(rec) {
    await tx('assets', 'readwrite', (s) => s.put(rec));
    return rec;
  },
  async get(id) {
    return tx('assets', 'readonly', (s) => s.get(id));
  },
  async all() {
    return tx('assets', 'readonly', (s) => s.getAll());
  },
  async del(id) {
    return tx('assets', 'readwrite', (s) => s.delete(id));
  },
  async clear() {
    return tx('assets', 'readwrite', (s) => s.clear());
  },
};
