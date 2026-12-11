import { createClient } from '@supabase/supabase-js';
import { cacheGet, cacheSet } from './offlineCache';
import { isNetErr, isOffline, markStale, OFFLINE_MSG } from './net';

// Netlify → Site settings → Environment variables:  VITE_SUPABASE_URL  and  VITE_SUPABASE_KEY  (when absent, the values below are used)
const env = (import.meta as any).env || {};
const supabaseUrl: string = env.VITE_SUPABASE_URL || 'https://chaodxrbgiqotdxxvjcj.supabase.co';
const supabaseKey: string = env.VITE_SUPABASE_KEY || 'sb_publishable_RMyuFaMfVoiWybffGparzw_ePnF0LaI';

/** offline → fail at once (no long waiting) so pages fall back to the saved copy and nothing half-saves */
const guardedFetch: typeof fetch = (input, init) => {
  if (isOffline()) return Promise.reject(new TypeError(OFFLINE_MSG));
  return fetch(input, init);
};
export const supabase = createClient(supabaseUrl, supabaseKey, { global: { fetch: guardedFetch } });

export const POMMYS_LOGO_URL =
  'https://chaodxrbgiqotdxxvjcj.supabase.co/storage/v1/object/public/assets/Pommys%20Logo%20Jepeg.jpg';

/** the actual filter calls (name + values) of a query builder callback – used as the offline-copy key */
function filterSig(apply?: (q: any) => any): string {
  if (!apply) return '';
  const calls: string[] = [];
  const rec: any = new Proxy({}, { get: (_t, m) => (...a: any[]) => { calls.push(String(m) + JSON.stringify(a)); return rec; } });
  try { apply(rec); } catch { /* signature only */ }
  return calls.join('.');
}

/**
 * Supabase returns max 1000 rows per request. This helper pages through
 * ALL rows so totals / reports are never silently cut off.
 */
const inflight = new Map<string, { p: Promise<any[]>; n: number }>();
const copyRows = (rows: any[]) => rows.map(r => (r && typeof r === 'object' ? { ...r } : r));
export async function fetchAll(
  table: string,
  columns: string = '*',
  apply?: (q: any) => any,
  orderBy: string | null = 'id'
): Promise<any[]> {
  const ckey = `t:${table}|${columns}|${filterSig(apply)}|${orderBy}`;
  // the same query asked by two parts of a page at the same moment → one network trip; when shared, every caller gets its own copy
  const running = inflight.get(ckey);
  if (running) { running.n++; return copyRows(await running.p); }
  const job = { p: fetchAllNow(table, columns, apply, orderBy, ckey), n: 1 };
  inflight.set(ckey, job);
  try { const rows = await job.p; return job.n > 1 ? copyRows(rows) : rows; } finally { inflight.delete(ckey); }
}
async function fetchAllNow(table: string, columns: string, apply: ((q: any) => any) | undefined, orderBy: string | null, ckey: string): Promise<any[]> {
  const pageSize = 1000;
  const page = async (from: number): Promise<any[]> => {
    let q: any = supabase.from(table).select(columns);
    if (apply) q = apply(q);
    if (orderBy) q = q.order(orderBy, { ascending: true });
    const { data, error } = await q.range(from, from + pageSize - 1);
    if (error) throw error;
    return data || [];
  };
  const out: any[] = [];
  try {
    // first page, then the rest 4 pages at a time (in parallel) – a 6,000-row table loads in 2 trips instead of 6
    const first = await page(0); out.push(...first);
    for (let from = pageSize; first.length === pageSize; from += pageSize * 4) {
      const batch = await Promise.all([0, 1, 2, 3].map(i => page(from + i * pageSize)));
      let short = false;
      for (const rows of batch) { if (short) break; out.push(...rows); if (rows.length < pageSize) short = true; }
      if (short) break;
    }
  } catch (err: any) {
    // no connection → show the last saved copy instead of an error page
    if (isNetErr(err)) { const c = await cacheGet<any[]>(ckey); if (c) { markStale(); return c.v; } }
    throw err;
  }
  void cacheSet(ckey, out);
  return out;
}

export function errMsg(err: any): string {
  return String(err?.message || err?.details || err || 'Unknown error');
}

/** Atomic stock change done inside the database (needs sql/01_atomic_stock.sql). delta can be negative. Throws if stock would go below 0. */
export async function adjustReady(id: any, delta: number): Promise<void> {
  const { error } = await supabase.rpc('pommys_adjust_ready', { p_id: id, p_delta: delta });
  if (error) throw error;
}
export async function adjustFabric(id: any, delta: number): Promise<void> {
  const { error } = await supabase.rpc('pommys_adjust_fabric', { p_id: id, p_delta: delta });
  if (error) throw error;
}
