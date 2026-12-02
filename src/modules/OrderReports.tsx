import { useEffect, useMemo, useState } from 'react';
import { errMsg } from '../lib/supabase';
import { fmtDate, todayStr } from '../lib/helpers';
import { loadOrders, orderBalance, effectiveStatus, orderPcs, orderValue, type Order } from '../lib/orders';
import { loadSlipsAll, type PackingSlip } from '../lib/packingSlip';
import { loadOrderStock } from '../lib/orderStock';
import { sortSizes, NO_SIZE } from '../lib/sizeLedger';
import OutstandingUpload from './OutstandingUpload';
import ShareBar from '../components/ShareBar';
import type { ShareDoc } from '../lib/share';
import { EmptyRow, ErrorBanner, Loading, StatCard, TableWrap, styles } from '../components/ui';

interface DemandRow { key: string; label: string; model: string; design: string; size: string; open: number; ready: number; wip: number; short: number }

/**
 * Order Reports (Office / Admin)
 *  1. Production Demand – pieces still to be given on open orders  vs  Ready stock  vs  pieces in production.
 *     Shortage = what must be put into production.
 *  2. Salesman-wise – who took how many orders / Pcs / ₹.
 */
export default function OrderReports({ user }: { user?: any }) {
  const [tab, setTab] = useState<'DEMAND' | 'SALESMAN' | 'OUTSTANDING'>('DEMAND');
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [slips, setSlips] = useState<PackingSlip[]>([]);
  const [demand, setDemand] = useState<DemandRow[]>([]);
  const [error, setError] = useState('');
  const [from, setFrom] = useState(''); const [to, setTo] = useState(todayStr());
  const [onlyShort, setOnlyShort] = useState(false);

  const load = async () => {
    try {
      setError('');
      const [o, s, rd, wp] = await Promise.all([loadOrders(), loadSlipsAll(), loadOrderStock('READY'), loadOrderStock('WIP')]);
      const ready = new Map<string, number>(), wip = new Map<string, number>(), lab = new Map<string, string>();
      const add = (m: Map<string, number>, d: typeof rd) => d.stock.forEach(x => { const k = `${x.r.model_name || '-'}|${d.designOf(x.r)}|${x.size}`; m.set(k, (m.get(k) || 0) + x.left); if (!lab.has(k)) lab.set(k, d.labelOf(x)); });
      add(ready, rd); add(wip, wp);
      const open = new Map<string, { model: string; design: string; size: string; n: number }>();
      o.forEach(x => {
        const ef = effectiveStatus(x, s);
        if (ef.status === 'REJECTED' || ef.status === 'CANCELLED' || ef.status === 'BILLED') return;
        orderBalance(x, s).filter(b => b.left > 0).forEach(b => { const r = open.get(b.key); if (r) r.n += b.left; else open.set(b.key, { model: b.model, design: b.design, size: b.size, n: b.left }); });
      });
      const rows: DemandRow[] = Array.from(open.entries()).map(([key, v]) => {
        const r = ready.get(key) || 0, w = wip.get(key) || 0;
        return { key, label: lab.get(key) || `${v.model} · ${v.design}`, model: v.model, design: v.design, size: v.size, open: v.n, ready: r, wip: w, short: Math.max(0, v.n - r - w) };
      }).sort((a, b) => a.label.localeCompare(b.label) || sortSizes(a.size, b.size));
      setOrders(o); setSlips(s); setDemand(rows);
    } catch (e: any) { setError('அறிக்கை ஏற்ற முடியவில்லை: ' + errMsg(e)); setOrders([]); }
  };
  useEffect(() => { load(); }, []);

  const shownDemand = demand.filter(r => !onlyShort || r.short > 0);
  const totals = demand.reduce((a, r) => ({ open: a.open + r.open, short: a.short + r.short }), { open: 0, short: 0 });
  const sz = (s: string) => (s === NO_SIZE ? '—' : s);

  const sales = useMemo(() => {
    const m = new Map<string, { who: string; role: string; orders: number; pcs: number; value: number; billed: number; pending: number; closed: number }>();
    (orders || []).filter(o => o.kind !== 'INDENT' && (!from || o.date >= from) && (!to || o.date <= to)).forEach(o => {
      const k = `${o.by}|${o.byRole}`;
      const r = m.get(k) || { who: o.by, role: o.byRole, orders: 0, pcs: 0, value: 0, billed: 0, pending: 0, closed: 0 };
      const ef = effectiveStatus(o, slips);
      if (ef.status === 'REJECTED' || ef.status === 'CANCELLED') r.closed += 1;
      else { r.orders += 1; r.pcs += orderPcs(o); r.value += orderValue(o); const bal = orderBalance(o, slips); r.billed += bal.reduce((a, b) => a + Math.min(b.billed, b.ordered), 0); r.pending += ef.left; }
      m.set(k, r);
    });
    return Array.from(m.values()).sort((a, b) => b.pcs - a.pcs);
  }, [orders, slips, from, to]);

  const demandDoc: ShareDoc = {
    title: 'Production Demand — Order vs Stock', subtitle: fmtDate(todayStr()), headers: ['S.N', 'Item', 'Size', 'Open Order Pcs', 'Ready Stock', 'Production-ல்', 'Production-ல் போட வேண்டியது'],
    rows: shownDemand.map((r, i) => [i + 1, r.label, sz(r.size), r.open, r.ready, r.wip, r.short]),
    footer: [`மொத்த Open Order: ${totals.open} Pcs • Production-ல் போட வேண்டியது: ${totals.short} Pcs`]
  };
  const rs = (n: number) => n.toFixed(2);
  const salesDoc: ShareDoc = {
    title: 'Salesman-wise Order Report', subtitle: `${from ? fmtDate(from) : 'தொடக்கம்'} – ${to ? fmtDate(to) : 'இன்று'}`, headers: ['S.N', 'Salesman', 'Orders', 'Pcs', 'மதிப்பு ₹', 'அனுப்பியது', 'Pending', 'Reject / Cancel'],
    rows: sales.map((r, i) => [i + 1, r.role === 'CUSTOMER' ? `${r.who} (Customer)` : r.who, r.orders, r.pcs, rs(r.value), r.billed, r.pending, r.closed]),
    footer: [`மொத்தம்: ${sales.reduce((a, r) => a + r.orders, 0)} Orders • ${sales.reduce((a, r) => a + r.pcs, 0)} Pcs • ₹ ${rs(sales.reduce((a, r) => a + r.value, 0))}`]
  };

  if (orders === null) return <Loading />;
  const tabBtn = (k: 'DEMAND' | 'SALESMAN' | 'OUTSTANDING', t: string) => <button type="button" onClick={() => setTab(k)} style={{ ...styles.secondaryBtn, ...(tab === k ? { background: '#0f172a', color: 'white' } : {}), padding: '6px 14px' }}>{t}</button>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {error && <ErrorBanner message={error} onRetry={load} />}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{tabBtn('DEMAND', '🏭 Production Demand')}{tabBtn('SALESMAN', '🧑‍💼 Salesman-wise Orders')}{tabBtn('OUTSTANDING', '💰 Outstanding (Busy)')}<button type="button" onClick={load} style={styles.secondaryBtn}>🔄 புதுப்பி</button></div>

      {tab === 'OUTSTANDING' ? <OutstandingUpload user={user} /> : tab === 'DEMAND' ? (
        <div style={styles.card}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 12 }}>
            <StatCard label="OPEN ORDER PCS" value={totals.open} color="#d97706" />
            <StatCard label="PRODUCTION-ல் போட வேண்டியது" value={totals.short} color="#dc2626" />
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
            <label style={{ fontSize: 13 }}><input type="checkbox" checked={onlyShort} onChange={e => setOnlyShort(e.target.checked)} /> பற்றாக்குறை உள்ளவை மட்டும்</label>
            <ShareBar doc={demandDoc} />
          </div>
          <div style={{ fontSize: 11, color: '#64748b', marginBottom: 6 }}>பற்றாக்குறை = Open Order − Ready Stock − Production-ல் உள்ளவை. (Open Order = இன்னும் அனுப்ப வேண்டிய Pcs; Reject / Cancel / முழுதும் அனுப்பியவை சேராது.)</div>
          <TableWrap minWidth={720}>
            <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Item', 'Size', 'Open Order', 'Ready Stock', 'Production-ல்', 'போட வேண்டியது'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>
              {shownDemand.length === 0 && <EmptyRow cols={6} text="Open Order எதுவும் இல்லை." />}
              {shownDemand.map(r => (
                <tr key={r.key} style={{ borderBottom: '1px solid #e2e8f0', background: r.short > 0 ? '#fef2f2' : 'white' }}>
                  <td style={styles.td}><b>{r.label}</b><div style={{ fontSize: 11, color: '#64748b' }}>{r.model}</div></td>
                  <td style={{ ...styles.td, fontWeight: 'bold' }}>{sz(r.size)}</td>
                  <td style={styles.td}>{r.open}</td>
                  <td style={{ ...styles.td, color: r.ready > 0 ? '#059669' : '#94a3b8' }}>{r.ready}</td>
                  <td style={{ ...styles.td, color: r.wip > 0 ? '#c2410c' : '#94a3b8' }}>{r.wip}</td>
                  <td style={{ ...styles.td, fontWeight: 'bold', color: r.short > 0 ? '#b91c1c' : '#059669' }}>{r.short > 0 ? r.short : '✔ போதும்'}</td>
                </tr>))}
            </tbody>
          </TableWrap>
        </div>
      ) : (
        <div style={styles.card}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
            <label style={{ fontSize: 13 }}>From <input type="date" aria-label="From Date" value={from} onChange={e => setFrom(e.target.value)} style={styles.input} /></label>
            <label style={{ fontSize: 13 }}>To <input type="date" aria-label="To Date" value={to} onChange={e => setTo(e.target.value)} style={styles.input} /></label>
            <ShareBar doc={salesDoc} />
          </div>
          <TableWrap minWidth={720}>
            <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Salesman', 'Orders', 'Pcs', 'மதிப்பு ₹', 'அனுப்பியது', 'Pending', 'Reject / Cancel'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>
              {sales.length === 0 && <EmptyRow cols={7} text="இந்த காலத்தில் Order இல்லை." />}
              {sales.map(r => (
                <tr key={`${r.who}|${r.role}`} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}><b>{r.who}</b>{r.role === 'CUSTOMER' && <div style={{ fontSize: 10, color: '#15803d', fontWeight: 'bold' }}>🛍️ Customer (சுய Order)</div>}</td>
                  <td style={styles.td}>{r.orders}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{r.pcs}</td><td style={styles.td}>{rs(r.value)}</td>
                  <td style={{ ...styles.td, color: '#059669' }}>{r.billed}</td><td style={{ ...styles.td, color: '#d97706' }}>{r.pending}</td><td style={{ ...styles.td, color: '#991b1b' }}>{r.closed}</td>
                </tr>))}
            </tbody>
          </TableWrap>
        </div>
      )}
    </div>
  );
}
