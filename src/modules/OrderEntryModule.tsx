import { useEffect, useMemo, useState } from 'react';
import { fetchAll, errMsg } from '../lib/supabase';
import { normalizeRole } from '../lib/helpers';
import { loadParties, saveParty, searchParties, blankParty, PARTY_TYPES, type Party } from '../lib/parties';
import { loadCompany, emptyCompany, type Company } from '../lib/company';
import { loadBatchNames } from '../lib/batchNames';
import { orderDoc, orderPcs, type Order } from '../lib/orders';
import { loadCart, clearCart, useCart } from '../lib/orderCart';
import ShareBar from '../components/ShareBar';
import CatalogModule from './CatalogModule';
import OrderForm from './OrderForm';
import WipOrderPicker from './WipOrderPicker';
import { loadOutstanding, outstandingFor, type Outstanding } from '../lib/outstanding';
import { Loading, notify, styles } from '../components/ui';
import type { MenuKey } from '../lib/constants';

type Target = { kind: 'ORDER' | 'INDENT'; name: string };

/**
 * Entry → 📝 Order Form
 *  1. choose who the order is for: a Customer (Party details) or a Showroom (shop)  — a Showroom login goes straight to its own shop
 *  2. the Catalog opens for that Party / Showroom: Size → Order Pcs (never more than the godown stock) → Add to Cart
 *  3. Cart = the Order Form: Colour, Remarks, edit / delete, Save → Order Form (Office then approves it into a Packing Slip)
 */
