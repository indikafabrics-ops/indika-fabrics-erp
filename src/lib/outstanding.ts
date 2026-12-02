import { loadNet } from './netWorth';
import { readJson, writeJson } from './masterStore';

/**
 * Outstanding (Sundry Debtors) per Party – only a warning at order time; no credit limit is enforced.
 * Source 1 (preferred): the list uploaded from Busy (Excel / CSV)  → store/outstanding.json
 * Source 2 (fallback):  the Admin's Net Position S.D list          → store/networth.json
 */
const PATH = 'store/outstanding.json';
const norm = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9஀-௿]+/g, ' ').replace(/\b(m\/s|mr|mrs|ms|shri|sri|the)\b/g, '').replace(/\s+/g, ' ').trim();
export type Outstanding = { name: string; amount: number }[];
export interface OutstandingFile { asOf: string; by: string; file: string; rows: Outstanding }

export async function loadOutstandingFile(): Promise<OutstandingFile | null> {
  try { const j: any = await readJson<any>(PATH); return j && Array.isArray(j.rows) && j.rows.length ? j as OutstandingFile : null; } catch { return null; }
}
export const saveOutstandingFile = (f: OutstandingFile | { asOf: string; by: string; file: string; rows: [] }) => writeJson(PATH, f);

export async function loadOutstanding(): Promise<Outstanding> {
  const up = await loadOutstandingFile();
  if (up) return up.rows;
  try {
    const n = await loadNet();
    return (n.draft.sd || []).map(e => ({ name: String(e.name || ''), amount: Number(String(e.amount || '').replace(/,/g, '')) || 0 })).filter(e => e.name && e.amount > 0);
  } catch { return []; }
}
/** the entry whose name matches the party (exact, or one contains the other) – total of all matching entries */
export function outstandingFor(list: Outstanding, party: string): number {
  const p = norm(party);
  if (!p) return 0;
  const toks = (x: string) => x.split(' ').filter(Boolean);
  const pt = toks(p);
  // exact name, same words in another order, or the shorter name (at least 2 words) fully inside the longer one – a single word never matches loosely
  return list.filter(e => {
    const n = norm(e.name); if (!n) return false;
    if (n === p) return true;
    const nt = toks(n); const [sh, lo] = nt.length <= pt.length ? [nt, pt] : [pt, nt];
    return sh.length >= 2 && sh.every(t => lo.includes(t));
  }).reduce((a, e) => a + e.amount, 0);
}

/** "1,23,456.50 Dr" → 123456.5   ·   "... Cr" → negative (an advance, not outstanding) */
export function parseBalance(v: string): number {
  const t = String(v || '').trim(); if (!t) return 0;
  const cr = /\bcr\b|cr\.?$/i.test(t) && !/\bdr\b/i.test(t);
  const n = Number(t.replace(/[^0-9.\-]/g, '')) || 0;
  return cr ? -Math.abs(n) : n;
}
