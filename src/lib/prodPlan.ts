import { fetchAll } from './supabase';
import { num, todayStr } from './helpers';
import { loadBatchNames, nameFor } from './batchNames';
import { loadSizeLedger, loadCutSizes, sizesFor, sortSizes, NO_SIZE } from './sizeLedger';
import { loadCostSheets, modelKey, type CostSheet } from './costSheets';
import { loadOrders } from './orders';
import { loadSlips } from './packingSlip';
import { CFG, coreSizes, hasSizes, norm, normSize, type PlanData, type PlanItem } from './stockPlan';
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
export interface CutLine { size: string; target: number; orders: number; have: number; wip: number; cut: number }
export interface CutItem { it: PlanItem; lines: CutLine[]; total: number; waits: boolean; fabric: string; meters: number; noSheet: boolean; urgent: boolean }
export interface FabricNeed { fabric: string; need: number; stock: number; buy: number; rate: number; cost: number; items: string[] }
export interface IdleFabric { fabric: string; meters: number; age: number; rate: number; usedBy: string[]; canCut: number }
export interface StuckBatch { code: string; name: string; status: string; tailor: string; pcs: number; days: number; urgent: boolean }
export interface OrderLineState { order: string; party: string; date: string; item: string; size: string; qty: number; state: 'ready' | 'wip' | 'cut'; note: string }
export interface ProdPlan { cuts: CutItem[]; fabrics: FabricNeed[]; idle: IdleFabric[]; stuck: StuckBatch[]; orders: OrderLineState[]; perDay: number; planPcs: number; days: number | null; noSheet: string[] }

const daysSince = (d: string) => (d ? Math.max(0, Math.round((new Date(todayStr() + 'T00:00:00').getTime() - new Date(d.slice(0, 10) + 'T00:00:00').getTime()) / 86400000)) : 0);
const roundUp = (n: number, lot: number) => (n <= 0 ? 0 : lot > 1 ? Math.ceil(n / lot) * lot : Math.ceil(n));
const usual = (it: PlanItem, shop: string) => { const v = Object.values(it.sizes).map(c => c.shops[shop] || 0).filter(n => n > 0).sort((a, b) => a - b); return v.length ? Math.max(1, v[Math.floor(v.length / 2)]) : 0; };

