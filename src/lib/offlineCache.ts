/** Tiny IndexedDB key-value store: last good copy of every table / JSON file, so pages still open without Internet. */
const DB = 'pommys-offline'; const STORE = 'kv';
let dbp: Promise<IDBDatabase> | null = null;
const open = (): Promise<IDBDatabase> => {
  if (!dbp) dbp = new Promise((res, rej) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore(STORE); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  });
  return dbp;
};
export async function cacheGet<T = any>(key: string): Promise<{ v: T; at: number } | null> {
  try { const d = await open(); return await new Promise(res => { const q = d.transaction(STORE).objectStore(STORE).get(key); q.onsuccess = () => res((q.result as any) || null); q.onerror = () => res(null); }); } catch { return null; }
}
export async function cacheSet(key: string, v: any): Promise<void> {
  try { const d = await open(); await new Promise<void>(res => { const tx = d.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put({ v, at: Date.now() }, key); tx.oncomplete = () => res(); tx.onerror = () => res(); }); } catch { /* cache is best-effort */ }
}
/** Logout: remove every saved copy of business data, but keep records still waiting to be sent (outbox) */
export async function cacheClearKeepOutbox(): Promise<void> {
  const ob = await cacheGet('outbox');
  await cacheClear();
  if (ob) await cacheSet('outbox', ob.v);
}
export async function cacheClear(): Promise<void> {
  try { const d = await open(); await new Promise<void>(res => { const tx = d.transaction(STORE, 'readwrite'); tx.objectStore(STORE).clear(); tx.oncomplete = () => res(); tx.onerror = () => res(); }); } catch { /* ignore */ }
}
