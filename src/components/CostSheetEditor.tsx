import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { fetchAll } from '../lib/supabase';
import { fmtDate, money, num, parseModelLabel, r3, todayStr } from '../lib/helpers';
import {
  COST_STAGES, DEFAULT_MIN_MARGIN, SAMPLE_LINES, clothCostFor, companyMrpFor, companyPriceFor, consFor, cutToPackFor, dealerPriceFor, deleteCostSheet, markDownPct, DEF_PRICE_PCT, DEF_MRP_PCT, DEF_DEALER_PCT, dealerPctOf, mrpPctOf, pricePctOf,
  loadCostSheets, lineRate, marginPct, modelKey, saveCostSheet, sheetSizes, sheetWarnings, stageSumFor, sysMrpFor, sysPriceFor, totalCostFor,
  type CostLine, type CostSheet, type CostStage, type SizeCost
} from '../lib/costSheets';
import { sortSizes } from '../lib/sizeLedger';
import { useMasters } from '../lib/useMasters';
import { askDelete } from '../lib/deleteGuard';
import { costSheetImpact } from '../lib/impact';
import { Field, notify, styles } from './ui';
import ShareBar from './ShareBar';
import type { ShareDoc } from '../lib/share';
import { tr } from '../lib/i18n';

/** saved time is UTC; show the local (IST) calendar day */
const dOf = (iso?: string) => { const d = new Date(String(iso || '')); return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-CA'); };
const asArr = (v: any): any[] => { if (Array.isArray(v)) return v; try { const j = typeof v === 'string' ? JSON.parse(v) : null; return Array.isArray(j) ? j : []; } catch { return []; } };
const rng = (vals: number[], f: (n: number) => string = n => ri(n)) => {
  const v = vals.filter(x => x > 0); if (!v.length) return '-';
  const a = Math.min(...v), b = Math.max(...v); return a === b ? f(a) : `${f(a)}–${f(b)}`;
};
const ri = (n: number) => (n > 0 ? n.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '—');
const rm = (n: number) => (n > 0 ? money(n) : '—');
const SEG = ['#2563eb', '#f59e0b', '#10b981', '#8b5cf6', '#ec4899', '#64748b'];
const box: CSSProperties = { border: '1px solid #e2e8f0', borderRadius: 12, padding: 14, background: '#fff', boxShadow: '0 1px 2px rgba(15,23,42,0.05)' };
const secT: CSSProperties = { fontWeight: 700, fontSize: 15, color: '#0f172a', marginBottom: 10, paddingBottom: 6, borderBottom: '2px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' };
const subT: CSSProperties = { fontWeight: 400, fontSize: 12, color: '#64748b' };
const ph: CSSProperties = { background: '#1e293b', color: 'white', padding: '6px 6px', fontSize: 12, fontWeight: 600, textAlign: 'right', whiteSpace: 'nowrap', border: '1px solid rgba(255,255,255,0.12)' };
const gH = (bg: string): CSSProperties => ({ ...ph, background: bg, textAlign: 'center' });

interface CutInfo { sizes: Record<string, string[]>; rate: Record<string, { rate: number; code: string }> }
interface FLine { name: string; stage: CostStage; rate: string; sr: Record<string, string>; open?: boolean; fresh?: boolean; /** quantity per piece (trims purchase plan) */ pp?: string }
interface FSize { size: string; cons: string; cp: string; cm: string }

const sheetToForm = (s: CostSheet | undefined, cut: string[]) => {
  const lines: FLine[] = (s ? s.lines : SAMPLE_LINES).map(l => ({ name: l.name, stage: l.stage, rate: String(l.rate), sr: Object.fromEntries(Object.entries(l.sizeRates || {}).map(([k, v]) => [k, String(v)])), pp: l.perPc ? String(l.perPc) : '' }));
  const added: string[] = [];
  if (s) SAMPLE_LINES.filter(d => d.stage === 'Overhead' && ['Factory Expense', 'Office Expenses', 'Miscellaneous'].includes(d.name)).forEach(d => {
    if (!lines.some(l => l.name.trim().toLowerCase().replace(/s$/, '').replace(/ expenses?$/, '') === d.name.toLowerCase().replace(/s$/, '').replace(/ expenses?$/, '') )) { lines.push({ name: d.name, stage: 'Overhead', rate: String(d.rate), sr: {} }); added.push(d.name); }
  });
  let sizes: FSize[] = [];
  let legacy = false;
  if (s && s.sizes && s.sizes.length) sizes = s.sizes.map(z => ({ size: z.size, cons: String(z.consumption || ''), cp: num(z.companyPrice) > 0 ? String(z.companyPrice) : '', cm: num(z.companyMrp) > 0 ? String(z.companyMrp) : '' }));
  else if (s) { // older single-consumption sheet → seed sizes from what was cut
    legacy = true;
    const ks = cut.length ? cut : ['Free'];
    sizes = ks.map(k => ({ size: k, cons: String(s.consumption || ''), cp: num(s.companyPrice) > 0 ? String(s.companyPrice) : '', cm: num(s.companyMrp) > 0 ? String(s.companyMrp) : '' }));
  } else sizes = cut.map(k => ({ size: k, cons: '', cp: '', cm: '' }));
  sizes.sort((a, b) => sortSizes(a.size, b.size));
  return { lines, sizes, legacy, added };
};

function SheetForm({ initialModel, sheets, models, cut, onClose, onSaved }: { initialModel: string; sheets: Record<string, CostSheet>; models: string[]; cut: CutInfo; onClose: () => void; onSaved: () => void }) {
  const masters = useMasters();
  const existing = initialModel ? sheets[modelKey(initialModel)] : undefined;
  const cutSizes = cut.sizes[modelKey(initialModel)] || [];
  const init = useMemo(() => sheetToForm(existing, cutSizes), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [model, setModel] = useState(existing?.model || initialModel);
  const [clothRate, setClothRate] = useState(existing ? String(existing.clothRate) : '');
  const [sizes, setSizes] = useState<FSize[]>(init.sizes);
  const [lines, setLines] = useState<FLine[]>(init.lines);
  const [pricePct, setPricePct] = useState(String(existing ? pricePctOf(existing) : DEF_PRICE_PCT));
  const [mrpPct, setMrpPct] = useState(String(existing ? mrpPctOf(existing) : DEF_MRP_PCT));
  const [dealerPct, setDealerPct] = useState(String(existing ? dealerPctOf(existing) : DEF_DEALER_PCT));
  const [minMargin, setMinMargin] = useState(num(existing?.minMarginPct) > 0 ? String(existing?.minMarginPct) : '');
  const [preview, setPreview] = useState('');
  const [delta, setDelta] = useState('5');
  const [otherSize, setOtherSize] = useState('');
  const [newName, setNewName] = useState(''); const [newStage, setNewStage] = useState<CostStage>('Stitching'); const [newRate, setNewRate] = useState('');
  const [openSt, setOpenSt] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const snap = (m = model, c = clothRate, z = sizes, l = lines, p = pricePct, q = mrpPct, mm = minMargin, d = dealerPct) => JSON.stringify([m, c, z, l.map(x => ({ ...x, open: undefined, fresh: undefined })), p, q, mm, d]);
  const [base] = useState(() => snap());

  const cur: CostSheet = useMemo(() => {
    const szRows: SizeCost[] = sizes.map(z => ({ size: z.size, consumption: num(z.cons), companyPrice: num(z.cp), companyMrp: num(z.cm) }));
    const pos = szRows.filter(z => z.consumption > 0);
    return {
      model, clothRate: num(clothRate), consumption: pos.length ? r3(pos.reduce((a, z) => a + z.consumption, 0) / pos.length) : 0,
      lines: lines.map(l => ({ name: l.name, stage: l.stage, rate: num(l.rate), ...(num(l.pp) > 0 ? { perPc: num(l.pp) } : {}), sizeRates: Object.fromEntries(Object.entries(l.sr).filter(([k, v]) => String(v) !== '' && sizes.some(z => z.size === k)).map(([k, v]) => [k, num(v)])) })),
      sizes: szRows, pricePct: num(pricePct), mrpPct: num(mrpPct), dealerPct: num(dealerPct), minMarginPct: num(minMargin)
    };
  }, [model, clothRate, sizes, lines, pricePct, mrpPct, dealerPct, minMargin]);

  const inp: CSSProperties = { ...styles.input, padding: '6px 10px', fontSize: 14, height: 34, boxSizing: 'border-box' };
  const ctd: CSSProperties = { ...styles.td, padding: '6px 8px' };
  const cth: CSSProperties = { ...styles.thSub, padding: '7px 8px', fontSize: 12 };
  const availSizes = Array.from(new Set(masters.sizes)).filter(z => !sizes.some(x => x.size === z)).sort(sortSizes);
  const PRESETS: [string, string[]][] = [['S – XL', ['S', 'M', 'L', 'XL']], ['S – XXL', ['S', 'M', 'L', 'XL', 'XXL']], ['M – 3XL', ['M', 'L', 'XL', 'XXL', '3XL']], ['Free', ['Free']]];
  const setPreset = (list: string[]) => setSizes(list.map(z => sizes.find(x => x.size === z) || { size: z, cons: '', cp: '', cm: '' }).sort((a, b) => sortSizes(a.size, b.size)));
  const minM = num(minMargin) > 0 ? num(minMargin) : DEFAULT_MIN_MARGIN;
  const pSize = sizes.some(z => z.size === preview) ? preview : (sizes[0]?.size || '');
  const upSize = (size: string, patch: Partial<FSize>) => setSizes(p => p.map(z => z.size === size ? { ...z, ...patch } : z));
  const toggleSize = (sz: string) => setSizes(p => p.some(z => z.size === sz) ? p.filter(z => z.size !== sz) : [...p, { size: sz, cons: '', cp: '', cm: '' }].sort((a, b) => sortSizes(a.size, b.size)));
  const addOther = () => { const v = otherSize.trim(); if (!v) return; if (!sizes.some(z => z.size.toUpperCase() === v.toUpperCase())) toggleSize(v); setOtherSize(''); };
  const setLine = (i: number, patch: Partial<FLine>) => setLines(ls => ls.map((l, j) => j === i ? { ...l, ...patch } : l));
  const addLineTo = (st: CostStage) => { setOpenSt(o => ({ ...o, [st]: true })); setLines(ls => [...ls, { name: '', stage: st, rate: '0', sr: {}, fresh: true }]); };
  const addLine = () => {
    if (!newName.trim()) return notify(tr('வரியின் பெயர் தேவை (எ.கா. ஜிப்).', 'Line name is required (e.g. Zip).'), 'err');
    setOpenSt(o => ({ ...o, [newStage]: true })); setLines(ls => [...ls, { name: newName.trim(), stage: newStage, rate: String(num(newRate)), sr: {} }]); setNewName(''); setNewRate('');
  };
  const dirty = snap() !== base;
  const close = () => { if (dirty && !window.confirm(tr('மாற்றங்கள் சேமிக்கப்படவில்லை. மூடவா?', 'Changes are not saved. Close?'))) return; onClose(); };
  const loadExisting = () => { const s = sheets[modelKey(model)]; if (!s) return; const f = sheetToForm(s, cut.sizes[modelKey(model)] || []); setModel(s.model); setClothRate(String(s.clothRate)); setSizes(f.sizes); setLines(f.lines); setPricePct(String(pricePctOf(s))); setMrpPct(String(mrpPctOf(s))); setDealerPct(String(dealerPctOf(s))); setMinMargin(num(s.minMarginPct) > 0 ? String(s.minMarginPct) : ''); };
  const editing = !!existing;
  const clash = !editing && model.trim() && sheets[modelKey(model)];

  const save = async () => {
    if (busy) return;
    if (!model.trim()) return notify(tr('மாடல் பெயர் தேவை.', 'Model name is required.'), 'err');
    if (!(num(clothRate) > 0)) return notify(tr('துணி ரேட் தேவை.', 'Cloth rate is required.'), 'err');
    if (sizes.length === 0) return notify(tr('குறைந்தது ஒரு சைஸ் தேர்வு செய்யவும்.', 'Select at least one size.'), 'err');
    const noCons = sizes.filter(z => !(num(z.cons) > 0)).map(z => z.size);
    if (noCons.length) return notify(tr(`பயன்பாடு தேவை: ${noCons.join(', ')}`, `Consumption is required: ${noCons.join(', ')}`), 'err');
    if (lines.some(l => !l.name.trim())) return notify(tr('எல்லா வரிக்கும் பெயர் தேவை.', 'Every line needs a name.'), 'err');
    if (lines.some(l => num(l.rate) < 0 || Object.values(l.sr).some(v => num(v) < 0))) return notify(tr('ரேட் எதிர்மறையாக இருக்க முடியாது.', 'Rate cannot be negative.'), 'err');
    if ([pricePct, mrpPct, dealerPct, minMargin, ...sizes.flatMap(z => [z.cp, z.cm])].some(v => num(v) < 0)) return notify(tr('விலை / எம்ஆர்பி / % எதிர்மறையாக இருக்க முடியாது.', 'Price / MRP / % cannot be negative.'), 'err');
    setBusy(true);
    try {
      await saveCostSheet({ ...cur, model: model.trim(), companyPrice: undefined, companyMrp: undefined, pricePct: num(pricePct) || undefined, mrpPct: num(mrpPct) || undefined, dealerPct: num(dealerPct) || undefined, minMarginPct: num(minMargin) || undefined });
      notify(tr('காஸ்ட் ஷீட் சேமிக்கப்பட்டது. அறிக்கைகளில் மதிப்பு தானாக வரும்.', 'Cost Sheet saved. Values will appear automatically in reports.'), 'ok'); onSaved();
    } catch (e: any) { notify(tr('சேமிக்க முடியவில்லை: ', 'Could not save: ') + (e?.message || e), 'err'); }
    finally { setBusy(false); }
  };

  const numIn = (v: string, f: (x: string) => void, ph = '', w?: number) => <input type="number" min="0" step="any" value={v} placeholder={ph} onChange={e => f(e.target.value)} style={{ ...inp, ...(w ? { width: w } : {}) }} />;
  const nz = (n: number) => (n > 0 ? `₹ ${money(n)}` : '—');

  // ----- insights for the preview size
  const iCost = pSize ? totalCostFor(cur, pSize) : 0;
  const iCloth = pSize ? clothCostFor(cur, pSize) : 0;
  const iSp = pSize ? sysPriceFor(cur, pSize) : 0, iSm = pSize ? sysMrpFor(cur, pSize) : 0;
  const iDp = pSize ? dealerPriceFor(cur, pSize) : 0;
  const iCp = pSize ? companyPriceFor(cur, pSize) : 0, iCm = pSize ? companyMrpFor(cur, pSize) : 0;
  const segs = [{ n: 'Cloth', v: iCloth }, ...COST_STAGES.map(st => ({ n: st, v: pSize ? stageSumFor(cur, st, pSize) : 0 }))].filter(x => x.v > 0);
  const steps = [{ n: 'Costing', v: iCost, c: '#64748b' }, { n: 'System Price', v: iSp, c: '#2563eb' }, { n: 'Company Price', v: iCp, c: '#059669' }, { n: 'Dealer Price', v: iDp, c: '#0891b2' }, { n: 'System MRP', v: iSm, c: '#7c3aed' }, { n: 'Company MRP', v: iCm, c: '#db2777' }];
  const maxStep = Math.max(1, ...steps.map(s => s.v));
  const sellBase = iCp > 0 ? iCp : iSp;
  const dl = num(delta), extraCost = pSize ? consFor(cur, pSize) * dl : 0;
  const dPctN = num(dealerPct) || DEF_DEALER_PCT;
  const kpi = (t: string, v: string, sub: string, fg: string, bg: string, note?: string) => (
    <div style={{ background: bg, border: `1px solid ${fg}33`, borderLeft: `4px solid ${fg}`, borderRadius: 10, padding: '10px 14px' }}>
      <div style={{ fontSize: 12, color: fg, fontWeight: 700 }}>{t}</div>
      {note && <div style={{ fontSize: 10, color: '#64748b' }}>{note}</div>}
      <div style={{ fontSize: 24, fontWeight: 800, color: '#0f172a', margin: '2px 0' }}>{v}</div>
      <div style={{ fontSize: 12, color: '#334155' }}>{sub}</div>
    </div>
  );
  const warns = sheetWarnings(cur, cut.rate[modelKey(model)]?.rate);

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.75)', zIndex: 1500, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: 10, overflowY: 'auto' }}>
      <div style={{ background: '#f8fafc', borderRadius: 12, width: '100%', maxWidth: 1360, display: 'flex', flexDirection: 'column', gap: 10, padding: 14, marginBottom: 80, position: 'relative' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <h3 style={{ margin: 0 }}>{editing ? `✏️ ${existing?.model} — Cost Sheet` : tr('➕ புதிய காஸ்ட் ஷீட்', '➕ New Cost Sheet')}</h3>
          <button type="button" style={styles.secondaryBtn} onClick={close}>{tr(`✕ மூடு`, `✕ Close`)}</button>
        </div>

        {/* 1. basics */}
        <div style={box}>
        <div style={secT}><span>{tr(`① 🏷️ மாடல் & துணி`, `① 🏷️ Model & Cloth`)}</span></div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12, alignItems: 'end' }}>
          <Field label={tr('மாடல்', 'Model')}>
            <input list="cost-models" value={model} disabled={editing} onChange={e => setModel(e.target.value)} style={inp} placeholder={tr('மாடல் பெயர்', 'Model name')} />
            <datalist id="cost-models">{models.map(m => <option key={m} value={m} />)}</datalist>
          </Field>
          <Field label={tr('துணி ரேட் / மீட்டர் (₹)', 'Cloth Rate / Meter (₹)')}>{numIn(clothRate, setClothRate)}</Field>
          <Field label={tr(`குறைந்தபட்ச லாப % (எச்சரிக்கைக்கு, இயல்பு ${DEFAULT_MIN_MARGIN})`, `Minimum margin % (for warnings, default ${DEFAULT_MIN_MARGIN})`)}>{numIn(minMargin, setMinMargin, String(DEFAULT_MIN_MARGIN))}</Field>
          {clash && <div style={{ fontSize: 12, color: '#b45309' }}>{tr(`ℹ️ இந்த மாடலுக்கு காஸ்ட் ஷீட் ஏற்கனவே உள்ளது.`, `ℹ️ A Cost Sheet already exists for this model.`)} <button type="button" style={{ ...styles.secondaryBtn, padding: '3px 8px', fontSize: 11 }} onClick={loadExisting}>{tr(`அதை ஏற்று`, `Load it`)}</button></div>}
        </div>
        </div>
        {init.added.length > 0 && <div style={{ background: '#e0f2fe', border: '1px solid #7dd3fc', borderRadius: 8, padding: '8px 12px', fontSize: 13 }}>{tr(`ℹ️ ஓவர்ஹெட்டில் ${init.added.join(', ')} இயல்பாகச் சேர்க்கப்பட்டுள்ளது (10 / 5 / 2). தேவையான மதிப்பை மாற்றிச் சேமிக்கவும்; வேண்டாத வரியை ✕ அழுத்தி நீக்கலாம்.`, `ℹ️ ${init.added.join(', ')} added to Overhead by default (10 / 5 / 2). Change the values as needed and save; remove an unwanted line with ✕.`)}</div>}
        {init.legacy && <div style={{ background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 8, padding: '8px 12px', fontSize: 13 }}>{tr(`ℹ️ இது பழைய ஒற்றைப் பயன்பாட்டு காஸ்ட் ஷீட். இப்போது அந்த மதிப்பு எல்லா சைஸுக்கும் நிரப்பப்பட்டுள்ளது. ஒவ்வொரு சைஸுக்கும் சரியான பயன்பாட்டை மாற்றி சேமிக்கவும்.`, `ℹ️ This is an old single-consumption Cost Sheet. That value is now filled for all sizes. Change the correct consumption for each size and save.`)}</div>}

        {/* 2. sizes + consumption */}
        <div style={box}>
          <div style={secT}><span>{tr(`② 📏 சைஸ் வாரி பயன்பாடு (மீட்டர் / பீஸ்)`, `② 📏 Size-wise consumption (Meter / Pc)`)}</span><span style={subT}>{tr(`${sizes.length} சைஸ்`, `${sizes.length} Size`)}</span></div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
            <select value="" onChange={e => { if (e.target.value) toggleSize(e.target.value); }} style={{ ...inp, width: 190 }}>
              <option value="">{tr(`+ சைஸ் தேர்வு செய்…`, `+ Select size…`)}</option>
              {availSizes.map(z => <option key={z} value={z}>{z}</option>)}
            </select>
            <input value={otherSize} onChange={e => setOtherSize(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addOther(); } }} placeholder={tr('வேறு சைஸ் பெயர்', 'Other size name')} style={{ ...inp, width: 140 }} />
            <button type="button" style={styles.secondaryBtn} onClick={addOther}>{tr(`சேர்`, `Add`)}</button>
            <span style={{ width: 1, height: 22, background: '#cbd5e1' }} />
            <span style={subT}>{tr(`விரைவு:`, `Quick:`)}</span>
            {PRESETS.map(([lbl, list]) => <button key={lbl} type="button" style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 12 }} onClick={() => setPreset(list)}>{lbl}</button>)}
          </div>
          {sizes.length === 0 ? <div style={{ fontSize: 13, color: '#dc2626' }}>{tr(`மேலே உள்ள பட்டியலில் இருந்து சைஸ் தேர்ந்தெடுக்கவும்.`, `Choose sizes from the list above.`)}</div> : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 460 }}>
                <thead><tr style={{ background: '#1e293b', color: 'white' }}><th style={cth}>{tr(`சைஸ்`, `Size`)}</th><th style={cth}>{tr(`பயன்பாடு (மீ / பீஸ்)`, `Consumption (M / Pc)`)}</th><th style={cth}>{tr(`துணி ₹ / பீஸ்`, `Cloth ₹ / Pc`)}</th><th style={cth} /></tr></thead>
                <tbody>{sizes.map((z, zi) => (
                  <tr key={z.size} style={{ borderBottom: '1px solid #e2e8f0', background: zi % 2 ? '#f8fafc' : 'transparent' }}>
                    <td style={ctd}><b>{z.size}</b></td>
                    <td style={ctd}>{numIn(z.cons, v => upSize(z.size, { cons: v }), tr('எ.கா. 3.65', 'e.g. 3.65'), 140)}</td>
                    <td style={ctd}>₹ {money(clothCostFor(cur, z.size))}</td>
                    <td style={ctd}><button type="button" title={tr('இந்த சைஸை நீக்கு', 'Remove this size')} style={{ ...styles.dangerBtn, padding: '3px 8px' }} onClick={() => toggleSize(z.size)}>✕</button></td>
                  </tr>))}</tbody>
              </table>
              {sizes.length > 1 && <button type="button" style={{ ...styles.secondaryBtn, marginTop: 8, fontSize: 12 }} onClick={() => setSizes(p => p.map(z => ({ ...z, cons: p[0].cons })))}>{tr(`முதல் சைஸின் பயன்பாட்டை எல்லா சைஸுக்கும் நகலெடு`, `Copy the first size's consumption to all sizes`)}</button>}
            </div>
          )}
        </div>

        {sizes.length > 0 && (
          <div style={box}>
            <div style={secT}>
              <span>{tr(`③ 📊 பகுப்பாய்வு`, `③ 📊 Analysis`)}</span>
              <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={subT}>{tr(`சைஸ்:`, `Size:`)}</span>
                {sizes.map(z => <button key={z.size} type="button" onClick={() => setPreview(z.size)} style={{ ...styles.secondaryBtn, padding: '3px 12px', background: pSize === z.size ? '#1e293b' : 'transparent', color: pSize === z.size ? 'white' : '#475569' }}>{z.size}</button>)}
              </span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
              {kpi('Costing', iCost > 0 ? `₹ ${money(iCost)}` : '—', `Cloth ₹ ${money(iCloth)} • Cut to Pack ₹ ${money(iCost - iCloth)}`, '#475569', '#f8fafc')}
              {kpi('Company Price', nz(iCp), iCp > 0 ? tr(`லாபம் ₹ ${money(iCp - iCost)} • ${marginPct(iCp, iCost).toFixed(1)}%`, `Profit ₹ ${money(iCp - iCost)} • ${marginPct(iCp, iCost).toFixed(1)}%`) : tr('இன்னும் நிர்ணயிக்கவில்லை', 'Not set yet'), '#047857', '#ecfdf5', tr('டீலர் தள்ளுபடி இல்லாமல்', 'Without dealer discount'))}
              {kpi(`Dealer Price (−${dPctN}%)`, nz(iDp), iDp > 0 ? tr(`லாபம் ₹ ${money(iDp - iCost)} • ${marginPct(iDp, iCost).toFixed(1)}%`, `Profit ₹ ${money(iDp - iCost)} • ${marginPct(iDp, iCost).toFixed(1)}%`) : '—', '#0e7490', '#ecfeff', tr('டீலர் தள்ளுபடிக்குப் பிறகு', 'After dealer discount'))}
              {kpi(tr('எம்ஆர்பி (சொந்த அவுட்லெட் சில்லறை)', 'MRP (own outlet retail)'), nz(iCm || iSm), iCp > 0 && (iCm || iSm) > 0 ? tr(`மார்க் டவுன் ${markDownPct(iCp, iCm || iSm).toFixed(1)}% • அவுட்லெட்டில் ₹ ${money((iCm || iSm) - iCp)} கூடுதல்`, `Mark Down ${markDownPct(iCp, iCm || iSm).toFixed(1)}% • ₹ ${money((iCm || iSm) - iCp)} extra at the outlet`) : '—', '#be185d', '#fdf2f8', iCm > 0 ? 'Company MRP' : 'System MRP')}
            </div>
            <div style={{ fontSize: 12, color: '#64748b', margin: '8px 2px 0' }}>
              {tr(`கணினி கணக்கு: சிஸ்டம் விலை`, `Computed: System Price`)} <b>{nz(iSp)}</b>{iSp > 0 ? tr(` (லாபம் ₹ ${money(iSp - iCost)} • ${marginPct(iSp, iCost).toFixed(1)}%)`, ` (profit ₹ ${money(iSp - iCost)} • ${marginPct(iSp, iCost).toFixed(1)}%)`) : ''} • System MRP <b>{nz(iSm)}</b> {tr(`• லாப % = (விலை − காஸ்டிங்) ÷ காஸ்டிங்`, `• Margin % = (Price − Costing) ÷ Costing`)}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 18, marginTop: 16 }}>
              <div>
                <div style={{ fontSize: 12, color: '#475569', marginBottom: 4, fontWeight: 600 }}>{tr(`பணம் எங்கே போகிறது`, `Where the money goes`)}</div>
                <div style={{ display: 'flex', height: 22, borderRadius: 6, overflow: 'hidden', background: '#e2e8f0' }}>
                  {segs.map((g, i) => <div key={g.n} title={`${g.n} ₹ ${money(g.v)}`} style={{ width: `${iCost > 0 ? g.v / iCost * 100 : 0}%`, background: SEG[i % SEG.length] }} />)}
                </div>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12, marginTop: 6 }}>
                  {segs.map((g, i) => <span key={g.n}><span style={{ display: 'inline-block', width: 10, height: 10, background: SEG[i % SEG.length], borderRadius: 2, marginRight: 4 }} />{g.n} ₹ {money(g.v)} ({iCost > 0 ? (g.v / iCost * 100).toFixed(0) : 0}%)</span>)}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 12, color: '#475569', marginBottom: 4, fontWeight: 600 }}>{tr(`விலைப் படிக்கட்டு`, `Price ladder`)}</div>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, height: 140 }}>
                  {steps.map(st => (
                    <div key={st.n} style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'stretch', height: '100%' }}>
                      <div style={{ textAlign: 'center', fontSize: 11, fontWeight: 'bold' }}>{st.v > 0 ? `₹ ${money(st.v)}` : '—'}</div>
                      <div style={{ height: `${st.v > 0 ? Math.max(6, st.v / maxStep * 80) : 2}px`, background: st.c, borderRadius: '4px 4px 0 0', opacity: st.v > 0 ? 1 : 0.25 }} />
                      <div style={{ textAlign: 'center', fontSize: 10, color: '#475569', borderTop: '1px solid #cbd5e1', paddingTop: 2 }}>{st.n}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div style={{ marginTop: 14, background: '#f1f5f9', borderRadius: 8, padding: 10, fontSize: 13, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <b>{tr(`🔮 என்ன ஆனால்:`, `🔮 What if:`)}</b> {tr(`துணி விலை மீட்டருக்கு`, `Fabric price per meter`)}
              <input type="number" step="any" value={delta} onChange={e => setDelta(e.target.value)} style={{ ...inp, width: 70 }} /> {tr(`₹ ஏறினால்`, `If ₹ rises`)}
              <span>{tr(`காஸ்டிங்`, `Costing`)} <b>{dl >= 0 ? '+' : ''}₹ {money(extraCost)}</b> → ₹ {money(iCost + extraCost)}</span>
              {iCp > 0 && iCost > 0 && <span>{tr(`• கம்பெனி விலை லாபம்`, `• Company Price profit`)} <b>{marginPct(iCp, iCost).toFixed(1)}% → {((iCp - iCost - extraCost) / (iCost + extraCost) * 100).toFixed(1)}%</b></span>}
              {iDp > 0 && iCost > 0 && <span>{tr(`• டீலர் விலை லாபம்`, `• Dealer Price profit`)} <b>{marginPct(iDp, iCost).toFixed(1)}% → {((iDp - iCost - extraCost) / (iCost + extraCost) * 100).toFixed(1)}%</b></span>}
            </div>
            {warns.length > 0 && <div style={{ marginTop: 10, background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 8, padding: '8px 12px', fontSize: 13 }}>{warns.map((w, i) => <div key={i}>⚠️ {w}</div>)}</div>}
          </div>
        )}

        <div style={box}>
          <div style={secT}><span>{tr(`④ 💰 விலை & எம்ஆர்பி நிர்ணயம்`, `④ 💰 Price & MRP setting`)}</span><span style={subT}>{tr(`பைசா நீக்கி முழு ரூபாய்க்கு ரவுண்ட் ஆஃப்`, `Round off to whole rupees (drop paise)`)}</span></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12, marginBottom: 10 }}>
            <Field label={tr('விலை % (காஸ்டிங் மீது)', 'Price % (on Costing)')}>{numIn(pricePct, setPricePct, String(DEF_PRICE_PCT))}</Field>
            <Field label={tr('டீலர் தள்ளுபடி % (கம்பெனி விலையில் இருந்து)', 'Dealer Discount % (off Company Price)')}>{numIn(dealerPct, setDealerPct, String(DEF_DEALER_PCT))}</Field>
            <Field label={tr('எம்ஆர்பி % (சிஸ்டம் விலை மீது)', 'MRP % (on System Price)')}>{numIn(mrpPct, setMrpPct, String(DEF_MRP_PCT))}</Field>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
            <button type="button" style={{ ...styles.secondaryBtn, fontSize: 12 }} onClick={() => setSizes(p => p.map(z => ({ ...z, cp: sysPriceFor(cur, z.size) > 0 ? String(sysPriceFor(cur, z.size)) : z.cp })))}>{tr(`சிஸ்டம் விலை → கம்பெனி விலை (எல்லா சைஸ்)`, `System Price → Company Price (all sizes)`)}</button>
            <button type="button" style={{ ...styles.secondaryBtn, fontSize: 12 }} onClick={() => setSizes(p => p.map(z => ({ ...z, cm: sysMrpFor(cur, z.size) > 0 ? String(sysMrpFor(cur, z.size)) : z.cm })))}>{tr(`சிஸ்டம் எம்ஆர்பி → கம்பெனி எம்ஆர்பி (எல்லா சைஸ்)`, `System MRP → Company MRP (all sizes)`)}</button>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', minWidth: 940, borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: 12.5, fontVariantNumeric: 'tabular-nums' }}>
              <colgroup><col style={{ width: '6%' }} /><col style={{ width: '8.5%' }} /><col style={{ width: '7%' }} /><col style={{ width: '9%' }} /><col style={{ width: '7%' }} /><col style={{ width: '8%' }} /><col style={{ width: '6.5%' }} /><col style={{ width: '7%' }} /><col style={{ width: '8%' }} /><col style={{ width: '6.5%' }} /><col style={{ width: '7%' }} /><col style={{ width: '9%' }} /><col style={{ width: '6.5%' }} /></colgroup>
              <thead>
                <tr><th rowSpan={2} style={{ ...ph, textAlign: 'left' }}>{tr(`சைஸ்`, `Size`)}</th><th rowSpan={2} style={ph}>{tr(`காஸ்டிங் ₹`, `Costing ₹`)}</th>
                  <th colSpan={3} style={gH('#2563eb')}>{tr(`விலை ₹`, `Price ₹`)}</th><th colSpan={2} style={gH('#047857')}>{tr(`லாபம் (டீலர் இல்லாமல்)`, `Profit (without dealer)`)}</th><th colSpan={3} style={gH('#0e7490')}>{tr(`டீலர் (−${dPctN}%)`, `Dealer (−${dPctN}%)`)}</th><th colSpan={3} style={gH('#be185d')}>{tr(`எம்ஆர்பி ₹ (அவுட்லெட் சில்லறை)`, `MRP ₹ (Outlet Retail)`)}</th></tr>
                <tr>{['System +' + (num(pricePct) || DEF_PRICE_PCT) + '%', 'Company', tr('± வித்.', '± Diff.'), '₹ / Pc', '%', 'Price ₹', tr('லாபம் ₹', 'Profit ₹'), tr('லாபம் %', 'Profit %'), 'System +' + (num(mrpPct) || DEF_MRP_PCT) + '%', 'Company', 'Mark Down'].map(h => <th key={h} style={{ ...ph, fontSize: 11 }}>{h}</th>)}</tr>
              </thead>
              <tbody>{sizes.map((z, zi) => {
                const c = totalCostFor(cur, z.size), sp = sysPriceFor(cur, z.size), sm = sysMrpFor(cur, z.size), cp = num(z.cp), cm = num(z.cm), dp = dealerPriceFor(cur, z.size);
                const mp = marginPct(cp, c), dm = marginPct(dp, c), bg = (cp > 0 && cp < c) || (dp > 0 && dp < c) ? '#fee2e2' : cp > 0 && (mp < minM || dm < minM) ? '#fef3c7' : zi % 2 ? '#f8fafc' : 'transparent';
                const diff = sp > 0 && cp > 0 ? cp - sp : null;
                const pd: CSSProperties = { padding: '5px 6px', textAlign: 'right', whiteSpace: 'nowrap', borderBottom: '1px solid #e2e8f0' };
                const pin = (v: string, f: (x: string) => void) => <input type="number" min="0" step="any" value={v} onChange={e => f(e.target.value)} style={{ ...inp, width: '100%', height: 28, padding: '2px 6px', fontSize: 12.5, textAlign: 'right' }} />;
                return (
                  <tr key={z.size} style={{ background: bg }}>
                    <td style={{ ...pd, textAlign: 'left', fontWeight: 700 }}>{z.size}</td>
                    <td style={pd}>{rm(c)}</td>
                    <td style={pd}>{ri(sp)}</td>
                    <td style={pd}>{pin(z.cp, v => upSize(z.size, { cp: v }))}</td>
                    <td style={{ ...pd, color: diff === null || diff === 0 ? '#64748b' : diff > 0 ? '#059669' : '#dc2626', fontWeight: 700 }}>{diff === null ? '—' : `${diff > 0 ? '+' : ''}${diff}`}</td>
                    <td style={pd}>{cp > 0 ? money(cp - c) : '—'}</td>
                    <td style={{ ...pd, fontWeight: 700 }}>{cp > 0 ? `${mp.toFixed(1)}%` : '—'}</td>
                    <td style={{ ...pd, fontWeight: 700 }}>{ri(dp)}</td>
                    <td style={pd}>{dp > 0 ? money(dp - c) : '—'}</td>
                    <td style={{ ...pd, fontWeight: 700 }}>{dp > 0 ? `${dm.toFixed(1)}%` : '—'}</td>
                    <td style={pd}>{ri(sm)}</td>
                    <td style={pd}>{pin(z.cm, v => upSize(z.size, { cm: v }))}</td>
                    <td style={pd}>{cp > 0 && cm > 0 ? `${markDownPct(cp, cm).toFixed(1)}%` : '—'}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          <div style={{ marginTop: 10, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 12px', fontSize: 12, color: '#475569', lineHeight: 1.7 }}>
            <b>{tr(`விளக்கம்:`, `Explanation:`)}</b> <b>{tr(`சிஸ்டம்`, `System`)}</b> {tr(`= கணினி கணக்கு.`, `= computed by the system.`)} <b>{tr(`கம்பெனி`, `Company`)}</b> {tr(`= நிறுவனம் நிர்ணயிக்கும் விலை.`, `= price set by the company.`)} <b>{tr(`லாபம்`, `Profit`)}</b> {tr(`= விலை − காஸ்டிங் (டீலர் தள்ளுபடி இல்லாமல், கம்பெனி விலை மீது).`, `= Price − Costing (without dealer discount, on Company Price).`)} <b>{tr(`டீலர் விலை`, `Dealer Price`)}</b> {tr(`= கம்பெனி விலை − டீலர் %; அதன்`, `= Company Price − Dealer %; its`)} <b>{tr(`லாபம்`, `Profit`)}</b> {tr(`தனியாக.`, `separately.`)} <b>{tr(`எம்ஆர்பி`, `MRP`)}</b> {tr(`= எங்கள் சொந்த அவுட்லெட்டில் சில்லறை வாடிக்கையாளருக்கு மட்டும்.`, `= only for retail customers at our own outlet.`)} <b>{tr(`மார்க் டவுன் %`, `Mark Down %`)}</b> {tr(`= கம்பெனி விலை, எம்ஆர்பியை விட எத்தனை % குறைவு. சிவப்பு = நஷ்டம்; மஞ்சள் = லாபம் குறைவு.`, `= by what % the Company Price is below MRP. Red = loss; yellow = low profit.`)}
          </div>
        </div>

        {/* 3. cut to pack */}
        <div style={box}>
          <div style={secT}><span>{tr(`⑤ 🧵 கட் டு பேக் வரிகள்`, `⑤ 🧵 Cut to Pack lines`)}</span><span style={subT}>{tr(`₹ / பீஸ் — எல்லா சைஸுக்கும் பொது • 📏 = ஒரு சைஸுக்கு மட்டும் மாற்று ரேட் • புதிய வரிக்கு அந்த ஸ்டேஜின் "+ வரி"`, `₹ / Pc — common to all sizes • 📏 = alternate rate for one size only • for a new line use that stage's "+ Line"`)}</span></div>
          <datalist id="cost-line-names">{Array.from(new Set([...SAMPLE_LINES.map(l => l.name), ...Object.values(sheets).flatMap(sh => sh.lines.map(l => l.name))])).map(n => <option key={n} value={n} />)}</datalist>
          {COST_STAGES.map(st => {
            const idxs = lines.map((l, i) => ({ l, i })).filter(x => x.l.stage === st);
            const isOpen = !!openSt[st];
            return (
              <div key={st} style={{ border: '1px solid #e2e8f0', borderRadius: 8, marginBottom: 8, overflow: 'hidden' }}>
                <div onClick={() => setOpenSt(o => ({ ...o, [st]: !o[st] }))} style={{ cursor: 'pointer', background: isOpen ? '#e2e8f0' : '#f1f5f9', padding: '7px 12px', fontSize: 13, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span><b>{isOpen ? '▾' : '▸'} {st}</b> <span style={subT}>{tr(`• ${idxs.length} வரி`, `• ${idxs.length} line(s)`)}</span></span>
                  <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                    <b>{pSize ? `${pSize}: ₹ ${money(stageSumFor(cur, st, pSize))}` : ''}</b>
                    <button type="button" style={{ ...styles.primaryBtn, padding: '3px 10px', fontSize: 12 }} onClick={e => { e.stopPropagation(); addLineTo(st); }}>{tr(`+ வரி`, `+ Line`)}</button>
                  </span>
                </div>
                {isOpen && (
                  <div style={{ padding: '4px 10px 8px' }}>
                    {idxs.length === 0 && <div style={{ fontSize: 12, color: '#94a3b8', padding: '6px 2px' }}>{tr(`இந்த ஸ்டேஜில் வரி இல்லை — "+ வரி" அழுத்தவும்.`, `No lines in this stage — press "+ Line".`)}</div>}
                    {idxs.map(({ l, i }) => {
                      const hasOv = Object.values(l.sr).some(v => String(v) !== '');
                      return (
                        <div key={i} style={{ borderBottom: '1px solid #f1f5f9', padding: '4px 0', background: l.fresh ? '#f0fdf4' : 'transparent' }}>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <input list="cost-line-names" value={l.name} autoFocus={!!l.fresh} placeholder={tr('வரியின் பெயர்', 'Line name')} onChange={e => setLine(i, { name: e.target.value })} style={{ ...inp, flex: 1, minWidth: 120 }} />
                            <input type="number" min="0" step="any" value={l.rate} onChange={e => setLine(i, { rate: e.target.value })} style={{ ...inp, width: 80 }} />
                            {l.stage !== 'Overhead' && <input type="number" min="0" step="any" value={l.pp ?? ''} placeholder={tr('அளவு/பீஸ்', 'qty/pc')} title={tr('ஒரு பீஸுக்கு இந்தப் பொருள் எத்தனை (பட்டன் 4, லேபிள் 1…) — டிரிம்ஸ் வாங்கும் திட்டத்துக்கு. கூலி வரிகளுக்கு வேண்டாம்.', 'How many of this one piece uses (buttons 4, label 1…) — for the trims purchase plan. Leave empty for labour lines.')} onChange={e => setLine(i, { pp: e.target.value })} style={{ ...inp, width: 70, background: num(l.pp) > 0 ? '#ecfeff' : undefined }} />}
                            <button type="button" title={tr('சைஸ் வாரி மாற்று ரேட்', 'Size-wise alternate rate')} style={{ ...styles.secondaryBtn, padding: '4px 8px', background: hasOv ? '#fef3c7' : 'transparent' }} onClick={() => setLine(i, { open: !l.open })}>📏</button>
                            <button type="button" style={{ ...styles.dangerBtn, padding: '4px 8px' }} onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}>✕</button>
                          </div>
                          {l.open && sizes.length > 0 && (
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '6px 0 2px 4px' }}>
                              {sizes.map(z => (
                                <label key={z.size} style={{ fontSize: 12, color: '#475569', display: 'flex', flexDirection: 'column', gap: 2 }}>
                                  {z.size}
                                  <input type="number" min="0" step="any" value={l.sr[z.size] ?? ''} placeholder={l.rate || '0'} onChange={e => setLine(i, { sr: { ...l.sr, [z.size]: e.target.value } })} style={{ ...inp, width: 76 }} />
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={styles.secondaryBtn} onClick={() => setOpenSt(Object.fromEntries(COST_STAGES.map(x => [x, !COST_STAGES.every(y => openSt[y])])))}>{COST_STAGES.every(y => openSt[y]) ? tr('எல்லாவற்றையும் மூடு', 'Collapse all') : tr('எல்லாவற்றையும் விரி', 'Expand all')}</button>
            <button type="button" style={styles.secondaryBtn} onClick={() => setLines(SAMPLE_LINES.map((l: CostLine) => ({ name: l.name, stage: l.stage, rate: String(l.rate), sr: {} })))}>{tr(`மாதிரி வடிவத்தை மீண்டும் நிரப்பு`, `Refill the sample format`)}</button>
          </div>
        </div>

        {/* sticky save bar */}
        <div style={{ position: 'sticky', bottom: 0, background: '#0f172a', color: 'white', borderRadius: 10, padding: '10px 14px', display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
            {pSize && <span>{tr(`${pSize} • காஸ்டிங்`, `${pSize} • Costing`)} <b>₹ {money(iCost)}</b></span>}
            <span>{tr(`சிஸ்டம் விலை`, `System Price`)} <b>{nz(iSp)}</b></span><span>{tr(`கம்பெனி விலை`, `Company Price`)} <b>{nz(iCp)}</b></span><span>{tr(`டீலர் விலை`, `Dealer Price`)} <b>{nz(iDp)}</b></span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={styles.secondaryBtn} onClick={close}>{tr(`ரத்து`, `Cancel`)}</button>
            <button type="button" disabled={busy} onClick={save} style={styles.primaryBtn}>{busy ? tr('சேமிக்கிறது…', 'Saving…') : tr('💾 காஸ்ட் ஷீட் சேமி', '💾 Save Cost Sheet')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}


/** all-models price fixing table: bulk %, System→Company copy and inline Company Price / MRP entry */
function PricePanel({ rows, picked, onSaved }: { rows: CostSheet[]; picked: string[]; onSaved: () => void }) {
  const [p, setP] = useState(String(DEF_PRICE_PCT)); const [m, setM] = useState(String(DEF_MRP_PCT)); const [d, setD] = useState(String(DEF_DEALER_PCT));
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const targets = picked.length ? rows.filter(s => picked.includes(s.model)) : rows;
  const label = picked.length ? tr(`தேர்ந்த ${targets.length} மாடல்`, `Selected ${targets.length} model(s)`) : tr(`எல்லா ${targets.length} மாடல்`, `All ${targets.length} models`);
  const key = (s: CostSheet, size: string, f: 'cp' | 'cm') => `${s.model}|${size}|${f}`;
  const val = (s: CostSheet, size: string, f: 'cp' | 'cm') => { const k = key(s, size, f); if (k in draft) return draft[k]; const n = f === 'cp' ? companyPriceFor(s, size) : companyMrpFor(s, size); return n > 0 ? String(n) : ''; };
  const editable = (s: CostSheet) => !!(s.sizes && s.sizes.length);
  const nChanged = Object.keys(draft).length;

  const applyPct = async () => {
    if (busy || !targets.length) return;
    if ([p, m, d].some(v => !(num(v) > 0))) return notify(tr('விலை %, எம்ஆர்பி %, டீலர் % மூன்றும் 0-க்கு மேல் இருக்க வேண்டும்.', 'Price %, MRP % and Dealer % must all be above 0.'), 'err');
    if (!window.confirm(tr(`${label}-க்கு விலை ${p}% • எம்ஆர்பி ${m}% • டீலர் தள்ளுபடி ${d}% பொருத்தவா?
(கம்பெனி விலை / எம்ஆர்பி மாறாது; சிஸ்டம் விலைகள் மட்டும் மாறும்.)`, `Apply Price ${p}% • MRP ${m}% • Dealer Discount ${d}% to ${label}?
(Company Price / MRP will not change; only System prices change.)`))) return;
    setBusy(true);
    try { for (const s of targets) await saveCostSheet({ ...s, pricePct: num(p), mrpPct: num(m), dealerPct: num(d) }); notify(tr('% பொருத்தப்பட்டது.', '% applied.'), 'ok'); setDraft({}); onSaved(); }
    catch (e: any) { notify(tr('சேமிக்க முடியவில்லை: ', 'Could not save: ') + (e?.message || e), 'err'); }
    finally { setBusy(false); }
  };
  const copySys = (f: 'cp' | 'cm') => {
    const nd = { ...draft };
    targets.filter(editable).forEach(s => sheetSizes(s).forEach(z => { const v = f === 'cp' ? sysPriceFor(s, z.size) : sysMrpFor(s, z.size); if (v > 0) nd[key(s, z.size, f)] = String(v); }));
    setDraft(nd);
  };
  const saveDrafts = async () => {
    if (busy || !nChanged) return;
    if (Object.values(draft).some(v => num(v) < 0)) return notify(tr('விலை / எம்ஆர்பி எதிர்மறையாக இருக்க முடியாது.', 'Price / MRP cannot be negative.'), 'err');
    setBusy(true);
    try {
      for (const s of rows.filter(editable)) {
        if (!Object.keys(draft).some(k => k.startsWith(s.model + '|'))) continue;
        const sizes: SizeCost[] = (s.sizes || []).map(z => {
          const kp = key(s, z.size, 'cp'), km = key(s, z.size, 'cm');
          return { ...z, companyPrice: kp in draft ? num(draft[kp]) : z.companyPrice, companyMrp: km in draft ? num(draft[km]) : z.companyMrp };
        });
        await saveCostSheet({ ...s, sizes });
      }
      notify(tr('விலை / எம்ஆர்பி சேமிக்கப்பட்டது.', 'Price / MRP saved.'), 'ok'); setDraft({}); onSaved();
    } catch (e: any) { notify(tr('சேமிக்க முடியவில்லை: ', 'Could not save: ') + (e?.message || e), 'err'); }
    finally { setBusy(false); }
  };
  const small = (v: string, f: (x: string) => void, w = 64) => <input type="number" min="0" step="any" value={v} onChange={e => f(e.target.value)} style={{ ...styles.input, width: w }} />;
  const nzv = (n: number) => (n > 0 ? `₹ ${money(n)}` : '—');
  return (
    <div style={box}>
      <div style={{ fontWeight: 'bold', marginBottom: 8 }}>{tr(`💰 விலை நிர்ணயம் — எல்லா மாடல்`, `💰 Price setting — all models`)} <span style={{ fontWeight: 'normal', fontSize: 12, color: '#64748b' }}>{tr(`(மேலே மாடல்களைத் தேர்ந்தால் அவற்றுக்கு மட்டும்; இல்லையெனில் எல்லாவற்றுக்கும்)`, `(applies only to the models selected above; otherwise to all)`)}</span></div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end', marginBottom: 10 }}>
        <Field label={tr('விலை %', 'Price %')}>{small(p, setP)}</Field>
        <Field label={tr('டீலர் தள்ளுபடி %', 'Dealer Discount %')}>{small(d, setD)}</Field>
        <Field label={tr('எம்ஆர்பி %', 'MRP %')}>{small(m, setM)}</Field>
        <button type="button" disabled={busy} style={styles.primaryBtn} onClick={applyPct}>{tr(`${label}-க்குப் பொருத்து`, `Apply to ${label}`)}</button>
        <button type="button" style={styles.secondaryBtn} onClick={() => copySys('cp')}>{tr(`சிஸ்டம் → கம்பெனி விலை`, `System → Company Price`)}</button>
        <button type="button" style={styles.secondaryBtn} onClick={() => copySys('cm')}>{tr(`சிஸ்டம் → கம்பெனி எம்ஆர்பி`, `System → Company MRP`)}</button>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', minWidth: 980, borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: 12.5, fontVariantNumeric: 'tabular-nums' }}>
          <colgroup><col style={{ width: '14%' }} /><col style={{ width: '5%' }} /><col style={{ width: '7%' }} /><col style={{ width: '6.5%' }} /><col style={{ width: '8.5%' }} /><col style={{ width: '7%' }} /><col style={{ width: '6%' }} /><col style={{ width: '6.5%' }} /><col style={{ width: '7%' }} /><col style={{ width: '6%' }} /><col style={{ width: '6.5%' }} /><col style={{ width: '8.5%' }} /><col style={{ width: '6%' }} /></colgroup>
          <thead>
            <tr><th rowSpan={2} style={{ ...ph, textAlign: 'left' }}>{tr(`மாடல்`, `Model`)}</th><th rowSpan={2} style={{ ...ph, textAlign: 'left' }}>{tr(`சைஸ்`, `Size`)}</th><th rowSpan={2} style={ph}>{tr(`காஸ்டிங் ₹`, `Costing ₹`)}</th><th colSpan={2} style={gH('#2563eb')}>{tr(`விலை ₹`, `Price ₹`)}</th><th colSpan={2} style={gH('#047857')}>{tr(`லாபம் (டீலர் இல்லாமல்)`, `Profit (without dealer)`)}</th><th colSpan={3} style={gH('#0e7490')}>{tr(`டீலர்`, `Dealer`)}</th><th colSpan={3} style={gH('#be185d')}>{tr(`எம்ஆர்பி ₹ (அவுட்லெட் சில்லறை)`, `MRP ₹ (Outlet Retail)`)}</th></tr>
            <tr>{['System', 'Company', '₹ / Pc', '%', 'Price ₹', tr('லாபம் ₹', 'Profit ₹'), tr('லாபம் %', 'Profit %'), 'System', 'Company', 'Mark Down'].map(h => <th key={h} style={{ ...ph, fontSize: 11 }}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td style={{ padding: 10 }} colSpan={13}>{tr(`காஸ்ட் ஷீட் இல்லை.`, `No Cost Sheet.`)}</td></tr>}
            {rows.flatMap((s, si) => sheetSizes(s).map((z, zi) => {
              const c = totalCostFor(s, z.size), sp = sysPriceFor(s, z.size), sm = sysMrpFor(s, z.size), ed = editable(s);
              const cp = num(val(s, z.size, 'cp')), cm = num(val(s, z.size, 'cm')), dp = cp > 0 ? Math.round(cp * (1 - dealerPctOf(s) / 100)) : 0;
              const min = num(s.minMarginPct) > 0 ? num(s.minMarginPct) : DEFAULT_MIN_MARGIN;
              const bad = (cp > 0 && cp < c) || (dp > 0 && dp < c), thin = cp > 0 && (marginPct(cp, c) < min || marginPct(dp, c) < min);
              const pd: CSSProperties = { padding: '5px 6px', textAlign: 'right', whiteSpace: 'nowrap', borderBottom: '1px solid #e2e8f0', borderTop: zi === 0 ? '2px solid #cbd5e1' : undefined };
              const pin = (v: string, f: (x: string) => void) => <input type="number" min="0" step="any" value={v} onChange={e => f(e.target.value)} style={{ ...styles.input, width: '100%', height: 28, padding: '2px 6px', fontSize: 12.5, textAlign: 'right', boxSizing: 'border-box' }} />;
              return (
                <tr key={s.model + z.size} style={{ background: bad ? '#fee2e2' : thin ? '#fef3c7' : si % 2 ? '#f8fafc' : 'transparent' }}>
                  <td style={{ ...pd, textAlign: 'left', fontWeight: 700, whiteSpace: 'normal', overflow: 'hidden', textOverflow: 'ellipsis' }} title={s.model}>{zi === 0 ? s.model : ''}</td>
                  <td style={{ ...pd, textAlign: 'left' }}>{z.size === 'ALL' ? <span style={{ color: '#b45309' }} title={tr('பழைய ஒற்றைப் பயன்பாடு — ✏️ திருத்தி சைஸ் வாரியாக அமைக்கவும்', 'Old single consumption — ✏️ edit and set size-wise')}>{tr(`ஒற்றை`, `Single`)}</span> : z.size}</td>
                  <td style={pd}>{rm(c)}</td>
                  <td style={pd}>{ri(sp)}</td>
                  <td style={pd}>{ed ? pin(val(s, z.size, 'cp'), v => setDraft(x => ({ ...x, [key(s, z.size, 'cp')]: v }))) : ri(cp)}</td>
                  <td style={pd}>{cp > 0 ? money(cp - c) : '—'}</td>
                  <td style={{ ...pd, fontWeight: 700 }}>{cp > 0 ? `${marginPct(cp, c).toFixed(1)}%` : '—'}</td>
                  <td style={{ ...pd, fontWeight: 700 }}>{ri(dp)}</td>
                  <td style={pd}>{dp > 0 ? money(dp - c) : '—'}</td>
                  <td style={{ ...pd, fontWeight: 700 }}>{dp > 0 ? `${marginPct(dp, c).toFixed(1)}%` : '—'}</td>
                  <td style={pd}>{ri(sm)}</td>
                  <td style={pd}>{ed ? pin(val(s, z.size, 'cm'), v => setDraft(x => ({ ...x, [key(s, z.size, 'cm')]: v }))) : ri(cm)}</td>
                  <td style={pd}>{cp > 0 && cm > 0 ? `${markDownPct(cp, cm).toFixed(1)}%` : '—'}</td>
                </tr>
              );
            }))}
          </tbody>
        </table>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" disabled={busy || !nChanged} style={{ ...styles.primaryBtn, opacity: nChanged ? 1 : 0.5 }} onClick={saveDrafts}>{tr(`💾 மாற்றங்களைச் சேமி (${nChanged})`, `💾 Save changes (${nChanged})`)}</button>
        {nChanged > 0 && <button type="button" style={styles.secondaryBtn} onClick={() => setDraft({})}>{tr(`↺ ரத்து`, `↺ Cancel`)}</button>}
        <span style={{ fontSize: 12, color: '#64748b' }}>{tr(`டீலர் விலை = கம்பெனி விலை − டீலர் %. எம்ஆர்பி = சொந்த அவுட்லெட் சில்லறைக்கு மட்டும். மார்க் டவுன் % = கம்பெனி விலை, எம்ஆர்பியை விட எத்தனை % குறைவு. சிவப்பு = நஷ்டம், மஞ்சள் = லாபம் குறைவு.`, `Dealer Price = Company Price − Dealer %. MRP = only for own outlet retail. Mark Down % = by what % Company Price is below MRP. Red = loss, yellow = low profit.`)}</span>
      </div>
    </div>
  );
}

export default function CostSheetEditor() {
  const [sheets, setSheets] = useState<Record<string, CostSheet>>({});
  const [models, setModels] = useState<string[]>([]);
  const [cut, setCut] = useState<CutInfo>({ sizes: {}, rate: {} });
  const [form, setForm] = useState<string | null>(null); // null = closed, '' = new
  const [view, setView] = useState<CostSheet | null>(null);
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<string[]>([]);
  const [cmp, setCmp] = useState(false);

  const reload = () => loadCostSheets().then(setSheets).catch(() => undefined);
  useEffect(() => {
    reload();
    Promise.all([
      fetchAll('pommys_cutting_batches', 'batch_code,product_model,selected_fabrics_json,size_pieces_json', undefined, 'batch_code').catch(() => []),
      fetchAll('pommys_production_wip', 'model_name').catch(() => []),
      fetchAll('pommys_ready_stock', 'model_name').catch(() => []),
      fetchAll('pommys_fabric_stock', 'id,rate_per_meter').catch(() => [])
    ]).then(([c, w, r, st]) => {
      const set = new Set<string>();
      [...c.map((x: any) => x.product_model), ...w.map((x: any) => x.model_name), ...r.map((x: any) => x.model_name)]
        .forEach(x => { const m = parseModelLabel(String(x || '')).model; if (m && m !== '-') set.add(m); });
      setModels(Array.from(set).sort());
      const stockRate = new Map<string, number>(st.map((x: any) => [String(x.id), num(x.rate_per_meter)]));
      const sizes: Record<string, Set<string>> = {}; const rate: CutInfo['rate'] = {};
      c.forEach((b: any) => {
        const k = modelKey(String(b.product_model || '')); if (!k) return;
        asArr(b.size_pieces_json).forEach(z => { const s = String(z.size || '').trim(); if (s && s !== '-' && s !== 'Free') (sizes[k] ||= new Set()).add(s); });
        let m = 0, v = 0;
        asArr(b.selected_fabrics_json).forEach(f => { const mt = num(f.issueMeters); const rt = num(f.rate) || stockRate.get(String(f.stockId)) || 0; if (mt > 0 && rt > 0) { m += mt; v += mt * rt; } });
        if (m > 0 && (!rate[k] || String(b.batch_code) > rate[k].code)) rate[k] = { rate: r3(v / m), code: String(b.batch_code) };
      });
      setCut({ sizes: Object.fromEntries(Object.entries(sizes).map(([k, s]) => [k, Array.from(s).sort(sortSizes)])), rate });
    });
  }, []);

  const del = async (m: string) => {
    try {
      const imp = await costSheetImpact(m);
      if (!askDelete(`${m} Cost Sheet`, imp, tr('உறுதியாக நீக்கவா?', 'Delete for sure?'))) return;
      await deleteCostSheet(m, imp.lines); await reload();
    } catch (e: any) { notify(tr('நீக்க முடியவில்லை: ', 'Could not delete: ') + (e?.message || e), 'err'); }
  };
  const missing = models.filter(m => !sheets[modelKey(m)]);
  const all = (Object.values(sheets) as CostSheet[]).sort((a, b) => a.model.localeCompare(b.model));
  const sorted = all.filter(s => !q.trim() || s.model.toLowerCase().includes(q.trim().toLowerCase()));
  const warnOf = (s: CostSheet) => sheetWarnings(s, cut.rate[modelKey(s.model)]?.rate);
  const warnCount = all.filter(s => warnOf(s).length > 0).length;
  const sizesOf = (s: CostSheet) => sheetSizes(s).map(z => z.size);
  const col = (s: CostSheet, f: (s: CostSheet, z: string) => number) => sizesOf(s).map(z => f(s, z));

  const listDoc: ShareDoc = {
    title: 'Cost Sheets', subtitle: `${sorted.length} Models`,
    headers: ['S.No', 'Model', 'Sizes', 'Costing ₹', 'System Price', 'Company Price', 'Dealer Price', 'System MRP', 'Company MRP', tr('தேதி', 'Date')],
    rows: sorted.map((x, i) => [i + 1, x.model, sizesOf(x).join(' '), rng(col(x, totalCostFor), n => money(n)), rng(col(x, sysPriceFor), n => String(n)), rng(col(x, companyPriceFor), n => String(n)), rng(col(x, dealerPriceFor), n => String(n)), rng(col(x, sysMrpFor), n => String(n)), rng(col(x, companyMrpFor), n => String(n)), x.updated ? fmtDate(dOf(x.updated)) : '-'])
  };
  // customer-safe price list: only company price / MRP, never costing
  const priceDoc: ShareDoc = {
    title: 'Price List (Company Price & MRP)', subtitle: fmtDate(todayStr()),
    headers: ['Model', 'Size', 'Price ₹', 'MRP ₹'],
    rows: all.flatMap(s => sheetSizes(s).filter(z => companyPriceFor(s, z.size) > 0).map(z => [s.model, z.size === 'ALL' ? 'All Sizes' : z.size, companyPriceFor(s, z.size), companyMrpFor(s, z.size) || '-']))
  };
  const dealerDoc: ShareDoc = {
    title: 'Dealer Price List', subtitle: fmtDate(todayStr()),
    headers: ['Model', 'Size', 'Dealer Price ₹'],
    rows: all.flatMap(s => sheetSizes(s).filter(z => dealerPriceFor(s, z.size) > 0).map(z => [s.model, z.size === 'ALL' ? 'All Sizes' : z.size, dealerPriceFor(s, z.size)]))
  };
  const viewDoc = (v: CostSheet): ShareDoc => {
    const rows: (string | number)[][] = []; let n = 0;
    COST_STAGES.forEach(st => {
      v.lines.filter(l => l.stage === st).forEach(l => {
        const ov = Object.entries(l.sizeRates || {}).map(([k, x]) => `${k} ₹${x}`).join(', ');
        rows.push([++n, st, l.name, money(num(l.rate)), ov || '-']);
      });
    });
    return {
      title: `${v.model} — Cost Sheet`,
      subtitle: `Cloth Rate ₹ ${money(v.clothRate)} / M${v.updated ? ` • ${fmtDate(dOf(v.updated))}` : ''}`,
      headers: [tr('வ.எண்', 'S.No'), tr('ஸ்டேஜ்', 'Stage'), tr('பொருள்', 'Item'), tr('ரேட் ₹', 'Rate ₹'), tr('சைஸ் மாற்று', 'Switch size')], rows,
      footer: sheetSizes(v).map(z => `${z.size}: ${money(consFor(v, z.size))} M • Cloth ₹ ${money(clothCostFor(v, z.size))} • Cut to Pack ₹ ${money(cutToPackFor(v, z.size))} • Costing ₹ ${money(totalCostFor(v, z.size))} • System ${sysPriceFor(v, z.size) || '-'} / Company ${companyPriceFor(v, z.size) || '-'} / Dealer ${dealerPriceFor(v, z.size) || '-'} • MRP System ${sysMrpFor(v, z.size) || '-'} / Company ${companyMrpFor(v, z.size) || '-'}`)
    };
  };
  const togglePick = (m: string) => setPick(p => p.includes(m) ? p.filter(x => x !== m) : p.length >= 3 ? p : [...p, m]);
  const cmpSheets = pick.map(m => sheets[modelKey(m)]).filter(Boolean);
  const minOf = (s: CostSheet) => { const v = sheetSizes(s).map(z => marginPct(companyPriceFor(s, z.size), totalCostFor(s, z.size))).filter(x => x > 0); return v.length ? Math.min(...v) : 0; };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" style={styles.primaryBtn} onClick={() => setForm('')}>{tr(`➕ புதிய காஸ்ட் ஷீட்`, `➕ New Cost Sheet`)}</button>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={tr('🔍 மாடல் தேடு', '🔍 Search Model')} style={{ ...styles.input, width: 180, height: 38, padding: '6px 10px' }} />
          <button type="button" disabled={pick.length < 2} style={{ ...styles.secondaryBtn, opacity: pick.length < 2 ? 0.5 : 1 }} onClick={() => setCmp(true)}>{tr(`⚖️ ஒப்பிடு (${pick.length}/3)`, `⚖️ Compare (${pick.length}/3)`)}</button>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {([['Cost Sheet', all.length, '#2563eb'], [tr('விலை நிர்ணயம்', 'Price setting'), all.filter(x => sheetSizes(x).some(z => companyPriceFor(x, z.size) > 0)).length, '#047857'], [tr('காஸ்டிங் இல்லை', 'No costing'), missing.length, '#b45309'], [tr('⚠️ எச்சரிக்கை', '⚠️ Warning'), warnCount, '#dc2626']] as [string, number, string][]).map(([t, n, c]) => (
            <span key={t} style={{ background: '#fff', border: `1px solid ${c}55`, color: c, borderRadius: 999, padding: '4px 12px', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>{t}: <b style={{ fontSize: 14 }}>{n}</b></span>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        {missing.length > 0 ? (
          <div style={{ background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 8, padding: '4px 10px', fontSize: 12, display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
            <span>{tr(`⚠️ காஸ்டிங் போடாத மாடல்:`, `⚠️ Models without costing:`)}</span>{missing.map(m => <button key={m} type="button" onClick={() => setForm(m)} style={{ ...styles.secondaryBtn, padding: '2px 9px', fontSize: 12 }}>{m}</button>)}
          </div>
        ) : <span />}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: '#64748b' }}>{tr(`📋 விலைப் பட்டியல்`, `📋 Price List`)}</span><ShareBar compact doc={priceDoc} disabled={priceDoc.rows.length === 0} />
          <span style={{ fontSize: 12, color: '#64748b' }}>{tr(`🤝 டீலர் பட்டியல்`, `🤝 Dealer List`)}</span><ShareBar compact doc={dealerDoc} disabled={dealerDoc.rows.length === 0} />
        </div>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, fontVariantNumeric: 'tabular-nums' }}>
          <thead><tr>{[['', 'center'], ['#', 'center'], ['Model', 'left'], ['Size', 'left'], ['Costing ₹', 'right'], ['System ₹', 'right'], ['Company ₹', 'right'], ['Dealer ₹', 'right'], ['Sys MRP', 'right'], ['Co. MRP', 'right'], [tr('எச்சரிக்கை', 'Warning'), 'left'], [tr('தேதி', 'Date'), 'center'], ['', 'center']].map(([h, al], i) => <th key={i} style={{ ...ph, textAlign: al as any }}>{h}</th>)}</tr></thead>
          <tbody>
            {sorted.length === 0 && <tr><td style={{ padding: 12 }} colSpan={13}>{all.length ? tr('தேடலுக்குப் பொருந்தும் மாடல் இல்லை.', 'No model matches the search.') : tr('இன்னும் காஸ்ட் ஷீட் இல்லை — "➕ புதிய காஸ்ட் ஷீட்" அழுத்தவும்.', 'No Cost Sheet yet — press "➕ New Cost Sheet".')}</td></tr>}
            {sorted.map((s, idx) => {
              const w = warnOf(s);
              const td: CSSProperties = { padding: '6px 8px', borderBottom: '1px solid #e2e8f0', whiteSpace: 'nowrap', textAlign: 'right' };
              return (
                <tr key={s.model} style={{ background: idx % 2 ? '#f8fafc' : 'transparent' }}>
                  <td style={{ ...td, textAlign: 'center' }}><input type="checkbox" checked={pick.includes(s.model)} onChange={() => togglePick(s.model)} title={tr('ஒப்பிட', 'Compare')} /></td>
                  <td style={{ ...td, textAlign: 'center' }}>{idx + 1}</td>
                  <td style={{ ...td, textAlign: 'left', whiteSpace: 'normal', fontWeight: 700, minWidth: 150 }}>{s.model}</td>
                  <td style={{ ...td, textAlign: 'left', maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis' }} title={sizesOf(s).join(' ')}>{s.sizes && s.sizes.length ? sizesOf(s).join(' ') : <span style={{ color: '#b45309' }} title={tr('பழைய ஒற்றைப் பயன்பாடு — ✏️ திருத்தி சைஸ் வாரியாக மாற்றவும்', 'Old single consumption — ✏️ edit and change size-wise')}>{tr(`ஒற்றை`, `Single`)}</span>}</td>
                  <td style={{ ...td, fontWeight: 700 }}>{rng(col(s, totalCostFor), n => money(n))}</td>
                  <td style={td}>{rng(col(s, sysPriceFor))}</td>
                  <td style={td}>{rng(col(s, companyPriceFor))}</td>
                  <td style={td}>{rng(col(s, dealerPriceFor))}</td>
                  <td style={td}>{rng(col(s, sysMrpFor))}</td>
                  <td style={td}>{rng(col(s, companyMrpFor))}</td>
                  <td style={{ ...td, textAlign: 'left', fontSize: 11, color: '#b45309', maxWidth: 190, overflow: 'hidden', textOverflow: 'ellipsis' }} title={w.join('\n')}>{w.length ? `⚠️ ${w[0]}${w.length > 1 ? ` (+${w.length - 1})` : ''}` : <span style={{ color: '#059669' }}>✓</span>}</td>
                  <td style={{ ...td, textAlign: 'center' }}>{s.updated ? fmtDate(dOf(s.updated)) : '-'}</td>
                  <td style={{ ...td, textAlign: 'center' }}><span style={{ display: 'inline-flex', gap: 4 }}><button type="button" title={tr('பார்க்க', 'View')} style={{ ...styles.secondaryBtn, padding: '3px 7px' }} onClick={() => setView(s)}>👁️</button><button type="button" title={tr('திருத்த', 'Edit')} style={{ ...styles.secondaryBtn, padding: '3px 7px' }} onClick={() => setForm(s.model)}>✏️</button><button type="button" title={tr('நீக்க', 'Delete')} style={{ ...styles.dangerBtn, padding: '3px 7px' }} onClick={() => del(s.model)}>🗑️</button></span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><ShareBar doc={listDoc} /></div>

      <PricePanel rows={sorted} picked={pick} onSaved={reload} />

      {form !== null && <SheetForm key={form || '__new'} initialModel={form} sheets={sheets} models={models} cut={cut} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload(); }} />}

      {cmp && (
        <div onClick={() => setCmp(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.75)', zIndex: 1600, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 14 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 10, padding: 16, maxWidth: 900, width: '100%', maxHeight: '88vh', overflow: 'auto' }}>
            <h4 style={{ margin: '0 0 10px 0' }}>{tr(`⚖️ மாடல் ஒப்பீடு`, `⚖️ Model comparison`)}</h4>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ background: '#1e293b', color: 'white' }}><th style={styles.thSub} />{cmpSheets.map(s => <th key={s.model} style={styles.thSub}>{s.model}</th>)}</tr></thead>
              <tbody>
                {([
                  ['Sizes', (s: CostSheet) => s.sizes && s.sizes.length ? sizesOf(s).join(' ') : tr('ஒற்றை', 'Single')],
                  ['Cloth Rate / M', (s: CostSheet) => `₹ ${money(s.clothRate)}`],
                  ['Consumption (M)', (s: CostSheet) => rng(col(s, consFor), n => String(r3(n)))],
                  ['Cloth ₹ / Pc', (s: CostSheet) => rng(col(s, clothCostFor))],
                  ['Cut to Pack ₹', (s: CostSheet) => rng(col(s, cutToPackFor))],
                  ['Costing', (s: CostSheet) => rng(col(s, totalCostFor))],
                  ['Company Price', (s: CostSheet) => rng(col(s, companyPriceFor))],
                  ['Dealer Price', (s: CostSheet) => rng(col(s, dealerPriceFor))],
                  ['Company MRP', (s: CostSheet) => rng(col(s, companyMrpFor))],
                  [tr('குறைந்த லாபம் % (சைஸ் வாரி)', 'Lowest margin % (size-wise)'), (s: CostSheet) => minOf(s) > 0 ? `${minOf(s).toFixed(1)}%` : '—']
                ] as [string, (s: CostSheet) => string][]).map(([lbl, f]) => (
                  <tr key={lbl} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{lbl}</td>{cmpSheets.map(s => <td key={s.model} style={styles.td}>{f(s)}</td>)}</tr>
                ))}
              </tbody>
            </table>
            <div style={{ marginTop: 10 }}><button type="button" style={styles.secondaryBtn} onClick={() => setCmp(false)}>{tr(`மூடு`, `Close`)}</button></div>
          </div>
        </div>
      )}

      {view && (
        <div onClick={() => setView(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.75)', zIndex: 1600, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 14 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 16, maxWidth: 1000, width: '100%', maxHeight: '90vh', overflow: 'auto', textAlign: 'left' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
              <h4 style={{ margin: 0 }}>{tr(`👁️ ${view.model} — காஸ்ட் ஷீட்`, `👁️ ${view.model} — Cost Sheet`)}</h4>
              <span style={{ fontSize: 12, color: '#64748b' }}>{tr(`துணி ரேட்`, `Cloth Rate`)} <b style={{ color: '#0f172a' }}>₹ {money(view.clothRate)} / M</b>{view.updated && <> {tr(`• கடைசி மாற்றம்: ${fmtDate(dOf(view.updated))}`, `• Last changed: ${fmtDate(dOf(view.updated))}`)}</>}</span>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: 12.5, fontVariantNumeric: 'tabular-nums', marginBottom: 12 }}>
              <thead><tr>{['Size', 'M / Pc', 'Cloth ₹', 'Cut-Pack ₹', 'Costing ₹', 'Sys Price', 'Co. Price', 'Dealer', 'Sys MRP', 'Co. MRP'].map((h, i) => <th key={h} style={{ ...ph, textAlign: i === 0 ? 'left' : 'right' }}>{h}</th>)}</tr></thead>
              <tbody>{sheetSizes(view).map((z, zi) => {
                const pd: CSSProperties = { padding: '5px 6px', textAlign: 'right', whiteSpace: 'nowrap', borderBottom: '1px solid #e2e8f0', background: zi % 2 ? '#f8fafc' : 'transparent' };
                return (
                  <tr key={z.size}>
                    <td style={{ ...pd, textAlign: 'left', fontWeight: 700 }}>{z.size}</td><td style={pd}>{money(consFor(view, z.size))}</td><td style={pd}>{money(clothCostFor(view, z.size))}</td><td style={pd}>{money(cutToPackFor(view, z.size))}</td>
                    <td style={{ ...pd, fontWeight: 700 }}>{money(totalCostFor(view, z.size))}</td><td style={pd}>{ri(sysPriceFor(view, z.size))}</td><td style={pd}>{ri(companyPriceFor(view, z.size))}</td><td style={pd}>{ri(dealerPriceFor(view, z.size))}</td><td style={pd}>{ri(sysMrpFor(view, z.size))}</td><td style={pd}>{ri(companyMrpFor(view, z.size))}</td>
                  </tr>
                );
              })}</tbody>
            </table>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 10 }}>
              {COST_STAGES.map(st => {
                const ls = view.lines.filter(l => l.stage === st);
                if (ls.length === 0) return null;
                return (
                  <div key={st} style={{ border: '1px solid #e2e8f0', borderRadius: 8, overflow: 'hidden' }}>
                    <div style={{ background: '#e2e8f0', padding: '4px 10px', fontWeight: 700, fontSize: 12.5, display: 'flex', justifyContent: 'space-between' }}><span>{st}</span><span>₹ {money(ls.reduce((a, l) => a + lineRate(l), 0))}</span></div>
                    {ls.map((l, i) => <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '2px 10px', fontSize: 12, borderBottom: '1px solid #f1f5f9' }}><span>{l.name}{l.sizeRates && Object.keys(l.sizeRates).length > 0 && <span style={{ color: '#b45309', fontSize: 10.5 }}> ({Object.entries(l.sizeRates).map(([k, x]) => `${k} ₹${x}`).join(', ')})</span>}</span><span style={{ fontVariantNumeric: 'tabular-nums' }}>{money(num(l.rate))}</span></div>)}
                  </div>
                );
              })}
            </div>
            <div style={{ marginTop: 12 }}><ShareBar compact doc={viewDoc(view)} onClose={() => setView(null)} /></div>
          </div>
        </div>
      )}
    </div>
  );
}
