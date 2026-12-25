/**
 * On-device storage: a small key-value store in IndexedDB for the last snapshot, the outbox queue and
 * the configuration. Without IndexedDB (e.g. private mode) it carries on in memory.
 */
export const DeviceStore = (() => {
  const memory = new Map();
  /** The database, or null if there is none within three seconds */
  const database = new Promise(ok => {
    try {
      const request = indexedDB.open('haushaltsbuch', 1);
      const timeout = setTimeout(() => ok(null), 3000);
      request.onupgradeneeded = () => request.result.createObjectStore('kv');
      request.onsuccess = () => {
        clearTimeout(timeout);
        ok(request.result);
      };
      request.onerror = request.onblocked = () => {
        clearTimeout(timeout);
        ok(null);
      };
    } catch {
      ok(null);
    }
  });
  /**
   * One request on the store, in a transaction of its own. Requests run in the order they are made; the promise
   * resolves once the transaction has completed, with undefined without a database or if it fails.
   */
  async function transact(mode, makeRequest) {
    const db = await database;
    if (!db) return undefined;
    try {
      return await new Promise((ok, fail) => {
        const transaction = db.transaction('kv', mode);
        const request = makeRequest(transaction.objectStore('kv'));
        transaction.oncomplete = () => ok(request && request.result);
        transaction.onerror = transaction.onabort = () => fail(transaction.error);
      });
    } catch {
      return undefined;
    }
  }
  /** All keys, sorted */
  const keys = async () =>
    [...new Set([...memory.keys(), ...((await transact('readonly', s => s.getAllKeys())) || [])])].sort();
  return {
    async get(key) {
      const value = await transact('readonly', s => s.get(key));
      return value !== undefined ? value : memory.get(key);
    },
    set(key, value) {
      const copy = JSON.parse(JSON.stringify(value));
      memory.set(key, copy);
      return transact('readwrite', s => s.put(copy, key));
    },
    del(key) {
      memory.delete(key);
      return transact('readwrite', s => s.delete(key));
    },
    keys,
    /** Deletes everything except the named keys */
    async clearAll(keepKeys = []) {
      for (const key of await keys()) if (!keepKeys.includes(key)) await this.del(key);
    },
  };
})();
