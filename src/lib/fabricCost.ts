import { readJson, writeJson, withKvRetry } from './masterStore';
import { todayStr } from './helpers';

/**
 * 🧵 Cotton → yarn → fabric → garment costing (Admin).
 * One-line construction ("40s x 40s / 92 x 88") + three choices (yarn quality, weave / loom, finish) + finished width.
 * Every default lives in an editable master (catalog/fabcost/masters.json); the day's cotton / yarn rates in catalog/fabcost/rates.json.
 * Standard textile formulas: cotton count Ne → 1693.3 × Ne metres per kg.
 */
export interface YarnQuality { id: string; name: string; cotton: boolean; yieldPct: number; convBase: number; convPerCount: number; fixedRate: number }
export interface Weave { id: string; name: string; warpCrimp: number; weftCrimp: number }
export interface Loom { id: string; name: string; perPick: number }
export interface Finish { id: string; name: string; rate: number; lenShrink: number; widthShrink: number }
export interface PrintMixPart { type: string; centre: string; share: number }
export interface FabMasters { /** last date each master rate was updated / confirmed: 'loom:power', 'sizing', 'finish:dyed', 'yarn:poly' */ rateDates?: Record<string, string>; printMix?: PrintMixPart[]; yarns: YarnQuality[]; weaves: Weave[]; looms: Loom[]; finishes: Finish[]; sizingPerKg: number; warpWaste: number; weftWaste: number; selvedgeEnds: number; widths: number[] }
export interface RateEntry { date: string; cottonCandy: number; by?: string; /** cotton variety id (older entries: Shankar-6) */ variety?: string }
/** cotton varieties as quoted in the market (CAI / mill buying) */
export const COTTONS: { id: string; name: string }[] = [
  { id: 'S6', name: 'Shankar-6 (Gujarat, ICS-105, 29 mm)' },
  { id: 'BUNNY', name: 'Bunny / Brahma (Telangana–Maharashtra, 29–31 mm)' },
  { id: 'MCU5', name: 'MCU-5 (Tamil Nadu, long staple, ~32 mm)' },
  { id: 'DCH32', name: 'DCH-32 (ICS-107, 35 mm, extra long)' },
  { id: 'SUVIN', name: 'Suvin (Tamil Nadu, extra-long staple)' },
  { id: 'J34', name: 'J-34 (North India, ICS-202, 27 mm)' }
];
export const varietyOf = (e: RateEntry) => e.variety || 'S6';
export interface YarnQuote { rate: number; date: string }
export interface FabRates { cotton: RateEntry[]; yarn: Record<string, YarnQuote> }
/** printing job-work quote: one row per centre × print type (₹ per metre of fabric printed) */
export interface PrintRate { id: string; centre: string; type: string; /** Cotton / Polyester / Rayon (older rows: Cotton) */ fabric?: string; rate: number; transport: number; minOrder: number; shrink: number; days: number; party: string; date: string }
export const PRINT_FABRICS = ['Cotton', 'Polyester', 'Rayon'];
export const fabricOfPrint = (p: PrintRate) => p.fabric || 'Cotton';
/** which print fabric a yarn quality is */
export const printFabricOfYarn = (yarnId: string) => (yarnId === 'poly' ? 'Polyester' : yarnId === 'rayon' ? 'Rayon' : 'Cotton');
export const PRINT_CENTRES = ['Jaipur', 'Ahmedabad', 'Surat', 'Mumbai', 'Balotra'];
export const PRINT_TYPES = ['Hand block', 'Screen / Table', 'Rotary', 'Digital', 'Discharge', 'Pigment', 'Dabu', 'Bagru', 'Khadi / Foil'];
const P_PATH = 'catalog/fabcost/print.json';
export async function loadPrintRates(): Promise<PrintRate[]> { const o: any = await readJson<any>(P_PATH).catch(() => ({})); return Array.isArray(o.rows) ? o.rows : []; }
export const savePrintRate = (r: PrintRate | null, id: string) => withKvRetry(async () => {
  const o: any = await readJson<any>(P_PATH); const rows: PrintRate[] = Array.isArray(o.rows) ? o.rows : [];
  o.rows = r ? [...rows.filter(x => x.id !== id), r] : rows.filter(x => x.id !== id);
  o.centres = Array.from(new Set([...(o.centres || PRINT_CENTRES), ...(r ? [r.centre] : [])])); o.types = Array.from(new Set([...(o.types || PRINT_TYPES), ...(r ? [r.type] : [])]));
  await writeJson(P_PATH, o);
});
export async function loadPrintLists(): Promise<{ centres: string[]; types: string[] }> { const o: any = await readJson<any>(P_PATH).catch(() => ({})); return { centres: o.centres || PRINT_CENTRES, types: o.types || PRINT_TYPES }; }
/** landed printing cost a metre (printing + transport both ways, per metre) */
export const landed = (p: PrintRate) => p.rate + p.transport;

