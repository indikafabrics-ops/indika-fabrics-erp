import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { num, pcs, todayStr } from '../lib/helpers';
import { errMsg, fetchAll } from '../lib/supabase';
import { loadCostSheets, type CostSheet } from '../lib/costSheets';
import { CANDY_KG, COTTONS, varietyOf, PRINT_FABRICS, PRINT_RATE_OPTS, saveAllRates, mixPrint, fabricOfPrint, printFabricOfYarn, DEFAULT_MASTERS, costFabric, landed, loadFabrics, loadMasters, loadPrintLists, loadPrintRates, loadRates, parseConstruction, saveCotton, saveFabric, saveMasters, savePrintRate, saveYarnQuote, yarnKey, yarnRate, type FabMasters, type FabRates, type PrintRate, type SavedFabric } from '../lib/fabricCost';
import { getAuditUser } from '../lib/audit';
import ShareBar from './ShareBar';
import { TableWrap, Loading, notify, styles } from './ui';
import type { Cell } from '../lib/share';
import { tr } from '../lib/i18n';

const r2 = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (d: string) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '-');
const daysAgo = (d: string) => (d ? Math.round((new Date(todayStr() + 'T00:00:00').getTime() - new Date(d + 'T00:00:00').getTime()) / 86400000) : 9999);
/** pick-lists (any value can still be typed in the one-line box) */
const COUNTS = [10, 16, 20, 24, 30, 34, 40, 50, 60, 70, 80, 100, 120];
// every even reed/pick the market weaves (40–200); custom entry still allowed
const REEDS = Array.from({ length: 81 }, (_, i) => 40 + i * 2);
const PICKS = Array.from({ length: 71 }, (_, i) => 40 + i * 2);
// our main fabric is 40s x 40s cotton: the reed x pick qualities sold in the market
const OURS: [string, string][] = [[60, 60], [64, 60], [68, 64], [68, 68], [72, 68], [76, 68], [76, 72], [80, 72], [80, 80], [84, 80], [88, 80], [90, 88], [92, 80], [92, 88], [96, 88], [100, 80], [100, 88], [108, 72], [110, 76], [120, 70], [124, 64], [132, 72], [140, 80]].map(([r, p]) => [`${r} x ${p}${r === 92 && p === 88 ? ' ★' : ''}`, `40s x 40s / ${r} x ${p}`]);
/** common market constructions — a starting point, change any part */
const PRESETS: [string, string][] = [
  ['Cambric 40s', '40s x 40s / 92 x 88'], ['Cambric 60s', '60s x 60s / 92 x 88'], ['Poplin 40s', '40s x 40s / 132 x 72'], ['Poplin 60s', '60s x 60s / 132 x 72'],
  ['Lawn 60s', '60s x 60s / 90 x 88'], ['Voile 80s', '80s x 80s / 92 x 88'], ['Mulmul 60s', '60s x 60s / 72 x 68'], ['Sheeting 30s', '30s x 30s / 68 x 64'],
  ['Twill 20s x 16s', '20s x 16s / 108 x 56'], ['Drill 20s', '20s x 20s / 108 x 56'], ['Rayon 30s', '30s x 30s / 68 x 64']
];
const caiUrl = () => { const x = new Date(); const d = x.getDate(); const sfx = d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'; return `https://caionline.in/uploads/cards/doc/${d}${sfx}_${x.toLocaleString('en-US', { month: 'long' })}_${x.getFullYear()}-CAI_UPcountry_Spot_Rates.pdf`; };

/** 🧵 Cotton → yarn → fabric → garment cost (Admin) */
export default function FabricCostTab() {
  const [m, setM] = useState<FabMasters | null>(null);
  const [rates, setRates] = useState<FabRates | null>(null);
  const [saved, setSaved] = useState<Record<string, SavedFabric>>({});
  const [sheets, setSheets] = useState<Record<string, CostSheet>>({});
  const [lastBuy, setLastBuy] = useState<any[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [cons, setCons] = useState('40s x 40s / 92 x 88');
  const [yarn, setYarn] = useState('carded'); const [weave, setWeave] = useState('plain'); const [loom, setLoom] = useState('power'); const [finish, setFinish] = useState('grey');
  const [width, setWidth] = useState(44); const [supplier, setSupplier] = useState('');
  const [candy, setCandy] = useState(''); const [cotton, setCotton] = useState('S6'); const [pType, setPType] = useState('__mix'); const [pCentre, setPCentre] = useState(''); const [qKey, setQKey] = useState(''); const [qRate, setQRate] = useState('');
  const [sheetKey, setSheetKey] = useState(''); const [sheetWidth, setSheetWidth] = useState(44);
  const [fname, setFname] = useState(''); const [showM, setShowM] = useState(false);
  const [prints, setPrints] = useState<PrintRate[]>([]); const [plists, setPlists] = useState<{ centres: string[]; types: string[] }>({ centres: [], types: [] }); const [printId, setPrintId] = useState(''); const [pManual, setPManual] = useState(0); const [sLen, setSLen] = useState(''); const [sWid, setSWid] = useState('');

  const load = () => Promise.all([loadPrintRates().then(setPrints).catch(() => undefined), loadPrintLists().then(setPlists).catch(() => undefined)]).then(() => Promise.all([loadMasters(), loadRates(), loadFabrics(), loadCostSheets().catch(() => ({} as Record<string, CostSheet>)), fetchAll('pommys_fabric_stock', 'id,item_name,design_no,rate_per_meter,created_at').catch(() => [] as any[])])
    .then(([a, b, c, d, e]) => { setM(a); setRates(b); setSaved(c as Record<string, SavedFabric>); setSheets(d as Record<string, CostSheet>); setLastBuy((e as any[]).filter(x => num(x.rate_per_meter) > 0).reverse()); })
    .catch(e => setErr(errMsg(e))));
  useEffect(() => { void load(); }, []);

  const parsed = parseConstruction(cons);
  const ratesAll = rates; const rates2 = useMemo(() => (ratesAll ? { ...ratesAll, cotton: ratesAll.cotton.filter(x => varietyOf(x) === cotton) } : null), [ratesAll, cotton]);
  const mixed = m ? mixPrint(prints, m.printMix || [], printFabricOfYarn(yarn)) : { quote: null, parts: [] };
  const pickPrint = () => { if (printId) return prints.find(x => x.id === printId) || null; if (!pType) return null; if (pType === '__mix') return mixed.quote; const pf = printFabricOfYarn(yarn); const xs = prints.filter(x => x.type === pType && fabricOfPrint(x) === pf && (!pCentre || x.centre === pCentre)).sort((a, b) => landed(a) - landed(b)); return xs[0] || null; };
  const shr = { len: sLen.trim() !== '' && num(sLen) >= 0 && num(sLen) < 50 ? num(sLen) : undefined, wid: sWid.trim() !== '' && num(sWid) >= 0 && num(sWid) < 50 ? num(sWid) : undefined };
  const pr0 = finish === 'print' ? pickPrint() : null;
  // a print rate chosen by hand overrides the quote / mix (keeps its shrink)
  const pr: PrintRate | null = finish === 'print' && pManual > 0 ? { ...(pr0 || { type: 'Manual', centre: '', fabric: printFabricOfYarn(yarn), party: '', minOrder: 0, shrink: 0, days: 0, date: '' }), id: 'manual', rate: pManual, transport: 0 } as PrintRate : pr0;
  const res = useMemo(() => (m && rates ? costFabric(m, rates2!, cons, yarn, weave, loom, finish, width, pr, shr) : null), [m, rates2, cons, yarn, weave, loom, finish, width, pr, sLen, sWid]); // eslint-disable-line react-hooks/exhaustive-deps
  const byWidth = useMemo(() => (m && rates ? m.widths.map(w => ({ w, r: costFabric(m, rates2!, cons, yarn, weave, loom, finish, w, pr, shr) })) : []), [m, rates2, cons, yarn, weave, loom, finish, pr, sLen, sWid]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <div style={{ color: '#b91c1c' }}>⚠️ {err}</div>;
  if (!m || !rates) return <Loading />;

  const vRates = rates.cotton.filter(x => varietyOf(x) === cotton); const last = vRates[vRates.length - 1];
  const stale = !last || daysAgo(last.date) > 0;
  const sel = (label: string, v: string, set: (x: string) => void, opts: { id: string; name: string }[]) => <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, fontWeight: 700, color: '#334155', flex: '1 1 170px' }}>{label}<select aria-label={label} value={v} onChange={e => set(e.target.value)} style={styles.input}>{opts.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>;
  const act = async (fn: () => Promise<void>, ok: string) => { setBusy(true); try { await fn(); notify(ok, 'ok'); await load(); } catch (e: any) { notify(errMsg(e), 'err'); } finally { setBusy(false); } };

  // garment: fabric per piece at another width = same fabric area
  const sh = sheets[sheetKey]; const area = sh ? num(sh.consumption) * sheetWidth : 0;
  const rows: Cell[][] = res ? [
    [tr('பாவு நூல் (கிலோ/மீ)', 'Warp yarn (kg/m)'), res.warpKg.toFixed(4)], [tr('ஊடை நூல் (கிலோ/மீ)', 'Weft yarn (kg/m)'), res.weftKg.toFixed(4)], ['GSM', res.gsm.toFixed(0)],
    [tr('நூல் செலவு (வீண் உட்பட)', 'Yarn cost (with waste)'), r2(res.yarnCost)], [tr('Sizing', 'Sizing'), r2(res.sizing)], [tr('நெசவுக் கூலி', 'Weaving'), r2(res.weaving)],
    [tr('Grey துணி ₹/மீ', 'Grey fabric ₹/m'), r2(res.grey)], [tr('Process', 'Process'), r2(res.process)], [tr('முடிந்த துணி ₹/மீ', 'Finished fabric ₹/m'), r2(res.finished)]
  ] : [];
  // 🎯 the three prices at once (grey / dyed / printed) — shrink override applies only to the finish selected above
  const sOf = (fid: string) => (fid === finish ? shr : undefined);
  const prForPrint: PrintRate | null = pManual > 0 ? pr : (pType === '__mix' ? mixed.quote : pType ? pickPrint() : null);
  const three = parsed ? ([['grey', tr('Grey (process இல்லை)', 'Grey (no process)'), '#475569', null], ['dyed', tr('Dyed (சாயம்)', 'Dyed'), '#0369a1', null], ['print', tr('Printed', 'Printed'), '#9d174d', prForPrint]] as [string, string, string, PrintRate | null][])
    .filter(([fid]) => m.finishes.some(f => f.id === fid)).map(([fid, label, color, p]) => ({ fid, label, color, r: costFabric(m, rates2!, cons, yarn, weave, loom, fid, width, fid === 'print' ? p : null, sOf(fid)) })) : [];
  const yq = m.yarns.find(y => y.id === yarn);
  const qCode = parsed ? `${yq && !yq.cotton ? (yarn === 'poly' ? 'P' : 'R') : 'C'}${parsed.warpNe}x${parsed.weftNe}-${parsed.epi}x${parsed.ppi}-${width}` : '';
  const cottonKg = last ? last.cottonCandy / CANDY_KG : 0;
  const how = (h: string) => (h === 'quote' ? tr('நீங்கள் போட்ட ரேட்', 'your quote') : h === 'est' ? tr('பஞ்சிலிருந்து மதிப்பீடு', 'estimated from cotton') : h === 'fixed' ? tr('மாஸ்டர் ரேட்', 'master rate') : tr('ரேட் இல்லை', 'no rate'));

  return (
    <div>
      <RateUpdatePanel m={m} rates={rates} prints={prints} busy={busy} onSave={x => void act(() => saveAllRates({ ...x, by: getAuditUser().who }), tr('ரேட்டுகள் புதுப்பிக்கப்பட்டன', 'Rates updated'))} />
      {/* today's rates */}
      <div style={{ background: stale ? '#fef3c7' : '#f0fdf4', border: `1px solid ${stale ? '#fcd34d' : '#bbf7d0'}`, borderRadius: 12, padding: '10px 14px', marginBottom: 12 }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <b>📈 {tr('இன்றைய பஞ்சு ரேட்', 'Today’s cotton rate')}:</b>
          <select aria-label={tr('பஞ்சு ரகம்', 'Cotton variety')} value={cotton} onChange={e => setCotton(e.target.value)} style={{ ...styles.input, maxWidth: 300 }}>{COTTONS.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          {last ? <span><b>₹{pcs(last.cottonCandy)}</b>/{tr('candy', 'candy')} (₹{r2(last.cottonCandy / CANDY_KG)}/{tr('கிலோ', 'kg')}) • {dmy(last.date)}{stale && <b style={{ color: '#b45309' }}> ⚠️ {tr('இன்று update ஆகவில்லை', 'not updated today')}</b>}</span> : <span style={{ color: '#b45309' }}>{tr('இன்னும் ரேட் இல்லை', 'no rate yet')}</span>}
          <a href={caiUrl()} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>{tr('📄 இன்றைய CAI ரேட் பட்டியல் (மதியம் 3 மணிக்குப் பிறகு)', '📄 Today’s CAI spot rates (after 3 pm)')}</a>
          <span style={{ display: 'inline-flex', gap: 6 }}><input aria-label={tr('பஞ்சு ரேட் ₹/candy', 'Cotton ₹/candy')} inputMode="decimal" placeholder={tr('₹/candy', '₹/candy')} value={candy} onChange={e => setCandy(e.target.value)} style={{ ...styles.input, width: 110 }} /><button type="button" disabled={busy || !(num(candy) > 10000)} onClick={() => void act(() => saveCotton(num(candy), getAuditUser().who, cotton), tr('பஞ்சு ரேட் சேமிக்கப்பட்டது', 'Cotton rate saved')).then(() => setCandy(''))} style={styles.primaryBtn}>{tr('சேமி', 'Save')}</button></span>
        </div>
        <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>{tr('ரகத்தைத் தேர்ந்து, ஒரு எண் மட்டும் — தினமும் ₹/candy (356 கிலோ). தேர்ந்த ரகத்தின் ரேட்டே கீழே உள்ள எல்லாக் கணக்கிலும் பயன்படும். நூல் விலை இதிலிருந்து தானாக மதிப்பிடப்படும்; மில் / ஏஜென்ட் சொல்லும் உண்மை நூல் ரேட் இருந்தால் கீழே போடுங்கள் — அதுவே முன்னுரிமை.', 'Pick the variety, then one number a day — ₹/candy (356 kg). The chosen variety\u2019s rate drives every calculation below. Yarn prices are estimated from it; if a mill / agent gives a real yarn rate, enter it below — it wins.')}</div>
        {vRates.length > 1 && <div style={{ display: 'flex', gap: 2, alignItems: 'flex-end', height: 36, marginTop: 6 }} title={tr('கடைசி 60 பதிவுகள்', 'last 60 entries')}>{(() => { const xs = vRates.slice(-60); const lo = Math.min(...xs.map(x => x.cottonCandy)), hi = Math.max(...xs.map(x => x.cottonCandy)); return xs.map(x => <div key={x.date} title={`${dmy(x.date)}: ₹${pcs(x.cottonCandy)}`} style={{ width: 6, height: 6 + (hi > lo ? ((x.cottonCandy - lo) / (hi - lo)) * 30 : 15), background: '#16a34a', borderRadius: 2 }} />); })()}</div>}
      </div>

      {/* the one line + three choices */}
      <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, marginBottom: 12 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 8 }}>{tr('துணி அமைப்பு (ஒரு வரி): பாவு count × ஊடை count / EPI × PPI', 'Construction (one line): warp count × weft count / EPI × PPI')}
          <input aria-label={tr('துணி அமைப்பு', 'Construction')} value={cons} onChange={e => setCons(e.target.value)} placeholder="40s x 40s / 92 x 88" style={{ ...styles.input, fontSize: 18, fontWeight: 700, borderColor: parsed ? '#16a34a' : '#dc2626' }} />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontWeight: 400 }}>
            {(() => { const p = parsed || { warpNe: 40, weftNe: 40, epi: 92, ppi: 88, greyWidth: 0 }; const put = (k: 'warpNe' | 'weftNe' | 'epi' | 'ppi', v: number) => { const q = { ...p, [k]: v }; setCons(`${q.warpNe}s x ${q.weftNe}s / ${q.epi} x ${q.ppi}`); };
              const pl = (label: string, k: 'warpNe' | 'weftNe' | 'epi' | 'ppi', list: number[], sfx = '') => <NumPick key={k} label={label} value={p[k]} list={list} sfx={sfx} onChange={v => put(k, v)} />;
              return <>{pl(tr('பாவு count', 'Warp count'), 'warpNe', COUNTS, 's')}{pl(tr('ஊடை count', 'Weft count'), 'weftNe', COUNTS, 's')}{pl(tr('Reed (EPI)', 'Reed (EPI)'), 'epi', REEDS)}{pl(tr('Pick (PPI)', 'Pick (PPI)'), 'ppi', PICKS)}
                <label style={{ display: 'flex', flexDirection: 'column', fontSize: 11, color: '#475569' }}>{tr('மார்க்கெட் துணி', 'Market fabric')}<select aria-label={tr('மார்க்கெட் துணி', 'Market fabric')} value="" onChange={e => { if (e.target.value) setCons(e.target.value); }} style={{ ...styles.input, padding: '4px 6px', width: 200 }}><option value="">{tr('தேர்வு செய்க…', 'Choose…')}</option><optgroup label={tr('40s x 40s காட்டன் (நமது)', '40s x 40s cotton (ours)')}>{OURS.map(([n, c]) => <option key={c} value={c}>40s x 40s — {n}</option>)}</optgroup><optgroup label={tr('மற்ற துணிகள்', 'Other fabrics')}>{PRESETS.map(([n, c]) => <option key={n} value={c}>{n} — {c}</option>)}</optgroup></select></label></>; })()}
          </div>
          <span style={{ fontWeight: 400, color: parsed ? '#166534' : '#b91c1c' }}>{parsed ? tr(`பாவு Ne ${parsed.warpNe} • ஊடை Ne ${parsed.weftNe} • EPI ${parsed.epi} • PPI ${parsed.ppi}`, `Warp Ne ${parsed.warpNe} • Weft Ne ${parsed.weftNe} • EPI ${parsed.epi} • PPI ${parsed.ppi}`) : tr('இப்படி எழுதுங்கள்: 40s x 40s / 92 x 88', 'Write it like: 40s x 40s / 92 x 88')}</span>
        </label>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {sel(tr('நூல் தரம்', 'Yarn quality'), yarn, setYarn, m.yarns)}
          {sel(tr('நெசவு வகை', 'Weave'), weave, setWeave, m.weaves)}
          {sel(tr('தறி', 'Loom'), loom, setLoom, m.looms)}
          {sel(tr('முடிப்பு', 'Finish'), finish, setFinish, m.finishes)}
          {finish === 'print' && <>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, fontWeight: 700, color: '#334155', flex: '1 1 160px' }}>{tr('Print வகை', 'Print type')}<select aria-label={tr('Print வகை', 'Print type')} value={pType} onChange={e => { setPType(e.target.value); setPrintId(''); }} style={styles.input}><option value="__mix">{tr('📊 எங்கள் வழக்கமான கலவை (இயல்பு)', '📊 Our usual mix (default)')}</option><option value="">{tr('பொது (மாஸ்டர் ரேட்)', 'General (master rate)')}</option>{Array.from(new Set([...plists.types, ...prints.map(p => p.type)])).map(t => <option key={t} value={t}>{t}{prints.some(p => p.type === t && fabricOfPrint(p) === printFabricOfYarn(yarn)) ? '' : tr(' (ரேட் இல்லை)', ' (no rate)')}</option>)}</select></label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, fontWeight: 700, color: '#334155', flex: '1 1 150px' }}>{tr('மையம்', 'Centre')}<select aria-label={tr('மையம்', 'Centre')} value={pCentre} onChange={e => { setPCentre(e.target.value); setPrintId(''); }} style={styles.input} disabled={!pType || pType === '__mix'}><option value="">{tr('மலிவானது (தானாக)', 'Cheapest (auto)')}</option>{Array.from(new Set([...plists.centres, ...prints.map(p => p.centre)])).map(c => <option key={c} value={c}>{c}{prints.some(p => p.type === pType && p.centre === c && fabricOfPrint(p) === printFabricOfYarn(yarn)) ? '' : tr(' (ரேட் இல்லை)', ' (no rate)')}</option>)}</select></label>
            <RatePick label={tr('Print ₹/மீ', 'Print ₹/m')} value={pManual} list={PRINT_RATE_OPTS} onChange={setPManual} />
            {pType && !pr && <span style={{ alignSelf: 'flex-end', fontSize: 12, color: '#b45309' }}>⚠️ {tr('இந்த வகை / மையத்துக்கு ரேட் இல்லை — மாஸ்டர் ரேட் பயன்படுகிறது. கீழே 🖨️ அட்டவணையில் சேர்க்கவும்.', 'No quote for this type / centre — master rate used. Add it in the 🖨️ card below.')}</span>}
            {pType === '__mix' && <span style={{ alignSelf: 'flex-end', fontSize: 12, color: '#9d174d', flex: '1 1 100%' }}>📊 {mixed.parts.map(x => `${x.part.type} (${x.q ? x.q.centre : '—'}) ${x.part.share}%: ${x.q ? `₹${Math.round(landed(x.q))}` : tr('ரேட் இல்லை', 'no rate')}`).join(' • ')}{mixed.quote ? tr(` → கலவை ₹${(mixed.quote.rate + mixed.quote.transport).toFixed(2)}/மீ`, ` → mix ₹${(mixed.quote.rate + mixed.quote.transport).toFixed(2)}/m`) : ''}</span>}
            {pr && pr.id === 'manual' && <span style={{ alignSelf: 'flex-end', fontSize: 12, color: '#9d174d', fontWeight: 700 }}>✋ {tr(`நீங்கள் தேர்ந்த print ரேட் ₹${pManual}/மீ (அட்டவணை / கலவைக்குப் பதில்)`, `Your print rate ₹${pManual}/m (instead of the card / mix)`)}</span>}
            {pr && pr.id !== 'mix' && pr.id !== 'manual' && <span style={{ alignSelf: 'flex-end', fontSize: 12, color: '#9d174d' }}>🖨️ {fabricOfPrint(pr)} • {pr.centre} • {pr.party || '-'} • ₹{pr.rate}{pr.transport ? ` + ₹${pr.transport}` : ''}/மீ</span>}
          </>}
          {finish !== 'grey' && (() => { const fn = m.finishes.find(x => x.id === finish); const dl = pr && pr.shrink > 0 ? pr.shrink : fn?.lenShrink || 0; const dw = fn?.widthShrink || 0; const box = (lab: string, v: string, set: (x: string) => void, d: number) => <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, fontWeight: 700, color: '#334155' }}>{lab}<span style={{ display: 'flex', gap: 2 }}><select aria-label={lab} value={v === '' ? '' : (['0', '2', '3', '4', '5', '6', '7', '8', '10', '12', '15'].includes(v) ? v : 'x')} onChange={e => set(e.target.value === 'x' ? String(d) : e.target.value)} style={{ ...styles.input, width: 120, borderColor: v !== '' ? '#7c3aed' : undefined }}><option value="">{tr(`இயல்பு ${d}%`, `Default ${d}%`)}</option>{[0, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15].map(n => <option key={n} value={String(n)}>{n}%</option>)}<option value="x">{tr('✏️ வேறு', '✏️ Other')}</option></select>{v !== '' && !['0', '2', '3', '4', '5', '6', '7', '8', '10', '12', '15'].includes(v) && <input aria-label={lab} inputMode="decimal" value={v} onChange={e => set(e.target.value)} style={{ ...styles.input, width: 60 }} />}</span></label>;
            return <>{box(tr('நீளச் சுருக்கம்', 'Length shrink'), sLen, setSLen, dl)}{box(tr('அகலச் சுருக்கம்', 'Width shrink'), sWid, setSWid, dw)}</>; })()}
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, fontWeight: 700, color: '#334155' }}>{tr('முடிந்த அகலம்', 'Finished width')}<div style={{ display: 'flex', gap: 4 }}>{m.widths.map(w => <button key={w} type="button" onClick={() => setWidth(w)} style={{ ...styles.secondaryBtn, padding: '6px 12px', fontWeight: 800, background: width === w ? '#1e3a8a' : undefined, color: width === w ? 'white' : undefined }}>{w}"</button>)}</div></label>
        </div>
      </div>

      {res && three.length > 0 && <div style={{ border: '2px solid #0f172a', borderRadius: 14, padding: 14, marginBottom: 12, background: '#f8fafc' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, alignItems: 'baseline' }}>
          <b style={{ fontSize: 16 }}>🎯 {tr('இந்தத் துணியின் விலை — ஒரு மீட்டருக்கு', 'This fabric’s price — per metre')}</b>
          <span style={{ fontSize: 13, color: '#334155' }}>{tr('தர எண்', 'Quality code')}: <b style={{ fontFamily: 'monospace', fontSize: 15 }}>{qCode}</b> • {cons} • {width}" • GSM {res.gsm.toFixed(0)}</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, margin: '10px 0' }}>
          {three.map(t => <div key={t.fid} style={{ background: 'white', border: `2px solid ${t.color}`, borderRadius: 12, padding: '10px 12px', outline: t.fid === finish ? `3px solid ${t.color}33` : undefined }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: t.color }}>{t.label}{t.fid === finish ? ' ◀' : ''}</div>
            <div style={{ fontSize: 28, fontWeight: 900, color: t.color }}>{t.r ? `₹${r2(t.r.finished)}` : '-'}</div>
            {t.r && <div style={{ fontSize: 11.5, color: '#475569', lineHeight: 1.5 }}>{t.fid === 'grey' ? tr(`நூல் ₹${r2(t.r.yarnCost)} + sizing ₹${r2(t.r.sizing)} + நெசவு ₹${r2(t.r.weaving)}`, `yarn ₹${r2(t.r.yarnCost)} + sizing ₹${r2(t.r.sizing)} + weaving ₹${r2(t.r.weaving)}`) : tr(`grey ₹${r2(t.r.grey)} + ${t.fid === 'print' ? 'print' : 'சாயம்'} ₹${r2(t.r.process)} • சுருக்கம் ${r2(t.r.lenShrink)}% / ${r2(t.r.widthShrink)}%`, `grey ₹${r2(t.r.grey)} + ${t.fid === 'print' ? 'print' : 'dyeing'} ₹${r2(t.r.process)} • shrink ${r2(t.r.lenShrink)}% / ${r2(t.r.widthShrink)}%`)}{t.fid === 'print' && <><br />{prForPrint ? (prForPrint.id === 'mix' ? tr('📊 எங்கள் print கலவை', '📊 our print mix') : prForPrint.id === 'manual' ? tr(`✋ நீங்கள் தேர்ந்த ₹${pManual}`, `✋ your ₹${pManual}`) : `🖨️ ${prForPrint.type} • ${prForPrint.centre}`) : tr('மாஸ்டர் print ரேட்', 'master print rate')}</>}{sh && <><br /><b>{tr(`${sheetKey}: ஒரு பீஸுக்கு ₹${r2(t.r.finished * area / width)}`, `${sheetKey}: ₹${r2(t.r.finished * area / width)} a piece`)}</b></>}</div>}
          </div>)}
        </div>
        {/* how the money builds up, step by step */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
          {[[tr('🌱 பஞ்சு', '🌱 Cotton'), cottonKg ? `₹${r2(cottonKg)}/${tr('கிலோ', 'kg')}` : '-'], [tr('🧵 நூல்', '🧵 Yarn'), `₹${pcs(res.warpRate)}/${tr('கிலோ', 'kg')}`], [tr('🏭 Grey துணி', '🏭 Grey cloth'), `₹${r2(three[0]?.r?.finished || 0)}/${tr('மீ', 'm')}`], [tr('🎨 Dyed / 🖨️ Printed', '🎨 Dyed / 🖨️ Printed'), three.slice(1).map(t => (t.r ? `₹${r2(t.r.finished)}` : '-')).join(' / ')]].map(([a, b], i) => <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{i > 0 && <span style={{ color: '#94a3b8', fontWeight: 900 }}>→</span>}<span style={{ background: 'white', border: '1px solid #cbd5e1', borderRadius: 20, padding: '3px 10px' }}>{a} <b>{b}</b></span></span>)}
        </div>
        <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: '#334155' }}>📋 {tr('சப்ளையருக்கு அனுப்ப நிலையான வாங்கும் spec:', 'Standard purchase spec for the supplier:')}</span>
          <ShareBar doc={{ title: tr(`துணி வாங்கும் spec — ${qCode}`, `Fabric purchase spec — ${qCode}`), headers: [tr('விவரம்', 'Item'), tr('நிபந்தனை', 'Requirement')], rows: [
            [tr('தர எண்', 'Quality code'), qCode], [tr('அமைப்பு (count / reed x pick)', 'Construction (count / reed x pick)'), cons], [tr('நூல்', 'Yarn'), yq?.name || yarn],
            [tr('முடிந்த அகலம் (குறைந்தது)', 'Finished width (minimum)'), `${width}"`], [tr('Grey அகலம்', 'Grey width'), `${res.greyWidth.toFixed(1)}"`],
            ['GSM', `${res.gsm.toFixed(0)} ± 5% (${(res.gsm * 0.95).toFixed(0)}–${(res.gsm * 1.05).toFixed(0)})`], [tr('100 மீட்டர் எடை', 'Weight of 100 m'), `${(res.glm / 10).toFixed(1)} kg ± 5%`],
            [tr('நீளச் சுருக்கம் (அதிகபட்சம்)', 'Length shrink (max)'), `${r2(res.lenShrink)}%`], [tr('அகலச் சுருக்கம் (அதிகபட்சம்)', 'Width shrink (max)'), `${r2(res.widthShrink)}%`],
            ...three.map(t => [tr(`இலக்கு விலை — ${t.label}`, `Target price — ${t.label}`), t.r ? `₹${r2(t.r.finished)}/${tr('மீ', 'm')}` : '-'] as Cell[]),
            [tr('சோதனை', 'Check'), tr('ஒவ்வொரு lot-லும் 1 மீ வெட்டி எடை (GSM), அகலம், கழுவிய பின் சுருக்கம் பார்க்கவும்', 'Cut 1 m from every lot: weigh (GSM), measure width, wash and check shrink')]
          ] }} />
        </div>
      </div>}
      {res && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12, marginBottom: 12 }}>
        <div style={{ border: '2px solid #1e3a8a', borderRadius: 12, padding: 12 }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
            {[[tr('முடிந்த துணி', 'Finished'), `₹${r2(res.finished)}/${tr('மீ', 'm')}`, '#1e3a8a'], ['GSM', res.gsm.toFixed(0), '#0f766e'], [tr('Grey', 'Grey'), `₹${r2(res.grey)}`, '#475569']].map(([t, v, c]) => <div key={t} style={{ flex: '1 1 90px' }}><div style={{ fontSize: 12, color: c, fontWeight: 700 }}>{t}</div><div style={{ fontSize: 22, fontWeight: 800, color: c }}>{v}</div></div>)}
          </div>
          {!res.ok && <div style={{ color: '#b91c1c', fontSize: 13, marginBottom: 6 }}>⚠️ {tr('நூல் ரேட் இல்லை — மேலே இன்றைய பஞ்சு ரேட்டைப் போடுங்கள், அல்லது கீழே நூல் ரேட்.', 'No yarn rate — enter today’s cotton rate above, or a yarn rate below.')}</div>}
          <TableWrap minWidth={280}><tbody>{rows.map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0', fontWeight: i === 6 || i === 8 ? 800 : 400 }}><td style={{ ...styles.td, padding: '4px 8px' }}>{r[0]}</td><td style={{ ...styles.td, padding: '4px 8px', textAlign: 'right' }}>{r[1]}</td></tr>)}</tbody></TableWrap>
          <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>{tr(`பாவு நூல் ₹${pcs(res.warpRate)}/கிலோ (${how(res.warpHow)}) • ஊடை ₹${pcs(res.weftRate)}/கிலோ (${how(res.weftHow)}) • இழைகள் ${pcs(res.ends)}`, `Warp yarn ₹${pcs(res.warpRate)}/kg (${how(res.warpHow)}) • Weft ₹${pcs(res.weftRate)}/kg (${how(res.weftHow)}) • Ends ${pcs(res.ends)}`)}</div>
          {res.lenShrink + res.widthShrink > 0 && <div style={{ marginTop: 8, background: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: 8, padding: '8px 10px', fontSize: 12.5, lineHeight: 1.7 }}>
            <b>📐 {tr('சுருக்கம் & process கணக்கு', 'Shrinkage & process working')}</b><br />
            {tr(`① அகலச் சுருக்கம் ${r2(res.widthShrink)}% → ${width}" முடிந்த அகலத்துக்கு grey அகலம் ${width} ÷ (1 − ${r2(res.widthShrink / 100)}) = ${res.greyWidth.toFixed(1)}" (தறியில் reed அகலம் ${res.reedWidth.toFixed(1)}") — கூடுதல் இழை, ஊடை நூல் ஏற்கனவே நூல் செலவில் சேர்ந்துள்ளது.`, `① Width shrink ${r2(res.widthShrink)}% → for ${width}" finished you weave ${width} ÷ (1 − ${r2(res.widthShrink / 100)}) = ${res.greyWidth.toFixed(1)}" grey (reed ${res.reedWidth.toFixed(1)}") — the extra ends and weft are already in the yarn cost.`)}<br />
            {tr(`② நீளச் சுருக்கம் ${r2(res.lenShrink)}% → 1 மீ முடிந்த துணிக்கு grey 1 ÷ (1 − ${r2(res.lenShrink / 100)}) = ${res.greyPerFinished.toFixed(3)} மீ.`, `② Length shrink ${r2(res.lenShrink)}% → 1 m finished needs 1 ÷ (1 − ${r2(res.lenShrink / 100)}) = ${res.greyPerFinished.toFixed(3)} m grey.`)}<br />
            {tr(`③ Grey ₹${r2(res.grey / res.greyPerFinished)}/மீ × ${res.greyPerFinished.toFixed(3)} = ₹${r2(res.grey)}`, `③ Grey ₹${r2(res.grey / res.greyPerFinished)}/m × ${res.greyPerFinished.toFixed(3)} = ₹${r2(res.grey)}`)}<br />
            {tr(`④ Process ₹${r2(res.processRate)} / grey மீ (processor grey மீட்டருக்குக் கூலி வாங்குவார்) × ${res.greyPerFinished.toFixed(3)} = ₹${r2(res.process)}`, `④ Process ₹${r2(res.processRate)} per grey m (the processor charges on grey metres) × ${res.greyPerFinished.toFixed(3)} = ₹${r2(res.process)}`)}<br />
            <b>{tr(`⑤ முடிந்த துணி = ₹${r2(res.grey)} + ₹${r2(res.process)} = ₹${r2(res.finished)}/மீ — இதில் சுருக்கத்தால் மட்டும் ₹${r2(res.shrinkLoss)}/மீ கூடுதல்.`, `⑤ Finished = ₹${r2(res.grey)} + ₹${r2(res.process)} = ₹${r2(res.finished)}/m — of which ₹${r2(res.shrinkLoss)}/m is due to shrinkage alone.`)}</b>
          </div>}
          <ShareBar doc={{ title: tr(`துணி செலவு — ${cons} • ${width}"`, `Fabric cost — ${cons} • ${width}"`), headers: [tr('விவரம்', 'Item'), tr('₹ / மீ', '₹ / m')], rows }} />
        </div>

        <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12 }}>
          <b>🆚 {tr('சப்ளையர் ரேட்டுடன் ஒப்பீடு', 'Compare with the supplier’s rate')}</b>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0' }}>
            <input aria-label={tr('சப்ளையர் ரேட் ₹/மீ', 'Supplier ₹/m')} inputMode="decimal" placeholder={tr('சப்ளையர் ₹/மீ', 'Supplier ₹/m')} value={supplier} onChange={e => setSupplier(e.target.value)} style={{ ...styles.input, width: 140 }} />
            <select aria-label={tr('கடைசியாக வாங்கியது', 'Last bought')} value="" onChange={e => setSupplier(e.target.value)} style={{ ...styles.input, maxWidth: 230 }}><option value="">{tr('அல்லது GRN-லிருந்து…', 'or from a GRN…')}</option>{lastBuy.slice(0, 30).map(x => <option key={x.id} value={x.rate_per_meter}>{x.item_name} {x.design_no && x.design_no !== '-' ? x.design_no : ''} — ₹{x.rate_per_meter}</option>)}</select>
          </div>
          {num(supplier) > 0 && (() => { const d = num(supplier) - res.finished; const pct = (d / res.finished) * 100; return <div style={{ fontSize: 15, fontWeight: 800, color: d > 0 ? '#b91c1c' : '#166534' }}>{d > 0 ? tr(`சப்ளையர் ₹${r2(d)}/மீ (${pct.toFixed(0)}%) கூடுதல் — விலை பேசலாம்`, `Supplier is ₹${r2(d)}/m (${pct.toFixed(0)}%) above cost — room to negotiate`) : tr(`சப்ளையர் ரேட் கணக்கிட்ட செலவுக்குள் (₹${r2(-d)} குறைவு)`, `Supplier rate is within cost (₹${r2(-d)} below)`)}</div>; })()}
          <div style={{ marginTop: 12 }}><b>📏 {tr('அகலம் வாரியாக', 'By width')}</b>
            <TableWrap minWidth={280}><thead><tr style={{ background: '#1e3a8a', color: 'white' }}>{[tr('அகலம்', 'Width'), '₹/மீ', 'GSM'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead><tbody>{byWidth.map(x => <tr key={x.w} style={{ borderBottom: '1px solid #e2e8f0', fontWeight: x.w === width ? 800 : 400 }}><td style={styles.td}>{x.w}"</td><td style={{ ...styles.td, textAlign: 'right' }}>{x.r ? r2(x.r.finished) : '-'}</td><td style={{ ...styles.td, textAlign: 'right' }}>{x.r ? x.r.gsm.toFixed(0) : '-'}</td></tr>)}</tbody></TableWrap>
          </div>
        </div>
      </div>}

      {finish === 'print' && res && pr && pr.id !== 'mix' && pr.id !== 'manual' && (() => { const same = prints.filter(x => x.type === pr.type && fabricOfPrint(x) === fabricOfPrint(pr)).map(x => ({ x, r: costFabric(m, rates2!, cons, yarn, weave, loom, finish, width, x, shr) })).filter(y => y.r).sort((a, b) => a.r!.finished - b.r!.finished); const best = same[0]?.x.id; const H = [tr('மையம்', 'Centre'), tr('Printer', 'Printer'), tr('Print ₹/மீ', 'Print ₹/m'), tr('Transport ₹/மீ', 'Transport ₹/m'), tr('முடிந்த துணி ₹/மீ', 'Finished ₹/m'), tr('குறைந்த ஆர்டர்', 'Min order'), tr('நாள்', 'Days'), tr('ரேட் தேதி', 'Quote date')]; return <div style={{ border: '2px solid #9d174d', borderRadius: 12, padding: 12, marginBottom: 12 }}>
        <b style={{ color: '#9d174d' }}>🖨️ {tr(`"${pr.type}" (${fabricOfPrint(pr)}) — எந்த மையத்தில் மலிவு? (${width}" துணி)`, `"${pr.type}" (${fabricOfPrint(pr)}) — which centre is cheapest? (${width}" fabric)`)}</b>
        <ShareBar doc={{ title: tr(`${pr.type} printing ஒப்பீடு — ${cons} • ${width}"`, `${pr.type} printing comparison — ${cons} • ${width}"`), headers: H, rows: same.map(y => [y.x.centre, y.x.party || '-', y.x.rate, y.x.transport, r2(y.r!.finished), y.x.minOrder || '-', y.x.days || '-', dmy(y.x.date)]) }} />
        <TableWrap minWidth={720}><thead><tr style={{ background: '#9d174d', color: 'white' }}>{H.map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead><tbody>{same.map(y => <tr key={y.x.id} style={{ borderBottom: '1px solid #e2e8f0', background: y.x.id === best ? '#dcfce7' : undefined, fontWeight: y.x.id === pr.id ? 800 : 400, cursor: 'pointer' }} onClick={() => { setPType(y.x.type); setPCentre(y.x.centre); setPrintId(y.x.id); }}><td style={styles.td}>{y.x.centre}{y.x.id === best ? ' ✅' : ''}</td><td style={styles.td}>{y.x.party || '-'}</td><td style={{ ...styles.td, textAlign: 'right' }}>{y.x.rate}</td><td style={{ ...styles.td, textAlign: 'right' }}>{y.x.transport || '-'}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 800 }}>{r2(y.r!.finished)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{y.x.minOrder ? pcs(y.x.minOrder) : '-'}</td><td style={{ ...styles.td, textAlign: 'right' }}>{y.x.days || '-'}</td><td style={{ ...styles.td, color: daysAgo(y.x.date) > 30 ? '#b45309' : '#64748b', fontWeight: daysAgo(y.x.date) > 30 ? 700 : 400 }}>{dmy(y.x.date)}{daysAgo(y.x.date) > 30 ? ' ⚠️' : ''}</td></tr>)}</tbody></TableWrap>
        <div style={{ fontSize: 11, color: '#64748b' }}>{tr('வரிசையை அழுத்தினால் அந்த மையம் தேர்வாகும். ⚠️ = 30 நாளுக்கு மேல் பழைய ரேட் — புதிய quotation கேளுங்கள்.', 'Press a row to pick that centre. ⚠️ = quote older than 30 days — ask for a fresh one.')}</div>
      </div>; })()}

      <PrintRateCard prints={prints} lists={plists} busy={busy} onSave={(r, id) => void act(() => savePrintRate(r, id), r ? tr('Printing ரேட் சேமிக்கப்பட்டது', 'Printing rate saved') : tr('நீக்கப்பட்டது', 'Deleted'))} />

      {/* garment: which width gives the cheapest piece */}
      {res && <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, marginBottom: 12 }}>
        <b>👗 {tr('ஆடைக்கு: எந்த அகலத்தில் ஒரு பீஸ் மலிவு?', 'For a garment: which width makes the cheapest piece?')}</b>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '6px 0' }}>
          <select aria-label={tr('Cost Sheet', 'Cost Sheet')} value={sheetKey} onChange={e => setSheetKey(e.target.value)} style={{ ...styles.input, maxWidth: 280 }}><option value="">{tr('Cost Sheet தேர்வு…', 'Choose a Cost Sheet…')}</option>{Object.entries(sheets).sort().map(([k, s]) => <option key={k} value={k}>{s.model || k} — {num(s.consumption)} {tr('மீ', 'm')}</option>)}</select>
          <label style={{ fontSize: 12, display: 'flex', gap: 4, alignItems: 'center' }}>{tr('அந்த அளவு எந்த அகலத்துக்கு:', 'That consumption is for width:')}{m.widths.map(w => <button key={w} type="button" onClick={() => setSheetWidth(w)} style={{ ...styles.secondaryBtn, padding: '3px 8px', background: sheetWidth === w ? '#0f766e' : undefined, color: sheetWidth === w ? 'white' : undefined }}>{w}"</button>)}</label>
        </div>
        {sh ? <TableWrap minWidth={420}><thead><tr style={{ background: '#0f766e', color: 'white' }}>{[tr('அகலம்', 'Width'), tr('ஒரு பீஸுக்கு மீ', 'm per piece'), '₹/மீ', tr('துணி ₹/பீஸ்', 'Fabric ₹/piece')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead><tbody>{(() => { const xs = byWidth.map(x => ({ w: x.w, mt: area / x.w, c: x.r ? (area / x.w) * x.r.finished : 0 })); const best = Math.min(...xs.filter(x => x.c > 0).map(x => x.c)); return xs.map(x => <tr key={x.w} style={{ borderBottom: '1px solid #e2e8f0', background: x.c === best ? '#dcfce7' : undefined, fontWeight: x.c === best ? 800 : 400 }}><td style={styles.td}>{x.w}"{x.c === best ? ' ✅' : ''}</td><td style={{ ...styles.td, textAlign: 'right' }}>{x.mt.toFixed(2)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{byWidth.find(b => b.w === x.w)?.r ? r2(byWidth.find(b => b.w === x.w)!.r!.finished) : '-'}</td><td style={{ ...styles.td, textAlign: 'right' }}>{x.c ? r2(x.c) : '-'}</td></tr>); })()}</tbody></TableWrap> : <div style={{ fontSize: 12, color: '#64748b' }}>{tr('ஒரு Cost Sheet-ஐத் தேர்ந்தெடுங்கள் — அதன் துணி அளவை வைத்து 36" / 44" / 58" ஒவ்வொன்றிலும் ஒரு பீஸுக்கு எத்தனை மீட்டர், எவ்வளவு ₹ என்று காட்டும் (வெட்டும் வீண் கணக்கில் இல்லை).', 'Choose a Cost Sheet — from its fabric per piece it shows metres and ₹ per piece at 36" / 44" / 58" (cutting waste not counted).')}</div>}
      </div>}

      {/* yarn quotes + saved fabrics */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12, marginBottom: 12 }}>
        <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12 }}>
          <b>🧶 {tr('நூல் ரேட் (மில் / ஏஜென்ட் சொன்னது)', 'Yarn rate (from a mill / agent)')}</b>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0' }}>
            <select aria-label={tr('நூல்', 'Yarn')} value={qKey} onChange={e => setQKey(e.target.value)} style={{ ...styles.input, maxWidth: 220 }}><option value="">{tr('நூல் தரம் + count…', 'Quality + count…')}</option>{m.yarns.flatMap(y => [20, 30, 34, 40, 50, 60, 80].map(n => <option key={yarnKey(y.id, n)} value={yarnKey(y.id, n)}>{y.name} {n}s</option>))}{parsed && [parsed.warpNe, parsed.weftNe].map(n => <option key={'p' + n} value={yarnKey(yarn, n)}>{m.yarns.find(y => y.id === yarn)?.name} {n}s</option>)}</select>
            <input aria-label={tr('₹/கிலோ', '₹/kg')} inputMode="decimal" placeholder="₹/கிலோ" value={qRate} onChange={e => setQRate(e.target.value)} style={{ ...styles.input, width: 100 }} />
            <button type="button" disabled={busy || !qKey} onClick={() => void act(() => saveYarnQuote(qKey, num(qRate) || null), tr('நூல் ரேட் சேமிக்கப்பட்டது', 'Yarn rate saved')).then(() => setQRate(''))} style={styles.primaryBtn}>{tr('சேமி', 'Save')}</button>
          </div>
          <TableWrap minWidth={280}><tbody>{Object.entries(rates.yarn).map(([k, q]) => { const [qid, ne] = k.split('|'); const est = yarnRate(m, { ...rates2!, yarn: {} }, qid, +ne); return <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{m.yarns.find(y => y.id === qid)?.name || qid} {ne}s</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 700 }}>₹{pcs(q.rate)}</td><td style={{ ...styles.td, fontSize: 11, color: daysAgo(q.date) > 15 ? '#b45309' : '#64748b' }}>{dmy(q.date)}{est.rate ? tr(` • மதிப்பீடு ₹${pcs(est.rate)}`, ` • est. ₹${pcs(est.rate)}`) : ''}</td></tr>; })}</tbody></TableWrap>
          <div style={{ fontSize: 11, color: '#64748b' }}>{tr('ரேட்டை அழிக்க: காலியாக விட்டு சேமி.', 'To remove: leave the rate empty and save.')}</div>
        </div>
        <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12 }}>
          <b>💾 {tr('சேமித்த துணிகள்', 'Saved fabrics')}</b>
          <div style={{ display: 'flex', gap: 6, margin: '6px 0' }}><input aria-label={tr('பெயர்', 'Name')} placeholder={qCode || tr('உ.ம். நைட்டி cambric', 'e.g. Nighty cambric')} value={fname} onChange={e => setFname(e.target.value)} style={{ ...styles.input, flex: 1 }} /><button type="button" disabled={busy || !parsed} onClick={() => void act(() => saveFabric({ name: fname.trim() || qCode, construction: cons, yarn, weave, loom, finish, width, supplierRate: num(supplier) || undefined, printId: finish === 'print' && pr && pr.id !== 'mix' && pr.id !== 'manual' ? pr.id : undefined, saved: todayStr() }, fname.trim() || qCode), tr('சேமிக்கப்பட்டது', 'Saved')).then(() => setFname(''))} style={styles.primaryBtn}>{tr('சேமி', 'Save')}</button></div>
          <TableWrap minWidth={280}><tbody>{Object.values(saved).map(f => { const r = costFabric(m, rates2!, f.construction, f.yarn, f.weave, f.loom, f.finish, f.width, f.printId ? prints.find(x => x.id === f.printId) || null : null); return <tr key={f.name} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><button type="button" onClick={() => { setCons(f.construction); setYarn(f.yarn); setWeave(f.weave); setLoom(f.loom); setFinish(f.finish); setWidth(f.width); setSupplier(f.supplierRate ? String(f.supplierRate) : ''); const fp = prints.find(x => x.id === f.printId); setPType(fp?.type || ''); setPCentre(fp?.centre || ''); setPrintId(f.printId || ''); }} style={{ background: 'none', border: 'none', padding: 0, color: '#1d4ed8', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}>{f.name}</button><div style={{ fontSize: 11, color: '#64748b' }}>{f.construction} • {f.width}"</div></td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 700 }}>{r ? `₹${r2(r.finished)}` : '-'}</td><td style={styles.td}><button type="button" disabled={busy} onClick={() => { if (window.confirm(tr(`"${f.name}" நீக்கவா?`, `Delete "${f.name}"?`))) void act(() => saveFabric(null, f.name), tr('நீக்கப்பட்டது', 'Deleted')); }} style={{ ...styles.secondaryBtn, padding: '1px 6px' }}>🗑️</button></td></tr>; })}</tbody></TableWrap>
          <div style={{ fontSize: 11, color: '#64748b' }}>{tr('இன்றைய பஞ்சு ரேட்டில் ஒவ்வொன்றின் செலவும் தானாக மாறும்.', 'Each one’s cost follows today’s cotton rate.')}</div>
        </div>
      </div>

      {/* masters */}
      <button type="button" onClick={() => setShowM(!showM)} style={styles.secondaryBtn}>⚙️ {tr('மாஸ்டர் மதிப்புகள் (நூல் பயன் %, crimp, pick கூலி, process ரேட், சுருக்கம்…)', 'Master values (yarn yield %, crimp, pick rate, process rate, shrinkage…)')}</button>
      {showM && <div style={{ marginTop: 8 }}>
        <MasterEditor m={m} busy={busy} onSave={x => void act(() => saveMasters(x), tr('மாஸ்டர் சேமிக்கப்பட்டது', 'Masters saved'))} />
        <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>{tr('இவை மாதிரி மதிப்புகள் — உங்கள் மில், நெசவாளர், processor ரேட்டுக்கு மாற்றுங்கள்.', 'These are sample values — change them to your mill, weaver and processor rates.')} <button type="button" onClick={() => { if (window.confirm(tr('மாதிரி மதிப்புகளுக்குத் திரும்பவா?', 'Reset to the sample values?'))) void act(() => saveMasters(DEFAULT_MASTERS), tr('மீட்டமைக்கப்பட்டது', 'Reset')); }} style={{ ...styles.secondaryBtn, padding: '1px 8px', fontSize: 11 }}>{tr('மாதிரிக்குத் திரும்பு', 'Reset to samples')}</button></div>
      </div>}
    </div>
  );
}

/** simple table editors for the four master lists */
function MasterEditor({ m, busy, onSave }: { m: FabMasters; busy: boolean; onSave: (x: FabMasters) => void }) {
  const [x, setX] = useState<FabMasters>(JSON.parse(JSON.stringify(m)));
  const numIn = (v: number, set: (n: number) => void, w = 70) => <input inputMode="decimal" value={String(v)} onChange={e => set(Number(e.target.value) || 0)} style={{ ...styles.input, width: w, padding: '3px 6px' }} />;
  const txtIn = (v: string, set: (s: string) => void) => <input value={v} onChange={e => set(e.target.value)} style={{ ...styles.input, width: 150, padding: '3px 6px' }} />;
  const upd = (f: (y: FabMasters) => void) => { const y: FabMasters = JSON.parse(JSON.stringify(x)); f(y); setX(y); };
  const table = (title: string, heads: string[], body: ReactNode, add: () => void) => <div style={{ marginBottom: 10 }}><b>{title}</b> <button type="button" onClick={add} style={{ ...styles.secondaryBtn, padding: '1px 8px', fontSize: 12 }}>＋</button><TableWrap minWidth={520}><thead><tr style={{ background: '#334155', color: 'white' }}>{heads.map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead><tbody>{body}</tbody></TableWrap></div>;
  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12 }}>
      {table(tr('நூல் தரங்கள்', 'Yarn qualities'), [tr('பெயர்', 'Name'), tr('பஞ்சு?', 'Cotton?'), tr('பயன் %', 'Yield %'), tr('கூலி அடிப்படை ₹/கிலோ', 'Conv. base ₹/kg'), tr('+ count-க்கு ₹', '+ ₹ per count'), tr('நிலையான ரேட் ₹/கிலோ', 'Fixed ₹/kg')], x.yarns.map((y, i) => <tr key={y.id}><td style={styles.td}>{txtIn(y.name, s => upd(z => { z.yarns[i].name = s; }))}</td><td style={styles.td}><input type="checkbox" checked={y.cotton} onChange={e => upd(z => { z.yarns[i].cotton = e.target.checked; })} /></td><td style={styles.td}>{numIn(y.yieldPct, n => upd(z => { z.yarns[i].yieldPct = n; }))}</td><td style={styles.td}>{numIn(y.convBase, n => upd(z => { z.yarns[i].convBase = n; }))}</td><td style={styles.td}>{numIn(y.convPerCount, n => upd(z => { z.yarns[i].convPerCount = n; }))}</td><td style={styles.td}>{numIn(y.fixedRate, n => upd(z => { z.yarns[i].fixedRate = n; }))}</td></tr>), () => upd(z => { z.yarns.push({ id: 'y' + Date.now(), name: 'New', cotton: true, yieldPct: 85, convBase: 40, convPerCount: 1.2, fixedRate: 0 }); }))}
      {table(tr('நெசவு வகைகள்', 'Weaves'), [tr('பெயர்', 'Name'), tr('பாவு crimp %', 'Warp crimp %'), tr('ஊடை crimp %', 'Weft crimp %')], x.weaves.map((w, i) => <tr key={w.id}><td style={styles.td}>{txtIn(w.name, s => upd(z => { z.weaves[i].name = s; }))}</td><td style={styles.td}>{numIn(w.warpCrimp, n => upd(z => { z.weaves[i].warpCrimp = n; }))}</td><td style={styles.td}>{numIn(w.weftCrimp, n => upd(z => { z.weaves[i].weftCrimp = n; }))}</td></tr>), () => upd(z => { z.weaves.push({ id: 'w' + Date.now(), name: 'New', warpCrimp: 8, weftCrimp: 6 }); }))}
      {table(tr('தறிகள்', 'Looms'), [tr('பெயர்', 'Name'), tr('ஒரு pick-க்கு ₹ (மீட்டருக்கு)', '₹ per pick (a metre)')], x.looms.map((l, i) => <tr key={l.id}><td style={styles.td}>{txtIn(l.name, s => upd(z => { z.looms[i].name = s; }))}</td><td style={styles.td}>{numIn(l.perPick, n => upd(z => { z.looms[i].perPick = n; }))}</td></tr>), () => upd(z => { z.looms.push({ id: 'l' + Date.now(), name: 'New', perPick: 0.12 }); }))}
      {table(tr('முடிப்பு / Process', 'Finish / Process'), [tr('பெயர்', 'Name'), tr('₹/மீ', '₹/m'), tr('நீள சுருக்கம் %', 'Length shrink %'), tr('அகல சுருக்கம் %', 'Width shrink %')], x.finishes.map((f, i) => <tr key={f.id}><td style={styles.td}>{txtIn(f.name, s => upd(z => { z.finishes[i].name = s; }))}</td><td style={styles.td}>{numIn(f.rate, n => upd(z => { z.finishes[i].rate = n; }))}</td><td style={styles.td}>{numIn(f.lenShrink, n => upd(z => { z.finishes[i].lenShrink = n; }))}</td><td style={styles.td}>{numIn(f.widthShrink, n => upd(z => { z.finishes[i].widthShrink = n; }))}</td></tr>), () => upd(z => { z.finishes.push({ id: 'f' + Date.now(), name: 'New', rate: 10, lenShrink: 5, widthShrink: 6 }); }))}
      {table(tr('எங்கள் print கலவை (% — மொத்தம் 100)', 'Our print mix (% — total 100)'), [tr('Print வகை', 'Print type'), tr('மையம்', 'Centre'), '%'], (x.printMix || []).map((p, i) => <tr key={i}><td style={styles.td}>{txtIn(p.type, s2 => upd(z => { z.printMix![i].type = s2; }))}</td><td style={styles.td}>{txtIn(p.centre, s2 => upd(z => { z.printMix![i].centre = s2; }))}</td><td style={styles.td}>{numIn(p.share, n => upd(z => { z.printMix![i].share = n; }))}</td></tr>), () => upd(z => { z.printMix = [...(z.printMix || []), { type: 'Screen / Table', centre: 'Jaipur', share: 0 }]; }))}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <label>Sizing ₹/{tr('கிலோ', 'kg')} {numIn(x.sizingPerKg, n => upd(z => { z.sizingPerKg = n; }))}</label>
        <label>{tr('பாவு வீண் %', 'Warp waste %')} {numIn(x.warpWaste, n => upd(z => { z.warpWaste = n; }))}</label>
        <label>{tr('ஊடை வீண் %', 'Weft waste %')} {numIn(x.weftWaste, n => upd(z => { z.weftWaste = n; }))}</label>
        <label>{tr('Selvedge இழைகள்', 'Selvedge ends')} {numIn(x.selvedgeEnds, n => upd(z => { z.selvedgeEnds = n; }))}</label>
        <label>{tr('அகலங்கள் (")', 'Widths (")')} <input value={x.widths.join(',')} onChange={e => upd(z => { z.widths = e.target.value.split(',').map(Number).filter(n => n > 0); })} style={{ ...styles.input, width: 110, padding: '3px 6px' }} /></label>
        <button type="button" disabled={busy} onClick={() => onSave(x)} style={styles.primaryBtn}>💾 {tr('மாஸ்டர் சேமி', 'Save masters')}</button>
      </div>
    </div>
  );
}

/** 🖨️ the printing rate card: centre × print type quotes, kept by the Admin */
function PrintRateCard({ prints, lists, busy, onSave }: { prints: PrintRate[]; lists: { centres: string[]; types: string[] }; busy: boolean; onSave: (r: PrintRate | null, id: string) => void }) {
  const empty = { id: '', fabric: 'Cotton', centre: lists.centres[0] || 'Jaipur', type: lists.types[0] || 'Hand block', rate: '', transport: '', minOrder: '', shrink: '', days: '', party: '' };
  const [f, setF] = useState<any>(empty); const [open, setOpen] = useState(prints.length === 0); const [ft, setFt] = useState('');
  const set = (k: string, v: string) => setF({ ...f, [k]: v });
  const save = () => { const id = f.id || 'p' + Date.now(); onSave({ id, fabric: f.fabric || 'Cotton', centre: String(f.centre).trim(), type: String(f.type).trim(), rate: num(f.rate), transport: num(f.transport), minOrder: num(f.minOrder), shrink: num(f.shrink), days: num(f.days), party: String(f.party || '').trim(), date: todayStr() }, id); setF(empty); };
  const [ff, setFf] = useState('');
  const rows = prints.filter(p => (!ft || p.type === ft) && (!ff || fabricOfPrint(p) === ff)).slice().sort((a, b) => fabricOfPrint(a).localeCompare(fabricOfPrint(b)) || a.type.localeCompare(b.type) || landed(a) - landed(b));
  const H = [tr('துணி', 'Fabric'), tr('Print வகை', 'Print type'), tr('மையம்', 'Centre'), tr('Printer', 'Printer'), tr('₹/மீ', '₹/m'), tr('Transport', 'Transport'), tr('மொத்தம் ₹/மீ', 'Landed ₹/m'), tr('குறைந்த ஆர்டர் (மீ)', 'Min order (m)'), tr('சுருக்கம் %', 'Shrink %'), tr('நாள்', 'Days'), tr('தேதி', 'Date')];
  const inp = (k: string, ph: string, w = 90, list?: string) => <input aria-label={ph} placeholder={ph} list={list} inputMode={list ? undefined : 'decimal'} value={f[k]} onChange={e => set(k, e.target.value)} style={{ ...styles.input, width: w, padding: '5px 8px' }} />;
  return (
    <div style={{ border: '1px solid #f9a8d4', borderRadius: 12, padding: 12, marginBottom: 12, background: '#fff7fb' }}>
      <button type="button" onClick={() => setOpen(!open)} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontWeight: 800, color: '#9d174d', fontSize: 15 }}>🖨️ {tr(`Printing ரேட் அட்டவணை (${prints.length})`, `Printing rate card (${prints.length})`)} {open ? '▴' : '▾'}</button>
      {open && <>
        <div style={{ fontSize: 12, color: '#64748b', margin: '4px 0 8px' }}>{tr('ஒவ்வொரு quotation-க்கும் ஒரு வரி: மையம் + print வகை + ₹/மீ (+ போக்குவரத்து ₹/மீ). ஒரே வகைக்குப் பல மையங்கள் போட்டால் கணிப்பானில் எது மலிவு என்று காட்டும். 30 நாளுக்கு மேல் பழைய ரேட் ⚠️.', 'One row per quotation: centre + print type + ₹/m (+ transport ₹/m). Several centres for one type → the calculator shows the cheapest. Quotes older than 30 days ⚠️.')}</div>
        <datalist id="pc-rates">{PRINT_RATE_OPTS.map(n => <option key={n} value={n} />)}</datalist><datalist id="pc-centres">{lists.centres.map(c => <option key={c} value={c} />)}</datalist><datalist id="pc-types">{lists.types.map(c => <option key={c} value={c} />)}</datalist>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
          <select aria-label={tr('துணி', 'Fabric')} value={f.fabric || 'Cotton'} onChange={e => set('fabric', e.target.value)} style={{ ...styles.input, width: 110, padding: '5px 8px' }}>{PRINT_FABRICS.map(x => <option key={x} value={x}>{x}</option>)}</select>
          {inp('type', tr('Print வகை', 'Print type'), 150, 'pc-types')}{inp('centre', tr('மையம்', 'Centre'), 120, 'pc-centres')}{inp('party', tr('Printer பெயர்', 'Printer'), 130, 'pc-none')}{inp('rate', tr('₹/மீ', '₹/m'), 80, 'pc-rates')}{inp('transport', tr('Transport ₹/மீ', 'Transport ₹/m'), 110)}{inp('minOrder', tr('குறைந்த ஆர்டர் மீ', 'Min order m'), 120)}{inp('shrink', tr('சுருக்கம் %', 'Shrink %'), 90)}{inp('days', tr('நாள்', 'Days'), 60)}
          <button type="button" disabled={busy || !(num(f.rate) > 0) || !String(f.centre).trim() || !String(f.type).trim()} onClick={save} style={styles.primaryBtn}>{f.id ? tr('💾 மாற்று', '💾 Update') : tr('＋ சேர்', '＋ Add')}</button>
          {f.id && <button type="button" onClick={() => setF(empty)} style={styles.secondaryBtn}>{tr('ரத்து', 'Cancel')}</button>}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
          <select aria-label={tr('துணி வடிகட்டி', 'Fabric filter')} value={ff} onChange={e => setFf(e.target.value)} style={{ ...styles.input, maxWidth: 150 }}><option value="">{tr('எல்லாத் துணியும்', 'Every fabric')}</option>{PRINT_FABRICS.map(x => <option key={x} value={x}>{x}</option>)}</select>
          <select aria-label={tr('வகை வடிகட்டி', 'Type filter')} value={ft} onChange={e => setFt(e.target.value)} style={{ ...styles.input, maxWidth: 200 }}><option value="">{tr('எல்லா வகையும்', 'Every type')}</option>{Array.from(new Set(prints.map(p => p.type))).sort().map(t => <option key={t} value={t}>{t}</option>)}</select>
          <ShareBar doc={{ title: tr('Printing ரேட் அட்டவணை', 'Printing rate card'), headers: H, rows: rows.map(p => [fabricOfPrint(p), p.type, p.centre, p.party || '-', p.rate, p.transport || '-', landed(p), p.minOrder || '-', p.shrink || '-', p.days || '-', dmy(p.date)]) }} />
        </div>
        <TableWrap minWidth={900}><thead><tr style={{ background: '#9d174d', color: 'white' }}>{[...H, ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead><tbody>{rows.length === 0 ? <tr><td colSpan={12} style={{ ...styles.td, color: '#64748b' }}>{tr('இன்னும் ரேட் இல்லை — மேலே சேர்க்கவும்.', 'No rates yet — add above.')}</td></tr> : rows.map((p, i) => { const first = i === 0 || rows[i - 1].type !== p.type || fabricOfPrint(rows[i - 1]) !== fabricOfPrint(p); return <tr key={p.id} style={{ borderBottom: '1px solid #f3e8ef', background: first ? '#fdf2f8' : undefined }}><td style={styles.td}>{first ? fabricOfPrint(p) : ''}</td><td style={{ ...styles.td, fontWeight: 700 }}>{first ? p.type : ''}</td><td style={styles.td}>{p.centre}{first && rows.filter(x => x.type === p.type && fabricOfPrint(x) === fabricOfPrint(p)).length > 1 ? ' ✅' : ''}</td><td style={styles.td}>{p.party || '-'}</td><td style={{ ...styles.td, textAlign: 'right' }}>{p.rate}</td><td style={{ ...styles.td, textAlign: 'right' }}>{p.transport || '-'}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 800 }}>{landed(p)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{p.minOrder ? pcs(p.minOrder) : '-'}</td><td style={{ ...styles.td, textAlign: 'right' }}>{p.shrink || '-'}</td><td style={{ ...styles.td, textAlign: 'right' }}>{p.days || '-'}</td><td style={{ ...styles.td, color: daysAgo(p.date) > 30 ? '#b45309' : '#64748b', fontWeight: daysAgo(p.date) > 30 ? 700 : 400 }}>{dmy(p.date)}{daysAgo(p.date) > 30 ? ' ⚠️' : ''}</td><td style={{ ...styles.td, whiteSpace: 'nowrap' }}><button type="button" onClick={() => setF({ ...p, fabric: fabricOfPrint(p), rate: String(p.rate), transport: String(p.transport || ''), minOrder: String(p.minOrder || ''), shrink: String(p.shrink || ''), days: String(p.days || '') })} style={{ ...styles.secondaryBtn, padding: '1px 6px' }}>✏️</button> <button type="button" disabled={busy} onClick={() => { if (window.confirm(tr(`${p.type} — ${p.centre} நீக்கவா?`, `Delete ${p.type} — ${p.centre}?`))) onSave(null, p.id); }} style={{ ...styles.secondaryBtn, padding: '1px 6px' }}>🗑️</button></td></tr>; })}</tbody></TableWrap>
        <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>{tr('✅ = அந்த வகையில் மலிவான மையம் (print + transport). ரேட்டை மாற்றினால் தேதி இன்றையதாகும்.', '✅ = cheapest centre for that type (print + transport). Updating a rate sets today’s date.')}</div>
      </>}
    </div>
  );
}

