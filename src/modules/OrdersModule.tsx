import { useCallback, useEffect, useMemo, useState } from 'react';
import { errMsg, fetchAll } from '../lib/supabase';
import { fmtDate, normalizeRole, pcs as fmtPcs } from '../lib/helpers';
import { loadSlipsAll, type PackingSlip } from '../lib/packingSlip';
import { loadParties, type Party } from '../lib/parties';
import { loadCompany, emptyCompany, type Company } from '../lib/company';
import { loadBatchNames } from '../lib/batchNames';
import { logAction } from '../lib/audit';
import { isOffline, OFFLINE_MSG } from '../lib/net';
import { loadOrders, claimOrder, rejectOrder, cancelOrder, confirmReceived, effectiveStatus, orderDoc, orderPcs, orderValue, STATUS_LABEL, PREFILL_KEY, NEW_ORDER_KEY, ORDER_ITEM_KEY, type Order, type OrderStatus } from '../lib/orders';
import ShareBar from '../components/ShareBar';
import OrderForm from './OrderForm';
import { EmptyRow, ErrorBanner, Loading, Modal, StatCard, TableWrap, notify, styles } from '../components/ui';
import type { MenuKey } from '../lib/constants';
import { NO_SIZE } from '../lib/sizeLedger';

type Filter = 'PENDING' | 'BILLED' | 'CLOSED' | 'ALL';

/**
 * Sales Orders – Sales Desk (கட்டம் 1).
 * Salesman: sees his own orders, can cancel a pending one.
 * Office / Admin: sees every order; "Approve → Slip" opens the Packing Slip form with the order rows filled in
 * (stock is reduced only when that slip is created), or Reject with a reason.
 */
