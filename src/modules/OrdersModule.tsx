import { useCallback, useEffect, useMemo, useState } from 'react';
import { once } from '../lib/once';
import { errMsg, fetchAll } from '../lib/supabase';
import { fmtDate, normalizeRole, pcs as fmtPcs, downloadCsv, todayStr } from '../lib/helpers';
import { loadSlipsAll, type PackingSlip } from '../lib/packingSlip';
import { loadParties, type Party } from '../lib/parties';
import { loadCompany, emptyCompany, type Company } from '../lib/company';
import { loadShowroomNames } from '../lib/showroomStock';
import { loadBatchNames } from '../lib/batchNames';
import { logAction } from '../lib/audit';
import { isOffline, OFFLINE_MSG } from '../lib/net';
import { loadOrders, claimOrder, rejectOrder, cancelOrder, editOrder, confirmReceived, approveBySalesman, releaseWip, orderBalance, effectiveStatus, orderDoc, orderPcs, orderValue, STATUS_LABEL, PREFILL_KEY, type Order, type OrderStatus } from '../lib/orders';
import ShareBar from '../components/ShareBar';
import OrderPicker, { COLOUR_PREFS } from './OrderPicker';
import { loadOrderStock, type OrderStock } from '../lib/orderStock';
import { loadOutstanding, outstandingFor, type Outstanding } from '../lib/outstanding';
import type { SlipLine } from '../lib/packingSlip';
import { EmptyRow, ErrorBanner, Loading, Modal, StatCard, TableWrap, notify, styles, useCap, MoreRow } from '../components/ui';
import type { MenuKey } from '../lib/constants';
import { NO_SIZE } from '../lib/sizeLedger';
import { tr } from '../lib/i18n';

