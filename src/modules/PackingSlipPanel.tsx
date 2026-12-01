import { useEffect, useMemo, useState } from 'react';
import { supabase, errMsg } from '../lib/supabase';
import { num, todayStr, downloadCsv, fmtDate, pcs as fmtPcs } from '../lib/helpers';
import { saveSizeUpdates, sumSizes, sortSizes, fmtSizes, NO_SIZE, type SizeMap } from '../lib/sizeLedger';
import { rateFor, type DesignInfo } from '../lib/masterStore';
import { loadSlips, addSlip, slipRows, slipPcs, returnedMap, type PackingSlip, type SlipLine, type SlipKind } from '../lib/packingSlip';
import { downloadXlsx } from '../lib/xlsxWrite';
import { logAction } from '../lib/audit';
import { loadParties, saveParty, PARTY_TYPES, type Party } from '../lib/parties';
import { loadIndex } from '../lib/tradeStock';
import { isOffline, OFFLINE_MSG } from '../lib/net';
import { outboxAdd } from '../lib/outbox';
import { STOCK_CATS, catOf, type StockCat } from '../lib/stockCat';
import { nameFor } from '../lib/batchNames';
import ShareBar from '../components/ShareBar';
import { EmptyRow, TableWrap, notify, styles } from '../components/ui';

interface Props {
  readyList: any[]; showrooms: { showroom_name: string; address?: string }[]; user?: any;
  designOf: (r: any) => string; colorOf: (r: any) => string; infoOf: (r: any) => DesignInfo | undefined;
  godownSizes: (r: any, pcs?: number) => SizeMap; onDone: () => void | Promise<void>;
  names?: Record<string, string>; cats?: Record<string, StockCat>;
}