export default function OrdersModule({ user, onNavigate }: { user: any; onNavigate: (m: MenuKey) => void }) {
  const role = normalizeRole(user?.role);
  const desk = role === 'ADMIN' || role === 'OFFICE';
  const me = String(user?.full_name || user?.username || '');
  const isShow = role === 'SHOWROOM';
  const myShowroom = String(user?.showroom || '');
  const [creating, setCreating] = useState<null | 'ORDER' | 'INDENT'>(null);
  const [focusItem, setFocusItem] = useState<{ model: string; design: string } | null>(null);
  const [shopNames, setShopNames] = useState<string[]>([]);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [slips, setSlips] = useState<PackingSlip[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [company, setCompany] = useState<Company>(emptyCompany());
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('PENDING');
  const [q, setQ] = useState('');
  const [view, setView] = useState<Order | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setError('');
      const [o, s] = await Promise.all([loadOrders(), loadSlipsAll()]);
      setOrders(o); setSlips(s);
    } catch (err: any) { setError('Orders ஏற்ற முடியவில்லை: ' + errMsg(err)); setOrders([]); }
  }, []);
  useEffect(() => {
    load();
    loadParties().then(setParties).catch(() => { /* optional */ });
    loadCompany().then(setCompany).catch(() => { /* optional */ });
    loadBatchNames().then(setNames).catch(() => { /* optional */ });
    if (desk) fetchAll('pommys_showrooms', '*').then(r => setShopNames(r.map((x: any) => String(x.showroom_name || '')).filter(Boolean))).catch(() => { /* optional */ });
    // opened from the Catalog's "🛒 Order" button
    try {
      if (sessionStorage.getItem(NEW_ORDER_KEY)) {
        sessionStorage.removeItem(NEW_ORDER_KEY);
        setCreating(isShow ? 'INDENT' : 'ORDER');
        const it = sessionStorage.getItem(ORDER_ITEM_KEY); sessionStorage.removeItem(ORDER_ITEM_KEY);
        if (it) { const [model, design] = it.split('|'); setFocusItem({ model, design }); }
      }
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  // the real status comes from the slips (a deleted slip opens the order again)
  const rows = useMemo(() => {
    const mine = (orders || []).filter(o => (desk ? true : isShow ? o.kind === 'INDENT' && o.showroom === myShowroom : o.by === me && o.kind !== 'INDENT'));
    return mine.map(o => ({ o, eff: effectiveStatus(o, slips) })).sort((a, b) => b.o.no.localeCompare(a.o.no));
  }, [orders, slips, desk, me, isShow, myShowroom]);

  const count = (st: OrderStatus[]) => rows.filter(r => st.includes(r.eff.status)).length;
  const shown = rows.filter(r => {
    const st = r.eff.status;
    if (filter === 'PENDING' && st !== 'SUBMITTED' && st !== 'PROCESSING') return false;
    if (filter === 'BILLED' && st !== 'BILLED') return false;
    if (filter === 'CLOSED' && st !== 'REJECTED' && st !== 'CANCELLED') return false;
    const t = q.trim().toLowerCase();
    return !t || `${r.o.no} ${r.o.party} ${r.o.by}`.toLowerCase().includes(t);
  });

  const receive = async (o: Order) => {
    if (!window.confirm(`${o.no} — சரக்கு Showroom-க்கு வந்துவிட்டதா? உறுதி செய்யவா?`)) return;
    setBusy(true);
    try { const r = await confirmReceived(o.no, me); if (!r) notify('இது ஏற்கனவே உறுதி செய்யப்பட்டது அல்லது Slip இன்னும் ஆகவில்லை.', 'err'); else { logAction(`Indent ${o.no} பெறப்பட்டது (${me})`); notify('✅ பெற்றது உறுதி செய்யப்பட்டது.'); } await load(); }
    catch (err: any) { notify('உறுதி செய்ய முடியவில்லை: ' + errMsg(err), 'err'); } finally { setBusy(false); }
  };

  const approve = async (o: Order) => {
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    setBusy(true);
    try {
      const got = await claimOrder(o.no, me);
      if (!got) { notify(`Order ${o.no}-ஐ வேறொருவர் எடுத்துள்ளார் அல்லது நிலை மாறிவிட்டது. புதுப்பிக்கிறேன்.`, 'err'); await load(); return; }
      if (slips.some(s => !s.void && s.orderNo === o.no)) { notify(`Order ${o.no}-க்கு ஏற்கனவே Slip உள்ளது.`, 'err'); await load(); return; }
      try { sessionStorage.setItem(PREFILL_KEY, o.no); } catch { /* ignore */ }
      logAction(`Order ${o.no} → Slip தொடக்கம் (${me})`);
      onNavigate('readystock');
    } catch (err: any) { notify('Order எடுக்க முடியவில்லை: ' + errMsg(err), 'err'); } finally { setBusy(false); }
  };
  const reject = async (o: Order) => {
    const reason = window.prompt(`Order ${o.no} (${o.party}) ஏன் Reject? (காரணம்)`, '');
    if (reason === null) return;
    if (!reason.trim()) return notify('காரணம் உள்ளிடவும்.', 'err');
    setBusy(true);
    try {
      const r = await rejectOrder(o.no, me, reason.trim());
      if (!r) notify('நிலை மாறிவிட்டது; Reject ஆகவில்லை.', 'err'); else { logAction(`Order ${o.no} Reject: ${reason.trim()}`); notify(`Order ${o.no} Reject செய்யப்பட்டது.`); }
      await load();
    } catch (err: any) { notify('Reject தோல்வி: ' + errMsg(err), 'err'); } finally { setBusy(false); }
  };
  const cancel = async (o: Order) => {
    if (!window.confirm(`Order ${o.no} (${o.party}) Cancel செய்யவா?`)) return;
    setBusy(true);
    try {
      const r = await cancelOrder(o.no, me);
      if (!r) notify('நிலை மாறிவிட்டது; Cancel ஆகவில்லை.', 'err'); else { logAction(`Order ${o.no} Cancel`); notify(`Order ${o.no} Cancel செய்யப்பட்டது.`); }
      await load();
    } catch (err: any) { notify('Cancel தோல்வி: ' + errMsg(err), 'err'); } finally { setBusy(false); }
  };

  if (orders === null) return <Loading />;
  const tab = (f: Filter, label: string) => (
    <button type="button" onClick={() => setFilter(f)} style={{ ...styles.secondaryBtn, ...(filter === f ? { background: '#0f172a', color: 'white' } : {}), padding: '6px 12px', fontSize: 13 }}>{label}</button>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {error && <ErrorBanner message={error} onRetry={load} />}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <StatCard label="PENDING (Approve தேவை)" value={count(['SUBMITTED', 'PROCESSING'])} color="#d97706" onClick={() => setFilter('PENDING')} />
        <StatCard label="BILLED" value={count(['BILLED'])} color="#059669" onClick={() => setFilter('BILLED')} />
        <StatCard label="REJECTED / CANCELLED" value={count(['REJECTED', 'CANCELLED'])} color="#dc2626" onClick={() => setFilter('CLOSED')} />
      </div>

      {creating && <OrderForm user={user} kind={creating} showroom={isShow ? myShowroom : undefined} showrooms={shopNames} focusItem={focusItem} onCancel={() => { setCreating(null); setFocusItem(null); }} onDone={async o => { setCreating(null); setFocusItem(null); await load(); setView(o); }} />}

      <div style={styles.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <h4 style={{ margin: 0, color: '#0f172a' }}>📝 {desk ? 'Sales Desk — Orders & Indents' : isShow ? `🏬 ${myShowroom} — Indents` : 'என் Orders'}</h4>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!isShow && <button type="button" onClick={() => setCreating('ORDER')} style={styles.primaryBtn}>➕ புதிய Order</button>}
            {(desk || isShow) && <button type="button" onClick={() => setCreating('INDENT')} style={{ ...styles.primaryBtn, background: '#6d28d9' }}>🏬 புதிய Showroom Indent</button>}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          {tab('PENDING', 'Pending')}{tab('BILLED', 'Billed')}{tab('CLOSED', 'Rejected / Cancelled')}{tab('ALL', 'எல்லாம்')}
          <input type="text" placeholder="🔍 Order No / Party / எடுத்தவர்" value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, maxWidth: 260 }} />
        </div>
        <TableWrap minWidth={820}>
          <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Order No', 'Date', 'Party / Showroom', 'எடுத்தவர்', 'Pcs', 'மதிப்பு ₹', 'நிலை', 'Action'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>
            {shown.length === 0 && <EmptyRow cols={8} text={filter === 'PENDING' ? 'Pending Order எதுவும் இல்லை.' : 'Order எதுவும் இல்லை.'} />}
            {shown.map(({ o, eff }) => {
              const st = STATUS_LABEL[eff.status];
              const locked = eff.status === 'PROCESSING' && o.lockedBy && o.lockedBy !== me;
              const canTake = desk && (eff.status === 'SUBMITTED' || (eff.status === 'PROCESSING' && (o.lockedBy === me || Date.now() - Date.parse(o.lockedAt || '') > 10 * 60 * 1000)));
              return (
                <tr key={o.no} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}><b>{o.no}</b>{o.kind === 'INDENT' && <div style={{ fontSize: 10, color: '#6d28d9', fontWeight: 'bold' }}>INDENT</div>}</td>
                  <td style={styles.td}>{fmtDate(o.date)}</td>
                  <td style={styles.td}>{o.party}</td>
                  <td style={styles.td}>{o.by}</td>
                  <td style={styles.td}>{fmtPcs(orderPcs(o))}</td>
                  <td style={styles.td}>{o.kind !== 'INDENT' && orderValue(o) ? orderValue(o).toFixed(2) : '-'}</td>
                  <td style={styles.td}>
                    <span style={{ background: st.bg, color: st.color, padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 'bold' }}>{st.text}</span>
                    {eff.slipNo && <div style={{ fontSize: 11, color: '#166534' }}>Slip {eff.slipNo}</div>}
                    {o.kind === 'INDENT' && eff.status === 'BILLED' && <div style={{ fontSize: 11, color: o.received ? '#166534' : '#b45309' }}>{o.received ? `✔ பெறப்பட்டது (${o.received.by})` : '⏳ Showroom-க்கு அனுப்பப்பட்டது'}</div>}
                    {eff.reopened && <div style={{ fontSize: 11, color: '#b45309' }}>Slip நீக்கப்பட்டது — மீண்டும் உருவாக்கலாம்</div>}
                    {locked && <div style={{ fontSize: 11, color: '#1e40af' }}>{o.lockedBy} எடுத்துள்ளார்</div>}
                    {o.status === 'REJECTED' && o.reason && <div style={{ fontSize: 11, color: '#991b1b' }}>காரணம்: {o.reason}</div>}
                  </td>
                  <td style={styles.td}>
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                      <button type="button" aria-label={`View ${o.no}`} onClick={() => setView(o)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 11 }}>👁 பார்</button>
                      {isShow && o.kind === 'INDENT' && eff.status === 'BILLED' && !o.received && <button type="button" aria-label={`Receive ${o.no}`} disabled={busy} onClick={() => receive(o)} style={{ ...styles.successBtn, padding: '4px 10px', fontSize: 11 }}>📦 பெற்றேன்</button>}
                      {canTake && <button type="button" aria-label={`Approve ${o.no}`} disabled={busy} onClick={() => approve(o)} style={{ ...styles.successBtn, padding: '4px 10px', fontSize: 11 }}>✅ Approve → Slip</button>}
                      {desk && eff.status === 'SUBMITTED' && <button type="button" aria-label={`Reject ${o.no}`} disabled={busy} onClick={() => reject(o)} style={{ ...styles.dangerBtn, fontSize: 11 }}>❌ Reject</button>}
                      {eff.status === 'SUBMITTED' && (desk || o.by === me) && <button type="button" aria-label={`Cancel ${o.no}`} disabled={busy} onClick={() => cancel(o)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 11 }}>🗑 Cancel</button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableWrap>
      </div>

      {view && (
        <Modal onClose={() => setView(null)}>
          <div style={{ textAlign: 'left', maxHeight: '80vh', overflowY: 'auto' }}>
            <h4 style={{ margin: '0 0 4px 0' }}>📝 {view.no} — {view.party}</h4>
            <div style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>{fmtDate(view.date)} • எடுத்தவர்: {view.by}{view.expected ? ` • எதிர்பார்ப்பு: ${fmtDate(view.expected)}` : ''}</div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead><tr style={{ background: '#f1f5f9' }}>{['Item', 'Design', 'Colour', 'Size', 'Qty', view.kind === 'INDENT' ? 'MRP' : 'Rate'].map(h => <th key={h} style={{ padding: 4, textAlign: 'left' }}>{h}</th>)}</tr></thead>
              <tbody>{view.lines.map((l, i) => (
                <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={{ padding: 4 }}>{names[l.batch] || l.model}{l.remark && <div style={{ fontSize: 11, color: '#b45309' }}>📝 {l.remark}</div>}</td><td style={{ padding: 4 }}>{l.design === '-' ? '' : l.design}</td><td style={{ padding: 4 }}>{l.color === '-' ? '' : l.color}</td>
                  <td style={{ padding: 4 }}>{l.size === NO_SIZE ? '—' : l.size}</td><td style={{ padding: 4 }}><b>{l.qty}</b></td><td style={{ padding: 4 }}>{(view.kind === 'INDENT' ? l.mrp : l.rate) || '-'}</td>
                </tr>))}</tbody>
            </table>
            <div style={{ marginTop: 8, fontSize: 13 }}><b>மொத்தம்: {orderPcs(view)} Pcs</b>{view.kind !== 'INDENT' && orderValue(view) ? ` • ₹ ${orderValue(view).toFixed(2)}` : ''}</div>
            {view.note && <div style={{ marginTop: 4, fontSize: 12, color: '#475569' }}>Note: {view.note}</div>}
            {(view.events || []).length > 0 && (
              <div style={{ marginTop: 10, fontSize: 11, color: '#64748b' }}>
                {(view.events || []).map((e, i) => <div key={i}>{new Date(e.at).toLocaleString('en-IN')} — {e.t} ({e.by}){e.note ? ` : ${e.note}` : ''}</div>)}
              </div>
            )}
            <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <ShareBar doc={orderDoc(view, company, parties, names)} phone={view.partyPhone} />
              <button type="button" onClick={() => setView(null)} style={styles.secondaryBtn}>மூடு</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
