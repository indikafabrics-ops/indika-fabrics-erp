import { readJson, writeJson, archiveJsonItem, withKvRetry } from './masterStore';
import { num } from './helpers';
import { tr } from './i18n';

/**
 * Model-wise cost sheet (cloth + "Cut to Pack" lines), kept in Storage JSON (no DB change).
 * Each line belongs to a stage so a batch's value grows as it moves forward.
 */
export type CostStage = 'Cutting' | 'Stitching' | 'QC Check' | 'Packing' | 'Overhead';
export const COST_STAGES: CostStage[] = ['Cutting', 'Stitching', 'QC Check', 'Packing', 'Overhead'];
/** sizeRates: optional per-size rate that replaces the base rate (e.g. bigger size needs more stitching) */
export interface CostLine { name: string; stage: CostStage; rate: number; sizeRates?: Record<string, number>; /** trims: how many of this item one piece uses (buttons 4, label 1, thread 0.05 cone…) – used for the trims purchase plan */ perPc?: number }
/** one size of a model: its own meter consumption and the company-fixed Price / MRP for that size */
export interface SizeCost { size: string; consumption: number; companyPrice?: number; companyMrp?: number }
export interface CostSheet {
  model: string; consumption: number; clothRate: number; lines: CostLine[]; updated?: string;
  /** Price fixing: % over Costing -> System Price (rounded to whole rupee); Company Price is typed by the owner */
  pricePct?: number; companyPrice?: number;
  /** MRP fixing: % over System Price -> System MRP (rounded); Company MRP is typed by the owner */
  mrpPct?: number; companyMrp?: number;
  /** size-wise consumption + company price/MRP (older sheets have none: `consumption` applies to every size) */
  sizes?: SizeCost[];
  /** warn when company price margin falls below this % (default 15) */
  minMarginPct?: number;
  /** dealer discount % taken off the Company Price (default 10) */
  dealerPct?: number;
}

const PATH = 'catalog/costsheets.json';
export const modelKey = (m: string) => String(m || '').toUpperCase().replace(/\s+/g, ' ').trim();

/** the owner's own sample format (Night Suit Cut to Pack) – starting point for a new model */
export const SAMPLE_LINES: CostLine[] = [
  ['Cutting', 'Cutting', 5], ['Assorting', 'Cutting', 1],
  ['Stitching', 'Stitching', 35], ['Overlock', 'Stitching', 3], ['Yarn', 'Stitching', 5], ['Main Label', 'Stitching', 1.25], ['Size Label', 'Stitching', 0.5],
  ['Button & Kaja', 'Stitching', 7.5], ['Zip', 'Stitching', 0], ['Canvass', 'Stitching', 3], ['Lace', 'Stitching', 0], ['Piping', 'Stitching', 2], ['Plain Cloth', 'Stitching', 0], ['Elastic / Embroid', 'Stitching', 3],
  ['Trimming & Q.C', 'QC Check', 2], ['Ironing', 'QC Check', 3],
  ['Tag', 'Packing', 1], ['Tag Rope', 'Packing', 0.2], ['Cover', 'Packing', 1.5], ['Card', 'Packing', 1], ['Carton Box', 'Packing', 1], ['Packing Kistan', 'Packing', 0.5],
  ['E.B & Rent', 'Overhead', 2], ['Labour Welfare', 'Overhead', 2], ['Freight', 'Overhead', 2],
  ['Factory Expense', 'Overhead', 10], ['Office Expenses', 'Overhead', 5], ['Miscellaneous', 'Overhead', 2]
].map(([name, stage, rate]) => ({ name: name as string, stage: stage as CostStage, rate: rate as number }));

export async function loadCostSheets(): Promise<Record<string, CostSheet>> {
  return readJson<CostSheet>(PATH);
}
export const saveCostSheet = (s: CostSheet): Promise<void> => withKvRetry(async () => {
  const all = await readJson<CostSheet>(PATH); // re-read so two people do not overwrite each other
  all[modelKey(s.model)] = { ...s, model: s.model.trim(), updated: new Date().toISOString() };
  await writeJson(PATH, all);
});
export const deleteCostSheet = (model: string, impact?: string[]): Promise<void> => withKvRetry(async () => {
  const all = await readJson<CostSheet>(PATH);
  await archiveJsonItem({ path: PATH, key: modelKey(model), value: all[modelKey(model)], label: `Cost Sheet: ${model}`, impact });
  delete all[modelKey(model)];
  await writeJson(PATH, all);
});

