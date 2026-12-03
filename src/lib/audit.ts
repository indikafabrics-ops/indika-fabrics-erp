import { readJson, writeJson, setActorNameFn, withKvRetry } from './masterStore';

/**
 * Who did what. One file per month (catalog/audit/2026-12.json) – old entries are NEVER deleted,
 * and a busy month never makes the file too large to write. Visible to Admin only.
 */
export interface AuditEntry { id: string; ts: string; who: string; role: string; text: string }

let actor: { who: string; role: string } = { who: 'unknown', role: '' };
export const setAuditUser = (u: any) => { actor = { who: String(u?.full_name || u?.username || 'unknown'), role: String(u?.role || '') }; };
export const getAuditUser = () => actor;
setActorNameFn(() => actor.who + (actor.role ? ` (${actor.role})` : ''));

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const pathOf = (m: string) => `catalog/audit/${m}.json`;
const LEGACY = 'catalog/audit.json';

/** latest months first; `months` = how many months back to read (default this + previous 2) */
export async function loadAudit(months = 3): Promise<AuditEntry[]> {
  const now = new Date();
  const keys = Array.from({ length: months }, (_, i) => monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  const parts = await Promise.all([...keys.map(k => readJson<AuditEntry>(pathOf(k))), readJson<AuditEntry>(LEGACY)]);
  const seen = new Set<string>(), out: AuditEntry[] = [];
  parts.forEach(p => Object.values(p).forEach(e => { if (e && e.id && !seen.has(e.id)) { seen.add(e.id); out.push(e); } }));
  return out.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
}

const PENDING = 'pommys_audit_pending';
const readPending = (): AuditEntry[] => { try { return JSON.parse(localStorage.getItem(PENDING) || '[]') || []; } catch { return []; } };
const writePending = (l: AuditEntry[]) => { try { if (l.length) localStorage.setItem(PENDING, JSON.stringify(l.slice(-500))); else localStorage.removeItem(PENDING); } catch { /* ignore */ } };
let chain: Promise<void> = Promise.resolve();

/**
 * fire-and-forget: never blocks or breaks the real work. Entries are written one after another (so this browser never
 * collides with itself), retried when somebody else wrote the same month at that moment, and kept on this device
 * until they could be saved (e.g. no Internet) – an audit entry is not silently lost.
 */
export function logAction(text: string) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const entry: AuditEntry = { id, ts: new Date().toISOString(), ...actor, text };
  writePending([...readPending(), entry]);
  chain = chain.then(async () => {
    const list = readPending();
    if (!list.length) return;
    try {
      // group by month of the entry (old pending entries go to their own month)
      const byMonth = new Map<string, AuditEntry[]>();
      list.forEach(e => { const k = monthKey(new Date(e.ts)); byMonth.set(k, [...(byMonth.get(k) || []), e]); });
      for (const [m, es] of byMonth) {
        await withKvRetry(async () => {
          const all = await readJson<AuditEntry>(pathOf(m));
          es.forEach(e => { all[e.id] = e; });
          await writeJson(pathOf(m), all);
        }, 8);
      }
      const done = new Set(list.map(e => e.id));
      writePending(readPending().filter(e => !done.has(e.id)));
    } catch { /* stays on this device and is tried again with the next action */ }
  });
}