/** a standard pick-list with a "custom" choice: the standard values to choose, or type any other value */
function NumPick({ label, value, list, sfx, onChange }: { label: string; value: number; list: number[]; sfx: string; onChange: (v: number) => void }) {
  const [custom, setCustom] = useState(!list.includes(value));
  const [txt, setTxt] = useState(String(value));
  useEffect(() => { setTxt(String(value)); if (!list.includes(value)) setCustom(true); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label style={{ display: 'flex', flexDirection: 'column', fontSize: 11, color: '#475569' }}>{label}
      {custom
        ? <span style={{ display: 'flex', gap: 2 }}>
            <input aria-label={label} inputMode="decimal" value={txt} onChange={e => { setTxt(e.target.value); const n = Number(e.target.value); if (n > 0) onChange(n); }} style={{ ...styles.input, padding: '4px 6px', width: 70, borderColor: '#7c3aed' }} />
            <button type="button" title={tr('நிலையான பட்டியலுக்குத் திரும்பு', 'Back to the standard list')} onClick={() => { setCustom(false); if (!list.includes(value)) onChange(list.reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a), list[0])); }} style={{ ...styles.secondaryBtn, padding: '2px 6px' }}>↩</button>
          </span>
        : <select aria-label={label} value={String(value)} onChange={e => { if (e.target.value === 'custom') { setCustom(true); return; } onChange(+e.target.value); }} style={{ ...styles.input, padding: '4px 6px', width: 110 }}>
            {list.map(n => <option key={n} value={n}>{n}{sfx}</option>)}
            <option value="custom">{tr('✏️ வேறு (type செய்)', '✏️ Other (type)')}</option>
          </select>}
    </label>
  );
}

