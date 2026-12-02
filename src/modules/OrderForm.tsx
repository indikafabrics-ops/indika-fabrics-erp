import { useEffect, useMemo, useState } from 'react';
import { errMsg } from '../lib/supabase';
import { normalizeRole, todayStr } from '../lib/helpers';
import { loadParties, saveParty, searchParties, blankParty, partyLines, PARTY_TYPES, type Party } from '../lib/parties';
import { loadOrderStock, type OrderStock } from '../lib/orderStock';
import { addOrder, loadOrders, wipBooked, orderPcs, orderValue, type Order } from '../lib/orders';
import { loadSlipsAll } from '../lib/packingSlip';
import { loadOutstanding, outstandingFor, type Outstanding } from '../lib/outstanding';
import type { SlipLine } from '../lib/packingSlip';
import { catOf } from '../lib/stockCat';
import { rateFor } from '../lib/masterStore';
import { NO_SIZE } from '../lib/sizeLedger';
import { useCart, saveCart, clearCart, newCartId, type CartLine } from '../lib/orderCart';
import { logAction } from '../lib/audit';
import { isOffline, OFFLINE_MSG } from '../lib/net';
import { COLOUR_PREFS } from './OrderPicker';
import { Loading, notify, styles } from '../components/ui';

interface Props {
  user: any;
  /** Showroom user: fixed. Office / Admin: may choose Customer Order or Showroom Indent. */
  showroom?: string;
  showrooms?: string[];
  /** the Order Form page already chose who the order is for */
  fixedKind?: 'ORDER' | 'INDENT';
  fixedParty?: string;
  onAddMore: () => void;
  onDone: (o: Order) => void;
  onCancel: () => void;
}

/**
 * The Order form = the Cart. Items come from the Catalog (Size → Pcs → Add to Cart); here the user
 * sets Colour (Assorted / Light / Dark / Medium / a colour) and Remarks, edits or deletes lines,
 * picks the Party (or Showroom) and saves. Nothing is taken from stock; the Office approves it into a Packing Slip.
 */
