import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { buildPlan, nextRounds, discOf, saveLotDisc, LOT_DISC, saveStatus, saveCfg, coreSizes, hasSizes, CFG, DEFAULT_CFG, type PlanCfg, sizeList, sizeTotal, godownTotal, shopTotal, lotPrice, markdownFor, dmy, OLD_DAYS, LOT_PCT, type PlanData, type PlanItem, type Status, type Kind } from '../lib/stockPlan';
import { NO_SIZE, sortSizes } from '../lib/sizeLedger';
import { pcs } from '../lib/helpers';
import { buildProdPlan, type ProdPlan } from '../lib/prodPlan';
const money = (n: number) => pcs(Math.round(n));
import { errMsg } from '../lib/supabase';
import { logAction } from '../lib/audit';
import ShareBar from '../components/ShareBar';
import ProductionPlanTab, { PrepAlerts } from './ProductionPlanTab';
import MisTab from './MisTab';
import { TableWrap, EmptyRow, Loading, notify, styles } from '../components/ui';
import type { Cell } from '../lib/share';
import { tr } from '../lib/i18n';

type Tab = 'send' | 'today' | 'prod' | 'status' | 'lot' | 'sizes' | 'age' | 'refill' | 'new' | 'mis';
const ST: Record<Status, { t: () => string; c: string; bg: string }> = {
  run: { t: () => tr('🟢 தொடர்வது', '🟢 Running'), c: '#166534', bg: '#dcfce7' },
  new: { t: () => tr('🆕 புதியது', '🆕 New'), c: '#1e40af', bg: '#dbeafe' },
  close: { t: () => tr('🔴 மூடுவது', '🔴 Closing'), c: '#991b1b', bg: '#fee2e2' }
};
const KIND: Record<Kind, () => string> = { prod: () => tr('🏭 உற்பத்தி', '🏭 Own'), trade: () => tr('🛒 வாங்கியது', '🛒 Trading') };
const sz = (s: string) => (s === NO_SIZE ? '—' : s);
const badge = (st: Status) => <span style={{ background: ST[st].bg, color: ST[st].c, borderRadius: 6, padding: '2px 8px', fontWeight: 700, fontSize: 12, whiteSpace: 'nowrap' }}>{ST[st].t()}</span>;

/**
 * 🧭 Stock Plan – phase 1 (works on today's data, no sales history needed):
 *  Item status • Lot maker for closing stock • Size gaps • Stock age & markdown • Showroom refill • New items.
 * Every suggestion shows WHY; nothing in the stock is changed (only the status the Admin chooses is saved).
 */
