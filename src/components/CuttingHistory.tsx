import { isLockedDate, lockMessage } from '../lib/periodLock';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, fetchAll, errMsg, adjustFabric } from '../lib/supabase';
import { useMasters } from '../lib/useMasters';
import { confirmDeleteRow } from '../lib/deleteGuard';
import { safeDeleteRow } from '../lib/recycle';
import { isAdmin } from '../lib/approvals';
import { fmtDate, num, r3, baseBatchCode, localDate } from '../lib/helpers';
import { loadBatchNames, saveBatchNames, deleteBatchName, nameFor } from '../lib/batchNames';
import { uploadBatchPhoto, uploadPhoto } from '../lib/image';
import { loadModelPhotos } from '../lib/batchMeta';
import { logAction } from '../lib/audit';
import ShareBar from './ShareBar';
import { EmptyRow, Loading, SelectNew, TableWrap, notify, styles } from './ui';
import { tr } from '../lib/i18n';

const asArr = (v: any): any[] => { if (Array.isArray(v)) return v; try { const p = JSON.parse(String(v || '[]')); return Array.isArray(p) ? p : []; } catch { return []; } };
const overlay = { position: 'fixed' as const, inset: 0, background: 'rgba(15,23,42,0.75)', zIndex: 1500, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 14 };
const sheet = { background: 'white', borderRadius: 12, width: '100%', maxWidth: 960, maxHeight: '94vh', overflow: 'auto', padding: 16 };

/** ✂️ Cutting history – every cutting batch with 👁️ View and ✏️ Edit (Local Name, Fit / Material / Price, fabric rate, photos) */
/** why the structure (fabric / meters / sizes / pieces / model) of a batch can no longer be changed – [] = still free */
export async function startedReasons(code: string): Promise<string[]> {
  try {
    const like = `${code}%`;
    const q = (t: string, cols: string): any => (supabase.from(t) as any).select(cols).like('batch_code', like);
    const [tl, wip, rs, trq] = await Promise.all([q('pommys_tailor_ledger', 'batch_code'), q('pommys_production_wip', 'batch_code,current_status'), q('pommys_ready_stock', 'batch_code'), q('pommys_showroom_transfers', 'batch_code')]);
    if (tl.error || wip.error || rs.error || trq.error) return [tr('சரிபார்க்க முடியவில்லை — பின்னர் முயலவும்', 'Could not verify — try again later')];
    const mine = (rows: any[] | null) => (rows || []).filter(r => baseBatchCode(String(r.batch_code)) === code);
    const out: string[] = [];
    if (mine(tl.data).length) out.push(tr(`தையல்காரர் லெட்ஜரில் ${mine(tl.data).length} பதிவு (தையல்காரருக்குக் கொடுக்கப்பட்டுள்ளது)`, `${mine(tl.data).length} record(s) in the Tailor Ledger (issued to a tailor)`));
    const w = mine(wip.data);
    if (w.some((x: any) => x.current_status !== 'Cutting' || String(x.batch_code) !== code) || w.length > 1) out.push(tr('புரொடக்ஷனில் கட்டிங் நிலையைத் தாண்டிவிட்டது / பிரிக்கப்பட்டுள்ளது', 'Moved past the Cutting stage in Production / split'));
    if (mine(rs.data).length) out.push(tr('ரெடி ஸ்டாக்கில் பதிவு உள்ளது', 'Has a record in Ready Stock'));
    if (mine(trq.data).length) out.push(tr('ஷோரூம் டிரான்ஸ்ஃபர் உள்ளது', 'Has a Showroom Transfer'));
    return out;
  } catch { return [tr('சரிபார்க்க முடியவில்லை — பின்னர் முயலவும்', 'Could not verify — try again later')]; }
}