/** print ₹/m: "auto" (card / mix) or a standard rate, or type any rate */
function RatePick({ label, value, list, onChange }: { label: string; value: number; list: number[]; onChange: (v: number) => void }) {
  const [custom, setCustom] = useState(value > 0 && !list.includes(value)); const [txt, setTxt] = useState(value ? String(value) : '');
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, fontWeight: 700, color: '#334155', flex: '0 1 150px' }}>{label}
      {custom
        ? <span style={{ display: 'flex', gap: 2 }}><input aria-label={label} inputMode="decimal" value={txt} onChange={e => { setTxt(e.target.value); onChange(Number(e.target.value) > 0 ? Number(e.target.value) : 0); }} style={{ ...styles.input, width: 90, borderColor: '#7c3aed' }} /><button type="button" title={tr('பட்டியலுக்குத் திரும்பு', 'Back to the list')} onClick={() => { setCustom(false); setTxt(''); onChange(0); }} style={{ ...styles.secondaryBtn, padding: '2px 6px' }}>↩</button></span>
        : <select aria-label={label} value={String(value || '')} onChange={e => { if (e.target.value === 'custom') { setCustom(true); return; } onChange(Number(e.target.value) || 0); }} style={styles.input}>
            <option value="">{tr('தானியங்கி (அட்டவணை)', 'Auto (rate card)')}</option>
            {list.map(n => <option key={n} value={n}>₹{n}</option>)}
            <option value="custom">{tr('✏️ வேறு (type செய்)', '✏️ Other (type)')}</option>
          </select>}
    </label>
  );
}

