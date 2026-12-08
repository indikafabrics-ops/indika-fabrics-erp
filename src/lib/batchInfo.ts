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
  all[k] = next;
  if (from && from !== k) delete all[from];
  await writeJson(BATCH_INFO_PATH, all);
});

/**
 * A DesignInfo-shaped view of ONE batch, so the existing screens can call rateFor(info, size).
 * price / mrp (the "general" rate) are always empty: only the size-wise rate of the batch itself is used.
 * Material / Fit show the batch's own value, else the design's stored one (descriptive text only – never a price).
 */
export function infoForBatch(bi: BatchInfo | undefined, design: DesignInfo | undefined, model: string, designNo: string): DesignInfo {
  return {
    model, design: designNo || '-',
    material: bi?.material || design?.material,
    fit: bi?.fit || design?.fit,
    sizes: bi?.rates ? Object.keys(bi.rates).join(', ') : undefined,
    rates: bi?.rates,
    photos: bi?.photos,
    swatches: bi?.swatches,
    hideMain: bi?.hideMain
  };
}