export default function StockPlanner() {
  const [d, setD] = useState<PlanData | null>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<Tab>('today');
  const [pp, setPp] = useState<ProdPlan | null>(null); const [ppErr, setPpErr] = useState('');
  const [sender, setSender] = useState('');
  const [more, setMore] = useState(false);
  const [q, setQ] = useState('');
  const [fKind, setFKind] = useState<'' | Kind>('');
  const [fSt, setFSt] = useState<'' | Status>('');
  const [lotSel, setLotSel] = useState<Set<string>>(new Set());
  const [lotShops, setLotShops] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showCfg, setShowCfg] = useState(false);

  const load = async () => {
    setErr(''); setD(null);
    try { const x = await buildPlan(); buildTransfers(x.items, x.shops, x.asOn, x.today); setD(x); } catch (e: any) { setErr(errMsg(e)); }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => { if (!d) return; let alive = true; setPp(null); setPpErr(''); buildProdPlan(d).then(x => { if (alive) setPp(x); }).catch(e => { if (alive) setPpErr(errMsg(e)); }); return () => { alive = false; }; }, [d]);

  const shown = useMemo(() => {
    if (!d) return [] as PlanItem[];
    const t = q.trim().toLowerCase();
    return d.items.filter(it => (!fKind || it.kind === fKind) && (!fSt || it.status === fSt) && (!t || `${it.name} ${it.model} ${it.design}`.toLowerCase().includes(t)));
  }, [d, q, fKind, fSt]);

  const setStatus = async (keys: string[], st: Status) => {
    if (!d || !keys.length) return;
    setBusy(true);
    try {
      await saveStatus(Object.fromEntries(keys.map(k => [k, st])));
      const items = d.items.map(it => (keys.includes(it.key) ? { ...it, status: st, chosen: true } : it));
      buildTransfers(items, d.shops, d.asOn, d.today);
      setD({ ...d, items });
      logAction(`Stock Plan: ${keys.length} item(s) → ${st}`);
    } catch (e: any) { notify(errMsg(e), 'err'); } finally { setBusy(false); }
  };

  if (err) return <div style={{ ...styles.card, color: '#b91c1c' }}>⚠️ {err} <button type="button" onClick={() => void load()} style={styles.secondaryBtn}>{tr('மீண்டும்', 'Retry')}</button></div>;
  if (!d) return <div style={styles.card}><Loading /></div>;

  const counts = (k: Status) => d.items.filter(it => it.status === k).length;
  const tabBtn = (k: Tab, label: string) => <button key={k} type="button" onClick={() => setTab(k)} style={{ ...styles.secondaryBtn, background: tab === k ? '#0f766e' : '#e2e8f0', color: tab === k ? 'white' : '#334155' }}>{label}</button>;
  const filters = (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
      <input aria-label={tr('தேடல்', 'Search')} placeholder={tr('🔍 பெயர் / மாடல் / டிசைன்', '🔍 Name / Model / Design')} value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, maxWidth: 240 }} />
      <select aria-label={tr('வகை', 'Kind')} value={fKind} onChange={e => setFKind(e.target.value as '' | Kind)} style={{ ...styles.input, maxWidth: 170 }}><option value="">{tr('உற்பத்தி + வாங்கியது', 'Own + Trading')}</option><option value="prod">{KIND.prod()}</option><option value="trade">{KIND.trade()}</option></select>
      <select aria-label={tr('நிலை', 'Status')} value={fSt} onChange={e => setFSt(e.target.value as '' | Status)} style={{ ...styles.input, maxWidth: 170 }}><option value="">{tr('எல்லா நிலையும்', 'Every status')}</option>{(['run', 'new', 'close'] as Status[]).map(s => <option key={s} value={s}>{ST[s].t()} ({counts(s)})</option>)}</select>
    </div>
  );

  return (
    <div style={styles.card}>
      <div style={{ background: '#f0fdfa', border: '1px solid #99f6e4', borderRadius: 10, padding: '8px 12px', marginBottom: 10, fontSize: 14, color: '#134e4a', display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        <b>{tr('🧭 ஸ்டாக் திட்டம்', '🧭 Stock Plan')}</b>
        <span>🚚 {tr('அடுத்த டெஸ்பாட்ச்:', 'Next dispatch:')} <b style={{ color: '#4338ca' }}>{nextRounds(1).map(r => `${dmy(r.date)} (${r.pct}%)`)[0]}</b></span>
        <span style={{ fontSize: 12, color: '#475569' }}>{tr('ஷோரூம் Busy ஸ்டாக்:', 'Showroom Busy stock:')} {(() => { const ds = Object.values(d.asOn).filter(Boolean).sort(); return ds.length ? dmy(ds[0]) : '-'; })()}{PLAN.stale.length ? <b style={{ color: '#b91c1c' }}> ⚠️ {tr(`${PLAN.stale.length} பழையது`, `${PLAN.stale.length} old`)}</b> : null}</span>
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {tabBtn('today', tr('🎯 இன்று என்ன செய்வது', '🎯 What to do today'))}
        {tabBtn('send', tr('📤 அனுப்ப (இடம் வாரி)', '📤 Send (by place)'))}
        {tabBtn('prod', tr('🏭 உற்பத்தி', '🏭 Production'))}
        {tabBtn('lot', tr(`📦 Lot விற்பனை (${d.items.filter(it => it.status === 'close' && it.chosen).length})`, `📦 Lot sale (${d.items.filter(it => it.status === 'close' && it.chosen).length})`))}
        {tabBtn('status', tr('📋 item முடிவு', '📋 Item decisions'))}
        {tabBtn('mis', tr('📈 மாத அறிக்கை', '📈 Monthly MIS'))}
        <button type="button" onClick={() => setMore(v => !v)} style={{ ...styles.secondaryBtn, background: 'transparent', color: '#475569' }}>{more ? tr('மேலும் ▴', 'More ▴') : tr('மேலும் ▾', 'More ▾')}</button>
        {(more || ['sizes', 'age', 'new'].includes(tab)) && <>
          {tabBtn('sizes', tr('🧩 இல்லாத சைஸ்', '🧩 Size gaps'))}
          {tabBtn('age', tr('⏳ பழைய ஸ்டாக்', '⏳ Old stock'))}
          {tabBtn('new', tr(`🆕 புதிய item (${counts('new')})`, `🆕 New items (${counts('new')})`))}
        </>}
        <button type="button" onClick={() => setShowCfg(v => !v)} style={{ ...styles.secondaryBtn, marginLeft: 'auto', background: showCfg ? '#0f766e' : undefined, color: showCfg ? 'white' : undefined }}>{tr('⚙️ விதிகள்', '⚙️ Rules')}</button>
        <button type="button" onClick={() => void load()} style={styles.secondaryBtn}>{tr('↻ புதுப்பி', '↻ Refresh')}</button>
      </div>
      <Guide tab={tab} />
      {showCfg && <CfgPanel onSaved={() => { setShowCfg(false); void load(); }} />}
      {tab === 'send' && <SendTab d={d} sender={sender} setSender={setSender} />}
      {tab === 'prod' && <ProductionPlanTab d={d} p={pp} err={ppErr} />}
      {tab === 'today' && <TodayTab d={d} pp={pp} go={setTab} openSender={(x: string) => { setSender(x); setTab('send'); }} />}
      {tab === 'status' && <StatusTab items={shown} shops={d.shops} godowns={d.godowns} asOn={d.asOn} filters={filters} busy={busy} setStatus={setStatus} />}
      {tab === 'lot' && <LotTab busy={busy} setStatus={setStatus} items={d.items} sel={lotSel} setSel={setLotSel} withShops={lotShops} setWithShops={setLotShops} />}
      {tab === 'sizes' && <SizesTab items={shown} filters={filters} />}
      {tab === 'age' && <AgeTab items={shown} filters={filters} />}
      {tab === 'refill' && <RefillTab items={d.items} shops={d.shops} asOn={d.asOn} />}
      {tab === 'new' && <NewTab items={d.items} />}
      {tab === 'mis' && <MisTab d={d} />}
    </div>
  );
}

/* ───────────── 📋 Status — Godown and every showroom separately ───────────── */
/** a place: '' = everywhere • 'GALL' = every godown section • 'G:<Stock Godown-1 …>' = one godown section • 'S:<showroom>' */
const GODOWN = 'GALL';
const isShop = (loc: string) => loc.startsWith('S:');
const qtyAt = (c: PlanItem['sizes'][string], loc: string) => (loc === '' ? sizeTotal(c) : loc === GODOWN ? godownTotal(c) : loc.startsWith('G:') ? c.godown[loc.slice(2)] || 0 : c.shops[loc.slice(2)] || 0);
const itemAt = (it: PlanItem, loc: string) => Object.values(it.sizes).reduce((a, c) => a + qtyAt(c, loc), 0);

/** a showroom's usual pieces of one size of this item (median of the sizes it holds) – how many to send of a missing size */
const usualQty = (it: PlanItem, shop: string) => { const v = Object.values(it.sizes).map(c => c.shops[shop] || 0).filter(n => n > 0).sort((a, b) => a - b); return v.length ? Math.max(1, v[Math.floor(v.length / 2)]) : 2; };


/* ───────────── 🔁 Transfer plan (how retail replenishment / inter-store transfer tools do it) ─────────────
 * 1. A showroom that carries an item but has 0 of a size needs that size (qty = its usual qty of the item's other sizes).
 * 2. Source order: Stock Godown-1 → Stock Godown-3 → Stock Godown-2 (old stock) — Online Stock is kept for online.
 * 3. Only if no godown has it: another showroom's SURPLUS — a donor always keeps its own usual qty (at least 2),
 *    so a transfer never breaks the donor's size set. The donor with the biggest surplus gives first.
 * 4. Pieces given once are taken off the pool, so two showrooms are never promised the same pieces.
 * 5. Closing items: small leftovers (≤ 2 pcs a size) scattered in showrooms → back to the godown to make full lots.
 */
export interface Move { itemKey: string; item: string; size: string; qty: number; from: string; to: string; price: number }
/** godown sections in the order they give stock (Admin setting: old stock first = FIFO; Online Stock only if allowed) */
const sources = () => [...(CFG.fifo ? ['Stock Godown-2', 'Stock Godown-1', 'Stock Godown-3'] : ['Stock Godown-1', 'Stock Godown-3', 'Stock Godown-2']), ...(CFG.useOnline ? ['Online Stock'] : [])];
const isGodownSrc = (name: string) => name.startsWith('Stock Godown') || name === 'Online Stock';
let PLAN: { byTo: Map<string, Move[]>; moves: Move[]; back: Move[]; consol: Move[]; stale: string[] } = { byTo: new Map(), moves: [], back: [], consol: [], stale: [] };
const daysOld = (d: string, today: string) => (d ? Math.round((new Date(today + 'T00:00:00').getTime() - new Date(d + 'T00:00:00').getTime()) / 86400000) : 999);
function buildTransfers(items: PlanItem[], shops: string[], asOn: Record<string, string> = {}, today = '') {
  const moves: Move[] = [], back: Move[] = [], consol: Move[] = [];
  const stale = shops.filter(sh => asOn[sh] && today && daysOld(asOn[sh], today) > CFG.staleDays);
  const need: { it: PlanItem; size: string; shop: string; qty: number; price: number; godownOnly?: boolean }[] = [];
  items.forEach(it => {
    const unsure = it.status === 'close' && !it.chosen; // ERP only suggests closing: its godown pieces (often Godown-2) may still go to showrooms that sell it — no take-backs, no showroom→showroom
    if (!(it.status === 'close' && it.chosen) && !hasSizes(it)) return; // sarees / one-size items: no size refill or broken-set moves
    if (it.status === 'close' && it.chosen) { // leftovers back to the godown for lots
      sizeList(it).forEach(z => Object.entries(it.sizes[z].shops).forEach(([sh, n]) => { if (n > 0 && n <= 2) back.push({ itemKey: it.key, item: it.name, size: z, qty: n, from: sh, to: tr('கோடவுன் (Lot)', 'Godown (Lot)'), price: it.sizes[z].price }); }));
      return;
    }
    const core = coreSizes(it);
    const carried = shops.filter(sh => Object.values(it.sizes).some(c => (c.shops[sh] || 0) > 0));
    carried.forEach(sh => {
      const have = [...core].filter(z => (it.sizes[z].shops[sh] || 0) > 0);
      const shopPcs = Object.values(it.sizes).reduce((a, c) => a + (c.shops[sh] || 0), 0);
      // a badly broken set (≤ ⅓ of the core sizes, ≤ 4 pcs): do not feed it — pull the fragments to the showroom that holds most of this item
      if (CFG.joinSets && !unsure && core.size >= 3 && have.length * 3 <= core.size && shopPcs <= 4) {
        const best = carried.filter(x => x !== sh).sort((a, b) => Object.values(it.sizes).reduce((t, c) => t + (c.shops[b] || 0), 0) - Object.values(it.sizes).reduce((t, c) => t + (c.shops[a] || 0), 0))[0];
        sizeList(it).forEach(z => { const n = it.sizes[z].shops[sh] || 0; if (n > 0) consol.push({ itemKey: it.key, item: it.name, size: z, qty: n, from: sh, to: best || tr('கோடவுன்', 'Godown'), price: it.sizes[z].price }); });
        return;
      }
      const u = Math.min(CFG.maxSend, usualQty(it, sh));
      core.forEach(z => { if (!(it.sizes[z].shops[sh] > 0)) need.push({ it, size: z, shop: sh, qty: u, price: it.sizes[z].price || 0, godownOnly: unsure }); });
    });
  });
  // biggest value first, so the scarce pieces go where they are worth most
  need.sort((a, b) => b.qty * b.price - a.qty * a.price);
  const pool = new Map<string, number>(); // `${item}|${size}|${place}` → pieces still free
  const free = (it: PlanItem, z: string, place: string, start: number) => { const k = `${it.key}|${z}|${place}`; if (!pool.has(k)) pool.set(k, start); return k; };
  const src = sources();
  need.forEach(n => {
    let left = n.qty; const c = n.it.sizes[n.size];
    for (const g of src) { if (left <= 0) break; const k = free(n.it, n.size, 'G:' + g, Math.max(0, (c.godown[g] || 0) - (c.reserved?.[g] || 0))); /* pieces promised to open orders stay in the godown */ const take = Math.min(left, pool.get(k)!); if (take > 0) { pool.set(k, pool.get(k)! - take); left -= take; moves.push({ itemKey: n.it.key, item: n.it.name, size: n.size, qty: take, from: g, to: n.shop, price: n.price }); } }
    if (left > 0 && !n.godownOnly && (CFG.tradeShopMoves || n.it.kind === 'prod')) { // a showroom's surplus – the giver keeps its usual qty (at least donorKeep); a showroom with an old Busy upload never gives
      const donors = shops.filter(sh => sh !== n.shop && !stale.includes(sh)).map(sh => { const keep = Math.max(CFG.donorKeep, usualQty(n.it, sh)); const k = free(n.it, n.size, 'S:' + sh, Math.max(0, (c.shops[sh] || 0) - keep)); return { sh, k }; }).filter(x => pool.get(x.k)! > 0).sort((a, b) => pool.get(b.k)! - pool.get(a.k)!);
      for (const d of donors) { if (left <= 0) break; const take = Math.min(left, pool.get(d.k)!); pool.set(d.k, pool.get(d.k)! - take); left -= take; moves.push({ itemKey: n.it.key, item: n.it.name, size: n.size, qty: take, from: d.sh, to: n.shop, price: n.price }); }
    }
  });
  // broken-set fragments: a showroom → showroom parcel under minShopMove pcs is not worth the courier → send it to the godown instead (one parcel)
  const cPair = new Map<string, number>(); consol.forEach(m => cPair.set(`${m.from}→${m.to}`, (cPair.get(`${m.from}→${m.to}`) || 0) + m.qty));
  const GD = tr('கோடவுன்', 'Godown');
  consol.forEach(m => { if (m.to !== GD && (cPair.get(`${m.from}→${m.to}`) || 0) < CFG.minShopMove) m.to = GD; });
  // showroom → showroom: a pair moving only a few pieces is not worth the courier
  const pairPcs = new Map<string, number>(); moves.forEach(m => { if (!isGodownSrc(m.from)) pairPcs.set(`${m.from}→${m.to}`, (pairPcs.get(`${m.from}→${m.to}`) || 0) + m.qty); });
  for (let i = moves.length - 1; i >= 0; i--) { const m = moves[i]; if (!isGodownSrc(m.from) && (pairPcs.get(`${m.from}→${m.to}`) || 0) < CFG.minShopMove) moves.splice(i, 1); }
  const byTo = new Map<string, Move[]>();
  moves.forEach(m => { const k = `${m.itemKey}|${m.to}`; byTo.set(k, [...(byTo.get(k) || []), m]); });
  PLAN = { byTo, moves, back, consol, stale }; ACT.clear();
}
const fromTxt = (ms: Move[]) => ms.map(m => `${sz(m.size)}×${m.qty} ← ${m.from}`).join(', ');

export interface Act { kind: 'lot' | 'send' | 'cut' | 'info' | 'none'; text: string; value: number; pcs: number; sends?: { size: string; qty: number; godown: number }[] }
/** what to do with one item at one place, in plain words, with its ₹ importance (used to sort "most important first") */
/** actOf is asked thousands of times while sorting — work each item × place out once per plan */
const ACT = new Map<string, Act>();
function actOf(it: PlanItem, loc: string): Act {
  const k = `${it.key}|${it.status}|${it.chosen ? 1 : 0}|${loc}`; const hit = ACT.get(k); if (hit) return hit;
  const a = actNow(it, loc); ACT.set(k, a); return a;
}
function actNow(it: PlanItem, loc: string): Act {
  const here = (c: PlanItem['sizes'][string]) => qtyAt(c, loc);
  if (it.status === 'close' && !it.chosen && !(isShop(loc) && PLAN.byTo.has(`${it.key}|${loc.slice(2)}`))) return { kind: 'info', value: 0, pcs: 0, text: tr('🔴 மூடலாமா? (ERP பரிந்துரை) — 📋 பக்கத்தில் உறுதி செய்தால்தான் Lot / திரும்பப் பெறுதல் தொடங்கும்', '🔴 Close it? (ERP suggestion) — lots / take-backs start only once you confirm it in 📋') };
  if (it.status === 'close') {
    const pcsHere = Object.values(it.sizes).reduce((a, c) => a + here(c), 0);
    const v = Object.values(it.sizes).reduce((a, c) => a + here(c) * (c.price ? lotPrice(c.price, it.key) : 0), 0);
    return { kind: 'lot', value: v, pcs: pcsHere, text: tr(`📦 Lot-ஆக விற்கவும்${v ? ` (Lot மதிப்பு ₹${money(v)})` : ''} — சைஸ் நிரப்ப வேண்டாம்`, `📦 Sell as a lot${v ? ` (lot value ₹${money(v)})` : ''} — no refill`) };
  }
  if (it.status === 'new') return { kind: 'info', value: 0, pcs: 0, text: tr('👀 விற்பனையைக் கவனிக்கவும் (🆕 புதிய item டேப்)', '👀 Watch the sales (🆕 New items tab)') };
  const real = sizeList(it).filter(x => x !== NO_SIZE);
  if (isShop(loc)) {
    const out = PLAN.consol.filter(m => m.itemKey === it.key && m.from === loc.slice(2));
    if (out.length) { const n = out.reduce((a, m) => a + m.qty, 0); return { kind: 'send', value: out.reduce((a, m) => a + m.qty * (m.price || 0), 0) || n, pcs: n, text: tr(`🧩 உடைந்த செட் — இந்த ${n} பீஸையும் ${out[0].to}-க்கு அனுப்பவும் (அங்கே முழு செட் ஆகும்)`, `🧩 Broken set — send these ${n} pcs to ${out[0].to} (makes a full set there)`) }; }
  }
  if (isShop(loc)) { // showroom: sizes it lacks, from the transfer plan (godown first, then a showroom's surplus)
    const ms = PLAN.byTo.get(`${it.key}|${loc.slice(2)}`) || [];
    if (ms.length) {
      const pcsS = ms.reduce((a, m) => a + m.qty, 0), v = ms.reduce((a, m) => a + m.qty * (m.price || 0), 0);
      return { kind: 'send', value: v || pcsS, pcs: pcsS, sends: ms.map(m => ({ size: m.size, qty: m.qty, godown: 0 })), text: tr(`🚚 கொண்டுவரவும்: ${fromTxt(ms)}`, `🚚 Bring: ${fromTxt(ms)}`) };
    }
  }
  // a size missing EVERYWHERE (godowns + every showroom)
  const gone = hasSizes(it) ? real.filter(x => sizeTotal(it.sizes[x]) === 0) : [];
  if (gone.length && it.kind === 'prod') {
    const avg = it.total / Math.max(1, real.length - gone.length);
    const price = Math.max(0, ...Object.values(it.sizes).map(c => c.price || 0));
    return { kind: 'cut', value: Math.round(avg * gone.length * price) || it.total, pcs: Math.round(avg * gone.length), text: tr(`✂️ வெட்டவும்: ${gone.map(sz).join(', ')} (எங்குமே இல்லை)`, `✂️ Cut: ${gone.map(sz).join(', ')} (none anywhere)`) };
  }
  if (gone.length) return { kind: 'info', value: 0, pcs: 0, text: tr(`ℹ️ ${gone.map(sz).join(', ')} சைஸ் எங்குமே இல்லை — விற்பனைத் தரவு வந்த பிறகு மீண்டும் வாங்குவதா என்று முடிவு`, `ℹ️ ${gone.map(sz).join(', ')} not anywhere — decide on buying once sales data comes`) };
  return { kind: 'none', value: 0, pcs: 0, text: tr('✅ சரி — எதுவும் தேவையில்லை', '✅ Fine — nothing needed') };
}
const actionOf = (it: PlanItem, loc: string) => actOf(it, loc).text;
/** most important first: lot value / value to send / value to cut, then most pieces */
const importance = (it: PlanItem, loc: string) => { const a = actOf(it, loc); return (a.kind === 'none' || a.kind === 'info' ? 0 : 1e12) + a.value * 1000 + itemAt(it, loc); };

function StatusTab({ items, shops, godowns, asOn, filters, busy, setStatus }: { items: PlanItem[]; shops: string[]; godowns: string[]; asOn: Record<string, string>; filters: ReactNode; busy: boolean; setStatus: (k: string[], s: Status) => Promise<void> }) {
  const [loc, setLoc] = useState(godowns.length ? 'G:' + godowns[0] : GODOWN);
  const [sortBy, setSortBy] = useState<'imp' | 'qty' | 'action' | 'close' | 'value'>('imp');
  const [onlyAction, setOnlyAction] = useState(false);
  const locName = (l: string) => (l === '' ? tr('எல்லா இடமும்', 'Everywhere') : l === GODOWN ? tr('எல்லாக் கோடவுனும்', 'All godowns') : l.slice(2));
  const valueAt = (it: PlanItem) => Object.values(it.sizes).reduce((a, c) => a + qtyAt(c, loc) * (c.price || 0), 0);
  const needs = (it: PlanItem) => { const k = actOf(it, loc).kind; return k === 'lot' || k === 'send' || k === 'cut'; };
  const here = items.filter(it => itemAt(it, loc) > 0 && (!onlyAction || needs(it))).sort((a, b) =>
    sortBy === 'imp' ? importance(b, loc) - importance(a, loc) : sortBy === 'value' ? valueAt(b) - valueAt(a) : sortBy === 'close' ? (a.status === 'close' ? 0 : 1) - (b.status === 'close' ? 0 : 1) || itemAt(b, loc) - itemAt(a, loc)
      : sortBy === 'action' ? (needs(a) ? 0 : 1) - (needs(b) ? 0 : 1) || itemAt(b, loc) - itemAt(a, loc) : itemAt(b, loc) - itemAt(a, loc));
  const notChosen = here.filter(it => !it.chosen);
  const places = [...godowns.map(g => 'G:' + g), ...shops.map(x => 'S:' + x)];
  const locTotal = (l: string) => items.reduce((a, it) => a + itemAt(it, l), 0);
  const sizeTxt = (it: PlanItem) => sizeList(it).map(s => `${sz(s)}:${qtyAt(it.sizes[s], loc)}`).join('  ');
  const headers = loc === '' ? [tr('Item', 'Item'), ...places.map(locName), tr('மொத்தம்', 'Total'), tr('என்ன செய்வது (நிலை)', 'Plan (status)')]
    : [tr('Item', 'Item'), tr(`இங்குள்ள சைஸ் (${locName(loc)})`, `Sizes here (${locName(loc)})`), tr('இங்கே பீஸ்', 'Pcs here'), tr('என்ன செய்வது (நிலை)', 'Plan (status)'), tr('இப்போது செய்ய வேண்டியது', 'Do now')];
  const rows: Cell[][] = here.map(it => loc === '' ? [it.name, ...places.map(p => itemAt(it, p) || ''), it.total, ST[it.status].t()]
    : [it.name, sizeTxt(it), itemAt(it, loc), ST[it.status].t(), actionOf(it, loc)]);
  const btn = (l: string) => <button key={l || 'all'} type="button" onClick={() => setLoc(l)} style={{ ...styles.secondaryBtn, padding: '5px 10px', fontSize: 12, background: loc === l ? '#0f172a' : '#e2e8f0', color: loc === l ? 'white' : '#334155' }}>{locName(l)} ({pcs(locTotal(l))}){isShop(l) && asOn[l.slice(2)] ? <span style={{ fontSize: 10, opacity: 0.8 }}> • {dmy(asOn[l.slice(2)])}</span> : null}</button>;
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}><b style={{ fontSize: 12, color: '#475569', minWidth: 70 }}>{tr('🏬 கோடவுன்', '🏬 Godown')}</b>{godowns.map(g => btn('G:' + g))}{btn(GODOWN)}</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}><b style={{ fontSize: 12, color: '#475569', minWidth: 70 }}>{tr('🏪 ஷோரூம்', '🏪 Showroom')}</b>{shops.map(x => btn('S:' + x))}</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}><b style={{ fontSize: 12, color: '#475569', minWidth: 70 }}>{tr('🌐 மொத்தம்', '🌐 All')}</b>{btn('')}</div>
      {(() => { // one-glance summary of the chosen place
        const sum = (f: (it: PlanItem) => boolean) => here.filter(f).reduce((a, it) => a + itemAt(it, loc), 0);
        const gap = here.filter(it => { const k = actOf(it, loc).kind; return k === 'send' || k === 'cut'; }).length;
        const card = (t: string, v: string, c: string, bg: string) => <div style={{ background: bg, borderRadius: 10, padding: '10px 14px', minWidth: 150 }}><div style={{ fontSize: 12, color: c }}>{t}</div><div style={{ fontSize: 22, fontWeight: 800, color: c }}>{v}</div></div>;
        return <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
          {card(tr(`${locName(loc)} — மொத்தம்`, `${locName(loc)} — total`), `${pcs(sum(() => true))} ${tr('பீஸ்', 'pcs')}`, '#0f172a', '#f1f5f9')}
          {card(ST.run.t(), `${pcs(sum(it => it.status === 'run'))} ${tr('பீஸ்', 'pcs')}`, ST.run.c, ST.run.bg)}
          {card(ST.new.t(), `${pcs(sum(it => it.status === 'new'))} ${tr('பீஸ்', 'pcs')}`, ST.new.c, ST.new.bg)}
          {card(ST.close.t(), `${pcs(sum(it => it.status === 'close'))} ${tr('பீஸ்', 'pcs')}`, ST.close.c, ST.close.bg)}
          {card(isShop(loc) ? tr('அனுப்ப / வெட்ட வேண்டிய item', 'Items to send / cut') : tr('வெட்ட வேண்டிய item', 'Items to cut'), pcs(gap), '#b45309', '#fef3c7')}
          {card(tr('விற்பனை விலையில் மதிப்பு', 'Value at selling price'), `₹${money(here.reduce((a, it) => a + valueAt(it), 0))}`, '#334155', '#e2e8f0')}
        </div>;
      })()}
      {filters}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
        <select aria-label={tr('வரிசை', 'Sort')} value={sortBy} onChange={e => setSortBy(e.target.value as 'imp' | 'qty' | 'action' | 'close' | 'value')} style={{ ...styles.input, maxWidth: 240 }}>
          <option value="imp">{tr('வரிசை: முக்கியமானது முதலில் (₹ பாதிப்பு)', 'Sort: most important first (₹ impact)')}</option>
          <option value="qty">{tr('வரிசை: இங்கே அதிக பீஸ் முதலில்', 'Sort: most pieces here first')}</option>
          <option value="action">{tr('வரிசை: செய்ய வேண்டியவை முதலில்', 'Sort: action needed first')}</option>
          <option value="close">{tr('வரிசை: மூடுவது முதலில்', 'Sort: closing first')}</option>
          <option value="value">{tr('வரிசை: அதிக மதிப்பு முதலில்', 'Sort: highest value first')}</option>
        </select>
        <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={onlyAction} onChange={e => setOnlyAction(e.target.checked)} />{tr('செய்ய வேண்டியவை மட்டும்', 'Only items needing action')}</label>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
        <ShareBar doc={{ title: tr(`ஸ்டாக் திட்டம் — ${locName(loc)}`, `Stock Plan — ${locName(loc)}`), headers, rows }} />
        {notChosen.length > 0 && <button type="button" disabled={busy} onClick={() => { const by: Record<Status, string[]> = { run: [], new: [], close: [] }; notChosen.forEach(it => by[it.suggest].push(it.key)); void (async () => { for (const st of ['run', 'new', 'close'] as Status[]) await setStatus(by[st], st); })(); }} style={{ ...styles.secondaryBtn, background: '#ccfbf1', color: '#115e59' }}>{tr(`✅ பரிந்துரையை ஏற்று (${notChosen.length})`, `✅ Accept suggestions (${notChosen.length})`)}</button>}
        <span style={{ fontSize: 12, color: '#64748b' }}>{tr('நிலை ஒரு item-க்கு எல்லா இடத்திலும் ஒன்றே. நீங்கள் தேர்வு செய்யாதவற்றுக்கு ERP பரிந்துரை மங்கலாகக் காட்டப்படும்.', 'An item has one status everywhere. Items you have not set show the ERP suggestion (faded).')}</span>
      </div>
      <TableWrap minWidth={loc === '' ? 1100 : 900}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{headers.map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>{here.length === 0 ? <EmptyRow cols={headers.length} text={tr('இந்த இடத்தில் பொருந்தும் item இல்லை.', 'No matching items at this place.')} /> : here.slice(0, 400).map(it => (
          <tr key={it.key} style={{ borderBottom: '1px solid #e2e8f0', verticalAlign: 'top' }}>
            <td style={styles.td}><b>{it.name}</b><div style={{ fontSize: 11, color: '#64748b' }}>{KIND[it.kind]()}{it.kind === 'prod' && it.model !== it.name ? ` · ${it.model} · ${it.design}` : ''}</div></td>
            {loc === '' ? <>
              {places.map(p => { const n = itemAt(it, p); return <td key={p} style={{ ...styles.td, textAlign: 'right', color: n ? '#0f172a' : '#cbd5e1' }}>{n ? pcs(n) : '·'}</td>; })}
              <td style={{ ...styles.td, textAlign: 'right', fontWeight: 800 }}>{pcs(it.total)}</td>
            </> : <>
              <td style={{ ...styles.td, fontSize: 12 }}>{sizeList(it).filter(s => s !== NO_SIZE || qtyAt(it.sizes[s], loc) > 0).map(s => { const n = qtyAt(it.sizes[s], loc), all = sizeTotal(it.sizes[s]); return <span key={s} title={tr(`எல்லா இடத்திலும் ${all}`, `${all} everywhere`)} style={{ display: 'inline-block', marginRight: 8, color: n ? '#0f172a' : '#dc2626', fontWeight: n ? 400 : 700 }}>{sz(s)}:{n}</span>; })}</td>
              <td style={{ ...styles.td, textAlign: 'right', fontWeight: 800 }}>{pcs(itemAt(it, loc))}</td>
            </>}
            <td style={styles.td}><select aria-label={tr(`நிலை ${it.name}`, `Status ${it.name}`)} disabled={busy} value={it.status} onChange={e => void setStatus([it.key], e.target.value as Status)} style={{ ...styles.input, padding: '3px 6px', fontSize: 12, opacity: it.chosen ? 1 : 0.6, background: ST[it.status].bg, color: ST[it.status].c, fontWeight: 700 }}>{(['run', 'new', 'close'] as Status[]).map(x => <option key={x} value={x}>{ST[x].t()}</option>)}</select><div style={{ fontSize: 11, color: '#64748b', marginTop: 3, maxWidth: 220 }}>{it.chosen ? tr('✔ நீங்கள் தேர்ந்தது', '✔ set by you') : `${tr('ERP பரிந்துரை', 'ERP suggests')}: ${it.why}`}</div></td>
            {loc !== '' && (() => { const a = actOf(it, loc); return <td style={{ ...styles.td, fontSize: 13, fontWeight: a.kind === 'none' || a.kind === 'info' ? 400 : 700, color: a.kind === 'lot' ? '#991b1b' : a.kind === 'send' ? '#1d4ed8' : a.kind === 'cut' ? '#b45309' : '#64748b' }}>{a.text}</td>; })()}
          </tr>))}</tbody>
      </TableWrap>
      {here.length > 400 && <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>{tr('முதல் 400 காட்டப்படுகிறது — தேடல் / வடிகட்டி பயன்படுத்தவும்.', 'First 400 shown — use search / filters.')}</div>}
    </div>
  );
}

