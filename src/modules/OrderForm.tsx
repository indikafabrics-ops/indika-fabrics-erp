import { useEffect, useMemo, useState } from 'react';
import { errMsg } from '../lib/supabase';
import { normalizeRole, todayStr } from '../lib/helpers';
import { loadParties, saveParty, searchParties, blankParty, partyLines, PARTY_TYPES, type Party } from '../lib/parties';
import { loadOrderStock, type OrderStock } from '../lib/orderStock';
import { addOrder, orderPcs, orderValue, type Order } from '../lib/orders';
import type { SlipLine } from '../lib/packingSlip';
import { catOf } from '../lib/stockCat';
import { logAction } from '../lib/audit';
import { isOffline, OFFLINE_MSG } from '../lib/net';
import OrderPicker from './OrderPicker';
import { Loading, notify, styles } from '../components/ui';

interface Props {
  user: any;
  kind: 'ORDER' | 'INDENT';
  /** Showroom user: fixed. Office / Admin making an indent: pick from `showrooms`. */
  showroom?: string;
  showrooms?: string[];
  focusItem?: { model: string; design: string } | null;
  onDone: (o: Order) => void;
  onCancel: () => void;
}

/** Party Order (customer, Rate) or Showroom Indent (MRP) – nothing is taken from stock; the Office approves and makes the Packing Slip */
export default function OrderForm({ user, kind, showroom: fixedShowroom, showrooms = [], focusItem, onDone, onCancel }: Props) {
  const me = String(user?.full_name || user?.username || '');
  const [data, setData] = useState<OrderStock | null>(null);
  const [err, setErr] = useState('');
  const [parties, setParties] = useState<Party[]>([]);
  const [party, setParty] = useState(''); const [partyQ, setPartyQ] = useState(''); const [open, setOpen] = useState(false); const [hi, setHi] = useState(0);
  const [showroom, setShowroom] = useState(fixedShowroom || '');
  const [lines, setLines] = useState<SlipLine[]>([]);
  const [note, setNote] = useState(''); const [expected, setExpected] = useState('');
  const [catF, setCatF] = useState('');
  const [np, setNp] = useState<ReturnType<typeof blankParty> | null>(null);
  const [focus, setFocus] = useState(focusItem || null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadOrderStock().then(setData).catch(e => setErr('Stock ஏற்ற முடியவில்லை: ' + errMsg(e)));
    if (kind === 'ORDER') loadParties().then(setParties).catch(() => { /* optional */ });
  }, [kind]);
  const partyRec = parties.find(p => p.name === party.trim());
  const stock = useMemo(() => (data ? data.stock.filter(x => !catF || catOf(data.cats, x.r.batch_code) === catF) : []), [data, catF]);

  const choose = (n: string) => { setParty(n); setPartyQ(n); setOpen(false); };
  const submit = async () => {
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    if (!data) return;
    if (lines.length === 0) return notify('Order-ல் எந்த Item-உம் இல்லை.', 'err');
    if (kind === 'ORDER' && !partyRec) return notify('பட்டியலில் இருந்து Party-ஐத் தேர்வு செய்யவும் (அல்லது ➕ புதிய Party சேர்க்கவும்).', 'err');
    if (kind === 'INDENT' && !showroom.trim()) return notify('Showroom பெயர் தேவை.', 'err');
    // an item+size must not be promised more than the godown holds (colour wishes share the item's total)
    const need = new Map<string, number>(); const have = new Map<string, number>();
    lines.forEach(l => { const x = data.stock.find(y => y.key === `${l.batch}|${l.size}`); if (!x) return; const g = `${data.labelOf(x)}|${l.size}`; need.set(g, (need.get(g) || 0) + l.qty); if (!have.has(g)) have.set(g, data.stock.filter(y => data.labelOf(y) === data.labelOf(x) && y.size === l.size).reduce((a, y) => a + y.left, 0)); });
    for (const [g, n] of need) if (n > (have.get(g) || 0)) return notify(`${g.replace('|', ' Size ')}: Stock-ல் ${have.get(g) || 0} Pcs மட்டுமே உள்ளது.`, 'err');
    setBusy(true);
    try {
      const at = new Date().toISOString();
      const o = await addOrder(no => ({
        no, date: todayStr(), party: kind === 'INDENT' ? showroom.trim() : partyRec!.name, ...(kind === 'ORDER' ? { partyPhone: partyRec!.phone, partyGst: partyRec!.gst } : { kind: 'INDENT' as const, showroom: showroom.trim() }),
        note: note.trim(), lines, status: 'SUBMITTED', by: me, byRole: normalizeRole(user?.role), at, ...(expected ? { expected } : {}), events: [{ t: 'CREATE', by: me, at }]
      }));
      logAction(`${kind === 'INDENT' ? 'Indent' : 'Order'} ${o.no}: ${o.party} ${orderPcs(o)} pcs`);
      notify(`✅ ${kind === 'INDENT' ? 'Indent' : 'Order'} ${o.no} பதிவானது (${orderPcs(o)} Pcs). Office Approve செய்தபின் Packing Slip ஆகும்.`);
      onDone(o);
    } catch (e: any) { notify('பதிவு தோல்வி: ' + errMsg(e), 'err'); } finally { setBusy(false); }
  };

  if (err) return <div style={{ color: '#b91c1c' }}>{err}</div>;
  if (!data) return <Loading />;
  const val = orderValue({ lines });
  return (
    <div style={{ border: '2px solid #93c5fd', borderRadius: 12, padding: 14, background: 'white', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <h4 style={{ margin: 0, color: '#0f172a' }}>{kind === 'INDENT' ? '🏬 புதிய Showroom Indent' : '📝 புதிய Order'}</h4>
        <button type="button" onClick={onCancel} style={{ ...styles.secondaryBtn, padding: '4px 12px', fontSize: 12 }}>✕ மூடு</button>
      </div>

      {kind === 'ORDER' ? (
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

      {kind === 'ORDER' && <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <label style={{ ...styles.label, margin: 0 }}>Stock பிரிவு</label>
        <select aria-label="Order Stock Category" value={catF} onChange={e => setCatF(e.target.value)} style={{ ...styles.input, maxWidth: 240 }}><option value="">எல்லா பிரிவு</option>{['Main Stock', 'Online Stock', 'Existing Stock', 'Others'].map(c => <option key={c} value={c}>{c}</option>)}</select>
      </div>}

      <OrderPicker stock={stock} labelOf={data.labelOf} colorOf={data.colorOf} designOf={data.designOf} infoOf={data.infoOf} lines={lines} onChange={setLines} mode={kind === 'INDENT' ? 'showroom' : 'customer'} focusItem={focus} onFocused={() => setFocus(null)} />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
        <div><label style={styles.label}>Note (Optional)</label><input aria-label="Order Note" value={note} onChange={e => setNote(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>எதிர்பார்க்கும் தேதி (விருப்பம்)</label><input aria-label="Order Expected Date" type="date" value={expected} onChange={e => setExpected(e.target.value)} style={styles.input} /></div>
      </div>
      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 12px', fontSize: 13, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <span>Items / Pcs: <b>{lines.length} / {orderPcs({ lines })}</b></span>
        {kind === 'ORDER' && val > 0 && <span>Order மதிப்பு (GST தவிர): <b>₹ {val.toFixed(2)}</b></span>}
      </div>
      <button type="button" aria-label="Submit Order" disabled={busy} onClick={submit} style={styles.primaryBtn}>{busy ? 'Saving...' : kind === 'INDENT' ? '🏬 Indent சமர்ப்பி (Stock குறையாது)' : '📝 Order சமர்ப்பி (Stock குறையாது)'}</button>
    </div>
  );
}
