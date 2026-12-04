import { useEffect, useState, type CSSProperties } from 'react';
import { fetchAll } from '../lib/supabase';
import { fmtDate, money, num, parseModelLabel } from '../lib/helpers';
import { COST_STAGES, SAMPLE_LINES, clothCost, cutToPack, totalCost, loadCostSheets, saveCostSheet, deleteCostSheet, modelKey, stageSum, sysPrice, sysMrp, marginPct, type CostLine, type CostSheet } from '../lib/costSheets';
import { askDelete } from '../lib/deleteGuard';
import { costSheetImpact } from '../lib/impact';
import { Field, Modal, notify, styles } from './ui';
import ShareBar from './ShareBar';
import type { ShareDoc } from '../lib/share';

/** saved time is UTC; show the local (IST) calendar day */
const dOf = (iso?: string) => { const d = new Date(String(iso || '')); return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-CA'); };

export default function CostSheetEditor() {
  const [sheets, setSheets] = useState<Record<string, CostSheet>>({});
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState('');
  const [consumption, setConsumption] = useState('');
  const [clothRate, setClothRate] = useState('');
  const [lines, setLines] = useState<CostLine[]>(SAMPLE_LINES.map(l => ({ ...l })));
  const [pricePct, setPricePct] = useState('');
  const [companyPrice, setCompanyPrice] = useState('');
  const [mrpPct, setMrpPct] = useState('');
  const [companyMrp, setCompanyMrp] = useState('');
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<CostSheet | null>(null);
  const [newName, setNewName] = useState('');
  const [newStage, setNewStage] = useState<CostLine['stage']>('Stitching');
  const [newRate, setNewRate] = useState('');
  const addLine = () => {
    if (!newName.trim()) return notify('வரியின் பெயர் தேவை (எ.கா. Zip).', 'err');
    setLines(ls => [...ls, { name: newName.trim(), stage: newStage, rate: num(newRate) }]);
    setNewName(''); setNewRate('');
  };

  const reload = () => loadCostSheets().then(setSheets).catch(() => undefined);
  useEffect(() => {
    reload();
    Promise.all([
      fetchAll('pommys_cutting_batches', 'product_model', undefined, 'batch_code').catch(() => []),
      fetchAll('pommys_production_wip', 'model_name').catch(() => []),
      fetchAll('pommys_ready_stock', 'model_name').catch(() => [])
    ]).then(([c, w, r]) => {
      const set = new Set<string>();
      [...c.map((x: any) => x.product_model), ...w.map((x: any) => x.model_name), ...r.map((x: any) => x.model_name)]
        .forEach(x => { const m = parseModelLabel(String(x || '')).model; if (m && m !== '-') set.add(m); });
      setModels(Array.from(set).sort());
    });
  }, []);

  const current: CostSheet = { model, consumption: num(consumption), clothRate: num(clothRate), lines, pricePct: num(pricePct), companyPrice: num(companyPrice), mrpPct: num(mrpPct), companyMrp: num(companyMrp) };
  const edit = (m: string) => {
    const s = sheets[modelKey(m)];
    setModel(m);
    const nz = (v: any) => (num(v) > 0 ? String(v) : '');
    if (s) { setConsumption(String(s.consumption)); setClothRate(String(s.clothRate)); setLines(s.lines.map(l => ({ ...l }))); setPricePct(nz(s.pricePct)); setCompanyPrice(nz(s.companyPrice)); setMrpPct(nz(s.mrpPct)); setCompanyMrp(nz(s.companyMrp)); }
    else { setConsumption(''); setClothRate(''); setLines(SAMPLE_LINES.map(l => ({ ...l }))); setPricePct(''); setCompanyPrice(''); setMrpPct(''); setCompanyMrp(''); }
  };
  const setLine = (i: number, patch: Partial<CostLine>) => setLines(ls => ls.map((l, j) => j === i ? { ...l, ...patch } : l));

  const save = async () => {
    if (busy) return;
    if (!model.trim()) return notify('Model பெயர் தேவை.', 'err');
    if (!(num(consumption) > 0)) return notify('Consumption (Meter / Pc) தேவை.', 'err');
    if (!(num(clothRate) > 0)) return notify('Cloth Rate தேவை.', 'err');
    if (lines.some(l => !l.name.trim())) return notify('எல்லா வரிக்கும் பெயர் தேவை.', 'err');
    if (lines.some(l => num(l.rate) < 0)) return notify('Rate எதிர்மறையாக இருக்க முடியாது.', 'err');
    if ([pricePct, companyPrice, mrpPct, companyMrp].some(v => num(v) < 0)) return notify('Price / MRP எதிர்மறையாக இருக்க முடியாது.', 'err');
    setBusy(true);
    try { await saveCostSheet({ ...current, lines: lines.map(l => ({ ...l, rate: num(l.rate) })) }); await reload(); notify('Cost Sheet சேமிக்கப்பட்டது. Report-களில் Value தானாக வரும்.', 'ok'); }
    catch (e: any) { notify('சேமிக்க முடியவில்லை: ' + (e?.message || e), 'err'); }
    finally { setBusy(false); }
  };
  const del = async (m: string) => {
    try {
      const imp = await costSheetImpact(m);
      if (!askDelete(`${m} Cost Sheet`, imp, 'உறுதியாக நீக்கவா?')) return;
      await deleteCostSheet(m, imp.lines); await reload(); } catch (e: any) { notify('நீக்க முடியவில்லை: ' + (e?.message || e), 'err'); }
  };
  const missing = models.filter(m => !sheets[modelKey(m)]);

  const sortedSheets = (Object.values(sheets) as CostSheet[]).sort((a, b) => a.model.localeCompare(b.model));
  const listDoc: ShareDoc = {
    title: 'Cost Sheets', subtitle: `${sortedSheets.length} Models`,
    headers: ['S.No', 'Model', 'Cloth ₹', 'Cut to Pack ₹', 'Costing ₹', 'System Price', 'Company Price', 'System MRP', 'Company MRP', 'தேதி'],
    rows: sortedSheets.map((x, i) => [i + 1, x.model, money(clothCost(x)), money(cutToPack(x)), money(totalCost(x)), sysPrice(x) || '-', num(x.companyPrice) || '-', sysMrp(x) || '-', num(x.companyMrp) || '-', x.updated ? fmtDate(dOf(x.updated)) : '-'])
  };
  const viewDoc = (v: CostSheet): ShareDoc => {
    const rows: (string | number)[][] = []; let n = 0;
    COST_STAGES.forEach(st => {
      const ls = v.lines.filter(l => l.stage === st);
      ls.forEach(l => rows.push([++n, st, l.name, money(num(l.rate))]));
      if (ls.length) rows.push(['', st, `${st} மொத்தம்`, money(stageSum(v, st))]);
    });
    return {
      title: `${v.model} — Cost Sheet`,
      subtitle: `Consumption ${v.consumption} m/Pc × ₹ ${money(v.clothRate)} = Cloth ₹ ${money(clothCost(v))}${v.updated ? ` • ${fmtDate(dOf(v.updated))}` : ''}`,
      headers: ['S.No', 'Stage', 'Item', 'Rate ₹'], rows,
      footer: [`Cut to Pack: ₹ ${money(cutToPack(v))}`, `மொத்த Costing: ₹ ${money(totalCost(v))}`, `System Price: ₹ ${sysPrice(v) || '-'} (${num(v.pricePct)}%) • Company Price: ₹ ${num(v.companyPrice) || '-'}`, `System MRP: ₹ ${sysMrp(v) || '-'} (${num(v.mrpPct)}%) • Company MRP: ₹ ${num(v.companyMrp) || '-'}`]
    };
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {missing.length > 0 && (
        <div style={{ background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: '8px', padding: '10px 14px', fontSize: '13px' }}>
          ⚠️ Costing போடாத Model: {missing.map(m => <button key={m} type="button" onClick={() => edit(m)} style={{ ...styles.secondaryBtn, margin: '2px 4px', padding: '4px 10px' }}>{m}</button>)}
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
        <Field label="Model">
          <input list="cost-models" value={model} onChange={e => edit(e.target.value)} style={styles.input} placeholder="Model பெயர்" />
          <datalist id="cost-models">{models.map(m => <option key={m} value={m} />)}</datalist>
        </Field>
        <Field label="Consumption (Meter / Pc)"><input type="number" min="0" step="any" value={consumption} onChange={e => setConsumption(e.target.value)} style={styles.input} /></Field>
        <Field label="Cloth Rate / Meter (₹)"><input type="number" min="0" step="any" value={clothRate} onChange={e => setClothRate(e.target.value)} style={styles.input} /></Field>
        <Field label="Cloth Cost / Pc"><div style={{ ...styles.input, background: '#f1f5f9', fontWeight: 'bold' }}>₹ {money(clothCost(current))}</div></Field>
      </div>
      <div style={{ border: '2px dashed #93c5fd', background: '#eff6ff', borderRadius: '8px', padding: '12px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', alignItems: 'end' }}>
        <Field label="➕ புதிய வரி பெயர் (எ.கா. Zip, Hook)"><input list="cost-line-names" value={newName} onChange={e => setNewName(e.target.value)} style={styles.input} placeholder="Zip" /><datalist id="cost-line-names">{Array.from(new Set([...SAMPLE_LINES.map(l => l.name), ...Object.values(sheets).flatMap(sh => sh.lines.map(l => l.name))])).map(n => <option key={n} value={n} />)}</datalist></Field>
        <Field label="Stage"><select value={newStage} onChange={e => setNewStage(e.target.value as any)} style={styles.input}>{COST_STAGES.map(st => <option key={st}>{st}</option>)}</select></Field>
        <Field label="₹ / Pc"><input type="number" min="0" step="any" value={newRate} onChange={e => setNewRate(e.target.value)} style={styles.input} /></Field>
        <button type="button" style={styles.primaryBtn} onClick={addLine}>+ சேர்</button>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '520px' }}>
          <thead><tr style={{ background: '#1e293b', color: 'white' }}><th style={styles.thSub}>Cut to Pack வரிசை</th><th style={styles.thSub}>எந்த Stage</th><th style={styles.thSub}>₹ / Pc</th><th style={styles.thSub} /></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={styles.td}><input value={l.name} onChange={e => setLine(i, { name: e.target.value })} style={styles.input} /></td>
                <td style={styles.td}><select value={l.stage} onChange={e => setLine(i, { stage: e.target.value as any })} style={styles.input}>{COST_STAGES.map(s => <option key={s}>{s}</option>)}</select></td>
                <td style={styles.td}><input type="number" min="0" step="any" value={l.rate} onChange={e => setLine(i, { rate: e.target.value as any })} style={{ ...styles.input, width: '90px' }} /></td>
                <td style={styles.td}><button type="button" style={styles.dangerBtn} onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <button type="button" style={styles.secondaryBtn} onClick={() => setLines(ls => [...ls, { name: '', stage: 'Stitching', rate: 0 }])}>+ வரி சேர்</button>
        <button type="button" style={styles.secondaryBtn} onClick={() => setLines(SAMPLE_LINES.map(l => ({ ...l })))}>Sample Format-ஐ மீண்டும் நிரப்பு</button>
      </div>
      <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', padding: '14px', borderRadius: '8px', display: 'flex', gap: '20px', flexWrap: 'wrap', fontSize: '14px' }}>
        <div>Cloth: <b>₹ {money(clothCost(current))}</b></div>
        {COST_STAGES.map(s => <div key={s}>{s}: <b>₹ {money(stageSum(current, s))}</b></div>)}
        <div>Cut to Pack: <b>₹ {money(cutToPack(current))}</b></div>
        <div style={{ color: '#059669' }}>Costing: <b>₹ {money(totalCost(current))}</b></div>
      </div>
      {(() => {
        const cost = totalCost(current), sp = sysPrice(current), sm = sysMrp(current), cp = num(companyPrice), cm = num(companyMrp);
        const diff = (sys: number, comp: number) => sys > 0 && comp > 0 ? comp - sys : null;
        const dTxt = (d: number | null) => d === null ? '—' : `${d > 0 ? '+' : ''}₹ ${money(d)}`;
        const dCol = (d: number | null) => d === null || d === 0 ? '#64748b' : d > 0 ? '#059669' : '#dc2626';
        const pd = diff(sp, cp), md = diff(sm, cm);
        const tile = (bg: string): CSSProperties => ({ background: bg, borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 4 });
        return (
          <div style={{ border: '1px solid #cbd5e1', borderRadius: 10, padding: 14, background: '#fff' }}>
            <div style={{ fontWeight: 'bold', marginBottom: 8 }}>💰 Price & MRP நிர்ணயம் <span style={{ fontWeight: 'normal', fontSize: 12, color: '#64748b' }}>(Costing ₹ {money(cost)} அடிப்படை • பைசா நீக்கி முழு ரூபாய்க்கு Round off)</span></div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, alignItems: 'start' }}>
              <div style={tile('#eff6ff')}>
                <Field label="Price %"><input type="number" min="0" step="any" value={pricePct} onChange={e => setPricePct(e.target.value)} style={styles.input} placeholder="எ.கா. 30" /></Field>
              </div>
              <div style={tile('#f1f5f9')}>
                <span style={{ fontSize: 12, color: '#475569' }}>System Price (கணினி)</span>
                <b style={{ fontSize: 18 }}>{sp > 0 ? `₹ ${money(sp)}` : '—'}</b>
                {sp > 0 && <span style={{ fontSize: 11, color: '#64748b' }}>லாபம் {marginPct(sp, cost).toFixed(1)}%</span>}
              </div>
              <div style={tile('#fefce8')}>
                <Field label="Company Price (நிறுவனம் நிர்ணயம்)"><input type="number" min="0" step="any" value={companyPrice} onChange={e => setCompanyPrice(e.target.value)} style={styles.input} /></Field>
                {cp > 0 && <span style={{ fontSize: 11, color: '#64748b' }}>லாபம் {marginPct(cp, cost).toFixed(1)}%</span>}
                {sp > 0 && <button type="button" style={{ ...styles.secondaryBtn, padding: '3px 8px', fontSize: 11 }} onClick={() => setCompanyPrice(String(sp))}>← System Price எடு</button>}
              </div>
              <div style={tile('#f8fafc')}>
                <span style={{ fontSize: 12, color: '#475569' }}>வித்தியாசம் (Company − System)</span>
                <b style={{ fontSize: 16, color: dCol(pd) }}>{dTxt(pd)}</b>
              </div>
              <div style={tile('#eff6ff')}>
                <Field label="MRP %"><input type="number" min="0" step="any" value={mrpPct} onChange={e => setMrpPct(e.target.value)} style={styles.input} placeholder="எ.கா. 40" /></Field>
              </div>
              <div style={tile('#f1f5f9')}>
                <span style={{ fontSize: 12, color: '#475569' }}>System MRP (Price + %)</span>
                <b style={{ fontSize: 18 }}>{sm > 0 ? `₹ ${money(sm)}` : '—'}</b>
              </div>
              <div style={tile('#fefce8')}>
                <Field label="Company MRP (நிறுவனம் நிர்ணயம்)"><input type="number" min="0" step="any" value={companyMrp} onChange={e => setCompanyMrp(e.target.value)} style={styles.input} /></Field>
                {sm > 0 && <button type="button" style={{ ...styles.secondaryBtn, padding: '3px 8px', fontSize: 11 }} onClick={() => setCompanyMrp(String(sm))}>← System MRP எடு</button>}
              </div>
              <div style={tile('#f8fafc')}>
                <span style={{ fontSize: 12, color: '#475569' }}>வித்தியாசம் (Company − System)</span>
                <b style={{ fontSize: 16, color: dCol(md) }}>{dTxt(md)}</b>
              </div>
            </div>
          </div>
        );
      })()}
      <button type="button" disabled={busy} onClick={save} style={styles.primaryBtn}>{busy ? 'சேமிக்கிறது…' : '💾 Cost Sheet சேமி'}</button>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <h4 style={{ margin: 0 }}>சேமித்த Cost Sheet-கள்</h4>
        <ShareBar doc={listDoc} />
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['S.No', 'Model', 'Cloth', 'Cut to Pack', 'Costing', 'System Price', 'Company Price', 'System MRP', 'Company MRP', 'தேதி', ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>
          {Object.values(sheets).length === 0 && <tr><td style={styles.td} colSpan={11}>இன்னும் எதுவும் இல்லை.</td></tr>}
          {sortedSheets.map((s, idx) => (
            <tr key={s.model} style={{ borderBottom: '1px solid #e2e8f0' }}>
              <td style={styles.td}>{idx + 1}</td><td style={styles.td}><b>{s.model}</b></td><td style={styles.td}>₹ {money(clothCost(s))}</td><td style={styles.td}>₹ {money(cutToPack(s))}</td><td style={styles.td}><b>₹ {money(totalCost(s))}</b></td><td style={styles.td}>{sysPrice(s) ? `₹ ${money(sysPrice(s))}` : '-'}</td><td style={styles.td}>{num(s.companyPrice) ? `₹ ${money(num(s.companyPrice))}` : '-'}</td><td style={styles.td}>{sysMrp(s) ? `₹ ${money(sysMrp(s))}` : '-'}</td><td style={styles.td}>{num(s.companyMrp) ? `₹ ${money(num(s.companyMrp))}` : '-'}</td><td style={styles.td}>{s.updated ? fmtDate(dOf(s.updated)) : '-'}</td>
              <td style={styles.td}><button type="button" title="பார்க்க" style={styles.secondaryBtn} onClick={() => setView(s)}>👁️</button> <button type="button" title="திருத்த" style={styles.secondaryBtn} onClick={() => { edit(s.model); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>✏️</button> <button type="button" style={styles.dangerBtn} onClick={() => del(s.model)}>🗑️</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {view && (
        <Modal onClose={() => setView(null)} maxWidth={620}>
          <div style={{ textAlign: 'left', maxHeight: '80vh', overflowY: 'auto' }}>
            <h4 style={{ margin: '0 0 8px 0' }}>👁️ {view.model} — Cost Sheet</h4>
            <div style={{ fontSize: 13, marginBottom: 8 }}>Consumption: <b>{view.consumption} m / Pc</b> × Cloth Rate <b>₹ {money(view.clothRate)}</b> = Cloth Cost <b>₹ {money(clothCost(view))}</b></div>
            {COST_STAGES.map(st => {
              const ls = view.lines.filter(l => l.stage === st);
              if (ls.length === 0) return null;
              return (
                <div key={st} style={{ marginBottom: 8 }}>
                  <div style={{ background: '#e2e8f0', padding: '4px 8px', fontWeight: 'bold', fontSize: 13, display: 'flex', justifyContent: 'space-between' }}><span>{st}</span><span>₹ {money(stageSum(view, st))}</span></div>
                  {ls.map((l, i) => <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 8px', fontSize: 13, borderBottom: '1px solid #f1f5f9' }}><span>{l.name}</span><span>₹ {money(num(l.rate))}</span></div>)}
                </div>
              );
            })}
            <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', padding: 10, borderRadius: 8, fontSize: 14 }}>
              Cut to Pack: <b>₹ {money(cutToPack(view))}</b><br />
              <span style={{ color: '#059669' }}>மொத்த Costing: <b>₹ {money(totalCost(view))}</b></span><br />
              System Price: <b>{sysPrice(view) ? `₹ ${money(sysPrice(view))}` : '-'}</b> • Company Price: <b>{num(view.companyPrice) ? `₹ ${money(num(view.companyPrice))}` : '-'}</b><br />
              System MRP: <b>{sysMrp(view) ? `₹ ${money(sysMrp(view))}` : '-'}</b> • Company MRP: <b>{num(view.companyMrp) ? `₹ ${money(num(view.companyMrp))}` : '-'}</b>
              {view.updated && <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>கடைசி மாற்றம்: {fmtDate(dOf(view.updated))}</div>}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <ShareBar doc={viewDoc(view)} />
              <button type="button" style={styles.secondaryBtn} onClick={() => setView(null)}>மூடு</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