/* ───────────── ❓ One plain box on top of every page: what it shows, what you do ───────────── */
const GUIDE: Record<Tab, () => [string, string]> = {
  send: () => [tr('ஒவ்வொரு கோடவுன் / ஷோரூமிலிருந்தும் இன்று எங்கே, எந்த item, எந்தச் சைஸ், எத்தனை பீஸ் அனுப்ப வேண்டும்.', 'From each godown / showroom: where to send which item, size and how many pieces today.'),
    tr('இடத்தின் பெயரை அழுத்துங்கள் → Print / WhatsApp அழுத்தி அந்த இடத்தின் பொறுப்பாளருக்கு அனுப்புங்கள். அவர் டிக் செய்து அனுப்புவார்.', 'Press the place → Print / WhatsApp it to that place\u2019s in-charge. He ticks and sends.')],
  today: () => [tr('இன்று செய்ய வேண்டிய எல்லா வேலைகளும் ஒரே பக்கத்தில்: அனுப்புதல், Lot விற்பனை, வெட்டுதல், தரவுத் திருத்தம்.', 'All of today\u2019s jobs on one page: sending, lot sales, cutting, data fixes.'),
    tr('மேலிருந்து கீழாக ஒவ்வொன்றாகச் செய்யுங்கள். எண் 4 (தரவு) சரியானால்தான் மற்றவை துல்லியமாகும்.', 'Work top to bottom. The rest is only as right as section 4 (data).')],
  prod: () => [tr('எதை, எந்தச் சைஸில், எத்தனை வெட்ட வேண்டும்; அதற்கு எந்தத் துணி வாங்க வேண்டும்; கையிருப்புத் துணி; உற்பத்தியில் நின்றவை; ஆர்டர் எப்போது தயார்.', 'What to cut, which sizes, how many; the fabric to buy for it; fabric in stock; stuck batches; when orders are ready.'),
    tr('மேலே உள்ள பெட்டிகளில் ஒன்றை அழுத்துங்கள். வெட்டும் திட்டத்தை கட்டிங் பிரிவுக்கும், துணி / டிரிம்ஸ் பட்டியலை சப்ளையர் வாரியாக வாங்குபவருக்கும், பட்ஜெட்டை கணக்குக்கும் கொடுங்கள்.', 'Press one of the boxes. Give the cutting plan to the cutting section, the fabric / trims lists (supplier-wise) to the buyer, the budget to accounts.')],
  status: () => [tr('ஒவ்வொரு item-க்கும்: இதைத் தொடர்ந்து செய்வதா (🟢), புதியதா (🆕), மூடி Lot-ஆக விற்பதா (🔴). ERP பரிந்துரைக்கும் — நீங்கள் முடிவு செய்யுங்கள்.', 'For every item: keep making it (🟢), new (🆕), or close and sell as a lot (🔴). The ERP suggests — you decide.'),
    tr('மேலே இடத்தைத் தேர்ந்து, ஒவ்வொரு item-ன் "என்ன செய்வது" பெட்டியை மாற்றுங்கள், அல்லது "✅ பரிந்துரையை ஏற்று". இதுதான் மற்ற எல்லாப் பக்கங்களையும் தீர்மானிக்கும்.', 'Pick a place, change each item\u2019s plan box, or press "✅ Accept suggestions". This decides every other page.')],
  lot: () => [tr('மூடும் (🔴) item-களின் ஸ்டாக், சைஸ் வாரியாக, Lot விலையுடன் — மொத்த வியாபாரிக்குக் கொடுக்க.', 'The stock of closing (🔴) items, size-wise, with lot prices — to offer to a wholesale buyer.'),
    tr('இடப்பக்கம் item-களைத் தேர்ந்து → பட்டியலை PDF / WhatsApp-ல் வாடிக்கையாளருக்கு அனுப்புங்கள்.', 'Tick items on the left → send the list as PDF / WhatsApp to the buyer.')],
  refill: () => [tr('எல்லா இடமாற்றமும் ஒரே பட்டியலில் (எங்கிருந்து → எங்கே).', 'Every transfer in one list (from → to).'), tr('"எங்கிருந்து" / "எங்கே" தேர்ந்து வடிகட்டலாம். வழக்கமாக 📤 பக்கமே போதும்.', 'Filter by From / To. Usually the 📤 page is enough.')],
  sizes: () => [tr('எந்த item-ல் எந்தச் சைஸ் எங்குமே இல்லை / 2-க்குக் குறைவாக உள்ளது.', 'Which item has a size missing everywhere / fewer than 2.'), tr('🟢 item என்றால் வெட்ட / வாங்கத் திட்டமிடுங்கள்; 🔴 item என்றால் நிரப்ப வேண்டாம்.', '🟢 item: plan to cut / buy; 🔴 item: do not refill.')],
  age: () => [tr('நீண்ட நாளாக இருக்கும் ஸ்டாக், தள்ளுபடிப் பரிந்துரையுடன்.', 'Stock that has stayed long, with a markdown suggestion.'), tr('தள்ளுபடி கொடுக்கலாம், அல்லது 📋-ல் 🔴 மூடுவது என்று குறித்து Lot-ஆக விற்கலாம்.', 'Give the markdown, or mark it 🔴 Closing in 📋 and sell as a lot.')],
  new: () => [tr('புதிதாக வெட்டிய item-கள் எவ்வளவு வேகமாக வெளியே போகின்றன.', 'How fast newly cut items are going out.'), tr('✅ என்றால் மீண்டும் வெட்டுங்கள், 🔴 என்றால் நிறுத்துவதைப் பற்றி யோசியுங்கள்.', '✅: cut again; 🔴: think about stopping.')],
  mis: () => [tr('மாத நிர்வாக அறிக்கைகள் (MIS): உற்பத்தி vs இலக்கு, Sell-through, ABC, ஸ்டாக் வயது, ஷோரூம், துணி வீண், டெஸ்பாட்ச்.', 'Monthly management reports (MIS): production vs target, sell-through, ABC, stock age, showrooms, fabric waste, dispatch.'), tr('ஒவ்வொன்றையும் Print / PDF செய்து மாதக் கூட்டத்தில் பயன்படுத்துங்கள்.', 'Print / PDF each one for the monthly meeting.')]
};
function Guide({ tab }: { tab: Tab }) {
  const [what, todo] = GUIDE[tab]();
  return <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10, padding: '10px 14px', marginBottom: 12, fontSize: 14, lineHeight: 1.6 }}>
    <div>❓ <b>{tr('இந்தப் பக்கம்:', 'This page:')}</b> {what}</div>
    <div>👉 <b>{tr('நீங்கள் செய்ய வேண்டியது:', 'What you do:')}</b> {todo}</div>
  </div>;
}