export default function OrderEntryModule({ user, onNavigate }: { user: any; onNavigate: (m: MenuKey) => void }) {
  const role = normalizeRole(user?.role);
  const isShow = role === 'SHOWROOM';
  const isCust = role === 'CUSTOMER';
  const myParty = String(user?.party || '');
  const staff = role === 'ADMIN' || role === 'OFFICE' || role === 'SALESMAN';
  const desk = role === 'ADMIN' || role === 'OFFICE';
  const cart = useCart();
  const [target, setTarget] = useState<Target | null>(isShow ? { kind: 'INDENT', name: String(user?.showroom || '') } : isCust && myParty ? { kind: 'ORDER', name: myParty } : null);
  const [page, setPage] = useState<'READY' | 'WIP'>('READY');
  const [os, setOs] = useState<Outstanding>([]);
  const [who, setWho] = useState<'ORDER' | 'INDENT'>('ORDER');
  const [parties, setParties] = useState<Party[] | null>(null);
  const [shops, setShops] = useState<string[] | null>(null);
  const [q, setQ] = useState('');
  const [np, setNp] = useState<ReturnType<typeof blankParty> | null>(null);
  const [showCart, setShowCart] = useState(false);
  const [done, setDone] = useState<Order | null>(null);
  const [company, setCompany] = useState<Company>(emptyCompany());
  const [names, setNames] = useState<Record<string, string>>({});

  useEffect(() => {
    loadParties().then(setParties).catch(() => setParties([]));
    if (desk) fetchAll('pommys_showrooms', '*').then(r => setShops(Array.from(new Set<string>(r.map((x: any) => String(x.showroom_name || '')).filter(Boolean))).sort())).catch(() => setShops([]));
    if (staff) loadOutstanding().then(setOs).catch(() => { /* optional */ });
    loadCompany().then(setCompany).catch(() => { /* optional */ });
    loadBatchNames().then(setNames).catch(() => { /* optional */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desk]);

  const list = useMemo(() => (parties ? (q.trim() ? searchParties(parties, q) : parties.slice(0, 40)) : []), [parties, q]);
  const shopList = useMemo(() => (shops || []).filter(s => !q.trim() || s.toLowerCase().includes(q.trim().toLowerCase())), [shops, q]);

  const pick = (t: Target) => {
    if (loadCart().length > 0 && !window.confirm('Cart-ல் முந்தைய Items உள்ளன.\n\nOK = அவற்றை வைத்துக்கொள்ளவும்\nCancel = Cart-ஐ காலி செய்து புதிதாகத் தொடங்கவும்')) clearCart();
    setTarget(t); setShowCart(false); setDone(null); setQ('');
  };
  const change = () => { if (isShow || isCust) return; if (cart.length > 0 && !window.confirm('Party / Showroom-ஐ மாற்றினால் Cart அப்படியே இருக்கும். தொடரவா?')) return; setTarget(null); setShowCart(false); };

  // ── after saving: the Order Form is ready to print / share
  if (done) {
    const pr = parties || [];
    return (
      <div style={styles.card}>
        <h4 style={{ margin: '0 0 6px 0', color: '#166534' }}>✅ {done.kind === 'INDENT' ? 'Indent' : 'Order'} {done.no} சேமிக்கப்பட்டது</h4>
        <div style={{ fontSize: 13, color: '#475569', marginBottom: 10 }}>{done.party} • {orderPcs(done)} Pcs • {isCust ? 'Salesman Approve செய்தபின் Office Packing Slip போடும்.' : 'Office Approve செய்தபின் Packing Slip ஆகும் (அதன்பின்தான் Stock குறையும்).'}{done.lines.some(l => l.src === 'WIP') ? ' 🏭 On Process Pcs Stock வந்தபின் அனுப்பப்படும்.' : ''}</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <ShareBar doc={orderDoc(done, company, pr, names)} phone={done.partyPhone} />
          <button type="button" onClick={() => { setDone(null); setTarget(isShow || isCust ? target : null); }} style={styles.primaryBtn}>➕ அடுத்த {done.kind === 'INDENT' ? 'Indent' : 'Order'}</button>
          <button type="button" onClick={() => onNavigate('orders')} style={styles.secondaryBtn}>📋 Orders Desk-ஐப் பார்</button>
        </div>
      </div>
    );
  }

  if (isCust && !myParty) {
    return <div style={styles.card}><b>📝 Order Form</b><div style={{ marginTop: 6, fontSize: 13, color: '#475569' }}>உங்கள் Login-க்கு Party இணைக்கப்படவில்லை. Order போட Admin-ஐத் தொடர்புகொள்ளவும் (Security → Party பெயர்).</div></div>;
  }
  // ── step 1: who is the order for
  if (!target) {
    return (
      <div style={styles.card}>
        <h4 style={{ margin: '0 0 10px 0', color: '#0f172a' }}>📝 Order Form — யாருக்கு Order?</h4>
        {desk && (
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <button type="button" onClick={() => { setWho('ORDER'); setQ(''); }} style={{ ...(who === 'ORDER' ? styles.primaryBtn : styles.secondaryBtn), padding: '8px 16px' }}>👤 Customer / Party</button>
            <button type="button" onClick={() => { setWho('INDENT'); setQ(''); }} style={{ ...(who === 'INDENT' ? styles.primaryBtn : styles.secondaryBtn), padding: '8px 16px' }}>🏬 Showroom</button>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <input aria-label="Order For Search" value={q} onChange={e => setQ(e.target.value)} placeholder={who === 'ORDER' ? '🔍 Party பெயர் / ஊர் / Mobile' : '🔍 Showroom பெயர்'} style={{ ...styles.input, flex: 1 }} />
          {who === 'ORDER' && <button type="button" onClick={() => setNp({ ...blankParty(), name: q.trim() })} style={styles.secondaryBtn}>➕ புதிய Party</button>}
        </div>
        {np && who === 'ORDER' && (
          <div style={{ border: '2px solid #bfdbfe', background: '#f8fbff', borderRadius: 10, padding: 10, marginBottom: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8 }}>
              <input aria-label="New Party Name" placeholder="பெயர் *" value={np.name} onChange={e => setNp({ ...np, name: e.target.value })} style={styles.input} />
              <select aria-label="New Party Type" value={np.type} onChange={e => setNp({ ...np, type: e.target.value })} style={styles.input}>{PARTY_TYPES.map(t => <option key={t} value={t}>{t}</option>)}</select>
              <input aria-label="New Party Mobile" placeholder="Mobile" value={np.phone} onChange={e => setNp({ ...np, phone: e.target.value })} style={styles.input} />
              <input aria-label="New Party City" placeholder="ஊர்" value={np.city} onChange={e => setNp({ ...np, city: e.target.value })} style={styles.input} />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button type="button" style={styles.successBtn} onClick={async () => { try { const p = await saveParty({ ...np, id: undefined } as any); setParties(await loadParties()); setNp(null); notify('Party சேர்க்கப்பட்டது.'); pick({ kind: 'ORDER', name: p.name }); } catch (e: any) { notify(errMsg(e), 'err'); } }}>சேமி & தொடர்</button>
              <button type="button" style={styles.secondaryBtn} onClick={() => setNp(null)}>ரத்து</button>
            </div>
          </div>
        )}
        {(who === 'ORDER' ? parties === null : shops === null) ? <Loading /> : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 10 }}>
            {who === 'ORDER' ? list.map(p => (
              <button key={p.id} type="button" aria-label={`Select party ${p.name}`} onClick={() => pick({ kind: 'ORDER', name: p.name })} style={{ textAlign: 'left', background: 'white', border: '1px solid #cbd5e1', borderRadius: 10, padding: '10px 12px', cursor: 'pointer' }}>
                <div style={{ fontWeight: 'bold', color: '#0f172a' }}>{p.name}</div>
                <div style={{ fontSize: 12, color: '#475569' }}>{[p.city, p.district].filter(Boolean).join(', ')}</div>
                <div style={{ fontSize: 12, color: '#475569' }}>{[p.phone, p.type].filter(Boolean).join(' • ')}{p.gst ? ` • GST ${p.gst}` : ''}</div>
              </button>
            )) : shopList.map(s => (
              <button key={s} type="button" aria-label={`Select showroom ${s}`} onClick={() => pick({ kind: 'INDENT', name: s })} style={{ textAlign: 'left', background: 'white', border: '1px solid #c4b5fd', borderRadius: 10, padding: '10px 12px', cursor: 'pointer' }}>
                <div style={{ fontWeight: 'bold', color: '#4c1d95' }}>🏬 {s}</div>
              </button>
            ))}
            {((who === 'ORDER' && list.length === 0) || (who === 'INDENT' && shopList.length === 0)) && <div style={{ color: '#64748b', fontSize: 13 }}>பொருந்தும் {who === 'ORDER' ? 'Party' : 'Showroom'} இல்லை.</div>}
          </div>
        )}
        {cart.length > 0 && <div style={{ marginTop: 12, fontSize: 12, color: '#0f766e' }}>🛒 Cart-ல் {cart.reduce((t, l) => t + l.qty, 0)} Pcs உள்ளது — தேர்வுக்குப்பின் தொடரலாம்.</div>}
      </div>
    );
  }

  // ── step 2 / 3: catalog for that Party / Showroom, then the cart form
  const osAmt = staff && target.kind === 'ORDER' ? outstandingFor(os, target.name) : 0;
  const header = (
    <div style={{ ...styles.card, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12, background: target.kind === 'INDENT' ? '#f5f3ff' : '#f0f9ff' }}>
      <div><span style={{ fontSize: 12, color: '#64748b' }}>{target.kind === 'INDENT' ? 'Showroom Indent' : 'Order for'}</span><div style={{ fontWeight: 'bold', fontSize: 16, color: '#0f172a' }}>{target.kind === 'INDENT' ? '🏬' : '👤'} {target.name}</div></div>
      <div style={{ display: 'flex', gap: 8 }}>
        {cart.length > 0 && !showCart && <button type="button" onClick={() => setShowCart(true)} style={{ ...styles.primaryBtn, background: '#0f766e' }}>🛒 Cart ({cart.reduce((t, l) => t + l.qty, 0)} Pcs)</button>}
        {!isShow && !isCust && <button type="button" onClick={change} style={styles.secondaryBtn}>🔄 {target.kind === 'INDENT' ? 'Showroom' : 'Party'} மாற்று</button>}
      </div>
      {osAmt > 0 && <div style={{ width: '100%', background: '#fef2f2', border: '1px solid #fca5a5', color: '#991b1b', borderRadius: 8, padding: '6px 10px', fontSize: 13, fontWeight: 700 }}>⚠️ இந்த Party-க்கு ₹{osAmt.toLocaleString('en-IN')} Outstanding உள்ளது</div>}
    </div>
  );
  if (showCart) {
    return (
      <div>
        {header}
        <OrderForm user={user} fixedKind={target.kind} fixedParty={target.kind === 'ORDER' ? target.name : undefined} showroom={target.kind === 'INDENT' ? target.name : undefined}
          onAddMore={() => setShowCart(false)} onCancel={() => setShowCart(false)} onDone={o => { setShowCart(false); setDone(o); }} />
      </div>
    );
  }
  return (
    <div>
      {header}
      <div style={{ ...styles.card }}>
        <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" onClick={() => setPage('READY')} style={{ padding: '6px 14px', borderRadius: 8, border: 'none', cursor: 'pointer', background: page === 'READY' ? '#0f172a' : '#e2e8f0', color: page === 'READY' ? 'white' : '#334155', fontWeight: 700, fontSize: 13 }}>👕 Ready Pieces</button>
          <button type="button" onClick={() => setPage('WIP')} style={{ padding: '6px 14px', borderRadius: 8, border: 'none', cursor: 'pointer', background: page === 'WIP' ? '#ea580c' : '#ffedd5', color: page === 'WIP' ? 'white' : '#9a3412', fontWeight: 700, fontSize: 13 }}>🏭 On Process</button>
          <span style={{ fontSize: 12, color: '#64748b' }}>Size-க்கு Order Pcs உள்ளிட்டு "🛒 Add to Cart" அழுத்தவும். Stock-ஐத் தாண்டி உள்ளிட முடியாது. Ready + On Process ஒரே Order-இல் சேர்க்கலாம்.</span>
        </div>
        {page === 'WIP'
          ? <WipOrderPicker kind={target.kind} hideQty={isCust} onOpenCart={() => setShowCart(true)} />
          : <CatalogModule hideCostRate hideStockQty={isCust} hideMrp={isCust} cartKind={target.kind === 'INDENT' ? 'indent' : 'order'} mrpOnly={target.kind === 'INDENT'} onOpenCart={() => setShowCart(true)} />}
      </div>
    </div>
  );
}
