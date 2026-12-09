import { useEffect, useMemo, useState } from 'react';
import { rateFor, type DesignInfo } from '../lib/masterStore';
import { sortSizes, NO_SIZE } from '../lib/sizeLedger';
import type { SlipLine } from '../lib/packingSlip';
import { notify, styles } from '../components/ui';
import { tr } from '../lib/i18n';

export interface StockRow { key: string; r: any; size: string; left: number; /** On Process only: the production stage of this batch */ stage?: string }
export const COLOUR_PREFS = ['Assorted', 'Light', 'Dark', 'Medium'];
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

interface Props {
  stock: StockRow[];
  labelOf: (x: { r: any }) => string;
  colorOf: (r: any) => string;
  designOf: (r: any) => string;
  infoOf: (r: any) => DesignInfo | undefined;
  lines: SlipLine[];
  onChange: (l: SlipLine[]) => void;
  /** customer / party order → Rate only (no MRP); showroom indent → MRP only (no Rate) */
  mode?: 'customer' | 'showroom';
  /** open this Model + Design card straight away (from the Catalog's Order button) */
  focusItem?: { model: string; design: string } | null;
  onFocused?: () => void;
  /** the caller already shows the lines (Order edit) */
  hideLines?: boolean;
}

/**
 * Order-க்கான Item அட்டை (Catalog போல): Item தேடு → Size வாரியாக Stock / Rate / MRP பார்த்து Pcs உள்ளிடு →
 * Colour (Assorted / Light / Dark / Medium அல்லது குறிப்பிட்ட Colour) + Remarks → "Order-ல் சேர்".
 * Stock இங்கே குறையாது; Office Approve செய்து Slip ஆகும்போதுதான் குறையும்.
 */