export async function buildProdPlan(d: PlanData): Promise<ProdPlan> {
  const [wip, cut, fab, names, ledger, cutSizes, sheets, orders, slips] = await Promise.all([
    fetchAll('pommys_production_wip', 'id,batch_code,model_name,total_pieces,current_status,assigned_tailor,created_at').catch(() => [] as any[]),
    fetchAll('pommys_cutting_batches', 'batch_code,product_model,total_pieces,created_at,size_pieces_json,selected_fabrics_json').catch(() => [] as any[]),
    fetchAll('pommys_fabric_stock', 'id,item_name,design_no,color,available_meters,rate_per_meter,created_at').catch(() => [] as any[]),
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
  const stuck: StuckBatch[] = [];
  (wip as any[]).filter(w => String(w.current_status || '') !== 'Ready Stock' && num(w.total_pieces) > 0).forEach(w => {
    const code = String(w.batch_code || ''), raw = String(w.model_name || '');
    const nm = nameFor(names, code) || raw.split(' - ')[0];
    const it = itemOfName(nm);
    const pcsN = Math.floor(num(w.total_pieces));
    let sm = sizesFor(code, pcsN, ledger as any, cutSizes as any);
    const m = raw.match(/-\s*([A-Z0-9]+)\s*SIZE/i); if (m && (!Object.keys(sm).length || sm[NO_SIZE])) sm = { [m[1].toUpperCase()]: pcsN };
    if (it) { const cur = wipOf.get(it.key) || {}; Object.entries(sm).forEach(([z, q]) => { const k = normSize(z); cur[k] = (cur[k] || 0) + q; }); wipOf.set(it.key, cur); }
    const days = daysSince(String(w.created_at || ''));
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

  // 1) cutting plan – running / new own items
  const cuts: CutItem[] = [];
  d.items.filter(it => it.kind === 'prod' && it.status !== 'close' && hasSizes(it)).forEach(it => {
    const core = coreSizes(it); const w = wipOf.get(it.key) || {};
    Object.keys(w).forEach(z => { if (it.sizes[z]) core.add(z); });
    const shopsCarrying = d.shops.filter(sh => Object.values(it.sizes).some(c => (c.shops[sh] || 0) > 0));
    const sizes = Array.from(new Set([...core, ...Array.from(orderNeed.keys()).filter(k => k.startsWith(it.key + '|')).map(k => k.slice(it.key.length + 1))])).filter(z => z !== NO_SIZE).sort(sortSizes);
    const lines: CutLine[] = sizes.map(z => {
      const c = it.sizes[z] || { godown: {}, shops: {}, price: 0, mrp: 0 };
      const target = shopsCarrying.reduce((a, sh) => a + Math.min(CFG.maxSend, usual(it, sh) || CFG.donorKeep), 0) + CFG.safetyPcs;
      const ord = orderNeed.get(`${it.key}|${z}`) || 0;
      const godownFree = Object.values(c.godown).reduce((a, b) => a + b, 0);
      const have = godownFree + Object.values(c.shops).reduce((a, b) => a + b, 0);
      const inWip = w[z] || 0;
      return { size: z, target, orders: ord, have, wip: inWip, cut: roundUp(target + ord - have - inWip, CFG.cutLot) };
    });
    const total = lines.reduce((a, l) => a + l.cut, 0);
    if (!total) return;
    const sh = sheetOf(it);
    const consOf = (z: string) => { const s = sh?.sizes?.find(x => normSize(x.size) === z); return num(s?.consumption) || num(sh?.consumption); };
    const meters = lines.reduce((a, l) => a + l.cut * consOf(l.size), 0);
    const ordersShort = lines.some(l => l.orders > 0 && l.orders > l.have);
    cuts.push({ it, lines: lines.filter(l => l.cut > 0), total, waits: total < CFG.minBatch && !ordersShort, fabric: fabricOf.get(it.key) || '', meters, noSheet: !sh, urgent: ordersShort });
  });
  cuts.sort((a, b) => Number(b.urgent) - Number(a.urgent) || Number(a.waits) - Number(b.waits) || b.total - a.total);

  // 2) fabric to buy
  const fneed = new Map<string, FabricNeed>();
  const stockOf = (fname: string) => (fab as any[]).filter(f => fabName(f) === fname).reduce((a, f) => a + num(f.available_meters), 0);
  const rateOf = (fname: string) => { const r = (fab as any[]).filter(f => fabName(f) === fname && num(f.rate_per_meter) > 0).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]; return r ? num(r.rate_per_meter) : 0; };
  cuts.filter(c => !c.waits && c.meters > 0).forEach(c => {
    const key = c.fabric || tr(`${c.it.model} துணி (எந்தத் துணி என்று பதிவில்லை)`, `${c.it.model} fabric (not recorded)`);
    const f: FabricNeed = fneed.get(key) || { fabric: key, need: 0, stock: c.fabric ? stockOf(c.fabric) : 0, buy: 0, rate: c.fabric ? rateOf(c.fabric) : (num(sheetOf(c.it)?.clothRate) || 0), cost: 0, items: [] };
    f.need += c.meters; f.items.push(c.it.name); fneed.set(key, f);
  });
  const fabrics = Array.from(fneed.values()).map(f => { const buy = Math.max(0, f.need - f.stock); return { ...f, buy, cost: buy * f.rate }; }).sort((a, b) => b.cost - a.cost || b.buy - a.buy);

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

  return { cuts, fabrics, idle, stuck, orders: ordersOut, perDay, planPcs, days: perDay > 0 ? Math.ceil(planPcs / perDay) : null, noSheet: Array.from(new Set(cuts.filter(c => c.noSheet && !c.waits).map(c => c.it.name))) };
}