type Filter = 'PENDING' | 'PARTLY' | 'BILLED' | 'CLOSED' | 'ALL';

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
  const isCust = role === 'CUSTOMER';
  const isSales = role === 'SALESMAN';
  const isAdmin = role === 'ADMIN';
  const myParty = String(user?.party || '');
  const staff = desk || isSales;
  const [os, setOs] = useState<Outstanding>([]);
  const [readyMap, setReadyMap] = useState<Map<string, number>>(new Map());
  const myShowroom = String(user?.showroom || '');
  const [addStock, setAddStock] = useState<OrderStock | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [draft, setDraft] = useState<{ lines: SlipLine[]; note: string; expected: string } | null>(null);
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
    } catch (err: any) { setError(tr('ஆர்டர்கள் ஏற்ற முடியவில்லை: ', 'Could not load orders: ') + errMsg(err)); setOrders([]); }
  }, []);
  useEffect(() => {
    load();
    loadParties().then(setParties).catch(() => { /* optional */ });
    loadCompany().then(setCompany).catch(() => { /* optional */ });
    loadBatchNames().then(setNames).catch(() => { /* optional */ });
    if (staff) loadOutstanding().then(setOs).catch(() => { /* optional */ });
    if (desk) loadOrderStock().then(d => { const m = new Map<string, number>(); d.stock.forEach(x => { const k = `${x.r.model_name || '-'}|${d.designOf(x.r)}|${x.size}`; m.set(k, (m.get(k) || 0) + x.left); }); setReadyMap(m); }).catch(() => { /* optional */ });
    if (desk) loadShowroomNames().then(setShopNames).catch(() => { /* optional */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  // the real status comes from the slips (a deleted slip opens the order again)
  const rows = useMemo(() => {
    const mine = (orders || []).filter(o => (desk ? true : isShow ? o.kind === 'INDENT' && o.showroom === myShowroom : isCust ? o.kind !== 'INDENT' && ((myParty && o.party === myParty) || o.by === me) : (o.by === me && o.kind !== 'INDENT') || (isSales && o.byRole === 'CUSTOMER')));
    return mine.map(o => ({ o, eff: effectiveStatus(o, slips) })).sort((a, b) => b.o.no.localeCompare(a.o.no));
  }, [orders, slips, desk, me, isShow, isCust, isSales, myParty, myShowroom]);

  // a customer's own order must first be approved by the Salesman (Admin may approve at any stage)
  const needSM = (o: Order, st: OrderStatus) => o.byRole === 'CUSTOMER' && !o.salesmanOk && st === 'SUBMITTED';
  /** some of the still-pending pieces are now in the godown */
  const readyNow = (o: Order) => orderBalance(o, slips).some(b => b.left > 0 && (readyMap.get(b.key) || 0) > 0);

  const count = (st: OrderStatus[]) => rows.filter(r => st.includes(r.eff.status)).length;
  const [cap, moreRows] = useCap();
  const shown = rows.filter(r => {
    const st = r.eff.status;
    if (filter === 'PENDING' && st !== 'SUBMITTED' && st !== 'PROCESSING') return false;
    if (filter === 'PARTLY' && st !== 'PARTLY') return false;
    if (filter === 'BILLED' && st !== 'BILLED') return false;
    if (filter === 'CLOSED' && st !== 'REJECTED' && st !== 'CANCELLED') return false;
    const t = q.trim().toLowerCase();
    return !t || `${r.o.no} ${r.o.party} ${r.o.by}`.toLowerCase().includes(t);
  });

  const saveEdit = once('OrdersModule.tsx:saveEdit:96', async (o: Order) => {
    if (!draft) return;
    if (draft.lines.length === 0) return notify(tr('குறைந்தது ஒரு வரி இருக்க வேண்டும் (இல்லையெனில் நிராகரி / ரத்து செய்யவும்).', 'At least one row is needed (otherwise Reject / Cancel).'), 'err');
    if (draft.lines.some(l => !(l.qty >= 1))) return notify(tr('எல்லா வரிகளிலும் பீஸ் 1 அல்லது அதற்கு மேல் இருக்க வேண்டும்.', 'Every row needs 1 or more Pcs.'), 'err');
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    setBusy(true);
    try {
      const before = orderPcs(o), after = draft.lines.reduce((a, l) => a + l.qty, 0);
      const r = await editOrder(o.no, me, { lines: draft.lines, note: draft.note.trim(), expected: draft.expected }, tr(`பீஸ் ${before} → ${after}, வரிகள் ${o.lines.length} → ${draft.lines.length}`, `Pcs ${before} → ${after}, lines ${o.lines.length} → ${draft.lines.length}`));
      if (!r) { notify(tr('நிலை மாறிவிட்டது; மாற்றம் சேமிக்கப்படவில்லை.', 'The status has changed; your edit was not saved.'), 'err'); await load(); return; }
      logAction(`Order ${o.no} திருத்தம் (${me}): Pcs ${before} → ${after}`);
      notify(tr('✅ ஆர்டர் திருத்தம் சேமிக்கப்பட்டது.', '✅ Order edit saved.'));
      setDraft(null); setView(r); await load();
    } catch (err: any) { notify(tr('சேமிக்க முடியவில்லை: ', 'Could not save: ') + errMsg(err), 'err'); } finally { setBusy(false); }
  });
  const receive = once('OrdersModule.tsx:receive:111', async (o: Order) => {
    if (!window.confirm(tr(`${o.no} — சரக்கு ஷோரூமுக்கு வந்துவிட்டதா? உறுதி செய்யவா?`, `${o.no} — has the stock reached the Showroom? Confirm?`))) return;
    setBusy(true);
    try { const r = await confirmReceived(o.no, me); if (!r) notify(tr('இது ஏற்கனவே உறுதி செய்யப்பட்டது அல்லது சீட்டு இன்னும் ஆகவில்லை.', 'Already confirmed, or the slip is not made yet.'), 'err'); else { logAction(`Indent ${o.no} பெறப்பட்டது (${me})`); notify(tr('✅ பெற்றது உறுதி செய்யப்பட்டது.', '✅ Receipt confirmed.')); } await load(); }
    catch (err: any) { notify(tr('உறுதி செய்ய முடியவில்லை: ', 'Could not confirm: ') + errMsg(err), 'err'); } finally { setBusy(false); }
  });

  const approve = once('OrdersModule.tsx:approve:118', async (o: Order) => {
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    setBusy(true);
    try {
      const got = await claimOrder(o.no, me, isAdmin);
      if (!got) { notify(tr(`ஆர்டர் ${o.no}-ஐ வேறொருவர் எடுத்துள்ளார் அல்லது நிலை மாறிவிட்டது. புதுப்பிக்கிறேன்.`, `Order ${o.no} was taken by someone else or its status changed. Refreshing.`), 'err'); await load(); return; }
      try { sessionStorage.setItem(PREFILL_KEY, o.no); } catch { /* ignore */ }
      logAction(`Order ${o.no} → Slip தொடக்கம் (${me})`);
      onNavigate('readystock');
    } catch (err: any) { notify(tr('ஆர்டரை எடுக்க முடியவில்லை: ', 'Could not take the order: ') + errMsg(err), 'err'); } finally { setBusy(false); }
  });
  const salesmanOk = once('OrdersModule.tsx:salesmanOk:129', async (o: Order) => {
    setBusy(true);
    try { const r = await approveBySalesman(o.no, me); if (!r) notify(tr('நிலை மாறிவிட்டது; ஏற்கப்படவில்லை.', 'The status has changed; not approved.'), 'err'); else { logAction(`Order ${o.no} Salesman Approve (${me})`); notify(tr(`✅ ${o.no} விற்பனையாளர் ஏற்றார் — இனி அலுவலகம் சீட்டு போடும்.`, `✅ ${o.no} approved by the Salesman — the office will now make the slip.`)); } await load(); if (view?.no === o.no) setView(null); }
    catch (err: any) { notify(tr('ஏற்பு தோல்வி: ', 'Approve failed: ') + errMsg(err), 'err'); } finally { setBusy(false); }
  });
  const release = once('OrdersModule.tsx:release:134', async (o: Order) => {
    if (!window.confirm(tr(`${o.no}: உற்பத்தியில் காத்திருக்கும் ${effectiveStatus(o, slips).leftWip} பீஸை விடுவிக்கவா? (அவை ஆர்டரில் இருந்து நீங்கும்; இதுவரை அனுப்பியவை அப்படியே இருக்கும்.)`, `${o.no}: release the ${effectiveStatus(o, slips).leftWip} Pcs waiting in production? (They are removed from the order; what was already sent stays.)`))) return;
    setBusy(true);
    try { const r = await releaseWip(o.no, me, slips); if (!r) notify(tr('விடுவிக்க முடியவில்லை (வேறொருவர் சீட்டு போடுகிறார் அல்லது மாற்றம் இல்லை).', 'Could not release (someone else is making a slip, or nothing to change).'), 'err'); else { logAction(`Order ${o.no} WIP Release (${me})`); notify(tr('✅ விடுவிக்கப்பட்டது.', '✅ Released.')); } await load(); setView(null); }
    catch (err: any) { notify(tr('விடுவிப்பு தோல்வி: ', 'Release failed: ') + errMsg(err), 'err'); } finally { setBusy(false); }
  });
  const reject = once('OrdersModule.tsx:reject:140', async (o: Order) => {
    const reason = window.prompt(tr(`ஆர்டர் ${o.no} (${o.party}) ஏன் நிராகரிக்கப்படுகிறது? (காரணம்)`, `Why reject Order ${o.no} (${o.party})? (reason)`), '');
    if (reason === null) return;
    if (!reason.trim()) return notify(tr('காரணத்தை உள்ளிடவும்.', 'Enter the reason.'), 'err');
    setBusy(true);
    try {
      const r = await rejectOrder(o.no, me, reason.trim());
      if (!r) notify(tr('நிலை மாறிவிட்டது; நிராகரிக்கப்படவில்லை.', 'The status has changed; not rejected.'), 'err'); else { logAction(`Order ${o.no} Reject: ${reason.trim()}`); notify(tr(`ஆர்டர் ${o.no} நிராகரிக்கப்பட்டது.`, `Order ${o.no} rejected.`)); }
      await load();
    } catch (err: any) { notify(tr('நிராகரிப்பு தோல்வி: ', 'Reject failed: ') + errMsg(err), 'err'); } finally { setBusy(false); }
  });
  const cancel = once('OrdersModule.tsx:cancel:151', async (o: Order) => {
    const reason = window.prompt(tr(`ஆர்டர் ${o.no} (${o.party}) ஏன் ரத்து செய்யப்படுகிறது? (காரணம்)`, `Why cancel Order ${o.no} (${o.party})? (reason)`), '');
    if (reason === null) return;
    if (!reason.trim()) return notify(tr('காரணத்தை உள்ளிடவும்.', 'Enter the reason.'), 'err');
    setBusy(true);
    try {
      const r = await cancelOrder(o.no, me, reason.trim());
      if (!r) notify(tr('நிலை மாறிவிட்டது; ரத்தாகவில்லை.', 'The status has changed; not cancelled.'), 'err'); else { logAction(`Order ${o.no} Cancel: ${reason.trim()}`); notify(tr(`ஆர்டர் ${o.no} ரத்து செய்யப்பட்டது.`, `Order ${o.no} cancelled.`)); }
      await load();
    } catch (err: any) { notify(tr('ரத்து தோல்வி: ', 'Cancel failed: ') + errMsg(err), 'err'); } finally { setBusy(false); }
  });

  if (orders === null) return <Loading />;
  const tab = (f: Filter, label: string) => (
    <button type="button" onClick={() => setFilter(f)} style={{ ...styles.secondaryBtn, ...(filter === f ? { background: '#0f172a', color: 'white' } : {}), padding: '6px 12px', fontSize: 13 }}>{label}</button>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {error && <ErrorBanner message={error} onRetry={load} />}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <StatCard label={tr('நிலுவை (ஏற்பு தேவை)', 'PENDING (needs approval)')} value={count(['SUBMITTED', 'PROCESSING'])} color="#d97706" onClick={() => setFilter('PENDING')} />
        <StatCard label={tr('பாதி (மீதி காத்திருக்கிறது)', 'PARTLY (balance waiting)')} value={count(['PARTLY'])} color="#7c3aed" onClick={() => setFilter('PARTLY')} />
        <StatCard label={tr('பில் ஆனவை', 'BILLED')} value={count(['BILLED'])} color="#059669" onClick={() => setFilter('BILLED')} />
        <StatCard label={tr('நிராகரித்த / ரத்தானவை', 'REJECTED / CANCELLED')} value={count(['REJECTED', 'CANCELLED'])} color="#dc2626" onClick={() => setFilter('CLOSED')} />
      </div>


      <div style={styles.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <h4 style={{ margin: 0, color: '#0f172a' }}>📝 {desk ? tr('விற்பனை மேசை — ஆர்டர் & இண்டென்ட்', 'Sales Desk — Orders & Indents') : isShow ? `🏬 ${myShowroom} — ${tr('என் இண்டென்ட்கள்', 'My Indents')}` : isCust ? tr('🛍️ என் ஆர்டர்கள்', '🛍️ My Orders') : tr('என் ஆர்டர்கள்', 'My Orders')}</h4>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => onNavigate('orderform')} style={styles.primaryBtn}>{isShow ? tr('➕ புதிய இண்டென்ட் (ஆர்டர் படிவம்)', '➕ New Indent (Order Form)') : tr('➕ புதிய ஆர்டர் (ஆர்டர் படிவம்)', '➕ New Order (Order Form)')}</button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          {tab('PENDING', tr('நிலுவை', 'Pending'))}{tab('PARTLY', tr('பாதி', 'Partly'))}{tab('BILLED', tr('பில் ஆனவை', 'Billed'))}{tab('CLOSED', tr('நிராகரிப்பு / ரத்து', 'Rejected / Cancelled'))}{tab('ALL', tr('அனைத்தும்', 'All'))}
          <input type="text" placeholder={tr('🔍 ஆர்டர் எண் / பார்ட்டி / எடுத்தவர்', '🔍 Order No / Party / taken by')} value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, maxWidth: 260 }} />
          <button type="button" disabled={shown.length === 0} style={{ ...styles.secondaryBtn, marginLeft: 'auto' }}
            onClick={() => downloadCsv(`orders-${todayStr()}.csv`, [[tr('ஆர்டர் எண்', 'Order No'), tr('தேதி', 'Date'), tr('பார்ட்டி / ஷோரூம்', 'Party / Showroom'), tr('எடுத்தவர்', 'Taken by'), tr('பீஸ்', 'Pcs'), tr('மதிப்பு ₹', 'Value ₹'), tr('நிலை', 'Status')], ...shown.map(({ o, eff }) => [o.no, o.date, o.party, o.by, orderPcs(o), o.kind !== 'INDENT' ? orderValue(o) : 0, STATUS_LABEL[eff.status].text])])}>{tr(`⬇️ CSV`, `⬇️ CSV`)}</button>
        </div>
        <TableWrap minWidth={820}>
          <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('ஆர்டர் எண்', 'Order No'), tr('தேதி', 'Date'), tr('பார்ட்டி / ஷோரூம்', 'Party / Showroom'), tr('எடுத்தவர்', 'Taken by'), tr('பீஸ்', 'Pcs'), tr('மதிப்பு ₹', 'Value ₹'), tr('நிலை', 'Status'), tr('செயல்', 'Action')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>
            {shown.length === 0 && <EmptyRow cols={8} text={filter === 'PENDING' ? tr('நிலுவை ஆர்டர் எதுவும் இல்லை.', 'No pending orders.') : tr('ஆர்டர் எதுவும் இல்லை.', 'No orders.')} />}
            {shown.slice(0, cap).map(({ o, eff }) => {
              const st = STATUS_LABEL[eff.status];
              const locked = eff.status === 'PROCESSING' && o.lockedBy && o.lockedBy !== me;
              const sm = needSM(o, eff.status);
              const canTake = desk && ((eff.status === 'SUBMITTED' && (!sm || isAdmin)) || (eff.status === 'PARTLY' && readyNow(o)) || (eff.status === 'PROCESSING' && (o.lockedBy === me || Date.now() - Date.parse(o.lockedAt || '') > 10 * 60 * 1000)));
              const late = eff.late;
              return (
                <tr key={o.no} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}><b>{o.no}</b>{o.kind === 'INDENT' && <div style={{ fontSize: 10, color: '#6d28d9', fontWeight: 'bold' }}>{tr('இண்டென்ட்', 'INDENT')}</div>}</td>
                  <td style={styles.td}>{fmtDate(o.date)}</td>
                  <td style={styles.td}>{o.party}</td>
                  <td style={styles.td}>{o.by}</td>
                  <td style={styles.td}>{fmtPcs(orderPcs(o))}</td>
                  <td style={styles.td}>{o.kind !== 'INDENT' && orderValue(o) ? orderValue(o).toFixed(2) : '-'}</td>
                  <td style={styles.td}>
                    <span style={{ background: st.bg, color: st.color, padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 'bold' }}>{st.text}</span>
                    {eff.slipNos.length > 0 && !isCust && <div style={{ fontSize: 11, color: '#166534' }}>{tr(`ஸ்லிப் ${eff.slipNos.join(', ')}`, `Slip ${eff.slipNos.join(', ')}`)}</div>}
                    {eff.leftWip > 0 && <div style={{ fontSize: 11, color: late ? '#b91c1c' : '#9a3412', fontWeight: 700 }}>🏭 {eff.leftWip} {tr('பீஸ் உற்பத்தியில் (பதிவு)', 'Pcs in production (Booked)')}{late ? tr(' ⏰ 15 நாளுக்கு மேல்', ' ⏰ over 15 days') : ''}</div>}
                    {desk && eff.status === 'PARTLY' && readyNow(o) && <div style={{ fontSize: 11, color: '#166534', fontWeight: 700 }}>{tr('📦 மீதி இருப்பு வந்துவிட்டது', '📦 Balance stock has arrived')}</div>}
                    {sm && <div style={{ fontSize: 11, color: '#b45309', fontWeight: 700 }}>{tr('⏳ விற்பனையாளர் ஏற்பு தேவை', '⏳ Salesman approval needed')}</div>}
                    {o.byRole === 'CUSTOMER' && o.salesmanOk && eff.status === 'SUBMITTED' && <div style={{ fontSize: 11, color: '#166534' }}>{tr(`✔ சேல்ஸ்மேன்: ${o.salesmanOk.by}`, `✔ Salesman: ${o.salesmanOk.by}`)}</div>}
                    {o.kind === 'INDENT' && eff.slipNos.length > 0 && <div style={{ fontSize: 11, color: o.received ? '#166534' : '#b45309' }}>{o.received ? `✔ ${tr('பெறப்பட்டது', 'Received')} (${o.received.by})` : tr('⏳ ஷோரூமுக்கு அனுப்பப்பட்டது', '⏳ Sent to the Showroom')}</div>}
                    {eff.reopened && <div style={{ fontSize: 11, color: '#b45309' }}>{tr('சீட்டு நீக்கப்பட்டது — மீண்டும் உருவாக்கலாம்', 'Slip removed — it can be made again')}</div>}
                    {locked && <div style={{ fontSize: 11, color: '#1e40af' }}>{o.lockedBy} {tr('எடுத்துள்ளார்', 'has taken it')}</div>}
                    {(o.status === 'REJECTED' || o.status === 'CANCELLED') && o.reason && <div style={{ fontSize: 11, color: '#991b1b' }}>{tr('காரணம்', 'Reason')}: {o.reason}</div>}
                  </td>
                  <td style={styles.td}>
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                      <button type="button" aria-label={tr(`பார் ${o.no}`, `View ${o.no}`)} onClick={() => setView(o)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 11 }}>{tr('👁 பார்', '👁 View')}</button>
                      {isShow && o.kind === 'INDENT' && eff.slipNos.length > 0 && !o.received && <button type="button" aria-label={tr(`பெறு ${o.no}`, `Receive ${o.no}`)} disabled={busy} onClick={() => receive(o)} style={{ ...styles.successBtn, padding: '4px 10px', fontSize: 11 }}>{tr('📦 பெற்றேன்', '📦 Received')}</button>}
                      {(isSales || isAdmin) && sm && <button type="button" aria-label={tr(`சேல்ஸ்மேன் ஒப்புதல் ${o.no}`, `Salesman Approve ${o.no}`)} disabled={busy} onClick={() => salesmanOk(o)} style={{ ...styles.primaryBtn, padding: '4px 10px', fontSize: 11 }}>{tr('👍 விற்பனையாளர் ஏற்பு', '👍 Salesman Approve')}</button>}
                      {canTake && <button type="button" aria-label={tr(`ஒப்புதல் ${o.no}`, `Approve ${o.no}`)} disabled={busy} onClick={() => approve(o)} style={{ ...styles.successBtn, padding: '4px 10px', fontSize: 11 }}>{eff.status === 'PARTLY' ? tr('✅ மீதிக்கு சீட்டு', '✅ Slip for balance') : tr('✅ ஏற்று → சீட்டு', '✅ Approve → Slip')}</button>}
                      {desk && eff.status === 'PARTLY' && eff.leftWip > 0 && <button type="button" aria-label={tr(`விடு ${o.no}`, `Release ${o.no}`)} disabled={busy} onClick={() => release(o)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 11 }}>{tr(`🔓 விடு`, `🔓 Release`)}</button>}
                      {(desk || (isSales && o.byRole === 'CUSTOMER')) && eff.status === 'SUBMITTED' && <button type="button" aria-label={tr(`நிராகரி ${o.no}`, `Reject ${o.no}`)} disabled={busy} onClick={() => reject(o)} style={{ ...styles.dangerBtn, fontSize: 11 }}>{tr('❌ நிராகரி', '❌ Reject')}</button>}
                      {eff.status === 'SUBMITTED' && (desk || (o.by === me && !(isCust && o.salesmanOk))) && <button type="button" aria-label={tr(`ரத்து ${o.no}`, `Cancel ${o.no}`)} disabled={busy} onClick={() => cancel(o)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 11 }}>{tr(`🗑 ரத்து`, `🗑 Cancel`)}</button>}
                    </div>
                  </td>
                </tr>
              );
            })}
            <MoreRow cols={8} total={shown.length} cap={cap} onMore={moreRows} />
          </tbody>
        </TableWrap>
      </div>

      {view && (
        <Modal onClose={() => { setView(null); setDraft(null); }} maxWidth={draft ? 860 : 620}>
          <div style={{ textAlign: 'left', maxHeight: '80vh', overflowY: 'auto' }}>
            <h4 style={{ margin: '0 0 4px 0' }}>📝 {view.no} — {view.party}</h4>
            <div style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>{fmtDate(view.date)} • {tr('எடுத்தவர்', 'Taken by')}: {view.by}{view.expected ? ` • ${tr('எதிர்பார்ப்பு', 'Expected')}: ${fmtDate(view.expected)}` : ''}</div>
            {staff && view.kind !== 'INDENT' && outstandingFor(os, view.party) > 0 && <div style={{ background: '#fef2f2', border: '1px solid #fca5a5', color: '#991b1b', borderRadius: 8, padding: '6px 10px', fontSize: 13, fontWeight: 700, marginBottom: 8 }}>⚠️ {tr('இந்த பார்ட்டிக்கு', 'This party has')} ₹{outstandingFor(os, view.party).toLocaleString('en-IN')} {tr('நிலுவை உள்ளது', 'outstanding')}</div>}
            {(isCust || isShow) && <OrderTimeline o={view} eff={effectiveStatus(view, slips)} slips={slips} />}
            {draft ? (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, minWidth: 700 }}>
                  <thead><tr style={{ background: '#f1f5f9' }}>{[tr('பொருள்', 'Item'), tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs'), tr('நிறம்', 'Colour'), ...(view.kind === 'INDENT' ? [] : [tr('விலை ₹', 'Rate ₹')]), tr('குறிப்பு', 'Remarks'), ''].map(h => <th key={h} style={{ padding: 4, textAlign: 'left' }}>{h}</th>)}</tr></thead>
                  <tbody>{draft.lines.map((l, i) => {
                    const set = (patch: Partial<SlipLine>) => setDraft({ ...draft, lines: draft.lines.map((x, k) => (k === i ? { ...x, ...patch } : x)) });
                    const specific = !COLOUR_PREFS.includes(l.color) && l.color !== '-' ? l.color : '';
                    return (
                      <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: 4 }}>{names[l.batch] || l.model}<div style={{ fontSize: 10, color: '#64748b' }}>{l.design === '-' ? '' : l.design}</div></td>
                        <td style={{ padding: 4, fontWeight: 'bold' }}>{l.size === NO_SIZE ? '—' : l.size}</td>
                        <td style={{ padding: 4 }}><input aria-label={tr(`பீஸ் திருத்து ${i + 1}`, `Edit Pcs ${i + 1}`)} type="number" min={1} step={1} value={l.qty || ''} onChange={e => set({ qty: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} style={{ ...styles.tblInput, width: 64 }} /></td>
                        <td style={{ padding: 4 }}>
                          <select aria-label={tr(`நிறம் திருத்து ${i + 1}`, `Edit Colour ${i + 1}`)} value={l.color} onChange={e => { const v = e.target.value; if (COLOUR_PREFS.includes(v)) set({ color: v, pref: v }); else set({ color: v, pref: undefined }); }} style={{ ...styles.tblInput, minWidth: 100 }}>
                            {COLOUR_PREFS.map(p => <option key={p} value={p}>{p}</option>)}
                            {specific && <option value={specific}>{specific}</option>}
                            {l.color === '-' && <option value="-">—</option>}
                          </select>
                        </td>
                        {view.kind !== 'INDENT' && <td style={{ padding: 4 }}><input aria-label={tr(`ரேட் திருத்து ${i + 1}`, `Edit Rate ${i + 1}`)} type="number" min={0} step="0.01" value={l.rate || ''} onChange={e => set({ rate: Math.max(0, Number(e.target.value) || 0) })} style={{ ...styles.tblInput, width: 80 }} /></td>}
                        <td style={{ padding: 4 }}><input aria-label={tr(`குறிப்பு திருத்து ${i + 1}`, `Edit Remark ${i + 1}`)} value={l.remark || ''} onChange={e => set({ remark: e.target.value || undefined })} style={{ ...styles.tblInput, minWidth: 120 }} /></td>
                        <td style={{ padding: 4 }}><button type="button" aria-label={tr(`வரியை நீக்கு ${i + 1}`, `Delete line ${i + 1}`)} onClick={() => setDraft({ ...draft, lines: draft.lines.filter((_, k) => k !== i) })} style={styles.dangerBtn}>✕</button></td>
                      </tr>);
                  })}</tbody>
                </table>
                <div style={{ marginTop: 10 }}>
                  <button type="button" aria-label={tr('ஆர்டரில் பொருள் சேர்', 'Add Item To Order')} onClick={async () => { setAddOpen(o => !o); if (!addStock) { try { setAddStock(await loadOrderStock()); } catch (err: any) { notify(tr('இருப்பு ஏற்ற முடியவில்லை: ', 'Could not load stock: ') + errMsg(err), 'err'); setAddOpen(false); } } }} style={{ ...styles.secondaryBtn, padding: '6px 12px' }}>{addOpen ? tr('▲ பொருள் சேர்ப்பதை மூடு', '▲ Close add item') : tr('➕ புதிய பொருள் சேர்', '➕ Add new item')}</button>
                  {addOpen && (addStock
                    ? <div style={{ marginTop: 8, border: '2px solid #bfdbfe', borderRadius: 10, padding: 10, background: '#f8fbff' }}><OrderPicker hideLines mode={view.kind === 'INDENT' ? 'showroom' : 'customer'} stock={addStock.stock} labelOf={addStock.labelOf} colorOf={addStock.colorOf} designOf={addStock.designOf} infoOf={addStock.infoOf} lines={draft.lines} onChange={ls => setDraft({ ...draft, lines: ls })} /></div>
                    : <div style={{ marginTop: 8, fontSize: 12, color: '#64748b' }}>{tr('⏳ இருப்பு ஏற்றுகிறது...', '⏳ Loading stock...')}</div>)}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8, marginTop: 8 }}>
                  <input aria-label={tr('குறிப்பைத் திருத்து', 'Edit Note')} value={draft.note} placeholder={tr('குறிப்பு', 'Note')} onChange={e => setDraft({ ...draft, note: e.target.value })} style={styles.input} />
                  <input aria-label={tr('எதிர்பார்க்கும் தேதியைத் திருத்து', 'Edit Expected Date')} type="date" value={draft.expected} onChange={e => setDraft({ ...draft, expected: e.target.value })} style={styles.input} />
                </div>
                <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                  <button type="button" aria-label={tr('திருத்தம் சேமி', 'Save Edit')} disabled={busy} onClick={() => saveEdit(view)} style={styles.successBtn}>{tr('💾 திருத்தம் சேமி', '💾 Save edit')}</button>
                  <button type="button" onClick={() => setDraft(null)} style={styles.secondaryBtn}>{tr('ரத்து', 'Cancel')}</button>
                </div>
              </div>
            ) : (
              <>
            <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, minWidth: 360 }}>
              <thead><tr style={{ background: '#f1f5f9' }}>{[tr('பொருள்', 'Item'), tr('டிசைன்', 'Design'), tr('நிறம்', 'Colour'), tr('சைஸ்', 'Size'), tr('எண்ணிக்கை', 'Qty'), view.kind === 'INDENT' ? 'MRP' : tr('விலை', 'Rate')].map(h => <th key={h} style={{ padding: 4, textAlign: 'left' }}>{h}</th>)}</tr></thead>
              <tbody>{view.lines.map((l, i) => (
                <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={{ padding: 4 }}>{names[l.batch] || l.model}{l.remark && <div style={{ fontSize: 11, color: '#b45309' }}>📝 {l.remark}</div>}{l.src === 'WIP' && <div style={{ fontSize: 11, color: '#c2410c', fontWeight: 700 }}>{tr('🏭 உற்பத்தியில் (பதிவு)', '🏭 In production (Booked)')}</div>}</td><td style={{ padding: 4 }}>{l.design === '-' ? '' : l.design}</td><td style={{ padding: 4 }}>{l.color === '-' ? '' : l.color}</td>
                  <td style={{ padding: 4 }}>{l.size === NO_SIZE ? '—' : l.size}</td><td style={{ padding: 4 }}><b>{l.qty}</b></td><td style={{ padding: 4 }}>{(view.kind === 'INDENT' ? l.mrp : l.rate) || '-'}</td>
                </tr>))}</tbody>
            </table>
            </div>
            {effectiveStatus(view, slips).slipNos.length > 0 && (
              <div style={{ marginTop: 8, fontSize: 12 }}>
                <b>{tr('அனுப்பிய நிலை', 'Dispatch status')}:</b>{' '}
                {orderBalance(view, slips).map(b => <span key={b.key} style={{ display: 'inline-block', margin: '2px 6px 2px 0', padding: '2px 8px', borderRadius: 8, background: b.left === 0 ? '#dcfce7' : b.wip ? '#ffedd5' : '#fef3c7', color: b.left === 0 ? '#166534' : '#92400e' }}>{b.design !== '-' ? b.design : b.model} {b.size === NO_SIZE ? '' : b.size}: {b.billed}/{b.ordered}{b.left > 0 ? (b.wip ? ' 🏭' : ' ⏳') : ' ✔'}</span>)}
              </div>
            )}
            <div style={{ marginTop: 8, fontSize: 13 }}><b>{tr('மொத்தம்', 'Total')}: {orderPcs(view)} {tr('பீஸ்', 'Pcs')}</b>{view.kind !== 'INDENT' && orderValue(view) ? ` • ₹ ${orderValue(view).toFixed(2)}` : ''}</div>
              </>
            )}
            {view.note && <div style={{ marginTop: 4, fontSize: 12, color: '#475569' }}>{tr(`குறிப்பு: ${view.note}`, `Note: ${view.note}`)}</div>}
            {staff && (view.events || []).length > 0 && (
              <div style={{ marginTop: 10, fontSize: 11, color: '#64748b' }}>
                {(view.events || []).map((e, i) => <div key={i}>{new Date(e.at).toLocaleString('en-IN')} — {e.t} ({e.by}){e.note ? ` : ${e.note}` : ''}</div>)}
              </div>
            )}
            {!draft && staff && (() => {
              const ef = effectiveStatus(view, slips); const sm = needSM(view, ef.status);
              const showSm = (isSales || isAdmin) && sm;
              const canApprove = desk && ((ef.status === 'SUBMITTED' && (!sm || isAdmin)) || (ef.status === 'PARTLY' && readyNow(view)));
              const canReject = ef.status === 'SUBMITTED' && (desk || (isSales && view.byRole === 'CUSTOMER'));
              const canRelease = desk && ef.status === 'PARTLY' && ef.leftWip > 0;
              if (!showSm && !canApprove && !canReject && !canRelease && !(desk && ef.status === 'SUBMITTED')) return null;
              return (
                <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap', padding: '10px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10 }}>
                  {desk && ef.status === 'SUBMITTED' && <button type="button" aria-label={tr('ஆர்டர் திருத்து', 'Edit Order')} onClick={() => { setAddOpen(false); setDraft({ lines: view.lines.map(l => ({ ...l })), note: view.note || '', expected: view.expected || '' }); }} style={{ ...styles.secondaryBtn, padding: '6px 12px' }}>{tr('✏️ திருத்து', '✏️ Edit')}</button>}
                  {showSm && <button type="button" aria-label={tr('சேல்ஸ்மேன் ஆர்டர் ஒப்புதல்', 'Salesman Approve Order')} disabled={busy} onClick={() => { const o = view; salesmanOk(o); }} style={styles.primaryBtn}>{tr('👍 விற்பனையாளர் ஏற்பு', '👍 Salesman Approve')}</button>}
                  {desk && sm && !isAdmin && <span style={{ fontSize: 12, color: '#b45309', alignSelf: 'center' }}>{tr('⏳ வாடிக்கையாளர் ஆர்டர் — முதலில் விற்பனையாளர் ஏற்பு தேவை', '⏳ Customer order — Salesman approval needed first')}</span>}
                  {canApprove && <button type="button" aria-label={tr('ஆர்டர் ஒப்புதல்', 'Approve Order')} disabled={busy} onClick={() => { const o = view; setView(null); approve(o); }} style={styles.successBtn}>{ef.status === 'PARTLY' ? tr('✅ மீதிக்கு சீட்டு', '✅ Slip for balance') : tr('✅ ஏற்று → சீட்டு', '✅ Approve → Slip')}</button>}
                  {canRelease && <button type="button" aria-label={tr('ஆர்டர் விடுவி', 'Release Order')} disabled={busy} onClick={() => release(view)} style={styles.secondaryBtn}>{tr('🔓 உற்பத்தியில் உள்ள பீஸை விடுவி', '🔓 Release production Pcs')}</button>}
                  {canReject && <button type="button" aria-label={tr('ஆர்டர் நிராகரி', 'Reject Order')} disabled={busy} onClick={async () => { const o = view; await reject(o); setView(null); }} style={styles.dangerBtn}>{tr('❌ நிராகரி', '❌ Reject')}</button>}
                </div>
              );
            })()}
            <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <ShareBar doc={orderDoc(view, company, parties, names)} phone={view.partyPhone} />
              <button type="button" onClick={() => { setView(null); setDraft(null); }} style={styles.secondaryBtn}>{tr('மூடு', 'Close')}</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Customer / Showroom view: Submitted → Approved → Packed → Dispatched (Transport, LR from the packing slips) */
