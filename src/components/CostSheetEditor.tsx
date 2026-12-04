import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { fetchAll } from '../lib/supabase';
import { fmtDate, money, num, parseModelLabel, r3 } from '../lib/helpers';
import {
  COST_STAGES, DEFAULT_MIN_MARGIN, SAMPLE_LINES, clothCostFor, companyMrpFor, companyPriceFor, consFor, cutToPackFor, dealerPct, deleteCostSheet,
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

/** saved time is UTC; show the local (IST) calendar day */
const dOf = (iso?: string) => { const d = new Date(String(iso || '')); return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-CA'); };
const asArr = (v: any): any[] => { if (Array.isArray(v)) return v; try { const j = typeof v === 'string' ? JSON.parse(v) : null; return Array.isArray(j) ? j : []; } catch { return []; } };
const rng = (vals: number[], f: (n: number) => string = n => `₹ ${money(n)}`) => {
  const v = vals.filter(x => x > 0); if (!v.length) return '-';
  const a = Math.min(...v), b = Math.max(...v); return a === b ? f(a) : `${f(a)} – ${f(b)}`;
};
const SEG = ['#2563eb', '#f59e0b', '#10b981', '#8b5cf6', '#ec4899', '#64748b'];
const box: CSSProperties = { border: '1px solid #cbd5e1', borderRadius: 10, padding: 14, background: '#fff' };

interface CutInfo { sizes: Record<string, string[]>; rate: Record<string, { rate: number; code: string }> }
interface FLine { name: string; stage: CostStage; rate: string; sr: Record<string, string>; open?: boolean }
interface FSize { size: string; cons: string; cp: string; cm: string }

const sheetToForm = (s: CostSheet | undefined, cut: string[]) => {
  const lines: FLine[] = (s ? s.lines : SAMPLE_LINES).map(l => ({ name: l.name, stage: l.stage, rate: String(l.rate), sr: Object.fromEntries(Object.entries(l.sizeRates || {}).map(([k, v]) => [k, String(v)])) }));
  let sizes: FSize[] = [];
  let legacy = false;
  if (s && s.sizes && s.sizes.length) sizes = s.sizes.map(z => ({ size: z.size, cons: String(z.consumption || ''), cp: num(z.companyPrice) > 0 ? String(z.companyPrice) : '', cm: num(z.companyMrp) > 0 ? String(z.companyMrp) : '' }));
  else if (s) { // older single-consumption sheet → seed sizes from what was cut
    legacy = true;
    const ks = cut.length ? cut : ['Free'];
    sizes = ks.map(k => ({ size: k, cons: String(s.consumption || ''), cp: num(s.companyPrice) > 0 ? String(s.companyPrice) : '', cm: num(s.companyMrp) > 0 ? String(s.companyMrp) : '' }));
  } else sizes = cut.map(k => ({ size: k, cons: '', cp: '', cm: '' }));
  sizes.sort((a, b) => sortSizes(a.size, b.size));
  return { lines, sizes, legacy };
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
  const [pricePct, setPricePct] = useState(num(existing?.pricePct) > 0 ? String(existing?.pricePct) : '');
  const [mrpPct, setMrpPct] = useState(num(existing?.mrpPct) > 0 ? String(existing?.mrpPct) : '');
  const [minMargin, setMinMargin] = useState(num(existing?.minMarginPct) > 0 ? String(existing?.minMarginPct) : '');
  const [preview, setPreview] = useState('');
  const [delta, setDelta] = useState('5');
  const [otherSize, setOtherSize] = useState('');
  const [newName, setNewName] = useState(''); const [newStage, setNewStage] = useState<CostStage>('Stitching'); const [newRate, setNewRate] = useState('');
  const [busy, setBusy] = useState(false);
  const snap = (m = model, c = clothRate, z = sizes, l = lines, p = pricePct, q = mrpPct, mm = minMargin) => JSON.stringify([m, c, z, l.map(x => ({ ...x, open: undefined })), p, q, mm]);
  const [base] = useState(() => snap());

  const cur: CostSheet = useMemo(() => {
    const szRows: SizeCost[] = sizes.map(z => ({ size: z.size, consumption: num(z.cons), companyPrice: num(z.cp), companyMrp: num(z.cm) }));
    const pos = szRows.filter(z => z.consumption > 0);
    return {
      model, clothRate: num(clothRate), consumption: pos.length ? r3(pos.reduce((a, z) => a + z.consumption, 0) / pos.length) : 0,
      lines: lines.map(l => ({ name: l.name, stage: l.stage, rate: num(l.rate), sizeRates: Object.fromEntries(Object.entries(l.sr).filter(([k, v]) => String(v) !== '' && sizes.some(z => z.size === k)).map(([k, v]) => [k, num(v)])) })),
      sizes: szRows, pricePct: num(pricePct), mrpPct: num(mrpPct), minMarginPct: num(minMargin)
    };
  }, [model, clothRate, sizes, lines, pricePct, mrpPct, minMargin]);

  const minM = num(minMargin) > 0 ? num(minMargin) : DEFAULT_MIN_MARGIN;
  const pSize = sizes.some(z => z.size === preview) ? preview : (sizes[0]?.size || '');
  const upSize = (size: string, patch: Partial<FSize>) => setSizes(p => p.map(z => z.size === size ? { ...z, ...patch } : z));
  const toggleSize = (sz: string) => setSizes(p => p.some(z => z.size === sz) ? p.filter(z => z.size !== sz) : [...p, { size: sz, cons: '', cp: '', cm: '' }].sort((a, b) => sortSizes(a.size, b.size)));
  const addOther = () => { const v = otherSize.trim(); if (!v) return; if (!sizes.some(z => z.size.toUpperCase() === v.toUpperCase())) toggleSize(v); setOtherSize(''); };
  const setLine = (i: number, patch: Partial<FLine>) => setLines(ls => ls.map((l, j) => j === i ? { ...l, ...patch } : l));
  const addLine = () => {
    if (!newName.trim()) return notify('வரியின் பெயர் தேவை (எ.கா. Zip).', 'err');
    setLines(ls => [...ls, { name: newName.trim(), stage: newStage, rate: String(num(newRate)), sr: {} }]); setNewName(''); setNewRate('');
  };
  const dirty = snap() !== base;
  const close = () => { if (dirty && !window.confirm('மாற்றங்கள் சேமிக்கப்படவில்லை. மூடவா?')) return; onClose(); };
  const loadExisting = () => { const s = sheets[modelKey(model)]; if (!s) return; const f = sheetToForm(s, cut.sizes[modelKey(model)] || []); setModel(s.model); setClothRate(String(s.clothRate)); setSizes(f.sizes); setLines(f.lines); setPricePct(num(s.pricePct) > 0 ? String(s.pricePct) : ''); setMrpPct(num(s.mrpPct) > 0 ? String(s.mrpPct) : ''); setMinMargin(num(s.minMarginPct) > 0 ? String(s.minMarginPct) : ''); };
  const editing = !!existing;
  const clash = !editing && model.trim() && sheets[modelKey(model)];

  const save = async () => {
    if (busy) return;
    if (!model.trim()) return notify('Model பெயர் தேவை.', 'err');
    if (!(num(clothRate) > 0)) return notify('Cloth Rate தேவை.', 'err');
    if (sizes.length === 0) return notify('குறைந்தது ஒரு Size தேர்வு செய்யவும்.', 'err');
    const noCons = sizes.filter(z => !(num(z.cons) > 0)).map(z => z.size);
    if (noCons.length) return notify(`Consumption தேவை: ${noCons.join(', ')}`, 'err');
    if (lines.some(l => !l.name.trim())) return notify('எல்லா வரிக்கும் பெயர் தேவை.', 'err');
    if (lines.some(l => num(l.rate) < 0 || Object.values(l.sr).some(v => num(v) < 0))) return notify('Rate எதிர்மறையாக இருக்க முடியாது.', 'err');
    if ([pricePct, mrpPct, minMargin, ...sizes.flatMap(z => [z.cp, z.cm])].some(v => num(v) < 0)) return notify('Price / MRP / % எதிர்மறையாக இருக்க முடியாது.', 'err');
    setBusy(true);
    try {
      await saveCostSheet({ ...cur, model: model.trim(), companyPrice: undefined, companyMrp: undefined, pricePct: num(pricePct) || undefined, mrpPct: num(mrpPct) || undefined, minMarginPct: num(minMargin) || undefined });
      notify('Cost Sheet சேமிக்கப்பட்டது. Report-களில் Value தானாக வரும்.', 'ok'); onSaved();
    } catch (e: any) { notify('சேமிக்க முடியவில்லை: ' + (e?.message || e), 'err'); }
    finally { setBusy(false); }
  };

  const numIn = (v: string, f: (x: string) => void, ph = '', w?: number) => <input type="number" min="0" step="any" value={v} placeholder={ph} onChange={e => f(e.target.value)} style={{ ...styles.input, ...(w ? { width: w } : {}) }} />;
  const nz = (n: number) => (n > 0 ? `₹ ${money(n)}` : '—');

  // ----- insights for the preview size
  const iCost = pSize ? totalCostFor(cur, pSize) : 0;
  const iCloth = pSize ? clothCostFor(cur, pSize) : 0;
  const iSp = pSize ? sysPriceFor(cur, pSize) : 0, iSm = pSize ? sysMrpFor(cur, pSize) : 0;
  const iCp = pSize ? companyPriceFor(cur, pSize) : 0, iCm = pSize ? companyMrpFor(cur, pSize) : 0;
  const segs = [{ n: 'Cloth', v: iCloth }, ...COST_STAGES.map(st => ({ n: st, v: pSize ? stageSumFor(cur, st, pSize) : 0 }))].filter(x => x.v > 0);
  const steps = [{ n: 'Costing', v: iCost, c: '#64748b' }, { n: 'System Price', v: iSp, c: '#2563eb' }, { n: 'Company Price', v: iCp, c: '#059669' }, { n: 'System MRP', v: iSm, c: '#7c3aed' }, { n: 'Company MRP', v: iCm, c: '#db2777' }];
  const maxStep = Math.max(1, ...steps.map(s => s.v));
  const sellBase = iCp > 0 ? iCp : iSp;
  const dl = num(delta), extraCost = pSize ? consFor(cur, pSize) * dl : 0;
  const warns = sheetWarnings(cur, cut.rate[modelKey(model)]?.rate);

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.75)', zIndex: 1500, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: 10, overflowY: 'auto' }}>
      <div style={{ background: '#f8fafc', borderRadius: 12, width: '100%', maxWidth: 1180, display: 'flex', flexDirection: 'column', gap: 14, padding: 16, marginBottom: 80, position: 'relative' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <h3 style={{ margin: 0 }}>{editing ? `✏️ ${existing?.model} — Cost Sheet` : '➕ புதிய Cost Sheet'}</h3>
          <button type="button" style={styles.secondaryBtn} onClick={close}>✕ மூடு</button>
        </div>

        {/* 1. basics */}
        <div style={{ ...box, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12, alignItems: 'end' }}>
          <Field label="Model">
            <input list="cost-models" value={model} disabled={editing} onChange={e => setModel(e.target.value)} style={styles.input} placeholder="Model பெயர்" />
            <datalist id="cost-models">{models.map(m => <option key={m} value={m} />)}</datalist>
          </Field>
          <Field label="Cloth Rate / Meter (₹)">{numIn(clothRate, setClothRate)}</Field>
          <Field label={`குறைந்தபட்ச லாப % (எச்சரிக்கைக்கு, இயல்பு ${DEFAULT_MIN_MARGIN})`}>{numIn(minMargin, setMinMargin, String(DEFAULT_MIN_MARGIN))}</Field>
          {clash && <div style={{ fontSize: 12, color: '#b45309' }}>ℹ️ இந்த Model-க்கு Cost Sheet ஏற்கனவே உள்ளது. <button type="button" style={{ ...styles.secondaryBtn, padding: '3px 8px', fontSize: 11 }} onClick={loadExisting}>அதை ஏற்று</button></div>}
        </div>
        {init.legacy && <div style={{ background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 8, padding: '8px 12px', fontSize: 13 }}>ℹ️ இது பழைய ஒற்றை-Consumption Cost Sheet. இப்போது அந்த மதிப்பு எல்லா Size-க்கும் நிரப்பப்பட்டுள்ளது. ஒவ்வொரு Size-க்கும் சரியான Consumption-ஐ மாற்றி சேமிக்கவும்.</div>}

        {/* 2. sizes + consumption */}
        <div style={box}>
          <div style={{ fontWeight: 'bold', marginBottom: 8 }}>📏 Size வாரி Consumption (Meter / Pc)</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
            {Array.from(new Set([...masters.sizes, ...sizes.map(z => z.size)])).sort(sortSizes).map(sz => {
              const on = sizes.some(z => z.size === sz);
              return <button key={sz} type="button" onClick={() => toggleSize(sz)} style={{ ...styles.secondaryBtn, padding: '4px 12px', background: on ? '#1e293b' : 'transparent', color: on ? 'white' : '#475569' }}>{on ? '✓ ' : ''}{sz}</button>;
            })}
            <input value={otherSize} onChange={e => setOtherSize(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addOther(); } }} placeholder="+ வேறு Size" style={{ ...styles.input, width: 120 }} />
            <button type="button" style={styles.secondaryBtn} onClick={addOther}>சேர்</button>
          </div>
          {sizes.length === 0 ? <div style={{ fontSize: 13, color: '#dc2626' }}>மேலே Size-களைத் தேர்ந்தெடுக்கவும்.</div> : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 460 }}>
                <thead><tr style={{ background: '#1e293b', color: 'white' }}><th style={styles.thSub}>Size</th><th style={styles.thSub}>Consumption (M / Pc)</th><th style={styles.thSub}>Cloth ₹ / Pc</th></tr></thead>
                <tbody>{sizes.map(z => (
                  <tr key={z.size} style={{ borderBottom: '1px solid #e2e8f0' }}>
                    <td style={styles.td}><b>{z.size}</b></td>
                    <td style={styles.td}>{numIn(z.cons, v => upSize(z.size, { cons: v }), 'எ.கா. 3.65', 140)}</td>
                    <td style={styles.td}>₹ {money(clothCostFor(cur, z.size))}</td>
                  </tr>))}</tbody>
              </table>
              {sizes.length > 1 && <button type="button" style={{ ...styles.secondaryBtn, marginTop: 8, fontSize: 12 }} onClick={() => setSizes(p => p.map(z => ({ ...z, cons: p[0].cons })))}>முதல் Size-ன் Consumption-ஐ எல்லா Size-க்கும் நகலெடு</button>}
            </div>
          )}
        </div>

        {/* 3. cut to pack */}
        <div style={box}>
          <div style={{ fontWeight: 'bold', marginBottom: 8 }}>🧵 Cut to Pack வரிகள் <span style={{ fontWeight: 'normal', fontSize: 12, color: '#64748b' }}>(₹ / Pc — எல்லா Size-க்கும் பொது; 📏 அழுத்தி ஒரு Size-க்கு மட்டும் மாற்று rate கொடுக்கலாம்)</span></div>
          <div style={{ border: '2px dashed #93c5fd', background: '#eff6ff', borderRadius: 8, padding: 10, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, alignItems: 'end', marginBottom: 10 }}>
            <Field label="➕ புதிய வரி (எ.கா. Zip, Hook)"><input list="cost-line-names" value={newName} onChange={e => setNewName(e.target.value)} style={styles.input} placeholder="Zip" /><datalist id="cost-line-names">{Array.from(new Set([...SAMPLE_LINES.map(l => l.name), ...Object.values(sheets).flatMap(sh => sh.lines.map(l => l.name))])).map(n => <option key={n} value={n} />)}</datalist></Field>
            <Field label="Stage"><select value={newStage} onChange={e => setNewStage(e.target.value as CostStage)} style={styles.input}>{COST_STAGES.map(st => <option key={st}>{st}</option>)}</select></Field>
            <Field label="₹ / Pc">{numIn(newRate, setNewRate)}</Field>
            <button type="button" style={styles.primaryBtn} onClick={addLine}>+ சேர்</button>
          </div>
          {COST_STAGES.map(st => {
            const idxs = lines.map((l, i) => ({ l, i })).filter(x => x.l.stage === st);
            if (!idxs.length) return null;
            return (
              <div key={st} style={{ marginBottom: 10 }}>
                <div style={{ background: '#e2e8f0', padding: '5px 10px', borderRadius: 6, fontWeight: 'bold', fontSize: 13, display: 'flex', justifyContent: 'space-between' }}>
                  <span>{st}</span><span>{pSize ? `${pSize}: ₹ ${money(stageSumFor(cur, st, pSize))}` : ''}</span>
                </div>
                {idxs.map(({ l, i }) => {
                  const hasOv = Object.values(l.sr).some(v => String(v) !== '');
                  return (
                    <div key={i} style={{ borderBottom: '1px solid #f1f5f9', padding: '4px 0' }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <input value={l.name} onChange={e => setLine(i, { name: e.target.value })} style={{ ...styles.input, flex: 1, minWidth: 120 }} />
                        <select value={l.stage} onChange={e => setLine(i, { stage: e.target.value as CostStage })} style={{ ...styles.input, width: 110 }}>{COST_STAGES.map(s => <option key={s}>{s}</option>)}</select>
                        <input type="number" min="0" step="any" value={l.rate} onChange={e => setLine(i, { rate: e.target.value })} style={{ ...styles.input, width: 90 }} />
                        <button type="button" title="Size வாரி மாற்று rate" style={{ ...styles.secondaryBtn, padding: '6px 9px', background: hasOv ? '#fef3c7' : 'transparent' }} onClick={() => setLine(i, { open: !l.open })}>📏</button>
                        <button type="button" style={styles.dangerBtn} onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}>✕</button>
                      </div>
                      {l.open && sizes.length > 0 && (
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '6px 0 2px 4px' }}>
                          {sizes.map(z => (
                            <label key={z.size} style={{ fontSize: 12, color: '#475569', display: 'flex', flexDirection: 'column', gap: 2 }}>
                              {z.size}
                              <input type="number" min="0" step="any" value={l.sr[z.size] ?? ''} placeholder={l.rate || '0'} onChange={e => setLine(i, { sr: { ...l.sr, [z.size]: e.target.value } })} style={{ ...styles.input, width: 80 }} />
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={styles.secondaryBtn} onClick={() => setLines(ls => [...ls, { name: '', stage: 'Stitching', rate: '0', sr: {} }])}>+ வரி சேர்</button>
            <button type="button" style={styles.secondaryBtn} onClick={() => setLines(SAMPLE_LINES.map((l: CostLine) => ({ name: l.name, stage: l.stage, rate: String(l.rate), sr: {} })))}>Sample Format-ஐ மீண்டும் நிரப்பு</button>
          </div>
        </div>

        {/* 4. price & MRP per size */}
        <div style={box}>
          <div style={{ fontWeight: 'bold', marginBottom: 8 }}>💰 Price & MRP நிர்ணயம் <span style={{ fontWeight: 'normal', fontSize: 12, color: '#64748b' }}>(பைசா நீக்கி முழு ரூபாய்க்கு Round off • MRP % = System Price மீது)</span></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 10 }}>
            <Field label="Price % (Costing மீது)">{numIn(pricePct, setPricePct, 'எ.கா. 30')}</Field>
            <Field label="MRP % (System Price மீது)">{numIn(mrpPct, setMrpPct, 'எ.கா. 40')}</Field>
            <div style={{ display: 'flex', gap: 6, alignItems: 'end', flexWrap: 'wrap' }}>
              <button type="button" style={{ ...styles.secondaryBtn, fontSize: 12 }} onClick={() => setSizes(p => p.map(z => ({ ...z, cp: sysPriceFor(cur, z.size) > 0 ? String(sysPriceFor(cur, z.size)) : z.cp })))}>System Price → Company Price (எல்லா Size)</button>
              <button type="button" style={{ ...styles.secondaryBtn, fontSize: 12 }} onClick={() => setSizes(p => p.map(z => ({ ...z, cm: sysMrpFor(cur, z.size) > 0 ? String(sysMrpFor(cur, z.size)) : z.cm })))}>System MRP → Company MRP (எல்லா Size)</button>
            </div>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 900 }}>
              <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Size', 'Costing', 'System Price', 'Company Price', 'லாபம் %', 'வித்தியாசம்', 'System MRP', 'Company MRP', 'Dealer %'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
              <tbody>{sizes.map(z => {
                const c = totalCostFor(cur, z.size), sp = sysPriceFor(cur, z.size), sm = sysMrpFor(cur, z.size), cp = num(z.cp), cm = num(z.cm);
                const mp = marginPct(cp, c), bg = cp > 0 && cp < c ? '#fee2e2' : cp > 0 && mp < minM ? '#fef3c7' : 'transparent';
                const diff = sp > 0 && cp > 0 ? cp - sp : null;
                return (
                  <tr key={z.size} style={{ borderBottom: '1px solid #e2e8f0', background: bg }}>
                    <td style={styles.td}><b>{z.size}</b></td>
                    <td style={styles.td}>₹ {money(c)}</td>
                    <td style={styles.td}>{nz(sp)}</td>
                    <td style={styles.td}>{numIn(z.cp, v => upSize(z.size, { cp: v }), '', 100)}</td>
                    <td style={styles.td}>{cp > 0 ? `${mp.toFixed(1)}%` : '—'}</td>
                    <td style={{ ...styles.td, color: diff === null || diff === 0 ? '#64748b' : diff > 0 ? '#059669' : '#dc2626', fontWeight: 'bold' }}>{diff === null ? '—' : `${diff > 0 ? '+' : ''}₹ ${money(diff)}`}</td>
                    <td style={styles.td}>{nz(sm)}</td>
                    <td style={styles.td}>{numIn(z.cm, v => upSize(z.size, { cm: v }), '', 100)}</td>
                    <td style={styles.td}>{cp > 0 && cm > 0 ? `${dealerPct(cp, cm).toFixed(1)}%` : '—'}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </div>

        {/* 5. insights */}
        {sizes.length > 0 && (
          <div style={box}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
              <b>📊 பகுப்பாய்வு — Size:</b>
              {sizes.map(z => <button key={z.size} type="button" onClick={() => setPreview(z.size)} style={{ ...styles.secondaryBtn, padding: '3px 12px', background: pSize === z.size ? '#1e293b' : 'transparent', color: pSize === z.size ? 'white' : '#475569' }}>{z.size}</button>)}
            </div>
            <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>பணம் எங்கே போகிறது (Costing ₹ {money(iCost)})</div>
            <div style={{ display: 'flex', height: 22, borderRadius: 6, overflow: 'hidden', background: '#e2e8f0' }}>
              {segs.map((g, i) => <div key={g.n} title={`${g.n} ₹ ${money(g.v)}`} style={{ width: `${iCost > 0 ? g.v / iCost * 100 : 0}%`, background: SEG[i % SEG.length] }} />)}
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12, marginTop: 6 }}>
              {segs.map((g, i) => <span key={g.n}><span style={{ display: 'inline-block', width: 10, height: 10, background: SEG[i % SEG.length], borderRadius: 2, marginRight: 4 }} />{g.n} ₹ {money(g.v)} ({iCost > 0 ? (g.v / iCost * 100).toFixed(0) : 0}%)</span>)}
            </div>

            <div style={{ fontSize: 12, color: '#475569', margin: '14px 0 4px' }}>Price படிக்கட்டு</div>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10, height: 150 }}>
              {steps.map(s => (
                <div key={s.n} style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'stretch', height: '100%' }}>
                  <div style={{ textAlign: 'center', fontSize: 12, fontWeight: 'bold' }}>{s.v > 0 ? `₹ ${money(s.v)}` : '—'}</div>
                  {s.n !== 'Costing' && s.v > 0 && <div style={{ textAlign: 'center', fontSize: 10, color: '#64748b' }}>{s.n.includes('MRP') ? `Price மேல் ${marginPct(s.v, s.n === 'System MRP' ? iSp : iCp).toFixed(0)}%` : `லாபம் ${marginPct(s.v, iCost).toFixed(0)}%`}</div>}
                  <div style={{ height: `${s.v > 0 ? Math.max(6, s.v / maxStep * 80) : 2}px`, background: s.c, borderRadius: '4px 4px 0 0', opacity: s.v > 0 ? 1 : 0.25 }} />
                  <div style={{ textAlign: 'center', fontSize: 11, color: '#475569', borderTop: '1px solid #cbd5e1', paddingTop: 2 }}>{s.n}</div>
                </div>
              ))}
            </div>

            <div style={{ marginTop: 14, background: '#f1f5f9', borderRadius: 8, padding: 10, fontSize: 13, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <b>🔮 என்ன ஆனால்:</b> துணி விலை Meter-க்கு
              <input type="number" step="any" value={delta} onChange={e => setDelta(e.target.value)} style={{ ...styles.input, width: 70 }} /> ₹ ஏறினால்
              <span>Costing <b>{dl >= 0 ? '+' : ''}₹ {money(extraCost)}</b> → ₹ {money(iCost + extraCost)}</span>
              {sellBase > 0 && iCost > 0 && <span>• {iCp > 0 ? 'Company Price' : 'System Price'} லாபம் <b>{marginPct(sellBase, iCost).toFixed(1)}% → {(iCost + extraCost > 0 ? (sellBase - (iCost + extraCost)) / (iCost + extraCost) * 100 : 0).toFixed(1)}%</b></span>}
            </div>

            {warns.length > 0 && <div style={{ marginTop: 10, background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 8, padding: '8px 12px', fontSize: 13 }}>{warns.map((w, i) => <div key={i}>⚠️ {w}</div>)}</div>}
          </div>
        )}

        {/* sticky save bar */}
        <div style={{ position: 'sticky', bottom: 0, background: '#0f172a', color: 'white', borderRadius: 10, padding: '10px 14px', display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
            {pSize && <span>{pSize} • Costing <b>₹ {money(iCost)}</b></span>}
            <span>System Price <b>{nz(iSp)}</b></span><span>Company Price <b>{nz(iCp)}</b></span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={styles.secondaryBtn} onClick={close}>ரத்து</button>
            <button type="button" disabled={busy} onClick={save} style={styles.primaryBtn}>{busy ? 'சேமிக்கிறது…' : '💾 Cost Sheet சேமி'}</button>
          </div>
        </div>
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
      if (!askDelete(`${m} Cost Sheet`, imp, 'உறுதியாக நீக்கவா?')) return;
      await deleteCostSheet(m, imp.lines); await reload();
    } catch (e: any) { notify('நீக்க முடியவில்லை: ' + (e?.message || e), 'err'); }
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
    headers: ['S.No', 'Model', 'Sizes', 'Costing ₹', 'System Price', 'Company Price', 'System MRP', 'Company MRP', 'தேதி'],
    rows: sorted.map((x, i) => [i + 1, x.model, sizesOf(x).join(' '), rng(col(x, totalCostFor), n => money(n)), rng(col(x, sysPriceFor), n => String(n)), rng(col(x, companyPriceFor), n => String(n)), rng(col(x, sysMrpFor), n => String(n)), rng(col(x, companyMrpFor), n => String(n)), x.updated ? fmtDate(dOf(x.updated)) : '-'])
  };
  // customer-safe price list: only company price / MRP, never costing
  const priceDoc: ShareDoc = {
    title: 'Price List', subtitle: fmtDate(dOf(new Date().toISOString())),
    headers: ['Model', 'Size', 'Price ₹', 'MRP ₹'],
    rows: all.flatMap(s => sheetSizes(s).filter(z => companyPriceFor(s, z.size) > 0).map(z => [s.model, z.size === 'ALL' ? 'All Sizes' : z.size, companyPriceFor(s, z.size), companyMrpFor(s, z.size) || '-']))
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
      headers: ['S.No', 'Stage', 'Item', 'Rate ₹', 'Size மாற்று'], rows,
      footer: sheetSizes(v).map(z => `${z.size}: ${money(consFor(v, z.size))} M • Cloth ₹ ${money(clothCostFor(v, z.size))} • Cut to Pack ₹ ${money(cutToPackFor(v, z.size))} • Costing ₹ ${money(totalCostFor(v, z.size))} • System ${sysPriceFor(v, z.size) || '-'} / Company ${companyPriceFor(v, z.size) || '-'} • MRP System ${sysMrpFor(v, z.size) || '-'} / Company ${companyMrpFor(v, z.size) || '-'}`)
    };
  };
  const togglePick = (m: string) => setPick(p => p.includes(m) ? p.filter(x => x !== m) : p.length >= 3 ? p : [...p, m]);
  const cmpSheets = pick.map(m => sheets[modelKey(m)]).filter(Boolean);
  const minOf = (s: CostSheet) => { const v = sheetSizes(s).map(z => marginPct(companyPriceFor(s, z.size), totalCostFor(s, z.size))).filter(x => x > 0); return v.length ? Math.min(...v) : 0; };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {missing.length > 0 && (
        <div style={{ background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: '8px', padding: '10px 14px', fontSize: '13px' }}>
          ⚠️ Costing போடாத Model: {missing.map(m => <button key={m} type="button" onClick={() => setForm(m)} style={{ ...styles.secondaryBtn, margin: '2px 4px', padding: '4px 10px' }}>{m}</button>)}
        </div>
      )}
      {warnCount > 0 && <div style={{ background: '#fff7ed', border: '1px solid #fdba74', borderRadius: 8, padding: '8px 14px', fontSize: 13 }}>⚠️ {warnCount} Model-ல் எச்சரிக்கை உள்ளது (நஷ்டம் / குறைந்த லாபம் / Price இல்லை / Cloth Rate மாற்றம்). பட்டியலில் விவரம் பாருங்கள்.</div>}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" style={styles.primaryBtn} onClick={() => setForm('')}>➕ புதிய Cost Sheet</button>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 Model தேடு" style={{ ...styles.input, width: 190 }} />
          <button type="button" disabled={pick.length < 2} style={{ ...styles.secondaryBtn, opacity: pick.length < 2 ? 0.5 : 1 }} onClick={() => setCmp(true)}>⚖️ ஒப்பிடு ({pick.length}/3)</button>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: '#64748b' }}>📋 Price List (Customer-க்கு):</span><ShareBar compact doc={priceDoc} disabled={priceDoc.rows.length === 0} />
        </div>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 1100 }}>
          <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['', 'S.No', 'Model', 'Size', 'Costing', 'System Price', 'Company Price', 'System MRP', 'Company MRP', 'எச்சரிக்கை', 'தேதி', ''].map((h, i) => <th key={i} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>
            {sorted.length === 0 && <tr><td style={styles.td} colSpan={12}>{all.length ? 'தேடலுக்கு பொருந்தும் Model இல்லை.' : 'இன்னும் Cost Sheet இல்லை — "➕ புதிய Cost Sheet" அழுத்தவும்.'}</td></tr>}
            {sorted.map((s, idx) => {
              const w = warnOf(s);
              return (
                <tr key={s.model} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}><input type="checkbox" checked={pick.includes(s.model)} onChange={() => togglePick(s.model)} title="ஒப்பிட" /></td>
                  <td style={styles.td}>{idx + 1}</td>
                  <td style={styles.td}><b>{s.model}</b></td>
                  <td style={styles.td}>{s.sizes && s.sizes.length ? sizesOf(s).join(' ') : <span style={{ color: '#b45309' }} title="பழைய ஒற்றை Consumption — Edit செய்து Size வாரி மாற்றவும்">ஒற்றை</span>}</td>
                  <td style={styles.td}><b>{rng(col(s, totalCostFor))}</b></td>
                  <td style={styles.td}>{rng(col(s, sysPriceFor))}</td>
                  <td style={styles.td}>{rng(col(s, companyPriceFor))}</td>
                  <td style={styles.td}>{rng(col(s, sysMrpFor))}</td>
                  <td style={styles.td}>{rng(col(s, companyMrpFor))}</td>
                  <td style={{ ...styles.td, fontSize: 11, color: '#b45309', maxWidth: 220 }}>{w.length ? w.map((x, i) => <div key={i}>⚠️ {x}</div>) : <span style={{ color: '#059669' }}>✓</span>}</td>
                  <td style={styles.td}>{s.updated ? fmtDate(dOf(s.updated)) : '-'}</td>
                  <td style={styles.td}><button type="button" title="பார்க்க" style={styles.secondaryBtn} onClick={() => setView(s)}>👁️</button> <button type="button" title="திருத்த" style={styles.secondaryBtn} onClick={() => setForm(s.model)}>✏️</button> <button type="button" style={styles.dangerBtn} onClick={() => del(s.model)}>🗑️</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><ShareBar doc={listDoc} /></div>

      {form !== null && <SheetForm key={form || '__new'} initialModel={form} sheets={sheets} models={models} cut={cut} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload(); }} />}

      {cmp && (
        <div onClick={() => setCmp(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.75)', zIndex: 1600, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 14 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 10, padding: 16, maxWidth: 900, width: '100%', maxHeight: '88vh', overflow: 'auto' }}>
            <h4 style={{ margin: '0 0 10px 0' }}>⚖️ Model ஒப்பீடு</h4>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ background: '#1e293b', color: 'white' }}><th style={styles.thSub} />{cmpSheets.map(s => <th key={s.model} style={styles.thSub}>{s.model}</th>)}</tr></thead>
              <tbody>
                {([
                  ['Sizes', (s: CostSheet) => s.sizes && s.sizes.length ? sizesOf(s).join(' ') : 'ஒற்றை'],
                  ['Cloth Rate / M', (s: CostSheet) => `₹ ${money(s.clothRate)}`],
                  ['Consumption (M)', (s: CostSheet) => rng(col(s, consFor), n => String(r3(n)))],
                  ['Cloth ₹ / Pc', (s: CostSheet) => rng(col(s, clothCostFor))],
                  ['Cut to Pack ₹', (s: CostSheet) => rng(col(s, cutToPackFor))],
                  ['Costing', (s: CostSheet) => rng(col(s, totalCostFor))],
                  ['Company Price', (s: CostSheet) => rng(col(s, companyPriceFor))],
                  ['Company MRP', (s: CostSheet) => rng(col(s, companyMrpFor))],
                  ['குறைந்த லாபம் % (Size வாரி)', (s: CostSheet) => minOf(s) > 0 ? `${minOf(s).toFixed(1)}%` : '—']
                ] as [string, (s: CostSheet) => string][]).map(([lbl, f]) => (
                  <tr key={lbl} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{lbl}</td>{cmpSheets.map(s => <td key={s.model} style={styles.td}>{f(s)}</td>)}</tr>
                ))}
              </tbody>
            </table>
            <div style={{ marginTop: 10 }}><button type="button" style={styles.secondaryBtn} onClick={() => setCmp(false)}>மூடு</button></div>
          </div>
        </div>
      )}

      {view && (
        <div onClick={() => setView(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.75)', zIndex: 1600, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 14 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 10, padding: 16, maxWidth: 860, width: '100%', maxHeight: '88vh', overflow: 'auto', textAlign: 'left' }}>
            <h4 style={{ margin: '0 0 8px 0' }}>👁️ {view.model} — Cost Sheet</h4>
            <div style={{ fontSize: 13, marginBottom: 8 }}>Cloth Rate: <b>₹ {money(view.clothRate)} / M</b>{view.updated && <span style={{ color: '#64748b' }}> • கடைசி மாற்றம்: {fmtDate(dOf(view.updated))}</span>}</div>
            <div style={{ overflowX: 'auto', marginBottom: 10 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
                <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Size', 'M / Pc', 'Cloth', 'Cut to Pack', 'Costing', 'Sys Price', 'Co. Price', 'Sys MRP', 'Co. MRP'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
                <tbody>{sheetSizes(view).map(z => (
                  <tr key={z.size} style={{ borderBottom: '1px solid #e2e8f0' }}>
                    <td style={styles.td}><b>{z.size}</b></td><td style={styles.td}>{money(consFor(view, z.size))}</td><td style={styles.td}>₹ {money(clothCostFor(view, z.size))}</td><td style={styles.td}>₹ {money(cutToPackFor(view, z.size))}</td>
                    <td style={styles.td}><b>₹ {money(totalCostFor(view, z.size))}</b></td><td style={styles.td}>{sysPriceFor(view, z.size) || '-'}</td><td style={styles.td}>{companyPriceFor(view, z.size) || '-'}</td><td style={styles.td}>{sysMrpFor(view, z.size) || '-'}</td><td style={styles.td}>{companyMrpFor(view, z.size) || '-'}</td>
                  </tr>))}</tbody>
              </table>
            </div>
            {COST_STAGES.map(st => {
              const ls = view.lines.filter(l => l.stage === st);
              if (ls.length === 0) return null;
              return (
                <div key={st} style={{ marginBottom: 8 }}>
                  <div style={{ background: '#e2e8f0', padding: '4px 8px', fontWeight: 'bold', fontSize: 13, display: 'flex', justifyContent: 'space-between' }}><span>{st}</span><span>₹ {money(ls.reduce((a, l) => a + lineRate(l), 0))}</span></div>
                  {ls.map((l, i) => <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 8px', fontSize: 13, borderBottom: '1px solid #f1f5f9' }}><span>{l.name}{l.sizeRates && Object.keys(l.sizeRates).length > 0 && <span style={{ color: '#b45309', fontSize: 11 }}> (Size மாற்று: {Object.entries(l.sizeRates).map(([k, x]) => `${k} ₹${x}`).join(', ')})</span>}</span><span>₹ {money(num(l.rate))}</span></div>)}
                </div>
              );
            })}
            <div style={{ marginTop: 10 }}><ShareBar compact doc={viewDoc(view)} onClose={() => setView(null)} /></div>
          </div>
        </div>
      )}
    </div>
  );
}
