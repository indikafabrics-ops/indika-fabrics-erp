import { fetchAll } from './supabase';
import { num, todayStr } from './helpers';
import { loadBatchNames, nameFor } from './batchNames';
import { loadSizeLedger, loadCutSizes, sizesFor, sortSizes, NO_SIZE } from './sizeLedger';
import { loadCostSheets, modelKey, type CostSheet } from './costSheets';
import { loadOrders } from './orders';
import { loadSlips } from './packingSlip';
import { CFG, coreSizes, hasSizes, lotPrice, nextRounds, splitRounds, type Round, norm, normSize, type PlanData, type PlanItem } from './stockPlan';
import { tr } from './i18n';

/**
 * 🏭 Production plan (MRP-style, from the data the app already holds):
 *   need  = target stock + open orders not covered
 *   have  = free godown + showrooms + pieces already in production (WIP)
 *   cut   = need − have, rounded up to the bundle size; an item below the minimum batch waits
 * then: fabric to buy (cut × size-wise consumption − fabric in stock), fabric already in stock to use first,
 * batches stuck in production, how long the plan takes, and when each open order can be ready.
 * Target per core size = what every showroom carrying the item usually holds (≤ max send) + the godown safety stock.
 */
export interface CutLine { /** month 1 per round, month 2 per round */ r: number[]; r2: number[]; size: string; target: number; orders: number; have: number; wip: number; /** pieces going out per working day (Packing Slips) */ rate: number; /** month 1 (now) = gap + a month of pace; month 2 = a month of pace */ cut: number; m2: number }
export interface CutItem { it: PlanItem; lines: CutLine[]; total: number; m2: number; waits: boolean; fabric: string; meters: number; meters2: number; noSheet: boolean; urgent: boolean; /** pieces the stock need alone asks for (before the monthly target) */ needPcs: number; /** pieces per round: month 1 (3 rounds), month 2 (3 rounds) */ rounds: number[]; rounds2: number[] }
export interface TrimNeed { name: string; unit: string; need: number; stock: number; buy: number; need2: number; buy2: number; unitPrice: number; cost: number; cost2: number; inStore: boolean; items: string[] }
export interface FabricNeed { supplier: string; fabric: string; need: number; stock: number; buy: number; rate: number; cost: number; items: string[]; need2: number; buy2: number; cost2: number }
export interface IdleFabric { fabric: string; meters: number; age: number; rate: number; usedBy: string[]; canCut: number }
export interface SpeedBatch { code: string; name: string; status: string; tailor: string; pcs: number; days: number; need: number; sizes: string; urgent: boolean }
export interface StuckBatch { code: string; name: string; status: string; tailor: string; pcs: number; days: number; urgent: boolean }
export interface OrderLineState { order: string; party: string; date: string; item: string; size: string; qty: number; state: 'ready' | 'wip' | 'cut'; note: string }
/** ⏰ readiness alert for a dispatch day: cloth N days before, cut parts M days before */
export interface PrepAlert { kind: 'cloth' | 'cut'; dispatch: string; pct: number; by: string; left: number; item: string; fabric: string; pcs: number; meters: number; short: number; /** the item's fabric is not recorded (no cutting batch with a fabric) — cannot check the stock */ unknown?: boolean }
export interface MonthInfo { rounds: Round[]; m1From: string; m1To: string; m2From: string; m2To: string; order1: string; order2: string }
export interface ProdPlan { target: { min: number; max: number; need1: number; need2: number }; speed: SpeedBatch[]; month: MonthInfo; trims: TrimNeed[]; lotInflow: number; noTrimQty: string[]; cuts: CutItem[]; fabrics: FabricNeed[]; idle: IdleFabric[]; stuck: StuckBatch[]; orders: OrderLineState[]; perDay: number; planPcs: number; days: number | null; noSheet: string[]; alerts: PrepAlert[] }

