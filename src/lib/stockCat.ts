import { readJson, writeJson, withKvRetry } from './masterStore';

/** Ready-stock divisions (kept per batch in assets/store/stockcat.json — no database change) */
export const STOCK_CATS = ['Main Stock', 'Online Stock', 'Existing Stock', 'Others'] as const;
export type StockCat = typeof STOCK_CATS[number];
const PATH = 'store/stockcat.json';

/** not chosen yet: opening-stock batches (OPN-…) are "Existing", batches made through Cutting are "Main" */
export const defaultCat = (code: string): StockCat => (/^OPN/i.test(String(code || '')) ? 'Existing Stock' : 'Main Stock');

export async function loadStockCats(): Promise<Record<string, StockCat>> {
  const raw = await readJson<any>(PATH);
  const out: Record<string, StockCat> = {};
  Object.entries(raw).forEach(([k, v]) => { if ((STOCK_CATS as readonly string[]).includes(v as string)) out[k] = v as StockCat; });
  return out;
}

export const saveStockCats = (entries: Record<string, StockCat>): Promise<void> => withKvRetry(async () => {
  const clean = Object.entries(entries).filter(([k, v]) => k && v);
  if (!clean.length) return;
  const all = await loadStockCats();
  clean.forEach(([k, v]) => { all[k] = v; });
  await writeJson(PATH, all as any);
});

export const catOf = (cats: Record<string, StockCat>, code: string): StockCat => cats[code] || cats[String(code || '').replace(/(-P\d*)+$/, '')] || defaultCat(code);
