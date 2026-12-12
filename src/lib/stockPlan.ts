import { fetchAll } from './supabase';
import { num, todayStr } from './helpers';
import { readJson, writeJson, withKvRetry, loadDesignMaster, designLookup, rateFor } from './masterStore';
import { loadBatchMeta } from './batchMeta';
import { loadBatchNames, nameFor } from './batchNames';
import { loadBatchInfo, infoForBatch, unifyItemRates, bkey } from './batchInfo';
import { loadStockCats, catOf, catLabel, STOCK_CATS } from './stockCat';
import { loadSizeLedger, loadCutSizes, sizesFor, sortSizes, NO_SIZE } from './sizeLedger';
import { loadCtx, loadAllShowrooms } from './showroomStock';
import { loadSlips } from './packingSlip';
import { loadOrders, type Order } from './orders';
import { tr } from './i18n';

/**
 * 🧭 Stock Plan (phase 1) – one list of every item in Godown + Showrooms, own production AND trading, with:
 *  status (Running / New / Closing), size gaps, stock age, lot price, showroom refill, new-item sell-through.
 * Built only from data the app already holds; the only things it writes are the item status the Admin chooses
 * (catalog/plan/item_status.json) and the date an item was first seen (catalog/plan/first_seen.json).
 */
export type Kind = 'prod' | 'trade';
export type Status = 'run' | 'new' | 'close';
/** Admin-tunable rules (🧭 Stock Plan → ⚙️ அமைப்பு). Saved in catalog/plan/settings.json */
export interface PlanCfg {
  lotPct: number; oldProd: number; oldTrade: number;
  fifo: boolean;        // send Stock Godown-2 (old) before Godown-1
  useOnline: boolean;   // Online Stock may be used for showroom transfers
  donorKeep: number;    // a showroom giving stock always keeps at least this many of the size
  maxSend: number;      // never send more than this of one size to one showroom
  coreShare: number;    // core sizes = the sizes that hold this % of the item's stock (others are fringe)
  staleDays: number;    // a showroom whose Busy stock is older than this is not used as a donor
  safetyPcs: number;    // production: pieces of each core size the godown should always hold
  cutLot: number;       // production: cut quantities are rounded up to this (bundle size)
  minBatch: number;     // production: an item needing fewer pieces than this waits (not worth a cutting)
  stuckDays: number;    // production: a batch in one stage longer than this is "stuck"
  joinSets: boolean;    // pull scattered pieces of a broken size set to one showroom (off: too many tiny moves)
  tradeShopMoves: boolean; // showroom → showroom moves for trading (bought) items too (off: only own production)
  minShopMove: number;  // showroom → showroom: a pair moving fewer pieces than this is dropped (not worth the courier)
  workDays: number;     // working days in a month (plans are made for month 1 and month 2)
  leadDays: number;     // fabric: days from order to delivery
  rollM: number;        // fabric: buy in rolls of this many meters (0 = exact meters)
  salesWindow: number;  // days of Packing-Slip outflow used to work out the daily pace
  r1Day: number; r1Pct: number; r2Day: number; r2Pct: number; r3Day: number; r3Pct: number; // 3 DISPATCH days a month, each with this % of the month's goods for the showrooms
  monthMin: number; monthMax: number; // production: monthly target (pcs) the Admin fixes
  prodLead: number;     // days from cutting to Ready Stock (cut this many days before a dispatch day)
  clothDays: number;    // ⏰ alert: the cloth must be in the godown this many days before a dispatch day
  cutDays: number;      // ⏰ alert: the cut parts must be ready this many days before a dispatch day
  cfgVer?: number;
}
export const DEFAULT_CFG: PlanCfg = { lotPct: 50, oldProd: 90, oldTrade: 150, fifo: false, useOnline: true, donorKeep: 2, maxSend: 6, coreShare: 80, staleDays: 3, safetyPcs: 10, cutLot: 10, minBatch: 50, stuckDays: 10, minShopMove: 10, workDays: 26, leadDays: 7, rollM: 0, salesWindow: 60, r1Day: 5, r1Pct: 30, r2Day: 15, r2Pct: 20, r3Day: 25, r3Pct: 50, prodLead: 10, clothDays: 14, cutDays: 7, joinSets: true, tradeShopMoves: true, monthMin: 15000, monthMax: 25000, cfgVer: 3 };
export const CFG: PlanCfg = { ...DEFAULT_CFG };
const CFG_PATH = 'catalog/plan/settings.json';
export let LOT_PCT = CFG.lotPct;          // lot price = this % of the selling price
export const OLD_DAYS: Record<Kind, number> = { prod: CFG.oldProd, trade: CFG.oldTrade };
const applyCfg = (c: Partial<PlanCfg>) => { Object.assign(CFG, DEFAULT_CFG, c); if ((c.cfgVer || 0) < 2) CFG.useOnline = true; if ((c.cfgVer || 0) < 3) { CFG.joinSets = true; CFG.tradeShopMoves = true; CFG.cfgVer = 3; } /* v2: Online Stock also feeds the showrooms */ LOT_PCT = CFG.lotPct; OLD_DAYS.prod = CFG.oldProd; OLD_DAYS.trade = CFG.oldTrade; };
export async function loadCfg(): Promise<PlanCfg> { try { applyCfg((await readJson<any>(CFG_PATH)) as Partial<PlanCfg>); } catch { applyCfg({}); } return { ...CFG }; }
export const saveCfg = (c: PlanCfg) => withKvRetry(async () => { await readJson<any>(CFG_PATH); await writeJson(CFG_PATH, c); applyCfg(c); });

