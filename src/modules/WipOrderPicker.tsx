import { useEffect, useMemo, useState } from 'react';
import { errMsg } from '../lib/supabase';
import { loadOrderStock, type OrderStock } from '../lib/orderStock';
import { loadOrders, wipBooked } from '../lib/orders';
import { loadSlipsAll } from '../lib/packingSlip';
import { rateFor } from '../lib/masterStore';
import { loadModelPhotos } from '../lib/batchMeta';
import { sortSizes, NO_SIZE } from '../lib/sizeLedger';
import { addToCart, inCartQty, useCart } from '../lib/orderCart';
import { SwatchChips } from '../components/GallerySlots';
import { Loading, notify, styles } from '../components/ui';
import { tr } from '../lib/i18n';

const STAGE_ICON: Record<string, string> = { Cutting: '✂️', Stitching: '🧵', 'QC Check': '🔍', Packing: '📦' };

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
  const [view, setView] = useState<'grid' | 'slide' | 'list'>('grid');
  const [slideIdx, setSlideIdx] = useState(0);
  const [fProd, setFProd] = useState(''); const [fDesign, setFDesign] = useState(''); const [fMat, setFMat] = useState(''); const [fFit, setFFit] = useState(''); const [fSize, setFSize] = useState(''); const [sort, setSort] = useState<'' | 'low' | 'high' | 'stock'>('');
  const [qty, setQty] = useState<Record<string, string>>({}); // `${model}|${design}|${size}` → typed Pcs

  useEffect(() => {
    (async () => {
      try {
        const [d, o, s] = await Promise.all([loadOrderStock('WIP'), loadOrders(), loadSlipsAll()]);
        setData(d); setBooked(wipBooked(o, s));
        loadModelPhotos().then(p => setPhotoOf(() => p.photoOf)).catch(() => { /* photos optional */ });
      } catch (e: any) { setErr(tr('ஆன் புராசஸ் ஸ்டாக்கை ஏற்ற முடியவில்லை: ', 'Could not load On Process Stock: ') + errMsg(e)); }
    })();
  }, []);

  const cards = useMemo(() => {
    if (!data) return [];
    const m = new Map<string, { model: string; design: string; label: string; stages: Set<string>; colours: Set<string>; sizes: Map<string, { total: number; info: any; stages: Map<string, number> }>; image: string; photos: string[]; swatches: any[]; material: string; fit: string; stageQty: Map<string, number> }>();
    data.stock.forEach(x => {
      const model = String(x.r.model_name || '-'), design = data.designOf(x.r), k = `${model}|${design}`;
      let c = m.get(k);
      if (!c) { c = { model, design, label: data.labelOf(x), stages: new Set(), colours: new Set(), sizes: new Map(), image: '', photos: [], swatches: [], material: '', fit: '', stageQty: new Map() }; m.set(k, c); }
      if (x.stage) c.stages.add(x.stage);
      const col = data.colorOf(x.r); if (col && col !== '-') c.colours.add(col);
      const inf: any = data.infoOf(x.r);
      if (inf) { if (!c.photos.length) c.photos = (inf.photos || []).filter(Boolean); if (!c.swatches.length) c.swatches = inf.swatches || []; c.material = c.material || inf.material || ''; c.fit = c.fit || inf.fit || ''; }
      if (!c.image && !inf?.hideMain) c.image = (photoOf ? photoOf(model, design, col) || photoOf(model, design, '-') : '') || (inf?.photos || []).filter(Boolean)[0] || '';
      const z = c.sizes.get(x.size) || { total: 0, info: data.infoOf(x.r), stages: new Map<string, number>() };
      z.total += x.left; c.sizes.set(x.size, z);
      const stg = x.stage || 'Production'; z.stages.set(stg, (z.stages.get(stg) || 0) + x.left); c.stageQty.set(stg, (c.stageQty.get(stg) || 0) + x.left);
    });
    const t = q.trim().toLowerCase();
    return Array.from(m.values()).filter(c => !t || `${c.label} ${c.model} ${c.design} ${Array.from(c.colours).join(' ')}`.toLowerCase().includes(t)).sort((a, b) => a.label.localeCompare(b.label));
  }, [data, q, photoOf]);

  const free = (model: string, design: string, size: string, total: number) => Math.max(0, total - (booked.get(`${model}|${design}|${size}`) || 0) - inCartQty(cart, model, design, size, '', 'WIP'));

  const add = (c: (typeof cards)[number]) => {
    const items = Array.from(c.sizes.entries()).map(([size, z]) => ({ size, want: Math.floor(Number(qty[`${c.model}|${c.design}|${size}`]) || 0), cap: free(c.model, c.design, size, z.total) })).filter(x => x.want > 0);
    if (items.length === 0) return notify(tr('சைஸுக்கு பீஸ் உள்ளிடவும்.', 'Enter Pcs for the size.'), 'err');
    const over = items.find(x => x.want > x.cap);
    if (over) return notify(tr(`${c.label} ${over.size}: இப்போது பதிவு செய்யக்கூடியது ${hideQty ? tr('அவ்வளவு இல்லை', 'not that many') : over.cap + tr(' பீஸ் மட்டுமே', ' Pcs only')}.`, `${c.label} ${over.size}: what can be entered now is ${hideQty ? tr('அவ்வளவு இல்லை', 'not that many') : over.cap + tr(' பீஸ் மட்டுமே', ' Pcs only')}.`), 'err');
    addToCart(items.map(x => ({ model: c.model, design: c.design, size: x.size, qty: x.want, cat: '', src: 'WIP' as const })));
    setQty(p => { const n = { ...p }; items.forEach(x => delete n[`${c.model}|${c.design}|${x.size}`]); return n; });
    notify(tr(`🛒 ${c.label}: ${items.reduce((a, x) => a + x.want, 0)} பீஸ் (ஆன் புராசஸ்) கார்ட்டில் சேர்க்கப்பட்டது.`, `🛒 ${c.label}: ${items.reduce((a, x) => a + x.want, 0)} Pcs (On Process) added to Cart.`));
  };

  if (err) return <div style={{ color: '#b91c1c' }}>{err}</div>;
  if (!data) return <Loading />;
  type Card = (typeof cards)[number];
  const inCart = cart.filter(l => l.src === 'WIP').reduce((a, l) => a + l.qty, 0);
  const uniq = (f: (c: Card) => string[]) => (Array.from(new Set<string>(cards.flatMap(f).filter(Boolean))) as string[]).sort((a, b) => a.localeCompare(b));
  const sizeOpts = (Array.from(new Set<string>(cards.flatMap(c => Array.from(c.sizes.keys()) as string[]))) as string[]).sort(sortSizes);
  const rateOf = (c: Card) => { const v = (Array.from(c.sizes.entries()) as [string, { info: any }][]).map(([sz, z]) => { const r = rateFor(z.info, sz); return (kind === 'INDENT' ? r.mrp : r.price) || 0; }).filter(n => n > 0); return v.length ? Math.min(...v) : 0; };
  const totalOf = (c: Card) => (Array.from(c.sizes.values()) as { total: number }[]).reduce((a, z) => a + z.total, 0);
  const shown = cards
    .filter(c => (!fProd || c.model === fProd) && (!fDesign || c.design === fDesign) && (!fMat || c.material === fMat) && (!fFit || c.fit === fFit) && (!fSize || c.sizes.has(fSize)))
    .sort((a, b) => sort === 'low' ? rateOf(a) - rateOf(b) : sort === 'high' ? rateOf(b) - rateOf(a) : sort === 'stock' ? totalOf(b) - totalOf(a) : 0);
  const sizeTotals = new Map<string, number>();
  shown.forEach(c => (Array.from(c.sizes.entries()) as [string, { total: number }][]).forEach(([sz, z]) => sizeTotals.set(sz, (sizeTotals.get(sz) || 0) + z.total)));
  const grand = shown.reduce((a, c) => a + totalOf(c), 0);
  const idx = Math.min(slideIdx, Math.max(0, shown.length - 1));
  const sel = { ...styles.input, maxWidth: 190 } as const;
  const vbtn = (k: 'grid' | 'slide' | 'list', t: string) => <button type="button" onClick={() => { setView(k); setSlideIdx(0); }} style={{ ...styles.secondaryBtn, padding: '6px 12px', fontSize: 13, ...(view === k ? { background: '#0f172a', color: 'white' } : {}) }}>{t}</button>;

  const renderCard = (c: Card, row: boolean) => {
    const sizes = (Array.from(c.sizes.entries()) as [string, { total: number; info: any; stages: Map<string, number> }][]).sort((a, b) => sortSizes(a[0], b[0]));
    const photo = c.image
      ? <img src={c.image} alt={c.design} loading="lazy" onClick={() => setZoom(c.image)} style={{ width: '100%', aspectRatio: '3 / 4', maxHeight: row ? 220 : view === 'slide' ? '70vh' : 320, objectFit: 'cover', objectPosition: 'center top', borderRadius: 10, cursor: 'zoom-in', background: '#f1f5f9', display: 'block', marginBottom: 8 }} />
      : <div style={{ height: 90, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f1f5f9', color: '#94a3b8', fontSize: 12, borderRadius: 10, marginBottom: 8 }}>{tr(`படம் இல்லை`, `No Photo`)}</div>;
    const body = (
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 'bold', color: '#0f172a' }}>{c.label}</div>
        <div style={{ fontSize: 12, color: '#64748b' }}>{c.model}{c.colours.size > 0 ? ` • ${(Array.from(c.colours) as string[]).join(', ')}` : ''}</div>
        {c.photos.length > 1 && <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', margin: '6px 0' }}>{c.photos.map((u, i) => <img key={i} src={u} alt="" loading="lazy" onClick={() => setZoom(u)} style={{ width: 46, height: 58, objectFit: 'cover', objectPosition: 'center top', borderRadius: 6, border: '1px solid #cbd5e1', cursor: 'zoom-in' }} />)}</div>}
        {c.swatches.length > 0 && <div style={{ marginBottom: 6 }}><SwatchChips swatches={c.swatches} size={30} /></div>}
        {(c.material || c.fit) && <div style={{ fontSize: 11, color: '#475569' }}>{c.material ? `Material: ${c.material}` : ''}{c.fit ? ` • Fit: ${c.fit}` : ''}</div>}
        <div style={{ margin: '6px 0', padding: '6px 8px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 8, fontSize: 12 }}>
          <div style={{ fontWeight: 800, color: '#c2410c', marginBottom: 2 }}>{tr(`🏭 புராசஸ்`, `🏭 Process`)}</div>
          {(Array.from(c.stageQty.entries()) as [string, number][]).map(([st, n]) => <div key={st} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{STAGE_ICON[st] || '⚙️'} {st}</span>{!hideQty && <b>{tr(`${n} பீஸ்`, `${n} Pcs`)}</b>}</div>)}
        </div>
        <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
          <thead><tr style={{ background: '#fff7ed', textAlign: 'center' }}><th style={{ padding: 4, textAlign: 'left' }}>{tr(`சைஸ்`, `Size`)}</th>{!hideQty && <th>{tr(`வரும்`, `arrives`)}</th>}<th>{tr(`புராசஸ்`, `Process`)}</th><th>{kind === 'INDENT' ? 'MRP' : 'Rate'}</th><th>{tr(`ஆர்டர்`, `Order`)}</th></tr></thead>
          <tbody>{sizes.map(([sz, z]) => {
            const f = free(c.model, c.design, sz, z.total);
            const rt = rateFor(z.info, sz);
            const key = `${c.model}|${c.design}|${sz}`;
            return (
              <tr key={sz} style={{ borderTop: '1px solid #f1f5f9', textAlign: 'center' }}>
                <td style={{ padding: 4, textAlign: 'left', fontWeight: 700 }}>{sz === NO_SIZE ? '—' : sz}</td>
                {!hideQty && <td>{f}</td>}
                <td style={{ fontSize: 11, color: '#9a3412' }}>{(Array.from(z.stages.keys()) as string[]).map(st => `${STAGE_ICON[st] || ''} ${st}`).join(' / ')}</td>
                <td style={{ color: '#b91c1c', fontWeight: 700 }}>{(kind === 'INDENT' ? rt.mrp : rt.price) ? `₹${kind === 'INDENT' ? rt.mrp : rt.price}` : '-'}</td>
                <td style={{ padding: 3 }}>
                  <input aria-label={tr(`டபிள்யூஐபி ஆர்டர் பீஸ் ${c.model} ${c.design} ${sz}`, `WIP Order Pcs ${c.model} ${c.design} ${sz}`)} type="number" min={0} step={1} max={f} disabled={f <= 0} placeholder={f <= 0 ? (hideQty ? '—' : 'Full') : '0'} value={qty[key] || ''}
                    onChange={e => { const v = e.target.value; setQty(p => ({ ...p, [key]: v === '' ? '' : String(Math.min(f, Math.max(0, Math.floor(Number(v) || 0)))) })); }}
                    style={{ ...styles.tblInput, width: 64, textAlign: 'center', border: '2px solid #fdba74' }} />
                </td>
              </tr>);
          })}</tbody>
        </table>
        <button type="button" onClick={() => add(c)} style={{ ...styles.primaryBtn, width: '100%', marginTop: 8, background: '#ea580c' }}>{tr(`🛒 கார்ட்டில் சேர் (ஆன் புராசஸ்)`, `🛒 Add to Cart (On Process)`)}</button>
      </div>
    );
    return (
      <div key={`${c.model}|${c.design}`} style={{ border: '1px solid #fdba74', borderRadius: 12, padding: 12, background: 'white', ...(row ? { display: 'flex', gap: 14, alignItems: 'flex-start' } : {}) }}>
        {row ? <div style={{ width: 150, flexShrink: 0 }}>{photo}</div> : photo}
        {body}
      </div>
    );
  };

  return (
    <div>
      <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, padding: '8px 12px', fontSize: 12, color: '#9a3412', marginBottom: 10 }}>
        {tr(`🏭 இவை இன்னும் தயாரிப்பில் உள்ள பீஸ்கள். இங்கு ஆர்டர் செய்தால்`, `🏭 These are pieces still in production. If you order here`)} <b>{tr(`புக் ஆனவை`, `Booked`)}</b> {tr(`ஆகும்; ஸ்டாக் வந்தபின் ஆபீஸ் ஸ்லிப் போடும். (15 நாளுக்கு மேல் ஆனால் எச்சரிக்கை வரும்.)`, `it will be pending; the Office will make the slip once stock arrives. (A warning appears after 15 days.)`)}
      </div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="text" aria-label={tr('ஆன் புராசஸ் தேடல்', 'On Process Search')} placeholder={tr('🔍 மாடல் / டிசைன் தேடுக...', '🔍 Search Model / Design...')} value={q} onChange={e => { setQ(e.target.value); setSlideIdx(0); }} style={{ ...styles.input, maxWidth: 260 }} />
        <span style={{ fontSize: 12, color: '#64748b' }}>{tr(`${shown.length} டிசைன்(கள்)`, `${shown.length} Design(s)`)}</span>
        {vbtn('grid', tr('▦ கட்டம்', '▦ Grid'))}{vbtn('slide', tr('🎞️ ஸ்லைடு', '🎞️ Slide'))}{vbtn('list', tr('☰ பட்டியல்', '☰ List'))}
        {inCart > 0 && <button type="button" onClick={onOpenCart} style={{ ...styles.primaryBtn, background: '#0f766e' }}>{tr(`🛒 கார்ட் திற (${inCart} பீஸ் ஆன் புராசஸ்)`, `🛒 Open Cart (${inCart} Pcs On Process)`)}</button>}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: 10, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, marginBottom: 10 }}>
        <span style={{ fontSize: 12, fontWeight: 700 }}>{tr(`🔎 வடிகட்டி:`, `🔎 Filter:`)}</span>
        <select aria-label={tr('பொருள் வடிகட்டி', 'Product Filter')} value={fProd} onChange={e => { setFProd(e.target.value); setSlideIdx(0); }} style={sel}><option value="">{tr(`பொருள் (எல்லாம்)`, `Product (All)`)}</option>{uniq(c => [c.model]).map(v => <option key={v} value={v}>{v}</option>)}</select>
        <select aria-label={tr('டிசைன் வடிகட்டி', 'Design Filter')} value={fDesign} onChange={e => { setFDesign(e.target.value); setSlideIdx(0); }} style={sel}><option value="">{tr(`டிசைன் (எல்லாம்)`, `Design (All)`)}</option>{uniq(c => [c.design]).map(v => <option key={v} value={v}>{v}</option>)}</select>
        <select aria-label={tr('மெட்டீரியல் வடிகட்டி', 'Material Filter')} value={fMat} onChange={e => { setFMat(e.target.value); setSlideIdx(0); }} style={sel}><option value="">{tr(`மெட்டீரியல் (எல்லாம்)`, `Material (All)`)}</option>{uniq(c => [c.material]).map(v => <option key={v} value={v}>{v}</option>)}</select>
        <select aria-label={tr('ஃபிட் வடிகட்டி', 'Fit Filter')} value={fFit} onChange={e => { setFFit(e.target.value); setSlideIdx(0); }} style={sel}><option value="">{tr(`ஃபிட் (எல்லாம்)`, `Fit (All)`)}</option>{uniq(c => [c.fit]).map(v => <option key={v} value={v}>{v}</option>)}</select>
        <select aria-label={tr('சைஸ் வடிகட்டி', 'Size Filter')} value={fSize} onChange={e => { setFSize(e.target.value); setSlideIdx(0); }} style={sel}><option value="">{tr(`சைஸ் (எல்லாம்)`, `Size (All)`)}</option>{sizeOpts.map(v => <option key={v} value={v}>{v === NO_SIZE ? '—' : v}</option>)}</select>
        <select aria-label={tr('ரேட் வரிசை', 'Rate Sort')} value={sort} onChange={e => { setSort(e.target.value as any); setSlideIdx(0); }} style={sel}><option value="">{tr(`வரிசை (இல்லை)`, `Sort (none)`)}</option><option value="low">{kind === 'INDENT' ? 'MRP' : 'Rate'}: குறைவு → அதிகம்</option><option value="high">{kind === 'INDENT' ? 'MRP' : 'Rate'}: அதிகம் → குறைவு</option>{!hideQty && <option value="stock">{tr(`ஸ்டாக்: அதிகம் → குறைவு`, `Stock: high → low`)}</option>}</select>
      </div>
      {!hideQty && shown.length > 0 && (
        <div style={{ padding: '10px 12px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, marginBottom: 10, fontSize: 13 }}>
          🏭 <b>{tr(`மொத்தம் புரொடக்ஷனில்:`, `Total in Production:`)} <span style={{ fontSize: 20, color: '#c2410c' }}>{tr(`${grand} பீஸ்`, `${grand} Pcs`)}</span></b> <span style={{ color: '#64748b' }}>{tr(`${shown.length} டிசைன்(கள்)`, `${shown.length} Design(s)`)}</span>
          <div style={{ marginTop: 4, display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 12 }}>Size வாரி: {(Array.from(sizeTotals.entries()) as [string, number][]).sort((a, b) => sortSizes(a[0], b[0])).map(([sz, n]) => <span key={sz} style={{ background: 'white', border: '1px solid #fed7aa', borderRadius: 12, padding: '1px 10px', fontWeight: 700 }}>{sz === NO_SIZE ? '—' : sz}: {n}</span>)}</div>
        </div>
      )}
      {zoom && <div onClick={() => setZoom('')} style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'zoom-out' }}><img src={zoom} alt="" style={{ maxWidth: '94vw', maxHeight: '92vh', objectFit: 'contain' }} /></div>}
      {shown.length === 0 ? <div style={{ padding: 16, textAlign: 'center', color: '#64748b', background: '#f8fafc', borderRadius: 10 }}>{tr(`பொருந்தும் பீஸ் எதுவும் புரொடக்ஷனில் இல்லை.`, `No matching pieces in Production.`)}</div>
        : view === 'grid' ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 12 }}>{shown.map(c => renderCard(c, false))}</div>
        : view === 'list' ? <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{shown.map(c => renderCard(c, true))}</div>
        : (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <button type="button" disabled={idx <= 0} onClick={() => setSlideIdx(idx - 1)} style={styles.secondaryBtn}>{tr(`◀ முந்தையது`, `◀ Previous`)}</button>
              <b style={{ fontSize: 13 }}>{idx + 1} / {shown.length}</b>
              <button type="button" disabled={idx >= shown.length - 1} onClick={() => setSlideIdx(idx + 1)} style={styles.secondaryBtn}>{tr(`அடுத்தது ▶`, `Next ▶`)}</button>
            </div>
            <div style={{ maxWidth: 560, margin: '0 auto' }}>{renderCard(shown[idx], false)}</div>
          </div>
        )}
    </div>
  );
}
