import { readJson, writeJson } from './masterStore';

/**
 * Which Bale each Fabric line (pommys_fabric_stock row) came from — kept in Storage (assets/catalog/stockbale.json,
 * stock id → Bale No), so the database is not changed. Set while entering the Purchase or later in Analysis → Bill / Bale கணக்கு.
 */
const PATH = 'catalog/stockbale.json';

export async function loadStockBale(): Promise<Record<string, string>> {
  const raw = await readJson<any>(PATH);
  const out: Record<string, string> = {};
  Object.entries(raw).forEach(([k, v]) => { const s = String(v ?? '').trim(); if (s) out[k] = s; });
  return out;
}

/** '' removes the entry */
export async function saveStockBale(entries: Record<string, string>): Promise<Record<string, string>> {
  const all = await loadStockBale();
  Object.entries(entries).forEach(([k, v]) => { const s = String(v ?? '').trim(); if (s) all[k] = s; else delete all[k]; });
  await writeJson(PATH, all as any);
  return all;
}
