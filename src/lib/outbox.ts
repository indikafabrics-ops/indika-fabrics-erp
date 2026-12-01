import { cacheGet, cacheSet } from './offlineCache';

/**
 * Records that never change Stock (new Party …) can be saved while offline.
 * They wait here and are sent automatically when the Internet is back.
 */
export interface OutItem { id: string; type: 'party'; payload: any; at: string }
const KEY = 'outbox';
const subs = new Set<() => void>();
export const onOutbox = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const emit = () => subs.forEach(f => f());

export async function outboxList(): Promise<OutItem[]> { return ((await cacheGet<OutItem[]>(KEY))?.v) || []; }
export async function outboxAdd(type: OutItem['type'], payload: any): Promise<void> {
  const cur = await outboxList();
  await cacheSet(KEY, [...cur, { id: `ob-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, type, payload, at: new Date().toISOString() }]);
  emit();
}
let flushing = false;
/** handlers return normally when the item is done (or can never succeed); throw to keep it for the next try */
export async function outboxFlush(handlers: Record<OutItem['type'], (p: any) => Promise<void>>): Promise<number> {
  if (flushing) return 0; flushing = true; let done = 0;
  try {
    let list = await outboxList();
    for (const it of list) {
      try { await handlers[it.type](it.payload); list = list.filter(x => x.id !== it.id); await cacheSet(KEY, list); done++; } catch { break; }
    }
  } finally { flushing = false; emit(); }
  return done;
}
