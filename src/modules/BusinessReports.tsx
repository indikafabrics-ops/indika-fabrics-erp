import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { baseBatchCode, money, num, todayStr, localDate } from '../lib/helpers';
import { errMsg } from '../lib/supabase';
import { loadOrders, orderBalance, effectiveStatus, orderPcs, orderValue, type Order } from '../lib/orders';
import { loadSlipsAll, type PackingSlip } from '../lib/packingSlip';
import { loadOutstanding, outstandingFor, type Outstanding } from '../lib/outstanding';
import { loadOrderStock } from '../lib/orderStock';
import { recPcsOf, dateOf as tDate } from '../lib/tailorX';
import { nameFor } from '../lib/batchNames';
import { loadPays, payTotals, type TailorPay } from '../lib/tailorPay';
import ShareBar from '../components/ShareBar';
import { StatCard, TableWrap, EmptyRow, Loading, styles } from '../components/ui';
import type { Cell } from '../lib/share';
import { tr } from '../lib/i18n';

/**
 * 📑 Business Reports (Admin) – six reports built only from data the app already holds. Nothing is changed.
 *   1. Batch P&L          – cost vs what was really sold (planned profit vs realised profit)
 *   2. Tailor performance – pieces, speed, shortage, wages
 *   3. Fabric yield       – pieces per 100 m, end-bit, damaged fabric
 *   4. Order fulfilment   – ordered vs billed, late orders, lost orders, what to cut
 *   5. Salesman           – orders, billed value, new parties, outstanding of his parties
 *   6. Showroom compare   – sales speed, stuck stock, best designs / sizes, stock-transfer suggestions
 */

export interface BatchFull { costPc: number; price: number; margin: number; total: number; fabricCost: number; wages: number; damage: number; wipPcs: number; godown: number; inShop: number; model: string }
interface Props { data: any; calcBatch: (code: string) => BatchFull }
type Sub = 'pl' | 'tailor' | 'yield' | 'orders' | 'sales' | 'shops';

