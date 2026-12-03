/** Slows down password guessing: 5 wrong tries → locked for 5 minutes (kept in this browser). */
import { getSettings } from './settings';
const KEY = 'pommys_login_guard';
const MAX = () => getSettings().maxLoginTries; const LOCK_MS = () => getSettings().lockMinutes * 60 * 1000;
const read = (): { n: number; until: number } => { try { return JSON.parse(localStorage.getItem(KEY) || '') || { n: 0, until: 0 }; } catch { return { n: 0, until: 0 }; } };
const write = (v: { n: number; until: number }) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* ignore */ } };
export const lockLeftMs = (): number => Math.max(0, read().until - Date.now());
/** returns tries left (0 = now locked) */
export function recordFail(): number {
  const g = read(); const n = (g.until && g.until < Date.now() ? 0 : g.n) + 1;
  if (n >= MAX()) { write({ n: 0, until: Date.now() + LOCK_MS() }); return 0; }
  write({ n, until: 0 }); return MAX() - n;
}
export const recordOk = () => write({ n: 0, until: 0 });