export const clothCost = (s: CostSheet) => num(s.consumption) * num(s.clothRate);
export const stageSum = (s: CostSheet, st: CostStage) => s.lines.filter(l => l.stage === st).reduce((a, l) => a + num(l.rate), 0);
export const cutToPack = (s: CostSheet) => s.lines.reduce((a, l) => a + num(l.rate), 0);
export const totalCost = (s: CostSheet) => clothCost(s) + cutToPack(s);

export const DEFAULT_MIN_MARGIN = 15;
/** defaults used whenever a sheet has no % of its own */
export const DEF_PRICE_PCT = 30, DEF_MRP_PCT = 65, DEF_DEALER_PCT = 10;
export const pricePctOf = (s: CostSheet) => (num(s.pricePct) > 0 ? num(s.pricePct) : DEF_PRICE_PCT);
export const mrpPctOf = (s: CostSheet) => (num(s.mrpPct) > 0 ? num(s.mrpPct) : DEF_MRP_PCT);
export const dealerPctOf = (s: CostSheet) => (num(s.dealerPct) > 0 ? num(s.dealerPct) : DEF_DEALER_PCT);
const sk = (z: string) => String(z || '').trim().toUpperCase();
/** sizes of a sheet; an older single-consumption sheet behaves as one size "ALL" */
export const sheetSizes = (s: CostSheet): SizeCost[] => (s.sizes && s.sizes.length ? s.sizes : [{ size: 'ALL', consumption: num(s.consumption), companyPrice: s.companyPrice, companyMrp: s.companyMrp }]);
/** meters per piece for a size (exact size match, else the sheet's average / single value) */
export const consFor = (s: CostSheet, size: string): number => {
  const z = (s.sizes || []).find(x => sk(x.size) === sk(size));
  return z && num(z.consumption) > 0 ? num(z.consumption) : num(s.consumption);
};
export const lineRate = (l: CostLine, size?: string): number => {
  const o = size && l.sizeRates ? l.sizeRates[size] : undefined;
  return o !== undefined && o !== null && String(o) !== '' ? num(o) : num(l.rate);
};
export const clothCostFor = (s: CostSheet, size: string) => consFor(s, size) * num(s.clothRate);
export const cutToPackFor = (s: CostSheet, size: string) => s.lines.reduce((a, l) => a + lineRate(l, size), 0);
export const stageSumFor = (s: CostSheet, st: CostStage, size: string) => s.lines.filter(l => l.stage === st).reduce((a, l) => a + lineRate(l, size), 0);
export const totalCostFor = (s: CostSheet, size: string) => clothCostFor(s, size) + cutToPackFor(s, size);
/** System (computer) price = Costing + Price %, paise removed (nearest rupee) */
export const sysPriceFor = (s: CostSheet, size: string) => { const c = totalCostFor(s, size); return c > 0 ? Math.round(c * (1 + pricePctOf(s) / 100)) : 0; };
/** System MRP = System Price + MRP %, nearest rupee */
export const sysMrpFor = (s: CostSheet, size: string) => { const p = sysPriceFor(s, size); return p > 0 ? Math.round(p * (1 + mrpPctOf(s) / 100)) : 0; };
export const companyPriceFor = (s: CostSheet, size: string) => { const z = (s.sizes || []).find(x => sk(x.size) === sk(size)); return num(z ? z.companyPrice : s.companyPrice) || (z ? 0 : num(s.companyPrice)); };
export const companyMrpFor = (s: CostSheet, size: string) => { const z = (s.sizes || []).find(x => sk(x.size) === sk(size)); return num(z ? z.companyMrp : s.companyMrp) || (z ? 0 : num(s.companyMrp)); };
/** older average-based helpers (kept for the value reports) */
export const sysPrice = (s: CostSheet) => totalCost(s) > 0 ? Math.round(totalCost(s) * (1 + pricePctOf(s) / 100)) : 0;
export const sysMrp = (s: CostSheet) => sysPrice(s) > 0 ? Math.round(sysPrice(s) * (1 + mrpPctOf(s) / 100)) : 0;
/** profit % of a selling value over costing */
export const marginPct = (value: number, cost: number) => cost > 0 && value > 0 ? ((value - cost) / cost) * 100 : 0;
/** Dealer Price = Company Price minus dealer discount % (nearest rupee); 0 until a Company Price is fixed */
export const dealerPriceFor = (s: CostSheet, size: string) => { const cp = companyPriceFor(s, size); return cp > 0 ? Math.round(cp * (1 - dealerPctOf(s) / 100)) : 0; };
/** Mark Down % = how much our price is below the MRP, as % of MRP (MRP is for our own outlets' retail customers) */
export const markDownPct = (price: number, mrp: number) => mrp > 0 && price > 0 ? ((mrp - price) / mrp) * 100 : 0;