/* ───────────── ⚙️ Rules the Admin can tune ───────────── */
function CfgPanel({ onSaved }: { onSaved: () => void }) {
  const [c, setC] = useState<PlanCfg>({ ...CFG });
  const [saving, setSaving] = useState(false);
  const numF = (k: keyof PlanCfg, label: string, hint: string, min: number, max: number) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, color: '#334155' }}><b>{label}</b>
      <input type="number" min={min} max={max} value={c[k] as number} onChange={e => setC({ ...c, [k]: Math.max(min, Math.min(max, Number(e.target.value) || 0)) })} style={{ ...styles.input, maxWidth: 140 }} />
      <span style={{ color: '#64748b' }}>{hint}</span></label>);
  const boolF = (k: keyof PlanCfg, label: string, hint: string) => (
    <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12, color: '#334155' }}><input type="checkbox" checked={c[k] as boolean} onChange={e => setC({ ...c, [k]: e.target.checked })} style={{ marginTop: 2 }} />
      <span><b>{label}</b><br /><span style={{ color: '#64748b' }}>{hint}</span></span></label>);
  const save = async () => { setSaving(true); try { await saveCfg(c); logAction('Stock Plan rules changed'); notify(tr('✅ விதிகள் சேமிக்கப்பட்டன.', '✅ Rules saved.')); onSaved(); } catch (e: any) { notify(errMsg(e), 'err'); } finally { setSaving(false); } };
  return (
    <div style={{ border: '2px solid #0f766e', borderRadius: 12, padding: 14, marginBottom: 14, background: '#f0fdfa' }}>
      <b style={{ color: '#0f766e' }}>{tr('⚙️ ஸ்டாக் திட்ட விதிகள்', '⚙️ Stock Plan rules')}</b>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14, marginTop: 10 }}>
        {numF('lotPct', tr('Lot விலை % (இயல்பு)', 'Lot price % (default)'), tr('தள்ளுபடி போடாத item-க்கு விற்பனை விலையில் எத்தனை % — ஒவ்வொரு item-க்கும் 📦 Lot பக்கத்தில் தனியாகப் போடலாம்', '% of the selling price for items without their own discount — set each item\u2019s in 📦 Lot'), 10, 100)}
        {numF('oldProd', tr('உற்பத்தி — பழையது (நாள்)', 'Own — old after (days)'), tr('இதற்கு மேல் பழைய ஸ்டாக்', 'older than this = old stock'), 15, 720)}
        {numF('oldTrade', tr('வாங்கியது — பழையது (நாள்)', 'Trading — old after (days)'), tr('இதற்கு மேல் பழைய ஸ்டாக்', 'older than this = old stock'), 15, 720)}
        {numF('maxSend', tr('ஒரு சைஸ் அதிகபட்சம் அனுப்ப', 'Max to send of one size'), tr('ஒரு ஷோரூமுக்கு ஒரு முறை', 'to one showroom at a time'), 1, 50)}
        {numF('donorKeep', tr('கொடுக்கும் ஷோரூம் வைத்துக்கொள்ள', 'Giving showroom keeps'), tr('ஒரு சைஸுக்கு குறைந்தது இத்தனை', 'at least this many of a size'), 0, 20)}
        {numF('coreShare', tr('முக்கிய சைஸ் %', 'Core sizes %'), tr('ஸ்டாக்கில் இத்தனை % உள்ள சைஸ்கள் முக்கியம்; மற்றவை ஓரச் சைஸ் — அவை இல்லாதது குறையல்ல', 'sizes holding this % of stock are core; the rest are fringe — missing them is not a gap'), 50, 100)}
        {numF('staleDays', tr('Busy upload பழையது (நாள்)', 'Busy upload old after (days)'), tr('இதற்கு மேல் பழைய ஷோரூமிலிருந்து இடமாற்றம் இல்லை', 'no transfers from a showroom older than this'), 1, 30)}
        {numF('r1Day', tr('டெஸ்பாட்ச் 1 — தேதி', 'Dispatch 1 — day'), tr('மாதத்தின் எந்தத் தேதி', 'day of the month'), 1, 28)}
        {numF('r1Pct', tr('டெஸ்பாட்ச் 1 — %', 'Dispatch 1 — %'), tr('மாதச் சரக்கில் எத்தனை %', '% of the month\u2019s goods'), 0, 100)}
        {numF('r2Day', tr('டெஸ்பாட்ச் 2 — தேதி', 'Dispatch 2 — day'), tr('மாதத்தின் எந்தத் தேதி', 'day of the month'), 1, 28)}
        {numF('r2Pct', tr('டெஸ்பாட்ச் 2 — %', 'Dispatch 2 — %'), tr('மாதச் சரக்கில் எத்தனை %', '% of the month\u2019s goods'), 0, 100)}
        {numF('r3Day', tr('டெஸ்பாட்ச் 3 — தேதி', 'Dispatch 3 — day'), tr('மாதத்தின் எந்தத் தேதி', 'day of the month'), 1, 31)}
        {numF('r3Pct', tr('டெஸ்பாட்ச் 3 — %', 'Dispatch 3 — %'), tr('மாதச் சரக்கில் எத்தனை %', '% of the month\u2019s goods'), 0, 100)}
        {numF('monthMin', tr('மாத உற்பத்தி — குறைந்தது (பீஸ்)', 'Monthly production — minimum (pcs)'), tr('ஒரு மாதத்தில் இதற்குக் குறையாமல் வெட்டு', 'cut at least this many a month'), 0, 200000)}
        {numF('monthMax', tr('மாத உற்பத்தி — அதிகபட்சம் (பீஸ்)', 'Monthly production — maximum (pcs)'), tr('இதற்கு மேல் வெட்ட வேண்டாம் (ஆர்டர் தவிர)', 'never more than this (except orders)'), 0, 200000)}
        {numF('clothDays', tr('⏰ துணி தயார் (டெஸ்பாட்ச்சுக்கு முன் நாள்)', '⏰ Cloth ready (days before dispatch)'), tr('இதற்குள் துணி கோடவுனில் இல்லையென்றால் எச்சரிக்கை', 'alert when the cloth is not in the godown by then'), 1, 60)}
        {numF('cutDays', tr('⏰ வெட்டிய பாகம் தயார் (முன் நாள்)', '⏰ Cut parts ready (days before)'), tr('இதற்குள் வெட்டவில்லை என்றால் எச்சரிக்கை', 'alert when not cut by then'), 1, 60)}
        {numF('prodLead', tr('கட்டிங் → Ready (நாள்)', 'Cutting → Ready (days)'), tr('டெஸ்பாட்ச் தேதிக்கு இத்தனை நாள் முன் வெட்ட வேண்டும்', 'cut this many days before a dispatch day'), 1, 60)}
        {numF('safetyPcs', tr('கோடவுன் பாதுகாப்பு இருப்பு', 'Godown safety stock'), tr('ஒவ்வொரு முக்கிய சைஸுக்கும் கோடவுனில் எப்போதும் இத்தனை', 'always this many of each core size in the godown'), 0, 500)}
        {numF('cutLot', tr('வெட்டும் கட்டு', 'Cutting bundle'), tr('வெட்டும் எண்ணிக்கை இதன் மடங்காக', 'cut quantities in multiples of this'), 1, 100)}
        {numF('minBatch', tr('குறைந்தபட்ச கட்டிங்', 'Minimum cutting'), tr('இதற்குக் குறைவான item காத்திருக்கும்', 'items needing fewer wait'), 0, 2000)}
        {numF('workDays', tr('மாதத்தில் வேலை நாள்', 'Working days a month'), tr('வெட்டும் / துணித் திட்டம் மாதம் 1, மாதம் 2 இதன்படி', 'month 1 / month 2 plans use this'), 15, 31)}
        {numF('leadDays', tr('துணி வர ஆகும் நாள்', 'Fabric delivery days'), tr('மாதம் 2 துணியை எப்போது ஆர்டர் செய்ய வேண்டும் என்று கணக்கிட', 'to work out when to order month 2 fabric'), 0, 60)}
        {numF('rollM', tr('துணி ரோல் (மீ)', 'Fabric roll (m)'), tr('இதன் மடங்காக வாங்க (0 = சரியான மீட்டர்)', 'buy in multiples of this (0 = exact meters)'), 0, 1000)}
        {numF('salesWindow', tr('விற்பனை வேகம் — கடந்த நாள்', 'Pace — last days'), tr('இத்தனை நாள் Packing Slip வெளியேற்றத்தை வைத்து வேகம்', 'pace from this many days of Packing Slips'), 7, 365)}
        {numF('minShopMove', tr('ஷோரூம் → ஷோரூம் குறைந்தபட்சம்', 'Showroom → showroom minimum'), tr('இதற்குக் குறைவான பீஸ் என்றால் அனுப்ப வேண்டாம் (கூரியர் செலவு)', 'fewer pieces than this are not sent (courier cost)'), 1, 200)}
        {numF('stuckDays', tr('உற்பத்தியில் நின்றது (நாள்)', 'Stuck in production (days)'), tr('இதற்கு மேல் ஒரே நிலையில் இருந்தால்', 'longer than this in one stage'), 1, 90)}
        {boolF('fifo', tr('பழைய ஸ்டாக் முதலில் (FIFO)', 'Old stock first (FIFO)'), tr('Stock Godown-2 (பழையது) முதலில் அனுப்பு, பிறகு Godown-1', 'send Stock Godown-2 (old) first, then Godown-1'))}
        {boolF('tradeShopMoves', tr('வாங்கிய (டிரேடிங்) item-களையும் ஷோரூம் → ஷோரூம் மாற்று', 'Move trading items showroom → showroom too'), tr('இல்லையென்றால் சொந்த உற்பத்தி item மட்டும் ஷோரூம்களுக்கு இடையே நகரும்', 'otherwise only own-production items move between showrooms'))}
        {boolF('joinSets', tr('உடைந்த சைஸ் செட்டை ஒரு ஷோரூமில் சேர்', 'Join broken size sets in one showroom'), tr('சிதறிய 1-2 பீஸை அதிகம் உள்ள ஷோரூமுக்கு — பல சிறு நகர்த்தல்', 'scattered 1-2 pcs to the showroom holding most — many tiny moves'))}
        {boolF('useOnline', tr('Online Stock-ஐயும் பயன்படுத்து', 'Use Online Stock too'), tr('ஷோரூம் இடமாற்றத்துக்கு Online Stock-லிருந்தும் எடு', 'take showroom transfers from Online Stock too'))}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button type="button" disabled={saving} onClick={() => void save()} style={styles.primaryBtn}>{saving ? '...' : tr('💾 சேமி', '💾 Save')}</button>
        <button type="button" onClick={() => setC({ ...DEFAULT_CFG })} style={styles.secondaryBtn}>{tr('இயல்பு மதிப்பு', 'Defaults')}</button>
      </div>
    </div>
  );
}