const dateOf = (v: any) => String(v || '').slice(0, 10);
const pc = (n: number) => String(Math.round(n));
const sizeOf = (t: any) => { const m = String(t.size_details || '').match(/Size\s+(.+)/i); return m ? m[1].trim() : '-'; };
const itemKey = (m: any, d: any) => `${String(m || '-').trim()}|${String(d || '-').trim()}`;
const today = () => todayStr();
const ageOf = (d: string) => (d ? Math.max(0, Math.round((new Date(today() + 'T00:00:00').getTime() - new Date(d + 'T00:00:00').getTime()) / 86400000)) : 0);
const daysAgo = (n: number) => { const t = new Date(today() + 'T00:00:00'); t.setDate(t.getDate() - n); const p = (x: number) => String(x).padStart(2, '0'); return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`; };
const ROLE_SALESMAN = 'SALESMAN';

export default function BusinessReports({ data, calcBatch }: Props) {
  const [sub, setSub] = useState<Sub>('pl');
  const [days, setDays] = useState('30');
  const [late, setLate] = useState('10');
  const [q, setQ] = useState('');
  const [onlySold, setOnlySold] = useState(true);
  const [orders, setOrders] = useState<Order[]>([]);
  const [slips, setSlips] = useState<PackingSlip[]>([]);
  const [outs, setOuts] = useState<Outstanding>([]);
  const [pays, setPays] = useState<TailorPay[]>([]);
  const [demand, setDemand] = useState<{ k: string; model: string; design: string; pending: number; ready: number; wip: number }[]>([]);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [o, s, ou, rd, wp, py] = await Promise.all([loadOrders(), loadSlipsAll(), loadOutstanding().catch(() => [] as Outstanding), loadOrderStock('READY').catch(() => null), loadOrderStock('WIP').catch(() => null), loadPays().catch(() => [] as TailorPay[])]);
        if (!alive) return;
        const ready = new Map<string, number>(), wip = new Map<string, number>();
        const add = (m: Map<string, number>, d: any) => { if (d) d.stock.forEach((x: any) => { const k = itemKey(x.r.model_name, d.designOf(x.r)); m.set(k, (m.get(k) || 0) + num(x.left)); }); };
        add(ready, rd); add(wip, wp);
        const pend = new Map<string, { model: string; design: string; pending: number }>();
        o.filter(x => x.kind !== 'INDENT').forEach(x => {
          const ef = effectiveStatus(x, s);
          if (ef.status === 'REJECTED' || ef.status === 'CANCELLED' || ef.status === 'BILLED') return;
          orderBalance(x, s).filter(b => b.left > 0).forEach(b => { const k = itemKey(b.model, b.design); const v = pend.get(k) || { model: b.model, design: b.design, pending: 0 }; v.pending += b.left; pend.set(k, v); });
        });
        setDemand(Array.from(pend.entries()).map(([k, v]) => ({ k, ...v, ready: ready.get(k) || 0, wip: wip.get(k) || 0 })));
        setOrders(o); setSlips(s); setOuts(ou); setPays(py);
      } catch (e: any) { if (alive) setErr(errMsg(e)); }
      if (alive) setBusy(false);
    })();
    return () => { alive = false; };
  }, []);

  const D = Math.max(7, Math.floor(num(days)) || 30);
  const from = daysAgo(D - 1);
  const lateD = Math.max(1, Math.floor(num(late)) || 10);

  // ============ 1. Batch P&L ============
  const pl = useMemo(() => {
    const rev = new Map<string, { pcs: number; val: number }>();
    slips.filter(s => !s.void && s.kind !== 'Showroom').forEach(s => {
      const sign = s.kind === 'Return' ? -1 : 1;
      s.lines.forEach(l => { const b = baseBatchCode(l.batch); if (!b) return; const v = rev.get(b) || { pcs: 0, val: 0 }; v.pcs += sign * num(l.qty); v.val += sign * num(l.qty) * num(l.rate); rev.set(b, v); });
    });
    const shop = new Map<string, number>();
    (data.trf || []).filter((t: any) => String(t.status || '') === 'Showroom Sale').forEach((t: any) => { const b = baseBatchCode(t.batch_code); shop.set(b, (shop.get(b) || 0) + Math.abs(num(t.transferred_pieces))); });
    const rows = (data.cut || []).slice().reverse().map((c: any) => {
      const code = String(c.batch_code); let k: BatchFull;
      try { k = calcBatch(code); } catch { k = { costPc: 0, price: 0, margin: 0, total: 0, fabricCost: 0, wages: 0, damage: 0, wipPcs: 0, godown: 0, inShop: 0, model: '' }; }
      const r = rev.get(code) || { pcs: 0, val: 0 }; const sp = shop.get(code) || 0;
      const soldPcs = r.pcs + sp; const revenue = r.val + sp * k.price; const cost = k.fabricCost + k.wages;
      const planned = k.price > 0 ? k.total * (k.price - k.costPc) : 0;
      const realised = soldPcs > 0 ? revenue - soldPcs * k.costPc : 0;
      const priceGap = k.price > 0 ? r.val - r.pcs * k.price : 0;
      return { code, name: nameFor(data.names || {}, code), model: String(c.product_model || k.model || '-'), total: k.total, cost, costPc: k.costPc, price: k.price, planned, soldPcs, revenue, realised, priceGap, dmgLoss: k.damage * k.costPc, stockPcs: k.godown + k.inShop + k.wipPcs, noRate: k.total > 0 && k.fabricCost <= 0 };
    });
    return rows;
  }, [data, calcBatch, slips]);
  const anySold = pl.some((r: any) => r.soldPcs > 0);
  const plShow = pl.filter((r: any) => (!(onlySold && anySold) || r.soldPcs > 0) && (!q || `${r.code} ${r.name} ${r.model}`.toLowerCase().includes(q.toLowerCase())));
  const plTot = plShow.reduce((a: any, r: any) => ({ cost: a.cost + r.cost, rev: a.rev + r.revenue, real: a.real + r.realised, plan: a.plan + r.planned, gap: a.gap + r.priceGap, dmg: a.dmg + r.dmgLoss }), { cost: 0, rev: 0, real: 0, plan: 0, gap: 0, dmg: 0 });

  // ============ 2. Tailor performance ============
  const tailor = useMemo(() => {
    const m = new Map<string, any>();
    (data.tailor || []).forEach((t: any) => {
      const x = data.tx?.[String(t.id)];
      const issueDate = tDate(t, x);
      if (issueDate && issueDate < from) return;
      const name = String(t.tailor_name || '-').trim();
      const v = m.get(name) || { name, jobs: 0, issued: 0, recv: 0, pending: 0, short: 0, wages: 0, pendWages: 0, days: [] as number[], lateDone: 0, lateOpen: 0, oldest: 0 };
      const issued = num(t.pieces), rate = num(t.rate_per_pc);
      v.jobs += 1; v.issued += issued;
      if (t.status === 'Received') {
        const r = recPcsOf(t, x); v.recv += r; v.short += Math.max(0, issued - r); v.wages += r * rate;
        if (x?.recDate && issueDate) { const d = Math.round((new Date(x.recDate + 'T00:00:00').getTime() - new Date(issueDate + 'T00:00:00').getTime()) / 86400000); if (d >= 0) { v.days.push(d); if (d > lateD) v.lateDone += 1; } }
      } else {
        v.pending += issued; v.pendWages += issued * rate; const a = ageOf(issueDate); v.oldest = Math.max(v.oldest, a); if (a > lateD) v.lateOpen += issued;
      }
      m.set(name, v);
    });
    // all-time wages earned (received work, any date) → balance after money already paid / advanced / deducted
    const earned = new Map<string, number>();
    (data.tailor || []).filter((t: any) => t.status === 'Received').forEach((t: any) => { const n = String(t.tailor_name || '-').trim(); earned.set(n, (earned.get(n) || 0) + recPcsOf(t, data.tx?.[String(t.id)]) * num(t.rate_per_pc)); });
    return Array.from(m.values()).map(v => {
      const earnedAll = earned.get(v.name) || 0; const out = payTotals(pays, v.name).out;
      const avg = v.days.length ? v.days.reduce((a: number, b: number) => a + b, 0) / v.days.length : null;
      const shortPct = v.recv + v.short > 0 ? (v.short / (v.recv + v.short)) * 100 : 0;
      const grade = v.lateOpen > 0 || shortPct > 3 || (avg !== null && avg > lateD) ? 'warn' : v.recv > 0 && shortPct <= 1 && (avg === null || avg <= lateD) ? 'good' : 'ok';
      return { ...v, avg, shortPct, grade, earnedAll, out, balance: earnedAll - out };
    }).sort((a, b) => b.issued - a.issued);
  }, [data, from, lateD, pays]);

  // ============ 3. Fabric yield ============
  const yld = useMemo(() => {
    const dmgM = new Map<string, number>();
    (data.exc || []).filter((e: any) => e.stock_type === 'DAMAGE' && String(e.unit || '') === 'Mtr').forEach((e: any) => { const b = baseBatchCode(e.ref_code); dmgM.set(b, (dmgM.get(b) || 0) + num(e.qty)); });
    const rows = (data.cut || []).map((c: any) => {
      const fabs: any[] = Array.isArray(c.selected_fabrics_json) ? c.selected_fabrics_json : [];
      const meters = fabs.reduce((a, f) => a + num(f.issueMeters), 0); const pcs = num(c.total_pieces);
      if (meters <= 0 || pcs <= 0) return null;
      const code = String(c.batch_code); let fc = 0; try { fc = calcBatch(code).fabricCost; } catch { fc = 0; }
      const end = num(c.end_bit_meters), dm = dmgM.get(code) || 0;
      return { code, name: nameFor(data.names || {}, code), model: String(c.product_model || '-').trim(), date: localDate(c.created_at), meters, pcs, y100: (pcs / meters) * 100, end, dm, wastePct: ((end + dm) / meters) * 100, dmLoss: fc > 0 ? (dm / meters) * fc : 0 };
    }).filter(Boolean) as any[];
    const mm = new Map<string, { model: string; meters: number; pcs: number; end: number; dm: number; n: number }>();
    rows.forEach(r => { const v = mm.get(r.model) || { model: r.model, meters: 0, pcs: 0, end: 0, dm: 0, n: 0 }; v.meters += r.meters; v.pcs += r.pcs; v.end += r.end; v.dm += r.dm; v.n += 1; mm.set(r.model, v); });
    const models = Array.from(mm.values()).map(v => ({ ...v, y100: (v.pcs / v.meters) * 100, wastePct: ((v.end + v.dm) / v.meters) * 100 })).sort((a, b) => b.y100 - a.y100);
    const avg = new Map(models.map(v => [v.model, v.y100]));
    const batches = rows.map(r => ({ ...r, gap: avg.get(r.model) ? ((r.y100 - (avg.get(r.model) as number)) / (avg.get(r.model) as number)) * 100 : 0 })).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return { models, batches };
  }, [data, calcBatch]);

  // ============ 4 & 5. Orders / Salesman ============
  const ord = useMemo(() => {
    const rev = new Map<string, number>();
    slips.filter(s => !s.void && s.orderNo && s.kind !== 'Return').forEach(s => rev.set(s.orderNo as string, (rev.get(s.orderNo as string) || 0) + s.lines.reduce((a, l) => a + num(l.qty) * num(l.rate), 0)));
    const list = orders.filter(o => o.kind !== 'INDENT');
    const first = new Map<string, string>();
    list.slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach(o => { const p = String(o.party || '').trim().toLowerCase(); if (p && !first.has(p)) first.set(p, o.no); });
    const rows = list.filter(o => dateOf(o.date) >= from).map(o => {
      const ef = effectiveStatus(o, slips);
      const ordered = orderPcs(o), left = ef.left; const billed = Math.max(0, ordered - left);
      const closed = ef.status === 'REJECTED' || ef.status === 'CANCELLED';
      const age = ageOf(dateOf(o.date));
      const isLate = !closed && left > 0 && ((o.expected && o.expected < today()) || age > 7);
      const salesman = o.byRole === ROLE_SALESMAN ? o.by : (o.salesmanOk?.by || tr('வாடிக்கையாளர் / அலுவலகம் நேரடி', 'Direct (customer / office)'));
      return { o, ef, ordered, billed, left: closed ? 0 : left, value: orderValue(o), billedValue: rev.get(o.no) || 0, closed, age, isLate, salesman, fresh: first.get(String(o.party || '').trim().toLowerCase()) === o.no };
    });
    return rows;
  }, [orders, slips, from]);

  const ordSum = useMemo(() => {
    const live = ord.filter(r => !r.closed);
    const ordered = live.reduce((a, r) => a + r.ordered, 0), billed = live.reduce((a, r) => a + r.billed, 0);
    const lost = ord.filter(r => r.closed);
    const lostVal = lost.reduce((a, r) => a + r.value, 0);
    const reasons = new Map<string, number>();
    lost.forEach(r => { const k = String(r.o.reason || '').trim() || tr('காரணம் இல்லை', 'no reason'); reasons.set(k, (reasons.get(k) || 0) + r.value); });
    const pendVal = live.filter(r => r.left > 0).reduce((a, r) => a + (r.ordered > 0 ? (r.left / r.ordered) * r.value : 0), 0);
    return { n: live.length, ordered, billed, fill: ordered > 0 ? (billed / ordered) * 100 : 0, pending: ordered - billed, pendVal, late: live.filter(r => r.isLate).length, lost: lost.length, lostVal, reasons: Array.from(reasons.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5) };
  }, [ord]);
  const cutList = demand.map(d => ({ ...d, short: Math.max(0, d.pending - d.ready - d.wip) })).filter(d => d.short > 0).sort((a, b) => b.short - a.short);

  const salesRows = useMemo(() => {
    const m = new Map<string, any>();
    ord.forEach(r => {
      const v = m.get(r.salesman) || { name: r.salesman, n: 0, pcs: 0, value: 0, billed: 0, rejected: 0, parties: new Set<string>(), fresh: 0, ordered: 0, billedPcs: 0 };
      v.n += 1; v.parties.add(String(r.o.party || '').trim());
      if (r.closed) v.rejected += 1; else { v.pcs += r.ordered; v.value += r.value; v.billed += r.billedValue; v.ordered += r.ordered; v.billedPcs += r.billed; }
      if (r.fresh) v.fresh += 1;
      m.set(r.salesman, v);
    });
    return Array.from(m.values()).map(v => {
      const ps: string[] = Array.from(v.parties as Set<string>).filter(Boolean);
      return { ...v, partyCount: ps.length, outstanding: ps.reduce((a, p) => a + outstandingFor(outs, p), 0), fill: v.ordered > 0 ? (v.billedPcs / v.ordered) * 100 : 0, avg: v.n - v.rejected > 0 ? v.value / (v.n - v.rejected) : 0 };
    }).sort((a, b) => b.value - a.value);
  }, [ord, outs]);

  // ============ 6. Showrooms ============
  const shops = useMemo(() => {
    const trf: any[] = (data.trf || []).filter((t: any) => String(t.showroom_name || '').trim());
    const ago60 = daysAgo(59);
    interface Cell2 { stock: number; sold: number; sold60: number; last: string }
    const per = new Map<string, Map<string, Cell2 & { model: string; design: string }>>();
    const sizes = new Map<string, Map<string, number>>();
    const sent = new Map<string, number>();
    trf.forEach(t => {
      const sh = String(t.showroom_name).trim(); const k = itemKey(t.model_name, t.design_no); const p = num(t.transferred_pieces);
      const mm = per.get(sh) || new Map(); per.set(sh, mm);
      const c = mm.get(k) || { stock: 0, sold: 0, sold60: 0, last: '', model: String(t.model_name || '-'), design: String(t.design_no || '-') };
      c.stock += p;
      const d = dateOf(t.transfer_date);
      if (String(t.status || '') === 'Showroom Sale') {
        const q = Math.abs(p);
        if (d >= from) { c.sold += q; const sz = sizes.get(sh) || new Map<string, number>(); sz.set(sizeOf(t), (sz.get(sizeOf(t)) || 0) + q); sizes.set(sh, sz); }
        if (d >= ago60) c.sold60 += q;
        if (d > c.last) c.last = d;
      } else if (p > 0 && !String(t.challan_no || '').startsWith('OPN') && d >= from) sent.set(sh, (sent.get(sh) || 0) + p);
      mm.set(k, c);
    });
    const rows = Array.from(per.entries()).map(([name, mm]) => {
      const items = Array.from(mm.entries()).map(([k, c]) => ({ k, ...c }));
      const stock = items.reduce((a, c) => a + Math.max(0, c.stock), 0), sold = items.reduce((a, c) => a + c.sold, 0);
      const stuck = items.filter(c => c.stock > 0 && c.sold60 === 0).reduce((a, c) => a + c.stock, 0);
      const perDay = sold / D; const lastSale = items.reduce((a, c) => (c.last > a ? c.last : a), '');
      const top = items.filter(c => c.sold > 0).sort((a, b) => b.sold - a.sold).slice(0, 3).map(c => `${c.model} ${c.design} (${c.sold})`).join(', ');
      const sz = Array.from((sizes.get(name) || new Map<string, number>()).entries()).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([s, n]) => `${s} (${n})`).join(', ');
      return { name, stock, sold, sent: sent.get(name) || 0, perDay, cover: perDay > 0 ? stock / perDay : Infinity, stuck, lastSale, top, sz, items };
    }).sort((a, b) => b.sold - a.sold);
    // transfer suggestions: stuck / surplus in one showroom → showroom that sells it fast and is running low
    const sug: { item: string; from: string; to: string; qty: number }[] = [];
    const itemKeys = new Set<string>(); rows.forEach(r => r.items.forEach(c => itemKeys.add(c.k)));
    itemKeys.forEach(k => {
      const cells = rows.map(r => ({ shop: r.name, c: r.items.find(c => c.k === k) })).filter(x => x.c) as { shop: string; c: any }[];
      const needers = cells.filter(x => x.c.sold > 0 && x.c.stock / (x.c.sold / D) < 20).map(x => ({ ...x, need: Math.ceil((x.c.sold / D) * 30) - Math.max(0, x.c.stock) })).filter(x => x.need >= 2).sort((a, b) => b.need - a.need);
      const givers = cells.filter(x => x.c.stock >= 4).map(x => ({ ...x, spare: Math.floor(x.c.stock - Math.ceil((x.c.sold / D) * 45)) })).filter(x => x.spare >= 2 && !needers.some(n => n.shop === x.shop)).sort((a, b) => b.spare - a.spare);
      needers.forEach(n => {
        let need = n.need;
        givers.forEach(g => { if (need <= 0 || g.spare <= 0) return; const qty = Math.min(need, g.spare); if (qty >= 2) { sug.push({ item: `${n.c.model} ${n.c.design}`, from: g.shop, to: n.shop, qty }); g.spare -= qty; need -= qty; } });
      });
    });
    return { rows, sug: sug.sort((a, b) => b.qty - a.qty).slice(0, 20) };
  }, [data, from, D]);

  // ---------- render helpers ----------
  const th = (h: string, i: number) => <th key={i} style={styles.thSub}>{h}</th>;
  const head = (c: string) => ({ background: c, color: 'white' });
  const subBtn = (k: Sub, label: string) => <button key={k} type="button" onClick={() => setSub(k)} style={{ ...styles.secondaryBtn, padding: '6px 12px', background: sub === k ? '#0f172a' : 'transparent', color: sub === k ? 'white' : '#475569' }}>{label}</button>;
  const cov = (c: number) => (Number.isFinite(c) ? `${Math.round(c)} ${tr('நாள்', 'd')}` : '—');
  const note = (t: string) => <div style={{ fontSize: 11, color: '#64748b', marginTop: 6 }}>{t}</div>;
  const periodBox = (showLate: boolean) => (
    <>
      <div><label style={styles.label}>{tr('காலம் (நாள்)', 'Period (days)')}</label>
        <select aria-label={tr('காலம்', 'Period')} value={days} onChange={e => setDays(e.target.value)} style={{ ...styles.input, width: 110 }}>{['15', '30', '60', '90', '180', '365'].map(d => <option key={d} value={d}>{d}</option>)}</select></div>
      {showLate && <div><label style={styles.label}>{tr('தாமத நாள் எல்லை', 'Late after (days)')}</label>
        <input aria-label={tr('தாமத நாள் எல்லை', 'Late days limit')} type="number" min="1" value={late} onChange={e => setLate(e.target.value)} style={{ ...styles.input, width: 100 }} /></div>}
    </>
  );
  const bar = (doc: any, extra?: ReactNode) => (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>{extra}<div style={{ marginLeft: 'auto' }}><ShareBar doc={doc} /></div></div>
  );
  const cards = (c: ReactNode) => <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 14 }}>{c}</div>;
  const secTitle = (txt: string) => <div style={{ fontWeight: 700, margin: '16px 0 6px' }}>{txt}</div>;
  const dash = (n: number, f: (x: number) => string = money) => (n ? f(n) : '-');
  const profitColor = (n: number) => (n < 0 ? '#b91c1c' : '#166534');

  if (busy) return <Loading />;
  if (err) return <div style={{ color: '#b91c1c' }}>{tr('தரவை ஏற்ற முடியவில்லை: ', 'Could not load the data: ') + err}</div>;

  // ---------- docs ----------
  const plDoc = { title: tr('பேட்ச் முடிவு அறிக்கை (Batch P&L)', 'Batch P&L Report'), subtitle: tr('கணக்கிட்ட லாபம் vs உண்மை லாபம்', 'Planned profit vs realised profit'),
    headers: [tr('பேட்ச்', 'Batch'), tr('மாடல்', 'Model'), tr('பீஸ்', 'Pcs'), tr('செலவு ₹', 'Cost ₹'), tr('கணக்கிட்ட லாபம் ₹', 'Planned ₹'), tr('விற்றது', 'Sold'), tr('விற்பனை ₹', 'Revenue ₹'), tr('உண்மை லாபம் ₹', 'Realised ₹'), tr('விலை வேறுபாடு ₹', 'Price gap ₹')],
    rows: plShow.map((r: any) => [`${r.code} ${r.name}`.trim(), r.model, r.total, Math.round(r.cost), Math.round(r.planned), r.soldPcs, Math.round(r.revenue), Math.round(r.realised), Math.round(r.priceGap)]) as Cell[][],
    footer: [tr(`மொத்தம்: செலவு ₹${money(plTot.cost)} | விற்பனை ₹${money(plTot.rev)} | உண்மை லாபம் ₹${money(plTot.real)}`, `Total: cost ₹${money(plTot.cost)} | revenue ₹${money(plTot.rev)} | realised profit ₹${money(plTot.real)}`)] };
  const tailorDoc = { title: tr('தையல்காரர் செயல்திறன்', 'Tailor Performance'), subtitle: `${from} → ${today()}`,
    headers: [tr('தையல்காரர்', 'Tailor'), tr('கொடுத்தது', 'Issued'), tr('பெற்றது', 'Received'), tr('நிலுவை', 'Pending'), tr('குறைவு %', 'Short %'), tr('சராசரி நாள்', 'Avg days'), tr('தாமத நிலுவை', 'Late pcs'), tr('கூலி ₹', 'Wages ₹'), tr('நிலுவை கூலி ₹', 'Pending wage ₹'), tr('பாக்கி ₹ (இதுவரை)', 'Balance ₹ (all time)')],
    rows: tailor.map(t => [t.name, t.issued, t.recv, t.pending, t.shortPct.toFixed(1), t.avg === null ? '-' : t.avg.toFixed(1), t.lateOpen, Math.round(t.wages), Math.round(t.pendWages), Math.round(t.balance)]) as Cell[][] };
  const yDoc = { title: tr('துணி yield அறிக்கை', 'Fabric Yield Report'), headers: [tr('பேட்ச்', 'Batch'), tr('மாடல்', 'Model'), tr('துணி மீ', 'Fabric M'), tr('பீஸ்', 'Pcs'), tr('பீஸ்/100மீ', 'Pcs/100m'), tr('எண்ட் பிட் மீ', 'End bit M'), tr('சேதம் மீ', 'Damage M'), tr('வீண் %', 'Waste %')],
    rows: yld.batches.map((r: any) => [`${r.code} ${r.name}`.trim(), r.model, Math.round(r.meters), r.pcs, r.y100.toFixed(1), r.end.toFixed(1), r.dm.toFixed(1), r.wastePct.toFixed(1)]) as Cell[][] };
  const oDoc = { title: tr('ஆர்டர் நிறைவேற்ற அறிக்கை', 'Order Fulfilment Report'), subtitle: `${from} → ${today()}`,
    headers: [tr('ஆர்டர்', 'Order'), tr('தேதி', 'Date'), tr('பார்ட்டி', 'Party'), tr('ஆர்டர் பீஸ்', 'Ordered'), tr('அனுப்பியது', 'Billed'), tr('நிலுவை', 'Pending'), tr('மதிப்பு ₹', 'Value ₹'), tr('நிலை', 'Status')],
    rows: ord.map(r => [r.o.no, dateOf(r.o.date), r.o.party, r.ordered, r.billed, r.left, Math.round(r.value), r.ef.status + (r.isLate ? ' ⏰' : '')]) as Cell[][],
    footer: [tr(`நிறைவேற்றம் ${ordSum.fill.toFixed(0)}% | நிலுவை ${pc(ordSum.pending)} பீஸ் | தவறிய ஆர்டர் ₹${money(ordSum.lostVal)}`, `Fulfilment ${ordSum.fill.toFixed(0)}% | pending ${pc(ordSum.pending)} pcs | lost orders ₹${money(ordSum.lostVal)}`)] };
  const sDoc = { title: tr('விற்பனையாளர் செயல்திறன்', 'Salesman Performance'), subtitle: `${from} → ${today()}`,
    headers: [tr('விற்பனையாளர்', 'Salesman'), tr('ஆர்டர்', 'Orders'), tr('பார்ட்டி', 'Parties'), tr('புதிய', 'New'), tr('ஆர்டர் மதிப்பு ₹', 'Order value ₹'), tr('பில் மதிப்பு ₹', 'Billed ₹'), tr('நிறைவேற்றம் %', 'Fill %'), tr('நிலுவை ₹', 'Outstanding ₹')],
    rows: salesRows.map(s => [s.name, s.n, s.partyCount, s.fresh, Math.round(s.value), Math.round(s.billed), s.fill.toFixed(0), Math.round(s.outstanding)]) as Cell[][] };
  const shDoc = { title: tr('ஷோரூம் ஒப்பீடு', 'Showroom Comparison'), subtitle: `${from} → ${today()}`,
    headers: [tr('ஷோரூம்', 'Showroom'), tr('ஸ்டாக்', 'Stock'), tr('விற்றது', 'Sold'), tr('நாளுக்கு', 'Per day'), tr('போதும்', 'Cover'), tr('தேங்கியது', 'Stuck'), tr('சிறந்த டிசைன்', 'Best designs')],
    rows: shops.rows.map(r => [r.name, r.stock, r.sold, r.perDay.toFixed(1), cov(r.cover), r.stuck, r.top]) as Cell[][],
    footer: shops.sug.slice(0, 10).map(s => tr(`மாற்று: ${s.item} — ${s.from} → ${s.to}: ${s.qty} பீஸ்`, `Move: ${s.item} — ${s.from} → ${s.to}: ${s.qty} pcs`)) };

  return (
    <div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {subBtn('pl', tr('💹 பேட்ச் P&L', '💹 Batch P&L'))}{subBtn('tailor', tr('🧵 தையல்காரர்', '🧵 Tailors'))}{subBtn('yield', tr('✂️ துணி yield', '✂️ Fabric yield'))}
        {subBtn('orders', tr('📋 ஆர்டர் நிறைவேற்றம்', '📋 Order fulfilment'))}{subBtn('sales', tr('🧑‍💼 விற்பனையாளர்', '🧑‍💼 Salesmen'))}{subBtn('shops', tr('🏬 ஷோரூம் ஒப்பீடு', '🏬 Showrooms'))}
      </div>

      {sub === 'pl' && (<div>
        {bar(plDoc, <>
          <div><label style={styles.label}>{tr('தேடல்', 'Search')}</label><input aria-label={tr('பேட்ச் தேடல்', 'Search batch')} value={q} onChange={e => setQ(e.target.value)} placeholder={tr('பேட்ச் / மாடல்', 'Batch / model')} style={{ ...styles.input, width: 180 }} /></div>
          <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center', paddingBottom: 8 }}><input type="checkbox" checked={onlySold} onChange={e => setOnlySold(e.target.checked)} />{tr('விற்பனை ஆன பேட்ச்கள் மட்டும்', 'Only batches with sales')}</label></>)}
        {cards(<>
          <StatCard label={tr('மொத்த செலவு (துணி + கூலி)', 'Total cost (fabric + wages)')} value={`₹ ${money(plTot.cost)}`} color="#7c3aed" />
          <StatCard label={tr('விற்பனை மதிப்பு', 'Sales value')} value={`₹ ${money(plTot.rev)}`} color="#2563eb" sub={tr('பில் + ஷோரூம் விற்பனை', 'bills + showroom sales')} />
          <StatCard label={tr('உண்மை லாபம் (விற்றவைக்கு)', 'Realised profit (on sold pcs)')} value={`₹ ${money(plTot.real)}`} color="#059669" />
          <StatCard label={tr('கணக்கிட்ட லாபம் (முழு பேட்ச்)', 'Planned profit (whole batch)')} value={`₹ ${money(plTot.plan)}`} color="#d97706" />
          <StatCard label={tr('விலை வேறுபாடு (பில் vs மாஸ்டர் விலை)', 'Price gap (billed vs master price)')} value={`₹ ${money(plTot.gap)}`} color={plTot.gap < 0 ? '#dc2626' : '#059669'} sub={tr('எதிர்மறை = தள்ளுபடி / குறைந்த விலையில் விற்பனை', 'negative = discounts / sold below master price')} />
        </>)}
        <TableWrap minWidth={1000}>
          <thead><tr style={head('#4c1d95')}>{[tr('பேட்ச்', 'Batch'), tr('மாடல்', 'Model'), tr('பீஸ்', 'Pcs'), tr('செலவு ₹', 'Cost ₹'), tr('காஸ்ட்/பீஸ்', 'Cost/pc'), tr('கணக்கிட்ட லாபம் ₹', 'Planned ₹'), tr('விற்றது', 'Sold'), tr('விற்பனை ₹', 'Revenue ₹'), tr('உண்மை லாபம் ₹', 'Realised ₹'), tr('விலை வேறுபாடு ₹', 'Price gap ₹'), tr('சேத இழப்பு ₹', 'Damage ₹'), tr('கையிருப்பு', 'In stock')].map(th)}</tr></thead>
          <tbody>{plShow.length === 0 ? <EmptyRow cols={12} text={tr('பதிவுகள் இல்லை.', 'No records.')} /> : plShow.map((r: any) => (
            <tr key={r.code} style={{ borderBottom: '1px solid #e2e8f0', background: r.realised < 0 ? '#fef2f2' : undefined }}>
              <td style={{ ...styles.td, fontWeight: 'bold' }}>{r.code}{r.name ? ` · ${r.name}` : ''}{r.noRate ? ' ⚠️' : ''}</td><td style={styles.td}>{r.model}</td><td style={styles.td}>{r.total}</td><td style={styles.td}>{money(r.cost)}</td><td style={styles.td}>{r.costPc ? money(r.costPc) : '-'}</td>
              <td style={styles.td}>{r.price > 0 ? money(r.planned) : tr('விலை இல்லை', 'no price')}</td><td style={styles.td}>{r.soldPcs}</td><td style={styles.td}>{dash(r.revenue)}</td>
              <td style={{ ...styles.td, fontWeight: 'bold', color: profitColor(r.realised) }}>{r.soldPcs > 0 ? money(r.realised) : '-'}</td><td style={{ ...styles.td, color: profitColor(r.priceGap) }}>{dash(r.priceGap)}</td><td style={styles.td}>{dash(r.dmgLoss)}</td><td style={styles.td}>{r.stockPcs}</td></tr>))}</tbody>
        </TableWrap>
        {note(tr('உண்மை லாபம் = விற்பனை ₹ − (விற்ற பீஸ் × காஸ்ட்/பீஸ்). காஸ்ட் = துணி + தையல் கூலி. டிரிம்ஸ், கட்டிங் கூலி, ஓவர்ஹெட் சேர்க்கப்படவில்லை (அவற்றுக்கு விலை பதிவாகவில்லை). ஷோரூம் விற்பனைக்கு டிசைன் மாஸ்டர் விலை எடுக்கப்படுகிறது (மதிப்பீடு); பில் விற்பனை உண்மை விலை. ⚠️ = துணி விலை பதிவாகாத பேட்ச் (செலவு குறைவாகத் தெரியும்).', 'Realised profit = revenue − (sold pcs × cost/pc). Cost = fabric + stitching wages. Trims, cutting wages and overheads are NOT included (no rate is recorded for them). Showroom sales use the Design Master price (estimate); billed sales use the real bill rate. ⚠️ = fabric rate missing, so cost looks too low.'))}
      </div>)}

      {sub === 'tailor' && (<div>
        {bar(tailorDoc, periodBox(true))}
        {tailor.length > 0 && (() => {
          const timed = tailor.filter(t => t.avg !== null && t.recv >= 40);
          const fast = timed.slice().sort((a, b) => (a.avg as number) - (b.avg as number)).slice(0, 3);
          const slow = timed.slice().sort((a, b) => (b.avg as number) - (a.avg as number)).slice(0, 3);
          const heavy = tailor.filter(t => t.pending > 0).sort((a, b) => b.pending - a.pending).slice(0, 3);
          const warn = tailor.filter(t => t.grade === 'warn').slice(0, 3).map(t => t.name);
          const line = (bg: string, bd: string, label: string, items: string[]) => items.length > 0 && <div style={{ background: bg, border: `1px solid ${bd}`, borderRadius: 8, padding: '8px 10px', fontSize: 13 }}>{label}<b>{items.join(', ')}</b></div>;
          return (
            <div style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
              {line('#f0fdf4', '#bbf7d0', tr('⚡ வேகமாக முடிப்பவர்கள் (சராசரி நாள்): ', '⚡ Fastest finishers (avg days): '), fast.map(t => `${t.name} (${(t.avg as number).toFixed(1)})`))}
              {line('#fffbeb', '#fde68a', tr('🐢 மெதுவாக முடிப்பவர்கள்: ', '🐢 Slowest finishers: '), slow.filter(t => !fast.some(f => f.name === t.name)).map(t => `${t.name} (${(t.avg as number).toFixed(1)})`))}
              {line('#eff6ff', '#bfdbfe', tr('📦 அதிக நிலுவை வைத்திருப்பவர்கள் (பீஸ்): ', '📦 Most pieces pending: '), heavy.map(t => `${t.name} (${pc(t.pending)})`))}
              {line('#fef2f2', '#fecaca', tr('⚠️ கவனிக்க (தாமதம் / குறைவு): ', '⚠️ Watch (late / short): '), warn)}
            </div>); })()}
        <TableWrap minWidth={1120}>
          <thead><tr style={head('#6d28d9')}>{[tr('தையல்காரர்', 'Tailor'), tr('வேலை', 'Jobs'), tr('கொடுத்தது', 'Issued'), tr('பெற்றது', 'Received'), tr('நிலுவை', 'Pending'), tr('குறைவு பீஸ்', 'Short pcs'), tr('குறைவு %', 'Short %'), tr('சராசரி நாள்', 'Avg days'), tr('தாமதம்', 'Late jobs'), tr('தாமத நிலுவை', 'Late pcs'), tr('பழமையான நாள்', 'Oldest'), tr('பெற்ற கூலி ₹', 'Wages ₹'), tr('நிலுவை கூலி ₹', 'Pending wage ₹'), tr('கொடுத்தது ₹ (இதுவரை)', 'Paid ₹ (all time)'), tr('பாக்கி ₹ (இதுவரை)', 'Balance ₹ (all time)'), tr('நிலை', 'Grade')].map(th)}</tr></thead>
          <tbody>{tailor.length === 0 ? <EmptyRow cols={16} text={tr('இந்தக் காலத்தில் தையல் பதிவு இல்லை.', 'No stitching records in this period.')} /> : tailor.map(t => (
            <tr key={t.name} style={{ borderBottom: '1px solid #e2e8f0' }}>
              <td style={{ ...styles.td, fontWeight: 'bold' }}>{t.name}</td><td style={styles.td}>{t.jobs}</td><td style={styles.td}>{pc(t.issued)}</td><td style={styles.td}>{pc(t.recv)}</td><td style={styles.td}>{pc(t.pending)}</td>
              <td style={styles.td}>{pc(t.short)}</td><td style={{ ...styles.td, color: t.shortPct > 3 ? '#b91c1c' : undefined, fontWeight: t.shortPct > 3 ? 'bold' : undefined }}>{t.shortPct.toFixed(1)}%</td>
              <td style={styles.td}>{t.avg === null ? '-' : t.avg.toFixed(1)}</td><td style={styles.td}>{t.lateDone}</td><td style={{ ...styles.td, color: t.lateOpen > 0 ? '#b91c1c' : undefined }}>{pc(t.lateOpen)}</td><td style={styles.td}>{t.oldest || '-'}</td>
              <td style={styles.td}>{money(t.wages)}</td><td style={styles.td}>{money(t.pendWages)}</td><td style={styles.td}>{t.out ? money(t.out) : '-'}</td><td style={{ ...styles.td, fontWeight: 'bold', color: t.balance > 0 ? '#b91c1c' : '#166534' }}>{money(t.balance)}</td><td style={styles.td}>{t.grade === 'good' ? '👍' : t.grade === 'warn' ? '⚠️' : '✅'}</td></tr>))}</tbody>
        </TableWrap>
        {note(tr(`குறைவு = கொடுத்த பீஸை விட பெற்ற பீஸ் குறைந்தது. தாமதம் = ${lateD} நாளுக்கு மேல். கூலி = பெற்ற பீஸ் × கூலி. பாக்கி = இதுவரை பெற்ற வேலைக்கான மொத்தக் கூலி − (தையல்காரர் → சம்பளம் பக்கத்தில் பதிந்த கொடுத்தது + முன்பணம் + பிடித்தம்). கூலி கொடுத்ததைப் பதியாதவர்களுக்கு பாக்கி = மொத்தக் கூலி.`, `Short = received fewer pieces than issued. Late = over ${lateD} days. Wages = received pcs × rate. Balance = total wages for all work received − (paid + advance + deduction entered on the Tailor → Wages page). Where no payment was entered, balance = total wages.`))}
      </div>)}

      {sub === 'yield' && (<div>
        {bar(yDoc)}
        {secTitle(tr('மாடல் வாரி (அதிக yield முதலில்)', 'Model-wise (best yield first)'))}
        <TableWrap minWidth={640}>
          <thead><tr style={head('#0f766e')}>{[tr('மாடல்', 'Model'), tr('பேட்ச்', 'Batches'), tr('துணி மீ', 'Fabric M'), tr('பீஸ்', 'Pcs'), tr('பீஸ் / 100 மீ', 'Pcs / 100 m'), tr('எண்ட் பிட் மீ', 'End bit M'), tr('சேத துணி மீ', 'Damage M'), tr('வீண் %', 'Waste %')].map(th)}</tr></thead>
          <tbody>{yld.models.length === 0 ? <EmptyRow cols={8} text={tr('கட்டிங் தரவு இல்லை.', 'No cutting data.')} /> : yld.models.map(m => (
            <tr key={m.model} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{m.model}</td><td style={styles.td}>{m.n}</td><td style={styles.td}>{Math.round(m.meters)}</td><td style={styles.td}>{pc(m.pcs)}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{m.y100.toFixed(1)}</td><td style={styles.td}>{m.end.toFixed(1)}</td><td style={styles.td}>{m.dm.toFixed(1)}</td><td style={{ ...styles.td, color: m.wastePct > 8 ? '#b91c1c' : undefined }}>{m.wastePct.toFixed(1)}%</td></tr>))}</tbody>
        </TableWrap>
        {secTitle(tr('பேட்ச் வாரி — அதே மாடலின் சராசரியுடன் ஒப்பீடு', 'Batch-wise — compared with the same model\'s average'))}
        <TableWrap minWidth={820}>
          <thead><tr style={head('#0f766e')}>{[tr('பேட்ச்', 'Batch'), tr('மாடல்', 'Model'), tr('தேதி', 'Date'), tr('துணி மீ', 'Fabric M'), tr('பீஸ்', 'Pcs'), tr('பீஸ் / 100 மீ', 'Pcs / 100 m'), tr('மாடல் சராசரியுடன்', 'vs model avg'), tr('எண்ட் பிட் மீ', 'End bit M'), tr('சேத துணி மீ', 'Damage M'), tr('சேத இழப்பு ₹', 'Damage ₹'), tr('வீண் %', 'Waste %')].map(th)}</tr></thead>
          <tbody>{yld.batches.length === 0 ? <EmptyRow cols={11} text={tr('தரவு இல்லை.', 'No data.')} /> : yld.batches.slice(0, 80).map((r: any) => (
            <tr key={r.code} style={{ borderBottom: '1px solid #e2e8f0', background: r.gap < -5 ? '#fef2f2' : undefined }}>
              <td style={{ ...styles.td, fontWeight: 'bold' }}>{r.code}{r.name ? ` · ${r.name}` : ''}</td><td style={styles.td}>{r.model}</td><td style={styles.td}>{r.date}</td><td style={styles.td}>{Math.round(r.meters)}</td><td style={styles.td}>{r.pcs}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{r.y100.toFixed(1)}</td>
              <td style={{ ...styles.td, color: r.gap < -5 ? '#b91c1c' : r.gap > 5 ? '#166534' : undefined }}>{r.gap >= 0 ? '▲' : '▼'} {Math.abs(r.gap).toFixed(0)}%</td><td style={styles.td}>{r.end.toFixed(1)}</td><td style={styles.td}>{r.dm.toFixed(1)}</td><td style={styles.td}>{dash(r.dmLoss)}</td><td style={styles.td}>{r.wastePct.toFixed(1)}%</td></tr>))}</tbody>
        </TableWrap>
        {note(tr('கட்டிங் பதிவில் வெட்டியவர் பெயர் சேமிக்கப்படாததால் "வெட்டுபவர் வாரி" ஒப்பீடு இப்போது சாத்தியமில்லை. சிவப்பு = அதே மாடலின் சராசரியை விட 5%-க்கு மேல் குறைவான yield (மார்க்கர் / அளவைச் சரிபார்க்கவும்). எண்ட் பிட் மீண்டும் பயன்படும்; சேத துணி மட்டுமே இழப்பு.', 'The cutter\'s name is not stored on a cutting batch, so a cutter-wise comparison is not possible yet. Red = yield more than 5% below the same model\'s average (check the marker / measurements). End bits can be reused; only damaged fabric is a real loss.'))}
      </div>)}

      {sub === 'orders' && (<div>
        {bar(oDoc, periodBox(false))}
        {cards(<>
          <StatCard label={tr('ஆர்டர்கள்', 'Orders')} value={ordSum.n} color="#2563eb" sub={`${pc(ordSum.ordered)} ${tr('பீஸ்', 'pcs')}`} />
          <StatCard label={tr('நிறைவேற்றம்', 'Fulfilment')} value={`${ordSum.fill.toFixed(0)}%`} color="#059669" sub={tr(`${pc(ordSum.billed)} பீஸ் அனுப்பப்பட்டது`, `${pc(ordSum.billed)} pcs billed`)} />
          <StatCard label={tr('நிலுவை', 'Pending')} value={`${pc(ordSum.pending)} ${tr('பீஸ்', 'pcs')}`} color="#d97706" sub={`≈ ₹ ${money(ordSum.pendVal)}`} />
          <StatCard label={tr('தாமதமான ஆர்டர்', 'Late orders')} value={ordSum.late} color="#dc2626" sub={tr('7 நாளுக்கு மேல் / சொன்ன தேதி தாண்டியது', 'over 7 days / past promised date')} />
          <StatCard label={tr('தவறிய ஆர்டர் (நிராகரிப்பு / ரத்து)', 'Lost orders (rejected / cancelled)')} value={`₹ ${money(ordSum.lostVal)}`} color="#7f1d1d" sub={`${ordSum.lost} ${tr('ஆர்டர்', 'orders')}`} />
        </>)}
        {ordSum.reasons.length > 0 && <div style={{ fontSize: 13, marginBottom: 10 }}><b>{tr('தவறிய காரணங்கள்: ', 'Why orders were lost: ')}</b>{ordSum.reasons.map(([r, v]) => `${r} (₹${money(v)})`).join(' • ')}</div>}
        {secTitle(tr('✂️ எதை வெட்ட / தயாரிக்க வேண்டும் (நிலுவை ஆர்டர் − ரெடி ஸ்டாக் − புரொடக்ஷன்)', '✂️ What to cut / make (open orders − ready stock − in production)'))}
        <TableWrap minWidth={560}>
          <thead><tr style={head('#b45309')}>{[tr('மாடல்', 'Model'), tr('டிசைன்', 'Design'), tr('நிலுவை ஆர்டர்', 'Open orders'), tr('ரெடி ஸ்டாக்', 'Ready'), tr('புரொடக்ஷனில்', 'In production'), tr('வெட்ட வேண்டியது', 'Still to make')].map(th)}</tr></thead>
          <tbody>{cutList.length === 0 ? <EmptyRow cols={6} text={tr('எல்லா நிலுவை ஆர்டருக்கும் ஸ்டாக் / புரொடக்ஷன் உள்ளது 👍', 'Every open order is covered by stock / production 👍')} /> : cutList.slice(0, 25).map(d => (
            <tr key={d.k} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{d.model}</td><td style={styles.td}>{d.design}</td><td style={styles.td}>{pc(d.pending)}</td><td style={styles.td}>{pc(d.ready)}</td><td style={styles.td}>{pc(d.wip)}</td><td style={{ ...styles.td, fontWeight: 'bold', color: '#b91c1c' }}>{pc(d.short)}</td></tr>))}</tbody>
        </TableWrap>
        {secTitle(tr('📋 ஆர்டர் வாரி நிலை', '📋 Order-wise status'))}
        <TableWrap minWidth={860}>
          <thead><tr style={head('#1e40af')}>{[tr('ஆர்டர்', 'Order'), tr('தேதி', 'Date'), tr('பார்ட்டி', 'Party'), tr('விற்பனையாளர்', 'Salesman'), tr('ஆர்டர் பீஸ்', 'Ordered'), tr('அனுப்பியது', 'Billed'), tr('நிலுவை', 'Pending'), tr('மதிப்பு ₹', 'Value ₹'), tr('வயது (நாள்)', 'Age (d)'), tr('நிலை', 'Status')].map(th)}</tr></thead>
          <tbody>{ord.length === 0 ? <EmptyRow cols={10} text={tr('இந்தக் காலத்தில் ஆர்டர் இல்லை.', 'No orders in this period.')} /> : ord.slice().sort((a, b) => Number(b.isLate) - Number(a.isLate) || b.left - a.left).slice(0, 100).map(r => (
            <tr key={r.o.no} style={{ borderBottom: '1px solid #e2e8f0', background: r.isLate ? '#fef2f2' : undefined }}>
              <td style={{ ...styles.td, fontWeight: 'bold' }}>{r.o.no}</td><td style={styles.td}>{dateOf(r.o.date)}</td><td style={styles.td}>{r.o.party}</td><td style={styles.td}>{r.salesman}</td><td style={styles.td}>{r.ordered}</td><td style={styles.td}>{r.billed}</td>
              <td style={{ ...styles.td, color: r.left > 0 ? '#b45309' : undefined, fontWeight: r.left > 0 ? 'bold' : undefined }}>{r.left}</td><td style={styles.td}>{money(r.value)}</td><td style={styles.td}>{r.closed ? '-' : r.age}</td><td style={styles.td}>{r.ef.status}{r.isLate ? ' ⏰' : ''}</td></tr>))}</tbody>
        </TableWrap>
        {note(tr('ஸ்டாக் இல்லாததால் தவறிய விற்பனை தனியாகப் பதிவாவதில்லை; ஆர்டர் நிராகரிப்பு / ரத்து ஆகும்போது காரணம் எழுதினால் இங்கு "தவறிய காரணங்கள்" வரும். இண்டென்ட் (ஷோரூம் கோரிக்கை) இதில் சேராது.', 'Sales lost for lack of stock are not recorded separately; if a reason is written when an order is rejected / cancelled, it appears under "Why orders were lost". Showroom indents are not included.'))}
      </div>)}

      {sub === 'sales' && (<div>
        {bar(sDoc, periodBox(false))}
        <TableWrap minWidth={900}>
          <thead><tr style={head('#be185d')}>{[tr('விற்பனையாளர்', 'Salesman'), tr('ஆர்டர்', 'Orders'), tr('பார்ட்டிகள்', 'Parties'), tr('புதிய பார்ட்டி', 'New parties'), tr('ஆர்டர் மதிப்பு ₹', 'Order value ₹'), tr('சராசரி ஆர்டர் ₹', 'Avg order ₹'), tr('பில் மதிப்பு ₹', 'Billed ₹'), tr('நிறைவேற்றம் %', 'Fill %'), tr('நிராகரிப்பு', 'Rejected'), tr('அவர் பார்ட்டிகளின் நிலுவை ₹', 'Outstanding of his parties ₹')].map(th)}</tr></thead>
          <tbody>{salesRows.length === 0 ? <EmptyRow cols={10} text={tr('இந்தக் காலத்தில் ஆர்டர் இல்லை.', 'No orders in this period.')} /> : salesRows.map(s => (
            <tr key={s.name} style={{ borderBottom: '1px solid #e2e8f0' }}>
              <td style={{ ...styles.td, fontWeight: 'bold' }}>{s.name}</td><td style={styles.td}>{s.n}</td><td style={styles.td}>{s.partyCount}</td><td style={styles.td}>{s.fresh}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{money(s.value)}</td><td style={styles.td}>{money(s.avg)}</td><td style={styles.td}>{money(s.billed)}</td>
              <td style={{ ...styles.td, color: s.fill < 60 ? '#b91c1c' : '#166534' }}>{s.fill.toFixed(0)}%</td><td style={styles.td}>{s.rejected}</td><td style={{ ...styles.td, color: s.outstanding > 0 ? '#b45309' : undefined }}>{s.outstanding ? money(s.outstanding) : '-'}</td></tr>))}</tbody>
        </TableWrap>
        {note(tr('புதிய பார்ட்டி = அந்தப் பார்ட்டியின் முதல் ஆர்டர் இந்தக் காலத்தில் வந்தது. நிலுவை = Busy பதிவேற்றத்தில் உள்ள தற்போதைய நிலுவை (வசூல் வரலாறு பதிவாகாததால் "இந்த மாதம் வசூல்" காட்ட முடியாது). வாடிக்கையாளர் தாமே இட்ட ஆர்டர், விற்பனையாளர் அனுமதித்திருந்தால் அவர் பெயரில் சேரும்.', 'New party = the party\'s very first order fell in this period. Outstanding = the current balance from the Busy upload (collection history is not recorded, so "collected this month" cannot be shown). A customer\'s own order counts for the Salesman who approved it.'))}
      </div>)}

      {sub === 'shops' && (<div>
        {bar(shDoc, periodBox(false))}
        <TableWrap minWidth={900}>
          <thead><tr style={head('#334155')}>{[tr('ஷோரூம்', 'Showroom'), tr('ஸ்டாக்', 'Stock'), tr(`விற்றது (${D} நாள்)`, `Sold (${D} d)`), tr('அனுப்பியது', 'Sent in'), tr('நாளுக்கு', 'Per day'), tr('ஸ்டாக் போதும்', 'Cover'), tr('60 நாளாக விற்காதது', 'Stuck 60 d'), tr('கடைசி விற்பனை', 'Last sale'), tr('சிறந்த டிசைன்', 'Best designs'), tr('சிறந்த சைஸ்', 'Best sizes')].map(th)}</tr></thead>
          <tbody>{shops.rows.length === 0 ? <EmptyRow cols={10} text={tr('ஷோரூம் பதிவு இல்லை.', 'No showroom records.')} /> : shops.rows.map(r => (
            <tr key={r.name} style={{ borderBottom: '1px solid #e2e8f0' }}>
              <td style={{ ...styles.td, fontWeight: 'bold' }}>{r.name}</td><td style={styles.td}>{pc(r.stock)}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{pc(r.sold)}</td><td style={styles.td}>{pc(r.sent)}</td><td style={styles.td}>{r.perDay.toFixed(1)}</td>
              <td style={{ ...styles.td, color: r.cover < 20 ? '#b91c1c' : r.cover > 120 ? '#b45309' : '#166534', fontWeight: 'bold' }}>{cov(r.cover)}</td><td style={{ ...styles.td, color: r.stuck > 0 ? '#b91c1c' : undefined }}>{pc(r.stuck)}</td><td style={styles.td}>{r.lastSale || '-'}</td><td style={{ ...styles.td, fontSize: 12 }}>{r.top || '-'}</td><td style={{ ...styles.td, fontSize: 12 }}>{r.sz || '-'}</td></tr>))}</tbody>
        </TableWrap>
        {secTitle(tr('🔄 ஸ்டாக் மாற்றப் பரிந்துரை (தேங்கிய / மிகுதி ஸ்டாக் → வேகமாக விற்கும் ஷோரூம்)', '🔄 Stock transfer suggestions (surplus / stuck stock → fast-selling showroom)'))}
        <TableWrap minWidth={520}>
          <thead><tr style={head('#0369a1')}>{[tr('டிசைன்', 'Design'), tr('இங்கிருந்து', 'From'), tr('இங்கு', 'To'), tr('பீஸ்', 'Pcs')].map(th)}</tr></thead>
          <tbody>{shops.sug.length === 0 ? <EmptyRow cols={4} text={tr('இப்போது மாற்றப் பரிந்துரை இல்லை.', 'No transfers to suggest right now.')} /> : shops.sug.map((s, i) => (
            <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{s.item}</td><td style={styles.td}>{s.from}</td><td style={styles.td}>{s.to}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{s.qty}</td></tr>))}</tbody>
        </TableWrap>
        {note(tr('இது ERP-யில் பதிவான ஷோரூம் மாற்றம் / விற்பனை பதிவுகளை மட்டும் வைத்து கணக்கிடப்படுகிறது; Busy-யிலிருந்து ஏற்றிய ஷோரூம் ஸ்டாக் இதில் சேராது. பரிந்துரை: ஒரு ஷோரூமில் 45 நாளுக்கு மேல் போதுமான ஸ்டாக் இருந்து, இன்னொன்றில் 20 நாளுக்குள் தீரும் நிலை இருந்தால் மட்டும்.', 'Calculated only from showroom transfer / sale records entered in the ERP; showroom stock uploaded from Busy is not included. A transfer is suggested only when one showroom holds more than 45 days of stock while another will run out within 20 days.'))}
      </div>)}
    </div>
  );
}