export default function CuttingHistory({ refreshKey = 0, user }: { refreshKey?: number; user?: any }) {
  const admin = isAdmin(user);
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
    } catch (e: any) { notify(tr('கட்டிங் ஹிஸ்டரியை ஏற்ற முடியவில்லை: ', 'Could not load Cutting History: ') + errMsg(e), 'err'); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load, refreshKey, tick]);

  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return rows.filter(c => !t || `${c.batch_code} ${nameFor(names, c.batch_code)} ${c.product_model}`.toLowerCase().includes(t)); }, [rows, names, q]);
  const del = async (c: any) => {
    const code = String(c.batch_code);
    if (isLockedDate(localDate(c.created_at))) return notify(lockMessage(localDate(c.created_at)), 'err');
    const why = await startedReasons(code);
    if (why.length) return notify(tr(`${code} நீக்க முடியாது:
• ${why.join('\n• ')}`, `${code} cannot be deleted:
• ${why.join('\n• ')}`), 'err');
    const lines = await confirmDeleteRow('pommys_cutting_batches', c, `Cutting Batch ${code}`, true);
    if (!lines) return;
    const returned: { id: any; m: number }[] = [];
    try {
      for (const f of asArr(c.selected_fabrics_json)) { const m = num(f.issueMeters); if (f.stockId && m > 0) { await adjustFabric(f.stockId, m); returned.push({ id: f.stockId, m }); } }
      await safeDeleteRow('pommys_cutting_batches', c, `Cutting Batch ${code} (${c.product_model || '-'})`, lines);
      // the batch's own WIP row and End-Bit record go too — each one is copied to the Recycle Bin first, and a failure is reported (never silently left behind as phantom stock)
      const leftovers: string[] = [];
      for (const [tbl, col, extra] of [['pommys_production_wip', 'batch_code', ''], ['pommys_exceptions_stock', 'ref_code', 'END_BIT']] as const) {
        try {
          let qy = supabase.from(tbl).select('*').eq(col, code); if (extra) qy = qy.eq('stock_type', extra);
          const { data: kids, error: ke } = await qy; if (ke) throw ke;
          for (const k of kids || []) await safeDeleteRow(tbl, k, `${tbl === 'pommys_production_wip' ? 'WIP' : 'End Bit'} — Cutting Batch ${code}`, [tr(`கட்டிங் பேட்ச் ${code} நீக்கத்தின் பகுதி`, `Part of deleting Cutting Batch ${code}`)]);
        } catch (ke: any) { leftovers.push(`${tbl === 'pommys_production_wip' ? 'Production WIP' : 'End Bit'}: ${errMsg(ke)}`); }
      }
      if (leftovers.length) notify(tr(`⚠️ ${code} நீக்கப்பட்டது, ஆனால் இவற்றை நீக்க முடியவில்லை — திருத்து / நீக்கு பதிவுகளில் கைமுறையாக நீக்கவும்:
• ${leftovers.join('\n• ')}`, `⚠️ ${code} was deleted, but these could not be removed — delete them manually in Edit / Delete Records:
• ${leftovers.join('\n• ')}`), 'warn');
      try { await deleteBatchName(code); } catch { /* optional */ }
      logAction(`Cutting Batch ${code} நீக்கம் — Fabric ${returned.reduce((a, x) => a + x.m, 0)} M Stock-க்குத் திரும்பியது`);
      notify(tr(`✅ ${code} நீக்கப்பட்டது. துணி ஸ்டாக்குக்குத் திரும்பியது. (♻️ ரீசைக்கிள் பின்னில் நகல் உள்ளது)`, `✅ ${code} deleted. Fabric returned to stock. (♻️ A copy is in the Recycle Bin)`), 'ok'); setTick(t => t + 1);
    } catch (e: any) {
      for (const r of returned) { try { await adjustFabric(r.id, -r.m); } catch { /* best effort */ } }
      notify(tr('நீக்க முடியவில்லை (எதுவும் மாற்றப்படவில்லை): ', 'Could not delete (nothing was changed): ') + errMsg(e), 'err');
    }
  };
  const fabM = (c: any) => r3(asArr(c.selected_fabrics_json).reduce((a, f) => a + num(f.issueMeters), 0));

  return (
    <div style={{ ...styles.card, marginTop: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>{tr(`📜 கட்டிங் ஹிஸ்டரி (பேட்ச் வாரியாக)`, `📜 Cutting History (by batch)`)}</h3>
        <input aria-label={tr('கட்டிங் ஹிஸ்டரி தேடல்', 'Cutting history search')} value={q} onChange={e => setQ(e.target.value)} placeholder={tr('🔍 பேட்ச் / லோக்கல் பெயர் / மாடல்', '🔍 Batch / Local Name / Model')} style={{ ...styles.input, maxWidth: 260 }} />
      </div>
      {loading ? <Loading /> : (
        <TableWrap minWidth={760}>
          <thead><tr style={{ background: '#1e293b', color: 'white' }}>{[tr('படம்', 'Photo'), tr('பேட்ச்', 'Batch'), tr('லோக்கல் பெயர்', 'Local Name'), tr('மாடல்', 'Model'), tr('தேதி', 'Date'), tr('பீஸ்', 'Pcs'), tr('துணி மீ', 'Fabric M'), tr('எண்ட் பிட்', 'End Bit'), ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>
            {shown.length === 0 && <EmptyRow cols={9} text={tr('கட்டிங் பதிவுகள் இல்லை.', 'No cutting records.')} />}
            {shown.slice(0, 80).map(c => {
              const ph = photoOf(String(c.batch_code));
              return (
                <tr key={c.batch_code} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}>{ph ? <img src={ph} alt={c.batch_code} loading="lazy" style={{ width: 40, height: 50, objectFit: 'cover', objectPosition: 'center top', borderRadius: 5 }} /> : <span style={{ color: '#94a3b8', fontSize: 10 }}>{tr(`படம் இல்லை`, `No Photo`)}</span>}</td>
                  <td style={styles.td}><b>{c.batch_code}</b></td>
                  <td style={{ ...styles.td, color: '#6d28d9', fontWeight: 700 }}>{nameFor(names, c.batch_code) || '-'}</td>
                  <td style={styles.td}>{c.product_model || '-'}</td>
                  <td style={styles.td}>{fmtDate(localDate(c.created_at)) || '-'}</td>
                  <td style={styles.td}>{num(c.total_pieces)}</td>
                  <td style={styles.td}>{fabM(c)}</td>
                  <td style={styles.td}>{r3(num(c.end_bit_meters))}</td>
                  <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                    <button type="button" onClick={() => setView(c)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 12 }}>{tr(`👁️ பார்`, `👁️ View`)}</button>{' '}
                    {admin && <button type="button" onClick={() => setEdit(c)} style={{ ...styles.primaryBtn, padding: '4px 10px', fontSize: 12 }}>{tr(`✏️ திருத்து`, `✏️ Edit`)}</button>}{' '}
                    {admin && <button type="button" onClick={() => del(c)} style={{ ...styles.dangerBtn, padding: '4px 10px', fontSize: 12 }}>🗑️</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableWrap>
      )}
      {shown.length > 80 && <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>{tr(`முதல் 80 மட்டும் — தேடலைப் பயன்படுத்தவும் (${shown.length} பேட்ச்).`, `First 80 only — use search (${shown.length} batches).`)}</div>}
      {view && <ViewPanel c={view} name={nameFor(names, view.batch_code)} photo={photoOf(String(view.batch_code))} onClose={() => setView(null)} onEdit={admin ? () => { setEdit(view); setView(null); } : undefined} />}
      {edit && <EditPanel c={edit} name={nameFor(names, edit.batch_code)} photo={photoOf(String(edit.batch_code))} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setTick(t => t + 1); }} />}
    </div>
  );
}

function ViewPanel({ c, name, photo, onClose, onEdit }: { c: any; name: string; photo: string; onClose: () => void; onEdit?: () => void }) {
  const fabs = asArr(c.selected_fabrics_json); const szs = asArr(c.size_pieces_json);
  const tot = r3(fabs.reduce((a, f) => a + num(f.issueMeters), 0));
  const doc = {
    title: `Cutting — ${c.batch_code}${name ? ` (${name})` : ''}`, subtitle: `${c.product_model || '-'} • ${fmtDate(localDate(c.created_at)) || '-'}`,
    headers: [tr('விவரம்', 'Details'), tr('தகவல்', 'Info'), tr('அளவு', 'Quantity')],
    rows: [[tr('■ துணி', '■ Fabric'), '', ''], ...fabs.map(f => [String(f.item_name || '-'), `${f.design_no || '-'} • ${f.color || '-'}`, `${r3(num(f.issueMeters))} M`]), [tr('எண்ட் பிட்', 'End Bit'), '', `${r3(num(c.end_bit_meters))} M`], ['■ Size', '', ''], ...szs.map(z => [String(z.size || '-'), '', `${num(z.pieces)} Pcs`])] as (string | number)[][],
    footer: [tr(`மொத்தம் ${num(c.total_pieces)} பீஸ் • துணி ${tot} மீ`, `Total ${num(c.total_pieces)} Pcs • Fabric ${tot} M`)]
  };
  return (
    <div onClick={onClose} style={overlay}>
      <div onClick={e => e.stopPropagation()} style={sheet}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <div><h3 style={{ margin: 0 }}>✂️ {c.batch_code}{name && <span style={{ color: '#6d28d9' }}> — {name}</span>}</h3><div style={{ fontSize: 13, color: '#475569' }}>{c.product_model || '-'} • {fmtDate(localDate(c.created_at)) || '-'} • {num(c.total_pieces)} Pcs</div></div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}><ShareBar compact doc={doc} />{onEdit && <button type="button" onClick={onEdit} style={{ ...styles.primaryBtn, padding: '7px 12px', fontSize: 12 }}>{tr(`✏️ திருத்து`, `✏️ Edit`)}</button>}<button type="button" onClick={onClose} style={styles.secondaryBtn}>{tr(`✕ மூடு`, `✕ Close`)}</button></div>
        </div>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          {photo ? <img src={photo} alt={c.batch_code} style={{ width: 200, maxWidth: '100%', borderRadius: 10, objectFit: 'cover' }} /> : <div style={{ width: 200, height: 260, background: '#e2e8f0', color: '#64748b', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 10 }}>{tr(`படம் இல்லை`, `No Photo`)}</div>}
          <div style={{ flex: 1, minWidth: 280 }}>
            <b>{tr(`🧵 துணி`, `🧵 Fabric`)}</b>
            <TableWrap minWidth={320}>
              <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Fabric', 'Design', 'Color', 'M', 'Rate'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
              <tbody>
                {fabs.map((f, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{f.item_name || '-'}</b></td><td style={styles.td}>{f.design_no || '-'}</td><td style={styles.td}>{f.color || '-'}</td><td style={styles.td}>{r3(num(f.issueMeters))}</td><td style={styles.td}>{num(f.rate) > 0 ? `₹${num(f.rate)}` : '-'}</td></tr>)}
                <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td}>{tr(`மொத்தம்`, `Total`)}</td><td style={styles.td} /><td style={styles.td} /><td style={styles.td}>{tot}</td><td style={styles.td} /></tr>
              </tbody>
            </TableWrap>
            <div style={{ fontSize: 13, margin: '8px 0' }}>{tr(`எண்ட் பிட்:`, `End Bit:`)} <b>{r3(num(c.end_bit_meters))} M</b>{fabs[0]?.fit ? ` • Fit: ${fabs[0].fit}` : ''}{fabs[0]?.material ? ` • Material: ${fabs[0].material}` : ''}{num(fabs[0]?.price) > 0 ? ` • Price ₹${num(fabs[0].price)}` : ''}{num(fabs[0]?.mrp) > 0 ? ` • MRP ₹${num(fabs[0].mrp)}` : ''}</div>
            <b>{tr(`📏 சைஸ் வாரியாக`, `📏 By size`)}</b>
            <TableWrap minWidth={320}>
              <thead><tr style={{ background: '#1e293b', color: 'white' }}>{[tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs'), tr('ஸ்டாண்டர்டு மீ/பீஸ்', 'Standard M/Pc'), tr('ரேட்', 'Rate'), tr('எம்ஆர்பி', 'MRP')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
              <tbody>{szs.map((z, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{z.size || '-'}</b></td><td style={styles.td}>{num(z.pieces)}</td><td style={styles.td}>{num(z.consumption) > 0 ? r3(num(z.consumption)) : '-'}</td><td style={styles.td}>{num(z.price) > 0 ? `₹${num(z.price)}` : '-'}</td><td style={styles.td}>{num(z.mrp) > 0 ? `₹${num(z.mrp)}` : '-'}</td></tr>)}</tbody>
            </TableWrap>
          </div>
        </div>
      </div>
    </div>
  );
}

interface FabLine { stockId: string; issueMeters: string; rate: string; file: File | null; base: any | null }
interface SizeLine { size: string; pieces: string; consumption: string; price: string; mrp: string }

function EditPanel({ c, name, photo, onClose, onSaved }: { c: any; name: string; photo: string; onClose: () => void; onSaved: () => void }) {
  const masters = useMasters();
  const code = String(c.batch_code);
  const fabs0 = asArr(c.selected_fabrics_json);
  const szs0 = asArr(c.size_pieces_json);
  const [model, setModel] = useState(String(c.product_model || ''));
  const [local, setLocal] = useState(name);
  const [fit, setFit] = useState(String(fabs0[0]?.fit || ''));
  const [material, setMaterial] = useState(String(fabs0[0]?.material || ''));
  const [price, setPrice] = useState(num(fabs0[0]?.price) > 0 ? String(num(fabs0[0].price)) : '');
  const [mrp, setMrp] = useState(num(fabs0[0]?.mrp) > 0 ? String(num(fabs0[0].mrp)) : '');
  const [endBit, setEndBit] = useState(String(num(c.end_bit_meters) || ''));
  const [fabs, setFabs] = useState<FabLine[]>(fabs0.map(f => ({ stockId: String(f.stockId), issueMeters: String(num(f.issueMeters)), rate: num(f.rate) > 0 ? String(num(f.rate)) : '', file: null, base: f })));
  const [sizes, setSizes] = useState<SizeLine[]>(szs0.map(z => ({ size: String(z.size || ''), pieces: String(num(z.pieces)), consumption: num(z.consumption) > 0 ? String(num(z.consumption)) : '', price: num(z.price) > 0 ? String(num(z.price)) : '', mrp: num(z.mrp) > 0 ? String(num(z.mrp)) : '' })));
  const [batchFile, setBatchFile] = useState<File | null>(null);
  const [stock, setStock] = useState<any[]>([]);
  const [why, setWhy] = useState<string[] | null>(null); // null = still checking
  const [busy, setBusy] = useState(false);
  const preview = (f: File | null) => (f ? URL.createObjectURL(f) : '');
  const locked = why === null || why.length > 0;

  useEffect(() => {
    startedReasons(code).then(setWhy).catch(() => undefined);
    fetchAll('pommys_fabric_stock', '*').then(setStock).catch(() => setStock([]));
  }, [code]);

  const oldM = (id: string) => fabs0.filter(f => String(f.stockId) === id).reduce((a, f) => a + num(f.issueMeters), 0);
  const stockOf = (id: string) => stock.find(s => String(s.id) === id);
  const availOf = (id: string) => (stockOf(id) ? num(stockOf(id).available_meters) + oldM(id) : 0);
  const totalPcs = sizes.reduce((a, z) => a + (num(z.pieces) > 0 ? Math.floor(num(z.pieces)) : 0), 0);
  const totalM = fabs.reduce((a, f) => a + (f.stockId ? num(f.issueMeters) : 0), 0);
  const upF = (i: number, p: Partial<FabLine>) => setFabs(prev => prev.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const upS = (i: number, p: Partial<SizeLine>) => setSizes(prev => prev.map((x, j) => (j === i ? { ...x, ...p } : x)));

  const save = async () => {
    if (busy || why === null) return;
    const valid = fabs.filter(f => f.stockId && num(f.issueMeters) > 0);
    const useSizes = sizes.filter(z => num(z.pieces) > 0);
    if (!locked) {
      if (!model.trim()) return notify(tr('மாடல் தேவை.', 'Model is required.'), 'err');
      if (valid.length === 0) return notify(tr('குறைந்தது ஒரு துணி வரி (மீட்டருடன்) தேவை.', 'At least one fabric line (with meters) is required.'), 'err');
      if (new Set(valid.map(f => f.stockId)).size !== valid.length) return notify(tr('ஒரே துணி ஸ்டாக் இரண்டு வரிகளில் உள்ளது — ஒரே வரியாக்கவும்.', 'The same fabric stock is on two lines — merge into one line.'), 'err');
      if (useSizes.length === 0) return notify(tr('குறைந்தது ஒரு சைஸ் (பீஸுடன்) தேவை.', 'At least one size (with pieces) is required.'), 'err');
      if (useSizes.some(z => !z.size.trim())) return notify(tr('பீஸ் உள்ள ஒவ்வொரு வரிக்கும் சைஸ் தேவை.', 'Every line with pieces needs a size.'), 'err');
      if (new Set(useSizes.map(z => z.size.trim().toLowerCase())).size !== useSizes.length) return notify(tr('ஒரே சைஸ் இரண்டு வரிகளில் உள்ளது.', 'The same size is on two lines.'), 'err');
      for (const f of valid) if (num(f.issueMeters) > availOf(f.stockId) + 0.0001) return notify(tr(`${stockOf(f.stockId)?.item_name || 'Fabric'}: கிடைக்கும் ${r3(availOf(f.stockId))} மீ மட்டுமே (இந்த பேட்ச்சில் ஏற்கனவே எடுத்தது சேர்த்து).`, `${stockOf(f.stockId)?.item_name || 'Fabric'}: only ${r3(availOf(f.stockId))} M available (including what this batch already took).`), 'err');
    }
    setBusy(true);
    const applied: { id: string; d: number }[] = [];
    try {
      // 1) fabric lines (structure) – unchanged when locked
      let fabJson: any[] = [];
      const own = (f: any) => ({ ...f, fit: fit.trim(), material: material.trim(), price: num(price), mrp: num(mrp) });
      if (locked) {
        for (let i = 0; i < fabs0.length; i++) {
          const f = own(fabs0[i]); const l = fabs[i];
          if (num(l.rate) > 0) f.rate = num(l.rate); else delete f.rate;
          if (l.file) f.color_image = await uploadPhoto(l.file, 'models', local.trim() ? `local:${local.trim().toUpperCase()}` : `batch:${code}`, local.trim() || code);
          fabJson.push(f);
        }
      } else {
        for (const l of valid) {
          const s = stockOf(l.stockId);
          const b = l.base || { model_image: fabs0[0]?.model_image || '', color_image: '', colors_count: fabs0[0]?.colors_count || 0 };
          const f: any = own({ ...b, stockId: s?.id ?? l.stockId, issueMeters: num(l.issueMeters), item_name: s?.item_name ?? b.item_name, design_no: s?.design_no || '-', color: s?.color || '-' });
          if (!l.base) f.material = material.trim() || s?.item_name || '';
          if (num(l.rate) > 0) f.rate = num(l.rate); else if (num(s?.rate_per_meter) > 0 && !l.base) f.rate = num(s.rate_per_meter); else delete f.rate;
          if (l.file) f.color_image = await uploadPhoto(l.file, 'models', local.trim() ? `local:${local.trim().toUpperCase()}` : `batch:${code}`, local.trim() || code);
          fabJson.push(f);
        }
        // 2) stock: what was taken before goes back, the new meters are taken
        const ids = Array.from(new Set([...fabs0.map(f => String(f.stockId)), ...fabJson.map(f => String(f.stockId))]));
        for (const id of ids) {
          const d = oldM(id) - fabJson.filter(f => String(f.stockId) === id).reduce((a, f) => a + num(f.issueMeters), 0); // + = back to stock
          if (Math.abs(d) > 0.0001) { await adjustFabric(id, r3(d)); applied.push({ id, d: r3(d) }); }
        }
      }
      // 3) the batch row
      const patch: any = { selected_fabrics_json: fabJson, end_bit_meters: num(endBit) };
      if (!locked) {
        patch.product_model = model.trim();
        patch.size_pieces_json = useSizes.map(z => ({ size: z.size.trim(), pieces: Math.floor(num(z.pieces)), consumption: num(z.consumption), price: num(z.price), mrp: num(z.mrp) }));
        patch.total_pieces = totalPcs;
      } else {
        patch.size_pieces_json = szs0.map((z, i) => ({ ...z, consumption: sizes[i] ? num(sizes[i].consumption) : num(z.consumption), price: sizes[i] ? num(sizes[i].price) : num(z.price), mrp: sizes[i] ? num(sizes[i].mrp) : num(z.mrp) }));
      }
      const { error } = await supabase.from('pommys_cutting_batches').update(patch).eq('batch_code', code);
      if (error) throw error;
      if (!locked) {
        const { error: we } = await supabase.from('pommys_production_wip').update({ model_name: model.trim(), total_pieces: totalPcs }).eq('batch_code', code).eq('current_status', 'Cutting');
        if (we) throw we;
      }
      // end bit log
      try {
        const eb = num(endBit);
        const { data: ex } = await supabase.from('pommys_exceptions_stock').select('id').eq('ref_code', code).eq('stock_type', 'END_BIT');
        if (ex && ex.length) await supabase.from('pommys_exceptions_stock').update({ qty: eb, model_or_item: model.trim() }).eq('ref_code', code).eq('stock_type', 'END_BIT');
        else if (eb > 0) await supabase.from('pommys_exceptions_stock').insert([{ stock_type: 'END_BIT', ref_code: code, model_or_item: model.trim(), color: '-', qty: eb, unit: 'Mtr', remarks: 'Cutting End Bit' }]);
      } catch { /* the batch row also holds the end bit */ }
      if (batchFile) await uploadBatchPhoto(code, batchFile);
      if (local.trim() !== name) await saveBatchNames({ [code]: local.trim() });
      logAction(`Cutting ${code} திருத்தம்${locked ? '' : ` — ${totalPcs} Pcs, Fabric ${r3(totalM)} M`}`);
      notify(tr('சேமிக்கப்பட்டது.', 'Saved.'), 'ok'); onSaved();
    } catch (e: any) {
      for (const a of applied) { try { await adjustFabric(a.id, -a.d); } catch { logAction('⚠️ Rollback முழுமையடையவில்லை — Fabric Stock-ஐச் சரிபார்க்கவும்'); } }
      notify(tr('சேமிக்க முடியவில்லை (எதுவும் மாற்றப்படவில்லை): ', 'Could not save (nothing was changed): ') + errMsg(e), 'err');
    } finally { setBusy(false); }
  };

  const L = (t: string) => <label style={styles.label}>{t}</label>;
  const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, alignItems: 'end' } as const;
  return (
    <div onClick={onClose} style={overlay}>
      <div onClick={e => e.stopPropagation()} style={sheet}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>{tr(`✏️ திருத்து — ${code}`, `✏️ Edit — ${code}`)} <span style={{ fontSize: 12, color: '#64748b' }}>({c.product_model || '-'} • {num(c.total_pieces)} Pcs)</span></h3>
          <button type="button" onClick={onClose} style={styles.secondaryBtn}>{tr(`✕ மூடு`, `✕ Close`)}</button>
        </div>
        {why === null && <div style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>{tr(`⏳ பேட்ச் நிலை சரிபார்க்கப்படுகிறது...`, `⏳ Checking batch status...`)}</div>}
        {why !== null && why.length > 0 && (
          <div style={{ background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: 8, padding: '8px 12px', marginBottom: 10, fontSize: 12, color: '#92400e' }}>
            🔒 Fabric / Meters / Size / Pieces / Model இனி மாற்ற முடியாது:
            {why.map(w => <div key={w}>• {w}</div>)}
            <div style={{ marginTop: 4 }}>{tr(`லோக்கல் பெயர், ஃபிட், மெட்டீரியல், விலை, ரேட், படம், எண்ட் பிட், ஸ்டாண்டர்டு மீ/பீஸ் மட்டும் திருத்தலாம்.`, `Only Local Name, Fit, Material, Price, Rate, Photo, End Bit and Standard M/Pc can be edited.`)}</div>
          </div>
        )}
        <div style={grid}>
          <div>{L('Model')}<SelectNew value={model} onChange={setModel} options={masters.models} placeholder={tr('-- மாடல் --', '-- Model --')} newLabel={tr('+ புதிய மாடல்', '+ New Model')} disabled={locked} /></div>
          <div>{L('Local Name')}<SelectNew value={local} onChange={setLocal} options={masters.localNames} placeholder={tr('-- லோக்கல் பெயர் --', '-- Local Name --')} newLabel={tr('+ புதிய லோக்கல் பெயர்', '+ New Local Name')} /></div>
          <div>{L('Fit')}<SelectNew value={fit} onChange={setFit} options={masters.fits} placeholder={tr('-- ஃபிட் --', '-- Fit --')} newLabel={tr('+ புதிய ஃபிட்', '+ New Fit')} /></div>
          <div>{L('Material')}<SelectNew value={material} onChange={setMaterial} options={masters.materials} placeholder={tr('-- மெட்டீரியல் --', '-- Material --')} newLabel={tr('+ புதிய மெட்டீரியல்', '+ New Material')} /></div>
          <div>{L('Selling Price ₹')}<input type="number" min="0" step="any" value={price} onChange={e => setPrice(e.target.value)} style={styles.input} /></div>
          <div>{L('MRP ₹')}<input type="number" min="0" step="any" value={mrp} onChange={e => setMrp(e.target.value)} style={styles.input} /></div>
          <div>{L('End Bit (Meters)')}<input type="number" min="0" step="any" value={endBit} onChange={e => setEndBit(e.target.value)} style={styles.input} /></div>
        </div>

        <div style={{ marginTop: 14 }}>
          <b style={{ fontSize: 13 }}>{tr(`📷 இந்த பேட்ச்சின் படம்`, `📷 This batch's photo`)}</b>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
            {(batchFile || photo) ? <img src={batchFile ? preview(batchFile) : photo} alt="batch" style={{ width: 90, height: 115, objectFit: 'cover', objectPosition: 'center top', borderRadius: 8, border: '1px solid #cbd5e1' }} /> : <div style={{ width: 90, height: 115, background: '#e2e8f0', color: '#64748b', fontSize: 11, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 8 }}>{tr(`படம் இல்லை`, `No Photo`)}</div>}
            <label style={{ ...styles.secondaryBtn, display: 'inline-block' }}>{tr(`📷 படம் எடு`, `📷 Take photo`)}<input type="file" accept="image/*" capture="environment" aria-label={tr('கேமரா படம்', 'Camera photo')} style={{ display: 'none' }} onChange={e => { setBatchFile(e.target.files && e.target.files[0] ? e.target.files[0] : null); e.target.value = ''; }} /></label>
            <label style={{ ...styles.secondaryBtn, display: 'inline-block' }}>🖼️ {photo || batchFile ? tr('கேலரியில் மாற்று', 'Change from gallery') : 'Gallery'}<input type="file" accept="image/*" aria-label={tr('பேட்ச் படம்', 'Batch photo')} style={{ display: 'none' }} onChange={e => { setBatchFile(e.target.files && e.target.files[0] ? e.target.files[0] : null); e.target.value = ''; }} /></label>
          </div>
        </div>

        <div style={{ marginTop: 14 }}>
          <b style={{ fontSize: 13 }}>{tr(`🧵 துணி வாரியாக — தேர்வு, மீட்டர், ரேட், நிறப் படம்`, `🧵 By fabric — selection, meters, rate, colour photo`)}</b>
          {fabs.map((l, i) => {
            const s = stockOf(l.stockId); const over = !locked && l.stockId && num(l.issueMeters) > availOf(l.stockId) + 0.0001;
            const img = l.file ? preview(l.file) : l.base?.color_image || '';
            return (
              <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px dashed #e2e8f0', paddingTop: 8, marginTop: 8 }}>
                {locked || !stock.length
                  ? <div style={{ flex: '2 1 240px', fontSize: 13 }}><b>{l.base?.item_name || s?.item_name || '-'}</b><div style={{ color: '#64748b' }}>{l.base?.design_no || '-'} • {l.base?.color || '-'}</div></div>
                  : <select value={l.stockId} onChange={e => upF(i, { stockId: e.target.value, ...(l.base && String(l.base.stockId) === e.target.value ? {} : { base: null }) })} style={{ ...styles.input, flex: '2 1 240px' }}>
                      <option value="">{tr(`-- துணி / டிசைன் --`, `-- Fabric / Design --`)}</option>
                      {stock.filter(st => String(st.id) === l.stockId || (num(st.available_meters) > 0.01 && !fabs.some((x, j) => j !== i && x.stockId === String(st.id)))).map(st => (
                        <option key={st.id} value={String(st.id)}>{st.item_name || 'Fabric'} | {st.design_no || '-'}{st.color && st.color !== '-' ? ` (${st.color})` : ''} — Avail {r3(num(st.available_meters) + oldM(String(st.id)))} M</option>
                      ))}
                    </select>}
                <input type="number" min="0" step="any" aria-label={tr(`இஷ்யூ மீட்டர் ${i + 1}`, `Issue meters ${i + 1}`)} placeholder={tr('மீட்டர்', 'Meters')} disabled={locked} value={l.issueMeters} onChange={e => upF(i, { issueMeters: e.target.value })} style={{ ...styles.input, flex: '1 1 100px', borderColor: over ? '#ef4444' : '#cbd5e1', background: over ? '#fef2f2' : locked ? '#f1f5f9' : 'white' }} />
                <input type="number" min="0" step="any" aria-label={tr(`துணி ரேட் ${i + 1}`, `Fabric rate ${i + 1}`)} placeholder={tr('ரேட் ₹/மீ', 'Rate ₹/M')} value={l.rate} onChange={e => upF(i, { rate: e.target.value })} style={{ ...styles.input, flex: '1 1 90px' }} />
                {img ? <img src={img} alt="colour" style={{ width: 36, height: 46, objectFit: 'cover', borderRadius: 6, border: '1px solid #cbd5e1' }} /> : <span style={{ fontSize: 10, color: '#94a3b8' }}>{tr(`படம் இல்லை`, `No Photo`)}</span>}
                <label style={{ ...styles.secondaryBtn, display: 'inline-block', fontSize: 12 }}>📷<input type="file" accept="image/*" aria-label={tr(`நிறப் படம் ${i + 1}`, `Colour photo ${i + 1}`)} style={{ display: 'none' }} onChange={e => { upF(i, { file: e.target.files && e.target.files[0] ? e.target.files[0] : null }); e.target.value = ''; }} /></label>
                {!locked && fabs.length > 1 && <button type="button" onClick={() => setFabs(p => p.filter((_, j) => j !== i))} style={styles.dangerBtn}>X</button>}
              </div>
            );
          })}
          {!locked && <button type="button" onClick={() => setFabs(p => [...p, { stockId: '', issueMeters: '', rate: '', file: null, base: null }])} style={{ ...styles.secondaryBtn, marginTop: 8 }}>{tr(`+ இன்னொரு துணி சேர்`, `+ Add Another Fabric`)}</button>}
          <div style={{ marginTop: 6, fontSize: 13, fontWeight: 'bold' }}>மொத்தம் Fabric: {r3(totalM)} M{!locked && Math.abs(totalM - fabs0.reduce((a, f) => a + num(f.issueMeters), 0)) > 0.0001 ? <span style={{ color: '#b45309', fontWeight: 600 }}> (முன்பு {r3(fabs0.reduce((a, f) => a + num(f.issueMeters), 0))} M — வித்தியாசம் Fabric Stock-ல் சரி செய்யப்படும்)</span> : null}</div>
        </div>

        <div style={{ marginTop: 14 }}>
          <b style={{ fontSize: 13 }}>{tr(`📏 சைஸ் & பீஸ்`, `📏 Size & Pieces`)}</b>
          {sizes.map((z, i) => (
            <div key={i} style={{ ...grid, marginTop: 8 }}>
              <SelectNew value={z.size} onChange={v => upS(i, { size: v })} options={masters.sizes} placeholder={tr('-- சைஸ் --', '-- Size --')} newLabel={tr('+ வேறு சைஸ்', '+ Other Size')} disabled={locked} />
              <input type="number" min="0" step="1" placeholder={tr('பீஸ்', 'Pieces')} disabled={locked} value={z.pieces} onChange={e => upS(i, { pieces: e.target.value })} style={{ ...styles.input, background: locked ? '#f1f5f9' : 'white' }} />
              <input type="number" min="0" step="any" placeholder={tr('சைஸ் ரேட் ₹', 'Size Rate ₹')} value={z.price} onChange={e => upS(i, { price: e.target.value })} style={styles.input} />
              <input type="number" min="0" step="any" placeholder={tr('சைஸ் எம்ஆர்பி ₹', 'Size MRP ₹')} value={z.mrp} onChange={e => upS(i, { mrp: e.target.value })} style={styles.input} />
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="number" min="0" step="any" placeholder={tr('ஸ்டாண்டர்டு மீ/பீஸ்', 'Standard Mtr/Pc')} value={z.consumption} onChange={e => upS(i, { consumption: e.target.value })} style={styles.input} />
                {!locked && sizes.length > 1 && <button type="button" onClick={() => setSizes(p => p.filter((_, j) => j !== i))} style={styles.dangerBtn}>X</button>}
              </div>
            </div>
          ))}
          {!locked && <button type="button" onClick={() => setSizes(p => [...p, { size: '', pieces: '', consumption: '', price: '', mrp: '' }])} style={{ ...styles.secondaryBtn, marginTop: 8 }}>{tr(`+ சைஸ் சேர்`, `+ Add Size`)}</button>}
          <div style={{ marginTop: 6, fontSize: 13, fontWeight: 'bold' }}>மொத்தம் Pieces: {totalPcs}{!locked && totalPcs !== num(c.total_pieces) ? <span style={{ color: '#b45309', fontWeight: 600 }}> {tr(`(முன்பு ${num(c.total_pieces)})`, `(was ${num(c.total_pieces)})`)}</span> : null}</div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button type="button" onClick={onClose} style={styles.secondaryBtn}>{tr(`ரத்து`, `Cancel`)}</button>
          <button type="button" disabled={busy || why === null} onClick={save} style={styles.successBtn}>{busy ? 'Saving...' : '💾 Save'}</button>
        </div>
      </div>
    </div>
  );
}