export interface SavedFabric { name: string; construction: string; yarn: string; weave: string; loom: string; finish: string; width: number; supplierRate?: number; printId?: string; saved: string }

const M_PATH = 'catalog/fabcost/masters.json', R_PATH = 'catalog/fabcost/rates.json', F_PATH = 'catalog/fabcost/fabrics.json';
export const CANDY_KG = 355.62;
export const M_PER_KG_PER_NE = 1693.3;

/** sample defaults — the Admin replaces them with the local mill / weaver / processor rates */
export const DEFAULT_MASTERS: FabMasters = {
  // Tamil Nadu defaults. Yarn = clean cotton (cotton ₹/kg ÷ yarn realisation) + conversion ₹ per count (SITRA guideline ≈ ₹2 a count a kg)
  yarns: [
    { id: 'carded', name: 'Carded cotton (Rajapalayam / Coimbatore mills)', cotton: true, yieldPct: 87, convBase: 0, convPerCount: 2, fixedRate: 0 },
    { id: 'combed', name: 'Combed cotton', cotton: true, yieldPct: 72, convBase: 0, convPerCount: 2, fixedRate: 0 },
    { id: 'compact', name: 'Compact combed cotton', cotton: true, yieldPct: 70, convBase: 0, convPerCount: 2.3, fixedRate: 0 },
    { id: 'poly', name: 'Polyester', cotton: false, yieldPct: 100, convBase: 0, convPerCount: 0, fixedRate: 140 },
    { id: 'rayon', name: 'Rayon / Viscose', cotton: false, yieldPct: 100, convBase: 0, convPerCount: 0, fixedRate: 200 }
  ],
  weaves: [
    { id: 'plain', name: 'Plain', warpCrimp: 8, weftCrimp: 6 },
    { id: 'twill', name: 'Twill', warpCrimp: 6, weftCrimp: 5 },
    { id: 'satin', name: 'Satin', warpCrimp: 5, weftCrimp: 4 },
    { id: 'dobby', name: 'Dobby', warpCrimp: 9, weftCrimp: 7 }
  ],
  looms: [
    { id: 'power', name: 'Power loom (Somanur / Palladam / Rajapalayam)', perPick: 0.12 },
    { id: 'auto', name: 'Auto / shuttleless loom', perPick: 0.15 },
    { id: 'airjet', name: 'Air-jet (Erode / Somanur)', perPick: 0.18 }
  ],
  finishes: [
    { id: 'grey', name: 'Grey (no process)', rate: 0, lenShrink: 0, widthShrink: 0 },
    { id: 'finish', name: 'Finishing only (Erode)', rate: 3, lenShrink: 2, widthShrink: 3 },
    { id: 'bleach', name: 'Bleached (Erode CBR)', rate: 8, lenShrink: 5, widthShrink: 6 },
    { id: 'dyed', name: 'Dyed (Erode / Tirupur)', rate: 14, lenShrink: 6, widthShrink: 7 },
    { id: 'print', name: 'Printed', rate: 22, lenShrink: 6, widthShrink: 7 }
  ],
  sizingPerKg: 15, warpWaste: 2, weftWaste: 3, selvedgeEnds: 48, widths: [36, 44, 58],
  // our usual print mix for nighties / kurtis / frocks (Admin edits): Jaipur discharge 25% as told by the owner
  printMix: [
    { type: 'Discharge', centre: 'Jaipur', share: 25 },
    { type: 'Screen / Table', centre: 'Ahmedabad', share: 45 },
    { type: 'Rotary', centre: 'Ahmedabad', share: 20 },
    { type: 'Digital', centre: 'Surat', share: 10 }
  ]
};

