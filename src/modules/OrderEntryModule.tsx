import { useEffect, useMemo, useState } from 'react';
import { fetchAll, errMsg } from '../lib/supabase';
import { normalizeRole } from '../lib/helpers';
import { loadParties, saveParty, searchParties, blankParty, PARTY_TYPES, type Party } from '../lib/parties';
import { loadCompany, emptyCompany, type Company } from '../lib/company';
import { loadBatchNames } from '../lib/batchNames';
import { loadShowroomNames } from '../lib/showroomStock';
import { orderDoc, orderPcs, type Order } from '../lib/orders';
import { loadCart, clearCart, useCart } from '../lib/orderCart';
import ShareBar from '../components/ShareBar';
import CatalogModule from './CatalogModule';
import OrderForm from './OrderForm';
import { PartyEditModal, PartyAddModal } from './MastersModule';
import WipOrderPicker from './WipOrderPicker';
import { loadOutstanding, outstandingFor, type Outstanding } from '../lib/outstanding';
import { Loading, notify, styles } from '../components/ui';
import type { MenuKey } from '../lib/constants';
import { tr } from '../lib/i18n';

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
  const [editP, setEditP] = useState<Party | null>(null);
  const [done, setDone] = useState<Order | null>(null);
  const [company, setCompany] = useState<Company>(emptyCompany());
  const [names, setNames] = useState<Record<string, string>>({});

  useEffect(() => {
    loadParties().then(setParties).catch(() => setParties([]));
    if (desk) loadShowroomNames().then(setShops).catch(() => setShops([]));
    if (staff) loadOutstanding().then(setOs).catch(() => { /* optional */ });
    loadCompany().then(setCompany).catch(() => { /* optional */ });
    loadBatchNames().then(setNames).catch(() => { /* optional */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desk]);

  const list = useMemo(() => (parties ? (q.trim() ? searchParties(parties, q) : parties.slice(0, 40)) : []), [parties, q]);
  const shopList = useMemo(() => (shops || []).filter(s => !q.trim() || s.toLowerCase().includes(q.trim().toLowerCase())), [shops, q]);

  const pick = (t: Target) => {
    if (loadCart().length > 0 && !window.confirm(tr('கூடையில் முந்தைய பொருட்கள் உள்ளன.\n\nOK = அவற்றை வைத்துக்கொள்ளவும்\nCancel = கூடையைக் காலி செய்து புதிதாகத் தொடங்கவும்', 'The cart still has earlier items.\n\nOK = keep them\nCancel = empty the cart and start fresh'))) clearCart();
    setTarget(t); setShowCart(false); setDone(null); setQ('');
  };
  const change = () => { if (isShow || isCust) return; if (cart.length > 0 && !window.confirm(tr('பார்ட்டி / ஷோரூமை மாற்றினால் கூடை அப்படியே இருக்கும். தொடரவா?', 'If you change the Party / Showroom the cart stays as it is. Continue?'))) return; setTarget(null); setShowCart(false); };

  // ── after saving: the Order Form is ready to print / share
  if (done) {
    const pr = parties || [];
    return (
      <div style={styles.card}>
        <h4 style={{ margin: '0 0 6px 0', color: '#166534' }}>✅ {done.kind === 'INDENT' ? tr('இண்டென்ட்', 'Indent') : tr('ஆர்டர்', 'Order')} {done.no} {tr('சேமிக்கப்பட்டது', 'saved')}</h4>
        <div style={{ fontSize: 13, color: '#475569', marginBottom: 10 }}>{done.party} • {orderPcs(done)} {tr('பீஸ்', 'Pcs')} • {isCust ? tr('விற்பனையாளர் ஏற்றபின் அலுவலகம் பேக்கிங் சீட்டு போடும்.', 'The office makes the Packing Slip after the Salesman approves.') : tr('அலுவலகம் ஏற்றபின் பேக்கிங் சீட்டு ஆகும் (அதன்பின்தான் இருப்பு குறையும்).', 'The Packing Slip is made after the Office approves (stock reduces only then).')}{done.lines.some(l => l.src === 'WIP') ? tr(' 🏭 செயல்பாட்டில் உள்ள பீஸ் இருப்பு வந்தபின் அனுப்பப்படும்.', ' 🏭 On-process pieces are sent once stock arrives.') : ''}</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <ShareBar doc={orderDoc(done, company, pr, names)} phone={done.partyPhone} />
          <button type="button" onClick={() => { setDone(null); setTarget(isShow || isCust ? target : null); }} style={styles.primaryBtn}>➕ {tr('அடுத்த', 'Next')} {done.kind === 'INDENT' ? tr('இண்டென்ட்', 'Indent') : tr('ஆர்டர்', 'Order')}</button>
          <button type="button" onClick={() => onNavigate('orders')} style={styles.secondaryBtn}>{tr('📋 ஆர்டர் மேசையைப் பார்', '📋 View Orders Desk')}</button>
        </div>
      </div>
    );
  }

  if (isCust && !myParty) {
    return <div style={styles.card}><b>{tr('📝 ஆர்டர் படிவம்', '📝 Order Form')}</b><div style={{ marginTop: 6, fontSize: 13, color: '#475569' }}>{tr('உங்கள் உள்நுழைவுக்கு பார்ட்டி இணைக்கப்படவில்லை. ஆர்டர் போட நிர்வாகியைத் தொடர்புகொள்ளவும் (Security → Party பெயர்).', 'No party is linked to your login. Contact the Admin to place orders (Security → Party name).')}</div></div>;
  }
  // ── step 1: who is the order for
  if (!target) {
    return (
      <div style={styles.card}>
        {editP && <PartyEditModal party={editP} onClose={() => setEditP(null)} onSaved={async () => { setEditP(null); setParties(await loadParties()); }} />}
        <h4 style={{ margin: '0 0 10px 0', color: '#0f172a' }}>{tr('📝 ஆர்டர் படிவம் — யாருக்கு ஆர்டர்?', '📝 Order Form — who is it for?')}</h4>
        {desk && (
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <button type="button" onClick={() => { setWho('ORDER'); setQ(''); }} style={{ ...(who === 'ORDER' ? styles.primaryBtn : styles.secondaryBtn), padding: '8px 16px' }}>{tr(`👤 வாடிக்கையாளர் / பார்ட்டி`, `👤 Customer / Party`)}</button>
            <button type="button" onClick={() => { setWho('INDENT'); setQ(''); }} style={{ ...(who === 'INDENT' ? styles.primaryBtn : styles.secondaryBtn), padding: '8px 16px' }}>{tr(`🏬 ஷோரூம்`, `🏬 Showroom`)}</button>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <input aria-label={tr('ஆர்டர் தேடல்', 'Order For Search')} value={q} onChange={e => setQ(e.target.value)} placeholder={who === 'ORDER' ? tr('🔍 பார்ட்டி பெயர் / ஊர் / மொபைல்', '🔍 Party name / town / mobile') : tr('🔍 ஷோரூம் பெயர்', '🔍 Showroom name')} style={{ ...styles.input, flex: 1 }} />
          {who === 'ORDER' && <button type="button" onClick={() => setNp({ ...blankParty(), name: q.trim() })} style={styles.secondaryBtn}>{tr('➕ புதிய பார்ட்டி', '➕ New Party')}</button>}
        </div>
        {np && who === 'ORDER' && <PartyAddModal initialName={np.name} onClose={() => setNp(null)} onSaved={async p => { setNp(null); setParties(await loadParties()); pick({ kind: 'ORDER', name: p.name }); }} />}
        {(who === 'ORDER' ? parties === null : shops === null) ? <Loading /> : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 10 }}>
            {who === 'ORDER' ? list.map(p => (
              <div key={p.id} style={{ position: 'relative' }}>
                <button type="button" aria-label={tr(`பார்ட்டி தேர்வு ${p.name}`, `Select party ${p.name}`)} onClick={() => pick({ kind: 'ORDER', name: p.name })} style={{ textAlign: 'left', width: '100%', background: 'white', border: '1px solid #cbd5e1', borderRadius: 10, padding: '10px 12px', cursor: 'pointer' }}>
                  <div style={{ fontWeight: 'bold', color: '#0f172a', paddingRight: 34 }}>{p.name}</div>
                  <div style={{ fontSize: 12, color: '#475569' }}>{[p.address, p.city, p.district].filter(Boolean).join(', ')}</div>
                  <div style={{ fontSize: 12, color: '#475569' }}>{[p.phone, p.type].filter(Boolean).join(' • ')}{p.gst ? ` • GST ${p.gst}` : ''}</div>
                </button>
                <button type="button" aria-label={tr(`பார்ட்டி திருத்து ${p.name}`, `Edit party ${p.name}`)} title={tr('பார்ட்டி விவரம் திருத்து', 'Edit party details')} onClick={() => setEditP(p)} style={{ position: 'absolute', top: 6, right: 6, background: '#eef2ff', border: '1px solid #a5b4fc', borderRadius: 6, cursor: 'pointer', padding: '2px 8px', fontSize: 13 }}>✏️</button>
              </div>
            )) : shopList.map(s => (
              <button key={s} type="button" aria-label={tr(`ஷோரூம் தேர்வு ${s}`, `Select showroom ${s}`)} onClick={() => pick({ kind: 'INDENT', name: s })} style={{ textAlign: 'left', background: 'white', border: '1px solid #c4b5fd', borderRadius: 10, padding: '10px 12px', cursor: 'pointer' }}>
                <div style={{ fontWeight: 'bold', color: '#4c1d95' }}>🏬 {s}</div>
              </button>
            ))}
            {((who === 'ORDER' && list.length === 0) || (who === 'INDENT' && shopList.length === 0)) && <div style={{ color: '#64748b', fontSize: 13 }}>{who === 'ORDER' ? tr('பொருந்தும் பார்ட்டி இல்லை.', 'No matching party.') : tr('பொருந்தும் ஷோரூம் இல்லை.', 'No matching showroom.')}</div>}
          </div>
        )}
        {cart.length > 0 && <div style={{ marginTop: 12, fontSize: 12, color: '#0f766e' }}>{tr(`🛒 கூடையில் ${cart.reduce((t, l) => t + l.qty, 0)} பீஸ் உள்ளது — தேர்வுக்குப்பின் தொடரலாம்.`, `🛒 ${cart.reduce((t, l) => t + l.qty, 0)} Pcs in the cart — continue after selecting.`)}</div>}
      </div>
    );
  }

  // ── step 2 / 3: catalog for that Party / Showroom, then the cart form
  const osAmt = staff && target.kind === 'ORDER' ? outstandingFor(os, target.name) : 0;
  const header = (
    <div style={{ ...styles.card, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12, background: target.kind === 'INDENT' ? '#f5f3ff' : '#f0f9ff' }}>
      <div><span style={{ fontSize: 12, color: '#64748b' }}>{target.kind === 'INDENT' ? tr('ஷோரூம் இண்டென்ட்', 'Showroom Indent') : tr('யாருக்கு ஆர்டர்', 'Order for')}</span><div style={{ fontWeight: 'bold', fontSize: 16, color: '#0f172a' }}>{target.kind === 'INDENT' ? '🏬' : '👤'} {target.name}</div></div>
      <div style={{ display: 'flex', gap: 8 }}>
        {cart.length > 0 && !showCart && <button type="button" onClick={() => setShowCart(true)} style={{ ...styles.primaryBtn, background: '#0f766e' }}>{tr(`🛒 கூடை (${cart.reduce((t, l) => t + l.qty, 0)} பீஸ்)`, `🛒 Cart (${cart.reduce((t, l) => t + l.qty, 0)} Pcs)`)}</button>}
        {!isShow && !isCust && <button type="button" onClick={change} style={styles.secondaryBtn}>{target.kind === 'INDENT' ? tr('🔄 ஷோரூம் மாற்று', '🔄 Change Showroom') : tr('🔄 பார்ட்டி மாற்று', '🔄 Change Party')}</button>}
      </div>
      {osAmt > 0 && <div style={{ width: '100%', background: '#fef2f2', border: '1px solid #fca5a5', color: '#991b1b', borderRadius: 8, padding: '6px 10px', fontSize: 13, fontWeight: 700 }}>⚠️ {tr('இந்த பார்ட்டிக்கு', 'This party has')} ₹{osAmt.toLocaleString('en-IN')} {tr('நிலுவை உள்ளது', 'outstanding')}</div>}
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
          <button type="button" onClick={() => setPage('READY')} style={{ padding: '6px 14px', borderRadius: 8, border: 'none', cursor: 'pointer', background: page === 'READY' ? '#0f172a' : '#e2e8f0', color: page === 'READY' ? 'white' : '#334155', fontWeight: 700, fontSize: 13 }}>{tr('👕 தயார் பீஸ்', '👕 Ready Pieces')}</button>
          <button type="button" onClick={() => setPage('WIP')} style={{ padding: '6px 14px', borderRadius: 8, border: 'none', cursor: 'pointer', background: page === 'WIP' ? '#ea580c' : '#ffedd5', color: page === 'WIP' ? 'white' : '#9a3412', fontWeight: 700, fontSize: 13 }}>{tr('🏭 செயல்பாட்டில்', '🏭 On Process')}</button>
          <span style={{ fontSize: 12, color: '#64748b' }}>{tr('சைஸுக்கு ஆர்டர் பீஸ் உள்ளிட்டு "🛒 Add to Cart" அழுத்தவும். இருப்பைத் தாண்டி உள்ளிட முடியாது. Ready + On Process ஒரே ஆர்டரில் சேர்க்கலாம்.', 'Enter order Pcs for a size and press "🛒 Add to Cart". You cannot exceed stock. Ready + On Process can be in one order.')}</span>
        </div>
        {page === 'WIP'
          ? <WipOrderPicker kind={target.kind} hideQty={isCust} onOpenCart={() => setShowCart(true)} />
          : <CatalogModule hideCostRate hideStockQty={isCust} hideMrp={isCust} cartKind={target.kind === 'INDENT' ? 'indent' : 'order'} mrpOnly={target.kind === 'INDENT'} onOpenCart={() => setShowCart(true)} />}
      </div>
    </div>
  );
}