/* ───────────── 📤 Send list by place: one page for the in-charge of each godown / showroom ───────────── */
/** every movement that leaves a place: transfers, broken-set joins and closing leftovers back to the godown */
const allOut = (): (Move & { why: 'send' | 'join' | 'back' })[] => [...PLAN.moves.map(m => ({ ...m, why: 'send' as const })), ...PLAN.consol.map(m => ({ ...m, why: 'join' as const })), ...PLAN.back.map(m => ({ ...m, why: 'back' as const }))];
function senders() {
  const by = new Map<string, { place: string; pcs: number; to: Set<string> }>();
  allOut().forEach(m => { const x = by.get(m.from) || { place: m.from, pcs: 0, to: new Set<string>() }; x.pcs += m.qty; x.to.add(m.to); by.set(m.from, x); });
  return Array.from(by.values()).map(x => ({ place: x.place, pcs: x.pcs, to: x.to.size })).sort((a, b) => Number(!isGodownSrc(a.place)) - Number(!isGodownSrc(b.place)) || b.pcs - a.pcs);
}
function SendTab({ d, sender, setSender }: { d: PlanData; sender: string; setSender: (s: string) => void }) {
  const [view, setView] = useState<'out' | 'in'>('out');
  const list = senders();
  const receivers = Array.from(new Set(allOut().map(m => m.to))).map(p => ({ place: p, pcs: allOut().filter(m => m.to === p).reduce((t, m) => t + m.qty, 0) })).sort((a, b) => b.pcs - a.pcs);
  const places = view === 'out' ? list.map(x => ({ place: x.place, pcs: x.pcs })) : receivers;
  const cur = sender && places.some(p => p.place === sender) ? sender : places[0]?.place || '';
  const ms = allOut().filter(m => (view === 'out' ? m.from : m.to) === cur);
  // group: other place → item → sizes
  const groups = new Map<string, Map<string, (Move & { why: string })[]>>();
  ms.forEach(m => { const other = view === 'out' ? m.to : m.from; const g = groups.get(other) || new Map(); g.set(m.item, [...(g.get(m.item) || []), m]); groups.set(other, g); });
  const order = Array.from(groups.entries()).map(([p, g]) => ({ p, g, n: Array.from(g.values()).flat().reduce((t, m) => t + m.qty, 0) })).sort((a, b) => b.n - a.n);
  const total = ms.reduce((t, m) => t + m.qty, 0);
  const why = (w: string) => (w === 'join' ? tr(' (உடைந்த செட்)', ' (broken set)') : w === 'back' ? tr(' (Lot-க்கு)', ' (for lot)') : '');
  const rows: Cell[][] = []; const bold: number[] = [];
  order.forEach(o => {
    bold.push(rows.length); rows.push([`${view === 'out' ? '→' : '←'} ${o.p}`, '', `${o.n} ${tr('பீஸ்', 'pcs')}`, '']);
    Array.from(o.g.entries()).sort((a, b) => a[0].localeCompare(b[0])).forEach(([item, xs]) => rows.push([item + why(xs[0].why), xs.slice().sort((a, b) => sortSizes(a.size, b.size)).map(m => `${sz(m.size)} × ${m.qty}`).join('   '), xs.reduce((t, m) => t + m.qty, 0), '☐']));
  });
  const title = view === 'out' ? tr(`${cur} — அனுப்ப வேண்டியவை (${dmy(d.today)})`, `${cur} — to send (${dmy(d.today)})`) : tr(`${cur} — வர வேண்டியவை (${dmy(d.today)})`, `${cur} — to receive (${dmy(d.today)})`);
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        {(['out', 'in'] as const).map(v => <button key={v} type="button" onClick={() => setView(v)} style={{ ...styles.secondaryBtn, background: view === v ? '#1d4ed8' : '#e2e8f0', color: view === v ? 'white' : '#334155', fontWeight: 700 }}>{v === 'out' ? tr('📤 அனுப்புபவர் பார்வை', '📤 Sender view') : tr('📥 பெறுபவர் பார்வை', '📥 Receiver view')}</button>)}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {places.length === 0 ? <span style={{ color: '#64748b', fontSize: 13 }}>{tr('இன்று எங்கிருந்தும் அனுப்ப வேண்டியது இல்லை.', 'Nothing to send from anywhere today.')}</span> : places.map(p => (
          <button key={p.place} type="button" onClick={() => setSender(p.place)} style={{ ...styles.secondaryBtn, padding: '6px 12px', background: cur === p.place ? '#0f172a' : isGodownSrc(p.place) ? '#e0f2fe' : '#f1f5f9', color: cur === p.place ? 'white' : '#0f172a', fontWeight: 700 }}>{p.place} <span style={{ fontWeight: 400 }}>({pcs(p.pcs)})</span>{PLAN.stale.includes(p.place) ? ' ⚠️' : ''}</button>))}
      </div>
      {cur && <>
        <div style={{ background: '#0f172a', color: 'white', borderRadius: 12, padding: '14px 18px', marginBottom: 10, display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ fontSize: 22, fontWeight: 800 }}>{view === 'out' ? '📤' : '📥'} {cur}</div>
          <div style={{ fontSize: 15 }}>{view === 'out' ? tr(`${order.length} இடங்களுக்கு • மொத்தம் ${pcs(total)} பீஸ் அனுப்பவும்`, `to ${order.length} places • send ${pcs(total)} pcs in all`) : tr(`${order.length} இடங்களிலிருந்து • மொத்தம் ${pcs(total)} பீஸ் வரும்`, `from ${order.length} places • ${pcs(total)} pcs coming in all`)}</div>
          <div style={{ marginLeft: 'auto' }}><ShareBar doc={{ title, headers: [tr('Item', 'Item'), tr('சைஸ் × பீஸ்', 'Size × Pcs'), tr('மொத்தம்', 'Total'), tr('✓ அனுப்பியது', '✓ Sent')], rows, boldRows: bold, summary: tr(`${order.length} இடங்கள் • ${pcs(total)} பீஸ்`, `${order.length} places • ${pcs(total)} pcs`) }} /></div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 12 }}>
          {order.map(o => (
            <div key={o.p} style={{ border: '2px solid #1d4ed8', borderRadius: 12, overflow: 'hidden', breakInside: 'avoid' }}>
              <div style={{ background: '#dbeafe', padding: '8px 12px', display: 'flex', justifyContent: 'space-between', fontWeight: 800, color: '#1e3a8a', fontSize: 16 }}><span>{view === 'out' ? '→' : '←'} {o.p}</span><span>{pcs(o.n)} {tr('பீஸ்', 'pcs')}</span></div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <tbody>{Array.from(o.g.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([item, xs]) => (
                  <tr key={item} style={{ borderTop: '1px solid #e2e8f0' }}>
                    <td style={{ padding: '6px 10px', fontWeight: 700 }}>{item}{xs[0].why !== 'send' && <span style={{ fontSize: 11, color: '#86198f', fontWeight: 400 }}>{why(xs[0].why)}</span>}</td>
                    <td style={{ padding: '6px 10px' }}>{xs.slice().sort((a, b) => sortSizes(a.size, b.size)).map(m => <span key={m.size} style={{ display: 'inline-block', background: '#f1f5f9', borderRadius: 6, padding: '1px 7px', margin: '1px 3px', fontWeight: 700 }}>{sz(m.size)} × {m.qty}</span>)}</td>
                    <td style={{ padding: '6px 10px', textAlign: 'right', fontWeight: 800 }}>{xs.reduce((t, m) => t + m.qty, 0)}</td>
                  </tr>))}</tbody>
              </table>
            </div>))}
        </div>
        <div style={{ fontSize: 12, color: '#64748b', marginTop: 10 }}>{tr('Print / WhatsApp அழுத்தினால் இந்த இடத்தின் பொறுப்பாளருக்கான ஒரே பக்கம் — ஒவ்வொரு item-க்கும் "✓ அனுப்பியது" கட்டம் உண்டு. கோடவுனிலிருந்து அனுப்புவதை Packing Slip (Showroom Transfer) மூலம் பதிவு செய்யவும்; ஷோரூம் → ஷோரூம் மாற்றத்தை Busy-ல் பதிவு செய்யவும்.', 'Print / WhatsApp gives one page for this place\u2019s in-charge — every item has a "✓ Sent" box. Record godown sends with a Packing Slip (Showroom Transfer); showroom → showroom moves in Busy.')}</div>
      </>}
    </div>
  );
}