/** one blended printing quote for the usual mix: each part = cheapest quote of that type (that centre, else anywhere) for the fabric; missing parts are left out and the rest re-weighted */
export function mixPrint(prints: PrintRate[], mix: PrintMixPart[], fabric: string): { quote: PrintRate | null; parts: { part: PrintMixPart; q: PrintRate | null }[] } {
  const parts = mix.filter(x => x.share > 0).map(part => { const same = prints.filter(p => p.type === part.type && fabricOfPrint(p) === fabric); const here = same.filter(p => p.centre === part.centre); const pool = here.length ? here : same; return { part, q: pool.sort((a, b) => landed(a) - landed(b))[0] || null }; });
  const got = parts.filter(x => x.q); const tot = got.reduce((a, x) => a + x.part.share, 0);
  if (!tot) return { quote: null, parts };
  const w = (f: (q: PrintRate) => number) => got.reduce((a, x) => a + f(x.q!) * x.part.share, 0) / tot;
  return { quote: { id: 'mix', type: 'Mix', centre: got.map(x => `${x.part.type} ${x.part.share}%`).join(' + '), fabric, party: '', rate: w(q => q.rate), transport: w(q => q.transport), minOrder: 0, shrink: w(q => q.shrink), days: 0, date: '' }, parts };
}
export async function loadMasters(): Promise<FabMasters> {
  const m = await readJson<any>(M_PATH).catch(() => ({} as any));
  return m && (m as any).yarns ? { ...DEFAULT_MASTERS, ...(m as any), printMix: (m as any).printMix || DEFAULT_MASTERS.printMix } : DEFAULT_MASTERS;
}
export const saveMasters = (m: FabMasters) => withKvRetry(async () => { await readJson<any>(M_PATH); await writeJson(M_PATH, m); });
export async function loadRates(): Promise<FabRates> {
  const r = await readJson<any>(R_PATH).catch(() => ({} as any));
  return { cotton: Array.isArray((r as any).cotton) ? (r as any).cotton : [], yarn: (r as any).yarn || {} };
}
export const saveCotton = (candy: number, by: string, variety = 'S6') => withKvRetry(async () => {
  const r: any = await readJson<any>(R_PATH); const list: RateEntry[] = Array.isArray(r.cotton) ? r.cotton : [];
  const d = todayStr(); const rest = list.filter(x => !(x.date === d && varietyOf(x) === variety));
  r.cotton = [...rest, { date: d, cottonCandy: candy, by, variety }].sort((a, b) => a.date.localeCompare(b.date)).slice(-2000);
  await writeJson(R_PATH, r);
});
export const saveYarnQuote = (key: string, rate: number | null) => withKvRetry(async () => {
  const r: any = await readJson<any>(R_PATH); r.yarn = r.yarn || {};
  if (rate && rate > 0) r.yarn[key] = { rate, date: todayStr() }; else delete r.yarn[key];
  await writeJson(R_PATH, r);
});
/** standard printing job rates ₹/m to choose from (custom still allowed) */
export const PRINT_RATE_OPTS = [5, 8, 10, 12, 15, 18, 20, 22, 25, 28, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 90, 100, 110, 120, 130, 150];
/** the weekly "update every rate" save: one write per file (rates / masters / print) */
export async function saveAllRates(x: { cotton: Record<string, number>; yarn: Record<string, number>; masters: FabMasters | null; prints: Record<string, { rate: number; transport: number }> | null; by: string }) {
  const d = todayStr();
  if (Object.keys(x.cotton).length || Object.keys(x.yarn).length) await withKvRetry(async () => {
    const r: any = await readJson<any>(R_PATH); let list: RateEntry[] = Array.isArray(r.cotton) ? r.cotton : []; r.yarn = r.yarn || {};
    for (const [v, candy] of Object.entries(x.cotton)) if (candy > 0) { list = list.filter(e => !(e.date === d && varietyOf(e) === v)); list.push({ date: d, cottonCandy: candy, by: x.by, variety: v }); }
    r.cotton = list.sort((a, b) => a.date.localeCompare(b.date)).slice(-2000);
    for (const [k, rate] of Object.entries(x.yarn)) if (rate > 0) r.yarn[k] = { rate, date: d };
    await writeJson(R_PATH, r);
  });
  if (x.masters) { const mm = x.masters; await withKvRetry(async () => { await readJson<any>(M_PATH); await writeJson(M_PATH, mm); }); }
  if (x.prints && Object.keys(x.prints).length) { const pp = x.prints; await withKvRetry(async () => {
    const o: any = await readJson<any>(P_PATH); const rows: PrintRate[] = Array.isArray(o.rows) ? o.rows : [];
    o.rows = rows.map(p => (pp[p.id] ? { ...p, rate: pp[p.id].rate, transport: pp[p.id].transport, date: d } : p));
    await writeJson(P_PATH, o);
  }); }
}
export const loadFabrics = () => readJson<SavedFabric>(F_PATH).catch(() => ({} as Record<string, SavedFabric>));
export const saveFabric = (f: SavedFabric | null, name: string) => withKvRetry(async () => {
  const all: any = await readJson<any>(F_PATH); if (f) all[name] = f; else delete all[name]; await writeJson(F_PATH, all);
});

