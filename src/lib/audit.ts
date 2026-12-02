import { readJson, writeJson, setActorNameFn } from './masterStore';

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

/** fire-and-forget: never blocks or breaks the real work */
export function logAction(text: string) {
  (async () => {
    try {
      const path = pathOf(monthKey(new Date()));
      const all = await readJson<AuditEntry>(path);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      all[id] = { id, ts: new Date().toISOString(), ...actor, text };
      await writeJson(path, all);
    } catch { /* audit is best-effort */ }
  })();
}