export const slipFileBase = (s: PackingSlip) => `${s.no}-${String(s.party).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
export const slipCsv = (s: PackingSlip) => downloadCsv(`${slipFileBase(s)}.csv`, slipRows(s));
export const slipXlsx = (s: PackingSlip) => downloadXlsx(`${slipFileBase(s)}.xlsx`, slipRows(s), s.no);

export default function PackingSlipPanel({ readyList, showrooms, user, designOf, colorOf, infoOf, godownSizes, onDone, names = {}, cats = {} }: Props) {
  const [kind, setKind] = useState<SlipKind>('Showroom');
  const [showroom, setShowroom] = useState('');
  const [party, setParty] = useState('');
  const [date, setDate] = useState(todayStr());
  const [note, setNote] = useState('');
  const [q, setQ] = useState('');
  const [catF, setCatF] = useState('');
  // tick a row → it is on the slip (Qty editable); ticks stay while searching / changing the division
  const [sel, setSel] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [slips, setSlips] = useState<PackingSlip[]>([]);
  const [last, setLast] = useState<PackingSlip | null>(null);
  const [parties, setParties] = useState<Party[]>([]);
  const [busyShops, setBusyShops] = useState<string[]>([]);
  const [newParty, setNewParty] = useState<{ name: string; type: string; phone: string; gst: string; address: string; city: string } | null>(null);
  const [retSlip, setRetSlip] = useState('');
  const [retBy, setRetBy] = useState<Record<string, string>>({});

  useEffect(() => { loadSlips().then(setSlips).catch(() => { /* optional */ }); loadParties().then(setParties).catch(() => { /* optional */ }); loadIndex().then(ix => setBusyShops(Object.keys(ix))).catch(() => { /* optional */ }); }, []);
  // Showroom list = ERP showrooms + every shop already uploaded from Busy (same name → same stock)
  const shopList = useMemo(() => {
    const seen = new Set<string>(); const out: string[] = [];
    [...showrooms.map(x => String(x.showroom_name || '').trim()), ...busyShops].forEach(n => { const k = n.toLowerCase().replace(/[^a-z0-9]+/g, ''); if (n && !seen.has(k)) { seen.add(k); out.push(n); } });
    return out.sort((a, b) => a.localeCompare(b));
  }, [showrooms, busyShops]);
  const partyRec = parties.find(x => x.name === party.trim());
  useEffect(() => { if (!showroom && shopList[0]) setShowroom(shopList[0]); }, [shopList, showroom]);

  // already put on the slip from this batch (so the same pieces cannot be added twice)
  // one row per Batch × Size that still has stock → qty typed straight into the row
  const stockRows = useMemo(() => {
    const out: { key: string; r: any; size: string; left: number }[] = [];
    readyList.forEach(r => {
      const m = godownSizes(r); const keys = Object.keys(m).length ? Object.keys(m).sort(sortSizes) : [NO_SIZE];
      keys.forEach(k => { const have = Object.keys(m).length ? m[k] : Math.floor(num(r.ready_pieces)); const left = have; if (left > 0) out.push({ key: `${r.batch_code}|${k}`, r, size: k, left }); });
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyList, godownSizes]);
  const shownRows = stockRows.filter(x => {
    if (catF && catOf(cats, x.r.batch_code) !== catF) return false;
    const t = q.trim().toLowerCase();
    return !t || `${x.r.batch_code} ${nameFor(names, x.r.batch_code)} ${x.r.model_name} ${designOf(x.r)} ${colorOf(x.r)} ${x.size}`.toLowerCase().includes(t);
  });

  const toggle = (x: { key: string; left: number }) => setSel(p => { const n = { ...p }; if (n[x.key] !== undefined) delete n[x.key]; else n[x.key] = String(x.left); return n; });
  const setQty = (x: { key: string; left: number }, v: string) => setSel(p => { const n = { ...p }; if (v === '') { n[x.key] = ''; return n; } n[x.key] = String(Math.min(x.left, Math.max(0, Math.floor(num(v))))); return n; });
  const allShownOn = shownRows.length > 0 && shownRows.every(x => sel[x.key] !== undefined);
  const toggleShown = () => setSel(p => { const n = { ...p }; if (allShownOn) shownRows.forEach(x => { delete n[x.key]; }); else shownRows.forEach(x => { if (n[x.key] === undefined) n[x.key] = String(x.left); }); return n; });
  const picked = stockRows.filter(x => sel[x.key] !== undefined && Math.floor(num(sel[x.key])) > 0).map(x => {
    const rt = rateFor(infoOf(x.r), x.size);
    const line: SlipLine = { batch: x.r.batch_code, model: x.r.model_name || '-', design: designOf(x.r), color: colorOf(x.r), size: x.size, qty: Math.floor(num(sel[x.key])), mrp: rt.mrp || 0, rate: rt.price || 0 };
    return { key: x.key, line };
  });
  const cart: SlipLine[] = picked.map(p => p.line);

  const cartPcs = cart.reduce((a, l) => a + l.qty, 0);
  const dest = kind === 'Showroom' ? showroom : party.trim();
  const isRet = kind === 'Return';

  const billSlips = slips.filter(x => x.kind === 'Bill');
  const retDone = useMemo(() => returnedMap(slips), [slips]);
  const billSel = billSlips.find(x => x.no === retSlip);
  const left = (b: PackingSlip, l: SlipLine) => l.qty - (retDone.get(`${b.no}|${l.batch}|${l.size}`) || 0);

  const createReturn = async () => {
    if (!billSel) return notify('எந்த Bill Slip-க்கான Return என்று தேர்வு செய்யவும்.', 'err');
    const lines: SlipLine[] = [];
    billSel.lines.forEach((l, i) => { const q = Math.max(0, Math.floor(num(retBy[String(i)]))); if (q > left(billSel, l)) throw new Error('over'); if (q > 0) lines.push({ ...l, qty: q }); });
    if (lines.length === 0) return notify('திரும்பிய Pcs உள்ளிடவும்.', 'err');
    setBusy(true);
    try {
      const slip = await addSlip(no => ({ no: no.replace('PS-', 'RT-'), date: date || todayStr(), kind: 'Return', party: billSel.party, partyPhone: billSel.partyPhone, partyGst: billSel.partyGst, note: note.trim(), ref: billSel.no, lines, by: String(user?.full_name || user?.username || ''), at: new Date().toISOString() }));
      // put the pieces back into the godown (same batch row; created again if it was fully used)
      const byBatch = new Map<string, SlipLine[]>(); lines.forEach(l => byBatch.set(l.batch, [...(byBatch.get(l.batch) || []), l]));
      for (const [batch, ls] of byBatch) {
        const add = ls.reduce((a, l) => a + l.qty, 0);
        const { data: cur } = await supabase.from('pommys_ready_stock').select('*').eq('batch_code', batch).limit(1);
        const sizes: SizeMap = cur && cur[0] ? godownSizes(cur[0], Math.floor(num(cur[0].ready_pieces))) : {};
        ls.forEach(l => { sizes[l.size] = (sizes[l.size] || 0) + l.qty; });
        if (cur && cur[0]) { const { error } = await supabase.from('pommys_ready_stock').update({ ready_pieces: Math.floor(num(cur[0].ready_pieces)) + add }).eq('id', cur[0].id); if (error) throw error; }
        else { const { error } = await supabase.from('pommys_ready_stock').insert([{ batch_code: batch, model_name: ls[0].model, design_no: ls[0].design, color: ls[0].color, ready_pieces: add }]); if (error) throw error; }
        try { await saveSizeUpdates({ [batch]: sizes }); } catch { notify('Size விவரம் சேமிக்க முடியவில்லை.', 'warn'); }
      }
      logAction(`Return Slip ${slip.no} (Bill ${billSel.no}): ${billSel.party} ${slipPcs(slip)} pcs`);
      notify(`✅ Return ${slip.no}: ${slipPcs(slip)} Pcs Godown-க்குத் திரும்பியது.`);
      setLast(slip); setSlips(x => [...x, slip]); setRetBy({}); setRetSlip(''); setNote('');
      await onDone();
    } catch (err: any) { notify('Return தோல்வி: ' + errMsg(err), 'err'); } finally { setBusy(false); }
  };

  const create = async () => {
    if (isOffline()) return notify(OFFLINE_MSG + ' (Stock குறைவதால் Slip Online-ல் மட்டுமே.)', 'err');
    if (cart.length === 0) return notify('Slip-ல் எந்த Item-உம் இல்லை.', 'err');
    if (!dest) return notify(kind === 'Showroom' ? 'Showroom தேர்வு செய்யவும்.' : 'Party பெயர் உள்ளிடவும்.', 'err');
    setBusy(true);
    const done: { id: any; prev: number; batch: string; prevSizes: SizeMap }[] = [];
    let challan = '';
    try {
      // 1) fresh read + validate everything before touching stock
      const groups = new Map<string, SlipLine[]>();
      cart.forEach(l => groups.set(l.batch, [...(groups.get(l.batch) || []), l]));
      const plan: { cur: any; avail: SizeMap; take: SizeMap; pcs: number }[] = [];
      for (const [batch, ls] of groups) {
        const row = readyList.find(r => r.batch_code === batch);
        if (!row) throw new Error(`Batch ${batch} கிடைக்கவில்லை.`);
        const { data: cur, error: ce } = await supabase.from('pommys_ready_stock').select('*').eq('id', row.id).limit(1);
        if (ce || !cur || !cur[0]) throw ce || new Error(`Batch ${batch} கிடைக்கவில்லை.`);
        const have = Math.floor(num(cur[0].ready_pieces)); const av = godownSizes(cur[0], have);
        const take: SizeMap = {}; ls.forEach(l => { take[l.size] = (take[l.size] || 0) + l.qty; });
        for (const k of Object.keys(take)) if (take[k] > (av[k] || 0)) throw new Error(`${batch} Size ${k === NO_SIZE ? '—' : k}: Godown-ல் ${av[k] || 0} Pcs மட்டுமே உள்ளது.`);
        const p = sumSizes(take); if (p > have) throw new Error(`${batch}: Godown-ல் ${have} Pcs மட்டுமே உள்ளது.`);
        plan.push({ cur: cur[0], avail: av, take, pcs: p });
      }
      // 2) slip number from the latest file
      const slip = await addSlip(no => ({ no, date: date || todayStr(), kind, party: dest, ...(kind === 'Bill' && partyRec ? { partyPhone: partyRec.phone, partyGst: partyRec.gst } : {}), note: note.trim(), lines: cart.map(l => ({ ...l, size: l.size === NO_SIZE ? '-' : l.size })), by: String(user?.full_name || user?.username || ''), at: new Date().toISOString() }));
      challan = slip.no;
      // 3) reduce stock (and write the showroom transfer rows for Showroom slips); undo everything if anything fails
      for (const p of plan) {
        if (kind === 'Showroom') {
          const rows = Object.keys(p.take).filter(k => p.take[k] > 0).map(k => ({
            challan_no: challan, transfer_date: slip.date, showroom_name: dest, batch_code: p.cur.batch_code, design_no: p.cur.design_no || '-', color: p.cur.color || '-',
            model_name: p.cur.model_name || '-', size_details: k === NO_SIZE ? '-' : `Size ${k}`, transferred_pieces: p.take[k], status: 'Transferred to Showroom'
          }));
          const { error } = await supabase.from('pommys_showroom_transfers').insert(rows);
          if (error) throw error;
        }
        const { error: ue } = await supabase.from('pommys_ready_stock').update({ ready_pieces: Math.floor(num(p.cur.ready_pieces)) - p.pcs }).eq('id', p.cur.id);
        if (ue) { if (kind === 'Showroom') await supabase.from('pommys_showroom_transfers').delete().eq('challan_no', challan).eq('batch_code', p.cur.batch_code); throw ue; }
        done.push({ id: p.cur.id, prev: Math.floor(num(p.cur.ready_pieces)), batch: p.cur.batch_code, prevSizes: p.avail });
        const rest: SizeMap = {}; Object.keys(p.avail).forEach(k => { rest[k] = p.avail[k] - (p.take[k] || 0); });
        try { await saveSizeUpdates({ [p.cur.batch_code]: rest }); } catch { notify('Size விவரம் சேமிக்க முடியவில்லை (Pcs சரியாக குறைந்துள்ளது).', 'warn'); }
      }
      logAction(`Packing Slip ${challan}: ${kind === 'Bill' ? 'Bill' : 'Transfer'} → ${dest} ${slipPcs(slip)} pcs (${fmtSizes(Object.fromEntries(plan.flatMap(p => Object.entries(p.take))))})`);
      notify(`✅ Packing Slip ${challan}: ${slipPcs(slip)} Pcs → ${dest}. Godown Stock குறைந்தது.`);
      setLast(slip); setSlips(s => [...s, slip]); setSel({}); setNote('');
      await onDone();
    } catch (err: any) {
      // undo stock already reduced; the half-written slip (if any) is removed too
      for (const d of done) { try { await supabase.from('pommys_ready_stock').update({ ready_pieces: d.prev }).eq('id', d.id); await saveSizeUpdates({ [d.batch]: d.prevSizes }); } catch { /* best effort */ } }
      if (challan) { try { await supabase.from('pommys_showroom_transfers').delete().eq('challan_no', challan); } catch { /* */ } try { const { readJson, writeJson } = await import('../lib/masterStore'); const j: any = await readJson<any>('store/slips.json'); await writeJson('store/slips.json', { slips: (j.slips || []).filter((s: any) => s.no !== challan) }); } catch { /* */ } }
      notify('Packing Slip தோல்வி (Stock மாறவில்லை): ' + errMsg(err), 'err');
    } finally { setBusy(false); }
  };

  const slipButtons = (s: PackingSlip) => (
    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
      <button type="button" aria-label={`Slip CSV ${s.no}`} onClick={() => slipCsv(s)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '12px' }}>⬇️ CSV</button>
      <button type="button" aria-label={`Slip Excel ${s.no}`} onClick={() => slipXlsx(s)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '12px', background: '#dcfce7', color: '#166534' }}>⬇️ Excel</button>
    </div>
  );
  const slipDoc = (s: PackingSlip) => ({ title: `Packing Slip ${s.no}`, subtitle: `${s.party} • ${fmtDate(s.date)}`, headers: ['Item', 'Design', 'Colour', 'Size', 'Qty', 'Rate ₹'], rows: s.lines.map(l => [l.model, l.design, l.color, l.size, l.qty, l.rate || '-']), footer: [`மொத்தம்: ${slipPcs(s)} Pcs`] });

  return (
    <div style={styles.card}>
      <h4 style={{ margin: '0 0 6px 0', color: '#0f172a' }}>📦 Packing Slip — Showroom Transfer / Party Billing / Return</h4>
      <p style={{ fontSize: '12px', color: '#64748b', margin: '0 0 12px' }}>Godown Stock-ஐத் தேர்ந்து Slip-ல் சேர்க்கவும். Slip உருவாக்கியவுடன் Godown Stock தானாகக் குறையும்; CSV / Excel-ஆக Download செய்து Busy-ல் Bill ஆக Import செய்யலாம்.</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '12px', marginBottom: '12px' }}>
        <div>
          <label style={styles.label}>Slip Type</label>
          <select aria-label="Slip Type" value={kind} onChange={e => setKind(e.target.value as SlipKind)} style={styles.input}>
            <option value="Showroom">🚚 Showroom Transfer</option>
            <option value="Bill">🧾 Party Bill (நேரடி விற்பனை)</option>
            <option value="Return">↩️ Return (Party Bill திரும்பியது)</option>
          </select>
        </div>
        {kind === 'Showroom' ? (
          <div>
            <label style={styles.label}>Showroom *</label>
            <select aria-label="Slip Showroom" value={showroom} onChange={e => setShowroom(e.target.value)} style={styles.input}>
              {shopList.length === 0 && <option value="">-- Showroom சேர்க்கவும் --</option>}
              {shopList.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
        ) : isRet ? (
          <div>
            <label style={styles.label}>எந்த Bill Slip? *</label>
            <select aria-label="Return Bill Slip" value={retSlip} onChange={e => { setRetSlip(e.target.value); setRetBy({}); }} style={styles.input}>
              <option value="">-- Bill Slip தேர்வு --</option>
              {[...billSlips].reverse().map(b => <option key={b.no} value={b.no}>{b.no} — {b.party} ({fmtDate(b.date)})</option>)}
            </select>
          </div>
        ) : (
          <div>
            <label style={styles.label}>Party / Customer *</label>
            <select aria-label="Slip Party" value={party} onChange={e => { if (e.target.value === '__new__') { setNewParty({ name: '', type: PARTY_TYPES[0], phone: '', gst: '', address: '', city: '' }); } else setParty(e.target.value); }} style={styles.input}>
              <option value="">-- Party தேர்வு --</option>
              {parties.map(x => <option key={x.id} value={x.name}>{x.name}{x.city ? ` — ${x.city}` : ''} ({x.type})</option>)}
              <option value="__new__">+ புதிய Party / Customer சேர்க்க</option>
            </select>
          </div>
        )}
        <div><label style={styles.label}>Date</label><input aria-label="Slip Date" type="date" value={date} onChange={e => setDate(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>Note (Optional)</label><input aria-label="Slip Note" type="text" value={note} onChange={e => setNote(e.target.value)} style={styles.input} /></div>
      </div>
      {kind === 'Bill' && newParty && (
        <div style={{ border: '2px solid #bfdbfe', background: '#f8fbff', borderRadius: 10, padding: 12, marginBottom: 12 }}>
          <b>🧑‍💼 புதிய Party / Customer</b>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, marginTop: 8 }}>
            <div><label style={styles.label}>பெயர் *</label><input aria-label="Party Name" value={newParty.name} onChange={e => setNewParty({ ...newParty, name: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>வகை</label><select aria-label="Party Type" value={newParty.type} onChange={e => setNewParty({ ...newParty, type: e.target.value })} style={styles.input}>{PARTY_TYPES.map(t => <option key={t}>{t}</option>)}</select></div>
            <div><label style={styles.label}>Mobile</label><input aria-label="Party Mobile" value={newParty.phone} onChange={e => setNewParty({ ...newParty, phone: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>GST (Optional)</label><input aria-label="Party GST" maxLength={15} value={newParty.gst} onChange={e => setNewParty({ ...newParty, gst: e.target.value.toUpperCase() })} style={styles.input} /></div>
            <div><label style={styles.label}>ஊர்</label><input aria-label="Party City" value={newParty.city} onChange={e => setNewParty({ ...newParty, city: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>முகவரி</label><input aria-label="Party Address" value={newParty.address} onChange={e => setNewParty({ ...newParty, address: e.target.value })} style={styles.input} /></div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button type="button" aria-label="Save Party" style={{ ...styles.successBtn, padding: '8px 16px' }} onClick={async () => { try { if (isOffline()) { const nm = newParty.name.trim(); if (!nm) throw new Error('Party பெயர் தேவை.'); await outboxAdd('party', newParty); const tmp: Party = { id: 'tmp-' + nm, name: nm, type: newParty.type, phone: newParty.phone, gst: newParty.gst, address: newParty.address, city: newParty.city }; setParties(ps => [...ps.filter(x => x.name !== nm), tmp]); setParty(nm); setNewParty(null); notify(`📴 Offline: "${nm}" சேமிக்கப்பட்டது — Internet வந்ததும் தானாக அனுப்பப்படும்.`, 'info'); return; } const r = await saveParty(newParty); setParties(await loadParties()); setParty(r.name); setNewParty(null); notify(`✅ Party "${r.name}" சேர்க்கப்பட்டது.`); } catch (err: any) { notify(errMsg(err), 'err'); } }}>💾 சேமி</button>
            <button type="button" style={styles.secondaryBtn} onClick={() => setNewParty(null)}>ரத்து</button>
          </div>
        </div>
      )}
      {isRet && billSel && (
        <div style={{ marginBottom: '12px' }}>
          <TableWrap minWidth={600}>
            <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Item', 'Design', 'Colour', 'Size', 'Billed', 'திரும்பப் பெறலாம்', 'திரும்பிய Pcs'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>{billSel.lines.map((l, i) => (
              <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={styles.td}>{l.model}</td><td style={styles.td}>{l.design}</td><td style={styles.td}>{l.color}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{l.size === NO_SIZE || l.size === '-' ? '—' : l.size}</td>
                <td style={styles.td}>{l.qty}</td><td style={styles.td}>{left(billSel, l)}</td>
                <td style={styles.td}><input aria-label={`Return Qty ${i + 1}`} type="number" min={0} max={left(billSel, l)} value={retBy[String(i)] || ''} onChange={e => setRetBy(p => ({ ...p, [String(i)]: e.target.value }))} style={{ ...styles.tblInput, width: 70 }} /></td>
              </tr>))}</tbody>
          </TableWrap>
          <button type="button" aria-label="Create Return Slip" disabled={busy} onClick={() => createReturn().catch(() => notify('திரும்பும் Pcs அதிகம் உள்ளது.', 'err'))} style={{ ...styles.primaryBtn, background: '#7c3aed', marginTop: 10 }}>{busy ? 'Saving...' : '↩️ Return Slip உருவாக்கு (Godown Stock கூடும்)'}</button>
        </div>
      )}
      {!isRet && (
        <div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
            <b style={{ fontSize: 13 }}>Godown Stock — ☑ தேர்வு செய்யுங்கள் (எந்த Godown-லும் தொடர்ந்து தேர்வு செய்யலாம்)</b>
            <input aria-label="Slip Stock Search" value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 Batch / Local Name / Design / Model / Colour" style={{ ...styles.input, maxWidth: 280 }} />
            <select aria-label="Slip Stock Category" value={catF} onChange={e => setCatF(e.target.value)} style={{ ...styles.input, maxWidth: 190 }}><option value="">-- எல்லா Godown பிரிவு --</option>{STOCK_CATS.map(c => <option key={c} value={c}>{c}</option>)}</select>
            <span aria-label="Selected summary" style={{ background: '#ecfdf5', border: '1px solid #6ee7b7', borderRadius: 6, padding: '6px 10px', fontWeight: 'bold', color: '#047857', fontSize: 13 }}>✔ தேர்ந்தவை: {cart.length} வரி • {fmtPcs(cartPcs)} Pcs</span>
            {cart.length > 0 && <button type="button" aria-label="Clear selection" onClick={() => setSel({})} style={{ ...styles.secondaryBtn, padding: '6px 10px', fontSize: 12 }}>✕ தேர்வு நீக்கு</button>}
          </div>
          <div style={{ maxHeight: 340, overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: 8 }}>
            <TableWrap minWidth={860}>
              <thead><tr style={{ background: '#1e293b', color: 'white', position: 'sticky', top: 0 }}><th style={{ ...styles.thSub, width: 44 }}><input type="checkbox" aria-label="Select all shown" checked={allShownOn} onChange={toggleShown} /></th>{['Batch Code', 'Local Name', 'Design No', 'Model', 'Size', 'Color', 'Stock', 'Price', 'Qty'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
              <tbody>
                {shownRows.length === 0 ? <EmptyRow cols={10} text={stockRows.length ? 'தேடலுக்கு பொருந்தும் வரி இல்லை.' : 'Slip-ல் சேர்க்க Godown Stock இல்லை.'} /> : shownRows.map(x => {
                  const rt = rateFor(infoOf(x.r), x.size);
                  return (
                    <tr key={x.key} data-row={x.key} onClick={e => { if ((e.target as HTMLElement).tagName === 'TD') toggle(x); }} style={{ borderBottom: '1px solid #e2e8f0', cursor: 'pointer', background: sel[x.key] !== undefined ? '#ecfdf5' : undefined }}>
                      <td style={styles.td}><input type="checkbox" aria-label={`Select ${x.key}`} checked={sel[x.key] !== undefined} onChange={() => toggle(x)} /></td>
                      <td style={styles.td}><b>{x.r.batch_code}</b></td>
                      <td style={styles.td}>{nameFor(names, x.r.batch_code) || '-'}</td>
                      <td style={styles.td}>{designOf(x.r)}</td>
                      <td style={styles.td}>{x.r.model_name}</td>
                      <td style={{ ...styles.td, fontWeight: 'bold' }}>{x.size === NO_SIZE ? '—' : x.size}</td>
                      <td style={styles.td}>{colorOf(x.r)}</td>
                      <td style={{ ...styles.td, color: '#059669', fontWeight: 'bold' }}>{x.left}</td>
                      <td style={styles.td}>{rt.price ? `₹${rt.price}` : '-'}</td>
                      <td style={styles.td}>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <input aria-label={`Slip Qty ${x.key}`} type="number" min={0} max={x.left} step={1} placeholder="0" value={sel[x.key] ?? ''} onChange={e => setQty(x, e.target.value)} style={{ ...styles.tblInput, width: 70 }} />
                          <button type="button" aria-label={`Slip All ${x.key}`} title="முழுவதும்" onClick={() => setSel(p => ({ ...p, [x.key]: String(x.left) }))} style={{ ...styles.secondaryBtn, padding: '4px 8px', fontSize: 11 }}>All</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </TableWrap>
          </div>
        </div>
      )}
      {!isRet && cart.length > 0 && (
        <div style={{ marginTop: '14px' }}>
          <TableWrap minWidth={640}>
            <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Batch', 'Item', 'Design', 'Colour', 'Size', 'Qty', 'Rate', ''].map((h, i) => <th key={i} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>
              {cart.map((l, i) => (
                <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}>{l.batch}</td><td style={styles.td}>{l.model}</td><td style={styles.td}>{l.design}</td><td style={styles.td}>{l.color}</td>
                  <td style={{ ...styles.td, fontWeight: 'bold' }}>{l.size === NO_SIZE ? '—' : l.size}</td>
                  <td style={{ ...styles.td, fontWeight: 'bold', color: '#059669' }}>{l.qty}</td>
                  <td style={styles.td}>{l.rate ? `₹${l.rate}` : '-'}</td>
                  <td style={styles.td}><button type="button" aria-label={`Remove slip line ${i + 1}`} onClick={() => setSel(p => { const n = { ...p }; delete n[picked[i].key]; return n; })} style={styles.dangerBtn}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginTop: '10px' }}>
            <b>மொத்தம்: {fmtPcs(cartPcs)} Pcs</b>
            <button type="button" aria-label="Create Packing Slip" disabled={busy} onClick={create} style={{ ...styles.primaryBtn, background: '#059669' }}>{busy ? 'Saving...' : '📦 Packing Slip உருவாக்கு (Stock குறையும்)'}</button>
          </div>
        </div>
      )}
      {last && (
        <div style={{ marginTop: '14px', borderLeft: '4px solid #059669', background: '#f0fdf4', padding: '10px 12px', borderRadius: 6 }}>
          <b>✅ {last.no}</b> <span style={{ color: '#64748b', fontSize: '12px' }}>{last.party} • {fmtDate(last.date)} • {fmtPcs(slipPcs(last))} Pcs</span>
          <div style={{ marginTop: '6px', display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>{slipButtons(last)}<ShareBar doc={slipDoc(last)} /></div>
        </div>
      )}
      <div style={{ marginTop: '16px' }}>
        <b style={{ fontSize: '13px' }}>🗂️ முந்தைய Packing Slips</b>
        <TableWrap minWidth={640}>
          <thead><tr style={{ background: '#334155', color: 'white' }}>{['Slip No', 'Date', 'Type', 'Party / Showroom', 'Pcs', 'Download'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>
            {slips.length === 0 ? <EmptyRow cols={6} text="Packing Slip இன்னும் இல்லை." /> : [...slips].reverse().slice(0, 50).map(s => (
              <tr key={s.no} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={styles.td}><b>{s.no}</b></td><td style={styles.td}>{fmtDate(s.date)}</td><td style={styles.td}>{s.kind === 'Bill' ? '🧾 Bill' : s.kind === 'Return' ? '↩️ Return' : '🚚 Transfer'}</td>
                <td style={styles.td}>{s.party}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{fmtPcs(slipPcs(s))}</td><td style={styles.td}>{slipButtons(s)}</td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      </div>
    </div>
  );
}