/** "40s x 40s / 92 x 88 / 63" (counts / EPI x PPI / optional grey width) */
export function parseConstruction(s: string): { warpNe: number; weftNe: number; epi: number; ppi: number; greyWidth: number } | null {
  const m = String(s || '').replace(/["”]/g, '').match(/(\d+(?:\.\d+)?)\s*s?\s*[x×*]\s*(\d+(?:\.\d+)?)\s*s?\s*\/\s*(\d+)\s*[x×*]\s*(\d+)(?:\s*\/\s*(\d+(?:\.\d+)?))?/i);
  if (!m) return null;
  return { warpNe: +m[1], weftNe: +m[2], epi: +m[3], ppi: +m[4], greyWidth: m[5] ? +m[5] : 0 };
}

export const yarnKey = (q: string, ne: number) => `${q}|${ne}`;
/** yarn ₹/kg: a quote the Admin entered (wins) → else estimated from today's cotton (cotton ₹/kg ÷ yield + conversion for the count) */
export function yarnRate(m: FabMasters, rates: FabRates, qid: string, ne: number): { rate: number; how: 'quote' | 'est' | 'fixed' | 'none'; date: string } {
  const q = rates.yarn[yarnKey(qid, ne)]; if (q && q.rate > 0) return { rate: q.rate, how: 'quote', date: q.date };
  const y = m.yarns.find(x => x.id === qid); if (!y) return { rate: 0, how: 'none', date: '' };
  if (!y.cotton) return { rate: y.fixedRate, how: 'fixed', date: '' };
  const last = rates.cotton[rates.cotton.length - 1]; if (!last) return { rate: 0, how: 'none', date: '' };
  const cottonKg = last.cottonCandy / CANDY_KG;
  return { rate: Math.round(cottonKg / (y.yieldPct / 100) + y.convBase + y.convPerCount * ne), how: 'est', date: last.date };
}

export interface FabResult {
  ok: boolean; reedWidth: number; ends: number; warpKg: number; weftKg: number; gsm: number; glm: number;
  warpRate: number; weftRate: number; yarnCost: number; sizing: number; weaving: number; grey: number; process: number; finished: number;
  warpHow: string; weftHow: string;
  /** shrinkage working: length / width shrink %, grey metres for 1 finished metre, grey width on the loom, process ₹ per grey metre */
  lenShrink: number; widthShrink: number; greyPerFinished: number; greyWidth: number; processRate: number; shrinkLoss: number;
}
/** cost of ONE finished metre at a finished width (inches) */
export function costFabric(m: FabMasters, rates: FabRates, cons: string, qid: string, weaveId: string, loomId: string, finishId: string, width: number, print?: PrintRate | null, shrink?: { len?: number; wid?: number }): FabResult | null {
  const c = parseConstruction(cons); if (!c || !width) return null;
  const wv = m.weaves.find(x => x.id === weaveId) || m.weaves[0]; const lm = m.looms.find(x => x.id === loomId) || m.looms[0]; const fn = m.finishes.find(x => x.id === finishId) || m.finishes[0];
  const ls = (shrink?.len != null ? shrink.len : print && print.shrink > 0 ? print.shrink : fn.lenShrink) / 100, ws = (shrink?.wid != null ? shrink.wid : fn.widthShrink) / 100, cw = wv.warpCrimp / 100, cf = wv.weftCrimp / 100;
  const reedWidth = width / (1 - ws) * (1 + cf);              // inches on the loom
  const greyPerFinished = 1 / (1 - ls);                        // grey metres for one finished metre
  const ends = c.epi * (width / (1 - ws)) + m.selvedgeEnds;
  const warpKg = ends * (1 + cw) * greyPerFinished / (c.warpNe * M_PER_KG_PER_NE);
  const weftKg = c.ppi * 39.37 * greyPerFinished * reedWidth * 0.0254 / (c.weftNe * M_PER_KG_PER_NE);
  const wr = yarnRate(m, rates, qid, c.warpNe), fr = yarnRate(m, rates, qid, c.weftNe);
  const yarnCost = warpKg * wr.rate * (1 + m.warpWaste / 100) + weftKg * fr.rate * (1 + m.weftWaste / 100);
  const sizing = warpKg * m.sizingPerKg;
  const weaving = c.ppi * lm.perPick * greyPerFinished;
  const grey = yarnCost + sizing + weaving;
  const processRate = print ? landed(print) : fn.rate;
  const process = processRate * greyPerFinished; // charged on GREY metres: a printing quote replaces the master process rate
  const glm = (warpKg + weftKg) * 1000;
  return { ok: wr.rate > 0 && fr.rate > 0, reedWidth, ends: Math.round(ends), warpKg, weftKg, glm, gsm: glm / (width * 0.0254), warpRate: wr.rate, weftRate: fr.rate, yarnCost, sizing, weaving, grey, process, finished: grey + process, warpHow: wr.how, weftHow: fr.how,
    lenShrink: ls * 100, widthShrink: ws * 100, greyPerFinished, greyWidth: width / (1 - ws), processRate, shrinkLoss: (grey / greyPerFinished + processRate) * (greyPerFinished - 1) };
}