const daysSince = (d: string) => (d ? Math.max(0, Math.round((new Date(todayStr() + 'T00:00:00').getTime() - new Date(d.slice(0, 10) + 'T00:00:00').getTime()) / 86400000)) : 0);
const roundUp = (n: number, lot: number) => (n <= 0 ? 0 : lot > 1 ? Math.ceil(n / lot) * lot : Math.ceil(n));
const usual = (it: PlanItem, shop: string) => { const v = Object.values(it.sizes).map(c => c.shops[shop] || 0).filter(n => n > 0).sort((a, b) => a - b); return v.length ? Math.max(1, v[Math.floor(v.length / 2)]) : 0; };

export async function buildProdPlan(d: PlanData): Promise<ProdPlan> {
  const [trimsRows, bills] = await Promise.all([fetchAll('pommys_store_trims', '*').catch(() => [] as any[]), fetchAll('pommys_grn_bills', 'id,supplier_name,supplier_place,bill_date').catch(() => [] as any[])]);
  const [wip, cut, fab, names, ledger, cutSizes, sheets, orders, slips] = await Promise.all([
    fetchAll('pommys_production_wip', 'id,batch_code,model_name,total_pieces,current_status,assigned_tailor,created_at').catch(() => [] as any[]),
    fetchAll('pommys_cutting_batches', 'batch_code,product_model,total_pieces,created_at,size_pieces_json,selected_fabrics_json').catch(() => [] as any[]),
    fetchAll('pommys_fabric_stock', 'id,bill_id,item_name,design_no,color,available_meters,rate_per_meter,created_at').catch(() => [] as any[]),
    loadBatchNames().catch(() => ({} as Record<string, string>)), loadSizeLedger().catch(() => ({})), loadCutSizes().catch(() => ({})),
    loadCostSheets().catch(() => ({} as Record<string, CostSheet>)), loadOrders().catch(() => []), loadSlips().catch(() => [])
  ]);
  const byKey = new Map(d.items.map(it => [it.key, it]));
  const lnList = d.items.filter(it => it.key.startsWith('P:')).map(it => ({ n: it.key.slice(2), it })).sort((a, b) => b.n.length - a.n.length);
  const itemOfName = (name: string) => { const nn = norm(name); return byKey.get('P:' + nn) || lnList.find(x => nn.startsWith(x.n))?.it; };
  const fabName = (f: any) => [f.item_name, f.design_no && f.design_no !== '-' ? f.design_no : '', f.color && f.color !== '-' ? f.color : ''].filter(Boolean).join(' · ');
  // Cost Sheets are kept per Local Name ("RIYA FROCK NIGHTY"), per Design + Model ("SPL NIGHTY") or per Model
  const sheetOf = (it: PlanItem): CostSheet | undefined => { const S = sheets as Record<string, CostSheet>; return S[modelKey(it.name)] || S[modelKey(`${it.design} ${it.model}`)] || S[modelKey(it.model)]; };
  const fabById = new Map((fab as any[]).map(f => [String(f.id), f]));

  // pieces now in production (not yet Ready Stock), size-wise, per item
  const wipOf = new Map<string, Record<string, number>>();
  const stuck: StuckBatch[] = []; const wipB: { code: string; name: string; key: string; sizes: Record<string, number>; status: string; tailor: string; pcs: number; days: number }[] = [];
  (wip as any[]).filter(w => String(w.current_status || '') !== 'Ready Stock' && num(w.total_pieces) > 0).forEach(w => {
    const code = String(w.batch_code || ''), raw = String(w.model_name || '');
    const nm = nameFor(names, code) || raw.split(' - ')[0];
    const it = itemOfName(nm);
    const pcsN = Math.floor(num(w.total_pieces));
    let sm = sizesFor(code, pcsN, ledger as any, cutSizes as any);
    const m = raw.match(/-\s*([A-Z0-9]+)\s*SIZE/i); if (m && (!Object.keys(sm).length || sm[NO_SIZE])) sm = { [m[1].toUpperCase()]: pcsN };
    if (it) { const cur = wipOf.get(it.key) || {}; Object.entries(sm).forEach(([z, q]) => { const k = normSize(z); cur[k] = (cur[k] || 0) + q; }); wipOf.set(it.key, cur); }
    const days = daysSince(String(w.created_at || ''));
    if (it) { const zs: Record<string, number> = {}; Object.entries(sm).forEach(([z, q]) => { const k = normSize(z); zs[k] = (zs[k] || 0) + q; }); wipB.push({ code, name: nm, key: it.key, sizes: zs, status: String(w.current_status || '-'), tailor: String(w.assigned_tailor || '-'), pcs: pcsN, days }); }
    if (days > CFG.stuckDays) stuck.push({ code, name: nm, status: String(w.current_status || '-'), tailor: String(w.assigned_tailor || '-'), pcs: pcsN, days, urgent: false });
  });

  // fabric each item was cut from (latest cutting batch of that item)
  const fabricOf = new Map<string, string>(); const usedBy = new Map<string, Set<string>>();
  (cut as any[]).slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).forEach(c => {
    const it = itemOfName(nameFor(names, String(c.batch_code)) || ''); if (!it) return;
    (Array.isArray(c.selected_fabrics_json) ? c.selected_fabrics_json : []).forEach((s: any) => {
      const f = fabById.get(String(s.stockId)); const fname = f ? fabName(f) : String(s.design_no || s.color || '').trim(); if (!fname) return;
      fabricOf.set(it.key, fname); const u = usedBy.get(fname) || new Set<string>(); u.add(it.name); usedBy.set(fname, u);
    });
  });

  // open order quantities per item + size, oldest order first (for readiness)
  const billed = new Map<string, number>();
  (slips as any[]).forEach(s => { if (!s.orderNo) return; (s.lines || []).forEach((l: any) => { const k = `${s.orderNo}|${l.batch}|${normSize(l.size)}`; billed.set(k, (billed.get(k) || 0) + num(l.qty)); }); });
  const openLines: { o: any; l: any; it: PlanItem | undefined; z: string; q: number }[] = [];
  (orders as any[]).filter(o => ['SUBMITTED', 'PROCESSING', 'PARTLY'].includes(o.status)).sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach(o => (o.lines || []).forEach((l: any) => {
    const z = normSize(l.size); const q = Math.max(0, num(l.qty) - (billed.get(`${o.no}|${l.batch}|${z}`) || 0)); if (!q) return;
    openLines.push({ o, l, it: itemOfName(nameFor(names, String(l.batch || '')) || '') || byKey.get(`M:${norm(l.model)}|${norm(l.design)}`), z, q });
  }));
  const orderNeed = new Map<string, number>(); openLines.forEach(x => { if (x.it) { const k = `${x.it.key}|${x.z}`; orderNeed.set(k, (orderNeed.get(k) || 0) + x.q); } });

  // pace: pieces leaving the godown on Packing Slips (bills + showroom sends) in the last salesWindow days, per working day
  const pace = new Map<string, number>();
  const workPerDay = CFG.workDays / 30;
  (slips as any[]).filter(s => (s.kind === 'Bill' || s.kind === 'Showroom') && daysSince(String(s.date || '')) <= CFG.salesWindow).forEach(s => (s.lines || []).forEach((l: any) => {
    const it = itemOfName(nameFor(names, String(l.batch || '')) || ''); if (!it) return;
    const k = `${it.key}|${normSize(l.size)}`; pace.set(k, (pace.get(k) || 0) + num(l.qty));
  }));
  pace.forEach((v, k) => pace.set(k, v / Math.max(1, CFG.salesWindow * workPerDay)));

  const R = nextRounds(6, todayStr()); const R1 = R.slice(0, 3), R2 = R.slice(3, 6);
  // 1) cutting plan – running / new own items.
  //    Step A (need): size-wise, what the showrooms + orders + safety need, less what is in stock and in production, plus a month of pace.
  //    Step B (target): the Admin's monthly target (min … max pcs). Below the min, the gap is shared over the items by how well they sell
  //    (pace, else how many showrooms carry them), size-wise by the item's own size curve. Above the max, items without an order are scaled down.
  type Row = { it: PlanItem; lines: CutLine[]; need1: number[]; need2: number[]; w: number; curve: Record<string, number>; urgent: boolean; ordFirst: number[] };
  const rowsA: Row[] = [];
  d.items.filter(it => it.kind === 'prod' && it.status !== 'close' && hasSizes(it)).forEach(it => {
    const core = coreSizes(it); const w = wipOf.get(it.key) || {};
    Object.keys(w).forEach(z => { if (it.sizes[z]) core.add(z); });
    const shopsCarrying = d.shops.filter(sh => Object.values(it.sizes).some(c => (c.shops[sh] || 0) > 0));
    const sizes = Array.from(new Set([...core, ...Array.from(pace.keys()).filter(k => k.startsWith(it.key + '|')).map(k => k.slice(it.key.length + 1)), ...Array.from(orderNeed.keys()).filter(k => k.startsWith(it.key + '|')).map(k => k.slice(it.key.length + 1))])).filter(z => z !== NO_SIZE).sort(sortSizes);
    if (!sizes.length) return;
    const need1: number[] = [], need2: number[] = [], ordFirst: number[] = []; const curve: Record<string, number> = {}; let urgent = false, wItem = 0;
    const lines: CutLine[] = sizes.map(z => {
      const c = it.sizes[z] || { godown: {}, shops: {}, price: 0, mrp: 0 };
      const target = shopsCarrying.reduce((a, sh) => a + Math.min(CFG.maxSend, usual(it, sh) || CFG.donorKeep), 0) + CFG.safetyPcs;
      const ord = orderNeed.get(`${it.key}|${z}`) || 0;
      const have = Object.values(c.godown).reduce((a, b) => a + b, 0) + Object.values(c.shops).reduce((a, b) => a + b, 0);
      const inWip = w[z] || 0;
      const rate = pace.get(`${it.key}|${z}`) || 0;
      if (ord > have + inWip) urgent = true;
      need1.push(Math.max(0, target + ord - have - inWip) + rate * CFG.workDays); need2.push(rate * CFG.workDays); ordFirst.push(Math.max(0, ord - have - inWip));
      curve[z] = rate * CFG.workDays + (have + inWip) * 0.2 + (core.has(z) ? 1 : 0);
      wItem += rate * CFG.workDays;
      return { size: z, target, orders: ord, have, wip: inWip, rate, cut: 0, m2: 0, r: [0, 0, 0], r2: [0, 0, 0] };
    });
    if (!wItem) wItem = shopsCarrying.length * 0.5; // no sales record yet: by how many showrooms carry it
    rowsA.push({ it, lines, need1, need2, w: wItem, curve, urgent, ordFirst });
  });
  const lo = Math.max(0, CFG.monthMin), hi = Math.max(lo, CFG.monthMax);
  // fill one month's quantities (q[i][j] = item i, size j) to the target, then round to bundles and drop items under the min batch
  const fill = (key: 'need1' | 'need2') => {
    let live = rowsA.map((_, i) => i);
    let q: number[][] = [];
    for (let pass = 0; pass < 3; pass++) {
      q = rowsA.map(r => r[key].map(x => x));
      const total = live.reduce((a, i) => a + q[i].reduce((x, y) => x + y, 0), 0);
      if (total < lo) {
        const W = live.reduce((a, i) => a + rowsA[i].w, 0);
        if (W > 0) live.forEach(i => { const r = rowsA[i]; const add = (lo - total) * r.w / W; const cs = r.lines.reduce((a, l) => a + r.curve[l.size], 0) || 1; r.lines.forEach((l, j) => { q[i][j] += add * r.curve[l.size] / cs; }); });
      } else if (total > hi) {
        const fixed = live.filter(i => rowsA[i].urgent).reduce((a, i) => a + q[i].reduce((x, y) => x + y, 0), 0);
        const flex = total - fixed; const f = flex > 0 ? Math.max(0, hi - fixed) / flex : 1;
        live.filter(i => !rowsA[i].urgent).forEach(i => { q[i] = q[i].map(x => x * f); });
      }
      q = q.map((row, i) => (live.includes(i) ? row.map(x => (total > hi && !rowsA[i].urgent ? Math.floor(x / Math.max(1, CFG.cutLot)) * Math.max(1, CFG.cutLot) : roundUp(x, CFG.cutLot))) : row.map(() => 0)));
      const small = live.filter(i => !rowsA[i].urgent && q[i].reduce((x, y) => x + y, 0) < CFG.minBatch);
      if (!small.length || live.length === small.length) break;
      live = live.filter(i => !small.includes(i));
    }
    return { q, live: new Set(live) };
  };
  const F1 = fill('need1'), F2 = fill('need2');
  // an item without a Cost Sheet: use the average fabric per piece (and fabric rate) of the same model's Cost Sheets (e.g. every Nighty) — shown as ≈
  const avgBy = new Map<string, { c: number; r: number; n: number; nr: number }>();
  d.items.filter(it => it.kind === 'prod').forEach(it => { const sh = sheetOf(it); const c = num(sh?.consumption); if (!sh || !c) return; const k = norm(it.model); const a = avgBy.get(k) || { c: 0, r: 0, n: 0, nr: 0 }; a.c += c; a.n++; if (num(sh.clothRate) > 0) { a.r += num(sh.clothRate); a.nr++; } avgBy.set(k, a); });
  const allA = Array.from(avgBy.values()).reduce((x, a) => ({ c: x.c + a.c, r: x.r + a.r, n: x.n + a.n, nr: x.nr + a.nr }), { c: 0, r: 0, n: 0, nr: 0 });
  const estOf = (it: PlanItem) => { const a = avgBy.get(norm(it.model)) || allA; return { cons: a.n ? a.c / a.n : 0, rate: a.nr ? a.r / a.nr : 0 }; };
  const cuts: CutItem[] = [];
  rowsA.forEach((r, i) => {
    r.lines.forEach((l, j) => { l.cut = F1.live.has(i) ? F1.q[i][j] : 0; l.m2 = F2.live.has(i) ? F2.q[i][j] : 0; l.r = splitRounds(l.cut, R1, r.ordFirst[j]); l.r2 = splitRounds(l.m2, R2); });
    const total = r.lines.reduce((a, l) => a + l.cut, 0), m2 = r.lines.reduce((a, l) => a + l.m2, 0);
    const needOnly = Math.round(r.need1.reduce((a, x) => a + x, 0));
    if (!total && !m2 && !needOnly) return;
    const it = r.it; const sh = sheetOf(it);
    const est = sh ? null : estOf(it);
    const consOf = (z: string) => { if (est) return est.cons; const s2 = sh?.sizes?.find(x => normSize(x.size) === z); return num(s2?.consumption) || num(sh?.consumption); };
    const meters = r.lines.reduce((a, l) => a + l.cut * consOf(l.size), 0), meters2 = r.lines.reduce((a, l) => a + l.m2 * consOf(l.size), 0);
    cuts.push({ it, lines: r.lines.filter(l => l.cut > 0 || l.m2 > 0), total, m2, meters2, waits: total === 0, fabric: fabricOf.get(it.key) || '', meters, noSheet: !sh, urgent: r.urgent, needPcs: needOnly, rounds: [0, 1, 2].map(k => r.lines.reduce((a, l) => a + l.r[k], 0)), rounds2: [0, 1, 2].map(k => r.lines.reduce((a, l) => a + l.r2[k], 0)) });
  });
  const target = { min: lo, max: hi, need1: Math.round(rowsA.reduce((a, r) => a + r.need1.reduce((x, y) => x + y, 0), 0)), need2: Math.round(rowsA.reduce((a, r) => a + r.need2.reduce((x, y) => x + y, 0), 0)) };
  cuts.sort((a, b) => Number(b.urgent) - Number(a.urgent) || Number(a.waits) - Number(b.waits) || b.total - a.total);

  // 2) fabric to buy
  const fneed = new Map<string, FabricNeed>();
  const stockOf = (fname: string) => (fab as any[]).filter(f => fabName(f) === fname).reduce((a, f) => a + num(f.available_meters), 0);
  const rateOf = (fname: string) => { const r = (fab as any[]).filter(f => fabName(f) === fname && num(f.rate_per_meter) > 0).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]; return r ? num(r.rate_per_meter) : 0; };
  cuts.filter(c => (!c.waits && c.meters > 0) || c.meters2 > 0).forEach(c => {
    const key = c.fabric || tr(`${c.it.model} துணி (எந்தத் துணி என்று பதிவில்லை)`, `${c.it.model} fabric (not recorded)`);
    const f: FabricNeed = fneed.get(key) || { supplier: '', fabric: key, need: 0, stock: c.fabric ? stockOf(c.fabric) : 0, buy: 0, rate: c.fabric ? rateOf(c.fabric) : (num(sheetOf(c.it)?.clothRate) || estOf(c.it).rate || 0), cost: 0, items: [], need2: 0, buy2: 0, cost2: 0 };
    if (!c.waits) f.need += c.meters; f.need2 += c.meters2; f.items.push(c.it.name); fneed.set(key, f);
  });
  const roll = (m: number) => (m <= 0 ? 0 : CFG.rollM > 0 ? Math.ceil(m / CFG.rollM) * CFG.rollM : Math.ceil(m));
  const billOf = new Map((bills as any[]).map(b => [String(b.id), b]));
  const supplierOf = (fname: string) => { const r = (fab as any[]).filter(f => fabName(f) === fname && f.bill_id).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]; const b = r ? billOf.get(String(r.bill_id)) : undefined; return b ? `${b.supplier_name}${b.supplier_place ? ` (${b.supplier_place})` : ''}` : ''; };
  const fabrics = Array.from(fneed.values()).map(f => {
    const buy = roll(f.need - f.stock);                                  // month 1: need − what is in stock
    const left = Math.max(0, f.stock + buy - f.need);                    // stock (incl. rounding) left over after month 1
    const buy2 = roll(f.need2 - left);
    return { ...f, supplier: supplierOf(f.fabric) || tr('சப்ளையர் பதிவில்லை', 'supplier not recorded'), buy, cost: buy * f.rate, buy2, cost2: buy2 * f.rate };
  }).sort((a, b) => b.cost + b.cost2 - a.cost - a.cost2 || b.buy - a.buy);

  // 2b) trims (buttons, labels, covers …): Cost Sheet lines that carry a "qty per piece" × pieces to cut, less Store Room stock
  const tneed = new Map<string, TrimNeed>(); const noTrimQty = new Set<string>();
  const trimRow = (n: string) => (trimsRows as any[]).find(t => norm(t.item_name) === norm(n));
  cuts.forEach(c => {
    const sh = sheetOf(c.it); if (!sh) return;
    const m1 = c.waits ? 0 : c.total, m2p = c.m2;
    const withQty = sh.lines.filter(l => num(l.perPc) > 0);
    if (!withQty.length && sh.lines.some(l => l.stage === 'Stitching' || l.stage === 'Packing')) noTrimQty.add(c.it.name);
    withQty.forEach(l => {
      const k = norm(l.name); const row = trimRow(l.name);
      const t: TrimNeed = tneed.get(k) || { name: row?.item_name || l.name, unit: row?.unit || '', need: 0, stock: num(row?.qty), buy: 0, need2: 0, buy2: 0, unitPrice: num(l.rate) / num(l.perPc), cost: 0, cost2: 0, inStore: !!row, items: [] };
      t.need += m1 * num(l.perPc); t.need2 += m2p * num(l.perPc); if (!t.items.includes(c.it.name)) t.items.push(c.it.name); tneed.set(k, t);
    });
  });
  const trims = Array.from(tneed.values()).map(t => { const buy = Math.max(0, Math.ceil(t.need - t.stock)); const left = Math.max(0, t.stock + buy - t.need); const buy2 = Math.max(0, Math.ceil(t.need2 - left)); return { ...t, buy, buy2, cost: buy * t.unitPrice, cost2: buy2 * t.unitPrice }; }).sort((a, b) => b.cost + b.cost2 - a.cost - a.cost2);
  // money that can come in from the confirmed closing lots (lot price)
  const lotInflow = d.items.filter(it => it.status === 'close' && it.chosen).reduce((a, it) => a + Object.values(it.sizes).reduce((x, c) => x + (Object.values(c.godown).reduce((p, q) => p + q, 0) + Object.values(c.shops).reduce((p, q) => p + q, 0)) * (c.price ? lotPrice(c.price, it.key) : 0), 0), 0);

  // 3) fabric already in stock to use first (oldest first)
  const avgCons = (names2: string[]) => { const its = names2.map(n => d.items.find(i => i.name === n)).filter(Boolean) as PlanItem[]; const cs = its.map(i => num(sheetOf(i)?.consumption)).filter(x => x > 0); return cs.length ? cs.reduce((a, b) => a + b, 0) / cs.length : 0; };
  const idle: IdleFabric[] = (fab as any[]).filter(f => num(f.available_meters) >= 5).map(f => {
    const fname = fabName(f); const u = Array.from(usedBy.get(fname) || []);
    const cons = avgCons(u);
    return { fabric: fname, meters: num(f.available_meters), age: daysSince(String(f.created_at || '')), rate: num(f.rate_per_meter), usedBy: u, canCut: cons > 0 ? Math.floor(num(f.available_meters) / cons) : 0 };
  }).sort((a, b) => b.age - a.age);

  // 4) stuck batches – urgent when the item is short
  const shortKeys = new Set(cuts.filter(c => c.urgent || !c.waits).map(c => c.it.name));
  stuck.forEach(s => { s.urgent = shortKeys.has(s.name); });
  stuck.sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.days - a.days);

  // 5) speed: pieces cut per day over the last 60 days (until tailor entries exist)
  const recent = (cut as any[]).filter(c => daysSince(String(c.created_at || '')) <= 60);
  const perDay = recent.length ? recent.reduce((a, c) => a + num(c.total_pieces), 0) / 60 : 0;
  const planPcs = cuts.filter(c => !c.waits).reduce((a, c) => a + c.total, 0);
  // ⚡ speed up: an item short of what the showrooms + orders need, whose pieces are already in production → finish those batches first (oldest first), before cutting more
  const speed: SpeedBatch[] = [];
  const shortBy = new Map<string, Record<string, number>>(); const urgentKeys = new Set<string>();
  d.items.filter(it => it.kind === 'prod' && it.status !== 'close').forEach(it => {
    const sizes = new Set([...coreSizes(it), ...Object.keys(wipOf.get(it.key) || {})]);
    const shopsCarrying = d.shops.filter(sh => Object.values(it.sizes).some(c => (c.shops[sh] || 0) > 0));
    const rec: Record<string, number> = {};
    sizes.forEach(z => { const c = it.sizes[z]; const have = c ? Object.values(c.godown).reduce((a, b) => a + b, 0) + Object.values(c.shops).reduce((a, b) => a + b, 0) : 0; const ord = orderNeed.get(`${it.key}|${z}`) || 0; if (ord > have) urgentKeys.add(it.key); const target = shopsCarrying.reduce((a, sh) => a + Math.min(CFG.maxSend, usual(it, sh) || CFG.donorKeep), 0) + CFG.safetyPcs; const s2 = Math.max(0, target + ord - have); if (s2 > 0) rec[z] = s2; });
    if (Object.keys(rec).length) shortBy.set(it.key, rec);
  });
  wipB.slice().sort((a, b) => b.days - a.days).forEach(b => {
    const rec = shortBy.get(b.key); if (!rec) return; let need = 0; const zs: string[] = [];
    Object.entries(b.sizes).forEach(([z, q]) => { const s2 = rec[z] || (z === NO_SIZE ? Object.values(rec).reduce((a, x) => a + x, 0) : 0); const take = Math.min(q, s2); if (take > 0) { need += take; zs.push(`${z === NO_SIZE ? '' : `${z}×`}${take}`); if (rec[z]) rec[z] -= take; } });
    if (need > 0) speed.push({ code: b.code, name: b.name, status: b.status, tailor: b.tailor, pcs: b.pcs, days: b.days, need, sizes: zs.join('  '), urgent: urgentKeys.has(b.key) });
  });
  speed.sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.need - a.need);

  // 6) when each open order line can be ready: free godown stock (oldest order first) → in production → must be cut
  const pool = new Map<string, number>(); const wpool = new Map<string, number>();
  const ordersOut: OrderLineState[] = openLines.map(x => {
    const name = x.it?.name || `${x.l.model} ${x.l.design || ''}`.trim();
    const base = { order: String(x.o.no), party: String(x.o.party || x.o.showroom || '-'), date: String(x.o.date || ''), item: name, size: x.z, qty: x.q };
    if (!x.it) return { ...base, state: 'cut' as const, note: tr('item ஸ்டாக்கில் இல்லை', 'item not in stock') };
    const k = `${x.it.key}|${x.z}`; const c = x.it.sizes[x.z];
    if (!pool.has(k)) pool.set(k, c ? Object.values(c.godown).reduce((a, b) => a + b, 0) : 0);
    if (!wpool.has(k)) wpool.set(k, (wipOf.get(x.it.key) || {})[x.z] || 0);
    const g = pool.get(k)!; if (g >= x.q) { pool.set(k, g - x.q); return { ...base, state: 'ready' as const, note: tr('கோடவுனில் உள்ளது — Packing Slip போடலாம்', 'in the godown — make the Packing Slip') }; }
    const wv = wpool.get(k)!; pool.set(k, 0);
    if (g + wv >= x.q) { wpool.set(k, wv - (x.q - g)); return { ...base, state: 'wip' as const, note: tr(`${g} கோடவுனில், ${x.q - g} உற்பத்தியில்`, `${g} in godown, ${x.q - g} in production`) }; }
    wpool.set(k, 0); return { ...base, state: 'cut' as const, note: tr(`${g + wv} மட்டுமே உள்ளது — ${x.q - g - wv} வெட்ட வேண்டும் (வெட்டும் திட்டத்தில் சேர்க்கப்பட்டது)`, `only ${g + wv} — ${x.q - g - wv} to cut (in the cutting plan)`) };
  });

  // the two planning months (working days → calendar days) and the last day to place each fabric order
  const minus = (dt: string, n: number) => { const x = new Date(dt + 'T00:00:00'); x.setDate(x.getDate() - n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const month: MonthInfo = { rounds: R, m1From: R[0].date, m1To: R[2].date, m2From: R[3].date, m2To: R[5].date, order1: todayStr() > minus(R[0].cutBy, CFG.leadDays) ? todayStr() : minus(R[0].cutBy, CFG.leadDays), order2: minus(R[3].cutBy, CFG.leadDays) };
  // ⏰ readiness alerts: cloth in the godown CFG.clothDays before each dispatch, cut parts ready CFG.cutDays before (warn 3 days ahead, red once the day is passed)
  const today = todayStr(); const dd = (a: string) => Math.round((new Date(a + 'T00:00:00').getTime() - new Date(today + 'T00:00:00').getTime()) / 86400000);
  const alerts: PrepAlert[] = []; const left = new Map<string, number>();
  R.forEach((r, k) => {
    const clothBy = minus(r.date, CFG.clothDays), cutBy = minus(r.date, CFG.cutDays);
    cuts.filter(c => !c.waits || k >= 3).forEach(c => {
      const q = k < 3 ? c.rounds[k] : c.rounds2[k - 3]; if (!q) return;
      const tot = k < 3 ? c.total : c.m2; const mt = tot ? (k < 3 ? c.meters : c.meters2) * q / tot : 0;
      const fk = c.fabric || ''; if (fk && !left.has(fk)) left.set(fk, stockOf(fk));
      const have = fk ? left.get(fk)! : 0; const short = Math.max(0, mt - have); if (fk) left.set(fk, Math.max(0, have - mt));
      const base = { dispatch: r.date, pct: r.pct, item: c.it.name, fabric: c.fabric || tr('துணி பதிவில்லை', 'fabric not recorded'), pcs: q, meters: mt };
      if (dd(clothBy) <= 3 && mt > 0.5 && (!fk || short > 0.5)) alerts.push({ ...base, kind: 'cloth', by: clothBy, left: dd(clothBy), short: fk ? short : 0, unknown: !fk });
      if (dd(cutBy) <= 3) alerts.push({ ...base, kind: 'cut', by: cutBy, left: dd(cutBy), short: 0 });
    });
  });
  alerts.sort((a, b) => a.left - b.left || a.dispatch.localeCompare(b.dispatch) || b.pcs - a.pcs);
  return { alerts, target, speed, month, trims, lotInflow, noTrimQty: Array.from(noTrimQty), cuts, fabrics, idle, stuck, orders: ordersOut, perDay, planPcs, days: perDay > 0 ? Math.ceil(planPcs / perDay) : null, noSheet: Array.from(new Set(cuts.filter(c => c.noSheet && !c.waits).map(c => c.it.name))) };
}
