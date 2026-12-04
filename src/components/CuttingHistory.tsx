import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, fetchAll, errMsg } from '../lib/supabase';
import { fmtDate, num, r3 } from '../lib/helpers';
import { loadBatchNames, saveBatchNames, nameFor } from '../lib/batchNames';
import { uploadBatchPhoto, uploadPhoto } from '../lib/image';
import { loadModelPhotos } from '../lib/batchMeta';
import { logAction } from '../lib/audit';
import ShareBar from './ShareBar';
import { EmptyRow, Loading, TableWrap, notify, styles } from './ui';

const asArr = (v: any): any[] => { if (Array.isArray(v)) return v; try { const p = JSON.parse(String(v || '[]')); return Array.isArray(p) ? p : []; } catch { return []; } };
const overlay = { position: 'fixed' as const, inset: 0, background: 'rgba(15,23,42,0.75)', zIndex: 1500, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 14 };
const sheet = { background: 'white', borderRadius: 12, width: '100%', maxWidth: 960, maxHeight: '94vh', overflow: 'auto', padding: 16 };

/** ✂️ Cutting history – every cutting batch with 👁️ View and ✏️ Edit (Local Name, Fit / Material / Price, fabric rate, photos) */
export default function CuttingHistory({ refreshKey = 0 }: { refreshKey?: number }) {
  const [rows, setRows] = useState<any[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [photoOf, setPhotoOf] = useState<(c: string) => string>(() => () => '');
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [view, setView] = useState<any | null>(null);
  const [edit, setEdit] = useState<any | null>(null);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cut, nm, ph] = await Promise.all([fetchAll('pommys_cutting_batches', '*', undefined, 'batch_code'), loadBatchNames().catch(() => ({} as Record<string, string>)), loadModelPhotos().catch(() => null)]);
      setRows([...cut].sort((a: any, b: any) => String(b.batch_code).localeCompare(String(a.batch_code))));
      setNames(nm); if (ph) setPhotoOf(() => ph.batchPhotoOf);
    } catch (e: any) { notify('Cutting History load தோல்வி: ' + errMsg(e), 'err'); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load, refreshKey, tick]);

  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return rows.filter(c => !t || `${c.batch_code} ${nameFor(names, c.batch_code)} ${c.product_model}`.toLowerCase().includes(t)); }, [rows, names, q]);
  const fabM = (c: any) => r3(asArr(c.selected_fabrics_json).reduce((a, f) => a + num(f.issueMeters), 0));

  return (
    <div style={{ ...styles.card, marginTop: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>📜 Cutting History (Batch வாரி)</h3>
        <input aria-label="Cutting history search" value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 Batch / Local Name / Model" style={{ ...styles.input, maxWidth: 260 }} />
      </div>
      {loading ? <Loading /> : (
        <TableWrap minWidth={760}>
          <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Photo', 'Batch', 'Local Name', 'Model', 'தேதி', 'Pcs', 'Fabric M', 'End Bit', ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>
            {shown.length === 0 && <EmptyRow cols={9} text="Cutting பதிவுகள் இல்லை." />}
            {shown.slice(0, 80).map(c => {
              const ph = photoOf(String(c.batch_code));
              return (
                <tr key={c.batch_code} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}>{ph ? <img src={ph} alt={c.batch_code} loading="lazy" style={{ width: 40, height: 50, objectFit: 'cover', objectPosition: 'center top', borderRadius: 5 }} /> : <span style={{ color: '#94a3b8', fontSize: 10 }}>No Photo</span>}</td>
                  <td style={styles.td}><b>{c.batch_code}</b></td>
                  <td style={{ ...styles.td, color: '#6d28d9', fontWeight: 700 }}>{nameFor(names, c.batch_code) || '-'}</td>
                  <td style={styles.td}>{c.product_model || '-'}</td>
                  <td style={styles.td}>{fmtDate(String(c.created_at || '').slice(0, 10)) || '-'}</td>
                  <td style={styles.td}>{num(c.total_pieces)}</td>
                  <td style={styles.td}>{fabM(c)}</td>
                  <td style={styles.td}>{r3(num(c.end_bit_meters))}</td>
                  <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                    <button type="button" onClick={() => setView(c)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 12 }}>👁️ View</button>{' '}
                    <button type="button" onClick={() => setEdit(c)} style={{ ...styles.primaryBtn, padding: '4px 10px', fontSize: 12 }}>✏️ Edit</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableWrap>
      )}
      {shown.length > 80 && <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>முதல் 80 மட்டும் — தேடலைப் பயன்படுத்தவும் ({shown.length} Batch).</div>}
      {view && <ViewPanel c={view} name={nameFor(names, view.batch_code)} photo={photoOf(String(view.batch_code))} onClose={() => setView(null)} onEdit={() => { setEdit(view); setView(null); }} />}
      {edit && <EditPanel c={edit} name={nameFor(names, edit.batch_code)} photo={photoOf(String(edit.batch_code))} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setTick(t => t + 1); }} />}
    </div>
  );
}

function ViewPanel({ c, name, photo, onClose, onEdit }: { c: any; name: string; photo: string; onClose: () => void; onEdit: () => void }) {
  const fabs = asArr(c.selected_fabrics_json); const szs = asArr(c.size_pieces_json);
  const tot = r3(fabs.reduce((a, f) => a + num(f.issueMeters), 0));
  const doc = {
    title: `Cutting — ${c.batch_code}${name ? ` (${name})` : ''}`, subtitle: `${c.product_model || '-'} • ${fmtDate(String(c.created_at || '').slice(0, 10)) || '-'}`,
    headers: ['விவரம்', 'தகவல்', 'அளவு'],
    rows: [['■ Fabric', '', ''], ...fabs.map(f => [String(f.item_name || '-'), `${f.design_no || '-'} • ${f.color || '-'}`, `${r3(num(f.issueMeters))} M`]), ['End Bit', '', `${r3(num(c.end_bit_meters))} M`], ['■ Size', '', ''], ...szs.map(z => [String(z.size || '-'), '', `${num(z.pieces)} Pcs`])] as (string | number)[][],
    footer: [`மொத்தம் ${num(c.total_pieces)} Pcs • Fabric ${tot} M`]
  };
  return (
    <div onClick={onClose} style={overlay}>
      <div onClick={e => e.stopPropagation()} style={sheet}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <div><h3 style={{ margin: 0 }}>✂️ {c.batch_code}{name && <span style={{ color: '#6d28d9' }}> — {name}</span>}</h3><div style={{ fontSize: 13, color: '#475569' }}>{c.product_model || '-'} • {fmtDate(String(c.created_at || '').slice(0, 10)) || '-'} • {num(c.total_pieces)} Pcs</div></div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}><ShareBar compact doc={doc} /><button type="button" onClick={onEdit} style={{ ...styles.primaryBtn, padding: '7px 12px', fontSize: 12 }}>✏️ Edit</button><button type="button" onClick={onClose} style={styles.secondaryBtn}>✕ Close</button></div>
        </div>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          {photo ? <img src={photo} alt={c.batch_code} style={{ width: 200, maxWidth: '100%', borderRadius: 10, objectFit: 'cover' }} /> : <div style={{ width: 200, height: 260, background: '#e2e8f0', color: '#64748b', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 10 }}>No Photo</div>}
          <div style={{ flex: 1, minWidth: 280 }}>
            <b>🧵 Fabric</b>
            <TableWrap minWidth={320}>
              <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Fabric', 'Design', 'Color', 'M', 'Rate'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
              <tbody>
                {fabs.map((f, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{f.item_name || '-'}</b></td><td style={styles.td}>{f.design_no || '-'}</td><td style={styles.td}>{f.color || '-'}</td><td style={styles.td}>{r3(num(f.issueMeters))}</td><td style={styles.td}>{num(f.rate) > 0 ? `₹${num(f.rate)}` : '-'}</td></tr>)}
                <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td}>மொத்தம்</td><td style={styles.td} /><td style={styles.td} /><td style={styles.td}>{tot}</td><td style={styles.td} /></tr>
              </tbody>
            </TableWrap>
            <div style={{ fontSize: 13, margin: '8px 0' }}>End Bit: <b>{r3(num(c.end_bit_meters))} M</b>{fabs[0]?.fit ? ` • Fit: ${fabs[0].fit}` : ''}{fabs[0]?.material ? ` • Material: ${fabs[0].material}` : ''}{num(fabs[0]?.price) > 0 ? ` • Price ₹${num(fabs[0].price)}` : ''}{num(fabs[0]?.mrp) > 0 ? ` • MRP ₹${num(fabs[0].mrp)}` : ''}</div>
            <b>📏 Size வாரி</b>
            <TableWrap minWidth={320}>
              <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Size', 'Pcs', 'Standard M/Pc', 'Rate', 'MRP'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
              <tbody>{szs.map((z, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{z.size || '-'}</b></td><td style={styles.td}>{num(z.pieces)}</td><td style={styles.td}>{num(z.consumption) > 0 ? r3(num(z.consumption)) : '-'}</td><td style={styles.td}>{num(z.price) > 0 ? `₹${num(z.price)}` : '-'}</td><td style={styles.td}>{num(z.mrp) > 0 ? `₹${num(z.mrp)}` : '-'}</td></tr>)}</tbody>
            </TableWrap>
          </div>
        </div>
      </div>
    </div>
  );
}

function EditPanel({ c, name, photo, onClose, onSaved }: { c: any; name: string; photo: string; onClose: () => void; onSaved: () => void }) {
  const fabs0 = asArr(c.selected_fabrics_json);
  const [local, setLocal] = useState(name);
  const [fit, setFit] = useState(String(fabs0[0]?.fit || ''));
  const [material, setMaterial] = useState(String(fabs0[0]?.material || ''));
  const [price, setPrice] = useState(num(fabs0[0]?.price) > 0 ? String(num(fabs0[0].price)) : '');
  const [mrp, setMrp] = useState(num(fabs0[0]?.mrp) > 0 ? String(num(fabs0[0].mrp)) : '');
  const [endBit, setEndBit] = useState(String(num(c.end_bit_meters) || ''));
  const [rates, setRates] = useState<string[]>(fabs0.map(f => (num(f.rate) > 0 ? String(num(f.rate)) : '')));
  const [colorFiles, setColorFiles] = useState<(File | null)[]>(fabs0.map(() => null));
  const [batchFile, setBatchFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const preview = (f: File | null) => (f ? URL.createObjectURL(f) : '');

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const fabs: any[] = [];
      for (let i = 0; i < fabs0.length; i++) {
        const f = { ...fabs0[i], fit: fit.trim(), material: material.trim(), price: num(price), mrp: num(mrp) };
        if (num(rates[i]) > 0) f.rate = num(rates[i]); else delete f.rate;
        if (colorFiles[i]) f.color_image = await uploadPhoto(colorFiles[i] as File, 'models');
        fabs.push(f);
      }
      const { error } = await supabase.from('pommys_cutting_batches').update({ selected_fabrics_json: fabs, end_bit_meters: num(endBit) }).eq('batch_code', c.batch_code);
      if (error) throw error;
      if (batchFile) await uploadBatchPhoto(String(c.batch_code), batchFile);
      if (local.trim() !== name) await saveBatchNames({ [c.batch_code]: local.trim() });
      logAction(`Cutting ${c.batch_code} திருத்தம் (Local Name / Fit / Material / Price / Rate / Photo)`);
      notify('சேமிக்கப்பட்டது.', 'ok'); onSaved();
    } catch (e: any) { notify('சேமிக்க முடியவில்லை: ' + errMsg(e), 'err'); } finally { setBusy(false); }
  };

  const L = (t: string) => <label style={styles.label}>{t}</label>;
  return (
    <div onClick={onClose} style={overlay}>
      <div onClick={e => e.stopPropagation()} style={sheet}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>✏️ Edit — {c.batch_code} <span style={{ fontSize: 12, color: '#64748b' }}>({c.product_model || '-'} • {num(c.total_pieces)} Pcs)</span></h3>
          <button type="button" onClick={onClose} style={styles.secondaryBtn}>✕ Close</button>
        </div>
        <div style={{ fontSize: 12, color: '#b45309', marginBottom: 10 }}>Meters, Pieces, Size, Fabric Stock இங்கே மாறாது (Stock கணக்கு பாதுகாப்பு). மற்றவற்றைத் திருத்தலாம்.</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
          <div>{L('Local Name')}<input value={local} onChange={e => setLocal(e.target.value)} style={styles.input} /></div>
          <div>{L('Fit')}<input value={fit} onChange={e => setFit(e.target.value)} style={styles.input} /></div>
          <div>{L('Material')}<input value={material} onChange={e => setMaterial(e.target.value)} style={styles.input} /></div>
          <div>{L('Selling Price ₹')}<input type="number" min="0" step="any" value={price} onChange={e => setPrice(e.target.value)} style={styles.input} /></div>
          <div>{L('MRP ₹')}<input type="number" min="0" step="any" value={mrp} onChange={e => setMrp(e.target.value)} style={styles.input} /></div>
          <div>{L('End Bit (Meters)')}<input type="number" min="0" step="any" value={endBit} onChange={e => setEndBit(e.target.value)} style={styles.input} /></div>
        </div>
        <div style={{ marginTop: 14 }}>
          <b style={{ fontSize: 13 }}>📷 இந்த Batch-ன் Photo</b>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
            {(batchFile || photo) ? <img src={batchFile ? preview(batchFile) : photo} alt="batch" style={{ width: 90, height: 115, objectFit: 'cover', objectPosition: 'center top', borderRadius: 8, border: '1px solid #cbd5e1' }} /> : <div style={{ width: 90, height: 115, background: '#e2e8f0', color: '#64748b', fontSize: 11, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 8 }}>No Photo</div>}
            <label style={{ ...styles.secondaryBtn, display: 'inline-block' }}>{photo || batchFile ? '📷 Photo மாற்று' : '📷 Photo சேர்'}<input type="file" accept="image/*" aria-label="Batch photo" style={{ display: 'none' }} onChange={e => { setBatchFile(e.target.files && e.target.files[0] ? e.target.files[0] : null); e.target.value = ''; }} /></label>
          </div>
        </div>
        <div style={{ marginTop: 14 }}>
          <b style={{ fontSize: 13 }}>🧵 Fabric வாரி — Rate & Colour Photo</b>
          {fabs0.map((f, i) => (
            <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px dashed #e2e8f0', paddingTop: 8, marginTop: 8 }}>
              <div style={{ flex: '1 1 220px', fontSize: 13 }}><b>{f.item_name || '-'}</b><div style={{ color: '#64748b' }}>{f.design_no || '-'} • {f.color || '-'} • {r3(num(f.issueMeters))} M</div></div>
              <div><input type="number" min="0" step="any" aria-label={`Fabric rate ${i + 1}`} placeholder="Rate ₹/M" value={rates[i]} onChange={e => setRates(p => p.map((x, j) => (j === i ? e.target.value : x)))} style={{ ...styles.input, width: 110 }} /></div>
              {(colorFiles[i] || f.color_image) ? <img src={colorFiles[i] ? preview(colorFiles[i]) : f.color_image} alt="colour" style={{ width: 40, height: 50, objectFit: 'cover', borderRadius: 6, border: '1px solid #cbd5e1' }} /> : <span style={{ fontSize: 10, color: '#94a3b8' }}>No Photo</span>}
              <label style={{ ...styles.secondaryBtn, display: 'inline-block', fontSize: 12 }}>📷 Colour Photo<input type="file" accept="image/*" aria-label={`Colour photo ${i + 1}`} style={{ display: 'none' }} onChange={e => { const file = e.target.files && e.target.files[0] ? e.target.files[0] : null; setColorFiles(p => p.map((x, j) => (j === i ? file : x))); e.target.value = ''; }} /></label>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button type="button" onClick={onClose} style={styles.secondaryBtn}>Cancel</button>
          <button type="button" disabled={busy} onClick={save} style={styles.successBtn}>{busy ? 'Saving...' : '💾 Save'}</button>
        </div>
      </div>
    </div>
  );
}