function OrderTimeline({ o, eff, slips }: { o: Order; eff: ReturnType<typeof effectiveStatus>; slips: PackingSlip[] }) {
  const mine = slips.filter(x => !x.void && x.orderNo === o.no);
  const sent = mine.filter(x => x.transport || x.lr);
  const closed = eff.status === 'REJECTED' || eff.status === 'CANCELLED';
  const approved = !!o.salesmanOk || eff.status !== 'SUBMITTED';
  const steps = [
    { t: tr('📝 பதிவு', '📝 Submitted'), ok: true, sub: fmtDate(o.date) },
    { t: tr('✅ ஏற்பு', '✅ Approved'), ok: approved && !closed, sub: o.salesmanOk ? tr('விற்பனையாளர் ✔', 'Salesman ✔') : '' },
    { t: tr('📦 பேக்கிங்', '📦 Packed'), ok: mine.length > 0, sub: mine.length ? `${mine.length} ${tr('சீட்டு', 'Slip')}` : '' },
    { t: tr('🚚 அனுப்பியது', '🚚 Dispatched'), ok: sent.length > 0, sub: sent.length ? `${sent.length} ${tr('சீட்டு', 'Slip')}` : '' }
  ];
  return (
    <div style={{ margin: '8px 0 10px' }}>
      {closed ? <div style={{ padding: '6px 10px', borderRadius: 8, background: '#fee2e2', color: '#991b1b', fontWeight: 700, fontSize: 13 }}>{STATUS_LABEL[eff.status].text}{o.reason ? ` — ${o.reason}` : ''}</div> : (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {steps.map((x, i) => <div key={i} style={{ flex: 1, minWidth: 110, textAlign: 'center', padding: '6px 4px', borderRadius: 8, background: x.ok ? '#dcfce7' : '#f1f5f9', color: x.ok ? '#166534' : '#94a3b8', fontWeight: 700, fontSize: 12 }}>{x.t}{x.sub && <div style={{ fontSize: 10, fontWeight: 400 }}>{x.sub}</div>}</div>)}
        </div>
      )}
      {mine.map(sl => (
        <div key={sl.no} style={{ marginTop: 6, fontSize: 12, padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: 8, background: '#f8fafc' }}>
          📦 {sl.lines.reduce((a, l) => a + l.qty, 0)} {tr('பீஸ்', 'Pcs')} • {fmtDate(sl.date)}
          {sl.bundles ? ` • ${tr('கட்டுகள்', 'Bundles')}: ${sl.bundles}` : ''}
          {sl.transport || sl.lr ? <div style={{ color: '#1e40af', fontWeight: 700 }}>🚚 {tr('போக்குவரத்து', 'Transport')}: {sl.transport || '-'} • LR: {sl.lr || '-'}</div> : <div style={{ color: '#b45309' }}>{tr('⏳ அனுப்பப்படவில்லை (போக்குவரத்து / LR வரவில்லை)', '⏳ Not dispatched (no Transport / LR yet)')}</div>}
        </div>
      ))}
      {eff.leftWip > 0 && <div style={{ marginTop: 6, fontSize: 12, color: '#9a3412', fontWeight: 700 }}>🏭 {eff.leftWip} {tr('பீஸ் தயாரிப்பில் உள்ளது — தயாரானதும் அனுப்பப்படும்.', 'Pcs are in production — they will be sent when ready.')}</div>}
    </div>
  );
}
