import { readJson, writeJson, withKvRetry, type DesignInfo, type Swatch } from './masterStore';
import { baseBatchCode } from './helpers';

/**
 * Details kept PER BATCH (= per Local Name): Material, Fit, size-wise Rate / MRP, photos and colour squares.
 * Nothing here is shared with another Local Name and nothing is averaged – a size without its own rate has NO rate.
 */
export interface BatchInfo {
  material?: string;
  fit?: string;
  /** size-wise selling rate / MRP: { M: {price: 450, mrp: 599} } */
  rates?: Record<string, { price?: number; mrp?: number }>;
  /** the main (cover) photo uploaded for this batch from the 🖼️ editor */
  main?: string;
  photos?: string[];
  swatches?: Swatch[];
  /** the main photo of this batch was deleted on purpose – do not show another one */
  hideMain?: boolean;
  /** when the size-wise Rate / MRP was last saved (the last edited rate wins for the whole item) */
  ratesAt?: string;
}

export const BATCH_INFO_PATH = 'catalog/batch_info.json';
/** the key of a batch: CUT-26-001-P1 / -P2 are parts of ONE batch and share its details */
export const bkey = (code: any) => baseBatchCode(String(code ?? '').trim());
const bk = bkey;

export const loadBatchInfo = (): Promise<Record<string, BatchInfo>> => readJson<BatchInfo>(BATCH_INFO_PATH);

/** replaces the given fields of one batch (a field that is not passed stays as it is; rates / photos / swatches are replaced as a whole when passed) */
export const saveBatchInfo = (code: string, patch: BatchInfo, opts?: { renameFrom?: string }): Promise<void> => withKvRetry(async () => {
  const all = await loadBatchInfo();
  const k = bk(code); if (!k) return;
  const from = opts?.renameFrom ? bk(opts.renameFrom) : '';
  const old: BatchInfo = all[k] || (from && from !== k ? all[from] : undefined) || {};
  const next: BatchInfo = { ...old };
  (Object.keys(patch) as (keyof BatchInfo)[]).forEach(f => {
    const v: any = patch[f];
    if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0) || (f === 'rates' && v && Object.keys(v).length === 0)) delete (next as any)[f];
    else (next as any)[f] = v;
  });
  if (patch.rates !== undefined) next.ratesAt = new Date().toISOString();
  all[k] = next;
  if (from && from !== k) delete all[from];
  await writeJson(BATCH_INFO_PATH, all);
});

/**
 * A DesignInfo-shaped view of ONE batch, so the existing screens can call rateFor(info, size).
 * Size-wise Rate / MRP: the batch's own rate for that size; for a size the batch has none, the rate entered for
 * THAT SAME SIZE on the design (exactly as entered – never averaged, never a "general" price).
 * price / mrp (the "general" rate) stay empty.
 * Photos / colour squares: ONLY the batch's own (a photo must always be of the real stock item).
 * Material / Fit show the batch's own value, else the design's stored one (descriptive text only – never a price).
 */
export function infoForBatch(bi: BatchInfo | undefined, design: DesignInfo | undefined, model: string, designNo: string): DesignInfo {
  const rates: Record<string, { price?: number; mrp?: number }> = {};
  Object.entries(design?.rates || {}).forEach(([sz, r]) => { if (r && (Number(r.price) > 0 || Number(r.mrp) > 0)) rates[sz] = { price: Number(r.price) || undefined, mrp: Number(r.mrp) || undefined }; });
  Object.entries(bi?.rates || {}).forEach(([sz, r]) => {
    if (!r) return;
    const d = rates[sz] || {};
    // the batch's own value wins; a value the batch left empty (e.g. MRP only) keeps the design's value for that size
    rates[sz] = { price: Number(r.price) > 0 ? Number(r.price) : d.price, mrp: Number(r.mrp) > 0 ? Number(r.mrp) : d.mrp };
  });
  const has = Object.keys(rates).length > 0;
  return {
    model, design: designNo || '-',
    material: bi?.material || design?.material,
    fit: bi?.fit || design?.fit,
    sizes: has ? Object.keys(rates).join(', ') : undefined,
    rates: has ? rates : undefined,
    photos: bi?.photos,
    swatches: bi?.swatches,
    hideMain: bi?.hideMain
  };
}

/**
 * ONE rate per item: all batches of the same item (key = Model | Design | Local Name, given by `keyOf`) show the same
 * size-wise Rate / MRP – for every size the LAST EDITED one (latest ratesAt; batches never edited: the newest batch).
 * Nothing is averaged. Returns a new map; the stored file is not changed.
 */
export function unifyItemRates(binfo: Record<string, BatchInfo>, rows: any[], keyOf: (r: any) => string): Record<string, BatchInfo> {
  const groups = new Map<string, Set<string>>();
  rows.forEach(r => { const c = bkey(r?.batch_code); if (!c) return; const k = keyOf(r); if (!k) return; const g = groups.get(k) || new Set<string>(); g.add(c); groups.set(k, g); });
  const out: Record<string, BatchInfo> = { ...binfo };
  const newer = (a: string, b: string) => { const ta = binfo[a]?.ratesAt || '', tb = binfo[b]?.ratesAt || ''; if (ta !== tb) return ta > tb; return a.localeCompare(b, undefined, { numeric: true }) > 0; };
  groups.forEach(codes => {
    const list = Array.from(codes).filter(c => binfo[c]?.rates && Object.keys(binfo[c].rates!).length);
    if (list.length < 1 || codes.size < 2) return;
    const merged: Record<string, { price?: number; mrp?: number }> = {}; const from: Record<string, string> = {};
    list.forEach(c => Object.entries(binfo[c].rates || {}).forEach(([sz, r]) => { if (!r || !(Number(r.price) > 0 || Number(r.mrp) > 0)) return; if (!from[sz] || newer(c, from[sz])) { merged[sz] = { ...r }; from[sz] = c; } }));
    if (!Object.keys(merged).length) return;
    codes.forEach(c => { out[c] = { ...(binfo[c] || {}), rates: merged }; });
  });
  return out;
}
