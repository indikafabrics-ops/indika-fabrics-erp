import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { once } from '../lib/once';
import { supabase, fetchAll, errMsg } from '../lib/supabase';
import { useMasters } from '../lib/useMasters';
import { money, r2, num, parseModelLabel, todayStr, fmtDate } from '../lib/helpers';
import { loadSizeLedger, loadCutSizes, sizesFor, sortSizes, sumSizes, NO_SIZE, type SizeMap } from '../lib/sizeLedger';
import { loadBatchNames, nameFor, uniqueNames } from '../lib/batchNames';
import { isLockedDate, lockMessage } from '../lib/periodLock';
import { loadTailorX, saveTailorX, renameUnit, saveUnitInfo, removeUnit, unitOf, workList, isExtraWork, rateKey, dateOf, recPcsOf, DEFAULT_UNIT, type TailorStore, type TailorX, type UnitInfo } from '../lib/tailorX';
import { confirmDeleteRow } from '../lib/deleteGuard';
import { safeDeleteRow } from '../lib/recycle';
import RowActions from '../components/RowActions';
import ShareBar from '../components/ShareBar';
import SizeAdder from '../components/SizeAdder';
import { EmptyRow, ErrorBanner, Loading, SelectNew, TableWrap, notify, styles, Collapsible, useCap, MoreRow } from '../components/ui';

type Tab = 'ledger' | 'salary' | 'report' | 'batch';
const baseCode = (c: string) => String(c || '').replace(/(-P\d*)+$/, '');
const sizeLines = (m?: SizeMap) => Object.keys(m || {}).sort(sortSizes).map(k => `${k}: ${(m as SizeMap)[k]}`);
const Lines = ({ m }: { m?: SizeMap }) => { const l = sizeLines(m); return l.length ? <div style={{ fontSize: '12px', lineHeight: 1.5 }}>{l.map(x => <div key={x}>{x}</div>)}</div> : <span style={{ color: '#94a3b8' }}>—</span>; };

const STD_SIZES = ['S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL', '5XL', 'Free'];
const sumSizeMaps = (maps: (SizeMap | undefined)[]): SizeMap => { const o: SizeMap = {}; maps.forEach(m => Object.entries(m || {}).forEach(([k, q]) => { o[k] = (o[k] || 0) + num(q); })); return o; };
/** size-wise totals of a set of ledger rows; rows without a size breakdown go under "Size இல்லை" */
const sizeTotals = (rows: { pcs: number; sizes?: SizeMap }[]): SizeMap => {
  const o: SizeMap = {};
  rows.forEach(r => { const m = r.sizes && Object.keys(r.sizes).length ? r.sizes : { 'Size இல்லை': r.pcs }; Object.entries(m).forEach(([k, q]) => { o[k] = (o[k] || 0) + num(q); }); });
  return o;
};
const sizeText = (m: SizeMap) => Object.keys(m).sort((a, b) => (a === 'Size இல்லை' ? 1 : b === 'Size இல்லை' ? -1 : sortSizes(a, b))).map(k => `${k}: ${m[k]}`).join(' • ');

