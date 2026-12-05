import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { once } from '../lib/once';
import { supabase, fetchAll, errMsg } from '../lib/supabase';
import { useMasters } from '../lib/useMasters';
import { money, r2, num, parseModelLabel, todayStr, fmtDate } from '../lib/helpers';
import { loadSizeLedger, loadCutSizes, sizesFor, sortSizes, sumSizes, NO_SIZE, type SizeMap } from '../lib/sizeLedger';
import SizeQty from '../components/SizeQty';
import { tr } from '../lib/i18n';
import { loadBatchNames, nameFor, uniqueNames } from '../lib/batchNames';
import { isLockedDate, lockMessage } from '../lib/periodLock';
import { loadTailorX, saveTailorX, renameUnit, saveUnitInfo, removeUnit, unitOf, workList, isExtraWork, rateKey, dateOf, recPcsOf, DEFAULT_UNIT, type TailorStore, type TailorX, type UnitInfo } from '../lib/tailorX';
import { confirmDeleteRow } from '../lib/deleteGuard';
import { safeDeleteRow } from '../lib/recycle';
import RowActions from '../components/RowActions';
import TailorPayPanel from '../components/TailorPayPanel';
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
const sizeText = (m: SizeMap) => Object.keys(m).sort((a, b) => (a === 'Size இல்லை' ? 1 : b === 'Size இல்லை' ? -1 : sortSizes(a, b))).map(k => `${dispSize(k)}: ${m[k]}`).join(' • ');

/** Size-wise wage lines: one line per Size (and per Rate, when the same Size was given at different rates) */
interface SizeWage { size: string; rate: number; pcs: number }
const NOSZ = tr('சைஸ் இல்லை', 'No size'); // the key rows without a size breakdown are grouped under (shown through dispSize)
const dispSize = (k: string) => (k === NOSZ ? tr('Size இல்லை', 'No size') : k);
const sizeWage = (rows: { pcs: number; sizes?: SizeMap; rate: number }[]): SizeWage[] => {
  const m = new Map<string, SizeWage>();
  rows.forEach(r => {
    const mm: SizeMap = r.sizes && Object.keys(r.sizes).length && sumSizes(r.sizes) === r.pcs ? r.sizes : { [NOSZ]: r.pcs };
    Object.entries(mm).forEach(([k, q]) => { const pcs = num(q); if (pcs <= 0) return; const key = `${k}|${r.rate}`; const c = m.get(key) || { size: k, rate: r.rate, pcs: 0 }; c.pcs += pcs; m.set(key, c); });
  });
  return Array.from(m.values()).sort((a, b) => (a.size === NOSZ ? 1 : b.size === NOSZ ? -1 : sortSizes(a.size, b.size)) || a.rate - b.rate);
};
const swAmt = (x: SizeWage) => r2(x.pcs * x.rate);
const swTotals = (l: SizeWage[]) => ({ pcs: l.reduce((a, x) => a + x.pcs, 0), amt: r2(l.reduce((a, x) => a + x.pcs * x.rate, 0)) });
const swLines = (l: SizeWage[]) => l.map(x => `${dispSize(x.size)}: ${x.pcs} ${tr('பீஸ்', 'Pcs')} × ₹${x.rate} = ₹${money(swAmt(x))}`);