/** core sizes of an item: the biggest sizes that together hold coreShare% of its stock (fringe sizes are not "missing") */
/** a real garment size (S…5XL, 28, 105CM, 34B, FREE) – saree price-bands, colour codes etc. are not sizes */
export const isRealSize = (z: string) => /^(XXS|XS|S|M|L|XL|XXL|XXXL|[2-7]XL|FREE|FREESIZE|\d{2,3}(CM)?|\d{2}[A-H]{1,2})$/.test(z);
/** size-based advice (refill, broken set, cut) only for items with at least two real sizes */
export const hasSizes = (it: { sizes: Record<string, SizeCell> }) => Object.keys(it.sizes).filter(isRealSize).length >= 2;
export function coreSizes(it: { sizes: Record<string, SizeCell> }): Set<string> {
  const list = Object.entries(it.sizes).filter(([z]) => z !== NO_SIZE).map(([z, c]) => [z, sizeTotal(c)] as [string, number]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const tot = list.reduce((a, [, n]) => a + n, 0); const out = new Set<string>(); let run = 0;
  for (const [z, n] of list) { if (run >= tot * CFG.coreShare / 100 && n < tot * 0.1) break; out.add(z); run += n; }
  return out;
}
const STATUS_PATH = 'catalog/plan/item_status.json';
const SEEN_PATH = 'catalog/plan/first_seen.json';

export const norm = (s: string) => String(s || '').toUpperCase().replace(/[^A-Z0-9஀-௿]+/g, '');
/** one spelling per size: "32(U/A)" → 32, "26-153" (size-MRP) → 26, "105 CM" → 105CM */
export const normSize = (s: string) => {
  let t = String(s || '').toUpperCase().replace(/\s+/g, '').replace(/\(.*?\)/g, '').trim();
  const m = t.match(/^(\d{2,3}(?:CM)?|XS|S|M|L|XL|XXL|XXXL|[2-6]XL)[-/]\d+$/); if (m) t = m[1];
  t = ({ '2XL': 'XXL', XXXL: '3XL', XXXXL: '4XL', XXXXXL: '5XL' } as Record<string, string>)[t] || t; // one name per size
  return !t || t === '-' || t === NO_SIZE ? NO_SIZE : t;
};
const daysSince = (d: string) => (d ? Math.max(0, Math.round((new Date(todayStr() + 'T00:00:00').getTime() - new Date(d.slice(0, 10) + 'T00:00:00').getTime()) / 86400000)) : 0);

export interface SizeCell { godown: Record<string, number>; shops: Record<string, number>; price: number; mrp: number; /** godown pieces already promised to open Sales Orders / Showroom Indents (by godown section) */ reserved?: Record<string, number> }
export interface StockPart { pcs: number; age: number | null; where: string; /** true = age is from the cutting date; false = only days since the ERP first saw it */ known?: boolean }
export interface PlanItem {
  key: string; kind: Kind; name: string; model: string; design: string;
  sizes: Record<string, SizeCell>;
  godownPcs: number; shopPcs: number; total: number;
  parts: StockPart[];               // pieces with their age (null = age not known: stock from before the ERP)
  firstCut: string; lastCut: string; cutPcs: number; batches: string[];
  firstSeen: string; opening: boolean;
  billed: number;                    // pieces billed / sent on Packing Slips (own production)
  suggest: Status; why: string; status: Status; chosen: boolean;
}
export interface PlanData { items: PlanItem[]; shops: string[]; godowns: string[]; asOn: Record<string, string>; today: string }

/** Busy item name without its size ("AMARAWATHI FROCK 26 SIZE" → "AMARAWATHI FROCK") */
export function busyBase(item: string, size: string): string {
  let n = String(item || '').toUpperCase().trim().replace(/\s*SIZE\s*$/, '').trim();
  const sz = String(size || '').toUpperCase().trim();
  if (sz && n.endsWith(sz)) n = n.slice(0, -sz.length);
  return n.replace(/[\s\-–(:,.*]+$/, '').trim() || String(item || '').toUpperCase().trim();
}

export const loadStatus = () => readJson<Status>(STATUS_PATH).catch(() => ({} as Record<string, Status>));
export const saveStatus = (entries: Record<string, Status | null>) => withKvRetry(async () => {
  const all = await readJson<any>(STATUS_PATH);
  Object.entries(entries).forEach(([k, v]) => { if (v) all[k] = v; else delete all[k]; });
  await writeJson(STATUS_PATH, all);
});

export async function buildPlan(): Promise<PlanData> {
  const today = todayStr();
  await loadCfg(); await loadLotDisc();
  const [ready, cut, names, cats, ledger, cutSizes, binfoRaw, dmRaw, slips, status, seen] = await Promise.all([
    fetchAll('pommys_ready_stock', 'id,batch_code,model_name,design_no,color,ready_pieces'),
    fetchAll('pommys_cutting_batches', 'batch_code,product_model,total_pieces,created_at').catch(() => [] as any[]),
    loadBatchNames().catch(() => ({} as Record<string, string>)), loadStockCats().catch(() => ({})),
    loadSizeLedger().catch(() => ({})), loadCutSizes().catch(() => ({})),
    loadBatchInfo().catch(() => ({})), loadDesignMaster().catch(() => ({})),
    loadSlips().catch(() => []), loadStatus(), readJson<string>(SEEN_PATH).catch(() => ({} as Record<string, string>))
  ]);
  const orders = await loadOrders().catch(() => [] as Order[]);
  const live = ready.filter((r: any) => num(r.ready_pieces) > 0 && r.batch_code);
  const meta = await loadBatchMeta(live.map((r: any) => ({ batch_code: r.batch_code, model_name: r.model_name })));
  const designOf = (r: any) => (r.design_no && r.design_no !== '-' ? String(r.design_no) : meta[r.batch_code]?.design || '-');
  const binfo = unifyItemRates(binfoRaw as any, live, (r: any) => { const nm = nameFor(names, String(r.batch_code)); return nm ? `${r.model_name}|${designOf(r)}|${nm}`.toLowerCase() : ''; });
  const dm = designLookup(dmRaw as any);
  const cutOf = new Map<string, { date: string; pcs: number }>();
  (cut as any[]).forEach(c => cutOf.set(String(c.batch_code), { date: String(c.created_at || '').slice(0, 10), pcs: num(c.total_pieces) }));

  const items = new Map<string, PlanItem>();
  const get = (key: string, kind: Kind, name: string, model: string, design: string): PlanItem => {
    let it = items.get(key);
    if (!it) { it = { key, kind, name, model, design, sizes: {}, godownPcs: 0, shopPcs: 0, total: 0, parts: [], firstCut: '', lastCut: '', cutPcs: 0, batches: [], firstSeen: '', opening: false, billed: 0, suggest: 'run', why: '', status: 'run', chosen: false }; items.set(key, it); }
    return it;
  };
  const cell = (it: PlanItem, size: string) => (it.sizes[size] = it.sizes[size] || { godown: {}, shops: {}, price: 0, mrp: 0 });

  // 1) Godown – own production (and trading bought into the godown)
  const lnKey = new Map<string, string>(); // normalised Local Name → item key (to join showroom lines)
  const mdKeys = new Map<string, Set<string>>(); // Model|Design → item keys (to join ERP-sent showroom lines)
  const batchAt = new Map<string, { key: string; where: string }>(); // batch code → item + godown section
  live.forEach((r: any) => {
    const code = String(r.batch_code), nm = nameFor(names, code), model = String(r.model_name || '-'), design = designOf(r);
    const key = nm ? `P:${norm(nm)}` : `M:${norm(model)}|${norm(design)}`;
    const it = get(key, 'prod', nm || `${model} ${design !== '-' ? design : ''}`.trim(), model, design);
    if (nm) lnKey.set(norm(nm), key);
    { const md = `${norm(model)}|${norm(design)}`; const st = mdKeys.get(md) || new Set<string>(); st.add(key); mdKeys.set(md, st); }
    const pcs = Math.floor(num(r.ready_pieces));
    const sm = sizesFor(code, pcs, ledger as any, cutSizes as any);
    const info = infoForBatch(binfo[bkey(code)], dm(model, design), model, design);
    const where = catLabel(catOf(cats as any, code));
    batchAt.set(code, { key, where }); batchAt.set(code.replace(/(-P\d*)+$/, ''), { key, where });
    Object.entries(sm).forEach(([sz, q]) => {
      const c = cell(it, normSize(sz)); c.godown[where] = (c.godown[where] || 0) + q;
      const rt = rateFor(info, sz); if (rt.price && !c.price) c.price = rt.price; if (rt.mrp && !c.mrp) c.mrp = rt.mrp;
    });
    it.godownPcs += pcs;
    const base = code.replace(/(-P\d*)+$/, '');
    const ct = cutOf.get(base);
    if (!it.batches.includes(base)) {
      it.batches.push(base);
      if (ct) { it.cutPcs += ct.pcs; if (!it.firstCut || ct.date < it.firstCut) it.firstCut = ct.date; if (ct.date > it.lastCut) it.lastCut = ct.date; }
    }
    if (/^OPN/i.test(code)) it.opening = true;
    it.parts.push({ pcs, age: ct?.date ? daysSince(ct.date) : null, where, known: !!ct?.date });
  });

  // 2) Showrooms – Busy stock (own production joined by Local Name, everything else = trading) + ERP-sent lines
  const lnList = Array.from(lnKey.keys()).sort((a, b) => b.length - a.length);
  const ctx = await loadCtx();
  const built = await loadAllShowrooms(ctx);
  const lnMemo = new Map<string, string>();
  const asOn: Record<string, string> = {};
  built.forEach(b => {
    asOn[b.shop] = b.asOn;
    b.lines.forEach(l => {
      if (!(l.qty > 0)) return;
      let it: PlanItem;
      if (l.source === 'ERP') {
        // pieces sent by Packing Slip after the showroom's last Busy upload: join them to the same item, or the showroom looks empty and gets sent the same stock again
        const ks = Array.from(mdKeys.get(`${norm(l.item)}|${norm(l.design)}`) || []);
        const key = ks.length ? ks.sort((a, b) => (items.get(b)?.godownPcs || 0) - (items.get(a)?.godownPcs || 0))[0] : `M:${norm(l.item)}|${norm(l.design)}`;
        it = items.get(key) || get(key, 'prod', `${l.item} ${l.design !== '-' ? l.design : ''}`.trim(), l.item, l.design);
      } else {
        const base = busyBase(l.item, l.size), nb = norm(base);
        let ln = lnMemo.get(nb); if (ln === undefined) { ln = lnList.find(n => nb.startsWith(n)) || ''; lnMemo.set(nb, ln); } // the same Busy name repeats in every showroom: look it up once
        it = ln ? items.get(lnKey.get(ln)!)! : get(`T:${nb}`, 'trade', base, base, l.design || '-');
      }
      const c = cell(it, normSize(l.size));
      c.shops[b.shop] = (c.shops[b.shop] || 0) + l.qty;
      if (!c.price && l.price) c.price = l.price;
      if (!c.mrp && l.mrp) c.mrp = l.mrp;
      it.shopPcs += l.qty;
      it.parts.push({ pcs: l.qty, age: null, where: b.shop });
    });
  });

  // 2b) godown pieces promised to open Sales Orders / Showroom Indents (not yet packed) are not free for transfers
  const billedOf = new Map<string, number>(); // `${orderNo}|${batch}|${size}` → already packed
  (slips as any[]).forEach(s => { if (!s.orderNo) return; (s.lines || []).forEach((l: any) => { const k = `${s.orderNo}|${l.batch}|${normSize(l.size)}`; billedOf.set(k, (billedOf.get(k) || 0) + num(l.qty)); }); });
  orders.filter(o => ['SUBMITTED', 'PROCESSING', 'PARTLY'].includes(o.status)).forEach(o => (o.lines || []).forEach(l => {
    const at = batchAt.get(String(l.batch || '')) || batchAt.get(String(l.batch || '').replace(/(-P\d*)+$/, '')); if (!at) return;
    const it = items.get(at.key); if (!it) return;
    const z = normSize(l.size); const open = Math.max(0, num(l.qty) - (billedOf.get(`${o.no}|${l.batch}|${z}`) || 0)); if (!open) return;
    const c = cell(it, z); c.reserved = c.reserved || {}; c.reserved[at.where] = (c.reserved[at.where] || 0) + open;
  }));

  // 3) billed / sent on Packing Slips (own production) – for new-item sell-through
  const batchItem = new Map<string, string>();
  items.forEach(it => it.batches.forEach(b => batchItem.set(b, it.key)));
  (slips as any[]).forEach(s => (s.lines || []).forEach((l: any) => {
    if ((s.kind !== 'Bill' && s.kind !== 'Showroom') || !(num(l.qty) > 0)) return;
    const k = batchItem.get(String(l.batch || '').replace(/(-P\d*)+$/, '')); const it = k ? items.get(k) : undefined;
    if (it) it.billed += num(l.qty);
  }));

  // 4) first seen, age of showroom pieces, suggestion, status
  const newSeen: Record<string, string> = {};
  items.forEach(it => {
    it.total = it.godownPcs + it.shopPcs;
    it.firstSeen = (seen as any)[it.key] || '';
    if (!it.firstSeen) { it.firstSeen = today; newSeen[it.key] = today; }
    const seenAge = (seen as any)[it.key] ? daysSince(it.firstSeen) : null; // seen today for the first time: age not known
    it.parts.forEach(p => { if (p.age === null && seenAge !== null && seenAge > 0) p.age = seenAge; });
    const s = suggestFor(it, today);
    it.suggest = s.st; it.why = s.why;
    const chosen = (status as any)[it.key] as Status | undefined;
    it.status = chosen || s.st; it.chosen = !!chosen;
  });
  if (Object.keys(newSeen).length) {
    void withKvRetry(async () => { const all = await readJson<string>(SEEN_PATH); let n = 0; Object.entries(newSeen).forEach(([k, v]) => { if (!all[k]) { all[k] = v; n++; } }); if (n) await writeJson(SEEN_PATH, all); }).catch(() => undefined);
  }
  const shops = built.map(b => b.shop);
  // godown sections in screen order (Godown-1, -2, -3, Online), only those that hold stock
  const held = new Set<string>(); items.forEach(it => Object.values(it.sizes).forEach(c => Object.entries(c.godown).forEach(([g, n]) => { if (n > 0) held.add(g); })));
  const godowns = STOCK_CATS.map(c => catLabel(c)).filter(g => held.has(g));
  return { items: Array.from(items.values()).filter(it => it.total > 0).sort((a, b) => b.total - a.total), shops, godowns, asOn, today };
}

/** what the item looks like: New / Running / Closing – with the reason in words */
function suggestFor(it: PlanItem, today: string): { st: Status; why: string } {
  const sizes = Object.keys(it.sizes).filter(s => s !== NO_SIZE);
  const empty = sizes.filter(s => sizeTotal(it.sizes[s]) === 0).length;
  if (it.kind === 'prod') {
    const cutAge = it.lastCut ? daysSince(it.lastCut) : null;
    if (it.firstCut && daysSince(it.firstCut) <= 30) return { st: 'new', why: tr(`முதல் கட்டிங் ${dmy(it.firstCut)} (30 நாளுக்குள்)`, `First cutting ${dmy(it.firstCut)} (within 30 days)`) };
    if (cutAge !== null && cutAge <= 120) return { st: 'run', why: tr(`கடைசி கட்டிங் ${cutAge} நாள் முன்`, `Last cutting ${cutAge} days ago`) };
    if (it.opening && !it.lastCut) {
      // the ERP is new: opening stock is not old by itself — only stock that sits in Stock Godown-2 (old / existing stock) is
      const old = it.parts.filter(p => p.where === catLabel('Existing Stock')).reduce((x, p) => x + p.pcs, 0);
      const gd = it.parts.filter(p => p.where.startsWith('Stock Godown') || p.where === catLabel('Online Stock')).reduce((x, p) => x + p.pcs, 0);
      if (gd > 0 && old * 2 > gd) return { st: 'close', why: tr(`பழைய ஸ்டாக் — ${old} பீஸ் Stock Godown-2-ல், ERP-ல் கட்டிங் இல்லை`, `Old stock — ${old} pcs in Stock Godown-2, no cutting in the ERP`) };
      return { st: 'run', why: tr('தற்போதைய ஸ்டாக் (தொடக்க இருப்பு) — Godown-1 / ஷோரூம்', 'Current stock (opening) — Godown-1 / showrooms') };
    }
    if (cutAge !== null) return { st: 'close', why: tr(`கடைசி கட்டிங் ${cutAge} நாள் முன் (120 நாளுக்கு மேல்)`, `Last cutting ${cutAge} days ago (over 120 days)`) };
    return { st: 'run', why: tr('ஷோரூமில் மட்டும் உள்ளது', 'Only in showrooms') };
  }
  const age = it.firstSeen && it.firstSeen !== today ? daysSince(it.firstSeen) : null;
  if (age !== null && age <= 30) return { st: 'new', why: tr(`முதலில் தெரிந்தது ${dmy(it.firstSeen)}`, `First seen ${dmy(it.firstSeen)}`) };
  if (age !== null && age > OLD_DAYS.trade) return { st: 'close', why: tr(`${age} நாளாக ஸ்டாக்கில் (150 நாளுக்கு மேல்)`, `${age} days in stock (over 150 days)`) };
  if (empty >= 2 && sizes.length >= 3) return { st: 'run', why: tr(`${empty} சைஸ் இல்லை — மீண்டும் வாங்க வேண்டுமா, மூட வேண்டுமா என்று முடிவு செய்யவும்`, `${empty} sizes missing — decide: buy again or close`) };
  return { st: 'run', why: tr('வாங்கி விற்பது', 'Bought and sold') };
}

export const sizeTotal = (c: SizeCell) => Object.values(c.godown).reduce((a, b) => a + b, 0) + Object.values(c.shops).reduce((a, b) => a + b, 0);
export const godownTotal = (c: SizeCell) => Object.values(c.godown).reduce((a, b) => a + b, 0);
export const shopTotal = (c: SizeCell) => Object.values(c.shops).reduce((a, b) => a + b, 0);
export const sizeList = (it: PlanItem) => Object.keys(it.sizes).sort(sortSizes);
export const dmy = (d: string) => (d && d.length >= 10 ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : d || '-');
/** lot discount % the Admin fixed per item (catalog/plan/lot_disc.json); an item without one uses the default (100 − Lot price %) */
export let LOT_DISC: Record<string, number> = {};
const DISC_PATH = 'catalog/plan/lot_disc.json';
export const discOf = (key?: string) => (key && LOT_DISC[key] !== undefined ? LOT_DISC[key] : 100 - LOT_PCT);
export const lotPrice = (price: number, key?: string) => Math.round(price * (100 - discOf(key)) / 100); // whole rupees
export const loadLotDisc = async () => { LOT_DISC = await readJson<number>(DISC_PATH).catch(() => ({} as Record<string, number>)); return LOT_DISC; };
export const saveLotDisc = (entries: Record<string, number | null>) => withKvRetry(async () => {
  const all = await readJson<any>(DISC_PATH);
  Object.entries(entries).forEach(([k, v]) => { if (v === null || v === undefined || isNaN(v)) delete all[k]; else all[k] = Math.max(0, Math.min(95, v)); });
  await writeJson(DISC_PATH, all); LOT_DISC = { ...all };
});

/** suggested markdown for old stock: never below the lot price (50% of selling price) */
export function markdownFor(age: number, kind: Kind): number {
  const old = OLD_DAYS[kind];
  if (age <= old) return 0;
  if (age <= old + 60) return 15;
  if (age <= old + 150) return 30;
  return LOT_PCT;
}

/** the dispatch rounds: every month on r1Day / r2Day / r3Day, each with its % of the month's goods; cutting is due prodLead days earlier. Next `n` from today (today counts). */
export interface Round { /** dispatch date */ date: string; pct: number; day: number; /** last day to cut for it (today if already late) */ cutBy: string; late: boolean }
export function nextRounds(n = 6, from = ''): Round[] {
  const base = from || (() => { const x = new Date(); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; })();
  const defs = [{ day: CFG.r1Day, pct: CFG.r1Pct }, { day: CFG.r2Day, pct: CFG.r2Pct }, { day: CFG.r3Day, pct: CFG.r3Pct }].sort((a, b) => a.day - b.day);
  const out: Round[] = []; let y = +base.slice(0, 4), m = +base.slice(5, 7);
  while (out.length < n) {
    defs.forEach(r => { const last = new Date(y, m, 0).getDate(); const d = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(r.day, last)).padStart(2, '0')}`; if (d >= base && out.length < n) { const x = new Date(d + 'T00:00:00'); x.setDate(x.getDate() - CFG.prodLead); const cb = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; out.push({ date: d, pct: r.pct, day: r.day, cutBy: cb < base ? base : cb, late: cb < base }); } });
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}
/** split a quantity over rounds by their %; `first` pieces (orders short) go wholly in the first round; the last round takes the remainder so the sum is exact */
export function splitRounds(q: number, rounds: Round[], first = 0): number[] {
  const f = Math.min(q, first), rest = q - f; const tot = rounds.reduce((a, r) => a + r.pct, 0) || 1;
  const out = rounds.map(r => Math.floor(rest * r.pct / tot)); out[out.length - 1] += rest - out.reduce((a, b) => a + b, 0); out[0] += f; return out;
}