export default function TailorModule({ user }: { user?: any }) {
  const masters = useMasters();
  const [tab, setTab] = useState<Tab>('ledger');
  const [repView, setRepView] = useState<'tailor' | 'batch'>('tailor');
  const [entries, setEntries] = useState<any[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [tx, setTx] = useState<TailorStore>({ rows: {}, rates: {}, units: [] });
  const [ledger, setLedger] = useState<Record<string, SizeMap>>({});
  const [cutSizes, setCutSizes] = useState<Record<string, SizeMap>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [tailor, setTailor] = useState('');
  const [batchId, setBatchId] = useState('');
  const [work, setWork] = useState('Full');
  const [date, setDate] = useState(todayStr());
  const [pcs, setPcs] = useState('');
  const [sizeBy, setSizeBy] = useState<Record<string, string>>({});
  const [rate, setRate] = useState('');
  const [rateTouched, setRateTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [filterTailor, setFilterTailor] = useState('');
  const [unit, setUnit] = useState('');
  const [newUnitOpen, setNewUnitOpen] = useState(false);
  const [filterUnit, setFilterUnit] = useState('');
  const [fFrom, setFFrom] = useState('');
  const [fTo, setFTo] = useState('');
  const [fStatus, setFStatus] = useState<'' | 'Issued' | 'Received'>('');
  const [fSearch, setFSearch] = useState('');
  const [recOpen, setRecOpen] = useState<string>('');
  const [recDate, setRecDate] = useState(todayStr());
  const [recPcs, setRecPcs] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const [led, wip] = await Promise.all([
        fetchAll('pommys_tailor_ledger', '*'),
        fetchAll('pommys_production_wip', 'id,batch_code,model_name,total_pieces,current_status', q => q.neq('current_status', 'Ready Stock'))
      ]);
      led.sort((a, b) => num(b.id) - num(a.id));
      setEntries(led);
      setBatches(wip);
      loadTailorX().then(setTx).catch(() => undefined);
      loadSizeLedger().then(setLedger).catch(() => undefined);
      loadCutSizes().then(setCutSizes).catch(() => undefined);
      loadBatchNames().then(setNames).catch(() => undefined);
    } catch (err: any) {
      setError('Ledger load தோல்வி (pommys_tailor_ledger table இருக்கிறதா?): ' + errMsg(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const xOf = (en: any): TailorX | undefined => tx.rows[String(en.id)];
  const unitOfRow = (x?: TailorX) => unitOf(x, tx);
  const unitList = Array.from(new Set([tx.defaultUnit || DEFAULT_UNIT, ...(tx.units || []), ...Object.values(tx.rows).map(r => r.unit || '').filter(Boolean)])).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const unitVal = unit || tx.defaultUnit || DEFAULT_UNIT;
  const modelOfBatch = (code: string) => {
    const b = batches.find(x => x.batch_code === code);
    return parseModelLabel(String(b?.model_name || '')).model || '';
  };
  const selectedBatch = batches.find(b => String(b.id) === String(batchId));
  const selModel = selectedBatch ? parseModelLabel(String(selectedBatch.model_name || '')).model : '';
  const extra = isExtraWork(work);
  const alreadyIssued = selectedBatch && !extra
    ? entries.filter(e => e.batch_code === selectedBatch.batch_code && (xOf(e)?.work || 'Full') === work).reduce((s, e) => s + num(e.pieces), 0)
    : 0;
  const remaining = selectedBatch && !extra ? Math.max(0, num(selectedBatch.total_pieces) - alreadyIssued) : 0;

  /** sizes of the selected batch still free for THIS work */
  const freeSizes: SizeMap = (() => {
    if (!selectedBatch || extra) return {};
    const total = Math.floor(num(selectedBatch.total_pieces));
    let av = sizesFor(selectedBatch.batch_code, total, ledger, cutSizes);
    if (!Object.keys(av).length) { const sz = parseModelLabel(String(selectedBatch.model_name || '')).size; if (sz && total > 0) av = { [sz]: total }; }
    const free: SizeMap = { ...av };
    entries.filter(e => e.batch_code === selectedBatch.batch_code && (xOf(e)?.work || 'Full') === work).forEach(e => {
      Object.entries(xOf(e)?.sizes || {}).forEach(([k, q]) => { if (free[k] !== undefined) free[k] = Math.max(0, free[k] - num(q)); });
    });
    Object.keys(free).forEach(k => { if (free[k] <= 0) delete free[k]; });
    return free;
  })();
  // a batch whose only "size" is the placeholder "—" has NO real size split → manual size entry
  const hasSizes = Object.keys(freeSizes).some(k => k !== NO_SIZE);
  // choosing a batch / work pre-fills the whole free balance size by size (edit to give less)
  const freeKey = batchId + '|' + work + '|' + Object.entries(freeSizes).map(([k, v]) => k + v).join(',');
  useEffect(() => {
    const f: Record<string, string> = {};
    if (hasSizes) Object.entries(freeSizes).forEach(([k, v]) => { f[k] = String(v); });
    setSizeBy(f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freeKey]);
  const sizeTotal = Math.floor(Object.values(sizeBy).reduce((a, v) => a + num(v), 0));

  const suggestRate = (t: string, model: string, w: string) => {
    const k = tx.rates[rateKey(model, w)];
    if (k !== undefined) return String(k);
    return masters.tailorRates[t] !== undefined ? String(masters.tailorRates[t]) : '';
  };
  const refreshRate = (t: string, model: string, w: string) => { if (!rateTouched) setRate(suggestRate(t, model, w)); };

  const handleTailor = (v: string) => { setTailor(v); refreshRate(v, selModel, work); };
  const handleWork = (w: string) => { setWork(w); setSizeBy({}); if (isExtraWork(w)) setPcs(''); refreshRate(tailor, selModel, w); };
  const handleBatch = (id: string) => {
    setBatchId(id); setSizeBy({});
    const b = batches.find(x => String(x.id) === String(id));
    if (b) {
      const m = parseModelLabel(String(b.model_name || '')).model;
      const issued = entries.filter(e => e.batch_code === b.batch_code && (xOf(e)?.work || 'Full') === work).reduce((s, e) => s + num(e.pieces), 0);
      setPcs(isExtraWork(work) ? '' : String(Math.max(0, num(b.total_pieces) - issued)));
      refreshRate(tailor, m, work);
    }
  };

  const addEntry = once('TailorModule.tsx:addEntry:149', async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return; // a double tap must not create two Issue entries
    const name = tailor.trim();
    if (!name) return notify('Tailor / Unit தேர்வு செய்யவும்.', 'err');
    if (!selectedBatch) return notify('Batch தேர்வு செய்யவும்.', 'err');
    if (isLockedDate(date)) return notify(lockMessage(date), 'err'); // closed period: no new Issue
    const sizes: SizeMap = {};
    Object.entries(sizeBy).forEach(([k, v]) => { const q = Math.floor(num(v)); if (q > 0) sizes[k] = q; });
    const sizeSum = sumSizes(sizes);
    // batches with a known size split: pieces come from the size boxes; other batches: size boxes (if filled) or the plain total
    const p = hasSizes ? sizeSum : (sizeSum > 0 ? sizeSum : Math.floor(num(pcs)));
    if (p <= 0) return notify(hasSizes ? 'குறைந்தது ஒரு Size-ல் Pieces உள்ளிடவும்.' : 'Size வாரி அல்லது மொத்த Pieces உள்ளிடவும்.', 'err');
    for (const k of Object.keys(sizes)) if (freeSizes[k] !== undefined && sizes[k] > freeSizes[k]) return notify(`Size ${k}: மீதம் ${freeSizes[k]} Pcs மட்டுமே.`, 'err');
    if (num(rate) < 0) return notify('Rate எதிர்மறையாக இருக்க முடியாது.', 'err');
    if (!(num(rate) > 0) && !window.confirm(`Rate ₹ 0 / காலியாக உள்ளது — கூலி கணக்கில் ₹ 0 ஆக வரும். அப்படியே பதிவு செய்யவா?`)) return;
    if (!extra && !hasSizes && p > remaining && !window.confirm(`இந்த Batch-ல் இன்னும் ${remaining} Pcs மட்டுமே Issue செய்யப்படாமல் உள்ளது. ${p} Pcs கொடுக்கவா?`)) return;

    setSaving(true);
    try {
      const { data, error: insErr } = await supabase.from('pommys_tailor_ledger').insert([{
        tailor_name: name, batch_code: selectedBatch.batch_code, pieces: p, rate_per_pc: num(rate), status: 'Issued'
      }]).select();
      if (insErr) throw insErr;
      const newId = data && data[0] ? String(data[0].id) : '';
      try {
        const x: TailorX = { work, date, unit: unitVal.trim() || DEFAULT_UNIT, ...(Object.keys(sizes).length ? { sizes } : {}) };
        await saveTailorX({ ...(newId ? { rows: { [newId]: x } } : {}), rates: { [rateKey(selModel, work)]: num(rate) }, units: [unitVal.trim() || DEFAULT_UNIT], works: [work] });
      } catch { notify('Work / Size விவரம் சேமிக்க முடியவில்லை (Pcs பதிவாகிவிட்டது).', 'warn'); }
      notify(`✅ ${name} (${unitVal.trim() || DEFAULT_UNIT}) → ${selectedBatch.batch_code} (${work}): ${p} pcs Issue பதிவு.`);
      setTailor(''); setBatchId(''); setPcs(''); setRate(''); setSizeBy({}); setRateTouched(false); setWork('Full');
      setFormKey(k => k + 1);
      await load();
      masters.reload();
    } catch (err: any) {
      notify('Save தோல்வி: ' + errMsg(err), 'err');
    } finally {
      setSaving(false);
    }
  });

  const [recBusy, setRecBusy] = useState(false);
  const doReceive = once('TailorModule.tsx:doReceive:190', async (en: any) => {
    if (recBusy) return;
    const p = Math.floor(num(recPcs));
    if (!(p >= 0) || p > num(en.pieces)) return notify(`Received Pcs 0 முதல் ${en.pieces} வரை இருக்க வேண்டும்.`, 'err');
    if (!recDate) return notify('Received தேதி தேவை.', 'err');
    if (isLockedDate(recDate)) return notify(lockMessage(recDate), 'err');
    setRecBusy(true);
    try {
      const { error: updErr } = await supabase.from('pommys_tailor_ledger').update({ status: 'Received' }).eq('id', en.id);
      if (updErr) throw updErr;
      const issued = xOf(en)?.sizes;
      const recSizes = issued && p === num(en.pieces) ? issued : undefined;
      await saveTailorX({ rows: { [String(en.id)]: { recDate, recPcs: p, ...(recSizes ? { recSizes } : {}) } } });
      notify(`✅ ${en.tailor_name} / ${en.batch_code}: ${p} Pcs Received${p < num(en.pieces) ? ` (குறைவு ${num(en.pieces) - p})` : ''}`);
      setRecOpen('');
      load();
    } catch (err: any) { notify('Update தோல்வி: ' + errMsg(err), 'err'); } finally { setRecBusy(false); }
  });

  const undoReceive = async (en: any) => {
    const { error: updErr } = await supabase.from('pommys_tailor_ledger').update({ status: 'Issued' }).eq('id', en.id);
    if (updErr) return notify('Update தோல்வி: ' + errMsg(updErr), 'err');
    try { await saveTailorX({ rows: { [String(en.id)]: { recDate: '', recPcs: undefined } } }); } catch { /* optional */ }
    notify(`↩️ ${en.tailor_name} / ${en.batch_code}: மீண்டும் Issued`);
    load();
  };

  const removeEntry = once('TailorModule.tsx:removeEntry:216', async (en: any) => {
    const label = `Tailor ${en.tailor_name} — ${en.batch_code} (${en.pieces} pcs)`;
    if (isLockedDate(dateOf(en, xOf(en)))) return notify(lockMessage(dateOf(en, xOf(en))), 'err');
    const impact = await confirmDeleteRow('pommys_tailor_ledger', en, label, true);
    if (!impact) return;
    try { await safeDeleteRow('pommys_tailor_ledger', en, label, impact); load(); }
    catch (e: any) { notify('Delete தோல்வி: ' + errMsg(e), 'err'); }
  });

  const tailorNames = Array.from(new Set(entries.map(e => String(e.tailor_name))));
  const amt = (en: any) => r2((en.status === 'Received' ? recPcsOf(en, xOf(en)) : num(en.pieces)) * num(en.rate_per_pc));
  const bName = (code: string) => nameFor(names, code);
  // base = unit / date / search filters (tailor cards are built from this); shown = base + tailor + status
  const q = fSearch.trim().toLowerCase();
  const base = entries.filter(e => {
    const x = xOf(e); const d = dateOf(e, x);
    return (!filterUnit || unitOfRow(x) === filterUnit)
      && (!fFrom || !d || d >= fFrom) && (!fTo || !d || d <= fTo)
      && (!q || `${e.tailor_name} ${e.batch_code} ${bName(e.batch_code)}`.toLowerCase().includes(q));
  });
  const baseNames = Array.from(new Set(base.map(e => String(e.tailor_name))));
  const summary = baseNames.map(name => {
    const rows = base.filter(e => e.tailor_name === name);
    const pending = rows.filter(r => r.status === 'Issued');
    const got = rows.filter(r => r.status === 'Received');
    return {
      name,
      pendingPcs: pending.reduce((s, r) => s + num(r.pieces), 0),
      pendingAmt: r2(pending.reduce((s, r) => s + r2(num(r.pieces) * num(r.rate_per_pc)), 0)),
      doneAmt: r2(got.reduce((s, r) => s + amt(r), 0)),
      short: got.reduce((s, r) => s + Math.max(0, num(r.pieces) - recPcsOf(r, xOf(r))), 0)
    };
  });
  const [cap, moreRows] = useCap();
  const shown = base.filter(e => (!filterTailor || e.tailor_name === filterTailor) && (!fStatus || e.status === fStatus));
  const st = {
    tailors: new Set(shown.map(e => e.tailor_name)).size,
    pcs: shown.reduce((a, e) => a + num(e.pieces), 0),
    pendPcs: shown.filter(e => e.status === 'Issued').reduce((a, e) => a + num(e.pieces), 0),
    pendAmt: r2(shown.filter(e => e.status === 'Issued').reduce((a, e) => a + r2(num(e.pieces) * num(e.rate_per_pc)), 0)),
    recPcs: shown.filter(e => e.status === 'Received').reduce((a, e) => a + recPcsOf(e, xOf(e)), 0),
    recAmt: r2(shown.filter(e => e.status === 'Received').reduce((a, e) => a + amt(e), 0)),
    short: shown.filter(e => e.status === 'Received').reduce((a, e) => a + Math.max(0, num(e.pieces) - recPcsOf(e, xOf(e))), 0),
    amt: r2(shown.reduce((a, e) => a + amt(e), 0))
  };
  const shownSizes = sizeTotals(shown.map(e => ({ pcs: num(e.pieces), sizes: xOf(e)?.sizes })));
  const periodText = fFrom || fTo ? `${fFrom || '…'} முதல் ${fTo || '…'}` : 'எல்லாத் தேதிகளும்';
  const anyFilter = !!(filterTailor || filterUnit || fFrom || fTo || fStatus || fSearch);
  const clearFilters = () => { setFilterTailor(''); setFilterUnit(''); setFFrom(''); setFTo(''); setFStatus(''); setFSearch(''); };
  const setRowUnit = async (en: any, u: string) => {
    try { await saveTailorX({ rows: { [String(en.id)]: { unit: u } }, units: [u] }); await load(); } catch (err: any) { notify('Unit மாற்ற முடியவில்லை: ' + errMsg(err), 'err'); }
  };
  const tabBtn = (k: Tab, label: string) => (
    <button type="button" onClick={() => setTab(k)} style={{ ...styles.secondaryBtn, background: tab === k ? '#1e293b' : 'transparent', color: tab === k ? 'white' : '#475569' }}>{label}</button>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        {tabBtn('ledger', '🧵 Ledger / Issue')}{tabBtn('salary', '💰 சம்பளம் (தேதி வாரி)')}{tabBtn('report', '📊 Reports (Tailor / Unit / Batch)')}
      </div>

      {tab === 'ledger' && <>
      <div style={styles.card}>
        <h4 style={{ margin: '0 0 16px 0', color: '#0f172a' }}>🧵 Tailor Ledger & Job-Work — Issue</h4>
        {error && <div style={{ marginBottom: '12px' }}><ErrorBanner message={error} onRetry={load} /></div>}
        {newUnitOpen && (
          <UnitForm title="➕ புதிய Production Unit / Jobwork" existing={unitList} init={draftOf('', undefined)}
            onCancel={() => setNewUnitOpen(false)}
            onSave={async d => { await saveUnitInfo(d.name, infoOf(d)); setUnit(d.name); setNewUnitOpen(false); notify(`✅ புதிய Unit "${d.name}" சேர்க்கப்பட்டது.`); await load(); }} />
        )}
        <form key={formKey} onSubmit={addEntry} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px', alignItems: 'end' }}>
          <div>
            <label style={styles.label}>Tailor / Unit *</label>
            <SelectNew value={tailor} onChange={handleTailor} options={masters.tailors} placeholder="-- Select Tailor --" newLabel="+ New Tailor" />
          </div>
          <div>
            <label style={styles.label}>Production Unit / இடம் *</label>
            <select aria-label="Production Unit" value={unitVal} onChange={e => { if (e.target.value === '__NEW__') setNewUnitOpen(true); else setUnit(e.target.value); }} style={styles.input}>
              {unitList.map(u => <option key={u} value={u}>{u}{tx.unitInfo?.[u]?.place ? ` — ${tx.unitInfo[u].place}` : ''}</option>)}
              <option value="__NEW__">+ New Unit / Place</option>
            </select>
          </div>
          <div style={{ gridColumn: 'span 2' }}>
            <label style={styles.label}>Production Batch *</label>
            <select value={batchId} onChange={e => handleBatch(e.target.value)} style={styles.input}>
              <option value="">-- Select Batch --</option>
              {batches.map(b => <option key={b.id} value={b.id}>{b.batch_code}{bName(b.batch_code) ? ` (${bName(b.batch_code)})` : ''} | {b.model_name} | {b.total_pieces} Pcs | {b.current_status}</option>)}
            </select>
          </div>
          <div>
            <label style={styles.label}>வேலை (Work) *</label>
            <SelectNew value={work} onChange={handleWork} options={workList(tx)} placeholder="-- Work --" newLabel="+ New Work" />
          </div>
          <div>
            <label style={styles.label}>Date *</label>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} style={styles.input} />
          </div>
          <div>
            <label style={styles.label}>Rate / Pc (₹) — {work}</label>
            <input type="number" min="0" step="any" value={rate} onChange={e => { setRate(e.target.value); setRateTouched(true); }} style={styles.input} />
          </div>
          {selectedBatch && (
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={styles.label}>{extra ? `Size வாரி Pieces * (${work} — Batch அளவு வரம்பு இல்லை)` : `Size வாரி Pieces * (${work}-க்கு மீதம் ${hasSizes ? sumSizes(freeSizes) : remaining})`}</label>
              <SizeAdder options={hasSizes ? Object.keys(freeSizes).filter(k => k !== NO_SIZE) : STD_SIZES} avail={hasSizes ? freeSizes : undefined} value={sizeBy} onChange={setSizeBy} pcs={pcs} onPcs={setPcs} allowNoSize={!hasSizes} />
            </div>
          )}
          <button type="submit" disabled={saving} style={styles.primaryBtn}>{saving ? 'Saving...' : '+ Record Jobwork'}</button>
        </form>
        <div style={{ fontSize: '12px', color: '#64748b', marginTop: '8px' }}>ஒரு Garment-ஐ இரண்டாகப் பிரித்துத் தைக்கக் கொடுத்தால்: ஒரே Batch-க்கு "1st Work" மற்றும் "2nd Work" எனத் தனித்தனியாக (தனி Tailor, தனி Rate) பதிவு செய்யவும். ஒவ்வொரு Work-க்கும் தனி மீதம் கணக்கிடப்படும். "Sample" மற்றும் "Damage Work" (சேதமான Pcs-ஐ மீண்டும் தைக்க) Batch அளவுக்குள் வராது — எத்தனை Pcs வேண்டுமானாலும் Size வாரி / மொத்தமாகக் கொடுக்கலாம். வேறு Work வேண்டுமானால் Work பெட்டியில் "+ New Work".</div>
      </div>

      <UnitsPanel tx={tx} entries={entries} unitList={unitList} onDone={load} />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
        {[
          { l: '👥 மொத்த Tailor', v: String(st.tailors), c: '#7c3aed', sub: filterTailor || (filterUnit ? filterUnit : 'எல்லோரும்') },
          { l: '📦 மொத்த Pcs (கொடுத்தது)', v: `${st.pcs} Pcs`, c: '#0369a1', sub: `மொத்த மதிப்பு ₹ ${money(st.amt)}` },
          { l: '⏳ Pending (கையில்)', v: `₹ ${money(st.pendAmt)}`, c: '#d97706', sub: `${st.pendPcs} Pcs` },
          { l: '✅ Received Amount', v: `₹ ${money(st.recAmt)}`, c: '#059669', sub: `${st.recPcs} Pcs${st.short > 0 ? ` • குறைவு ${st.short}` : ''}` }
        ].map(c => (
          <div key={c.l} style={{ ...styles.card, borderTop: `4px solid ${c.c}`, padding: '12px 14px' }}>
            <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 'bold' }}>{c.l}</div>
            <div style={{ fontSize: '22px', fontWeight: 800, color: c.c, marginTop: '4px' }}>{c.v}</div>
            <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px' }}>{c.sub}</div>
          </div>
        ))}
      </div>

      {summary.length > 0 && (
        <Collapsible title={`👥 Tailor வாரி நிலை (${summary.length})`} hint="Click செய்தால் அந்த Tailor மட்டும் Filter ஆகும்" defaultOpen={summary.length <= 3}>
        <div style={{ padding: '0 18px 14px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '12px' }}>
          {summary.map(s => (
            <div key={s.name} style={{ ...styles.card, borderTop: '4px solid #7c3aed', padding: '14px', cursor: 'pointer', outline: filterTailor === s.name ? '2px solid #7c3aed' : 'none' }} onClick={() => setFilterTailor(filterTailor === s.name ? '' : s.name)}>
              <div style={{ fontWeight: 'bold', color: '#0f172a' }}>{s.name}</div>
              <div style={{ fontSize: '12px', color: '#64748b', marginTop: '6px' }}>கையில் உள்ள (Pending): <strong style={{ color: '#d97706' }}>{s.pendingPcs} Pcs</strong></div>
              <div style={{ fontSize: '12px', color: '#64748b' }}>Pending Amount: <strong>₹ {money(s.pendingAmt)}</strong></div>
              <div style={{ fontSize: '12px', color: '#64748b' }}>Received Amount: <strong style={{ color: '#059669' }}>₹ {money(s.doneAmt)}</strong></div>
              {s.short > 0 && <div style={{ fontSize: '12px', color: '#b91c1c', fontWeight: 'bold' }}>⚠️ குறைவாக வந்தது: {s.short} Pcs</div>}
            </div>
          ))}
        </div>
        </div>
        </Collapsible>
      )}

      <div style={styles.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
          <h4 style={{ margin: 0, color: '#0f172a' }}>Ledger {filterTailor && <span style={{ color: '#7c3aed' }}>— {filterTailor}</span>}</h4>
          <ShareBar doc={{
            title: filterTailor ? `Tailor Statement — ${filterTailor}` : 'Tailor Ledger',
            subtitle: `${periodText}${filterUnit ? ` • ${filterUnit}` : ''}${fStatus ? ` • ${fStatus}` : ''}`,
            headers: ['Date', 'Tailor / Unit', 'Unit', 'Batch', 'Local Name', 'Work', 'Size', 'Pieces', 'Rate', 'Amount ₹', 'Status'],
            rows: shown.map(en => [dateOf(en, xOf(en)) || '-', en.tailor_name, unitOfRow(xOf(en)), en.batch_code, bName(en.batch_code) || '-', xOf(en)?.work || '-', sizeLines(xOf(en)?.sizes).join(', ') || '-', num(en.pieces), num(en.rate_per_pc), money(amt(en)), en.status]),
            footer: [`மொத்தம்: ${st.pcs} Pcs | ₹ ${money(st.amt)}`, `Size வாரி: ${sizeText(shownSizes) || '-'}`, `Pending: ${st.pendPcs} Pcs / ₹ ${money(st.pendAmt)} | Received: ${st.recPcs} Pcs / ₹ ${money(st.recAmt)}`]
          }} />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px', marginBottom: '10px', alignItems: 'end' }}>
          <div><label style={styles.label}>Tailor</label><select aria-label="Filter Tailor" value={filterTailor} onChange={e => setFilterTailor(e.target.value)} style={styles.input}><option value="">-- எல்லோரும் --</option>{baseNames.sort().map(t => <option key={t}>{t}</option>)}</select></div>
          <div><label style={styles.label}>Unit / இடம்</label><select aria-label="Filter Unit" value={filterUnit} onChange={e => setFilterUnit(e.target.value)} style={styles.input}><option value="">-- எல்லா Unit --</option>{unitList.map(u => <option key={u}>{u}</option>)}</select></div>
          <div><label style={styles.label}>From (தேதி)</label><input aria-label="From Date" type="date" value={fFrom} onChange={e => setFFrom(e.target.value)} style={styles.input} /></div>
          <div><label style={styles.label}>To (தேதி)</label><input aria-label="To Date" type="date" value={fTo} onChange={e => setFTo(e.target.value)} style={styles.input} /></div>
          <div><label style={styles.label}>Status</label><select aria-label="Filter Status" value={fStatus} onChange={e => setFStatus(e.target.value as '' | 'Issued' | 'Received')} style={styles.input}><option value="">எல்லாம்</option><option value="Issued">Issued (Pending)</option><option value="Received">Received</option></select></div>
          <div><label style={styles.label}>தேடு (Batch / Local Name)</label><input aria-label="Ledger Search" value={fSearch} onChange={e => setFSearch(e.target.value)} style={styles.input} placeholder="Batch / பெயர்" /></div>
          {anyFilter && <button type="button" style={styles.secondaryBtn} onClick={clearFilters}>✕ Filter நீக்கு</button>}
        </div>
        <div style={{ background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: '8px', padding: '8px 12px', marginBottom: '10px', fontSize: '13px', color: '#334155' }}>
          <b>Size வாரி மொத்தம்:</b> {sizeText(shownSizes) || '-'} &nbsp;|&nbsp; <b>மொத்த Pcs:</b> {st.pcs} &nbsp;|&nbsp; <b>மொத்தத் தொகை:</b> ₹ {money(st.amt)} &nbsp;<span style={{ color: '#64748b' }}>({periodText})</span>
        </div>
        {loading ? <Loading /> : (
          <TableWrap minWidth={980}>
            <thead>
              <tr style={{ background: '#0f172a', color: 'white' }}>
                <th style={styles.thSub}>Date</th>
                <th style={styles.thSub}>Tailor</th>
                <th style={styles.thSub}>Unit / இடம்</th>
                <th style={styles.thSub}>Batch / Local Name</th>
                <th style={styles.thSub}>Work</th>
                <th style={styles.thSub}>Size</th>
                <th style={styles.thSub}>Total Pcs</th>
                <th style={styles.thSub}>Rate</th>
                <th style={styles.thSub}>Amount (₹)</th>
                <th style={styles.thSub}>Status</th>
                <th style={styles.thSub}>Action</th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 ? <EmptyRow cols={11} text="Jobwork பதிவுகள் இல்லை" /> : shown.slice(0, cap).map(en => {
                const x = xOf(en);
                const short = en.status === 'Received' ? Math.max(0, num(en.pieces) - recPcsOf(en, x)) : 0;
                return (
                <tr key={en.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}>{dateOf(en, x) || '-'}{x?.recDate ? <div style={{ fontSize: '11px', color: '#059669' }}>Recd: {x.recDate}</div> : null}</td>
                  <td style={styles.td}><strong>{en.tailor_name}</strong></td>
                  <td style={styles.td}><select aria-label={`Unit ${en.tailor_name} ${en.batch_code}`} value={unitOfRow(x)} onChange={e => setRowUnit(en, e.target.value)} style={{ ...styles.tblInput, width: '92px' }}>{unitList.map(u => <option key={u}>{u}</option>)}</select></td>
                  <td style={styles.td}>{en.batch_code}{bName(en.batch_code) ? <div style={{ fontWeight: 'bold', color: '#6d28d9', fontSize: '14px' }}>{bName(en.batch_code)}</div> : null}</td>
                  <td style={styles.td}>{x?.work || '-'}</td>
                  <td style={styles.td}><Lines m={x?.sizes} /></td>
                  <td style={styles.td}><b>{en.pieces}</b>{en.status === 'Received' && x?.recPcs !== undefined ? <div style={{ fontSize: '11px', color: short ? '#b91c1c' : '#059669' }}>Recd {x.recPcs}{short ? ` (குறைவு ${short})` : ''}</div> : null}</td>
                  <td style={styles.td}>₹ {en.rate_per_pc}</td>
                  <td style={styles.td}>₹ {money(amt(en))}</td>
                  <td style={styles.td}>
                    <span style={{ padding: '3px 10px', borderRadius: '12px', fontSize: '11px', fontWeight: 'bold', background: en.status === 'Received' ? '#dcfce7' : '#fef3c7', color: en.status === 'Received' ? '#15803d' : '#b45309' }}>{en.status}</span>
                  </td>
                  <td style={styles.td}>
                    <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                      {en.status === 'Issued' && recOpen !== String(en.id) && <button type="button" onClick={() => { setRecOpen(String(en.id)); setRecDate(todayStr()); setRecPcs(String(en.pieces)); }} style={{ background: '#059669', color: 'white', border: 'none', padding: '4px 10px', borderRadius: '6px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' }}>✔ Received</button>}
                      {en.status === 'Issued' && recOpen === String(en.id) && (
                        <div style={{ display: 'flex', gap: '4px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <input type="date" value={recDate} onChange={e => setRecDate(e.target.value)} style={{ ...styles.tblInput, width: '130px' }} />
                          <input type="number" min="0" max={en.pieces} step="1" value={recPcs} onChange={e => setRecPcs(e.target.value)} style={{ ...styles.tblInput, width: '70px' }} title="வந்த Pcs" />
                          <button type="button" onClick={() => doReceive(en)} style={{ ...styles.primaryBtn, padding: '4px 8px', fontSize: '11px' }}>✔</button>
                          <button type="button" onClick={() => setRecOpen('')} style={{ ...styles.secondaryBtn, padding: '4px 8px', fontSize: '11px' }}>✕</button>
                        </div>
                      )}
                      {en.status === 'Received' && <button type="button" onClick={() => undoReceive(en)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '11px' }}>Undo</button>}
                      {user ? <RowActions user={user} table="pommys_tailor_ledger" row={en} label={`Tailor ${en.tailor_name} ${en.batch_code}`} fields={['tailor_name', 'batch_code', 'pieces', 'rate_per_pc', 'status']} onDone={load} /> : <button type="button" onClick={() => removeEntry(en)} style={styles.dangerBtn}>🗑️</button>}
                    </div>
                  </td>
                </tr>
              );})}
              <MoreRow cols={11} total={shown.length} cap={cap} onMore={moreRows} />
              {shown.length > 0 && <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td} colSpan={6}>மொத்தம்</td><td style={styles.td}>{st.pcs}</td><td style={styles.td} /><td style={styles.td}>₹ {money(st.amt)}</td><td style={styles.td} colSpan={2} /></tr>}
            </tbody>
          </TableWrap>
        )}
      </div>
      </>}

      {tab === 'salary' && <SalaryTab entries={entries} tx={tx} names={names} tailorNames={tailorNames} modelOf={modelOfBatch} />}
      {tab === 'report' && <>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {([['tailor', '👥 Tailor / Unit / தேதி வாரி'], ['batch', '📒 Batch வாரி சம்பளம்']] as const).map(([k, l]) => (
            <button key={k} type="button" aria-label={`Report view ${k}`} onClick={() => setRepView(k)} style={{ ...styles.secondaryBtn, padding: '6px 12px', fontSize: 12, background: repView === k ? '#7c3aed' : '#f1f5f9', color: repView === k ? 'white' : '#475569' }}>{l}</button>
          ))}
        </div>
        {repView === 'tailor' ? <ReportTab entries={entries} tx={tx} unitList={unitList} /> : <BatchTab entries={entries} tx={tx} names={names} modelOf={modelOfBatch} />}
      </>}
    </div>
  );
}

// ---------------------------------------------------------------- salary by tailor + date range
function SalaryTab({ entries, tx, names, tailorNames, modelOf }: { entries: any[]; tx: TailorStore; names: Record<string, string>; tailorNames: string[]; modelOf: (c: string) => string }) {
  const [who, setWho] = useState('');
  const [unitF, setUnitF] = useState('');
  const [from, setFrom] = useState(() => todayStr().slice(0, 8) + '01');
  const [to, setTo] = useState(todayStr());
  const [advance, setAdvance] = useState('');
  const [deduct, setDeduct] = useState('');
  const unitOfRow = (x?: TailorX) => unitOf(x, tx);
  const unitList = Array.from(new Set([tx.defaultUnit || DEFAULT_UNIT, ...(tx.units || []), ...Object.values(tx.rows).map(r => r.unit || '').filter(Boolean)])).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  // salary is only for RECEIVED entries; the date is the Received date (old entries: the entry date)
  const rows = entries.filter(e => e.status === 'Received' && (!who || e.tailor_name === who)).map(e => {
    const x = tx.rows[String(e.id)];
    const d = x?.recDate || dateOf(e, x);
    const p = recPcsOf(e, x);
    // size split is shown only when it matches the pieces actually received (a short receipt has no reliable split)
    const m = x?.recSizes || x?.sizes;
    return { e, x, d, p, amount: r2(p * num(e.rate_per_pc)), sizes: m && sumSizes(m) === p ? m : undefined };
  }).filter(r => (!unitF || unitOfRow(r.x) === unitF) && (!from || !r.d || r.d >= from) && (!to || !r.d || r.d <= to))
    .sort((a, b) => a.e.tailor_name.localeCompare(b.e.tailor_name) || String(a.d).localeCompare(String(b.d)));
  const totalPcs = rows.reduce((a, r) => a + r.p, 0);
  const total = rows.reduce((a, r) => a + r.amount, 0);
  // Advance / deduction belong to ONE tailor – they are ignored when "all tailors" is shown
  const adv = who ? num(advance) : 0;
  const ded = who ? num(deduct) : 0;
  const net = total - adv - ded;
  const sizeSum = sizeTotals(rows.map(r => ({ pcs: r.p, sizes: r.sizes })));
  const byWork = workList(tx).map(w => ({ w, pcs: rows.filter(r => (r.x?.work || 'Full') === w).reduce((a, r) => a + r.p, 0), amt: rows.filter(r => (r.x?.work || 'Full') === w).reduce((a, r) => a + r.amount, 0) })).filter(r => r.pcs > 0);
  const perTailor = Array.from(new Set(rows.map(r => r.e.tailor_name as string))).map(n => ({ n, pcs: rows.filter(r => r.e.tailor_name === n).reduce((a, r) => a + r.p, 0), amt: rows.filter(r => r.e.tailor_name === n).reduce((a, r) => a + r.amount, 0) }));
  const nm = (c: string) => nameFor(names, c);
  const doc = {
    title: `Tailor சம்பளம் — ${who || 'எல்லோரும்'}`, subtitle: `${from || '…'} முதல் ${to || '…'} (Received மட்டும்)${unitF ? ` • ${unitF}` : ''}`,
    headers: ['தேதி', 'Tailor', 'Unit', 'Batch', 'Local Name', 'Model', 'Work', 'Size', 'Pcs', 'Rate', 'தொகை ₹'],
    rows: rows.map(r => [r.d || '-', r.e.tailor_name, unitOfRow(r.x), r.e.batch_code, nm(r.e.batch_code) || '-', modelOf(r.e.batch_code) || '-', r.x?.work || '-', sizeLines(r.sizes).join(', ') || '-', r.p, num(r.e.rate_per_pc), money(r.amount)]),
    footer: [`மொத்தம்: ${totalPcs} Pcs | ₹ ${money(total)}`, `Size வாரி: ${sizeText(sizeSum) || '-'}`, ...(!who ? perTailor.map(t => `${t.n}: ${t.pcs} Pcs | ₹ ${money(t.amt)}`) : []), ...(adv ? [`Advance: − ₹ ${money(adv)}`] : []), ...(ded ? [`பிடித்தம்: − ₹ ${money(ded)}`] : []), ...(who ? [`நிகரச் சம்பளம்: ₹ ${money(net)}`] : [])]
  };
  const body: any[] = [];
  rows.forEach((r, i) => {
    body.push(
      <tr key={r.e.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
        <td style={styles.td}>{r.d || '-'}</td><td style={styles.td}><b>{r.e.tailor_name}</b></td><td style={styles.td}>{unitOfRow(r.x)}</td>
        <td style={styles.td}>{r.e.batch_code}{nm(r.e.batch_code) ? <div style={{ fontWeight: 'bold', color: '#6d28d9', fontSize: '14px' }}>{nm(r.e.batch_code)}</div> : null}</td>
        <td style={styles.td}>{modelOf(r.e.batch_code) || '-'}</td><td style={styles.td}>{r.x?.work || '-'}</td>
        <td style={styles.td}><Lines m={r.sizes} /></td>
        <td style={styles.td}><b>{r.p}</b></td><td style={styles.td}>₹ {r.e.rate_per_pc}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>₹ {money(r.amount)}</td>
      </tr>
    );
    const last = i === rows.length - 1 || rows[i + 1].e.tailor_name !== r.e.tailor_name;
    if (!who && last) {
      const t = perTailor.find(x => x.n === r.e.tailor_name);
      if (t) body.push(<tr key={'sub' + r.e.tailor_name} style={{ background: '#f5f3ff', fontWeight: 'bold' }}><td style={styles.td} colSpan={7}>{t.n} — உட்கூட்டுத்தொகை</td><td style={styles.td}>{t.pcs}</td><td style={styles.td} /><td style={styles.td}>₹ {money(t.amt)}</td></tr>);
    }
  });
  return (
    <div style={styles.card}>
      <h4 style={{ margin: '0 0 12px 0', color: '#0f172a' }}>💰 Tailor சம்பளம் — தேதி வாரி (Received ஆனவை மட்டும்)</h4>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px', marginBottom: '12px' }}>
        <div><label style={styles.label}>Tailor</label><select aria-label="Salary Tailor" value={who} onChange={e => setWho(e.target.value)} style={styles.input}><option value="">-- எல்லோரும் --</option>{tailorNames.slice().sort().map(t => <option key={t}>{t}</option>)}</select></div>
        <div><label style={styles.label}>Unit / இடம்</label><select aria-label="Salary Unit" value={unitF} onChange={e => setUnitF(e.target.value)} style={styles.input}><option value="">-- எல்லா Unit --</option>{unitList.map(u => <option key={u}>{u}</option>)}</select></div>
        <div><label style={styles.label}>Start Date</label><input type="date" value={from} onChange={e => setFrom(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>End Date</label><input type="date" value={to} onChange={e => setTo(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>Advance ₹ (கழிக்க)</label><input type="number" min="0" step="any" value={advance} onChange={e => setAdvance(e.target.value)} disabled={!who} title={who ? '' : 'ஒரு Tailor-ஐத் தேர்வு செய்தால் மட்டும்'} style={styles.input} /></div>
        <div><label style={styles.label}>பிடித்தம் ₹</label><input type="number" min="0" step="any" value={deduct} onChange={e => setDeduct(e.target.value)} disabled={!who} title={who ? '' : 'ஒரு Tailor-ஐத் தேர்வு செய்தால் மட்டும்'} style={styles.input} /></div>
      </div>
      {!who && <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px' }}>Advance / பிடித்தம் கழிக்க மேலே ஒரு Tailor-ஐத் தேர்வு செய்யவும் (எல்லோரும் தேர்ந்தால் ஒவ்வொருவரின் உட்கூட்டுத்தொகை மட்டும் காட்டப்படும்).</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '8px' }}><ShareBar doc={doc} /></div>
      <TableWrap minWidth={940}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['தேதி', 'Tailor', 'Unit', 'Batch / Local Name', 'Model', 'Work', 'Size', 'Pcs', 'Rate', 'தொகை ₹'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 ? <EmptyRow cols={10} text="இந்தக் காலத்தில் Received பதிவுகள் இல்லை" /> : body}
          {rows.length > 0 && <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td} colSpan={7}>மொத்தம்</td><td style={styles.td}>{totalPcs}</td><td style={styles.td} /><td style={styles.td}>₹ {money(total)}</td></tr>}
        </tbody>
      </TableWrap>
      <div style={{ marginTop: '12px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '12px', display: 'flex', gap: '18px', flexWrap: 'wrap', fontSize: '14px' }}>
        {byWork.map(b => <div key={b.w}>{b.w}: <b>{b.pcs} Pcs / ₹ {money(b.amt)}</b></div>)}
        <div>Size வாரி: <b>{sizeText(sizeSum) || '-'}</b></div>
        <div>மொத்தம்: <b>{totalPcs} Pcs / ₹ {money(total)}</b></div>
        {(adv > 0 || ded > 0) && <div>Advance + பிடித்தம்: <b>− ₹ {money(adv + ded)}</b></div>}
        {who && <div style={{ color: '#047857', fontSize: '16px' }}>நிகரச் சம்பளம்: <b>₹ {money(net)}</b></div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- production units: name, owner / contact, address, mobile, GSTIN
type UnitDraft = { name: string; contact: string; address: string; place: string; phone: string; gst: string };
const draftOf = (name: string, i?: UnitInfo): UnitDraft => ({ name, contact: i?.contact || '', address: i?.address || '', place: i?.place || '', phone: i?.phone || '', gst: i?.gst || '' });
const infoOf = (d: UnitDraft): UnitInfo => ({ place: d.place.trim(), contact: d.contact.trim(), address: d.address.trim(), phone: d.phone.trim(), gst: d.gst.trim().toUpperCase() });

function UnitForm({ init, title, existing, onSave, onCancel }: { init: UnitDraft; title: string; existing: string[]; onSave: (d: UnitDraft) => Promise<void>; onCancel: () => void }) {
  const [d, setD] = useState<UnitDraft>(init);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof UnitDraft, v: string) => setD(x => ({ ...x, [k]: v }));
  const submit = once('TailorModule.tsx:submit:550', async () => {
    const nn = d.name.trim();
    if (!nn) return notify('Unit பெயர் உள்ளிடவும்.', 'err');
    if (nn !== init.name && existing.includes(nn)) return notify(`"${nn}" ஏற்கனவே உள்ளது.`, 'err');
    if (d.phone.trim() && !/^[0-9+\-\s]{7,15}$/.test(d.phone.trim())) return notify('Mobile எண் தவறு.', 'err');
    if (d.gst.trim() && !/^\d{2}[A-Za-z]{5}\d{4}[A-Za-z][A-Za-z\d]Z[A-Za-z\d]$/.test(d.gst.trim())) return notify('GST எண் தவறு (15 எழுத்து).', 'err');
    setBusy(true);
    try { await onSave({ ...d, name: nn }); } catch (err: any) { notify('Unit சேமிக்க முடியவில்லை: ' + errMsg(err), 'err'); } finally { setBusy(false); }
  });
  const f = (label: string, k: keyof UnitDraft, ph = '', wide = false) => (
    <div style={wide ? { gridColumn: '1 / -1' } : undefined}><label style={styles.label}>{label}</label><input aria-label={`Unit ${label}`} value={d[k]} placeholder={ph} onChange={e => set(k, k === 'gst' ? e.target.value.toUpperCase() : e.target.value)} style={styles.input} /></div>
  );
  return (
    <div style={{ border: '2px solid #bfdbfe', background: '#f8fbff', borderRadius: 10, padding: 12, marginBottom: 12 }}>
      <b>{title}</b>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginTop: 8 }}>
        {f('Unit பெயர் *', 'name', 'எ.கா. Unit 2 / Murugan Jobwork')}
        {f('உரிமையாளர் / தொடர்பு நபர்', 'contact')}
        {f('Mobile', 'phone')}
        {f('GSTIN', 'gst')}
        {f('ஊர் / இடம்', 'place', 'ஊர் / இடம்')}
        {f('Job-work முகவரி', 'address', 'கதவு எண், தெரு, ஊர், Pincode', true)}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button type="button" aria-label="Save Unit" disabled={busy} onClick={submit} style={{ ...styles.successBtn, padding: '8px 16px' }}>{busy ? 'Saving...' : '💾 சேமி'}</button>
        <button type="button" style={styles.secondaryBtn} onClick={onCancel}>ரத்து</button>
      </div>
    </div>
  );
}

function UnitsPanel({ tx, entries, unitList, onDone }: { tx: TailorStore; entries: any[]; unitList: string[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null); // unit name being edited
  const [adding, setAdding] = useState(false);
  const defName = tx.defaultUnit || DEFAULT_UNIT;
  const rowsOf = (u: string) => entries.filter(e => unitOf(tx.rows[String(e.id)], tx) === u);
  const saveEdit = async (u: string, d: UnitDraft) => {
    const nn = d.name.trim();
    if (nn !== u && !window.confirm(`"${u}" → "${nn}" என்று பெயர் மாற்றினால் அதன் ${rowsOf(u).length} பதிவுகளிலும் புதிய பெயர் வரும். தொடரவா?`)) return;
    if (nn !== u) await renameUnit(u, nn);
    await saveUnitInfo(nn, infoOf(d));
    setEditing(null); notify(`✅ Unit "${nn}" சேமிக்கப்பட்டது.`); onDone();
  };
  const saveNew = async (d: UnitDraft) => { await saveUnitInfo(d.name, infoOf(d)); setAdding(false); notify(`✅ புதிய Unit "${d.name}" சேர்க்கப்பட்டது.`); onDone(); };
  const del = async (u: string) => {
    if (!window.confirm(`Unit "${u}" -ஐ நீக்கவா? (இதில் பதிவுகள் எதுவும் இல்லை)`)) return;
    try { await removeUnit(u); notify(`🗑️ Unit "${u}" நீக்கப்பட்டது.`); onDone(); } catch (err: any) { notify('Unit நீக்க முடியவில்லை: ' + errMsg(err), 'err'); }
  };
  return (
    <div style={styles.card}>
      <button type="button" onClick={() => setOpen(o => !o)} style={{ ...styles.secondaryBtn, fontWeight: 'bold' }}>🏭 Production Units — பெயர் / இடம் ({unitList.length}) {open ? '▲' : '▼'}</button>
      {open && (
        <div style={{ marginTop: '12px' }}>
          <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px' }}>ஒவ்வொரு Production Unit / Jobwork-க்கும் பெயர், தொடர்பு நபர், Mobile, GSTIN, முகவரி வைக்கலாம். பெயரை மாற்றினால் பழைய பதிவுகளிலும் புதிய பெயர் வரும்.</div>
          {adding && <UnitForm title="➕ புதிய Unit / Jobwork" existing={unitList} init={draftOf('', undefined)} onSave={saveNew} onCancel={() => setAdding(false)} />}
          {editing && <UnitForm key={editing} title={`✏️ Unit திருத்து — ${editing}`} existing={unitList} init={draftOf(editing, tx.unitInfo?.[editing])} onSave={d => saveEdit(editing, d)} onCancel={() => setEditing(null)} />}
          <TableWrap minWidth={760}>
            <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Unit பெயர்', 'தொடர்பு நபர்', 'Mobile', 'GSTIN', 'முகவரி / இடம்', 'பதிவுகள்', 'Pending Pcs', 'Action'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>
              {unitList.map(u => {
                const rs = rowsOf(u); const i = tx.unitInfo?.[u];
                const pend = rs.filter(e => e.status === 'Issued').reduce((a, e) => a + num(e.pieces), 0);
                return (
                  <tr key={u} style={{ borderBottom: '1px solid #e2e8f0' }}>
                    <td style={styles.td}><b>{u}</b>{u === defName && <div style={{ fontSize: '10px', color: '#64748b' }}>(பழைய பதிவுகளின் Unit)</div>}</td>
                    <td style={styles.td}>{i?.contact || '-'}</td><td style={styles.td}>{i?.phone || '-'}</td><td style={styles.td}>{i?.gst || '-'}</td>
                    <td style={styles.td}>{[i?.address, i?.place].filter(Boolean).join(', ') || '-'}</td>
                    <td style={styles.td}>{rs.length}</td><td style={styles.td}>{pend}</td>
                    <td style={styles.td}>
                      <div style={{ display: 'flex', gap: '5px' }}>
                        <button type="button" aria-label={`Edit unit ${u}`} onClick={() => { setAdding(false); setEditing(u); }} style={{ ...styles.primaryBtn, padding: '4px 10px', fontSize: '11px' }}>✏️ Edit</button>
                        {rs.length === 0 && u !== defName && <button type="button" aria-label={`Delete unit ${u}`} onClick={() => del(u)} style={styles.dangerBtn}>🗑️</button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </TableWrap>
          {!adding && <button type="button" onClick={() => { setEditing(null); setAdding(true); }} style={{ ...styles.primaryBtn, marginTop: 10 }}>➕ புதிய Unit சேர்</button>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- total report: tailor / unit / date wise
function ReportTab({ entries, tx, unitList }: { entries: any[]; tx: TailorStore; unitList: string[] }) {
  type RV = 'tailor' | 'unit' | 'date' | 'matrix' | 'work';
  const [view, setView] = useState<RV>('tailor');
  const [from, setFrom] = useState(() => todayStr().slice(0, 8) + '01');
  const [to, setTo] = useState(todayStr());
  const [unitF, setUnitF] = useState('');
  const [workF, setWorkF] = useState('');
  const [measure, setMeasure] = useState<'issued' | 'received' | 'amount'>('received');
  const inR = (d: string) => (!from || !d || d >= from) && (!to || !d || d <= to);
  const mk = (e: any, kind: 'issue' | 'recv') => {
    const x = tx.rows[String(e.id)];
    const pcs = kind === 'issue' ? num(e.pieces) : recPcsOf(e, x);
    const m = kind === 'issue' ? x?.sizes : (x?.recSizes || x?.sizes);
    return { w: x?.work || 'Full', t: String(e.tailor_name), u: unitOf(x, tx), d: kind === 'issue' ? dateOf(e, x) : (x?.recDate || dateOf(e, x)), pcs, amt: r2(pcs * num(e.rate_per_pc)), sizes: m && sumSizes(m) === pcs ? m : undefined };
  };
  const okW = (r: { w: string; u: string }) => (!unitF || r.u === unitF) && (!workF || r.w === workF);
  const issue = entries.map(e => mk(e, 'issue')).filter(r => okW(r) && inR(r.d));
  const recv = entries.filter(e => e.status === 'Received').map(e => mk(e, 'recv')).filter(r => okW(r) && inR(r.d));
  // still with the tailor (status Issued) up to the end date
  const pend = entries.filter(e => e.status === 'Issued').map(e => mk(e, 'issue')).filter(r => okW(r) && (!to || !r.d || r.d <= to));
  const sum = (a: { pcs: number; amt: number }[]) => ({ pcs: a.reduce((s, r) => s + r.pcs, 0), amt: a.reduce((s, r) => s + r.amt, 0) });
  const agg = (keyOf: (r: { t: string; u: string }) => string) => {
    const keys = Array.from(new Set([...issue, ...recv, ...pend].map(keyOf))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return keys.map(k => ({
      k, i: sum(issue.filter(r => keyOf(r) === k)), r: sum(recv.filter(r => keyOf(r) === k)), p: sum(pend.filter(r => keyOf(r) === k)),
      units: Array.from(new Set(issue.filter(r => keyOf(r) === k).map(r => r.u))).join(', '),
      tailors: new Set([...issue, ...recv, ...pend].filter(r => keyOf(r) === k).map(r => r.t)).size,
      sizes: sizeTotals(issue.filter(r => keyOf(r) === k).map(r => ({ pcs: r.pcs, sizes: r.sizes })))
    }));
  };
  const tot = { i: sum(issue), r: sum(recv), p: sum(pend) };
  const period = `${from ? fmtDate(from) : '…'} முதல் ${to ? fmtDate(to) : '…'}${unitF ? ` • ${unitF}` : ''}${workF ? ` • ${workF}` : ''}`;
  const heads = ['Issued Pcs', 'Issued ₹', 'Received Pcs', 'Received ₹', 'Pending Pcs', 'Pending ₹'];
  const nums = (x: { i: any; r: any; p: any }) => [x.i.pcs, money(x.i.amt), x.r.pcs, money(x.r.amt), x.p.pcs, money(x.p.amt)];
  let head: string[] = []; let rows: (string | number)[][] = []; let foot: (string | number)[] = [];
  if (view === 'tailor' || view === 'unit') {
    const list = agg(view === 'tailor' ? r => r.t : r => r.u);
    if (view === 'tailor') { head = ['Tailor', 'Unit', ...heads, 'Size வாரி (Issued)']; rows = list.map(x => [x.k, x.units || '-', ...nums(x), sizeText(x.sizes) || '-']); foot = ['மொத்தம்', '', ...nums(tot), sizeText(sizeTotals(issue.map(r => ({ pcs: r.pcs, sizes: r.sizes })))) || '-']; }
    else { head = ['Unit', 'இடம்', 'Tailors', ...heads]; rows = list.map(x => [x.k, tx.unitInfo?.[x.k]?.place || '-', x.tailors, ...nums(x)]); foot = ['மொத்தம்', '', new Set([...issue, ...recv, ...pend].map(r => r.t)).size, ...nums(tot)]; }
  } else if (view === 'date') {
    const dates = Array.from(new Set([...issue, ...recv].map(r => r.d))).sort();
    head = ['தேதி', 'Tailors', 'Issued Pcs', 'Issued ₹', 'Received Pcs', 'Received ₹'];
    rows = dates.map(d => {
      const i = issue.filter(r => r.d === d), r = recv.filter(x => x.d === d);
      return [d ? fmtDate(d) : '-', Array.from(new Set([...i, ...r].map(x => x.t))).sort().join(', '), sum(i).pcs, money(sum(i).amt), sum(r).pcs, money(sum(r).amt)];
    });
    foot = ['மொத்தம்', '', tot.i.pcs, money(tot.i.amt), tot.r.pcs, money(tot.r.amt)];
  }
  // work wise: every Work (1st / 2nd / Full / …) as its own block with its own total
  const workNames = workList(tx).filter(w => [...issue, ...recv, ...pend].some(r => r.w === w));
  const workBlocks = workNames.map(w => {
    const iw = issue.filter(r => r.w === w), rw = recv.filter(r => r.w === w), pw = pend.filter(r => r.w === w);
    const tl = Array.from(new Set([...iw, ...rw, ...pw].map(r => r.t))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const lines = tl.map(t => { const o = { i: sum(iw.filter(r => r.t === t)), r: sum(rw.filter(r => r.t === t)), p: sum(pw.filter(r => r.t === t)) }; return { t, u: Array.from(new Set(iw.filter(r => r.t === t).map(r => r.u))).join(', ') || '-', ...o }; });
    return { w, lines, tot: { i: sum(iw), r: sum(rw), p: sum(pw) } };
  });
  if (view === 'work') {
    head = ['Work', 'Tailor', 'Unit', ...heads];
    rows = workBlocks.flatMap(b => [...b.lines.map(l => [b.w, l.t, l.u, ...nums(l)]), [`${b.w} — மொத்தம்`, '', '', ...nums(b.tot)]]);
    foot = ['மொத்தம் (எல்லா Work)', '', '', ...nums(tot)];
  }
  // tailor x date matrix
  const src = measure === 'issued' ? issue : recv;
  const mDates = Array.from(new Set(src.map(r => r.d))).sort();
  const mTailors = Array.from(new Set(src.map(r => r.t))).sort();
  const cellV = (t: string, d: string) => { const a = src.filter(r => r.t === t && r.d === d); return measure === 'amount' ? sum(a).amt : sum(a).pcs; };
  const fmtV = (v: number) => (measure === 'amount' ? (v ? money(v) : '') : (v ? String(v) : ''));
  if (view === 'matrix') {
    head = ['Tailor', ...mDates.map(d => (d ? fmtDate(d) : '-')), 'மொத்தம்'];
    rows = mTailors.map(t => [t, ...mDates.map(d => fmtV(cellV(t, d))), fmtV(mDates.reduce((a, d) => a + cellV(t, d), 0))]);
    foot = ['மொத்தம்', ...mDates.map(d => fmtV(mTailors.reduce((a, t) => a + cellV(t, d), 0))), fmtV(mTailors.reduce((a, t) => a + mDates.reduce((b, d) => b + cellV(t, d), 0), 0))];
  }
  const titles: Record<RV, string> = { tailor: 'Tailor வாரி Total Report', unit: 'Unit வாரி Total Report', date: 'தேதி வாரி Total Report', work: 'Work வாரி Report (1st / 2nd / Full)', matrix: `Tailor × தேதி (${measure === 'issued' ? 'Issued Pcs' : measure === 'received' ? 'Received Pcs' : 'Received ₹'})` };
  const doc = { title: titles[view], subtitle: period, headers: head, rows, footer: [`மொத்தம்: Issued ${tot.i.pcs} Pcs / ₹ ${money(tot.i.amt)} | Received ${tot.r.pcs} Pcs / ₹ ${money(tot.r.amt)} | Pending ${tot.p.pcs} Pcs / ₹ ${money(tot.p.amt)}`] };
  const vb = (k: RV, label: string) => <button type="button" onClick={() => setView(k)} style={{ ...styles.secondaryBtn, background: view === k ? '#1e293b' : '#e2e8f0', color: view === k ? 'white' : '#475569' }}>{label}</button>;
  return (
    <div style={styles.card}>
      <h4 style={{ margin: '0 0 12px 0', color: '#0f172a' }}>📊 Tailor Total Report</h4>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' }}>
        {vb('tailor', '👤 Tailor வாரி')}{vb('unit', '🏭 Unit வாரி')}{vb('date', '📅 தேதி வாரி')}{vb('work', '🧵 Work வாரி (1st / 2nd / Full)')}{vb('matrix', '🔲 Tailor × தேதி')}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px', marginBottom: '12px' }}>
        <div><label style={styles.label}>From (தேதி)</label><input aria-label="Report From" type="date" value={from} onChange={e => setFrom(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>To (தேதி)</label><input aria-label="Report To" type="date" value={to} onChange={e => setTo(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>Unit / இடம்</label><select aria-label="Report Unit" value={unitF} onChange={e => setUnitF(e.target.value)} style={styles.input}><option value="">-- எல்லா Unit --</option>{unitList.map(u => <option key={u}>{u}</option>)}</select></div>
        <div><label style={styles.label}>Work</label><select aria-label="Report Work" value={workF} onChange={e => setWorkF(e.target.value)} style={styles.input}><option value="">-- எல்லா Work --</option>{workList(tx).map(w => <option key={w}>{w}</option>)}</select></div>
        {view === 'matrix' && <div><label style={styles.label}>காட்டு</label><select aria-label="Report Measure" value={measure} onChange={e => setMeasure(e.target.value as 'issued' | 'received' | 'amount')} style={styles.input}><option value="received">Received Pcs</option><option value="issued">Issued Pcs</option><option value="amount">Received ₹</option></select></div>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '10px', marginBottom: '12px' }}>
        <div style={{ background: '#eff6ff', borderRadius: 8, padding: '10px 12px' }}><div style={{ fontSize: 12, color: '#64748b' }}>Issued</div><b style={{ fontSize: 18, color: '#0369a1' }}>{tot.i.pcs} Pcs</b><div style={{ fontSize: 12 }}>₹ {money(tot.i.amt)}</div></div>
        <div style={{ background: '#f0fdf4', borderRadius: 8, padding: '10px 12px' }}><div style={{ fontSize: 12, color: '#64748b' }}>Received</div><b style={{ fontSize: 18, color: '#059669' }}>{tot.r.pcs} Pcs</b><div style={{ fontSize: 12 }}>₹ {money(tot.r.amt)}</div></div>
        <div style={{ background: '#fffbeb', borderRadius: 8, padding: '10px 12px' }}><div style={{ fontSize: 12, color: '#64748b' }}>Pending (கையில்)</div><b style={{ fontSize: 18, color: '#d97706' }}>{tot.p.pcs} Pcs</b><div style={{ fontSize: 12 }}>₹ {money(tot.p.amt)}</div></div>
      </div>
      <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px' }}>Issued = கொடுத்த தேதி • Received = வந்த தேதி (சம்பளம் இதன்படி) • Pending = இன்னும் Tailor கையில் உள்ளவை ({to ? `${fmtDate(to)} வரை` : 'இன்று வரை'}).</div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '8px' }}><ShareBar doc={doc} /></div>
      {view === 'work' ? (
        workBlocks.length === 0 ? <div style={{ padding: 16, color: '#64748b' }}>இந்தக் காலத்தில் பதிவுகள் இல்லை</div> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {workBlocks.map(b => (
              <div key={b.w} aria-label={`Work block ${b.w}`} style={{ border: '1px solid #e2e8f0', borderRadius: 8, overflow: 'hidden' }}>
                <div style={{ background: '#ede9fe', padding: '8px 12px', fontWeight: 'bold', color: '#5b21b6' }}>🧵 {b.w} — Issued {b.tot.i.pcs} Pcs | Received {b.tot.r.pcs} Pcs | Pending {b.tot.p.pcs} Pcs</div>
                <TableWrap minWidth={760}>
                  <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Tailor', 'Unit', ...heads].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
                  <tbody>
                    {b.lines.map(l => <tr key={l.t} style={{ borderBottom: '1px solid #e2e8f0' }}>{[l.t, l.u, ...nums(l)].map((c, j) => <td key={j} style={{ ...styles.td, fontWeight: j === 0 ? 'bold' : undefined }}>{c as any}</td>)}</tr>)}
                    <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}>{[`${b.w} மொத்தம்`, '', ...nums(b.tot)].map((c, j) => <td key={j} style={styles.td}>{c as any}</td>)}</tr>
                  </tbody>
                </TableWrap>
              </div>
            ))}
            <div style={{ background: '#0f172a', color: 'white', borderRadius: 8, padding: '10px 12px', fontWeight: 'bold' }}>எல்லா Work மொத்தம்: Issued {tot.i.pcs} Pcs / ₹ {money(tot.i.amt)} | Received {tot.r.pcs} Pcs / ₹ {money(tot.r.amt)} | Pending {tot.p.pcs} Pcs / ₹ {money(tot.p.amt)}</div>
          </div>
        )
      ) : <TableWrap minWidth={view === 'matrix' ? Math.max(700, 140 + mDates.length * 80) : 900}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{head.map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 ? <EmptyRow cols={Math.max(head.length, 1)} text="இந்தக் காலத்தில் பதிவுகள் இல்லை" /> : rows.map((r, i) => (
            <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>{r.map((c, j) => <td key={j} style={{ ...styles.td, fontWeight: j === 0 ? 'bold' : undefined }}>{c as any}</td>)}</tr>
          ))}
          {rows.length > 0 && <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}>{foot.map((c, j) => <td key={j} style={styles.td}>{c as any}</td>)}</tr>}
        </tbody>
      </TableWrap>}
    </div>
  );
}

// ---------------------------------------------------------------- salary ledger by batch code
function BatchTab({ entries, tx, names, modelOf }: { entries: any[]; tx: TailorStore; names: Record<string, string>; modelOf: (c: string) => string }) {
  const [q, setQ] = useState('');
  const codes = Array.from(new Set(entries.map(e => baseCode(e.batch_code)))).sort();
  const nm = (c: string) => nameFor(names, c);
  const label = (c: string) => `${c}${nm(c) ? ` (${nm(c)})` : ''}`;
  const match = (c: string) => !q.trim() || label(c).toLowerCase().includes(q.trim().toLowerCase());
  const [sel, setSel] = useState('');
  const list = codes.filter(match);
  const cur = sel && codes.includes(sel) ? sel : '';
  const rows = entries.filter(e => baseCode(e.batch_code) === cur).sort((a, b) => num(a.id) - num(b.id));
  const issued = rows.reduce((a, e) => a + num(e.pieces), 0);
  const got = rows.filter(e => e.status === 'Received').reduce((a, e) => a + recPcsOf(e, tx.rows[String(e.id)]), 0);
  const wages = r2(rows.reduce((a, e) => a + r2((e.status === 'Received' ? recPcsOf(e, tx.rows[String(e.id)]) : 0) * num(e.rate_per_pc)), 0));
  const pending = r2(rows.filter(e => e.status === 'Issued').reduce((a, e) => a + r2(num(e.pieces) * num(e.rate_per_pc)), 0));
  // each Work (1st / 2nd / Full / …) as its own group with its own total
  const wk = (e: any) => tx.rows[String(e.id)]?.work || 'Full';
  const wOrder = workList(tx);
  const wNames = Array.from(new Set(rows.map(wk))).sort((a, b) => (wOrder.indexOf(a) < 0 ? 99 : wOrder.indexOf(a)) - (wOrder.indexOf(b) < 0 ? 99 : wOrder.indexOf(b)));
  const groups = wNames.map(w => {
    const rs = rows.filter(e => wk(e) === w);
    const iss = rs.reduce((a, e) => a + num(e.pieces), 0);
    const rec = rs.filter(e => e.status === 'Received').reduce((a, e) => a + recPcsOf(e, tx.rows[String(e.id)]), 0);
    const amt = r2(rs.reduce((a, e) => a + r2((e.status === 'Received' ? recPcsOf(e, tx.rows[String(e.id)]) : 0) * num(e.rate_per_pc)), 0));
    const pend = r2(rs.filter(e => e.status === 'Issued').reduce((a, e) => a + r2(num(e.pieces) * num(e.rate_per_pc)), 0));
    return { w, rs, iss, rec, amt, pend };
  });
  const doc = {
    title: `Batch சம்பளம் — ${cur ? label(cur) : ''}`, headers: ['தேதி', 'Tailor', 'Batch', 'Work', 'Size', 'Issued', 'Received', 'Rate', 'தொகை ₹', 'Status'],
    rows: groups.flatMap(g => [...g.rs.map(e => { const x = tx.rows[String(e.id)]; return [dateOf(e, x) || '-', e.tailor_name, e.batch_code, x?.work || '-', sizeLines(x?.sizes).join(', ') || '-', num(e.pieces), e.status === 'Received' ? recPcsOf(e, x) : 0, num(e.rate_per_pc), money((e.status === 'Received' ? recPcsOf(e, x) : 0) * num(e.rate_per_pc)), e.status]; }), [`${g.w} — மொத்தம்`, '', '', '', '', g.iss, g.rec, '', money(g.amt), '']]),
    footer: [`Issued ${issued} | Received ${got} | குறைவு ${Math.max(0, issued - got - rows.filter(e => e.status === 'Issued').reduce((a, e) => a + num(e.pieces), 0))}`, `கொடுத்த சம்பளம் (Received): ₹ ${money(wages)}`, `பாக்கி (Issued): ₹ ${money(pending)}`]
  };
  return (
    <div style={styles.card}>
      <h4 style={{ margin: '0 0 12px 0', color: '#0f172a' }}>📒 Batch Code வாரி சம்பள Ledger</h4>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px', marginBottom: '12px' }}>
        <div><label style={styles.label}>தேடு (Batch / Local Name)</label><input value={q} onChange={e => setQ(e.target.value)} style={styles.input} placeholder="Batch அல்லது Local Name" /></div>
        <div><label style={styles.label}>Batch ({list.length})</label>
          <select value={cur} onChange={e => setSel(e.target.value)} style={styles.input}><option value="">-- Batch தேர்வு --</option>{list.map(c => <option key={c} value={c}>{label(c)}{modelOf(c) ? ` | ${modelOf(c)}` : ''}</option>)}</select></div>
      </div>
      {!cur ? <div style={{ color: '#64748b', fontSize: '13px' }}>Batch-ஐத் தேர்வு செய்தால் அந்த Batch-ஐ யார் எவ்வளவு தைத்தார்கள், என்ன சம்பளம் என்று தெரியும் (-P Child Batch-களும் சேரும்).</div> : <>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
          <div style={{ fontSize: '16px' }}><b>{cur}</b> {nm(cur) && <b style={{ color: '#6d28d9' }}>— {nm(cur)}</b>}</div>
          <ShareBar doc={doc} />
        </div>
        <TableWrap minWidth={860}>
          <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['தேதி', 'Tailor', 'Batch', 'Work', 'Size', 'Issued', 'Received', 'Rate', 'தொகை ₹', 'Status'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>
            {groups.flatMap(g => [
              <tr key={'h' + g.w} style={{ background: '#ede9fe' }}><td style={{ ...styles.td, fontWeight: 'bold', color: '#5b21b6' }} colSpan={10}>🧵 {g.w}</td></tr>,
              ...g.rs.map(e => { const x = tx.rows[String(e.id)]; const rp = e.status === 'Received' ? recPcsOf(e, x) : 0; return (
                <tr key={e.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}>{dateOf(e, x) || '-'}</td><td style={styles.td}><b>{e.tailor_name}</b></td><td style={styles.td}>{e.batch_code}</td><td style={styles.td}>{x?.work || '-'}</td>
                  <td style={styles.td}><Lines m={x?.sizes} /></td><td style={styles.td}>{e.pieces}</td><td style={styles.td}>{e.status === 'Received' ? rp : '-'}</td>
                  <td style={styles.td}>₹ {e.rate_per_pc}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>₹ {money(r2(rp * num(e.rate_per_pc)))}</td><td style={styles.td}>{e.status}</td>
                </tr>); }),
              <tr key={'t' + g.w} aria-label={`Work total ${g.w}`} style={{ background: '#f5f3ff', fontWeight: 'bold' }}><td style={styles.td} colSpan={5}>{g.w} — மொத்தம்</td><td style={styles.td}>{g.iss}</td><td style={styles.td}>{g.rec}</td><td style={styles.td} /><td style={styles.td}>₹ {money(g.amt)}</td><td style={styles.td}>பாக்கி ₹ {money(g.pend)}</td></tr>
            ])}
            <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td} colSpan={5}>எல்லா Work மொத்தம்</td><td style={styles.td}>{issued}</td><td style={styles.td}>{got}</td><td style={styles.td} /><td style={styles.td}>₹ {money(wages)}</td><td style={styles.td} /></tr>
          </tbody>
        </TableWrap>
        <div style={{ marginTop: '10px', fontSize: '14px', display: 'flex', gap: '18px', flexWrap: 'wrap' }}>
          <div>கொடுத்த சம்பளம் (Received): <b>₹ {money(wages)}</b></div>
          <div>பாக்கி (Issued): <b>₹ {money(pending)}</b></div>
          {got > 0 && <div>ஒரு Pc-க்கு சராசரி: <b>₹ {money(wages / got)}</b></div>}
        </div>
      </>}
    </div>
  );
}
