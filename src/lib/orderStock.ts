import { fetchAll } from './supabase';
import { num, baseBatchCode } from './helpers';
import { loadSizeLedger, loadCutSizes, sizesFor, sortSizes, NO_SIZE } from './sizeLedger';
import { loadBatchMeta } from './batchMeta';
import { loadDesignMaster, designLookup, type DesignInfo } from './masterStore';
import { loadBatchInfo, infoForBatch, bkey, unifyItemRates, type BatchInfo } from './batchInfo';
import { loadBatchNames, nameFor } from './batchNames';
import { loadStockCats, catOf, type StockCat } from './stockCat';
import type { StockRow } from '../modules/OrderPicker';
import { loadOrders, wipBooked } from './orders';
import { loadSlipsAll } from './packingSlip';

export interface OrderStock {
  stock: StockRow[];
  labelOf: (x: { r: any }) => string;
  colorOf: (r: any) => string;
  designOf: (r: any) => string;
  infoOf: (r: any) => DesignInfo | undefined;
  names: Record<string, string>;
  cats: Record<string, StockCat>;
}

/**
 * Central Godown stock, one row per Batch × Size (same rules as the Ready Stock page) – used by the Order / Indent form.
 * source 'WIP' = pieces still in production (pommys_production_wip, any stage before Ready Stock) – the "On Process" page.
 */
export async function loadOrderStock(source: 'READY' | 'WIP' = 'READY'): Promise<OrderStock> {
  const isWip = source === 'WIP';
  const ready = isWip
    ? (await fetchAll('pommys_production_wip', '*', (q: any) => q.neq('current_status', 'Ready Stock'))).filter((r: any) => num(r.total_pieces) > 0).map((r: any) => ({ ...r, ready_pieces: r.total_pieces }))
    : (await fetchAll('pommys_ready_stock', '*')).filter((r: any) => num(r.ready_pieces) > 0);
  const [meta, names, cats, ledger, cut, dm, binfo] = await Promise.all([
    loadBatchMeta(ready.map((r: any) => ({ batch_code: r.batch_code || '', model_name: r.model_name }))).catch(() => ({} as any)),
    loadBatchNames().catch(() => ({} as Record<string, string>)),
    loadStockCats().catch(() => ({} as Record<string, StockCat>)),
    loadSizeLedger().catch(() => ({} as any)),
    loadCutSizes().catch(() => ({} as any)),
    loadDesignMaster().then(designLookup).catch(() => (() => undefined) as (m: string, d: string) => DesignInfo | undefined),
    loadBatchInfo().catch(() => ({} as Record<string, BatchInfo>))
  ]);
  // On Process rows carry the cutting label as model_name ("X NIGHTY - L SIZE"): use the real Model / Size from the batch, like the Production page does
  if (isWip) ready.forEach((r: any) => { const m = meta[r.batch_code || '']; if (m?.model) r.model_name = m.model; });
  const designOf = (r: any) => (r.design_no && r.design_no !== '-' ? r.design_no : meta[r.batch_code || '']?.design || '-');
  const colorOf = (r: any) => (r.color && r.color !== '-' ? r.color : meta[r.batch_code || '']?.color || '-');
  // the rate of a size is the one given to THIS batch (Local Name); there is no general / design-wide price
  const binfoU = unifyItemRates(binfo, ready, (r: any) => { const nm = nameFor(names, String(r.batch_code || '')); return nm ? `${r.model_name}|${designOf(r)}|${nm}`.toLowerCase() : ''; });
  const infoOf = (r: any) => infoForBatch(binfoU[bkey(r.batch_code)], dm(r.model_name, designOf(r)), r.model_name, designOf(r));
  const labelOf = (x: { r: any }) => `${nameFor(names, x.r.batch_code) || x.r.model_name} · ${designOf(x.r)}`;
  const stock: StockRow[] = [];
  ready.forEach((r: any) => {
    let m = sizesFor(r.batch_code, Math.floor(num(r.ready_pieces)), ledger, cut);
    const ms = meta[r.batch_code || '']?.size;
    if (isWip && !Object.keys(m).length && ms && !ledger[r.batch_code]) m = { [ms]: Math.floor(num(r.ready_pieces)) };
    const keys = Object.keys(m).length ? Object.keys(m).sort(sortSizes) : [NO_SIZE];
    keys.forEach(k => { const have = Object.keys(m).length ? m[k] : Math.floor(num(r.ready_pieces)); if (have > 0) stock.push({ key: `${r.batch_code}|${k}`, r, size: k, left: have, ...(isWip ? { stage: String(r.current_status || '') } : {}) }); });
  });
  return { stock, labelOf, colorOf, designOf, infoOf, names, cats };
}
export { catOf };

/**
 * Ready pieces that are already promised to an open order which was booked on production.
 * When a booked batch reaches Ready Stock, its pieces must not be sold again: reserved = booked − pieces still in production.
 * key = model|design|size
 */
export async function loadReserved(): Promise<Map<string, number>> {
  try {
    const [orders, slips, wip] = await Promise.all([loadOrders(), loadSlipsAll(), loadOrderStock('WIP')]);
    const inProd = new Map<string, number>();
    wip.stock.forEach(x => { const k = `${x.r.model_name || '-'}|${wip.designOf(x.r)}|${x.size}`; inProd.set(k, (inProd.get(k) || 0) + x.left); });
    const out = new Map<string, number>();
    wipBooked(orders, slips).forEach((n, k) => { const r = n - (inProd.get(k) || 0); if (r > 0) out.set(k, r); });
    return out;
  } catch { return new Map(); }
}