export default function OrderPicker({ stock, labelOf, colorOf, designOf, infoOf, lines, onChange, mode = 'customer', focusItem, onFocused, hideLines = false }: Props) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string>('');           // chosen item (group label)
  const [pref, setPref] = useState('Assorted');
  const [qty, setQty] = useState<Record<string, string>>({}); // size → typed qty
  const [remark, setRemark] = useState('');

  // group stock rows by item (Local Name · Design)
  const groups = useMemo(() => {
    const m = new Map<string, StockRow[]>();
    stock.forEach(x => { const g = labelOf(x); m.set(g, [...(m.get(g) || []), x]); });
    return m;
  }, [stock, labelOf]);

  useEffect(() => {
    if (!focusItem || groups.size === 0) return;
    const hit = [...groups.entries()].filter(([, rs]) => String(rs[0].r.model_name) === focusItem.model && designOf(rs[0].r) === focusItem.design).map(([g]) => g);
    if (hit.length === 1) { setOpen(hit[0]); setQty({}); setRemark(''); setPref('Assorted'); }
    else if (hit.length > 1) setQ(focusItem.design); // several Local Names → let the user pick
    else notify(tr('இந்தப் பொருளுக்கு கிடங்கு இருப்பு இல்லை.', 'No Godown stock for this item.'), 'err');
    onFocused?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusItem, groups]);

  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [] as string[];
    const toks = t.split(/\s+/);
    return [...groups.entries()].filter(([g, rows]) => {
      const hay = `${g} ${rows[0].r.model_name} ${rows.map(x => `${x.r.batch_code} ${colorOf(x.r)}`).join(' ')}`.toLowerCase();
      return toks.every(tk => hay.includes(tk));
    }).map(([g]) => g).sort((a, b) => { const qa = (groups.get(a) || []).reduce((n, x) => n + x.left, 0), qb = (groups.get(b) || []).reduce((n, x) => n + x.left, 0); return qb - qa || a.localeCompare(b); }).slice(0, 10); // most stock first
  }, [q, groups, colorOf]);

  const rowsOf = open ? groups.get(open) || [] : [];
  const first = rowsOf[0]?.r;
  const info = first ? infoOf(first) : undefined;
  const colours: string[] = Array.from(new Set<string>(rowsOf.map(x => colorOf(x.r)).filter(c => c && c !== '-'))).sort();
  const sizes: string[] = Array.from(new Set<string>(rowsOf.map(x => x.size))).sort(sortSizes);

  // stock of this item+size for the chosen colour choice (a preference means "any colour")
  const usable = (size: string) => rowsOf.filter(x => x.size === size && (COLOUR_PREFS.includes(pref) || colorOf(x.r) === pref));
  const stockOf = (size: string) => usable(size).reduce((a, x) => a + x.left, 0);
  // already in the order for this item+size (any colour) – so the same pieces are not promised twice
  const inOrder = (size: string, colour?: string) => lines.filter(l => l.size === size && rowsOf.some(x => x.r.batch_code === l.batch) && (!colour || l.color === colour)).reduce((a, l) => a + l.qty, 0);
  const free = (size: string) => {
    const all = rowsOf.filter(x => x.size === size).reduce((a, x) => a + x.left, 0) - inOrder(size);
    const mine = COLOUR_PREFS.includes(pref) ? all : stockOf(size) - inOrder(size, pref);
    return Math.max(0, Math.min(all, mine));
  };

  const choose = (g: string) => { setOpen(g); setQ(''); setQty({}); setRemark(''); setPref('Assorted'); };
  const staged = sizes.map(s => ({ s, n: Math.floor(num(qty[s])) })).filter(x => x.n > 0);

  const add = () => {
    if (staged.length === 0) return notify(tr('ஏதேனும் ஒரு சைஸுக்கு பீஸ் உள்ளிடவும்.', 'Enter Pcs for at least one size.'), 'err');
    const add: SlipLine[] = [];
    for (const { s, n } of staged) {
      const f = free(s);
      if (n > f) return notify(tr(`சைஸ் ${s === NO_SIZE ? '—' : s}: இருப்பில் ${f} பீஸ் மட்டுமே உள்ளது.`, `Size ${s === NO_SIZE ? '—' : s}: only ${f} Pcs in stock.`), 'err');
      const cand = usable(s).sort((a, b) => b.left - a.left)[0]; // the batch with the most stock represents this line
      if (!cand) return notify(tr(`சைஸ் ${s}: ${pref} இருப்பு இல்லை.`, `Size ${s}: no ${pref} stock.`), 'err');
      const rt = rateFor(infoOf(cand.r), s);
      const isPref = COLOUR_PREFS.includes(pref);
      add.push({ batch: cand.r.batch_code, model: cand.r.model_name || '-', design: designOf(cand.r), color: isPref ? pref : colorOf(cand.r), size: s, qty: n, mrp: rt.mrp || 0, rate: rt.price || 0, ...(isPref ? { pref } : {}), ...(remark.trim() ? { remark: remark.trim() } : {}) });
    }
    onChange([...lines, ...add]);
    setQty({}); setRemark('');
    notify(tr(`${add.reduce((a, l) => a + l.qty, 0)} பீஸ் ஆர்டரில் சேர்க்கப்பட்டது.`, `${add.reduce((a, l) => a + l.qty, 0)} Pcs added to the order.`));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ position: 'relative' }}>
        <label style={styles.label}>{tr('பொருள் தேடு — உள்ளூர் பெயர் / டிசைன் / மாடல் / பேட்ச் (2–3 எழுத்து)', 'Search item — Local Name / Design / Model / Batch (2–3 letters)')}</label>
        <input aria-label={tr('ஆர்டர் பொருள் தேடல்', 'Order Item Search')} autoComplete="off" value={q} onChange={e => setQ(e.target.value)} placeholder={tr('உதா: riya, frock, nighty', 'e.g. riya, frock, nighty')} style={styles.input} />
        {matches.length > 0 && (
          <div role="listbox" style={{ border: '1px solid #94a3b8', borderRadius: 8, background: 'white', marginTop: 4, overflow: 'hidden' }}>
            {matches.map(g => {
              const rs = groups.get(g) || [];
              return (
                <div key={g} role="option" onMouseDown={e => { e.preventDefault(); choose(g); }} style={{ padding: '8px 10px', cursor: 'pointer', fontSize: 13, display: 'flex', justifyContent: 'space-between', gap: 10, borderBottom: '1px solid #f1f5f9' }}>
                  <span><b>{g}</b> <span style={{ color: '#64748b', fontSize: 11 }}>{rs[0].r.model_name}</span></span>
                  <span style={{ color: '#059669', fontWeight: 'bold' }}>{rs.reduce((a, x) => a + x.left, 0)} pcs</span>
                </div>);
            })}
          </div>
        )}
        {q.trim() && matches.length === 0 && <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>{tr('பொருந்தும் இருப்பு இல்லை.', 'No matching stock.')}</div>}
      </div>

      {open && first && (
        <div style={{ border: '2px solid #bfdbfe', background: '#f8fbff', borderRadius: 12, padding: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontWeight: 'bold', fontSize: 15, color: '#0f172a' }}>{first.model_name}</div>
              <div style={{ fontSize: 13 }}>{tr(`டிசைன்:`, `Design:`)} <b>{designOf(first)}</b> {tr(`• லோக்கல் பெயர்:`, `• Local Name:`)} <b>{open.split(' · ')[0]}</b></div>
              <div style={{ fontSize: 12, color: '#475569' }}>{[info?.material && `Material: ${info.material}`, info?.fit && `Fit: ${info.fit}`].filter(Boolean).join(' • ')}</div>
            </div>
            <button type="button" aria-label={tr('பொருள் கார்டை மூடு', 'Close Item Card')} onClick={() => setOpen('')} style={{ ...styles.secondaryBtn, alignSelf: 'flex-start', padding: '4px 10px', fontSize: 12 }}>{tr('✕ மூடு', '✕ Close')}</button>
          </div>

          <div style={{ marginTop: 10 }}>
            <label style={styles.label}>{tr('நிறத் தேர்வு', 'Colour choice')}</label>
            <select aria-label={tr('ஆர்டர் நிறம்', 'Order Colour')} value={pref} onChange={e => { setPref(e.target.value); setQty({}); }} style={styles.input}>
              <optgroup label={tr('நிற விருப்பம்', 'Colour preference')}>{COLOUR_PREFS.map(c => <option key={c} value={c}>{c}</option>)}</optgroup>
              {colours.length > 0 && <optgroup label={tr('குறிப்பிட்ட நிறம்', 'Specific colour')}>{colours.map(c => <option key={c} value={c}>{c}</option>)}</optgroup>}
            </select>
          </div>

          <div style={{ overflowX: 'auto', marginTop: 10 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 420 }}>
              <thead><tr style={{ background: '#1e293b', color: 'white' }}>{[tr('சைஸ்', 'Size'), tr('இருப்பு', 'Stock'), mode === 'showroom' ? 'MRP' : tr('விலை', 'Rate'), tr('பீஸ்', 'Pcs')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
              <tbody>
                {sizes.filter(s => free(s) > 0).map(s => {
                  const rep = usable(s)[0] || rowsOf.find(x => x.size === s)!;
                  const rt = rateFor(infoOf(rep.r), s);
                  const f = free(s);
                  return (
                    <tr key={s} style={{ borderBottom: '1px solid #e2e8f0', opacity: f > 0 ? 1 : 0.45 }}>
                      <td style={{ ...styles.td, fontWeight: 'bold' }}>{s === NO_SIZE ? '—' : s}</td>
                      <td style={{ ...styles.td, color: '#059669', fontWeight: 'bold' }}>{f}</td>
                      <td style={styles.td}>{mode === 'showroom' ? (rt.mrp ? `₹${rt.mrp}` : '-') : (rt.price ? `₹${rt.price}` : '-')}</td>
                      <td style={styles.td}>
                        <input aria-label={tr(`ஆர்டர் எண்ணிக்கை ${s}`, `Order Qty ${s}`)} type="number" min={0} step={1} disabled={f <= 0} max={f} placeholder="0" value={qty[s] || ''} style={{ ...styles.tblInput, width: 80 }}
                          onChange={e => { const v = e.target.value; setQty(p => ({ ...p, [s]: v === '' ? '' : String(Math.min(f, Math.max(0, Math.floor(num(v))))) })); }} />
                      </td>
                    </tr>);
                })}
              </tbody>
            </table>
          </div>

          <div style={{ marginTop: 10 }}>
            <label style={styles.label}>{tr('குறிப்பு (விற்பனையாளர் / வாடிக்கையாளர் விருப்பம்)', 'Remarks (Salesman / Customer preference)')}</label>
            <input aria-label={tr('ஆர்டர் வரிக் குறிப்பு', 'Order Line Remark')} value={remark} onChange={e => setRemark(e.target.value)} placeholder={tr('உதா: பச்சை வேண்டாம், Dark அதிகம், பெட்டி பேக்கிங்…', 'e.g. no green, more Dark, box packing…')} style={styles.input} />
          </div>
          <button type="button" aria-label={tr('ஆர்டரில் சேர்', 'Add To Order')} onClick={add} style={{ ...styles.primaryBtn, marginTop: 10 }}>{tr(`➕ ஆர்டரில் சேர் (${staged.reduce((a, x) => a + x.n, 0)} பீஸ்)`, `➕ Add to order (${staged.reduce((a, x) => a + x.n, 0)} Pcs)`)}</button>
        </div>
      )}

      {!hideLines && lines.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 560 }}>
            <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['#', tr('பொருள்', 'Item'), tr('நிறம்', 'Colour'), tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs'), mode === 'showroom' ? 'MRP' : tr('விலை', 'Rate'), tr('குறிப்பு', 'Remarks'), ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>
              {lines.map((l, i) => {
                const g = stock.find(x => x.r.batch_code === l.batch);
                return (
                  <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                    <td style={styles.td}>{i + 1}</td>
                    <td style={styles.td}>{g ? labelOf(g) : l.model}</td>
                    <td style={styles.td}>{l.color}</td>
                    <td style={{ ...styles.td, fontWeight: 'bold' }}>{l.size === NO_SIZE ? '—' : l.size}</td>
                    <td style={styles.td}><b>{l.qty}</b></td>
                    <td style={styles.td}>{mode === 'showroom' ? (l.mrp ? `₹${l.mrp}` : '-') : (l.rate ? `₹${l.rate}` : '-')}</td>
                    <td style={{ ...styles.td, fontSize: 12, color: '#475569' }}>{l.remark || ''}</td>
                    <td style={styles.td}><button type="button" aria-label={tr(`ஆர்டர் வரியை நீக்கு ${i + 1}`, `Remove order line ${i + 1}`)} onClick={() => onChange(lines.filter((_, j) => j !== i))} style={styles.dangerBtn}>✕</button></td>
                  </tr>);
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