/** 📏 Size-wise table: every Size with its Pcs, Rate and wage amount */
function SizeWageTable({ list, title }: { list: SizeWage[]; title?: string }) {
  if (list.length === 0) return null;
  const t = swTotals(list);
  const th = (h: string, right = false) => <th key={h} style={{ ...styles.thSub, textAlign: right ? 'right' : 'left' }}>{h}</th>;
  const num_ = { ...styles.td, textAlign: 'right' as const, fontVariantNumeric: 'tabular-nums' as const };
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ fontWeight: 'bold', fontSize: 13, color: '#0f172a', marginBottom: 6 }}>📏 {title || tr('Size வாரியாக: எண்ணிக்கை, கூலி, சம்பளத் தொகை', 'Size-wise: pieces, rate and wage amount')}</div>
      <TableWrap minWidth={380}>
        <thead><tr style={{ background: '#475569', color: 'white' }}>{th(tr('சைஸ்', 'Size'))}{th(tr('பீஸ்', 'Pcs'), true)}{th(tr('கூலி ₹ / பீஸ்', 'Rate ₹ / pc'), true)}{th(tr('சம்பளத் தொகை ₹', 'Wage amount ₹'), true)}</tr></thead>
        <tbody>
          {list.map(x => <tr key={`${x.size}|${x.rate}`} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{dispSize(x.size)}</td><td style={num_}>{x.pcs}</td><td style={num_}>{money(x.rate)}</td><td style={{ ...num_, fontWeight: 'bold' }}>{money(swAmt(x))}</td></tr>)}
          <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td}>{tr('மொத்தம்', 'Total')}</td><td style={num_}>{t.pcs}</td><td style={num_} /><td style={num_}>{money(t.amt)}</td></tr>
        </tbody>
      </TableWrap>
    </div>
  );
}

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
  const [recSz, setRecSz] = useState<Record<string, string>>({}); // size-wise received (only when the issue had sizes)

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
      setError(tr('பதிவேடு ஏற்ற முடியவில்லை (pommys_tailor_ledger அட்டவணை உள்ளதா?): ', 'Could not load the ledger (does the pommys_tailor_ledger table exist?): ') + errMsg(err));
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
    if (!name) return notify(tr('தையல்காரர் / யூனிட்டைத் தேர்வு செய்யவும்.', 'Select a Tailor / Unit.'), 'err');
    if (!selectedBatch) return notify(tr('பேட்ச் தேர்வு செய்யவும்.', 'Select a Batch.'), 'err');
    if (isLockedDate(date)) return notify(lockMessage(date), 'err'); // closed period: no new Issue
    const sizes: SizeMap = {};
    Object.entries(sizeBy).forEach(([k, v]) => { const q = Math.floor(num(v)); if (q > 0) sizes[k] = q; });
    const sizeSum = sumSizes(sizes);
    // batches with a known size split: pieces come from the size boxes; other batches: size boxes (if filled) or the plain total
    const p = hasSizes ? sizeSum : (sizeSum > 0 ? sizeSum : Math.floor(num(pcs)));
    if (p <= 0) return notify(hasSizes ? tr('குறைந்தது ஒரு சைஸில் எண்ணிக்கை உள்ளிடவும்.', 'Enter pieces for at least one size.') : tr('சைஸ் வாரியாக அல்லது மொத்த எண்ணிக்கையை உள்ளிடவும்.', 'Enter size-wise or total pieces.'), 'err');
    for (const k of Object.keys(sizes)) if (freeSizes[k] !== undefined && sizes[k] > freeSizes[k]) return notify(tr(`சைஸ் ${k}: மீதம் ${freeSizes[k]} பீஸ் மட்டுமே.`, `Size ${k}: only ${freeSizes[k]} Pcs left.`), 'err');
    if (num(rate) < 0) return notify(tr('கூலி எதிர்மறையாக இருக்க முடியாது.', 'Rate cannot be negative.'), 'err');
    if (!(num(rate) > 0) && !window.confirm(tr('கூலி ₹ 0 / காலியாக உள்ளது — கூலிக் கணக்கில் ₹ 0 ஆக வரும். அப்படியே பதிவு செய்யவா?', 'Rate is ₹ 0 / blank — wages will show ₹ 0. Save anyway?'))) return;
    if (!extra && !hasSizes && p > remaining && !window.confirm(tr(`இந்த பேட்ச்சில் இன்னும் ${remaining} பீஸ் மட்டுமே வழங்கப்படாமல் உள்ளது. ${p} பீஸ் கொடுக்கவா?`, `Only ${remaining} Pcs of this Batch remain unissued. Issue ${p} Pcs anyway?`))) return;

    setSaving(true);
    try {
      const { data, error: insErr } = await supabase.from('pommys_tailor_ledger').insert([{
        tailor_name: name, batch_code: selectedBatch.batch_code, pieces: p, rate_per_pc: num(rate), status: 'Issued'
      }]).select();
      if (insErr) throw insErr;
      const newId = data && data[0] ? String(data[0].id) : '';
      try {
        const x: TailorX = { work, date, unit: unitVal.trim() || DEFAULT_UNIT, ...(Object.keys(sizes).length ? { sizes } : {}) };
        await saveTailorX({ ...(newId ? { rows: { [newId]: x } } : {}), rates: num(rate) > 0 ? { [rateKey(selModel, work)]: num(rate) } : {}, units: [unitVal.trim() || DEFAULT_UNIT], works: [work] });
      } catch { notify(tr('வேலை / சைஸ் விவரம் சேமிக்க முடியவில்லை (பீஸ் பதிவாகிவிட்டது).', 'Could not save the work / size details (the pieces were recorded).'), 'warn'); }
      notify(tr(`✅ ${name} (${unitVal.trim() || DEFAULT_UNIT}) → ${selectedBatch.batch_code} (${work}): ${p} பீஸ் வழங்கல் பதிவு.`, `✅ ${name} (${unitVal.trim() || DEFAULT_UNIT}) → ${selectedBatch.batch_code} (${work}): ${p} pcs issue recorded.`));
      setTailor(''); setBatchId(''); setPcs(''); setRate(''); setSizeBy({}); setRateTouched(false); setWork('Full');
      setFormKey(k => k + 1);
      await load();
      masters.reload();
    } catch (err: any) {
      notify(tr('சேமிப்பு தோல்வி: ', 'Save failed: ') + errMsg(err), 'err');
    } finally {
      setSaving(false);
    }
  });

  const [recBusy, setRecBusy] = useState(false);
  const doReceive = once('TailorModule.tsx:doReceive:190', async (en: any) => {
    if (recBusy) return;
    const issuedSz = xOf(en)?.sizes && Object.keys(xOf(en)!.sizes!).length ? xOf(en)!.sizes! : null;
    let sizeRec: SizeMap | undefined;
    if (issuedSz) {
      sizeRec = {};
      for (const k of Object.keys(issuedSz)) {
        const q = Math.floor(num(recSz[k]));
        if (q < 0 || q > num(issuedSz[k])) return notify(tr(`சைஸ் ${k}: பெற்றது 0 முதல் ${issuedSz[k]} வரை இருக்க வேண்டும்.`, `Size ${k}: Received must be between 0 and ${issuedSz[k]}.`), 'err');
        if (q > 0) sizeRec[k] = q;
      }
    }
    const p = sizeRec ? Object.values(sizeRec).reduce((a, b) => a + b, 0) : Math.floor(num(recPcs));
    if (!(p >= 0) || p > num(en.pieces)) return notify(tr(`பெற்ற பீஸ் 0 முதல் ${en.pieces} வரை இருக்க வேண்டும்.`, `Received Pcs must be between 0 and ${en.pieces}.`), 'err');
    if (!recDate) return notify(tr('பெற்ற தேதி தேவை.', 'Received date is required.'), 'err');
    if (isLockedDate(recDate)) return notify(lockMessage(recDate), 'err');
    setRecBusy(true);
    try {
      const { error: updErr } = await supabase.from('pommys_tailor_ledger').update({ status: 'Received' }).eq('id', en.id);
      if (updErr) throw updErr;
      const recSizes = sizeRec ? (Object.keys(sizeRec).length ? sizeRec : undefined) : undefined;
      await saveTailorX({ rows: { [String(en.id)]: { recDate, recPcs: p, ...(recSizes ? { recSizes } : {}) } } });
      notify(`✅ ${en.tailor_name} / ${en.batch_code}: ${p} ${tr('பீஸ் பெறப்பட்டது', 'Pcs received')}${p < num(en.pieces) ? ` (${tr('குறைவு', 'short')} ${num(en.pieces) - p})` : ''}`);
      setRecOpen('');
      load();
    } catch (err: any) { notify(tr('புதுப்பிப்பு தோல்வி: ', 'Update failed: ') + errMsg(err), 'err'); } finally { setRecBusy(false); }
  });

  const undoReceive = async (en: any) => {
    const rd = xOf(en)?.recDate || dateOf(en, xOf(en));
    if (isLockedDate(rd)) return notify(lockMessage(rd), 'err'); // a Received entry of a closed period cannot be reopened
    const { error: updErr } = await supabase.from('pommys_tailor_ledger').update({ status: 'Issued' }).eq('id', en.id);
    if (updErr) return notify(tr('புதுப்பிப்பு தோல்வி: ', 'Update failed: ') + errMsg(updErr), 'err');
    try { await saveTailorX({ rows: { [String(en.id)]: { recDate: '', recPcs: undefined } } }); } catch { /* optional */ }
    notify(`↩️ ${en.tailor_name} / ${en.batch_code}: ${tr('மீண்டும் வழங்கப்பட்ட நிலை', 'back to Issued')}`);
    load();
  };

  const removeEntry = once('TailorModule.tsx:removeEntry:216', async (en: any) => {
    const label = `Tailor ${en.tailor_name} — ${en.batch_code} (${en.pieces} pcs)`;
    if (isLockedDate(dateOf(en, xOf(en)))) return notify(lockMessage(dateOf(en, xOf(en))), 'err');
    const impact = await confirmDeleteRow('pommys_tailor_ledger', en, label, true);
    if (!impact) return;
    try { await safeDeleteRow('pommys_tailor_ledger', en, label, impact); load(); }
    catch (e: any) { notify(tr('நீக்கம் தோல்வி: ', 'Delete failed: ') + errMsg(e), 'err'); }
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
  // wage basis = what amt() pays: Received → received pieces (with their size split), Issued → issued pieces
  const shownWage = sizeWage(shown.map(e => { const x = xOf(e); const rec = e.status === 'Received'; return { pcs: rec ? recPcsOf(e, x) : num(e.pieces), sizes: rec ? (x?.recSizes || x?.sizes) : x?.sizes, rate: num(e.rate_per_pc) }; }));
  const periodText = fFrom || fTo ? `${fFrom || '…'} ${tr('முதல்', 'to')} ${fTo || '…'}` : tr('எல்லாத் தேதிகளும்', 'All dates');
  const anyFilter = !!(filterTailor || filterUnit || fFrom || fTo || fStatus || fSearch);
  const clearFilters = () => { setFilterTailor(''); setFilterUnit(''); setFFrom(''); setFTo(''); setFStatus(''); setFSearch(''); };
  const setRowUnit = async (en: any, u: string) => {
    try { await saveTailorX({ rows: { [String(en.id)]: { unit: u } }, units: [u] }); await load(); } catch (err: any) { notify(tr('யூனிட் மாற்ற முடியவில்லை: ', 'Could not change the unit: ') + errMsg(err), 'err'); }
  };
  const tabBtn = (k: Tab, label: string) => (
    <button type="button" onClick={() => setTab(k)} style={{ ...styles.secondaryBtn, background: tab === k ? '#1e293b' : 'transparent', color: tab === k ? 'white' : '#475569' }}>{label}</button>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        {tabBtn('ledger', tr('🧵 பதிவேடு / வழங்கல்', '🧵 Ledger / Issue'))}{tabBtn('salary', tr('💰 சம்பளம் (தேதி வாரி)', '💰 Wages (date-wise)'))}{tabBtn('report', tr('📊 அறிக்கைகள் (தையல்காரர் / யூனிட் / பேட்ச்)', '📊 Reports (Tailor / Unit / Batch)'))}
      </div>

      {tab === 'ledger' && <>
      <div style={styles.card}>
        <h4 style={{ margin: '0 0 16px 0', color: '#0f172a' }}>{tr('🧵 தையல்காரர் பதிவேடு & ஜாப்வொர்க் — வழங்கல்', '🧵 Tailor Ledger & Job-Work — Issue')}</h4>
        {error && <div style={{ marginBottom: '12px' }}><ErrorBanner message={error} onRetry={load} /></div>}
        {newUnitOpen && (
          <UnitForm title={tr('➕ புதிய உற்பத்தி யூனிட் / ஜாப்வொர்க்', '➕ New Production Unit / Jobwork')} existing={unitList} init={draftOf('', undefined)}
            onCancel={() => setNewUnitOpen(false)}
            onSave={async d => { await saveUnitInfo(d.name, infoOf(d)); setUnit(d.name); setNewUnitOpen(false); notify(tr(`✅ புதிய யூனிட் "${d.name}" சேர்க்கப்பட்டது.`, `✅ New unit "${d.name}" added.`)); await load(); }} />
        )}
        <form key={formKey} onSubmit={addEntry} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px', alignItems: 'end' }}>
          <div>
            <label style={styles.label}>{tr('தையல்காரர் / யூனிட் *', 'Tailor / Unit *')}</label>
            <SelectNew value={tailor} onChange={handleTailor} options={masters.tailors} placeholder={tr('-- தையல்காரரைத் தேர்வு --', '-- Select Tailor --')} newLabel={tr('+ புதிய தையல்காரர்', '+ New Tailor')} />
          </div>
          <div>
            <label style={styles.label}>{tr('உற்பத்தி யூனிட் / இடம் *', 'Production Unit / Place *')}</label>
            <select aria-label={tr('புரொடக்ஷன் யூனிட்', 'Production Unit')} value={unitVal} onChange={e => { if (e.target.value === '__NEW__') setNewUnitOpen(true); else setUnit(e.target.value); }} style={styles.input}>
              {unitList.map(u => <option key={u} value={u}>{u}{tx.unitInfo?.[u]?.place ? ` — ${tx.unitInfo[u].place}` : ''}</option>)}
              <option value="__NEW__">{tr('+ புதிய யூனிட் / இடம்', '+ New Unit / Place')}</option>
            </select>
          </div>
          <div style={{ gridColumn: 'span 2' }}>
            <label style={styles.label}>{tr('உற்பத்தி பேட்ச் *', 'Production Batch *')}</label>
            <select value={batchId} onChange={e => handleBatch(e.target.value)} style={styles.input}>
              <option value="">{tr('-- பேட்ச் தேர்வு --', '-- Select Batch --')}</option>
              {batches.map(b => <option key={b.id} value={b.id}>{b.batch_code}{bName(b.batch_code) ? ` (${bName(b.batch_code)})` : ''} | {b.model_name} | {b.total_pieces} {tr('பீஸ்', 'Pcs')} | {b.current_status}</option>)}
            </select>
          </div>
          <div>
            <label style={styles.label}>{tr('வேலை *', 'Work *')}</label>
            <SelectNew value={work} onChange={handleWork} options={workList(tx)} placeholder={tr('-- வேலை --', '-- Work --')} newLabel={tr('+ புதிய வேலை', '+ New Work')} />
          </div>
          <div>
            <label style={styles.label}>{tr('தேதி *', 'Date *')}</label>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} style={styles.input} />
          </div>
          <div>
            <label style={styles.label}>{tr('கூலி / பீஸ் (₹)', 'Rate / Pc (₹)')} — {work}</label>
            <input type="number" min="0" step="any" value={rate} onChange={e => { setRate(e.target.value); setRateTouched(true); }} style={styles.input} />
          </div>
          {selectedBatch && (
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={styles.label}>{extra ? tr(`சைஸ் வாரி பீஸ் * (${work} — பேட்ச் அளவு வரம்பு இல்லை)`, `Size-wise Pieces * (${work} — no Batch limit)`) : tr(`சைஸ் வாரி பீஸ் * (${work}-க்கு மீதம் ${hasSizes ? sumSizes(freeSizes) : remaining})`, `Size-wise Pieces * (${hasSizes ? sumSizes(freeSizes) : remaining} left for ${work})`)}</label>
              <SizeAdder options={hasSizes ? Object.keys(freeSizes).filter(k => k !== NO_SIZE) : STD_SIZES} avail={hasSizes ? freeSizes : undefined} value={sizeBy} onChange={setSizeBy} pcs={pcs} onPcs={setPcs} allowNoSize={!hasSizes} />
            </div>
          )}
          <button type="submit" disabled={saving} style={styles.primaryBtn}>{saving ? tr('சேமிக்கிறது...', 'Saving...') : tr('+ ஜாப்வொர்க் பதிவு', '+ Record Jobwork')}</button>
        </form>
        <div style={{ fontSize: '12px', color: '#64748b', marginTop: '8px' }}>{tr('ஒரு ஆடையை இரண்டாகப் பிரித்துத் தைக்கக் கொடுத்தால்: ஒரே பேட்ச்சுக்கு "1st Work", "2nd Work" எனத் தனித்தனியாக (தனி தையல்காரர், தனிக் கூலி) பதிவு செய்யவும். ஒவ்வொரு வேலைக்கும் தனி மீதம் கணக்கிடப்படும். "Sample", "Damage Work" (சேதமான பீஸை மீண்டும் தைக்க) பேட்ச் அளவுக்குள் வராது — எத்தனை பீஸ் வேண்டுமானாலும் சைஸ் வாரியாக / மொத்தமாகக் கொடுக்கலாம். வேறு வேலை வேண்டுமானால் வேலைப் பெட்டியில் "+ New Work".', 'To give one garment out as two stitching jobs, record "1st Work" and "2nd Work" separately for the same Batch (different tailor, different rate). Each work has its own balance. "Sample" and "Damage Work" (re-stitching damaged pieces) are outside the Batch quantity — any number of pieces can be issued size-wise or in total. For another work, use "+ New Work" in the Work box.')}</div>
      </div>

      <UnitsPanel tx={tx} entries={entries} unitList={unitList} onDone={load} />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
        {[
          { l: tr('👥 மொத்த தையல்காரர்', '👥 Total Tailors'), v: String(st.tailors), c: '#7c3aed', sub: filterTailor || (filterUnit ? filterUnit : tr('அனைவரும்', 'Everyone')) },
          { l: tr('📦 மொத்த பீஸ் (கொடுத்தது)', '📦 Total Pcs (issued)'), v: `${st.pcs} ${tr('பீஸ்', 'Pcs')}`, c: '#0369a1', sub: `${tr('மொத்த மதிப்பு', 'Total value')} ₹ ${money(st.amt)}` },
          { l: tr('⏳ நிலுவை (கையில்)', '⏳ Pending (with tailors)'), v: `₹ ${money(st.pendAmt)}`, c: '#d97706', sub: `${st.pendPcs} ${tr('பீஸ்', 'Pcs')}` },
          { l: tr('✅ பெற்ற தொகை', '✅ Received Amount'), v: `₹ ${money(st.recAmt)}`, c: '#059669', sub: `${st.recPcs} ${tr('பீஸ்', 'Pcs')}${st.short > 0 ? ` • ${tr('குறைவு', 'short')} ${st.short}` : ''}` }
        ].map(c => (
          <div key={c.l} style={{ ...styles.card, borderTop: `4px solid ${c.c}`, padding: '12px 14px' }}>
            <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 'bold' }}>{c.l}</div>
            <div style={{ fontSize: '22px', fontWeight: 800, color: c.c, marginTop: '4px' }}>{c.v}</div>
            <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px' }}>{c.sub}</div>
          </div>
        ))}
      </div>

      {summary.length > 0 && (
        <Collapsible title={`${tr('👥 தையல்காரர் வாரி நிலை', '👥 Tailor-wise status')} (${summary.length})`} hint={tr('கிளிக் செய்தால் அந்த தையல்காரர் மட்டும் வடிகட்டப்படும்', 'Click to filter by that tailor')} defaultOpen={summary.length <= 3}>
        <div style={{ padding: '0 18px 14px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '12px' }}>
          {summary.map(s => (
            <div key={s.name} style={{ ...styles.card, borderTop: '4px solid #7c3aed', padding: '14px', cursor: 'pointer', outline: filterTailor === s.name ? '2px solid #7c3aed' : 'none' }} onClick={() => setFilterTailor(filterTailor === s.name ? '' : s.name)}>
              <div style={{ fontWeight: 'bold', color: '#0f172a' }}>{s.name}</div>
              <div style={{ fontSize: '12px', color: '#64748b', marginTop: '6px' }}>{tr('கையில் உள்ளது (நிலுவை)', 'Pending (with tailor)')}: <strong style={{ color: '#d97706' }}>{s.pendingPcs} {tr('பீஸ்', 'Pcs')}</strong></div>
              <div style={{ fontSize: '12px', color: '#64748b' }}>{tr(`நிலுவைத் தொகை:`, `Pending Amount:`)} <strong>₹ {money(s.pendingAmt)}</strong></div>
              <div style={{ fontSize: '12px', color: '#64748b' }}>{tr(`பெற்ற தொகை:`, `Received Amount:`)} <strong style={{ color: '#059669' }}>₹ {money(s.doneAmt)}</strong></div>
              {s.short > 0 && <div style={{ fontSize: '12px', color: '#b91c1c', fontWeight: 'bold' }}>⚠️ {tr('குறைவாக வந்தது', 'Received short')}: {s.short} {tr('பீஸ்', 'Pcs')}</div>}
            </div>
          ))}
        </div>
        </div>
        </Collapsible>
      )}

      <div style={styles.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
          <h4 style={{ margin: 0, color: '#0f172a' }}>{tr('பதிவேடு', 'Ledger')} {filterTailor && <span style={{ color: '#7c3aed' }}>— {filterTailor}</span>}</h4>
          <ShareBar doc={{
            title: filterTailor ? `Tailor Statement — ${filterTailor}` : 'Tailor Ledger',
            subtitle: `${periodText}${filterUnit ? ` • ${filterUnit}` : ''}${fStatus ? ` • ${fStatus}` : ''}`,
            headers: [tr('தேதி', 'Date'), tr('தையல்காரர் / யூனிட்', 'Tailor / Unit'), tr('யூனிட்', 'Unit'), tr('பேட்ச்', 'Batch'), tr('லோக்கல் பெயர்', 'Local Name'), tr('வேலை', 'Work'), tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pieces'), tr('ரேட்', 'Rate'), tr('தொகை ₹', 'Amount ₹'), tr('நிலை', 'Status')],
            rows: shown.map(en => [dateOf(en, xOf(en)) || '-', en.tailor_name, unitOfRow(xOf(en)), en.batch_code, bName(en.batch_code) || '-', xOf(en)?.work || '-', sizeLines(xOf(en)?.sizes).join(', ') || '-', num(en.pieces), num(en.rate_per_pc), money(amt(en)), en.status]),
            footer: [tr(`மொத்தம்: ${st.pcs} பீஸ் | ₹ ${money(st.amt)}`, `Total: ${st.pcs} Pcs | ₹ ${money(st.amt)}`), ...(shownWage.length ? [tr('Size வாரி கூலி:', 'Size-wise wages:'), ...swLines(shownWage)] : []), `Pending: ${st.pendPcs} Pcs / ₹ ${money(st.pendAmt)} | Received: ${st.recPcs} Pcs / ₹ ${money(st.recAmt)}`]
          }} />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px', marginBottom: '10px', alignItems: 'end' }}>
          <div><label style={styles.label}>{tr('தையல்காரர்', 'Tailor')}</label><select aria-label={tr('தையல்காரர் வடிகட்டி', 'Filter Tailor')} value={filterTailor} onChange={e => setFilterTailor(e.target.value)} style={styles.input}><option value="">{tr('-- அனைவரும் --', '-- Everyone --')}</option>{baseNames.sort().map(t => <option key={t}>{t}</option>)}</select></div>
          <div><label style={styles.label}>{tr('யூனிட் / இடம்', 'Unit / Place')}</label><select aria-label={tr('யூனிட் வடிகட்டி', 'Filter Unit')} value={filterUnit} onChange={e => setFilterUnit(e.target.value)} style={styles.input}><option value="">{tr('-- எல்லா யூனிட்டும் --', '-- All Units --')}</option>{unitList.map(u => <option key={u}>{u}</option>)}</select></div>
          <div><label style={styles.label}>{tr('தேதி முதல்', 'From date')}</label><input aria-label={tr('தொடக்கத் தேதி', 'From Date')} type="date" value={fFrom} onChange={e => setFFrom(e.target.value)} style={styles.input} /></div>
          <div><label style={styles.label}>{tr('தேதி வரை', 'To date')}</label><input aria-label={tr('முடிவுத் தேதி', 'To Date')} type="date" value={fTo} onChange={e => setFTo(e.target.value)} style={styles.input} /></div>
          <div><label style={styles.label}>{tr('நிலை', 'Status')}</label><select aria-label={tr('நிலை வடிகட்டி', 'Filter Status')} value={fStatus} onChange={e => setFStatus(e.target.value as '' | 'Issued' | 'Received')} style={styles.input}><option value="">{tr('அனைத்தும்', 'All')}</option><option value="Issued">{tr('வழங்கியது (நிலுவை)', 'Issued (Pending)')}</option><option value="Received">{tr('பெற்றது', 'Received')}</option></select></div>
          <div><label style={styles.label}>{tr('தேடு (பேட்ச் / உள்ளூர் பெயர்)', 'Search (Batch / Local Name)')}</label><input aria-label={tr('லெட்ஜர் தேடல்', 'Ledger Search')} value={fSearch} onChange={e => setFSearch(e.target.value)} style={styles.input} placeholder={tr('பேட்ச் / பெயர்', 'Batch / name')} /></div>
          {anyFilter && <button type="button" style={styles.secondaryBtn} onClick={clearFilters}>{tr('✕ வடிகட்டியை நீக்கு', '✕ Clear filters')}</button>}
        </div>
        <div style={{ background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: '8px', padding: '8px 12px', marginBottom: '10px', fontSize: '13px', color: '#334155' }}>
          <b>{tr('சைஸ் வாரி மொத்தம்', 'Size-wise total')}:</b> {sizeText(shownSizes) || '-'} &nbsp;|&nbsp; <b>{tr('மொத்த பீஸ்', 'Total Pcs')}:</b> {tr(`${st.pcs} \u00a0|\u00a0`, `${st.pcs} \u00a0|\u00a0`)} <b>{tr('மொத்தத் தொகை', 'Total amount')}:</b> {tr(`₹ ${money(st.amt)} \u00a0`, `₹ ${money(st.amt)} \u00a0`)}<span style={{ color: '#64748b' }}>({periodText})</span>
        </div>
        <SizeWageTable list={shownWage} />
        {loading ? <Loading /> : (
          <TableWrap minWidth={980}>
            <thead>
              <tr style={{ background: '#0f172a', color: 'white' }}>
                <th style={styles.thSub}>{tr('தேதி', 'Date')}</th>
                <th style={styles.thSub}>{tr('தையல்காரர்', 'Tailor')}</th>
                <th style={styles.thSub}>{tr('யூனிட் / இடம்', 'Unit / Place')}</th>
                <th style={styles.thSub}>{tr('பேட்ச் / உள்ளூர் பெயர்', 'Batch / Local Name')}</th>
                <th style={styles.thSub}>{tr('வேலை', 'Work')}</th>
                <th style={styles.thSub}>{tr('சைஸ்', 'Size')}</th>
                <th style={styles.thSub}>{tr('மொத்த பீஸ்', 'Total Pcs')}</th>
                <th style={styles.thSub}>{tr('கூலி', 'Rate')}</th>
                <th style={styles.thSub}>{tr('தொகை (₹)', 'Amount (₹)')}</th>
                <th style={styles.thSub}>{tr('நிலை', 'Status')}</th>
                <th style={styles.thSub}>{tr('செயல்', 'Action')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 ? <EmptyRow cols={11} text={tr('ஜாப்வொர்க் பதிவுகள் இல்லை', 'No jobwork records')} /> : shown.slice(0, cap).map(en => {
                const x = xOf(en);
                const short = en.status === 'Received' ? Math.max(0, num(en.pieces) - recPcsOf(en, x)) : 0;
                return (
                <tr key={en.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}>{dateOf(en, x) || '-'}{x?.recDate ? <div style={{ fontSize: '11px', color: '#059669' }}>{tr(`பெற்றது: ${x.recDate}`, `Recd: ${x.recDate}`)}</div> : null}</td>
                  <td style={styles.td}><strong>{en.tailor_name}</strong></td>
                  <td style={styles.td}><select aria-label={tr(`யூனிட் ${en.tailor_name} ${en.batch_code}`, `Unit ${en.tailor_name} ${en.batch_code}`)} value={unitOfRow(x)} onChange={e => setRowUnit(en, e.target.value)} style={{ ...styles.tblInput, width: '92px' }}>{unitList.map(u => <option key={u}>{u}</option>)}</select></td>
                  <td style={styles.td}>{en.batch_code}{bName(en.batch_code) ? <div style={{ fontWeight: 'bold', color: '#6d28d9', fontSize: '14px' }}>{bName(en.batch_code)}</div> : null}</td>
                  <td style={styles.td}>{x?.work || '-'}</td>
                  <td style={styles.td}><Lines m={x?.sizes} /></td>
                  <td style={styles.td}><b>{en.pieces}</b>{en.status === 'Received' && x?.recPcs !== undefined ? <div style={{ fontSize: '11px', color: short ? '#b91c1c' : '#059669' }}>{tr('பெற்றது', 'Recd')} {x.recPcs}{short ? ` (${tr('குறைவு', 'short')} ${short})` : ''}</div> : null}</td>
                  <td style={styles.td}>₹ {en.rate_per_pc}</td>
                  <td style={styles.td}>₹ {money(amt(en))}</td>
                  <td style={styles.td}>
                    <span style={{ padding: '3px 10px', borderRadius: '12px', fontSize: '11px', fontWeight: 'bold', background: en.status === 'Received' ? '#dcfce7' : '#fef3c7', color: en.status === 'Received' ? '#15803d' : '#b45309' }}>{en.status === 'Received' ? tr('பெற்றது', 'Received') : tr('வழங்கியது', 'Issued')}</span>
                  </td>
                  <td style={styles.td}>
                    <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                      {en.status === 'Issued' && recOpen !== String(en.id) && <button type="button" onClick={() => { setRecOpen(String(en.id)); setRecDate(todayStr()); setRecPcs(String(en.pieces)); setRecSz(Object.fromEntries(Object.entries(xOf(en)?.sizes || {}).map(([k, v]) => [k, String(v)]))); }} style={{ background: '#059669', color: 'white', border: 'none', padding: '4px 10px', borderRadius: '6px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' }}>✔ {tr('பெற்றது', 'Received')}</button>}
                      {en.status === 'Issued' && recOpen === String(en.id) && (
                        <div style={{ display: 'flex', gap: '4px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <input type="date" value={recDate} onChange={e => setRecDate(e.target.value)} style={{ ...styles.tblInput, width: '130px' }} />
                          {xOf(en)?.sizes && Object.keys(xOf(en)!.sizes!).length > 0
                            ? <div style={{ flexBasis: '100%' }}><SizeQty avail={xOf(en)!.sizes!} value={recSz} onChange={setRecSz} tone="#059669" /><div style={{ fontSize: 11, color: '#64748b' }}>{tr('வந்த பீஸ்', 'Pcs received')}: <b>{Object.keys(xOf(en)!.sizes!).reduce((a, k) => a + Math.floor(num(recSz[k])), 0)}</b> / {en.pieces}</div></div>
                            : <input type="number" min="0" max={en.pieces} step="1" value={recPcs} onChange={e => setRecPcs(e.target.value)} style={{ ...styles.tblInput, width: '70px' }} title={tr('வந்த பீஸ்', 'Pcs received')} />}
                          <button type="button" onClick={() => doReceive(en)} style={{ ...styles.primaryBtn, padding: '4px 8px', fontSize: '11px' }}>✔</button>
                          <button type="button" onClick={() => setRecOpen('')} style={{ ...styles.secondaryBtn, padding: '4px 8px', fontSize: '11px' }}>✕</button>
                        </div>
                      )}
                      {en.status === 'Received' && <button type="button" onClick={() => undoReceive(en)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '11px' }}>{tr('திரும்பப்பெறு', 'Undo')}</button>}
                      {user ? <RowActions user={user} table="pommys_tailor_ledger" row={en} label={`Tailor ${en.tailor_name} ${en.batch_code}`} fields={['tailor_name', 'batch_code', 'pieces', 'rate_per_pc', 'status']} onDone={load} /> : <button type="button" onClick={() => removeEntry(en)} style={styles.dangerBtn}>🗑️</button>}
                    </div>
                  </td>
                </tr>
              );})}
              <MoreRow cols={11} total={shown.length} cap={cap} onMore={moreRows} />
              {shown.length > 0 && <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td} colSpan={6}>{tr('மொத்தம்', 'Total')}</td><td style={styles.td}>{st.pcs}</td><td style={styles.td} /><td style={styles.td}>₹ {money(st.amt)}</td><td style={styles.td} colSpan={2} /></tr>}
            </tbody>
          </TableWrap>
        )}
      </div>
      </>}

      {tab === 'salary' && <SalaryTab entries={entries} tx={tx} names={names} tailorNames={tailorNames} modelOf={modelOfBatch} />}
      {tab === 'report' && <>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {([['tailor', tr('👥 தையல்காரர் / யூனிட் / தேதி வாரி', '👥 By Tailor / Unit / Date')], ['batch', tr('📒 பேட்ச் வாரி சம்பளம்', '📒 Batch-wise wages')]] as const).map(([k, l]) => (
            <button key={k} type="button" aria-label={tr(`அறிக்கைப் பார்வை ${k}`, `Report view ${k}`)} onClick={() => setRepView(k)} style={{ ...styles.secondaryBtn, padding: '6px 12px', fontSize: 12, background: repView === k ? '#7c3aed' : '#f1f5f9', color: repView === k ? 'white' : '#475569' }}>{l}</button>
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
  // all-time wages of the selected tailor (for the payment balance; not limited by the date range)
  const earnedAll = who ? r2(entries.filter(e => e.status === 'Received' && e.tailor_name === who).reduce((a, e) => a + r2(recPcsOf(e, tx.rows[String(e.id)]) * num(e.rate_per_pc)), 0)) : 0;
  const totalPcs = rows.reduce((a, r) => a + r.p, 0);
  const total = rows.reduce((a, r) => a + r.amount, 0);
  // Advance / deduction belong to ONE tailor – they are ignored when "all tailors" is shown
  const adv = who ? num(advance) : 0;
  const ded = who ? num(deduct) : 0;
  const net = total - adv - ded;
  const sizeSum = sizeTotals(rows.map(r => ({ pcs: r.p, sizes: r.sizes })));
  const wageBySize = sizeWage(rows.map(r => ({ pcs: r.p, sizes: r.sizes, rate: num(r.e.rate_per_pc) })));
  const byWork = workList(tx).map(w => ({ w, pcs: rows.filter(r => (r.x?.work || 'Full') === w).reduce((a, r) => a + r.p, 0), amt: rows.filter(r => (r.x?.work || 'Full') === w).reduce((a, r) => a + r.amount, 0) })).filter(r => r.pcs > 0);
  const perTailor = Array.from(new Set(rows.map(r => r.e.tailor_name as string))).map(n => ({ n, pcs: rows.filter(r => r.e.tailor_name === n).reduce((a, r) => a + r.p, 0), amt: rows.filter(r => r.e.tailor_name === n).reduce((a, r) => a + r.amount, 0) }));
  const nm = (c: string) => nameFor(names, c);
  const doc = {
    title: `${tr('தையல்காரர் சம்பளம்', 'Tailor wages')} — ${who || tr('அனைவரும்', 'Everyone')}`, subtitle: `${from || '…'} ${tr('முதல்', 'to')} ${to || '…'} (${tr('பெற்றவை மட்டும்', 'Received only')})${unitF ? ` • ${unitF}` : ''}`,
    headers: [tr('தேதி', 'Date'), tr('தையல்காரர்', 'Tailor'), tr('யூனிட்', 'Unit'), tr('பேட்ச்', 'Batch'), tr('உள்ளூர் பெயர்', 'Local Name'), tr('மாடல்', 'Model'), tr('வேலை', 'Work'), tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs'), tr('கூலி', 'Rate'), tr('தொகை ₹', 'Amount ₹')],
    rows: rows.map(r => [r.d || '-', r.e.tailor_name, unitOfRow(r.x), r.e.batch_code, nm(r.e.batch_code) || '-', modelOf(r.e.batch_code) || '-', r.x?.work || '-', sizeLines(r.sizes).join(', ') || '-', r.p, num(r.e.rate_per_pc), money(r.amount)]),
    footer: [`${tr('மொத்தம்', 'Total')}: ${totalPcs} ${tr('பீஸ்', 'Pcs')} | ₹ ${money(total)}`, ...(wageBySize.length ? [tr('Size வாரி கூலி:', 'Size-wise wages:'), ...swLines(wageBySize)] : []), ...(!who ? perTailor.map(t => `${t.n}: ${t.pcs} ${tr('பீஸ்', 'Pcs')} | ₹ ${money(t.amt)}`) : []), ...(adv ? [`${tr('முன்பணம்', 'Advance')}: − ₹ ${money(adv)}`] : []), ...(ded ? [`${tr('பிடித்தம்', 'Deduction')}: − ₹ ${money(ded)}`] : []), ...(who ? [`${tr('நிகரச் சம்பளம்', 'Net wages')}: ₹ ${money(net)}`] : [])]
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
      if (t) body.push(<tr key={'sub' + r.e.tailor_name} style={{ background: '#f5f3ff', fontWeight: 'bold' }}><td style={styles.td} colSpan={7}>{t.n} — {tr('உட்கூட்டுத்தொகை', 'Subtotal')}</td><td style={styles.td}>{t.pcs}</td><td style={styles.td} /><td style={styles.td}>₹ {money(t.amt)}</td></tr>);
    }
  });
  return (
    <div style={styles.card}>
      <h4 style={{ margin: '0 0 12px 0', color: '#0f172a' }}>{tr('💰 தையல்காரர் சம்பளம் — தேதி வாரி (பெற்றவை மட்டும்)', '💰 Tailor wages — date-wise (Received only)')}</h4>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px', marginBottom: '12px' }}>
        <div><label style={styles.label}>{tr('தையல்காரர்', 'Tailor')}</label><select aria-label={tr('சம்பளம் தையல்காரர்', 'Salary Tailor')} value={who} onChange={e => setWho(e.target.value)} style={styles.input}><option value="">{tr('-- அனைவரும் --', '-- Everyone --')}</option>{tailorNames.slice().sort().map(t => <option key={t}>{t}</option>)}</select></div>
        <div><label style={styles.label}>{tr('யூனிட் / இடம்', 'Unit / Place')}</label><select aria-label={tr('சம்பளம் யூனிட்', 'Salary Unit')} value={unitF} onChange={e => setUnitF(e.target.value)} style={styles.input}><option value="">{tr('-- எல்லா யூனிட்டும் --', '-- All Units --')}</option>{unitList.map(u => <option key={u}>{u}</option>)}</select></div>
        <div><label style={styles.label}>{tr(`தொடக்கத் தேதி`, `Start Date`)}</label><input type="date" value={from} onChange={e => setFrom(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>{tr(`முடிவுத் தேதி`, `End Date`)}</label><input type="date" value={to} onChange={e => setTo(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>{tr('முன்பணம் ₹ (கழிக்க)', 'Advance ₹ (to deduct)')}</label><input type="number" min="0" step="any" value={advance} onChange={e => setAdvance(e.target.value)} disabled={!who} title={who ? '' : tr('ஒரு தையல்காரரைத் தேர்வு செய்தால் மட்டும்', 'Only when one tailor is selected')} style={styles.input} /></div>
        <div><label style={styles.label}>{tr('பிடித்தம் ₹', 'Deduction ₹')}</label><input type="number" min="0" step="any" value={deduct} onChange={e => setDeduct(e.target.value)} disabled={!who} title={who ? '' : tr('ஒரு தையல்காரரைத் தேர்வு செய்தால் மட்டும்', 'Only when one tailor is selected')} style={styles.input} /></div>
      </div>
      {!who && <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px' }}>{tr('முன்பணம் / பிடித்தம் கழிக்க மேலே ஒரு தையல்காரரைத் தேர்வு செய்யவும் (அனைவரும் தேர்ந்தால் ஒவ்வொருவரின் உட்கூட்டுத்தொகை மட்டும் காட்டப்படும்).', 'Select one tailor above to deduct advance / deductions (with Everyone selected, only each tailor’s subtotal is shown).')}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '8px' }}><ShareBar doc={doc} /></div>
      <TableWrap minWidth={940}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('தேதி', 'Date'), tr('தையல்காரர்', 'Tailor'), tr('யூனிட்', 'Unit'), tr('பேட்ச் / உள்ளூர் பெயர்', 'Batch / Local Name'), tr('மாடல்', 'Model'), tr('வேலை', 'Work'), tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs'), tr('கூலி', 'Rate'), tr('தொகை ₹', 'Amount ₹')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 ? <EmptyRow cols={10} text={tr('இந்தக் காலத்தில் பெற்ற பதிவுகள் இல்லை', 'No received records in this period')} /> : body}
          {rows.length > 0 && <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td} colSpan={7}>{tr('மொத்தம்', 'Total')}</td><td style={styles.td}>{totalPcs}</td><td style={styles.td} /><td style={styles.td}>₹ {money(total)}</td></tr>}
        </tbody>
      </TableWrap>
      <SizeWageTable list={wageBySize} />
      <div style={{ marginTop: '12px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '12px', display: 'flex', gap: '18px', flexWrap: 'wrap', fontSize: '14px' }}>
        {byWork.map(b => <div key={b.w}>{b.w}: <b>{tr(`${b.pcs} பீஸ் / ₹ ${money(b.amt)}`, `${b.pcs} Pcs / ₹ ${money(b.amt)}`)}</b></div>)}
        <div>{tr('சைஸ் வாரி', 'Size-wise')}: <b>{sizeText(sizeSum) || '-'}</b></div>
        <div>{tr('மொத்தம்', 'Total')}: <b>{totalPcs} {tr('பீஸ்', 'Pcs')} / ₹ {money(total)}</b></div>
        {(adv > 0 || ded > 0) && <div>{tr('முன்பணம் + பிடித்தம்', 'Advance + Deduction')}: <b>− ₹ {money(adv + ded)}</b></div>}
        {who && <div style={{ color: '#047857', fontSize: '16px' }}>{tr('நிகரச் சம்பளம்', 'Net wages')}: <b>₹ {money(net)}</b></div>}
      </div>
      {who && <TailorPayPanel who={who} earned={earnedAll} />}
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
    if (!nn) return notify(tr('யூனிட் பெயர் உள்ளிடவும்.', 'Enter the unit name.'), 'err');
    if (nn !== init.name && existing.includes(nn)) return notify(tr(`"${nn}" ஏற்கனவே உள்ளது.`, `"${nn}" already exists.`), 'err');
    if (d.phone.trim() && !/^[0-9+\-\s]{7,15}$/.test(d.phone.trim())) return notify(tr('மொபைல் எண் தவறு.', 'Invalid mobile number.'), 'err');
    if (d.gst.trim() && !/^\d{2}[A-Za-z]{5}\d{4}[A-Za-z][A-Za-z\d]Z[A-Za-z\d]$/.test(d.gst.trim())) return notify(tr('GST எண் தவறு (15 எழுத்து).', 'Invalid GST number (15 characters).'), 'err');
    setBusy(true);
    try { await onSave({ ...d, name: nn }); } catch (err: any) { notify(tr('யூனிட் சேமிக்க முடியவில்லை: ', 'Could not save the unit: ') + errMsg(err), 'err'); } finally { setBusy(false); }
  });
  const f = (label: string, k: keyof UnitDraft, ph = '', wide = false) => (
    <div style={wide ? { gridColumn: '1 / -1' } : undefined}><label style={styles.label}>{label}</label><input aria-label={tr(`யூனிட் ${label}`, `Unit ${label}`)} value={d[k]} placeholder={ph} onChange={e => set(k, k === 'gst' ? e.target.value.toUpperCase() : e.target.value)} style={styles.input} /></div>
  );
  return (
    <div style={{ border: '2px solid #bfdbfe', background: '#f8fbff', borderRadius: 10, padding: 12, marginBottom: 12 }}>
      <b>{title}</b>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginTop: 8 }}>
        {f(tr('யூனிட் பெயர் *', 'Unit name *'), 'name', tr('எ.கா. Unit 2 / Murugan Jobwork', 'e.g. Unit 2 / Murugan Jobwork'))}
        {f(tr('உரிமையாளர் / தொடர்பு நபர்', 'Owner / contact person'), 'contact')}
        {f(tr('மொபைல்', 'Mobile'), 'phone')}
        {f('GSTIN', 'gst')}
        {f(tr('ஊர் / இடம்', 'Town / place'), 'place', tr('ஊர் / இடம்', 'Town / place'))}
        {f(tr('ஜாப்வொர்க் முகவரி', 'Jobwork address'), 'address', tr('கதவு எண், தெரு, ஊர், பின்கோடு', 'Door no., street, town, pincode'), true)}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button type="button" aria-label={tr('யூனிட் சேமி', 'Save Unit')} disabled={busy} onClick={submit} style={{ ...styles.successBtn, padding: '8px 16px' }}>{busy ? tr('சேமிக்கிறது...', 'Saving...') : tr('💾 சேமி', '💾 Save')}</button>
        <button type="button" style={styles.secondaryBtn} onClick={onCancel}>{tr('ரத்து', 'Cancel')}</button>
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
    if (nn !== u && !window.confirm(tr(`"${u}" → "${nn}" என்று பெயர் மாற்றினால் அதன் ${rowsOf(u).length} பதிவுகளிலும் புதிய பெயர் வரும். தொடரவா?`, `Renaming "${u}" to "${nn}" will update its ${rowsOf(u).length} records. Continue?`))) return;
    if (nn !== u) await renameUnit(u, nn);
    await saveUnitInfo(nn, infoOf(d));
    setEditing(null); notify(tr(`✅ யூனிட் "${nn}" சேமிக்கப்பட்டது.`, `✅ Unit "${nn}" saved.`)); onDone();
  };
  const saveNew = async (d: UnitDraft) => { await saveUnitInfo(d.name, infoOf(d)); setAdding(false); notify(tr(`✅ புதிய யூனிட் "${d.name}" சேர்க்கப்பட்டது.`, `✅ New unit "${d.name}" added.`)); onDone(); };
  const del = async (u: string) => {
    if (!window.confirm(tr(`யூனிட் "${u}" -ஐ நீக்கவா? (இதில் பதிவுகள் எதுவும் இல்லை)`, `Delete unit "${u}"? (it has no records)`))) return;
    try { await removeUnit(u); notify(tr(`🗑️ யூனிட் "${u}" நீக்கப்பட்டது.`, `🗑️ Unit "${u}" deleted.`)); onDone(); } catch (err: any) { notify(tr('யூனிட் நீக்க முடியவில்லை: ', 'Could not delete the unit: ') + errMsg(err), 'err'); }
  };
  return (
    <div style={styles.card}>
      <button type="button" onClick={() => setOpen(o => !o)} style={{ ...styles.secondaryBtn, fontWeight: 'bold' }}>{tr('🏭 உற்பத்தி யூனிட்கள் — பெயர் / இடம்', '🏭 Production Units — name / place')} ({unitList.length}) {open ? '▲' : '▼'}</button>
      {open && (
        <div style={{ marginTop: '12px' }}>
          <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px' }}>{tr('ஒவ்வொரு உற்பத்தி யூனிட் / ஜாப்வொர்க்குக்கும் பெயர், தொடர்பு நபர், மொபைல், GSTIN, முகவரி வைக்கலாம். பெயரை மாற்றினால் பழைய பதிவுகளிலும் புதிய பெயர் வரும்.', 'Each production unit / jobwork can hold a name, contact person, mobile, GSTIN and address. Renaming a unit updates its old records too.')}</div>
          {adding && <UnitForm title={tr('➕ புதிய யூனிட் / ஜாப்வொர்க்', '➕ New Unit / Jobwork')} existing={unitList} init={draftOf('', undefined)} onSave={saveNew} onCancel={() => setAdding(false)} />}
          {editing && <UnitForm key={editing} title={`${tr('✏️ யூனிட் திருத்து', '✏️ Edit Unit')} — ${editing}`} existing={unitList} init={draftOf(editing, tx.unitInfo?.[editing])} onSave={d => saveEdit(editing, d)} onCancel={() => setEditing(null)} />}
          <TableWrap minWidth={760}>
            <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('யூனிட் பெயர்', 'Unit name'), tr('தொடர்பு நபர்', 'Contact'), tr('மொபைல்', 'Mobile'), 'GSTIN', tr('முகவரி / இடம்', 'Address / place'), tr('பதிவுகள்', 'Records'), tr('நிலுவை பீஸ்', 'Pending Pcs'), tr('செயல்', 'Action')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>
              {unitList.map(u => {
                const rs = rowsOf(u); const i = tx.unitInfo?.[u];
                const pend = rs.filter(e => e.status === 'Issued').reduce((a, e) => a + num(e.pieces), 0);
                return (
                  <tr key={u} style={{ borderBottom: '1px solid #e2e8f0' }}>
                    <td style={styles.td}><b>{u}</b>{u === defName && <div style={{ fontSize: '10px', color: '#64748b' }}>{tr('(பழைய பதிவுகளின் யூனிட்)', '(unit of old records)')}</div>}</td>
                    <td style={styles.td}>{i?.contact || '-'}</td><td style={styles.td}>{i?.phone || '-'}</td><td style={styles.td}>{i?.gst || '-'}</td>
                    <td style={styles.td}>{[i?.address, i?.place].filter(Boolean).join(', ') || '-'}</td>
                    <td style={styles.td}>{rs.length}</td><td style={styles.td}>{pend}</td>
                    <td style={styles.td}>
                      <div style={{ display: 'flex', gap: '5px' }}>
                        <button type="button" aria-label={tr(`யூனிட் திருத்து ${u}`, `Edit unit ${u}`)} onClick={() => { setAdding(false); setEditing(u); }} style={{ ...styles.primaryBtn, padding: '4px 10px', fontSize: '11px' }}>{tr('✏️ திருத்து', '✏️ Edit')}</button>
                        {rs.length === 0 && u !== defName && <button type="button" aria-label={tr(`யூனிட்டை நீக்கு ${u}`, `Delete unit ${u}`)} onClick={() => del(u)} style={styles.dangerBtn}>🗑️</button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </TableWrap>
          {!adding && <button type="button" onClick={() => { setEditing(null); setAdding(true); }} style={{ ...styles.primaryBtn, marginTop: 10 }}>{tr('➕ புதிய யூனிட் சேர்', '➕ Add new Unit')}</button>}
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
  const period = `${from ? fmtDate(from) : '…'} ${tr('முதல்', 'to')} ${to ? fmtDate(to) : '…'}${unitF ? ` • ${unitF}` : ''}${workF ? ` • ${workF}` : ''}`;
  const heads = [tr('வழங்கிய பீஸ்', 'Issued Pcs'), tr('வழங்கிய ₹', 'Issued ₹'), tr('பெற்ற பீஸ்', 'Received Pcs'), tr('பெற்ற ₹', 'Received ₹'), tr('நிலுவை பீஸ்', 'Pending Pcs'), tr('நிலுவை ₹', 'Pending ₹')];
  const TOT = tr('மொத்தம்', 'Total');
  const nums = (x: { i: any; r: any; p: any }) => [x.i.pcs, money(x.i.amt), x.r.pcs, money(x.r.amt), x.p.pcs, money(x.p.amt)];
  let head: string[] = []; let rows: (string | number)[][] = []; let foot: (string | number)[] = [];
  if (view === 'tailor' || view === 'unit') {
    const list = agg(view === 'tailor' ? r => r.t : r => r.u);
    if (view === 'tailor') { head = [tr('தையல்காரர்', 'Tailor'), tr('யூனிட்', 'Unit'), ...heads, tr('சைஸ் வாரி (வழங்கியது)', 'Size-wise (Issued)')]; rows = list.map(x => [x.k, x.units || '-', ...nums(x), sizeText(x.sizes) || '-']); foot = [TOT, '', ...nums(tot), sizeText(sizeTotals(issue.map(r => ({ pcs: r.pcs, sizes: r.sizes })))) || '-']; }
    else { head = [tr('யூனிட்', 'Unit'), tr('இடம்', 'Place'), tr('தையல்காரர்கள்', 'Tailors'), ...heads]; rows = list.map(x => [x.k, tx.unitInfo?.[x.k]?.place || '-', x.tailors, ...nums(x)]); foot = [TOT, '', new Set([...issue, ...recv, ...pend].map(r => r.t)).size, ...nums(tot)]; }
  } else if (view === 'date') {
    const dates = Array.from(new Set([...issue, ...recv].map(r => r.d))).sort();
    head = [tr('தேதி', 'Date'), tr('தையல்காரர்கள்', 'Tailors'), tr('வழங்கிய பீஸ்', 'Issued Pcs'), tr('வழங்கிய ₹', 'Issued ₹'), tr('பெற்ற பீஸ்', 'Received Pcs'), tr('பெற்ற ₹', 'Received ₹')];
    rows = dates.map(d => {
      const i = issue.filter(r => r.d === d), r = recv.filter(x => x.d === d);
      return [d ? fmtDate(d) : '-', Array.from(new Set([...i, ...r].map(x => x.t))).sort().join(', '), sum(i).pcs, money(sum(i).amt), sum(r).pcs, money(sum(r).amt)];
    });
    foot = [TOT, '', tot.i.pcs, money(tot.i.amt), tot.r.pcs, money(tot.r.amt)];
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
    rows = workBlocks.flatMap(b => [...b.lines.map(l => [b.w, l.t, l.u, ...nums(l)]), [`${b.w} — ${TOT}`, '', '', ...nums(b.tot)]]);
    foot = [tr('மொத்தம் (எல்லா வேலையும்)', 'Total (all work)'), '', '', ...nums(tot)];
  }
  // tailor x date matrix
  const src = measure === 'issued' ? issue : recv;
  const mDates = Array.from(new Set(src.map(r => r.d))).sort();
  const mTailors = Array.from(new Set(src.map(r => r.t))).sort();
  const cellV = (t: string, d: string) => { const a = src.filter(r => r.t === t && r.d === d); return measure === 'amount' ? sum(a).amt : sum(a).pcs; };
  const fmtV = (v: number) => (measure === 'amount' ? (v ? money(v) : '') : (v ? String(v) : ''));
  if (view === 'matrix') {
    head = [tr('தையல்காரர்', 'Tailor'), ...mDates.map(d => (d ? fmtDate(d) : '-')), TOT];
    rows = mTailors.map(t => [t, ...mDates.map(d => fmtV(cellV(t, d))), fmtV(mDates.reduce((a, d) => a + cellV(t, d), 0))]);
    foot = [TOT, ...mDates.map(d => fmtV(mTailors.reduce((a, t) => a + cellV(t, d), 0))), fmtV(mTailors.reduce((a, t) => a + mDates.reduce((b, d) => b + cellV(t, d), 0), 0))];
  }
  const titles: Record<RV, string> = { tailor: tr('தையல்காரர் வாரி மொத்த அறிக்கை', 'Tailor-wise Total Report'), unit: tr('யூனிட் வாரி மொத்த அறிக்கை', 'Unit-wise Total Report'), date: tr('தேதி வாரி மொத்த அறிக்கை', 'Date-wise Total Report'), work: tr('வேலை வாரி அறிக்கை (1st / 2nd / Full)', 'Work-wise Report (1st / 2nd / Full)'), matrix: `${tr('தையல்காரர் × தேதி', 'Tailor × Date')} (${measure === 'issued' ? tr('வழங்கிய பீஸ்', 'Issued Pcs') : measure === 'received' ? tr('பெற்ற பீஸ்', 'Received Pcs') : tr('பெற்ற ₹', 'Received ₹')})` };
  const doc = { title: titles[view], subtitle: period, headers: head, rows, footer: [tr(`மொத்தம்: வழங்கியது ${tot.i.pcs} பீஸ் / ₹ ${money(tot.i.amt)} | பெற்றது ${tot.r.pcs} பீஸ் / ₹ ${money(tot.r.amt)} | நிலுவை ${tot.p.pcs} பீஸ் / ₹ ${money(tot.p.amt)}`, `Total: Issued ${tot.i.pcs} Pcs / ₹ ${money(tot.i.amt)} | Received ${tot.r.pcs} Pcs / ₹ ${money(tot.r.amt)} | Pending ${tot.p.pcs} Pcs / ₹ ${money(tot.p.amt)}`)] };
  const vb = (k: RV, label: string) => <button type="button" onClick={() => setView(k)} style={{ ...styles.secondaryBtn, background: view === k ? '#1e293b' : '#e2e8f0', color: view === k ? 'white' : '#475569' }}>{label}</button>;
  return (
    <div style={styles.card}>
      <h4 style={{ margin: '0 0 12px 0', color: '#0f172a' }}>{tr('📊 தையல்காரர் மொத்த அறிக்கை', '📊 Tailor Total Report')}</h4>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' }}>
        {vb('tailor', tr('👤 தையல்காரர் வாரி', '👤 By Tailor'))}{vb('unit', tr('🏭 யூனிட் வாரி', '🏭 By Unit'))}{vb('date', tr('📅 தேதி வாரி', '📅 By Date'))}{vb('work', tr('🧵 வேலை வாரி (1st / 2nd / Full)', '🧵 By Work (1st / 2nd / Full)'))}{vb('matrix', tr('🔲 தையல்காரர் × தேதி', '🔲 Tailor × Date'))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px', marginBottom: '12px' }}>
        <div><label style={styles.label}>{tr('தேதி முதல்', 'From date')}</label><input aria-label={tr('அறிக்கை முதல்', 'Report From')} type="date" value={from} onChange={e => setFrom(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>{tr('தேதி வரை', 'To date')}</label><input aria-label={tr('அறிக்கை வரை', 'Report To')} type="date" value={to} onChange={e => setTo(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>{tr(`யூனிட் / இடம்`, `Unit / Place`)}</label><select aria-label={tr('அறிக்கை யூனிட்', 'Report Unit')} value={unitF} onChange={e => setUnitF(e.target.value)} style={styles.input}><option value="">{tr('-- எல்லா யூனிட்டும் --', '-- All Units --')}</option>{unitList.map(u => <option key={u}>{u}</option>)}</select></div>
        <div><label style={styles.label}>{tr('வேலை', 'Work')}</label><select aria-label={tr('அறிக்கை வேலை', 'Report Work')} value={workF} onChange={e => setWorkF(e.target.value)} style={styles.input}><option value="">{tr('-- எல்லா வேலையும் --', '-- All Work --')}</option>{workList(tx).map(w => <option key={w}>{w}</option>)}</select></div>
        {view === 'matrix' && <div><label style={styles.label}>{tr('காட்டு', 'Show')}</label><select aria-label={tr('அறிக்கை அளவீடு', 'Report Measure')} value={measure} onChange={e => setMeasure(e.target.value as 'issued' | 'received' | 'amount')} style={styles.input}><option value="received">{tr('பெற்ற பீஸ்', 'Received Pcs')}</option><option value="issued">{tr('வழங்கிய பீஸ்', 'Issued Pcs')}</option><option value="amount">{tr('பெற்ற ₹', 'Received ₹')}</option></select></div>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '10px', marginBottom: '12px' }}>
        <div style={{ background: '#eff6ff', borderRadius: 8, padding: '10px 12px' }}><div style={{ fontSize: 12, color: '#64748b' }}>{tr('வழங்கியது', 'Issued')}</div><b style={{ fontSize: 18, color: '#0369a1' }}>{tot.i.pcs} {tr('பீஸ்', 'Pcs')}</b><div style={{ fontSize: 12 }}>₹ {money(tot.i.amt)}</div></div>
        <div style={{ background: '#f0fdf4', borderRadius: 8, padding: '10px 12px' }}><div style={{ fontSize: 12, color: '#64748b' }}>{tr('பெற்றது', 'Received')}</div><b style={{ fontSize: 18, color: '#059669' }}>{tot.r.pcs} {tr('பீஸ்', 'Pcs')}</b><div style={{ fontSize: 12 }}>₹ {money(tot.r.amt)}</div></div>
        <div style={{ background: '#fffbeb', borderRadius: 8, padding: '10px 12px' }}><div style={{ fontSize: 12, color: '#64748b' }}>{tr('நிலுவை (கையில்)', 'Pending (with tailors)')}</div><b style={{ fontSize: 18, color: '#d97706' }}>{tot.p.pcs} {tr('பீஸ்', 'Pcs')}</b><div style={{ fontSize: 12 }}>₹ {money(tot.p.amt)}</div></div>
      </div>
      <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px' }}>{tr('வழங்கியது = கொடுத்த தேதி • பெற்றது = வந்த தேதி (சம்பளம் இதன்படி) • நிலுவை = இன்னும் தையல்காரர் கையில் உள்ளவை', 'Issued = date given • Received = date received (wages follow this) • Pending = still with the tailor')} ({to ? tr(`${fmtDate(to)} வரை`, `up to ${fmtDate(to)}`) : tr('இன்று வரை', 'up to today')}).</div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '8px' }}><ShareBar doc={doc} /></div>
      {view === 'work' ? (
        workBlocks.length === 0 ? <div style={{ padding: 16, color: '#64748b' }}>{tr('இந்தக் காலத்தில் பதிவுகள் இல்லை', 'No records in this period')}</div> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {workBlocks.map(b => (
              <div key={b.w} aria-label={`Work block ${b.w}`} style={{ border: '1px solid #e2e8f0', borderRadius: 8, overflow: 'hidden' }}>
                <div style={{ background: '#ede9fe', padding: '8px 12px', fontWeight: 'bold', color: '#5b21b6' }}>🧵 {b.w} — {tr('வழங்கியது', 'Issued')} {b.tot.i.pcs} {tr('பீஸ்', 'Pcs')} | {tr('பெற்றது', 'Received')} {b.tot.r.pcs} {tr('பீஸ்', 'Pcs')} | {tr('நிலுவை', 'Pending')} {b.tot.p.pcs} {tr('பீஸ்', 'Pcs')}</div>
                <TableWrap minWidth={760}>
                  <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('தையல்காரர்', 'Tailor'), tr('யூனிட்', 'Unit'), ...heads].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
                  <tbody>
                    {b.lines.map(l => <tr key={l.t} style={{ borderBottom: '1px solid #e2e8f0' }}>{[l.t, l.u, ...nums(l)].map((c, j) => <td key={j} style={{ ...styles.td, fontWeight: j === 0 ? 'bold' : undefined }}>{c as any}</td>)}</tr>)}
                    <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}>{[`${b.w} ${TOT}`, '', ...nums(b.tot)].map((c, j) => <td key={j} style={styles.td}>{c as any}</td>)}</tr>
                  </tbody>
                </TableWrap>
              </div>
            ))}
            <div style={{ background: '#0f172a', color: 'white', borderRadius: 8, padding: '10px 12px', fontWeight: 'bold' }}>{tr('எல்லா வேலை மொத்தம்', 'All work total')}: {tr('வழங்கியது', 'Issued')} {tot.i.pcs} {tr('பீஸ்', 'Pcs')} / ₹ {money(tot.i.amt)} | {tr('பெற்றது', 'Received')} {tot.r.pcs} {tr('பீஸ்', 'Pcs')} / ₹ {money(tot.r.amt)} | {tr('நிலுவை', 'Pending')} {tot.p.pcs} {tr('பீஸ்', 'Pcs')} / ₹ {money(tot.p.amt)}</div>
          </div>
        )
      ) : <TableWrap minWidth={view === 'matrix' ? Math.max(700, 140 + mDates.length * 80) : 900}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{head.map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 ? <EmptyRow cols={Math.max(head.length, 1)} text={tr('இந்தக் காலத்தில் பதிவுகள் இல்லை', 'No records in this period')} /> : rows.map((r, i) => (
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
  const wageOf = (rs: any[]) => sizeWage(rs.map(e => { const x = tx.rows[String(e.id)]; const rec = e.status === 'Received'; return { pcs: rec ? recPcsOf(e, x) : 0, sizes: rec ? (x?.recSizes || x?.sizes) : undefined, rate: num(e.rate_per_pc) }; }).filter(r => r.pcs > 0));
  const batchWage = wageOf(rows);
  const doc = {
    title: `${tr('பேட்ச் சம்பளம்', 'Batch wages')} — ${cur ? label(cur) : ''}`, headers: [tr('தேதி', 'Date'), tr('தையல்காரர்', 'Tailor'), tr('பேட்ச்', 'Batch'), tr('வேலை', 'Work'), tr('சைஸ்', 'Size'), tr('வழங்கியது', 'Issued'), tr('பெற்றது', 'Received'), tr('கூலி', 'Rate'), tr('தொகை ₹', 'Amount ₹'), tr('நிலை', 'Status')],
    rows: groups.flatMap(g => [...g.rs.map(e => { const x = tx.rows[String(e.id)]; return [dateOf(e, x) || '-', e.tailor_name, e.batch_code, x?.work || '-', sizeLines(x?.sizes).join(', ') || '-', num(e.pieces), e.status === 'Received' ? recPcsOf(e, x) : 0, num(e.rate_per_pc), money((e.status === 'Received' ? recPcsOf(e, x) : 0) * num(e.rate_per_pc)), e.status === 'Received' ? tr('பெற்றது', 'Received') : tr('வழங்கியது', 'Issued')]; }), [`${g.w} — ${tr('மொத்தம்', 'Total')}`, '', '', '', '', g.iss, g.rec, '', money(g.amt), '']]),
    footer: [`${tr('வழங்கியது', 'Issued')} ${issued} | ${tr('பெற்றது', 'Received')} ${got} | ${tr('குறைவு', 'Short')} ${Math.max(0, issued - got - rows.filter(e => e.status === 'Issued').reduce((a, e) => a + num(e.pieces), 0))}`, ...(batchWage.length ? [tr('சைஸ் வாரி கூலி (பெற்றவை):', 'Size-wise wages (received):'), ...swLines(batchWage)] : []), `${tr('கொடுத்த சம்பளம் (பெற்றவை)', 'Wages payable (received)')}: ₹ ${money(wages)}`, `${tr('பாக்கி (வழங்கியவை)', 'Balance (issued)')}: ₹ ${money(pending)}`]
  };
  return (
    <div style={styles.card}>
      <h4 style={{ margin: '0 0 12px 0', color: '#0f172a' }}>{tr('📒 பேட்ச் குறியீடு வாரி சம்பளப் பதிவேடு', '📒 Batch-code-wise wage ledger')}</h4>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px', marginBottom: '12px' }}>
        <div><label style={styles.label}>{tr('தேடு (பேட்ச் / உள்ளூர் பெயர்)', 'Search (Batch / Local Name)')}</label><input value={q} onChange={e => setQ(e.target.value)} style={styles.input} placeholder={tr('பேட்ச் அல்லது உள்ளூர் பெயர்', 'Batch or Local Name')} /></div>
        <div><label style={styles.label}>{tr('பேட்ச்', 'Batch')} ({list.length})</label>
          <select value={cur} onChange={e => setSel(e.target.value)} style={styles.input}><option value="">{tr('-- பேட்ச் தேர்வு --', '-- Select Batch --')}</option>{list.map(c => <option key={c} value={c}>{label(c)}{modelOf(c) ? ` | ${modelOf(c)}` : ''}</option>)}</select></div>
      </div>
      {!cur ? <div style={{ color: '#64748b', fontSize: '13px' }}>{tr('பேட்ச்சைத் தேர்வு செய்தால் அதை யார் எவ்வளவு தைத்தார்கள், என்ன சம்பளம் என்று தெரியும் (-P துணை பேட்ச்களும் சேரும்).', 'Select a Batch to see who stitched how much and the wages (child -P batches are included).')}</div> : <>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
          <div style={{ fontSize: '16px' }}><b>{cur}</b> {nm(cur) && <b style={{ color: '#6d28d9' }}>— {nm(cur)}</b>}</div>
          <ShareBar doc={doc} />
        </div>
        <TableWrap minWidth={860}>
          <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('தேதி', 'Date'), tr('தையல்காரர்', 'Tailor'), tr('பேட்ச்', 'Batch'), tr('வேலை', 'Work'), tr('சைஸ்', 'Size'), tr('வழங்கியது', 'Issued'), tr('பெற்றது', 'Received'), tr('கூலி', 'Rate'), tr('தொகை ₹', 'Amount ₹'), tr('நிலை', 'Status')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>
            {groups.flatMap(g => [
              <tr key={'h' + g.w} style={{ background: '#ede9fe' }}><td style={{ ...styles.td, fontWeight: 'bold', color: '#5b21b6' }} colSpan={10}>🧵 {g.w}</td></tr>,
              ...g.rs.map(e => { const x = tx.rows[String(e.id)]; const rp = e.status === 'Received' ? recPcsOf(e, x) : 0; return (
                <tr key={e.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}>{dateOf(e, x) || '-'}</td><td style={styles.td}><b>{e.tailor_name}</b></td><td style={styles.td}>{e.batch_code}</td><td style={styles.td}>{x?.work || '-'}</td>
                  <td style={styles.td}><Lines m={x?.sizes} /></td><td style={styles.td}>{e.pieces}</td><td style={styles.td}>{e.status === 'Received' ? rp : '-'}</td>
                  <td style={styles.td}>₹ {e.rate_per_pc}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>₹ {money(r2(rp * num(e.rate_per_pc)))}</td><td style={styles.td}>{e.status === 'Received' ? tr('பெற்றது', 'Received') : tr('வழங்கியது', 'Issued')}</td>
                </tr>); }),
              <tr key={'t' + g.w} aria-label={`Work total ${g.w}`} style={{ background: '#f5f3ff', fontWeight: 'bold' }}><td style={styles.td} colSpan={5}>{g.w} — {tr('மொத்தம்', 'Total')}</td><td style={styles.td}>{g.iss}</td><td style={styles.td}>{g.rec}</td><td style={styles.td} /><td style={styles.td}>₹ {money(g.amt)}</td><td style={styles.td}>{tr('பாக்கி', 'Balance')} ₹ {money(g.pend)}</td></tr>
            ])}
            <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td} colSpan={5}>{tr('எல்லா வேலை மொத்தம்', 'All work total')}</td><td style={styles.td}>{issued}</td><td style={styles.td}>{got}</td><td style={styles.td} /><td style={styles.td}>₹ {money(wages)}</td><td style={styles.td} /></tr>
          </tbody>
        </TableWrap>
        {/* separate totals: first WORK-wise, then SIZE-wise inside every work, then SIZE-wise for the whole batch */}
        {groups.length > 0 && <div style={{ marginTop: 14 }}>
          <div style={{ fontWeight: 700, color: '#5b21b6', marginBottom: 6 }}>{tr('🧵 வேலை வாரி மொத்தம்', '🧵 Work-wise total')}</div>
          <TableWrap minWidth={520}>
            <thead><tr style={{ background: '#5b21b6', color: 'white' }}>{[tr('வேலை', 'Work'), tr('வழங்கியது', 'Issued'), tr('பெற்றது', 'Received'), tr('சம்பளம் ₹ (பெற்றவை)', 'Wages ₹ (received)'), tr('பாக்கி ₹ (வழங்கியவை)', 'Pending ₹ (issued)')].map((h, i) => <th key={i} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>
              {groups.map(g => <tr key={'ws' + g.w} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{g.w}</td><td style={styles.td}>{g.iss}</td><td style={styles.td}>{g.rec}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>₹ {money(g.amt)}</td><td style={styles.td}>₹ {money(g.pend)}</td></tr>)}
              <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td}>{tr('மொத்தம்', 'Total')}</td><td style={styles.td}>{issued}</td><td style={styles.td}>{got}</td><td style={styles.td}>₹ {money(wages)}</td><td style={styles.td}>₹ {money(pending)}</td></tr>
            </tbody>
          </TableWrap>
        </div>}
        {groups.map(g => <SizeWageTable key={'sw' + g.w} list={wageOf(g.rs)} title={`🧵 ${g.w} — ${tr('சைஸ் வாரியாக (பெற்றவை): எண்ணிக்கை, கூலி, சம்பளத் தொகை', 'Size-wise (received): pieces, rate and wage amount')}`} />)}
        {groups.length > 1 && <SizeWageTable list={batchWage} title={tr('எல்லா வேலைகளும் சேர்த்து — சைஸ் வாரி மொத்தம்', 'All works together — size-wise total')} />}
        <div style={{ marginTop: '10px', fontSize: '14px', display: 'flex', gap: '18px', flexWrap: 'wrap' }}>
          <div>{tr('கொடுத்த சம்பளம் (பெற்றவை)', 'Wages payable (received)')}: <b>₹ {money(wages)}</b></div>
          <div>{tr('பாக்கி (வழங்கியவை)', 'Balance (issued)')}: <b>₹ {money(pending)}</b></div>
          {got > 0 && <div>{tr('ஒரு பீஸுக்கு சராசரி', 'Average per piece')}: <b>₹ {money(wages / got)}</b></div>}
        </div>
      </>}
    </div>
  );
}
