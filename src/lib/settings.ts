import { readJson, writeJson, withKvRetry } from './masterStore';

/**
 * ⚙️ Admin Settings – values that used to be fixed inside the code. Admin changes them on the Settings page; they are
 * saved in Storage  catalog/settings.json  and a copy is kept in this browser so every screen can read them at once.
 */
export interface AppSettings {
  idleHours: number;        // auto logout after this many hours without any click
  tempIdleMinutes: number;  // Admin on a computer that is not his own
  maxOffice: number;        // OFFICE logins allowed
  maxSalesman: number;      // SALESMAN logins allowed
  maxLoginTries: number;    // wrong passwords before the lock
  lockMinutes: number;      // how long the lock lasts
  fallbackDiscount: number; // % below Selling price used as cost when no Cost Sheet / Busy cost exists
  partlyLateDays: number;   // an order partly in production is "late" after this many days
  lowStockDefault: number;  // default minimum level for a new Store Room trim
  gstOptions: string;       // GST % choices, comma separated
  lockedUpTo: string;       // YYYY-MM-DD: records on or before this date are locked (closed period); empty = no lock
}
export const SETTING_DEFAULTS: AppSettings = {
  idleHours: 8, tempIdleMinutes: 30, maxOffice: 5, maxSalesman: 5, maxLoginTries: 5, lockMinutes: 5,
  fallbackDiscount: 20, partlyLateDays: 15, lowStockDefault: 20, gstOptions: '0,5,12,18', lockedUpTo: ''
};
const LIMITS: Record<Exclude<keyof AppSettings, 'gstOptions' | 'lockedUpTo'>, [number, number]> = {
  idleHours: [0.25, 72], tempIdleMinutes: [5, 600], maxOffice: [0, 100], maxSalesman: [0, 100], maxLoginTries: [3, 20],
  lockMinutes: [1, 120], fallbackDiscount: [0, 90], partlyLateDays: [1, 365], lowStockDefault: [0, 100000]
};
const KEY = 'pommys_settings';
const PATH = 'catalog/settings.json';

export function sanitizeSettings(raw: any): AppSettings {
  const out: any = { ...SETTING_DEFAULTS };
  for (const k of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    const n = Number(raw?.[k]);
    if (raw?.[k] !== undefined && raw?.[k] !== '' && Number.isFinite(n)) out[k] = Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], n));
  }
  const lk = String(raw?.lockedUpTo ?? '').trim();
  out.lockedUpTo = /^\d{4}-\d{2}-\d{2}$/.test(lk) ? lk : '';
  const g = String(raw?.gstOptions ?? '').split(',').map(x => x.trim()).filter(x => x !== '' && Number.isFinite(Number(x)) && Number(x) >= 0 && Number(x) <= 100);
  if (g.length) out.gstOptions = Array.from(new Set(g.map(x => String(Number(x))))).join(',');
  return out;
}

let cur: AppSettings = (() => { try { return sanitizeSettings(JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { return { ...SETTING_DEFAULTS }; } })();
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(cur)); } catch { /* ignore */ } };

export const getSettings = (): AppSettings => cur;
export const gstChoices = (keep?: string | number): string[] => {
  const l = cur.gstOptions.split(',');
  const k = keep === undefined || keep === '' ? '' : String(Number(keep)); // a slip saved with a % that is no longer listed must still show it
  return k && k !== 'NaN' && !l.includes(k) ? [...l, k].sort((a, b) => Number(a) - Number(b)) : l;
};

export async function loadSettings(): Promise<AppSettings> {
  const all = await readJson<any>(PATH);
  if (all.app) { cur = sanitizeSettings(all.app); keep(); }
  return cur;
}
export const saveSettings = (s: Partial<AppSettings>): Promise<AppSettings> => withKvRetry(async () => {
  const next = sanitizeSettings(s);
  const all = await readJson<any>(PATH);
  all.app = { ...next, updated: new Date().toISOString() };
  await writeJson(PATH, all);
  cur = next; keep();
  return cur;
});