/* ───────────── 🎯 One page: what to do now (all the analysis, final actions only) ───────────── */
function TodayTab({ d, pp, go, openSender }: { d: PlanData; pp: ProdPlan | null; go: (t: Tab) => void; openSender: (place: string) => void }) {
  const TOP = 10;
  // 1) transfers, grouped FROM → TO (one pick list per sender)
  const pairs = new Map<string, Move[]>();
  PLAN.moves.forEach(m => { const k = `${m.from}→${m.to}`; pairs.set(k, [...(pairs.get(k) || []), m]); });
  const perPair = Array.from(pairs.entries()).map(([k, ms]) => ({ k, from: ms[0].from, to: ms[0].to, ms, pcs: ms.reduce((t, m) => t + m.qty, 0), value: ms.reduce((t, m) => t + m.qty * (m.price || 0), 0), shopToShop: !isGodownSrc(ms[0].from) }))
    .sort((a, b) => Number(a.shopToShop) - Number(b.shopToShop) || b.value - a.value);
  const backPcs = PLAN.back.reduce((t, m) => t + m.qty, 0), consolPcs = PLAN.consol.reduce((t, m) => t + m.qty, 0);
  // 2) lots
  const lots = d.items.map(it => ({ it, a: actOf(it, '') })).filter(x => x.a.kind === 'lot').sort((x, y) => y.a.value - x.a.value);
  // 3) cut — from the production plan: the next dispatch
  const R0 = pp?.month.rounds[0]; const nextCuts = pp ? pp.cuts.filter(c => c.rounds[0] > 0).sort((a, b) => b.rounds[0] - a.rounds[0]) : [];
  const cutNow = nextCuts.reduce((a, c) => a + c.rounds[0], 0);
  const asked = d.items.filter(it => it.status === 'close' && !it.chosen).length;
  // 4) data to fix (else the plan is wrong)
  const noPrice = d.items.reduce((t, it) => t + Object.values(it.sizes).filter(c => !c.price).reduce((a, c) => a + sizeTotal(c), 0), 0);
  const noSize = d.items.reduce((t, it) => t + (it.sizes[NO_SIZE] ? sizeTotal(it.sizes[NO_SIZE]) : 0), 0);
  const noName = d.items.filter(it => it.key.startsWith('M:') && it.godownPcs > 0);
  const sendPcs = PLAN.moves.reduce((t, m) => t + m.qty, 0), lotVal = lots.reduce((t, x) => t + x.a.value, 0);

  const rows: Cell[][] = []; const bold: number[] = [];
  const head = (t: string) => { bold.push(rows.length); rows.push([t, '', '']); };
  head(tr(`1. இடமாற்றம் (எங்கிருந்து → எங்கே) — ${pcs(sendPcs)} பீஸ்`, `1. Transfers (from → to) — ${pcs(sendPcs)} pcs`));
  perPair.forEach(x => rows.push([`${x.from} → ${x.to}`, x.ms.map(m => `${m.item} ${sz(m.size)}×${m.qty}`).join(', '), `${pcs(x.pcs)} ${tr('பீஸ்', 'pcs')}`]));
  if (consolPcs) { head(tr(`1ஆ. உடைந்த செட் ஒன்று சேர்க்க — ${pcs(consolPcs)} பீஸ்`, `1b. Join broken sets — ${pcs(consolPcs)} pcs`)); PLAN.consol.forEach(m => rows.push([`${m.from} → ${m.to}`, `${m.item} ${sz(m.size)}×${m.qty}`, m.qty])); }
  if (backPcs) { head(tr(`1அ. கோடவுனுக்குத் திரும்ப (மூடும் item மிச்சம்) — ${pcs(backPcs)} பீஸ்`, `1a. Back to godown (closing leftovers) — ${pcs(backPcs)} pcs`)); PLAN.back.forEach(m => rows.push([`${m.from} → ${m.to}`, `${m.item} ${sz(m.size)}×${m.qty}`, m.qty])); }
  head(tr(`2. Lot-ஆக விற்கவும் — ₹${money(lotVal)}`, `2. Sell as lots — ₹${money(lotVal)}`));
  lots.slice(0, TOP).forEach(x => rows.push([x.it.name, `${pcs(x.a.pcs)} ${tr('பீஸ்', 'pcs')}`, `₹${money(x.a.value)}`]));
  if (R0) { head(tr(`3. வெட்டவும் — ${dmy(R0.date)} டெஸ்பாட்ச்சுக்கு (${R0.late ? 'இன்றே' : `${dmy(R0.cutBy)}-க்குள்`}) — ${pcs(cutNow)} பீஸ்`, `3. Cut — for the ${dmy(R0.date)} dispatch (${R0.late ? 'today' : `by ${dmy(R0.cutBy)}`}) — ${pcs(cutNow)} pcs`)); nextCuts.slice(0, TOP).forEach(c => rows.push([c.it.name, c.lines.filter(l => l.r[0]).map(l => `${sz(l.size)}×${l.r[0]}`).join('  '), pcs(c.rounds[0])])); }
  head(tr('4. தரவைச் சரிசெய்யவும்', '4. Fix the data'));
  if (asked) rows.push([tr('மூடலாமா என்று ERP கேட்கும் item', 'Items the ERP asks to close'), tr('📦 Lot பக்கத்தில் ✅ / ❌', '✅ / ❌ in 📦 Lot'), pcs(asked)]);
  if (noPrice) rows.push([tr('விற்பனை விலை இல்லாத பீஸ்', 'Pieces without a selling price'), tr('Ready Stock → ✏️ Edit-ல் ரேட் போடவும் (Lot விலை கணக்கிட)', 'Enter the rate in Ready Stock → ✏️ Edit (for lot prices)'), pcs(noPrice)]);
  if (noSize) rows.push([tr('சைஸ் தெரியாத பீஸ் ("—")', 'Pieces with no size ("—")'), tr('Ready Stock → ✏️ Edit-ல் சைஸ் போடவும்', 'Enter the size in Ready Stock → ✏️ Edit'), pcs(noSize)]);
  if (noName.length) rows.push([tr('Local Name இல்லாத கோடவுன் item', 'Godown items without a Local Name'), noName.slice(0, 6).map(it => it.name).join(', '), pcs(noName.length)]);

  const box = (n: string, t: string, v: string, c: string, bg: string, to: Tab, sub = '') => <button type="button" onClick={() => go(to)} style={{ background: bg, border: 'none', borderRadius: 12, padding: '12px 16px', flex: '1 1 200px', textAlign: 'left', cursor: 'pointer' }}><div style={{ fontSize: 13, color: c, fontWeight: 700 }}>{n} {t}</div><div style={{ fontSize: 24, fontWeight: 800, color: c }}>{v}</div>{sub && <div style={{ fontSize: 12, color: c }}>{sub}</div>}<div style={{ fontSize: 11, color: '#64748b' }}>{tr('திறக்க அழுத்தவும் ›', 'Press to open ›')}</div></button>;
  const section = (n: string, title: string, c: string, body: ReactNode) => <div style={{ border: `2px solid ${c}`, borderRadius: 12, padding: 12, marginBottom: 12 }}><div style={{ fontWeight: 800, color: c, marginBottom: 6, fontSize: 15 }}>{n} {title}</div>{body}</div>;
  const line = (k: string, a: ReactNode, b: ReactNode) => <div key={k} style={{ display: 'flex', gap: 10, justifyContent: 'space-between', padding: '5px 0', borderTop: '1px dashed #e2e8f0', fontSize: 13 }}><span>{a}</span><b style={{ whiteSpace: 'nowrap' }}>{b}</b></div>;

  return (
    <div>
      {PLAN.stale.length > 0 && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '8px 12px', marginBottom: 10, fontSize: 13, color: '#991b1b' }}>⚠️ {tr(`இந்த ஷோரூம்களின் Busy ஸ்டாக் ${CFG.staleDays} நாளுக்கு மேல் பழையது — அவற்றிலிருந்து இடமாற்றம் பரிந்துரைக்கப்படவில்லை. இன்றைய Busy ஸ்டாக்கை upload செய்யவும்:`, `Busy stock of these showrooms is older than ${CFG.staleDays} days — no transfers are taken from them. Upload today\u2019s Busy stock:`)} <b>{PLAN.stale.map(x => `${x} (${dmy(d.asOn[x])})`).join(', ')}</b></div>}
      {pp && pp.alerts.length > 0 && <PrepAlerts alerts={pp.alerts} compact />}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        {box('1', tr('அனுப்ப', 'Send'), `${pcs(sendPcs)} ${tr('பீஸ்', 'pcs')}`, '#1d4ed8', '#dbeafe', 'send', tr(`${senders().length} இடத்திலிருந்து`, `from ${senders().length} places`))}
        {box('2', tr('Lot-ஆக விற்க', 'Sell as lots'), lots.length ? `₹${money(lotVal)}` : `${pcs(asked)} ${tr('முடிவு?', 'to decide')}`, '#991b1b', '#fee2e2', 'lot', lots.length ? tr(`${lots.length} item`, `${lots.length} items`) : tr('ERP கேட்கிறது — நீங்கள் முடிவு செய்யுங்கள்', 'the ERP asks — you decide'))}
        {box('3', tr('வெட்ட', 'Cut'), pp ? `${pcs(cutNow)} ${tr('பீஸ்', 'pcs')}` : '…', '#b45309', '#fef3c7', 'prod', R0 ? tr(`${dmy(R0.date)} டெஸ்பாட்ச் • ${R0.late ? 'இன்றே' : `${dmy(R0.cutBy)}-க்குள்`}`, `${dmy(R0.date)} dispatch • ${R0.late ? 'today' : `by ${dmy(R0.cutBy)}`}`) : '')}
        {box('4', tr('தரவுச் சரிசெய்தல்', 'Data to fix'), pcs([asked, noPrice, noSize, noName.length].filter(Boolean).length), '#334155', '#e2e8f0', 'today')}
      </div>
      <div style={{ marginBottom: 10 }}><ShareBar doc={{ title: tr(`இன்று செய்ய வேண்டியவை — ${dmy(d.today)}`, `To do today — ${dmy(d.today)}`), headers: [tr('என்ன', 'What'), tr('விவரம்', 'Details'), tr('அளவு', 'Qty / ₹')], rows, boldRows: bold }} /></div>
      {section('1.', tr('இடமாற்றம் — எங்கிருந்து எங்கே (முதலில் கோடவுன், இல்லையென்றால் அதிகம் உள்ள ஷோரூமிலிருந்து)', 'Transfers — from where to where (godown first, else from a showroom with surplus)'), '#1d4ed8',
        senders().length === 0 ? <div style={{ fontSize: 13, color: '#64748b' }}>{tr('இடமாற்றம் தேவையில்லை.', 'No transfers needed.')}</div> : <>
          <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>{tr('அனுப்ப வேண்டிய ஒவ்வொரு இடத்துக்கும் ஒரு பட்டியல் — பெயரை அழுத்தினால் அந்த இடத்தின் பொறுப்பாளருக்கான பட்டியல் திறக்கும்.', 'One list per place that has to send — press a name to open the list for that place\u2019s in-charge.')}</div>
          {senders().map(x => line('s' + x.place, <button type="button" onClick={() => openSender(x.place)} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: '#1d4ed8', fontWeight: 800, fontSize: 14, textDecoration: 'underline' }}>📤 {x.place}</button>, <span>{tr(`${x.to} இடங்களுக்கு`, `to ${x.to} places`)} • {pcs(x.pcs)} {tr('பீஸ்', 'pcs')}</span>))}
        </>)}
      {consolPcs > 0 && section('1ஆ.', tr('உடைந்த செட்டுகளை ஒன்று சேர்க்கவும் — ஒரு ஷோரூமில் 1-2 சைஸ் மட்டும் சிதறி உள்ள item-களை, அதே item அதிகம் உள்ள ஷோரூமுக்கு ஒரே பார்சலாக (சிறு பார்சல் கோடவுனுக்கு). பார்சலை அழுத்தினால் பட்டியல்.', 'Join broken sets — items with only 1-2 sizes scattered in a showroom, as one parcel to the showroom holding most of that item (small parcels to the godown). Press a parcel for its list.'), '#0f766e',
        Array.from(new Set(PLAN.consol.map(m => `${m.from}→${m.to}`))).map(k => { const ms = PLAN.consol.filter(m => `${m.from}→${m.to}` === k).sort((a, b) => a.item.localeCompare(b.item)); const n = ms.reduce((t, m) => t + m.qty, 0); return <details key={'c' + k} style={{ borderTop: '1px dashed #e2e8f0', padding: '5px 0' }}><summary style={{ cursor: 'pointer', fontSize: 14, display: 'flex', justifyContent: 'space-between', gap: 10 }}><span>📦 <b>{ms[0].from} → {ms[0].to}</b> <span style={{ color: '#64748b', fontSize: 12 }}>({tr(`${new Set(ms.map(m => m.item)).size} item`, `${new Set(ms.map(m => m.item)).size} items`)})</span></span><b>{pcs(n)} {tr('பீஸ்', 'pcs')}</b></summary><div style={{ margin: '6px 0 4px' }}><ShareBar doc={{ title: tr(`பார்சல்: ${ms[0].from} → ${ms[0].to}`, `Parcel: ${ms[0].from} → ${ms[0].to}`), headers: ['☐', tr('Item', 'Item'), tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs')], rows: ms.map(m => ['☐', m.item, sz(m.size), m.qty]), summary: tr(`மொத்தம் ${pcs(n)} பீஸ்`, `Total ${pcs(n)} pcs`) }} /></div><TableWrap minWidth={420}><tbody>{ms.map((m, i) => <tr key={i} style={{ borderBottom: '1px solid #f1f5f9' }}><td style={{ ...styles.td, padding: '3px 6px' }}>{m.item}</td><td style={{ ...styles.td, padding: '3px 6px', fontWeight: 700 }}>{sz(m.size)}</td><td style={{ ...styles.td, padding: '3px 6px', textAlign: 'right' }}>{m.qty}</td></tr>)}</tbody></TableWrap></details>; }))}
      {backPcs > 0 && section('1அ.', tr('கோடவுனுக்குத் திரும்பப் பெறவும் — மூடும் item-ன் சிதறிய மிச்சம் (சைஸுக்கு ≤ 2 பீஸ்), Lot ஆக்க', 'Take back to the godown — scattered leftovers of closing items (≤ 2 pcs a size), to make lots'), '#86198f',
        Array.from(new Set(PLAN.back.map(m => m.from))).map(sh => { const ms = PLAN.back.filter(m => m.from === sh); return line('b' + sh, <><b>{sh} → {tr('கோடவுன்', 'Godown')}</b> — {ms.slice(0, 6).map(m => `${m.item} ${sz(m.size)}×${m.qty}`).join(' • ')}{ms.length > 6 ? ` … +${ms.length - 6}` : ''}</>, `${pcs(ms.reduce((t, m) => t + m.qty, 0))} ${tr('பீஸ்', 'pcs')}`); }))}
      {section('2.', tr(`Lot-ஆக விற்கவும் — மூடும் item, மதிப்பு அதிகம் முதலில் (முதல் ${TOP})`, `Sell as lots — closing items, highest value first (top ${TOP})`), '#991b1b',
        lots.length === 0 ? <div style={{ fontSize: 13, color: '#64748b' }}>{tr('மூடும் item இல்லை — 📋 நிலை டேபில் குறிக்கவும்.', 'No closing items — mark them in 📋 Status.')}</div> : lots.slice(0, TOP).map(x => line(x.it.key, <><b>{x.it.name}</b> · {pcs(x.a.pcs)} {tr('பீஸ்', 'pcs')}</>, `₹${money(x.a.value)}`)))}
      {section('3.', R0 ? tr(`வெட்டவும் — ${dmy(R0.date)} டெஸ்பாட்ச்சுக்கு (${R0.pct}%), ${R0.late ? 'இன்றே' : `${dmy(R0.cutBy)}-க்குள்`} — அதிகம் முதலில் (முதல் ${TOP})`, `Cut — for the ${dmy(R0.date)} dispatch (${R0.pct}%), ${R0.late ? 'today' : `by ${dmy(R0.cutBy)}`} — biggest first (top ${TOP})`) : tr('வெட்டவும்', 'Cut'), '#b45309',
        !pp ? <Loading /> : nextCuts.length === 0 ? <div style={{ fontSize: 13, color: '#64748b' }}>{tr('வெட்ட வேண்டியது இல்லை.', 'Nothing to cut.')}</div> : <>{nextCuts.slice(0, TOP).map(c => line(c.it.key, <><b>{c.it.name}</b>{c.urgent ? ' ⚡' : ''} — {c.lines.filter(l => l.r[0]).map(l => `${sz(l.size)}×${l.r[0]}`).join('  ')}</>, `${pcs(c.rounds[0])} ${tr('பீஸ்', 'pcs')}`))}<button type="button" onClick={() => go('prod')} style={{ ...styles.secondaryBtn, marginTop: 6, fontSize: 12 }}>{tr('முழு உற்பத்தித் திட்டம் ›', 'Full production plan ›')}</button></>)}
      {section('4.', tr('தரவைச் சரிசெய்யவும் — இல்லையென்றால் மேலே உள்ள திட்டம் தவறாகும்', 'Fix the data — otherwise the plan above goes wrong'), '#334155', <>
        {asked > 0 && line('u', <button type="button" onClick={() => go('lot')} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: '#1d4ed8', textDecoration: 'underline', fontSize: 13 }}>{tr(`${pcs(asked)} item-ஐ மூடலாமா என்று ERP கேட்கிறது → 📦 Lot பக்கத்தில் ✅ / ❌`, `The ERP asks whether to close ${pcs(asked)} items → ✅ / ❌ in 📦 Lot`)}</button>, pcs(asked))}
        {noPrice > 0 && line('p', tr('விற்பனை விலை இல்லாத பீஸ் → Ready Stock → ✏️ Edit-ல் ரேட்', 'Pieces without a selling price → rate in Ready Stock → ✏️ Edit'), pcs(noPrice))}
        {noSize > 0 && line('s', tr('சைஸ் தெரியாத ("—") பீஸ் → Ready Stock → ✏️ Edit-ல் சைஸ்', 'Pieces with no size ("—") → size in Ready Stock → ✏️ Edit'), pcs(noSize))}
        {noName.length > 0 && line('n', <>{tr('Local Name இல்லாத கோடவுன் item → Ready Stock-ல் ✏️', 'Godown items without a Local Name → ✏️ in Ready Stock')}: {noName.slice(0, 6).map(it => it.name).join(', ')}{noName.length > 6 ? ' …' : ''}</>, pcs(noName.length))}
      </>)}
      <div style={{ fontSize: 12, color: '#64748b' }}>{tr('அனுப்ப வேண்டிய எண்ணிக்கை = அந்த ஷோரூமில் அதே item-ன் மற்ற சைஸ்களின் வழக்கமான அளவு (கோடவுனில் உள்ளதைத் தாண்டாது). விற்பனைத் தரவு சேரச் சேர இந்தப் பக்கம் விற்பனையை வைத்தும் முன்னுரிமை கொடுக்கும்.', 'Qty to send = the showroom’s usual qty of the item’s other sizes (never more than the godown holds). As sales data builds up, this page will also rank by sales.')}</div>
    </div>
  );
}

/* ───────────── 📦 Lot maker ───────────── */
/** Lot sale is the Admin's decision: only items the Admin confirmed 🔴 are listed; the discount % is fixed by the Admin per item */
function LotTab({ items, sel, setSel, withShops, setWithShops, busy, setStatus }: { items: PlanItem[]; sel: Set<string>; setSel: (s: Set<string>) => void; withShops: boolean; setWithShops: (b: boolean) => void; busy: boolean; setStatus: (k: string[], s: Status) => Promise<void> }) {
  const closing = items.filter(it => it.status === 'close' && it.chosen);
  const asked = items.filter(it => it.status === 'close' && !it.chosen);
  const [q, setQ] = useState(''); const [showAsk, setShowAsk] = useState(false);
  const [disc, setDisc] = useState<Record<string, string>>({}); const [all, setAll] = useState(''); const [, bump] = useState(0);
  const match = (it: PlanItem) => !q.trim() || it.name.toLowerCase().includes(q.trim().toLowerCase());
  const pick = closing.filter(match);
  const chosen = closing.filter(it => sel.has(it.key));
  const lines: { it: PlanItem; size: string; qty: number; price: number; lot: number }[] = [];
  chosen.forEach(it => sizeList(it).forEach(s => { const c = it.sizes[s]; const qty = godownTotal(c) + (withShops ? shopTotal(c) : 0); if (qty > 0) lines.push({ it, size: s, qty, price: c.price, lot: c.price ? lotPrice(c.price, it.key) : 0 }); }));
  const totQ = lines.reduce((a, l) => a + l.qty, 0), totV = lines.reduce((a, l) => a + l.qty * l.lot, 0), noPrice = lines.filter(l => !l.price).reduce((a, l) => a + l.qty, 0);
  const rows: Cell[][] = []; const bold: number[] = [];
  chosen.forEach(it => {
    const ls = lines.filter(l => l.it === it); if (!ls.length) return;
    ls.forEach(l => rows.push([it.name, sz(l.size), l.qty, l.price ? money(l.price) : '-', `${discOf(it.key)}%`, l.lot ? money(l.lot) : '-', l.lot ? money(l.qty * l.lot) : '-']));
    bold.push(rows.length); rows.push([`${it.name} — ${tr('மொத்தம்', 'Total')}`, '', ls.reduce((a, l) => a + l.qty, 0), '', '', '', money(ls.reduce((a, l) => a + l.qty * l.lot, 0))]);
  });
  const toggle = (k: string) => { const n = new Set(sel); if (n.has(k)) n.delete(k); else n.add(k); setSel(n); };
  const saveDisc = async (entries: Record<string, number | null>) => { try { await saveLotDisc(entries); setDisc({}); bump(x => x + 1); notify(tr('தள்ளுபடி சேமிக்கப்பட்டது', 'Discount saved'), 'ok'); } catch (e: any) { notify(errMsg(e), 'err'); } };
  const H = [tr('Item', 'Item'), tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs'), tr('விற்பனை விலை', 'Selling price'), tr('தள்ளுபடி', 'Discount'), tr('Lot விலை', 'Lot price'), tr('தொகை', 'Amount')];
  return (
    <div>
      {asked.length > 0 && <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, padding: '8px 12px', marginBottom: 10 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>🤔 <b>{tr(`ERP பரிந்துரை: ${asked.length} item-ஐ மூடலாமா? — முடிவு உங்களுடையது`, `ERP suggests closing ${asked.length} items — your decision`)}</b><button type="button" onClick={() => setShowAsk(!showAsk)} style={{ ...styles.secondaryBtn, padding: '3px 10px', fontSize: 12 }}>{showAsk ? tr('மறை', 'Hide') : tr('பார்', 'Show')}</button></div>
        {showAsk && <div style={{ maxHeight: 300, overflow: 'auto', marginTop: 6 }}>{asked.filter(match).map(it => (
          <div key={it.key} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', borderBottom: '1px solid #fde68a', fontSize: 13, flexWrap: 'wrap' }}>
            <span style={{ flex: '1 1 260px' }}><b>{it.name}</b> <span style={{ color: '#64748b', fontSize: 11 }}>{pcs(it.total)} {tr('பீஸ்', 'pcs')} • {it.why}</span></span>
            <button type="button" disabled={busy} onClick={() => void setStatus([it.key], 'close')} style={{ ...styles.secondaryBtn, padding: '3px 10px', fontSize: 12, color: '#991b1b', fontWeight: 700 }}>{tr('✅ Lot-க்கு', '✅ To lot')}</button>
            <button type="button" disabled={busy} onClick={() => void setStatus([it.key], 'run')} style={{ ...styles.secondaryBtn, padding: '3px 10px', fontSize: 12, color: '#166534', fontWeight: 700 }}>{tr('❌ வேண்டாம் — தொடரும்', '❌ No — keep running')}</button>
          </div>))}</div>}
      </div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 1fr) 2fr', gap: 14, alignItems: 'start' }}>
        <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 10 }}>
          <b>{tr(`நீங்கள் Lot-க்கு உறுதி செய்தவை (${closing.length})`, `Confirmed for lot by you (${closing.length})`)}</b>
          <div style={{ fontSize: 11, color: '#64748b', margin: '2px 0 6px' }}>{tr(`தள்ளுபடி % ஒவ்வொரு item-க்கும் நீங்களே போடுங்கள் (போடாதவற்றுக்கு ${100 - LOT_PCT}%). Enter அழுத்தினால் சேமிக்கும்.`, `Set the discount % per item (unset = ${100 - LOT_PCT}%). Press Enter to save.`)}</div>
          <input aria-label={tr('Lot தேடல்', 'Lot search')} placeholder={tr('🔍 தேடு', '🔍 Search')} value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, marginBottom: 6 }} />
          <div style={{ display: 'flex', gap: 6, marginBottom: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" onClick={() => setSel(new Set([...sel, ...pick.map(it => it.key)]))} style={{ ...styles.secondaryBtn, padding: '3px 8px', fontSize: 12 }}>{tr('எல்லாம் தேர்வு', 'Select all')}</button>
            <button type="button" onClick={() => setSel(new Set())} style={{ ...styles.secondaryBtn, padding: '3px 8px', fontSize: 12 }}>{tr('அழி', 'Clear')}</button>
            <input aria-label={tr('தேர்ந்தவற்றுக்கு தள்ளுபடி %', 'Discount % for the selected')} inputMode="decimal" placeholder="%" value={all} onChange={e => setAll(e.target.value)} style={{ ...styles.input, width: 56, padding: '3px 6px' }} />
            <button type="button" disabled={!chosen.length || all.trim() === ''} onClick={() => void saveDisc(Object.fromEntries(chosen.map(it => [it.key, Number(all)])))} style={{ ...styles.secondaryBtn, padding: '3px 8px', fontSize: 12 }}>{tr('தேர்ந்தவற்றுக்கு இந்த %', 'This % for the selected')}</button>
          </div>
          <div style={{ maxHeight: 460, overflow: 'auto' }}>{pick.map(it => (
            <div key={it.key} style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '4px 2px', borderBottom: '1px solid #f1f5f9', fontSize: 13 }}>
              <input type="checkbox" aria-label={it.name} checked={sel.has(it.key)} onChange={() => toggle(it.key)} />
              <span style={{ flex: 1, cursor: 'pointer' }} onClick={() => toggle(it.key)}>{it.name} <span style={{ fontSize: 11, color: '#64748b' }}>{KIND[it.kind]()} • {pcs(it.godownPcs + (withShops ? it.shopPcs : 0))}</span></span>
              <input aria-label={tr(`தள்ளுபடி % ${it.name}`, `Discount % ${it.name}`)} inputMode="decimal" value={disc[it.key] ?? String(discOf(it.key))} onChange={e => setDisc({ ...disc, [it.key]: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') void saveDisc({ [it.key]: disc[it.key] === undefined || disc[it.key].trim() === '' ? null : Number(disc[it.key]) }); }} onBlur={() => { if (disc[it.key] !== undefined) void saveDisc({ [it.key]: disc[it.key].trim() === '' ? null : Number(disc[it.key]) }); }} style={{ ...styles.input, width: 52, padding: '2px 6px', textAlign: 'right', background: LOT_DISC[it.key] !== undefined ? '#fef3c7' : undefined }} />%
              <button type="button" disabled={busy} title={tr('Lot-லிருந்து நீக்கி மீண்டும் தொடரும் item ஆக்கு', 'Take it out of lots — keep running')} onClick={() => void setStatus([it.key], 'run')} style={{ ...styles.secondaryBtn, padding: '1px 6px', fontSize: 11 }}>↩</button>
            </div>))}
            {pick.length === 0 && <div style={{ fontSize: 12, color: '#64748b', padding: 8 }}>{tr('இன்னும் எந்த item-ஐயும் Lot-க்கு உறுதி செய்யவில்லை. மேலே உள்ள ERP பரிந்துரையில் "✅ Lot-க்கு" அழுத்துங்கள், அல்லது 📋 பக்கத்தில் 🔴 என்று மாற்றுங்கள்.', 'Nothing confirmed for lots yet. Press "✅ To lot" in the ERP suggestion above, or set 🔴 in 📋.')}</div>}
          </div>
        </div>
        <div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
            <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={withShops} onChange={e => setWithShops(e.target.checked)} />{tr('ஷோரூம் ஸ்டாக்கையும் சேர்', 'Include showroom stock')}</label>
            {rows.length > 0 && <ShareBar doc={{ title: tr('Lot விற்பனைப் பட்டியல்', 'Lot sale list'), headers: H, rows, boldRows: bold, summary: tr(`மொத்தம் ${pcs(totQ)} பீஸ் • Lot மதிப்பு ₹${money(totV)}`, `Total ${pcs(totQ)} pcs • Lot value ₹${money(totV)}`), footer: [tr(`மொத்தம் ${pcs(totQ)} பீஸ் • Lot மதிப்பு ₹${money(totV)}`, `Total ${pcs(totQ)} pcs • Lot value ₹${money(totV)}`)] }} />}
          </div>
          {chosen.length === 0 ? <div style={{ padding: 20, border: '1px dashed #cbd5e1', borderRadius: 10, color: '#64748b', fontSize: 13 }}>{tr('இடப்பக்கம் item-களைத் தேர்வு செய்யுங்கள் — சைஸ் வாரி Lot பட்டியல், நீங்கள் போட்ட தள்ளுபடியுடன் இங்கே வரும்.', 'Choose items on the left — the size-wise lot list with your discount appears here.')}</div> : (
            <>
              <div style={{ background: '#fef3c7', borderRadius: 8, padding: '8px 12px', marginBottom: 8, fontSize: 14 }}><b>{tr(`${chosen.length} item • ${pcs(totQ)} பீஸ் • Lot மதிப்பு ₹${money(totV)}`, `${chosen.length} items • ${pcs(totQ)} pcs • Lot value ₹${money(totV)}`)}</b>{noPrice > 0 && <span style={{ color: '#b91c1c', marginLeft: 10, fontSize: 12 }}>{tr(`⚠ ${noPrice} பீஸுக்கு விற்பனை விலை இல்லை`, `⚠ ${noPrice} pcs have no selling price`)}</span>}</div>
              <TableWrap minWidth={680}>
                <thead><tr style={{ background: '#78350f', color: 'white' }}>{H.map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
                <tbody>{rows.map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0', fontWeight: bold.includes(i) ? 800 : 400, background: bold.includes(i) ? '#fef3c7' : undefined }}>{r.map((c, j) => <td key={j} style={{ ...styles.td, textAlign: j >= 2 ? 'right' : 'left' }}>{c}</td>)}</tr>)}</tbody>
              </TableWrap>
            </>)}
        </div>
      </div>
    </div>
  );
}

/* ───────────── 🧩 Size gaps ───────────── */
function SizesTab({ items, filters }: { items: PlanItem[]; filters: ReactNode }) {
  const gaps = items.map(it => ({ it, miss: sizeList(it).filter(s => s !== NO_SIZE && sizeTotal(it.sizes[s]) === 0), have: sizeList(it).filter(s => s !== NO_SIZE && sizeTotal(it.sizes[s]) > 0) }))
    .map(g => ({ ...g, low: g.have.filter(s => sizeTotal(g.it.sizes[s]) <= 2) }))
    .filter(g => g.miss.length > 0 || g.low.length > 0);
  const action = (it: PlanItem) => it.status === 'close' ? tr('நிரப்ப வேண்டாம் — Lot-ல் சேர்க்கவும்', 'Do not refill — add to a Lot') : it.kind === 'prod' ? tr('இந்தச் சைஸ்களை வெட்டவும்', 'Cut these sizes') : tr('இந்தச் சைஸ்களை மீண்டும் வாங்கவும்', 'Buy these sizes again');
  const rows: Cell[][] = gaps.map(g => [g.it.name, KIND[g.it.kind](), ST[g.it.status].t(), g.miss.map(sz).join(', ') || '-', g.low.map(s => `${sz(s)}:${sizeTotal(g.it.sizes[s])}`).join(', ') || '-', action(g.it)]);
  return (
    <div>
      {filters}
      <div style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>{tr('"இல்லை" = அந்த item-க்குத் தெரிந்த சைஸ், ஆனால் கோடவுனிலும் ஷோரூமிலும் 0. "குறைவு" = 2 அல்லது குறைவு.', '"Missing" = a size known for the item, but 0 in godown and showrooms. "Low" = 2 or fewer.')}</div>
      <ShareBar doc={{ title: tr('இல்லாத / குறைவான சைஸ்', 'Missing / low sizes'), headers: [tr('Item', 'Item'), tr('வகை', 'Kind'), tr('நிலை', 'Status'), tr('இல்லை', 'Missing'), tr('குறைவு', 'Low'), tr('செய்ய வேண்டியது', 'Action')], rows }} />
      <TableWrap minWidth={820}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('Item', 'Item'), tr('வகை', 'Kind'), tr('நிலை', 'Status'), tr('இல்லை', 'Missing'), tr('குறைவு', 'Low'), tr('செய்ய வேண்டியது', 'Action')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>{gaps.length === 0 ? <EmptyRow cols={6} text={tr('✅ சைஸ் இடைவெளி இல்லை.', '✅ No size gaps.')} /> : gaps.slice(0, 400).map(g => (
          <tr key={g.it.key} style={{ borderBottom: '1px solid #e2e8f0' }}>
            <td style={styles.td}><b>{g.it.name}</b></td><td style={styles.td}>{KIND[g.it.kind]()}</td><td style={styles.td}>{badge(g.it.status)}</td>
            <td style={{ ...styles.td, color: '#dc2626', fontWeight: 700 }}>{g.miss.map(sz).join(', ') || '-'}</td>
            <td style={{ ...styles.td, color: '#b45309' }}>{g.low.map(s => `${sz(s)}:${sizeTotal(g.it.sizes[s])}`).join(', ') || '-'}</td>
            <td style={{ ...styles.td, fontSize: 12, fontWeight: 600, color: g.it.status === 'close' ? '#991b1b' : '#166534' }}>{action(g.it)}</td>
          </tr>))}</tbody>
      </TableWrap>
    </div>
  );
}

/* ───────────── ⏳ Stock age ───────────── */
const BUCKETS: { k: string; t: () => string; lo: number; hi: number }[] = [
  { k: 'a', t: () => tr('0–30 நாள்', '0–30 days'), lo: 0, hi: 30 }, { k: 'b', t: () => tr('31–90 நாள்', '31–90 days'), lo: 31, hi: 90 },
  { k: 'c', t: () => tr('91–150 நாள்', '91–150 days'), lo: 91, hi: 150 }, { k: 'd', t: () => tr('151–240 நாள்', '151–240 days'), lo: 151, hi: 240 },
  { k: 'e', t: () => tr('240+ நாள்', '240+ days'), lo: 241, hi: 1e9 }
];
function AgeTab({ items, filters }: { items: PlanItem[]; filters: ReactNode }) {
  const tot = (kind: Kind, f: (age: number | null, it: PlanItem) => boolean) => items.filter(it => it.kind === kind).reduce((a, it) => a + it.parts.filter(p => f(p.age, it)).reduce((x, p) => x + p.pcs, 0), 0);
  const unknown = (kind: Kind) => tot(kind, a => a === null);
  // old list: production → opening stock (age unknown) or older than 90 days; trading → older than 150 days
  const old = items.map(it => {
    const known = it.parts.filter(p => p.age !== null);
    const maxAge = known.length ? Math.max(...known.map(p => p.age!)) : null;
    const oldPcs = it.parts.filter(p => (p.age !== null && p.age > OLD_DAYS[it.kind]) || (p.age === null && it.kind === 'prod' && it.opening)).reduce((a, p) => a + p.pcs, 0);
    return { it, maxAge, oldPcs };
  }).filter(o => o.oldPcs > 0).sort((a, b) => b.oldPcs - a.oldPcs);
  const avgPrice = (it: PlanItem) => { const c = Object.values(it.sizes).filter(c => c.price > 0); return c.length ? c.reduce((a, x) => a + x.price, 0) / c.length : 0; };
  const md = (o: { it: PlanItem; maxAge: number | null }) => (o.maxAge === null ? (o.it.status === 'close' ? LOT_PCT : 15) : markdownFor(o.maxAge, o.it.kind));
  const rows: Cell[][] = old.map(o => [o.it.name, KIND[o.it.kind](), ST[o.it.status].t(), o.oldPcs, o.maxAge === null ? tr('தொடக்க ஸ்டாக்', 'Opening stock') : `${o.maxAge}`, `${md(o)}%`]);
  return (
    <div>
      {filters}
      <TableWrap minWidth={720}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('வகை', 'Kind'), ...BUCKETS.map(b => b.t()), tr('வயது தெரியாது', 'Age unknown')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>{(['prod', 'trade'] as Kind[]).map(k => (
          <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}>
            <td style={styles.td}><b>{KIND[k]()}</b></td>
            {BUCKETS.map(b => { const n = tot(k, a => a !== null && a >= b.lo && a <= b.hi); return <td key={b.k} style={{ ...styles.td, textAlign: 'right', color: b.lo > OLD_DAYS[k] && n ? '#b91c1c' : undefined, fontWeight: b.lo > OLD_DAYS[k] && n ? 700 : 400 }}>{pcs(n)}</td>; })}
            <td style={{ ...styles.td, textAlign: 'right', color: '#64748b' }}>{pcs(unknown(k))}</td>
          </tr>))}</tbody>
      </TableWrap>
      <div style={{ fontSize: 12, color: '#64748b', margin: '6px 0 12px' }}>{tr('"வயது தெரியாது" = ERP-க்கு முன்பிருந்து உள்ள ஸ்டாக் (தொடக்க இருப்பு / ஷோரூம்). ஷோரூம் item-களின் வயது இன்றிலிருந்து கணக்கிடப்படும்.', '"Age unknown" = stock from before the ERP (opening / showroom). Showroom items are aged from today on.')}</div>
      <b style={{ color: '#991b1b' }}>{tr(`பழைய ஸ்டாக் — தள்ளுபடிப் பரிந்துரை (${old.length})`, `Old stock — markdown suggestion (${old.length})`)}</b>
      <div style={{ fontSize: 12, color: '#64748b', margin: '2px 0 6px' }}>{tr(`எல்லை தாண்டியதும் 15%, +60 நாள் 30%, அதற்கு மேல் ${LOT_PCT}% (Lot). ${LOT_PCT}%-க்குக் கீழே எப்போதும் இல்லை.`, `Past the limit 15%, +60 days 30%, beyond that ${LOT_PCT}% (Lot). Never below ${LOT_PCT}%.`)}</div>
      <ShareBar doc={{ title: tr('பழைய ஸ்டாக் — தள்ளுபடிப் பரிந்துரை', 'Old stock — markdown suggestion'), headers: [tr('Item', 'Item'), tr('வகை', 'Kind'), tr('நிலை', 'Status'), tr('பழைய பீஸ்', 'Old pcs'), tr('வயது (நாள்)', 'Age (days)'), tr('தள்ளுபடி', 'Markdown')], rows }} />
      <TableWrap minWidth={760}>
        <thead><tr style={{ background: '#7f1d1d', color: 'white' }}>{[tr('Item', 'Item'), tr('வகை', 'Kind'), tr('நிலை', 'Status'), tr('பழைய பீஸ்', 'Old pcs'), tr('வயது (நாள்)', 'Age (days)'), tr('தள்ளுபடி', 'Markdown'), tr('சராசரி விலை → புதிய விலை', 'Avg price → new price')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>{old.length === 0 ? <EmptyRow cols={7} text={tr('பழைய ஸ்டாக் இல்லை.', 'No old stock.')} /> : old.slice(0, 300).map(o => { const p = avgPrice(o.it), m = md(o); return (
          <tr key={o.it.key} style={{ borderBottom: '1px solid #e2e8f0' }}>
            <td style={styles.td}><b>{o.it.name}</b></td><td style={styles.td}>{KIND[o.it.kind]()}</td><td style={styles.td}>{badge(o.it.status)}</td>
            <td style={{ ...styles.td, textAlign: 'right', fontWeight: 700 }}>{pcs(o.oldPcs)}</td>
            <td style={{ ...styles.td, textAlign: 'right' }}>{o.maxAge === null ? tr('தொடக்க ஸ்டாக்', 'Opening stock') : o.maxAge}</td>
            <td style={{ ...styles.td, textAlign: 'right', color: '#b91c1c', fontWeight: 700 }}>{m}%</td>
            <td style={{ ...styles.td, textAlign: 'right' }}>{p ? `₹${money(p)} → ₹${money(p * (100 - m) / 100)}` : '-'}</td>
          </tr>); })}</tbody>
      </TableWrap>
    </div>
  );
}

/* ───────────── 🏪 Showroom refill ───────────── */
function RefillTab({ shops, asOn }: { items: PlanItem[]; shops: string[]; asOn: Record<string, string> }) {
  const [to, setTo] = useState(''); const [from, setFrom] = useState('');
  const lines = PLAN.moves.filter(m => (!to || m.to === to) && (!from || m.from === from)).sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.item.localeCompare(b.item));
  const rows: Cell[][] = lines.map(m => [m.from, m.to, m.item, sz(m.size), m.qty]);
  const froms = Array.from(new Set(PLAN.moves.map(m => m.from)));
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
        <select aria-label={tr('எங்கிருந்து', 'From')} value={from} onChange={e => setFrom(e.target.value)} style={{ ...styles.input, maxWidth: 220 }}><option value="">{tr('எங்கிருந்து: எல்லாம்', 'From: all')}</option>{froms.map(f => <option key={f} value={f}>{f}</option>)}</select>
        <select aria-label={tr('எங்கே', 'To')} value={to} onChange={e => setTo(e.target.value)} style={{ ...styles.input, maxWidth: 220 }}><option value="">{tr('எங்கே: எல்லா ஷோரூமும்', 'To: every showroom')}</option>{shops.map(x => <option key={x} value={x}>{x}{asOn[x] ? ` (${dmy(asOn[x])})` : ''}</option>)}</select>
        <ShareBar doc={{ title: tr(`இடமாற்றப் பட்டியல்${from ? ` — ${from}-லிருந்து` : ''}${to ? ` — ${to}-க்கு` : ''}`, `Transfer list${from ? ` — from ${from}` : ''}${to ? ` — to ${to}` : ''}`), headers: [tr('எங்கிருந்து', 'From'), tr('எங்கே', 'To'), tr('Item', 'Item'), tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs')], rows }} />
      </div>
      <div style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>{tr(`வரிசை: ${sources().join(' → ')}. கோடவுனில் இல்லையென்றால் மட்டும் அதிகம் உள்ள ஷோரூமிலிருந்து — கொடுக்கும் ஷோரூம் தன் வழக்கமான அளவை (குறைந்தது 2) வைத்துக்கொண்டே கொடுக்கும். "எங்கிருந்து" தேர்வு செய்தால் அனுப்புபவருக்கான pick list கிடைக்கும்.`, `Order: ${sources().join(' → ')}. Only if no godown has it: from a showroom with surplus — the giver always keeps its usual qty (at least 2). Choose "From" to get the sender\u2019s pick list.`)}</div>
      <TableWrap minWidth={700}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('எங்கிருந்து', 'From'), tr('எங்கே', 'To'), tr('Item', 'Item'), tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>{lines.length === 0 ? <EmptyRow cols={5} text={tr('இடமாற்றம் தேவையில்லை.', 'No transfers needed.')} /> : lines.slice(0, 800).map((m, i) => (
          <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 700, color: isGodownSrc(m.from) ? '#0f172a' : '#86198f' }}>{m.from}</td><td style={styles.td}>{m.to}</td><td style={styles.td}><b>{m.item}</b></td><td style={{ ...styles.td, fontWeight: 700 }}>{sz(m.size)}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 700, color: '#059669' }}>{m.qty}</td></tr>))}</tbody>
      </TableWrap>
    </div>
  );
}

/* ───────────── 🆕 New items ───────────── */
function NewTab({ items }: { items: PlanItem[] }) {
  const list = items.filter(it => it.status === 'new').map(it => {
    const base = it.kind === 'prod' ? it.cutPcs : 0;
    const out = it.kind === 'prod' ? it.billed : 0;
    return { it, base, out, pct: base > 0 ? Math.round((out / base) * 100) : null, since: it.kind === 'prod' && it.firstCut ? it.firstCut : it.firstSeen };
  }).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
  const verdict = (pct: number | null) => pct === null ? tr('தரவு போதவில்லை', 'Not enough data') : pct >= 60 ? tr('✅ நன்றாகப் போகிறது — மீண்டும் வெட்டலாம்', '✅ Selling well — cut again') : pct >= 30 ? tr('🟡 சராசரி — கவனிக்கவும்', '🟡 Average — watch') : tr('🔴 மெதுவாக — நிறுத்தலாமா?', '🔴 Slow — stop?');
  const rows: Cell[][] = list.map(l => [l.it.name, KIND[l.it.kind](), dmy(l.since), l.base || '-', l.out || '-', l.pct === null ? '-' : `${l.pct}%`, l.it.total, verdict(l.pct)]);
  return (
    <div>
      <div style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>{tr('உற்பத்தி: கட்டிங் பீஸில் எத்தனை % Packing Slip மூலம் (பில் / ஷோரூம்) வெளியே போனது. வாங்கியது: ஷோரூம் விற்பனைத் தரவு வந்த பிறகே % வரும்.', 'Own: what % of the cut pieces left on Packing Slips (bill / showroom). Trading: the % comes once showroom sales data exists.')}</div>
      <ShareBar doc={{ title: tr('புதிய item — விற்பனைச் சோதனை', 'New items — sell-through'), headers: [tr('Item', 'Item'), tr('வகை', 'Kind'), tr('முதல்', 'Since'), tr('கட்டிங் பீஸ்', 'Cut pcs'), tr('வெளியே போனது', 'Went out'), '%', tr('இப்போது ஸ்டாக்', 'Stock now'), tr('முடிவு', 'Verdict')], rows }} />
      <TableWrap minWidth={820}>
        <thead><tr style={{ background: '#1e3a8a', color: 'white' }}>{[tr('Item', 'Item'), tr('வகை', 'Kind'), tr('முதல்', 'Since'), tr('கட்டிங் பீஸ்', 'Cut pcs'), tr('வெளியே போனது', 'Went out'), '%', tr('இப்போது ஸ்டாக்', 'Stock now'), tr('முடிவு', 'Verdict')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>{list.length === 0 ? <EmptyRow cols={8} text={tr('புதிய item இல்லை (📋 நிலை டேபில் "🆕 புதியது").', 'No new items ("🆕 New" in the 📋 Status tab).')} /> : list.map(l => (
          <tr key={l.it.key} style={{ borderBottom: '1px solid #e2e8f0' }}>
            <td style={styles.td}><b>{l.it.name}</b></td><td style={styles.td}>{KIND[l.it.kind]()}</td><td style={styles.td}>{dmy(l.since)}</td>
            <td style={{ ...styles.td, textAlign: 'right' }}>{l.base ? pcs(l.base) : '-'}</td><td style={{ ...styles.td, textAlign: 'right' }}>{l.out ? pcs(l.out) : '-'}</td>
            <td style={{ ...styles.td, textAlign: 'right', fontWeight: 700 }}>{l.pct === null ? '-' : `${l.pct}%`}</td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(l.it.total)}</td>
            <td style={{ ...styles.td, fontSize: 12, fontWeight: 600 }}>{verdict(l.pct)}</td>
          </tr>))}</tbody>
      </TableWrap>
    </div>
  );
}
