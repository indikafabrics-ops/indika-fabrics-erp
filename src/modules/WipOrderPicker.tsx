import { useEffect, useMemo, useState } from 'react';
import { errMsg } from '../lib/supabase';
import { loadOrderStock, type OrderStock } from '../lib/orderStock';
import { loadOrders, wipBooked } from '../lib/orders';
import { loadSlipsAll } from '../lib/packingSlip';
import { rateFor } from '../lib/masterStore';
import { loadModelPhotos } from '../lib/batchMeta';
import { sortSizes, NO_SIZE } from '../lib/sizeLedger';
import { addToCart, inCartQty, useCart } from '../lib/orderCart';
import { Loading, notify, styles } from '../components/ui';

/**
 * Order Form → "🏭 On Process": pieces still being made (cutting / stitching / finishing …).
 * A customer may book them now; they wait as "Booked" until the stock arrives and the Office makes the slip.
 * Never more than the WIP pieces that are not already promised to another open order.
 */
export default function WipOrderPicker({ kind, hideQty, onOpenCart }: { kind: 'ORDER' | 'INDENT'; hideQty: boolean; onOpenCart: () => void }) {
  const cart = useCart();
  const [data, setData] = useState<OrderStock | null>(null);
  const [booked, setBooked] = useState<Map<string, number>>(new Map());
  const [err, setErr] = useState('');
  const [photoOf, setPhotoOf] = useState<((m: string, d: string, c: string) => string) | null>(null);
  const [zoom, setZoom] = useState('');
  const [q, setQ] = useState('');
  const [qty, setQty] = useState<Record<string, string>>({}); // `${model}|${design}|${size}` → typed Pcs

  useEffect(() => {
    (async () => {
      try {
        const [d, o, s] = await Promise.all([loadOrderStock('WIP'), loadOrders(), loadSlipsAll()]);
        setData(d); setBooked(wipBooked(o, s));
        loadModelPhotos().then(p => setPhotoOf(() => p.photoOf)).catch(() => { /* photos optional */ });
      } catch (e: any) { setErr('On Process Stock ஏற்ற முடியவில்லை: ' + errMsg(e)); }
    })();
  }, []);

  const cards = useMemo(() => {
    if (!data) return [];
    const m = new Map<string, { model: string; design: string; label: string; stages: Set<string>; colours: Set<string>; sizes: Map<string, { total: number; info: any }>; image: string }>();
    data.stock.forEach(x => {
      const model = String(x.r.model_name || '-'), design = data.designOf(x.r), k = `${model}|${design}`;
      let c = m.get(k);
      if (!c) { c = { model, design, label: data.labelOf(x), stages: new Set(), colours: new Set(), sizes: new Map(), image: '' }; m.set(k, c); }
      if (x.stage) c.stages.add(x.stage);
      const col = data.colorOf(x.r); if (col && col !== '-') c.colours.add(col);
      const inf: any = data.infoOf(x.r);
      if (!c.image && !inf?.hideMain) c.image = (photoOf ? photoOf(model, design, col) || photoOf(model, design, '-') : '') || (inf?.photos || []).filter(Boolean)[0] || '';
      const z = c.sizes.get(x.size) || { total: 0, info: data.infoOf(x.r) };
      z.total += x.left; c.sizes.set(x.size, z);
    });
    const t = q.trim().toLowerCase();
    return Array.from(m.values()).filter(c => !t || `${c.label} ${c.model} ${c.design} ${Array.from(c.colours).join(' ')}`.toLowerCase().includes(t)).sort((a, b) => a.label.localeCompare(b.label));
  }, [data, q, photoOf]);

  const free = (model: string, design: string, size: string, total: number) => Math.max(0, total - (booked.get(`${model}|${design}|${size}`) || 0) - inCartQty(cart, model, design, size, '', 'WIP'));

  const add = (c: (typeof cards)[number]) => {
    const items = Array.from(c.sizes.entries()).map(([size, z]) => ({ size, want: Math.floor(Number(qty[`${c.model}|${c.design}|${size}`]) || 0), cap: free(c.model, c.design, size, z.total) })).filter(x => x.want > 0);
    if (items.length === 0) return notify('Size-க்கு Pcs உள்ளிடவும்.', 'err');
    const over = items.find(x => x.want > x.cap);
    if (over) return notify(`${c.label} ${over.size}: இப்போது பதிவு செய்யக்கூடியது ${hideQty ? 'அவ்வளவு இல்லை' : over.cap + ' Pcs மட்டுமே'}.`, 'err');
    addToCart(items.map(x => ({ model: c.model, design: c.design, size: x.size, qty: x.want, cat: '', src: 'WIP' as const })));
    setQty(p => { const n = { ...p }; items.forEach(x => delete n[`${c.model}|${c.design}|${x.size}`]); return n; });
    notify(`🛒 ${c.label}: ${items.reduce((a, x) => a + x.want, 0)} Pcs (On Process) Cart-ல் சேர்க்கப்பட்டது.`);
  };

  if (err) return <div style={{ color: '#b91c1c' }}>{err}</div>;
  if (!data) return <Loading />;
  const inCart = cart.filter(l => l.src === 'WIP').reduce((a, l) => a + l.qty, 0);
  return (
    <div>
      <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, padding: '8px 12px', fontSize: 12, color: '#9a3412', marginBottom: 10 }}>
        🏭 இவை இன்னும் தயாரிப்பில் உள்ள Pieces. இங்கு Order செய்தால் <b>Booked</b> ஆகும்; Stock வந்தபின் Office Slip போடும். (15 நாளுக்கு மேல் ஆனால் எச்சரிக்கை வரும்.)
      </div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="text" aria-label="On Process Search" placeholder="🔍 Model / Design தேடுக..." value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, maxWidth: 260 }} />
        {inCart > 0 && <button type="button" onClick={onOpenCart} style={{ ...styles.primaryBtn, background: '#0f766e' }}>🛒 Cart திற ({inCart} Pcs On Process)</button>}
      </div>
      {zoom && <div onClick={() => setZoom('')} style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'zoom-out' }}><img src={zoom} alt="" style={{ maxWidth: '94vw', maxHeight: '92vh', objectFit: 'contain' }} /></div>}
      {cards.length === 0 ? <div style={{ padding: 16, textAlign: 'center', color: '#64748b', background: '#f8fafc', borderRadius: 10 }}>தற்போது Production-ல் Pieces எதுவும் இல்லை.</div> : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 12 }}>
          {cards.map(c => {
            const sizes = Array.from(c.sizes.entries()).sort((a, b) => sortSizes(a[0], b[0]));
            return (
              <div key={`${c.model}|${c.design}`} style={{ border: '1px solid #fdba74', borderRadius: 12, padding: 12, background: 'white' }}>
                {c.image ? <img src={c.image} alt={c.design} loading="lazy" onClick={() => setZoom(c.image)} style={{ width: '100%', aspectRatio: '3 / 4', maxHeight: 320, objectFit: 'cover', objectPosition: 'center top', borderRadius: 10, cursor: 'zoom-in', background: '#f1f5f9', display: 'block', marginBottom: 8 }} /> : <div style={{ height: 90, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f1f5f9', color: '#94a3b8', fontSize: 12, borderRadius: 10, marginBottom: 8 }}>No Photo</div>}
                <div style={{ fontWeight: 'bold', color: '#0f172a' }}>{c.label}</div>
                <div style={{ fontSize: 12, color: '#64748b' }}>{c.model}{c.colours.size > 0 ? ` • ${Array.from(c.colours).join(', ')}` : ''}</div>
                <div style={{ fontSize: 11, margin: '4px 0 6px', color: '#c2410c', fontWeight: 700 }}>🏭 {Array.from(c.stages).join(' / ') || 'Production'}</div>
                <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                  <thead><tr style={{ background: '#fff7ed', textAlign: 'center' }}><th style={{ padding: 4, textAlign: 'left' }}>Size</th>{!hideQty && <th>வரும்</th>}<th>{kind === 'INDENT' ? 'MRP' : 'Rate'}</th><th>Order</th></tr></thead>
                  <tbody>{sizes.map(([sz, z]) => {
                    const f = free(c.model, c.design, sz, z.total);
                    const rt = rateFor(z.info, sz);
                    const key = `${c.model}|${c.design}|${sz}`;
                    return (
                      <tr key={sz} style={{ borderTop: '1px solid #f1f5f9', textAlign: 'center' }}>
                        <td style={{ padding: 4, textAlign: 'left', fontWeight: 700 }}>{sz === NO_SIZE ? '—' : sz}</td>
                        {!hideQty && <td>{f}</td>}
                        <td style={{ color: '#b91c1c', fontWeight: 700 }}>{(kind === 'INDENT' ? rt.mrp : rt.price) ? `₹${kind === 'INDENT' ? rt.mrp : rt.price}` : '-'}</td>
                        <td style={{ padding: 3 }}>
                          <input aria-label={`WIP Order Pcs ${c.model} ${c.design} ${sz}`} type="number" min={0} step={1} max={f} disabled={f <= 0} placeholder={f <= 0 ? (hideQty ? '—' : 'Full') : '0'} value={qty[key] || ''}
                            onChange={e => { const v = e.target.value; setQty(p => ({ ...p, [key]: v === '' ? '' : String(Math.min(f, Math.max(0, Math.floor(Number(v) || 0)))) })); }}
                            style={{ ...styles.tblInput, width: 64, textAlign: 'center', border: '2px solid #fdba74' }} />
                        </td>
                      </tr>);
                  })}</tbody>
                </table>
                <button type="button" onClick={() => add(c)} style={{ ...styles.primaryBtn, width: '100%', marginTop: 8, background: '#ea580c' }}>🛒 Add to Cart (On Process)</button>
              </div>);
          })}
        </div>
      )}
    </div>
  );
}
