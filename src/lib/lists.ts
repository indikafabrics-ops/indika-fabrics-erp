import { readJson, writeJson, withKvRetry } from './masterStore';
import { tr } from './i18n';

/**
 * Simple pick-list masters (Transport, Tailor, Fabric item, Trim, Colour, Fit, Material, Size, Model).
 * Names added here show up in every drop-down next to the names that already come from old entries.
 * Storage JSON  store/lists.json  { transport: ["VRL", ...], colour: [...], ... }
 */
export type ListKey = 'transport' | 'tailor' | 'item' | 'trim' | 'colour' | 'fit' | 'material' | 'size' | 'model';
const PATH = 'store/lists.json';
export type Lists = Partial<Record<ListKey, string[]>>;

export async function loadLists(): Promise<Lists> {
  const j: any = await readJson<any>(PATH);
  const out: Lists = {};
  (Object.keys(j) as ListKey[]).forEach(k => { if (Array.isArray(j[k])) out[k] = j[k].map((x: any) => String(x).trim()).filter(Boolean); });
  return out;
}
const mutate = (key: ListKey, fn: (l: string[]) => string[]): Promise<void> => withKvRetry(async () => {
  const all = await loadLists(); // latest copy first
  all[key] = Array.from(new Set(fn(all[key] || []))).sort((a, b) => a.localeCompare(b));
  await writeJson(PATH, all);
});
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const addToList = (key: ListKey, name: string) => mutate(key, l => { const n = name.trim(); if (!n) throw new Error(tr('பெயர் தேவை.', 'Name is required.')); return l.some(x => same(x, n)) ? l : [...l, n]; });
export const renameInList = (key: ListKey, oldName: string, name: string) => mutate(key, l => { const n = name.trim(); if (!n) throw new Error(tr('பெயர் தேவை.', 'Name is required.')); if (!same(oldName, n) && l.some(x => same(x, n))) throw new Error(tr(`"${n}" ஏற்கனவே உள்ளது.`, `"${n}" already exists.`)); return l.map(x => (same(x, oldName) ? n : x)); });
export const removeFromList = (key: ListKey, name: string) => mutate(key, l => l.filter(x => !same(x, name)));
/** quiet helper for entry pages: remember a name typed once (e.g. a Transport) – never blocks saving */
export const rememberName = (key: ListKey, name: string) => { const n = String(name || '').trim(); if (n) addToList(key, n).catch(() => { /* optional */ }); };