export default function OrderForm({ user, showroom: fixedShowroom, showrooms = [], fixedKind, fixedParty, onAddMore, onDone, onCancel }: Props) {
  const me = String(user?.full_name || user?.username || '');
  const role = normalizeRole(user?.role);
  const cart = useCart();
  const [kind, setKind] = useState<'ORDER' | 'INDENT'>(fixedKind || (role === 'SHOWROOM' ? 'INDENT' : 'ORDER'));
  const [data, setData] = useState<OrderStock | null>(null);
  const [err, setErr] = useState('');
  const [parties, setParties] = useState<Party[]>([]);
  const [party, setParty] = useState(fixedParty || ''); const [partyQ, setPartyQ] = useState(fixedParty || ''); const [open, setOpen] = useState(false); const [hi, setHi] = useState(0);
  const [showroom, setShowroom] = useState(fixedShowroom || '');
  const [note, setNote] = useState(''); const [expected, setExpected] = useState('');
  const [np, setNp] = useState<ReturnType<typeof blankParty> | null>(null);
  const [busy, setBusy] = useState(false);
  const [wip, setWip] = useState<OrderStock | null>(null);
  const [booked, setBooked] = useState<Map<string, number>>(new Map());
  const [os, setOs] = useState<Outstanding>([]);
  const isCust = role === 'CUSTOMER';
  const showOs = role === 'ADMIN' || role === 'OFFICE' || role === 'SALESMAN';

  useEffect(() => {
    loadOrderStock().then(setData).catch(e => setErr('Stock ஏற்ற முடியவில்லை: ' + errMsg(e)));
    loadParties().then(setParties).catch(() => { /* optional */ });
    if (showOs) loadOutstanding().then(setOs).catch(() => { /* optional */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const hasWip = cart.some(l => l.src === 'WIP');
  useEffect(() => {
    if (!hasWip || wip) return;
    Promise.all([loadOrderStock('WIP'), loadOrders(), loadSlipsAll()]).then(([d, o, sl]) => { setWip(d); setBooked(wipBooked(o, sl)); }).catch(e => setErr('On Process Stock ஏற்ற முடியவில்லை: ' + errMsg(e)));
  }, [hasWip, wip]);
  const partyRec = parties.find(p => p.name === party.trim());

  // godown rows that can fill one cart line
  const dataFor = (c: CartLine): OrderStock | null => (c.src === 'WIP' ? wip : data);
  const rowsFor = (c: CartLine) => { const d = dataFor(c); return d ? d.stock.filter(x => String(x.r.model_name) === c.model && d.designOf(x.r) === c.design && x.size === c.size && (c.src === 'WIP' || !c.cat || catOf(d.cats, x.r.batch_code) === c.cat)) : []; };
  const total = (c: CartLine) => Math.max(0, rowsFor(c).reduce((a, x) => a + x.left, 0) - (c.src === 'WIP' ? booked.get(`${c.model}|${c.design}|${c.size}`) || 0 : 0));
  const colourTotal = (c: CartLine, colour: string) => rowsFor(c).filter(x => dataFor(c)!.colorOf(x.r) === colour).reduce((a, x) => a + x.left, 0);
  const coloursOf = (c: CartLine) => Array.from(new Set<string>(rowsFor(c).map(x => dataFor(c)!.colorOf(x.r)).filter(v => v && v !== '-'))).sort();
  const sameGroup = (a: CartLine, b: CartLine) => a.model === b.model && a.design === b.design && a.size === b.size && a.cat === b.cat && a.src === b.src;
  const label = (c: CartLine) => { const x = rowsFor(c)[0]; const d = dataFor(c); return (x && d ? d.labelOf(x) : `${c.model} · ${c.design}`) + (c.src === 'WIP' ? ' 🏭' : ''); };

  const edit = (id: string, patch: Partial<CartLine>) => {
    // Pcs may never exceed what the godown still holds for this Item + Size (other cart lines of it included)
    if (patch.qty !== undefined) {
      const c = cart.find(l => l.id === id);
      if (c) { const others = cart.filter(l => l.id !== id && sameGroup(l, c)).reduce((a, l) => a + l.qty, 0); const cap = Math.max(0, total(c) - others); if (patch.qty > cap) { notify(isCust ? `இவ்வளவு Stock இல்லை — அதிகபட்சம் ${cap} Pcs.` : `Stock ${total(c)} Pcs மட்டுமே — அதிகபட்சம் ${cap}.`, 'err'); patch = { ...patch, qty: cap }; } }
    }
    saveCart(cart.map(l => (l.id === id ? { ...l, ...patch } : l)));
  };
  const remove = (id: string) => saveCart(cart.filter(l => l.id !== id));
  const split = (c: CartLine) => saveCart(cart.flatMap(l => (l.id === c.id ? [l, { ...l, id: newCartId(), qty: 1, pref: 'Assorted', remark: '' }] : [l])));
  const choose = (n: string) => { setParty(n); setPartyQ(n); setOpen(false); };
  const pcs = cart.reduce((a, l) => a + l.qty, 0);

  const submit = async () => {
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    if (!data || (hasWip && !wip)) return;
    if (cart.length === 0) return notify('Cart காலியாக உள்ளது.', 'err');
    if (kind === 'ORDER' && !partyRec && !(isCust && fixedParty)) return notify('பட்டியலில் இருந்து Party-ஐத் தேர்வு செய்யவும் (அல்லது ➕ புதிய Party சேர்க்கவும்).', 'err');
    if (kind === 'INDENT' && !showroom.trim()) return notify('Showroom பெயர் தேவை.', 'err');
    // an item+size must not be promised more than the godown holds (a colour wish shares the item's total)
    for (const c of cart) {
      if (c.qty < 1) return notify(`${label(c)} ${c.size}: Pcs 1 அல்லது அதற்கு மேல் இருக்க வேண்டும் (வேண்டாமெனில் ✕).`, 'err');
      if (total(c) === 0) return notify(`${label(c)} ${c.size}: இப்போது Stock இல்லை — ✕ அழுத்தி நீக்கவும்.`, 'err');
      const grp = cart.filter(l => sameGroup(l, c));
      const need = grp.reduce((a, l) => a + l.qty, 0);
      if (need > total(c)) return notify(`${label(c)} Size ${c.size}: Stock-ல் ${total(c)} Pcs மட்டுமே உள்ளது (Cart-ல் ${need}).`, 'err');
      if (!COLOUR_PREFS.includes(c.pref)) {
        const needC = grp.filter(l => l.pref === c.pref).reduce((a, l) => a + l.qty, 0);
        if (needC > colourTotal(c, c.pref)) return notify(`${label(c)} Size ${c.size} ${c.pref}: Stock-ல் ${colourTotal(c, c.pref)} Pcs மட்டுமே உள்ளது.`, 'err');
      }
    }
    const lines: SlipLine[] = [];
    for (const c of cart) {
      const isPref = COLOUR_PREFS.includes(c.pref);
      const d = dataFor(c)!;
      const cand = rowsFor(c).filter(x => isPref || d.colorOf(x.r) === c.pref).sort((a, b) => b.left - a.left)[0]; // the batch with the most stock stands for this line
      if (!cand) return notify(`${label(c)} ${c.size}: ${c.pref} Stock இல்லை.`, 'err');
      const rt = rateFor(d.infoOf(cand.r), c.size);
      lines.push({ batch: cand.r.batch_code, model: cand.r.model_name || '-', design: d.designOf(cand.r), color: isPref ? c.pref : d.colorOf(cand.r), size: c.size, qty: c.qty, mrp: rt.mrp || 0, rate: rt.price || 0, ...(c.src === 'WIP' ? { src: 'WIP' as const, stage: cand.stage || '' } : {}), ...(isPref ? { pref: c.pref } : {}), ...(c.remark.trim() ? { remark: c.remark.trim() } : {}) });
    }
    setBusy(true);
    try {
      const at = new Date().toISOString();
      const o = await addOrder(no => ({
        no, date: todayStr(), party: kind === 'INDENT' ? showroom.trim() : (partyRec?.name || fixedParty || ''), ...(kind === 'ORDER' ? (partyRec ? { partyPhone: partyRec.phone, partyGst: partyRec.gst } : {}) : { kind: 'INDENT' as const, showroom: showroom.trim() }),
        note: note.trim(), lines, status: 'SUBMITTED', by: me, byRole: role, at, ...(expected ? { expected } : {}), events: [{ t: 'CREATE', by: me, at }]
      }));
      clearCart();
      logAction(`${kind === 'INDENT' ? 'Indent' : 'Order'} ${o.no}: ${o.party} ${orderPcs(o)} pcs`);
      notify(`✅ ${kind === 'INDENT' ? 'Indent' : 'Order'} ${o.no} பதிவானது (${orderPcs(o)} Pcs). ${isCust ? 'Salesman Approve செய்தபின் Office Slip போடும்.' : 'Office Approve செய்தபின் Packing Slip ஆகும்.'}`);
      onDone(o);
    } catch (e: any) { notify('பதிவு தோல்வி: ' + errMsg(e), 'err'); } finally { setBusy(false); }
  };

  const val = useMemo(() => {
    if (!data || kind !== 'ORDER') return 0;
    return orderValue({ lines: cart.map(c => { const x = rowsFor(c)[0]; const dd = dataFor(c); const rt = x && dd ? rateFor(dd.infoOf(x.r), c.size) : { price: 0, mrp: 0 }; return { qty: c.qty, rate: rt.price || 0 } as any; }) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, data, kind]);

  if (err) return <div style={{ color: '#b91c1c' }}>{err}</div>;
  if (!data || (hasWip && !wip)) return <Loading />;
  const osAmt = kind === 'ORDER' && showOs ? outstandingFor(os, (partyRec?.name || fixedParty || party || '').trim()) : 0;
  return (
    <div style={{ border: '2px solid #5eead4', borderRadius: 12, padding: 14, background: 'white', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <h4 style={{ margin: 0, color: '#0f172a' }}>🛒 {kind === 'INDENT' ? 'Showroom Indent Form' : 'Order Form'} — Cart</h4>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" onClick={onAddMore} style={{ ...styles.secondaryBtn, padding: '4px 12px', fontSize: 12 }}>➕ மேலும் Item சேர் (Catalog)</button>
          <button type="button" onClick={onCancel} style={{ ...styles.secondaryBtn, padding: '4px 12px', fontSize: 12 }}>✕ மூடு</button>
        </div>
      </div>

      {!fixedKind && (role === 'ADMIN' || role === 'OFFICE') && (
        <div style={{ display: 'flex', gap: 14, fontSize: 13 }}>
          <label><input type="radio" name="okind" checked={kind === 'ORDER'} onChange={() => setKind('ORDER')} /> Customer / Party Order</label>
          <label><input type="radio" name="okind" checked={kind === 'INDENT'} onChange={() => setKind('INDENT')} /> Showroom Indent</label>
        </div>
      )}

      {kind === 'ORDER' && fixedParty ? (
        <div style={{ fontSize: 13 }}><b style={{ fontSize: 15 }}>👤 {fixedParty}</b>{partyRec && <div style={{ color: '#475569', marginTop: 2 }}>{partyLines(partyRec).join(' • ')}</div>}</div>
      ) : kind === 'ORDER' ? (
        <div style={{ position: 'relative' }}>
          <label style={styles.label}>Party / Customer * — 1-4 எழுத்து தட்டவும்</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input aria-label="Order Party" autoComplete="off" value={partyQ} placeholder="Party பெயர் / ஊர் / Mobile" style={{ ...styles.input, flex: 1 }}
              onFocus={() => { setOpen(true); setHi(0); }} onBlur={() => setTimeout(() => setOpen(false), 150)}
              onChange={e => { setPartyQ(e.target.value); setParty(''); setOpen(true); setHi(0); }}
              onKeyDown={e => {
                const l = searchParties(parties, partyQ);
                if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, Math.max(0, l.length - 1))); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(0, h - 1)); }
                else if (e.key === 'Enter') { e.preventDefault(); if (l[hi]) choose(l[hi].name); }
                else if (e.key === 'Escape') setOpen(false);
              }} />
            <button type="button" aria-label="New Party" title="புதிய Party சேர்க்க" onClick={() => setNp({ ...blankParty(), name: partyQ.trim() })} style={{ ...styles.secondaryBtn, padding: '6px 12px' }}>➕</button>
          </div>
          {open && !party && partyQ.trim() && (() => {
            const l = searchParties(parties, partyQ);
            return (
              <div role="listbox" style={{ position: 'absolute', zIndex: 20, left: 0, right: 0, border: '1px solid #94a3b8', borderRadius: 8, background: 'white', boxShadow: '0 6px 18px rgba(0,0,0,.15)', maxHeight: 260, overflowY: 'auto' }}>
                {l.length === 0 ? <div style={{ padding: '8px 10px', fontSize: 12, color: '#64748b' }}>பொருந்தும் Party இல்லை — ➕ அழுத்தி புதிதாகச் சேர்க்கவும்.</div> : l.map((x, j) => (
                  <div key={x.id} role="option" onMouseDown={e => { e.preventDefault(); choose(x.name); }} onMouseEnter={() => setHi(j)} style={{ padding: '7px 10px', cursor: 'pointer', fontSize: 13, background: j === hi ? '#e0f2fe' : 'white', borderBottom: '1px solid #f1f5f9' }}>
                    <b>{x.name}</b> <span style={{ color: '#64748b', fontSize: 11 }}>{[x.city, x.phone, x.type].filter(Boolean).join(' • ')}</span>
                  </div>))}
              </div>);
          })()}
          {partyRec && <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>{partyLines(partyRec).join(' • ')}</div>}
          {np && (
            <div style={{ border: '2px solid #bfdbfe', background: '#f8fbff', borderRadius: 10, padding: 10, marginTop: 8 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8 }}>
                <input aria-label="New Party Name" placeholder="பெயர் *" value={np.name} onChange={e => setNp({ ...np, name: e.target.value })} style={styles.input} />
                <select aria-label="New Party Type" value={np.type} onChange={e => setNp({ ...np, type: e.target.value })} style={styles.input}>{PARTY_TYPES.map(t => <option key={t} value={t}>{t}</option>)}</select>
                <input aria-label="New Party Mobile" placeholder="Mobile" value={np.phone} onChange={e => setNp({ ...np, phone: e.target.value })} style={styles.input} />
                <input aria-label="New Party City" placeholder="ஊர்" value={np.city} onChange={e => setNp({ ...np, city: e.target.value })} style={styles.input} />
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button type="button" style={styles.successBtn} onClick={async () => { try { const p = await saveParty({ ...np, id: undefined } as any); setParties(await loadParties()); choose(p.name); setNp(null); notify('Party சேர்க்கப்பட்டது.'); } catch (e: any) { notify(errMsg(e), 'err'); } }}>சேமி</button>
                <button type="button" style={styles.secondaryBtn} onClick={() => setNp(null)}>ரத்து</button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div>
          <label style={styles.label}>Showroom</label>
          {fixedShowroom ? <div style={{ fontWeight: 'bold', fontSize: 15 }}>🏬 {fixedShowroom}</div> : (
            <>
              <input aria-label="Indent Showroom" list="indent-showrooms" value={showroom} onChange={e => setShowroom(e.target.value)} placeholder="Showroom பெயர்" style={styles.input} />
              <datalist id="indent-showrooms">{showrooms.map(s => <option key={s} value={s} />)}</datalist>
            </>
          )}
        </div>
      )}

      {osAmt > 0 && <div style={{ background: '#fef2f2', border: '1px solid #fca5a5', color: '#991b1b', borderRadius: 10, padding: '8px 12px', fontSize: 13, fontWeight: 700 }}>⚠️ இந்த Party-க்கு ₹{osAmt.toLocaleString('en-IN')} Outstanding உள்ளது</div>}
      {cart.length === 0 ? (
        <div style={{ padding: 16, textAlign: 'center', color: '#64748b', background: '#f8fafc', borderRadius: 10 }}>Cart காலியாக உள்ளது. Catalog-இல் Size-க்கு Pcs உள்ளிட்டு "🛒 Add to Cart" அழுத்தவும்.</div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 700 }}>
            <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['#', 'Item', 'Size', isCust ? 'நிலை' : 'Stock', 'Pcs', 'Colour', 'Remarks', ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>
              {cart.map((c, i) => {
                const t = total(c);
                const over = c.qty > t;
                return (
                  <tr key={c.id} style={{ borderBottom: '1px solid #e2e8f0', background: over ? '#fef2f2' : 'white' }}>
                    <td style={styles.td}>{i + 1}</td>
                    <td style={styles.td}><b>{label(c)}</b><div style={{ fontSize: 11, color: '#64748b' }}>{c.model}{c.cat ? ` • ${c.cat}` : ''}{c.src === 'WIP' ? ' • Production-ல் (Booked)' : ''}</div></td>
                    <td style={{ ...styles.td, fontWeight: 'bold' }}>{c.size === NO_SIZE ? '—' : c.size}</td>
                    <td style={{ ...styles.td, color: t > 0 ? '#059669' : '#b91c1c', fontWeight: 'bold' }}>{isCust ? (t > 0 ? (c.src === 'WIP' ? 'In Production' : 'Available') : 'None') : t}</td>
                    <td style={styles.td}><input aria-label={`Cart Pcs ${i + 1}`} type="number" min={1} step={1} value={c.qty || ''} onChange={e => edit(c.id, { qty: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} style={{ ...styles.tblInput, width: 70, borderColor: over ? '#dc2626' : undefined }} /></td>
                    <td style={styles.td}>
                      <select aria-label={`Cart Colour ${i + 1}`} value={c.pref} onChange={e => edit(c.id, { pref: e.target.value })} style={{ ...styles.tblInput, minWidth: 110 }}>
                        <optgroup label="விருப்பம்">{COLOUR_PREFS.map(p => <option key={p} value={p}>{p}</option>)}</optgroup>
                        {coloursOf(c).length > 0 && <optgroup label="குறிப்பிட்ட Colour">{coloursOf(c).map(p => <option key={p} value={p}>{p}</option>)}</optgroup>}
                      </select>
                    </td>
                    <td style={styles.td}><input aria-label={`Cart Remark ${i + 1}`} value={c.remark} placeholder="உதா: Dark அதிகம்" onChange={e => edit(c.id, { remark: e.target.value })} style={{ ...styles.tblInput, minWidth: 140 }} /></td>
                    <td style={styles.td}>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button type="button" aria-label={`Split line ${i + 1}`} title="இதே Size-க்கு வேறு Colour வரி" onClick={() => split(c)} style={{ ...styles.secondaryBtn, padding: '3px 8px', fontSize: 11 }}>＋</button>
                        <button type="button" aria-label={`Remove cart line ${i + 1}`} onClick={() => remove(c.id)} style={styles.dangerBtn}>✕</button>
                      </div>
                    </td>
                  </tr>);
              })}
            </tbody>
          </table>
          <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>＋ = அதே Item/Size-க்கு இன்னொரு Colour வரி சேர்க்க (உதா: 30 Dark + 20 Light).</div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
        <div><label style={styles.label}>Note (Optional)</label><input aria-label="Order Note" value={note} onChange={e => setNote(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>எதிர்பார்க்கும் தேதி (விருப்பம்)</label><input aria-label="Order Expected Date" type="date" value={expected} onChange={e => setExpected(e.target.value)} style={styles.input} /></div>
      </div>
      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 12px', fontSize: 13, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <span>Lines / Pcs: <b>{cart.length} / {pcs}</b></span>
        {kind === 'ORDER' && val > 0 && <span>Order மதிப்பு (GST தவிர): <b>₹ {val.toFixed(2)}</b></span>}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" aria-label="Save Order" disabled={busy || cart.length === 0} onClick={submit} style={{ ...styles.primaryBtn, flex: 1 }}>{busy ? 'Saving...' : kind === 'INDENT' ? '💾 Save → Indent Form (Stock குறையாது)' : '💾 Save → Order Form (Stock குறையாது)'}</button>
        {cart.length > 0 && <button type="button" aria-label="Clear Cart" onClick={() => { if (window.confirm('Cart-ஐ முழுவதும் காலி செய்யவா?')) clearCart(); }} style={styles.dangerBtn}>🗑 Cart காலி</button>}
      </div>
    </div>
  );
}