/** warnings for one sheet: loss, thin margin, price not fixed, cloth-rate drift from the latest Cutting */
export function sheetWarnings(s: CostSheet, latestRate?: number): string[] {
  const w: string[] = []; const min = num(s.minMarginPct) > 0 ? num(s.minMarginPct) : DEFAULT_MIN_MARGIN;
  const loss: string[] = [], thin: string[] = [], none: string[] = [], dLoss: string[] = [], dThin: string[] = [];
  sheetSizes(s).forEach(z => {
    const c = totalCostFor(s, z.size), cp = companyPriceFor(s, z.size);
    if (!(cp > 0)) { none.push(z.size); return; }
    if (cp < c) loss.push(z.size); else if (marginPct(cp, c) < min) thin.push(z.size);
    const dp = dealerPriceFor(s, z.size);
    if (dp > 0 && dp < c) dLoss.push(z.size); else if (dp > 0 && marginPct(dp, c) < min) dThin.push(z.size);
  });
  if (loss.length) w.push(tr(`நஷ்டம்: ${loss.join(', ')} (கம்பெனி விலை < காஸ்டிங்)`, `Loss: ${loss.join(', ')} (Company Price < Costing)`));
  if (thin.length) w.push(tr(`லாபம் ${min}%-க்குக் கீழ்: ${thin.join(', ')}`, `Margin below ${min}%: ${thin.join(', ')}`));
  if (dLoss.length) w.push(tr(`டீலர் விலையில் நஷ்டம்: ${dLoss.join(', ')}`, `Loss at dealer price: ${dLoss.join(', ')}`));
  if (dThin.length) w.push(tr(`டீலர் விலையில் லாபம் ${min}%-க்குக் கீழ்: ${dThin.join(', ')}`, `Margin below ${min}% at dealer price: ${dThin.join(', ')}`));
  if (none.length) w.push(tr(`கம்பெனி விலை இல்லை: ${none.join(', ')}`, `No Company Price: ${none.join(', ')}`));
  if (latestRate && num(s.clothRate) > 0 && Math.abs(latestRate - num(s.clothRate)) >= 0.5) w.push(tr(`கட்டிங்கில் கடைசி துணி விலை ₹${latestRate} • ஷீட் ₹${num(s.clothRate)}`, `Latest cloth rate in Cutting ₹${latestRate} • Sheet ₹${num(s.clothRate)}`));
  return w;
}

export type ValueStage = 'Cloth' | 'Cutting' | 'Stitching' | 'QC Check' | 'Packing' | 'Ready';
const ORDER: CostStage[] = ['Cutting', 'Stitching', 'QC Check', 'Packing', 'Overhead'];
/** cost of ONE piece that has reached the given stage (cloth + all stages up to and including it) */
export function costAt(s: CostSheet | undefined, stage: ValueStage): number | undefined {
  if (!s || !(num(s.consumption) > 0 && num(s.clothRate) > 0)) return undefined;
  if (stage === 'Cloth') return clothCost(s);
  if (stage === 'Ready') return totalCost(s);
  const upto = ORDER.slice(0, ORDER.indexOf(stage as CostStage) + 1);
  return clothCost(s) + upto.reduce((a, st) => a + stageSum(s, st), 0);
}
export const sheetFor = (sheets: Record<string, CostSheet>, model: string) => sheets[modelKey(model)];