/** 🔄 every rate in one place: current value + date, type the new one, save once (weekly) */
function RateUpdatePanel({ m, rates, prints, busy, onSave }: { m: FabMasters; rates: FabRates; prints: PrintRate[]; busy: boolean; onSave: (x: { cotton: Record<string, number>; yarn: Record<string, number>; masters: FabMasters | null; prints: Record<string, { rate: number; transport: number }> | null }) => void }) {
  const [open, setOpen] = useState(false); const [v, setV] = useState<Record<string, string>>({}); const [confirm, setConfirm] = useState(false);
  const rd = m.rateDates || {};
  const lastCotton = (id: string) => { const xs = rates.cotton.filter(e => varietyOf(e) === id); return xs[xs.length - 1]; };
  const COUNTS_Y = [30, 40, 60];
  type Row = { key: string; name: string; cur: number; date: string; unit: string; note?: string };
  const groups: [string, Row[]][] = [
    [tr('🌱 பஞ்சு (₹/candy)', '🌱 Cotton (₹/candy)'), COTTONS.map(c => { const l = lastCotton(c.id); return { key: 'c:' + c.id, name: c.name, cur: l?.cottonCandy || 0, date: l?.date || '', unit: '₹/candy' }; })],
    [tr('🧵 நூல் (₹/கிலோ)', '🧵 Yarn (₹/kg)'), [
      ...m.yarns.filter(y => y.cotton).flatMap(y => COUNTS_Y.map(n => { const q = rates.yarn[yarnKey(y.id, n)]; const est = yarnRate(m, { ...rates, yarn: {} }, y.id, n); return { key: 'y:' + yarnKey(y.id, n), name: `${y.name} ${n}s`, cur: q?.rate || 0, date: q?.date || '', unit: '₹/kg', note: q ? '' : tr(`மதிப்பீடு ₹${est.rate || '-'}`, `est. ₹${est.rate || '-'}`) }; })),
      ...m.yarns.filter(y => !y.cotton).map(y => ({ key: 'f:' + y.id, name: y.name, cur: y.fixedRate, date: rd['yarn:' + y.id] || '', unit: '₹/kg' }))]],
    [tr('🏭 நெசவு / sizing / process', '🏭 Weaving / sizing / process'), [
      ...m.looms.map(l => ({ key: 'l:' + l.id, name: l.name + tr(' — ஒரு pick', ' — per pick'), cur: l.perPick, date: rd['loom:' + l.id] || '', unit: '₹/pick' })),
      { key: 's:', name: 'Sizing', cur: m.sizingPerKg, date: rd['sizing'] || '', unit: '₹/kg' },
      ...m.finishes.filter(f => f.id !== 'grey').map(f => ({ key: 'p:' + f.id, name: f.name, cur: f.rate, date: rd['finish:' + f.id] || '', unit: '₹/m' }))]],
    [tr('🖨️ Printing (₹/மீ + transport)', '🖨️ Printing (₹/m + transport)'), prints.slice().sort((a, b) => fabricOfPrint(a).localeCompare(fabricOfPrint(b)) || a.type.localeCompare(b.type) || a.centre.localeCompare(b.centre)).map(p => ({ key: 'r:' + p.id, name: `${fabricOfPrint(p)} • ${p.type} • ${p.centre}${p.party ? ' • ' + p.party : ''}`, cur: p.rate, date: p.date, unit: '₹/m', note: p.transport ? `+ ₹${p.transport}` : '' }))]
  ];
  const all = groups.flatMap(g => g[1]);
  const oldest = Math.max(...all.map(r => daysAgo(r.date)));
  const changed = all.filter(r => num(v[r.key]) > 0 && num(v[r.key]) !== r.cur);
  const save = () => {
    const today = todayStr(); const nv = (r: Row) => (num(v[r.key]) > 0 ? num(v[r.key]) : r.cur); const touch = (r: Row) => num(v[r.key]) > 0 || confirm;
    const cotton: Record<string, number> = {}; const yarn: Record<string, number> = {}; const pr: Record<string, { rate: number; transport: number }> = {};
    const mm: FabMasters = JSON.parse(JSON.stringify(m)); mm.rateDates = { ...(mm.rateDates || {}) }; let mTouched = false;
    for (const r of all) {
      if (!touch(r)) continue; const [kind, id] = [r.key.slice(0, 1), r.key.slice(2)]; const val = nv(r);
      if (kind === 'c') { if (val > 0) cotton[id] = val; }
      else if (kind === 'y') { if (val > 0) yarn[id] = val; }
      else if (kind === 'r') { const p = prints.find(x => x.id === id); if (p) pr[id] = { rate: val, transport: num(v['t:' + id]) > 0 ? num(v['t:' + id]) : p.transport }; }
      else { mTouched = true;
        if (kind === 'f') { const y = mm.yarns.find(x => x.id === id); if (y) y.fixedRate = val; mm.rateDates['yarn:' + id] = today; }
        if (kind === 'l') { const l = mm.looms.find(x => x.id === id); if (l) l.perPick = val; mm.rateDates['loom:' + id] = today; }
        if (kind === 's') { mm.sizingPerKg = val; mm.rateDates['sizing'] = today; }
        if (kind === 'p') { const f = mm.finishes.find(x => x.id === id); if (f) f.rate = val; mm.rateDates['finish:' + id] = today; } }
    }
    for (const k of Object.keys(v)) if (k.startsWith('t:') && num(v[k]) >= 0 && v[k] !== '' && !pr[k.slice(2)]) { const p = prints.find(x => x.id === k.slice(2)); if (p) pr[p.id] = { rate: p.rate, transport: num(v[k]) }; }
    onSave({ cotton, yarn, masters: mTouched ? mm : null, prints: Object.keys(pr).length ? pr : null }); setV({}); setConfirm(false);
  };
  const box = (k: string, ph: string, w = 90) => <input aria-label={ph} inputMode="decimal" placeholder={ph} value={v[k] || ''} onChange={e => setV({ ...v, [k]: e.target.value })} style={{ ...styles.input, width: w, padding: '3px 6px', borderColor: num(v[k]) > 0 ? '#16a34a' : undefined }} />;
  return (
    <div style={{ border: `1px solid ${oldest > 7 ? '#fcd34d' : '#bbf7d0'}`, background: oldest > 7 ? '#fffbeb' : '#f0fdf4', borderRadius: 12, padding: '10px 14px', marginBottom: 12 }}>
      <button type="button" onClick={() => setOpen(!open)} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontWeight: 800, fontSize: 15, color: '#1e3a8a' }}>🔄 {tr('எல்லா ரேட்டும் — இன்றைய ரேட் புதுப்பி (வாரம் ஒருமுறை)', 'Every rate — update to today’s rate (weekly)')} {open ? '▴' : '▾'}</button>
      <span style={{ fontSize: 12, marginLeft: 8, color: oldest > 7 ? '#b45309' : '#166534', fontWeight: 700 }}>{oldest > 7 ? tr(`⚠️ சில ரேட்டுகள் ${oldest >= 9999 ? 'ஒருமுறையும் போடவில்லை' : oldest + ' நாள் பழையவை'}`, `⚠️ some rates ${oldest >= 9999 ? 'never entered' : oldest + ' days old'}`) : tr('✅ எல்லா ரேட்டும் இந்த வாரம்', '✅ every rate is from this week')}</span>
      {open && <>
        <div style={{ fontSize: 12, color: '#64748b', margin: '4px 0 8px' }}>{tr('"புதிய ரேட்" கட்டத்தில் மாறியதை மட்டும் போடுங்கள். மாறாதவற்றுக்கு கீழே ✔ போட்டால் அவையும் இன்றைய தேதியுடன் உறுதியாகும். 7 நாளுக்கு மேல் பழையது ⚠️.', 'Type only what changed in "New rate". Tick ✔ below to confirm the unchanged ones with today’s date too. Older than 7 days ⚠️.')}</div>
        {groups.map(([title, rows]) => <div key={title} style={{ marginBottom: 10 }}><b>{title}</b>
          <TableWrap minWidth={620}><thead><tr style={{ background: '#334155', color: 'white' }}>{[tr('பொருள்', 'Item'), tr('இப்போதைய ரேட்', 'Current rate'), tr('கடைசி தேதி', 'Last date'), tr('புதிய ரேட்', 'New rate')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>{rows.length === 0 ? <tr><td colSpan={4} style={{ ...styles.td, color: '#64748b' }}>{tr('இல்லை', 'None')}</td></tr> : rows.map(r => { const old = daysAgo(r.date) > 7; return <tr key={r.key} style={{ borderBottom: '1px solid #e2e8f0' }}>
              <td style={styles.td}>{r.name}</td>
              <td style={{ ...styles.td, textAlign: 'right', whiteSpace: 'nowrap' }}>{r.cur ? `${r.cur} ${r.unit}` : '-'} {r.note ? <span style={{ fontSize: 11, color: '#64748b' }}>{r.note}</span> : null}</td>
              <td style={{ ...styles.td, color: old ? '#b45309' : '#64748b', fontWeight: old ? 700 : 400 }}>{r.date ? dmy(r.date) : '-'}{old ? ' ⚠️' : ''}</td>
              <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{box(r.key, r.unit)}{r.key.startsWith('r:') && <> {box('t:' + r.key.slice(2), tr('transport', 'transport'), 80)}</>}</td></tr>; })}</tbody></TableWrap></div>)}
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ fontSize: 13 }}><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} /> {tr('✔ மாறாத ரேட்டுகளையும் இன்றைய தேதியுடன் உறுதி செய்', '✔ confirm the unchanged rates with today’s date too')}</label>
          <button type="button" disabled={busy || (!changed.length && !confirm && !Object.keys(v).some(k => k.startsWith('t:') && v[k] !== ''))} onClick={save} style={styles.primaryBtn}>💾 {tr(`சேமி (${changed.length} மாற்றம்)`, `Save (${changed.length} changed)`)}</button>
          {Object.keys(v).length > 0 && <button type="button" onClick={() => setV({})} style={styles.secondaryBtn}>{tr('அழி', 'Clear')}</button>}
        </div>
      </>}
    </div>
  );
}
