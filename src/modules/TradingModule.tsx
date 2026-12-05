import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { readTableFile } from '../lib/xlsx';
import { parseCsv } from '../lib/csv';
import { errMsg } from '../lib/supabase';
import {
  loadIndex, saveIndex, loadSnap, saveSnap, parseStockReport,
  currentStock, totals, unitCost, lineKey, ymd, sizeLabel,
  type TradeIndex, type StockSnap, type ParsedStock, type CurLine
} from '../lib/tradeStock';
import { logAction } from '../lib/audit';
import { money, pcs } from '../lib/helpers';
import ShareBar from '../components/ShareBar';
import ShowroomStock from './ShowroomStock';
import { Loading, ErrorBanner, TableWrap, EmptyRow, StatCard, notify, styles } from '../components/ui';
import { tr } from '../lib/i18n';

const tabBtn = (a: boolean) => ({ ...(a ? styles.primaryBtn : styles.secondaryBtn), padding: '8px 14px', fontSize: '13px' });

interface PendStock { id: number; file: string; p: ParsedStock; shop: string; old: StockSnap | null; problems: string[]; notes: string[]; diff: { added: number; changed: number; gone: number; rows: (string | number)[][] }; busy?: boolean }

let seq = 1;

export default function TradingModule({ user }: { user?: any }) {
  const [tab, setTab] = useState<'upload' | 'showroom' | 'calendar' | 'stock'>('upload');
  const [ix, setIx] = useState<TradeIndex>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pendStock, setPendStock] = useState<PendStock[]>([]);
  const [reading, setReading] = useState('');

  const reload = useCallback(async () => {
    setError('');
    try { setIx(await loadIndex()); } catch (e: any) { setError(tr('ஏற்ற முடியவில்லை: ', 'Load failed: ') + errMsg(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  const shops = Object.keys(ix).sort();

  // ------------------------------------------------------------ stock upload
  /** all safety checks of one Busy stock file (also re-run after the shop / date is typed by hand) */
  const evaluate = async (p: ParsedStock, shop: string, asOn: string) => {
    const problems: string[] = [], notes: string[] = [];
    let old: StockSnap | null = null;
    if (!shop) problems.push(tr('கடை பெயர் இல்லை — கீழே கடையைத் தேர்வு / உள்ளிடவும்.', 'No shop name — select / enter the shop below.'));
    if (!asOn) problems.push(tr('"As On" தேதி இல்லை — கீழே தேதியைத் தேர்வு செய்யவும்.', 'No "As On" date — select the date below.'));
    if (p.lines.length === 0) problems.push(tr('ஸ்டாக் வரிகள் இல்லை.', 'No stock lines.'));
    if (p.reportTotal !== null && p.reportTotal !== p.qty) problems.push(tr(`அறிக்கை மொத்தம் ${p.reportTotal} ≠ படித்த எண்ணிக்கை ${p.qty}. கோப்பு முழுமையாக இல்லை.`, `Report total ${p.reportTotal} ≠ Qty read ${p.qty}. The file is incomplete.`));
    if (Math.abs(p.qty - Math.round(p.qty)) > 0.0001 || p.lines.some(l => Math.abs(l.qty - Math.round(l.qty)) > 0.0001)) problems.push(tr('பீஸ் தசம எண்ணாக உள்ளது — கோப்பு படிப்பதில் பிழை (வரிகள் கலந்திருக்கலாம்). பிசியில் மீண்டும் ஏற்றுமதி செய்து ஏற்றவும்.', 'Pcs is a decimal number — error reading the file (rows may be mixed). Export again from Busy and upload.'));
    if (p.reportTotal === null) notes.push(tr('அறிக்கையில் மொத்த வரி கிடைக்கவில்லை; மொத்தத்தைச் சரிபார்க்க முடியவில்லை.', 'No Total row in the report; the total could not be verified.'));
    if (p.skipped) notes.push(tr(`${p.skipped} வரிகள் புரியாமல் தவிர்க்கப்பட்டன.`, `${p.skipped} row(s) were skipped as not understood.`));
    let diff: PendStock['diff'] = { added: 0, changed: 0, gone: 0, rows: [] };
    if (shop && asOn) {
      if (asOn > ymd(new Date())) problems.push(tr(`"As On" தேதி (${asOn}) எதிர்காலத் தேதி.`, `The "As On" date (${asOn}) is in the future.`));
      if (!ix[shop]) notes.push(tr(`🆕 புதிய கடை "${shop}" சேர்க்கப்படும்.`, `🆕 New shop "${shop}" will be added.`));
      old = await loadSnap(shop);
      if (old) {
        if (asOn < old.asOn) problems.push(tr(`இப்போதுள்ள ஸ்டாக் ${old.asOn}; இந்தக் கோப்பு (${asOn}) பழையது — ஏற்ற முடியாது. சமீபத்திய கோப்பை ஏற்றவும்.`, `Current stock is dated ${old.asOn}; this file (${asOn}) is older — cannot be uploaded. Upload the latest file.`));
        else if (asOn === old.asOn) notes.push(tr(`அதே தேதி (${asOn}) ஸ்டாக் ஏற்கனவே உள்ளது; இது அதை மாற்றும்.`, `Stock for the same date (${asOn}) already exists; this will replace it.`));
        const exp = currentStock(old, []).lines; // the last upload IS the stock (no sales are taken off)
        const em = new Map(exp.map(l => [lineKey(l), l.qty]));
        const nm = new Map(p.lines.map(l => [lineKey(l), l]));
        const rows: (string | number)[][] = [];
        p.lines.forEach(l => {
          const was = em.get(lineKey(l));
          if (was === undefined) { diff.added++; rows.push([tr('🆕 புதியது', '🆕 New'), l.item, l.design, sizeLabel(l.size), l.colour, 0, l.qty]); }
          else if (was !== l.qty) { diff.changed++; rows.push([tr('✏️ மாற்றம்', '✏️ Changed'), l.item, l.design, sizeLabel(l.size), l.colour, was, l.qty]); }
        });
        exp.forEach(l => { if (l.qty !== 0 && !nm.has(lineKey(l))) { diff.gone++; rows.push([tr('➖ இல்லை', '➖ Missing'), l.item, l.design, sizeLabel(l.size), l.colour, l.qty, 0]); } });
        diff.rows = rows;
      } else notes.push(tr('முதல் ஸ்டாக் அப்லோடு (ஒப்பிட பழைய ஸ்டாக் இல்லை).', 'First stock upload (no old stock to compare).'));
    }
    return { problems, notes, old, diff };
  };

  /** file had no shop / date at the top (trimmed file): use what the user typed */
  const applyManual = async (x: PendStock, shop: string, asOn: string) => {
    const p = { ...x.p, showroom: shop.trim(), asOn };
    const ev = await evaluate(p, shop.trim(), asOn);
    setPendStock(prev => prev.map(y => (y.id === x.id ? { ...y, p, shop: shop.trim(), ...ev } : y)));
  };

  const onStockFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from((e.target.files || []) as ArrayLike<File>);
    e.target.value = '';
    for (const f of files) {
      setReading(tr(`${f.name} படிக்கிறது...`, `Reading ${f.name}...`));
      try {
        const p = parseStockReport(await readTableFile(f, parseCsv));
        const ev = await evaluate(p, p.showroom, p.asOn);
        setPendStock(prev => [...prev, { id: seq++, file: f.name, p, shop: p.showroom, ...ev }]);
      } catch (err: any) { notify(`${f.name}: ${errMsg(err)}`, 'err'); }
    }
    setReading('');
  };

  const saveStock = async (x: PendStock) => {
    if (x.problems.length) return;
    setPendStock(prev => prev.map(y => (y.id === x.id ? { ...y, busy: true } : y)));
    try {
      const snap: StockSnap = { showroom: x.shop, asOn: x.p.asOn, uploadedAt: new Date().toISOString(), total: x.p.qty, lines: x.p.lines };
      await saveSnap(snap);
      const t = totals(snap.lines);
      const cur = await loadIndex(); // fresh – another upload may have changed it
      cur[x.shop] = { salesDays: {}, ...(cur[x.shop] || {}), stockAsOn: snap.asOn, stockAt: snap.uploadedAt, stockQty: t.qty, stockCost: Math.round(t.cost), stockMrp: Math.round(t.mrp) };
      await saveIndex(cur);
      logAction(`Busy Stock Upload ${x.shop} as on ${snap.asOn}: ${t.qty} pcs`);
      notify(tr(`✅ ${x.shop}: ${t.qty} பீஸ் ஸ்டாக் சேமிக்கப்பட்டது (${snap.asOn}). ஷோரூம் என்ட்ரி / திருத்து / நீக்கு: "🏬 ஷோரூம் ஸ்டாக்" டேபில்.`, `✅ ${x.shop}: ${t.qty} Pcs stock saved (${snap.asOn}). Showroom Entry / Edit / Delete: in the "🏬 Showroom Stock" tab.`));
      setPendStock(prev => prev.filter(y => y.id !== x.id));
      await reload();
    } catch (err: any) {
      notify(tr('ஸ்டாக்கைச் சேமிக்க முடியவில்லை: ', 'Could not save stock: ') + errMsg(err), 'err');
      setPendStock(prev => prev.map(y => (y.id === x.id ? { ...y, busy: false } : y)));
    }
  };

  if (loading) return <Loading />;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {error && <ErrorBanner message={error} onRetry={reload} />}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <button type="button" onClick={() => setTab('upload')} style={tabBtn(tab === 'upload')}>{tr(`⬆️ ஸ்டாக் அப்லோடு`, `⬆️ Stock Upload`)}</button>
        <button type="button" onClick={() => setTab('showroom')} style={tabBtn(tab === 'showroom')}>{tr(`🏬 ஷோரூம் ஸ்டாக் (பிசி + இஆர்பி)`, `🏬 Showroom Stock (Busy + ERP)`)}</button>
        <button type="button" onClick={() => setTab('calendar')} style={tabBtn(tab === 'calendar')}>{tr(`📅 அப்லோடு நிலை`, `📅 Upload status`)}</button>
        <button type="button" onClick={() => setTab('stock')} style={tabBtn(tab === 'stock')}>{tr(`📦 ஸ்டாக் அறிக்கை`, `📦 Stock Report`)}</button>
      </div>

      {tab === 'upload' && (
        <>
          <div style={styles.card}>
            <h4 style={{ margin: '0 0 6px 0' }}>{tr(`📦 1. பிசி ஸ்டாக் அறிக்கை (BCN வைஸ் ஸ்டாக் ஸ்டேட்டஸ்) அப்லோடு`, `📦 1. Busy Stock Report (BCN wise Stock Status) Upload`)}</h4>
            <p style={{ fontSize: '12px', color: '#64748b', margin: '0 0 10px 0' }}>{tr(`எக்செல் (.xlsx) அல்லது CSV தேர்வு செய்யுங்கள் — பல கடைகளின் கோப்புகளை ஒரே நேரத்தில் தேர்வு செய்யலாம். கடைப்பெயர், தேதி கோப்பிலிருந்தே எடுக்கப்படும்.`, `Choose Excel (.xlsx) or CSV — you can select files of several shops at once. The shop name and date are taken from the file itself.`)} <b>{tr(`கடைசியாக ஏற்றிய கோப்பின் ஸ்டாக் தான் இறுதி ஸ்டாக்`, `The stock from the last uploaded file is the final stock`)}</b> {tr(`— பழையதை முழுவதும் மாற்றும் (சேராது, விற்பனை கழியாது). தினமும் இந்த ஒரு அறிக்கையை ஏற்றினால் போதும்; சேல்ஸ் அறிக்கை தேவையில்லை.`, `— replaces the old one completely (does not add up, sales are not deducted). Uploading just this one report daily is enough; no Sales Report is needed.`)}</p>
            <input type="file" multiple accept=".xlsx,.csv,.txt,.tsv" onChange={onStockFiles} />
          </div>
          {reading && <div style={{ ...styles.card, color: '#1d4ed8' }}>⏳ {reading}</div>}
          {pendStock.map(x => {
            const t = totals(x.p.lines);
            return (
              <div key={x.id} style={{ ...styles.card, borderLeft: `4px solid ${x.problems.length ? '#dc2626' : '#059669'}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                  <b>📄 {x.file}</b>
                  <button type="button" onClick={() => setPendStock(prev => prev.filter(y => y.id !== x.id))} style={styles.secondaryBtn}>{tr(`✕ தவிர்`, `✕ Skip`)}</button>
                </div>
                <div style={{ fontSize: '13px', margin: '8px 0' }}>{tr(`கடை:`, `Shop:`)} <b>{x.shop || '-'}</b> • As On: <b>{x.p.asOn || '-'}</b> • <b>{x.p.lines.length}</b> {tr(`வரிகள் •`, `rows •`)} <b>{pcs(t.qty)}</b> {tr(`பீஸ் • காஸ்ட் ₹${money(t.cost)} • எம்ஆர்பி ₹${money(t.mrp)}`, `Pcs • Cost ₹${money(t.cost)} • MRP ₹${money(t.mrp)}`)}</div>
                {(!x.shop || !x.p.asOn) && <ManualShopDate shops={shops} initShop={x.shop} initDate={x.p.asOn} onApply={(sh, d) => applyManual(x, sh, d)} />}
                {x.problems.map((m, i) => <div key={i} style={{ color: '#b91c1c', fontSize: '13px' }}>❌ {m}</div>)}
                {x.notes.map((m, i) => <div key={i} style={{ color: '#92400e', fontSize: '12px' }}>ℹ️ {m}</div>)}
                {x.p.warnings.length > 0 && <div style={{ background: '#fef9c3', border: '1px solid #fde047', borderRadius: 6, padding: '6px 10px', margin: '6px 0', fontSize: '12px' }}><b>{tr(`⚠️ சரிபார்க்கவும் (எதுவும் மாற்றப்படவில்லை):`, `⚠️ Please check (nothing has been changed):`)}</b>{x.p.warnings.slice(0, 8).map((m, i) => <div key={i}>• {m}</div>)}{x.p.warnings.length > 8 && <div>… +{x.p.warnings.length - 8}</div>}</div>}
                {x.old && <div style={{ fontSize: '13px', marginTop: '6px' }}>{tr(`இஆர்பியில் இப்போதுள்ளதுடன் ஒப்பீடு: 🆕 புதியது`, `Comparison with what is in ERP now: 🆕 New`)} <b>{x.diff.added}</b> {tr(`• ✏️ மாற்றம்`, `• ✏️ Changed`)} <b>{x.diff.changed}</b> {tr(`• ➖ இல்லாதவை`, `• ➖ Missing`)} <b>{x.diff.gone}</b></div>}
                {x.diff.rows.length > 0 && <DiffTable rows={x.diff.rows} title={tr(`ஸ்டாக் ஒப்பீடு — ${x.shop}`, `Stock comparison — ${x.shop}`)} />}
                <div style={{ marginTop: '10px' }}>
                  <button type="button" disabled={x.busy || x.problems.length > 0} onClick={() => saveStock(x)} style={{ ...styles.successBtn, opacity: x.problems.length ? 0.5 : 1 }}>{x.busy ? tr('சேமிக்கிறது...', 'Saving...') : tr('✅ உறுதி செய்து ஸ்டாக் சேமி', '✅ Confirm and save stock')}</button>
                </div>
              </div>
            );
          })}

        </>
      )}

      {tab === 'showroom' && <ShowroomStock user={user} />}
      {tab === 'calendar' && <Calendar ix={ix} shops={shops} />}
      {tab === 'stock' && <StockReport ix={ix} shops={shops} />}
    </div>
  );
}

function ManualShopDate({ shops, initShop, initDate, onApply }: { shops: string[]; initShop: string; initDate: string; onApply: (shop: string, date: string) => void }) {
  const [sh, setSh] = useState(initShop);
  const [d, setD] = useState(initDate);
  return (
    <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 6, padding: '8px 10px', margin: '6px 0', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
      <span style={{ fontSize: '12px', color: '#1e40af' }}>{tr(`கோப்பின் மேலே கடை / தேதி இல்லை — நீங்களே உள்ளிடவும்:`, `No shop / date at the top of the file — enter it yourself:`)}</span>
      <input aria-label={tr('ஷோரூம் (பிசி கிளை)', 'Showroom (Busy Branch)')} list="tr-shops" placeholder={tr('கடை (எ.கா. AMBATTUR)', 'Shop (e.g. AMBATTUR)')} value={sh} onChange={e => setSh(e.target.value)} style={{ ...styles.input, maxWidth: '200px' }} />
      <datalist id="tr-shops">{shops.map(x => <option key={x} value={x} />)}</datalist>
      <input aria-label={tr('எந்தத் தேதியின்படி', 'As On date')} type="date" value={d} onChange={e => setD(e.target.value)} style={{ ...styles.input, maxWidth: '160px' }} />
      <button type="button" onClick={() => onApply(sh, d)} style={styles.primaryBtn}>{tr(`✔ பயன்படுத்து`, `✔ Use`)}</button>
    </div>
  );
}

function DiffTable({ rows, title }: { rows: (string | number)[][]; title: string }) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return (t ? rows.filter(r => r.some(c => String(c).toLowerCase().includes(t))) : rows); }, [rows, q]);
  return (
    <div style={{ marginTop: '8px' }}>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '6px' }}>
        <input placeholder={tr('🔍 தேடு...', '🔍 Search...')} value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, maxWidth: '220px' }} />
        <span style={{ fontSize: '12px', color: '#64748b' }}>{tr(`${shown.length} வரிகள் (முதல் 200 காட்டப்படுகின்றன)`, `${shown.length} rows (first 200 shown)`)}</span>
        <div style={{ marginLeft: 'auto' }}><ShareBar doc={{ title, headers: [tr('நிலை', 'Status'), 'Item', 'Design', 'Size', 'Colour', 'ERP Qty', tr('புதிய எண்ணிக்கை', 'New Qty')], rows: shown }} /></div>
      </div>
      <div style={{ maxHeight: '260px', overflow: 'auto' }}>
        <TableWrap minWidth={640}>
          <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('நிலை', 'Status'), 'Item', 'Design', 'Size', 'Colour', 'ERP Qty', tr('புதிய எண்ணிக்கை', 'New Qty')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{shown.slice(0, 200).map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>{r.map((c, j) => <td key={j} style={styles.td}>{c}</td>)}</tr>)}</tbody>
        </TableWrap>
      {shown.length > 200 && <div style={{ fontSize: 12, color: '#b45309', marginTop: 4 }}>{tr(`⚠️ ஸ்டாக் வரிசைகள் — முதல் 200 மட்டும் காட்டப்படுகின்றன. மற்றவற்றைக் காண தேடல் / வடிகட்டி பயன்படுத்தவும்.`, `⚠️ Stock rows — only the first 200 are shown. Use search / filter to see the rest.`)}</div>}
      </div>
    </div>
  );
}

function Calendar({ ix, shops }: { ix: TradeIndex; shops: string[] }) {
  const today = ymd(new Date());
  const ageOf = (d?: string) => (d ? Math.max(0, Math.round((new Date(today + 'T00:00:00').getTime() - new Date(d + 'T00:00:00').getTime()) / 86400000)) : 999);
  const rows = shops.map(s => { const e = ix[s]; const age = ageOf(e.stockAsOn); return { s, asOn: e.stockAsOn || '-', at: e.stockAt ? new Date(e.stockAt).toLocaleString('en-IN') : '-', qty: e.stockQty || 0, age, late: age > 1 }; });
  return (
    <div style={styles.card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
        <h4 style={{ margin: 0 }}>{tr(`📅 கடை வாரி ஸ்டாக் அப்லோடு நிலை`, `📅 Shop-wise stock upload status`)}</h4>
        <ShareBar doc={{ title: tr('பிசி ஸ்டாக் அப்லோடு நிலை', 'Busy Stock upload status'), headers: [tr('கடை', 'Showroom'), 'Stock As On', tr('அப்லோடு நேரம்', 'Upload time'), 'Pcs', tr('நிலை', 'Status')], rows: rows.map(r => [r.s, r.asOn, r.at, pcs(r.qty), r.late ? tr(`⚠️ ${r.age} நாள் பழையது`, `⚠️ ${r.age} days old`) : tr('✅ சமீபத்தியது', '✅ Latest')]) }} />
      </div>
      {shops.length === 0 ? <p style={{ color: '#64748b' }}>{tr(`இன்னும் எந்தக் கடையின் ஸ்டாக்கும் ஏற்றப்படவில்லை.`, `No shop's stock has been uploaded yet.`)}</p> : (
        <TableWrap minWidth={640}>
          <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('கடை', 'Showroom'), 'Stock As On', tr('அப்லோடு நேரம்', 'Upload time'), 'Pcs', tr('நிலை', 'Status')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{rows.map(r => (
            <tr key={r.s} style={{ borderBottom: '1px solid #e2e8f0', background: r.late ? '#fffbeb' : undefined }}>
              <td style={styles.td}><b>{r.s}</b></td><td style={styles.td}>{r.asOn}</td><td style={styles.td}>{r.at}</td><td style={styles.td}>{pcs(r.qty)}</td>
              <td style={{ ...styles.td, color: r.late ? '#b45309' : '#15803d', fontWeight: 'bold' }}>{r.late ? tr(`⚠️ ${r.age} நாள் பழையது — இன்றைய ஸ்டாக்கை ஏற்றவும்`, `⚠️ ${r.age} days old — upload today's stock`) : tr('✅ சமீபத்தியது', '✅ Latest')}</td>
            </tr>
          ))}</tbody>
        </TableWrap>
      )}
      <p style={{ fontSize: '12px', color: '#64748b', marginTop: '8px' }}>{tr(`தினமும் "BCN வைஸ் ஸ்டாக் ஸ்டேட்டஸ்" ஒன்றை ஏற்றினால் போதும். கடைசியாக ஏற்றியதே இறுதி ஸ்டாக்.`, `Uploading one "BCN wise Stock Status" every day is enough. The last one uploaded is the final stock.`)}</p>
    </div>
  );
}

function StockReport({ ix, shops }: { ix: TradeIndex; shops: string[] }) {
  const [shop, setShop] = useState('');
  const [lines, setLines] = useState<CurLine[]>([]);
  const [snapInfo, setSnapInfo] = useState<{ asOn: string; unmatched: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string>('');

  useEffect(() => {
    if (!shop) { setLines([]); setSnapInfo(null); return; }
    let live = true;
    (async () => {
      setBusy(true);
      try {
        const snap = await loadSnap(shop);
        if (!snap) { if (live) { setLines([]); setSnapInfo(null); } return; }
        const r = currentStock(snap, []);
        if (live) { setLines(r.lines); setSnapInfo({ asOn: snap.asOn, unmatched: r.unmatched.length }); }
      } catch (e: any) { notify(errMsg(e), 'err'); } finally { if (live) setBusy(false); }
    })();
    return () => { live = false; };
  }, [shop, ix]);

  const summary = shops.map(s => { const e = ix[s]; return { s, asOn: e.stockAsOn || '-', qty: e.stockQty || 0, cost: e.stockCost || 0, mrp: e.stockMrp || 0 }; });

  const groups = useMemo(() => {
    const t = q.trim().toLowerCase();
    const m = new Map<string, { item: string; qty: number; cost: number; mrp: number; ls: CurLine[] }>();
    lines.filter(l => l.qty !== 0 && (!t || `${l.item} ${l.design} ${l.colour}`.toLowerCase().includes(t))).forEach(l => {
      const g = m.get(l.item) || { item: l.item, qty: 0, cost: 0, mrp: 0, ls: [] };
      g.qty += l.qty; g.cost += l.qty * unitCost(l).cost; g.mrp += l.qty * l.mrp; g.ls.push(l); m.set(l.item, g);
    });
    return Array.from(m.values()).sort((a, b) => b.cost - a.cost);
  }, [lines, q]);
  const tot = totals(lines);
  const bySize = useMemo(() => { const m = new Map<string, number>(); lines.forEach(l => { const k = sizeLabel(l.size); m.set(k, (m.get(k) || 0) + l.qty); }); return Array.from(m.entries()).filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1]); }, [lines]);
  const neg = lines.filter(l => l.qty < 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={styles.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
          <h4 style={{ margin: 0 }}>{tr(`🏬 எல்லாக் கடைகளும் (காஸ்ட் = விற்பனை விலை −20%; இல்லையெனில் எம்ஆர்பி × 50%)`, `🏬 All shops (Cost = Sales Price −20%; otherwise MRP × 50%)`)}</h4>
          <ShareBar doc={{ title: tr('டிரேடிங் ஸ்டாக் — கடை வாரி', 'Trading Stock — by shop'), headers: [tr('கடை', 'Showroom'), 'Stock As On', 'Qty', tr('காஸ்ட் மதிப்பு ₹', 'Cost value ₹'), tr('எம்ஆர்பி மதிப்பு ₹', 'MRP value ₹')], rows: summary.map(r => [r.s, r.asOn, pcs(r.qty), money(r.cost), money(r.mrp)]), footer: [tr(`மொத்த எண்ணிக்கை: ${pcs(summary.reduce((a, r) => a + r.qty, 0))} • காஸ்ட் ₹${money(summary.reduce((a, r) => a + r.cost, 0))} • எம்ஆர்பி ₹${money(summary.reduce((a, r) => a + r.mrp, 0))} (கடைசி அப்லோடின் பிசி ஸ்டாக்)`, `Total Qty: ${pcs(summary.reduce((a, r) => a + r.qty, 0))} • Cost ₹${money(summary.reduce((a, r) => a + r.cost, 0))} • MRP ₹${money(summary.reduce((a, r) => a + r.mrp, 0))} (Busy stock of the last upload)`)] }} />
        </div>
        <TableWrap minWidth={640}>
          <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('கடை', 'Showroom'), 'Stock As On', 'Qty', 'Cost ₹', 'MRP ₹', ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{summary.length === 0 ? <EmptyRow cols={6} text={tr('ஸ்டாக் அப்லோடு செய்யப்படவில்லை.', 'No stock uploaded.')} /> : summary.map(r => (
            <tr key={r.s} style={{ borderBottom: '1px solid #e2e8f0' }}>
              <td style={styles.td}><b>{r.s}</b></td><td style={styles.td}>{r.asOn}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{pcs(r.qty)}</td><td style={styles.td}>₹{money(r.cost)}</td><td style={styles.td}>₹{money(r.mrp)}</td>
              <td style={styles.td}><button type="button" onClick={() => setShop(r.s)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '12px' }}>{tr(`விவரம் →`, `Details →`)}</button></td>
            </tr>
          ))}</tbody>
        </TableWrap>
      </div>

      {shop && (
        <div style={styles.card}>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '10px' }}>
            <h4 style={{ margin: 0 }}>📦 {shop}</h4>
            <select value={shop} onChange={e => setShop(e.target.value)} style={{ ...styles.input, maxWidth: '220px' }}>{shops.map(s => <option key={s} value={s}>{s}</option>)}</select>
            <input placeholder={tr('🔍 பொருள் / டிசைன் / நிறம் தேடு...', '🔍 Search Item / Design / Colour...')} value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, maxWidth: '260px' }} />
            <div style={{ marginLeft: 'auto' }}><ShareBar doc={{ title: `Trading Stock — ${shop}`, subtitle: snapInfo ? `Stock As On ${snapInfo.asOn}` : '', headers: ['Item', 'Design', 'Size', 'Colour', 'MRP', 'Cost', 'Qty', tr('காஸ்ட் மதிப்பு', 'Cost value'), tr('எம்ஆர்பி மதிப்பு', 'MRP value')], rows: groups.flatMap(g => g.ls.map(l => [l.item, l.design, sizeLabel(l.size), l.colour, l.mrp, l.cost, pcs(l.qty), money(l.qty * l.cost), money(l.qty * l.mrp)])), footer: [tr(`மொத்தம்: ${pcs(tot.qty)} பீஸ் • காஸ்ட் ₹${money(tot.cost)} • எம்ஆர்பி ₹${money(tot.mrp)}`, `Total: ${pcs(tot.qty)} Pcs • Cost ₹${money(tot.cost)} • MRP ₹${money(tot.mrp)}`)] }} /></div>
          </div>
          {busy ? <Loading /> : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px', marginBottom: '12px' }}>
                <StatCard label={tr('மொத்த பீஸ்', 'Total Pcs')} value={pcs(tot.qty)} color="#2563eb" />
                <StatCard label={tr('காஸ்ட் மதிப்பு', 'Cost value')} value={`₹${money(tot.cost)}`} color="#059669" />
                <StatCard label={tr('எம்ஆர்பி மதிப்பு', 'MRP value')} value={`₹${money(tot.mrp)}`} color="#7c3aed" />
                <StatCard label={tr('எதிர்பார்க்கும் மார்ஜின்', 'Expected margin')} value={`₹${money(tot.mrp - tot.cost)}`} color="#d97706" />
              </div>
              {snapInfo && <div style={{ fontSize: '12px', color: '#475569', marginBottom: '8px' }}>{tr(`ஸ்டாக் தேதி:`, `Stock As On:`)} <b>{snapInfo.asOn}</b></div>}
              {neg.length > 0 && <div style={{ color: '#b91c1c', fontSize: '13px', marginBottom: '8px' }}>⚠️ {neg.length} வரிகளில் Qty எதிர்மறை (Busy-ல் புதிய Stock Report ஏற்றினால் சரியாகும்): {neg.slice(0, 3).map(l => `${l.item} ${sizeLabel(l.size)} (${l.qty})`).join('; ')}</div>}
              {bySize.length > 0 && <div style={{ fontSize: '12px', marginBottom: '10px' }}><b>{tr(`சைஸ் வாரி:`, `By size:`)}</b> {bySize.slice(0, 14).map(([s, n]) => `${s}: ${n}`).join(' • ')}</div>}
              <TableWrap minWidth={720}>
                <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Item', 'Qty', 'Cost ₹', 'MRP ₹', ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
                {groups.length === 0 && <tbody><EmptyRow cols={5} text={tr('ஸ்டாக் இல்லை.', 'No stock.')} /></tbody>}
                {groups.slice(0, 300).map(g => (
                    <tbody key={g.item}>
                      <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                        <td style={styles.td}><b>{g.item}</b></td><td style={styles.td}>{pcs(g.qty)}</td><td style={styles.td}>₹{money(g.cost)}</td><td style={styles.td}>₹{money(g.mrp)}</td>
                        <td style={styles.td}><button type="button" onClick={() => setOpen(open === g.item ? '' : g.item)} style={{ ...styles.secondaryBtn, padding: '3px 9px', fontSize: '12px' }}>{open === g.item ? '▲' : '▼ Size / Colour'}</button></td>
                      </tr>
                      {open === g.item && (
                        <tr><td colSpan={5} style={{ ...styles.td, background: '#f8fafc' }}>
                          <TableWrap minWidth={560}>
                            <thead><tr>{['Design', 'Size', 'Colour', 'MRP', 'Cost', 'Qty'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
                            <tbody>{g.ls.sort((a, b) => sizeLabel(a.size).localeCompare(sizeLabel(b.size), undefined, { numeric: true })).map((l, i) => <tr key={i}><td style={styles.td}>{l.design}</td><td style={styles.td}>{l.size}</td><td style={styles.td}>{l.colour}</td><td style={styles.td}>₹{money(l.mrp)}</td><td style={styles.td}>₹{money(l.cost)}</td><td style={{ ...styles.td, fontWeight: 'bold', color: l.qty < 0 ? '#dc2626' : undefined }}>{pcs(l.qty)}</td></tr>)}</tbody>
                          </TableWrap>
                        </td></tr>
                      )}
                    </tbody>
                  ))}
              </TableWrap>
              {groups.length > 300 && <p style={{ fontSize: '12px', color: '#64748b' }}>{tr(`முதல் 300 பொருட்கள் காட்டப்படுகின்றன; தேடலைப் பயன்படுத்தவும். பிரிண்ட் / எக்செல்லில் எல்லாம் வரும்.`, `First 300 items are shown; use search. Everything appears in Print / Excel.`)}</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}
