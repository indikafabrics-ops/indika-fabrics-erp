import { useMemo, useState, type ChangeEvent } from 'react';
import { once } from '../lib/once';
import { supabase, fetchAll, errMsg } from '../lib/supabase';
import { readTableFile } from '../lib/xlsx';
import { parseCsv, parseDateLoose, parseQty } from '../lib/csv';
import { computeShowroomLines, computeShowroomSizeLines, type ShowroomSizeLine, num, todayStr, fmtDate } from '../lib/helpers';
import { isLockedDate } from '../lib/periodLock';
import { notify, styles } from '../components/ui';
import { tr } from '../lib/i18n';

const MAP_KEY = 'pommys_busy_item_map';
const norm = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9஀-௿]+/g, '');
const lineKey = (l: { model: string; design: string; color: string }) => `${l.model}|${l.design}|${l.color}`;

const loadMap = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(MAP_KEY) || '{}'); } catch { return {}; } };
const saveMap = (m: Record<string, string>) => { try { localStorage.setItem(MAP_KEY, JSON.stringify(m)); } catch { /* ignore */ } };

const HEAD_HINTS: Record<string, RegExp> = {
  date: /date|dt\b|தேதி/i,
  bill: /bill|vch|voucher|invoice|inv\b|ref\b/i,
  item: /item|particular|product|description|name|article|பொருள்/i,
  qty: /qty|quantity|pcs|piece|nos|எண்/i,
  showroom: /showroom|branch|godown|store|party|customer|shop|கடை/i,
  size: /^\s*(p\d+\s*\(\s*)?(size|sz|அளவு)\s*\)?\s*$/i,
  design: /^\s*(p\d+\s*\(\s*)?design\s*\)?\s*$/i,
  colour: /^\s*(p\d+\s*\(\s*)?colou?r\s*\)?\s*$/i,
  mrp: /^\s*mrp/i,
  price: /sales\s*price|sale\s*rate|^\s*rate/i,
  amount: /nett?\s*sale\s*amt|net\s*amount|^\s*amount/i
};
/** Busy "Sales Analysis" has both "Param Qty." and "Nett Sale Qty." – the nett one is the real sale */
const QTY_FIRST = /nett?\s*sale\s*qty|net\s*qty|sale\s*qty/i;
const ALIAS_KEY = 'pommys_busy_showroom_alias';
const COLS_KEY = 'pommys_busy_cols';
const SIZE_WORD = /\b(XXS|XS|S|M|L|XL|XXL|[2-6]XL|FREE)\b/i;
const normSize = (v: string) => {
  const t = String(v || '').trim().split(/\s*[-–/]\s*/)[0].trim().toUpperCase().replace(/\s+/g, '');
  return /^(XXS|XS|S|M|L|XL|XXL|[2-6]XL|FREE)$/.test(t) ? (t === 'FREE' ? 'Free' : t) : '';
};
/** size from the Size column ("XL-48") or from the item name ("... XL SIZE") */
const sizeOf = (cell: string, item: string) => {
  const a = normSize(cell);
  if (a) return a;
  const m = String(item || '').match(/\b(XXS|XS|S|M|L|XL|XXL|[2-6]XL|FREE)\s*SIZE\b/i);
  return m ? normSize(m[1]) : '';
};
/** product name without the trailing "XL SIZE" so one mapping serves every size */
const baseItem = (item: string) => String(item || '').replace(/\b(XXS|XS|S|M|L|XL|XXL|[2-6]XL|FREE)\s*SIZE\b/i, '').replace(/\s+/g, ' ').trim();
const hash = (t: string) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) >>> 0; return h.toString(36); };
const loadAlias = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(ALIAS_KEY) || '{}'); } catch { return {}; } };

interface Line { showroom: string; model: string; design: string; color: string; pcs: number }
interface Row { mrp: number; rate: number; amount: number; size: string; id: number; date: string; dateGuess: boolean; bill: string; item: string; qty: number; showroom: string; line: string; note: string }

export default function BusyImport({ showrooms, onDone }: { showrooms: string[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [table, setTable] = useState<string[][]>([]);
  const [headerIdx, setHeaderIdx] = useState(0);
  const [cols, setCols] = useState<Record<string, number>>({ date: -1, bill: -1, item: -1, qty: -1, showroom: -1, size: -1, design: -1, colour: -1, mrp: -1, price: -1, amount: -1 });
  const [defaultShowroom, setDefaultShowroom] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [sizeLines, setSizeLines] = useState<ShowroomSizeLine[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [paste, setPaste] = useState('');
  const [result, setResult] = useState('');
  const [pre, setPre] = useState<{ shop: string; date: string; range: boolean }>({ shop: '', date: '', range: false });

  const headers = table[headerIdx] || [];

  const guessHeader = (t: string[][]) => {
    for (let i = 0; i < Math.min(t.length, 20); i++) {
      const r = t[i];
      if (r.some(c => HEAD_HINTS.item.test(c)) && r.some(c => HEAD_HINTS.qty.test(c))) return i;
    }
    return 0;
  };

  const ingest = (text: string | string[][]) => {
    const t = typeof text === 'string' ? parseCsv(text) : text;
    if (t.length < 2) return notify(tr('கோப்பில் தரவு இல்லை அல்லது படிக்க முடியவில்லை. CSV ஆகச் சேமித்து முயலவும்.', 'The file has no data or could not be read. Save it as CSV and try again.'), 'err');
    const h = guessHeader(t);
    setTable(t);
    setHeaderIdx(h);
    // lines above the header: "MC : W.TAMBARAM" (shop) and "From 25-11-2026 to 25-11-2026" (date)
    let shop = '', date = '', range = false;
    t.slice(0, h).forEach(r => {
      const line = r.filter(Boolean).join(' ');
      const m1 = line.match(/(?:MC|BRANCH|SHOWROOM|STORE)\s*[:\-]\s*([^;|]+?)(?:\s{2,}|$)/i);
      if (m1 && !shop) shop = m1[1].trim();
      const m2 = line.match(/from\s+(\S+)\s+to\s+(\S+)/i);
      if (m2) { const d1 = parseDateLoose(m2[1]), d2 = parseDateLoose(m2[2]); date = d2 || d1; range = !!d1 && !!d2 && d1 !== d2; }
    });
    setPre({ shop, date, range });
    if (shop) {
      const alias = loadAlias()[norm(shop)];
      const hit = showrooms.find(x => x === alias) || showrooms.find(x => norm(x) === norm(shop)) || showrooms.find(x => norm(x).includes(norm(shop)) || norm(shop).includes(norm(x)));
      if (hit) setDefaultShowroom(hit);
    }
    const next: Record<string, number> = { date: -1, bill: -1, item: -1, qty: -1, showroom: -1, size: -1, design: -1, colour: -1, mrp: -1, price: -1, amount: -1 };
    const hd = t[h];
    hd.forEach((c, i) => { (Object.keys(next) as string[]).forEach(k => { if (k !== 'qty' && next[k] === -1 && HEAD_HINTS[k].test(c)) next[k] = i; }); });
    const qn = hd.findIndex(c => QTY_FIRST.test(c));
    next.qty = qn >= 0 ? qn : hd.findIndex(c => HEAD_HINTS.qty.test(c) && !/param/i.test(c));
    if (next.qty < 0) next.qty = hd.findIndex(c => HEAD_HINTS.qty.test(c));
    // "Name"/"Party" style columns can clash: keep item and showroom different
    if (next.showroom === next.item) next.showroom = -1;
    // remembered column choice for the same header layout
    try {
      const saved = JSON.parse(localStorage.getItem(COLS_KEY) || 'null');
      if (saved && saved.sig === hd.join('|')) Object.assign(next, saved.cols);
    } catch { /* ignore */ }
    setCols(next);
    setResult('');
    setRows([]);
    refreshLines();
  };

  const refreshLines = async () => {
    try {
      const trf = await fetchAll('pommys_showroom_transfers', '*');
      setLines(computeShowroomLines(trf).filter(l => l.pcs > 0));
      setSizeLines(computeShowroomSizeLines(trf));
    } catch (err: any) { notify(tr('ஷோரூம் ஸ்டாக்கை ஏற்ற முடியவில்லை: ', 'Could not load Showroom Stock: ') + errMsg(err), 'err'); }
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try { ingest(await readTableFile(f, parseCsv)); } catch (err: any) { notify(errMsg(err), 'err'); }
    e.target.value = '';
  };

  const matchLine = (item: string, showroom: string, remembered: Record<string, string>, memItem = item): string => {
    const cands = lines.filter(l => l.showroom.toLowerCase() === showroom.toLowerCase());
    const mem = remembered[norm(baseItem(memItem))];
    if (mem && cands.some(l => lineKey(l) === mem)) return mem;
    const n = norm(baseItem(item));
    let best = 0, bestKeys: string[] = [];
    cands.forEach(l => {
      let sc = 0;
      if (l.design !== '-' && n.includes(norm(l.design))) sc += 3;
      if (l.color !== '-' && n.includes(norm(l.color))) sc += 2;
      if (l.model !== '-' && n.includes(norm(l.model))) sc += 1;
      if (sc > best) { best = sc; bestKeys = [lineKey(l)]; } else if (sc === best && sc > 0) bestKeys.push(lineKey(l));
    });
    return best >= 3 && bestKeys.length === 1 ? bestKeys[0] : '';
  };

  const buildRows = () => {
    if (cols.item < 0 || cols.qty < 0) return notify(tr('பொருள் மற்றும் எண்ணிக்கை நெடுவரிசையைத் தேர்வு செய்யவும்.', 'Select the Item and Qty columns.'), 'err');
    if (!defaultShowroom && cols.showroom < 0) return notify(tr('ஷோரூம் தேர்வு செய்யவும்.', 'Select a showroom.'), 'err');
    try {
      localStorage.setItem(COLS_KEY, JSON.stringify({ sig: headers.join('|'), cols }));
      if (pre.shop && defaultShowroom) { const al = loadAlias(); al[norm(pre.shop)] = defaultShowroom; localStorage.setItem(ALIAS_KEY, JSON.stringify(al)); }
    } catch { /* ignore */ }
    const remembered = loadMap();
    const body = table.slice(headerIdx + 1);
    const out: Row[] = [];
    const seen: Record<string, number> = {};
    const cell = (r: string[], k: string) => (cols[k] >= 0 ? (r[cols[k]] || '').trim() : '');
    body.forEach((r, i) => {
      const item = (r[cols.item] || '').trim();
      const q = parseQty(r[cols.qty]);
      if (!item || /^(grand\s*)?total/i.test(item) || !Number.isFinite(q)) return;
      let note = '';
      if (q <= 0) return; // sales returns / zero rows are not imported
      if (!Number.isInteger(q)) note = tr('எண்ணிக்கை முழு எண் அல்ல', 'Qty is not a whole number');
      const date = parseDateLoose(cell(r, 'date')) || pre.date;
      const dateGuess = !date || (cols.date < 0 && pre.range);
      const bill = cell(r, 'bill');
      let showroom = defaultShowroom;
      if (cols.showroom >= 0) {
        const raw = norm(r[cols.showroom] || '');
        const hit = showrooms.find(s => norm(s) === raw) || showrooms.find(s => raw && (raw.includes(norm(s)) || norm(s).includes(raw)));
        showroom = hit || defaultShowroom;
        if (!hit && !defaultShowroom) note = note || tr('ஷோரூம் பொருந்தவில்லை', 'Showroom does not match');
      }
      const size = sizeOf(cell(r, 'size'), item);
      const mrp = parseQty(cell(r, 'mrp')) || 0, rate = parseQty(cell(r, 'price')) || 0, amount = parseQty(cell(r, 'amount')) || 0;
      // no bill number in the report: build a stable reference so the same file can be loaded twice safely
      const base = bill || `${date || 'NA'}-${hash([showroom, item, size, cell(r, 'design'), cell(r, 'colour'), mrp, rate].join('|'))}`;
      seen[base] = (seen[base] || 0) + 1;
      const extra = [cell(r, 'design'), cell(r, 'colour')].join(' ');
      out.push({
        mrp, rate, amount, size, id: i, date: date || todayStr(), dateGuess, bill: `${base}-${seen[base]}`, item, qty: Math.round(q), showroom,
        line: showroom ? matchLine(item + ' ' + extra, showroom, remembered, item) : '', note
      });
    });
    if (out.length === 0) return notify(tr('இறக்குமதி செய்யக்கூடிய விற்பனை வரிகள் இல்லை (பொருள் / எண்ணிக்கை நெடுவரிசை சரியா?).', 'No importable sales lines (are the Item / Qty columns correct?).'), 'err');
    setRows(out);
    setResult('');
  };

  const setRow = (id: number, patch: Partial<Row>) => setRows(prev => prev.map(r => (r.id === id ? { ...r, ...patch } : r)));

  const changeLine = (r: Row, v: string) => {
    setRow(r.id, { line: v });
    if (v) { const m = loadMap(); m[norm(baseItem(r.item))] = v; saveMap(m); }
  };
  const changeShowroom = (r: Row, v: string) => setRow(r.id, { showroom: v, line: v ? matchLine(r.item, v, loadMap()) : '' });

  // running stock check so two rows for the same item cannot exceed what the showroom holds
  const checked = useMemo(() => {
    const left = new Map<string, number>();
    lines.forEach(l => left.set(`${l.showroom.toLowerCase()}|${lineKey(l)}`, l.pcs));
    const leftSz = new Map<string, number>();
    sizeLines.forEach(l => leftSz.set(`${l.showroom.toLowerCase()}|${lineKey(l)}|${l.size.toUpperCase()}`, l.pcs));
    return rows.map(r => {
      if (!r.line || !r.showroom) return { r, ok: false, why: tr('பொருளைப் பொருத்த வேண்டும்', 'Match the item') };
      if (r.note && !r.note.startsWith('Showroom')) return { r, ok: false, why: r.note };
      if (isLockedDate(r.date)) return { r, ok: false, why: tr(`${fmtDate(r.date)} — காலப் பூட்டு (மூடிய காலம்)`, `${fmtDate(r.date)} — Period Lock (closed period)`) };
      const k = `${r.showroom.toLowerCase()}|${r.line}`;
      const have = left.get(k) ?? 0;
      if (r.qty > have) return { r, ok: false, why: tr(`ஷோரூமில் ${have} பீஸ் மட்டுமே`, `Only ${have} Pcs in the showroom`) };
      if (r.size) {
        const ks = `${k}|${r.size}`;
        const haveSz = leftSz.get(ks);
        if (haveSz !== undefined && r.qty > haveSz) return { r, ok: false, why: tr(`சைஸ் ${r.size}: ${haveSz} பீஸ் மட்டுமே`, `Size ${r.size}: only ${haveSz} Pcs`) };
        if (haveSz !== undefined) leftSz.set(ks, haveSz - r.qty);
      }
      left.set(k, have - r.qty);
      return { r, ok: true, why: '' };
    });
  }, [rows, lines, sizeLines]);
  const okCount = checked.filter(c => c.ok).length;

  const doImport = once('BusyImport.tsx:doImport:224', async () => {
    const todo = checked.filter(c => c.ok).map(c => c.r);
    if (todo.length === 0) return notify(tr('இறக்குமதி செய்ய ஒரு வரியும் தயாராக இல்லை.', 'No line is ready to import.'), 'err');
    const guessed = todo.filter(r => r.dateGuess).length;
    if (!window.confirm(tr(`${todo.length} விற்பனை வரிகளை ஷோரூம் ஸ்டாக்கில் இருந்து குறைக்கவா?${guessed ? tr(`

⚠️ ${guessed} வரிகளின் தேதி அறிக்கையில் தெளிவில்லை (இறுதி / இன்றைய தேதி போடப்படும்).`, `

⚠️ The date of ${guessed} line(s) is unclear in the report (the final / today's date will be used).`) : ''}`, `Deduct ${todo.length} sales line(s) from Showroom Stock?${guessed ? tr(`

⚠️ ${guessed} வரிகளின் தேதி அறிக்கையில் தெளிவில்லை (இறுதி / இன்றைய தேதி போடப்படும்).`, `

⚠️ The date of ${guessed} line(s) is unclear in the report (the final / today's date will be used).`) : ''}`))) return;
    setBusy(true);
    try {
      // fresh read: duplicates and stock may have changed since the preview
      const trf = await fetchAll('pommys_showroom_transfers', '*');
      const existing = new Set(trf.map((t: any) => String(t.challan_no || '')));
      const left = new Map<string, number>();
      computeShowroomLines(trf).forEach(l => left.set(`${l.showroom.toLowerCase()}|${lineKey(l)}`, l.pcs));
      let done = 0, dup = 0;
      const failed: string[] = [];
      for (const r of todo) {
        const ref = `BUSY-${r.bill}`;
        if (existing.has(ref)) { dup++; continue; }
        const [model, design, color] = r.line.split('|');
        const k = `${r.showroom.toLowerCase()}|${r.line}`;
        const have = left.get(k) ?? 0;
        if (r.qty > have) { failed.push(`${r.item} (${r.qty} > ${have})`); continue; }
        const { error } = await supabase.from('pommys_showroom_transfers').insert([{
          challan_no: ref, transfer_date: r.date, showroom_name: r.showroom, batch_code: ref,
          design_no: design, color, model_name: model, size_details: r.size ? `Busy Sale | Size ${r.size}` : 'Busy Sale', transferred_pieces: -r.qty, status: 'Showroom Sale'
        }]);
        if (error) { failed.push(`${r.item}: ${errMsg(error)}`); continue; }
        left.set(k, have - r.qty);
        done++;
      }
      setResult(tr(`✅ ${done} வரிகள் பதிவு • ${dup} ஏற்கனவே ஏற்றப்பட்டவை தவிர்க்கப்பட்டன${failed.length ? tr(` • ❌ ${failed.length} தோல்வி: ${failed.slice(0, 4).join('; ')}`, ` • ❌ ${failed.length} failed: ${failed.slice(0, 4).join('; ')}`) : ''}`, `✅ ${done} line(s) recorded • ${dup} already-uploaded skipped${failed.length ? tr(` • ❌ ${failed.length} தோல்வி: ${failed.slice(0, 4).join('; ')}`, ` • ❌ ${failed.length} failed: ${failed.slice(0, 4).join('; ')}`) : ''}`));
      notify(tr(`பிசி விற்பனை: ${done} பதிவு ஆனது.`, `Busy Sales: ${done} recorded.`), failed.length ? 'warn' : 'ok');
      setRows([]);
      await refreshLines();
      onDone();
    } catch (err: any) {
      notify(tr('இறக்குமதி தோல்வி: ', 'Import failed: ') + errMsg(err), 'err');
    } finally {
      setBusy(false);
    }
  });

  const colSel = (k: string, label: string) => (
    <div>
      <label style={styles.label}>{label}</label>
      <select value={cols[k]} onChange={e => setCols({ ...cols, [k]: Number(e.target.value) })} style={styles.input}>
        <option value={-1}>{tr(`— இல்லை —`, `— none —`)}</option>
        {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
      </select>
    </div>
  );

  return (
    <div style={styles.card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }} onClick={() => setOpen(!open)}>
        <h4 style={{ margin: 0, color: '#0f172a' }}>{tr(`📥 பிசி விற்பனை இறக்குமதி`, `📥 Busy Sales Import`)}</h4>
        <span style={{ color: '#64748b', fontSize: '13px' }}>{open ? tr('▲ மூடு', '▲ Close') : tr('▼ திற', '▼ Open')}</span>
      </div>
      {open && (
        <div style={{ marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <p style={{ fontSize: '12px', color: '#64748b', margin: 0 }}>
            {tr(`பிசியில் பொருள்வாரி விற்பனை / சேல்ஸ் ரெஜிஸ்டர் அறிக்கையை எக்செல் (.xlsx) அல்லது CSV ஆக எடுத்து இங்கே ஏற்றவும். விற்பனை ஷோரூம் ஸ்டாக்கில் இருந்து தானாகக் குறையும்; அதே கோப்பை மீண்டும் ஏற்றினாலும் இரட்டிப்பாகாது.`, `Export the Item-wise Sales / Sales Register report from Busy as Excel (.xlsx) or CSV and upload it here. Sales reduce Showroom Stock automatically; uploading the same file again will not double count.`)}
          </p>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
            <input type="file" accept=".xlsx,.csv,.txt,.tsv,text/csv" onChange={onFile} />
            <span style={{ fontSize: '12px', color: '#64748b' }}>{tr(`அல்லது அறிக்கையை நகலெடுத்து கீழே ஒட்டி "படி" அழுத்தவும்`, `Or copy the report, paste it below and press "Read"`)}</span>
          </div>
          <textarea value={paste} onChange={e => setPaste(e.target.value)} placeholder={tr('அறிக்கையை இங்கே ஒட்டவும் (விருப்பம்)', 'Paste report here (optional)')} rows={3} style={{ ...styles.input, fontFamily: 'monospace' }} />
          {paste.trim() && <div><button type="button" onClick={() => ingest(paste)} style={styles.secondaryBtn}>{tr(`படி`, `Read`)}</button></div>}

          {table.length > 0 && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px' }}>
                {colSel('date', tr('தேதி நெடுவரிசை', 'Date column'))}
                {colSel('bill', tr('பில் எண் நெடுவரிசை', 'Bill No column'))}
                {colSel('item', tr('பொருள் நெடுவரிசை *', 'Item column *'))}
                {colSel('qty', tr('எண்ணிக்கை நெடுவரிசை *', 'Qty column *'))}
                {colSel('showroom', tr('ஷோரூம் நெடுவரிசை', 'Showroom column'))}
                {colSel('size', tr('சைஸ் நெடுவரிசை (இருந்தால்)', 'Size column (if any)'))}
                {colSel('design', tr('டிசைன் நெடுவரிசை (பொருத்த)', 'Design column (for matching)'))}
                {colSel('colour', tr('நிற நெடுவரிசை (பொருத்த)', 'Colour column (for matching)'))}
                {colSel('mrp', tr('எம்ஆர்பி நெடுவரிசை', 'MRP column'))}
                {colSel('price', tr('விற்பனை விலை நெடுவரிசை', 'Sales Price column'))}
                {colSel('amount', tr('தொகை நெடுவரிசை', 'Amount column'))}
                <div>
                  <label style={styles.label}>{tr(`ஷோரூம் (கோப்பில் இல்லையெனில்)`, `Showroom (if not in the file)`)}</label>
                  <select value={defaultShowroom} onChange={e => setDefaultShowroom(e.target.value)} style={styles.input}>
                    <option value="">{tr(`-- தேர்வு --`, `-- Select --`)}</option>
                    {showrooms.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
              </div>
              {(pre.shop || pre.date) && <div style={{ fontSize: '12px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '6px', padding: '6px 10px', color: '#1e3a8a' }}>{tr(`📄 அறிக்கையில் கண்டது: ஷோரூம்`, `📄 Found in report: Showroom`)} <b>{pre.shop || '-'}</b> {tr(`• தேதி`, `• Date`)} <b>{pre.date || '-'}</b>{pre.range ? tr(' (பல நாள் அறிக்கை — கடைசி தேதி எடுக்கப்பட்டது ⚠️)', ' (multi-day report — last date taken ⚠️)') : ''}{pre.shop && !defaultShowroom ? tr(' • கீழே இஆர்பி ஷோரூமை ஒருமுறை தேர்ந்தால் அடுத்த முறை நினைவில் இருக்கும்', ' • Choose the ERP showroom below once and it will be remembered next time') : ''}</div>}
              <div><button type="button" onClick={buildRows} style={styles.primaryBtn}>{tr(`முன்னோட்டம் காட்டு`, `Show preview`)}</button></div>
            </>
          )}

          {rows.length > 0 && (
            <>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', minWidth: '820px', borderCollapse: 'collapse', fontSize: '13px' }}>
                  <thead><tr style={{ background: '#0f172a', color: 'white' }}>
                    <th style={styles.thSub}>{tr(`தேதி`, `Date`)}</th><th style={styles.thSub}>{tr(`பிசி பொருள்`, `Busy Item`)}</th><th style={styles.thSub}>{tr(`சைஸ்`, `Size`)}</th><th style={styles.thSub}>{tr(`எண்ணிக்கை`, `Qty`)}</th><th style={styles.thSub}>{tr(`எம்ஆர்பி / ரேட்`, `MRP / Rate`)}</th>
                    <th style={styles.thSub}>{tr(`ஷோரூம்`, `Showroom`)}</th><th style={styles.thSub}>{tr(`இஆர்பி பொருள் (மாடல் / டிசைன் / நிறம்)`, `ERP Item (Model / Design / Color)`)}</th><th style={styles.thSub}>{tr(`நிலை`, `Status`)}</th>
                  </tr></thead>
                  <tbody>
                    {checked.map(({ r, ok, why }) => (
                      <tr key={r.id} style={{ borderBottom: '1px solid #e2e8f0', background: ok ? undefined : '#fef2f2' }}>
                        <td style={styles.td}>{fmtDate(r.date)}{r.dateGuess ? ' ⚠️' : ''}</td>
                        <td style={styles.td}>{r.item}</td>
                        <td style={styles.td}>{r.size || '-'}</td>
                        <td style={styles.td}><b>{r.qty}</b></td>
                        <td style={styles.td}>{r.mrp ? `₹${r.mrp}` : '-'} / {r.rate ? `₹${r.rate}` : '-'}</td>
                        <td style={styles.td}>
                          <select value={r.showroom} onChange={e => changeShowroom(r, e.target.value)} style={styles.tblInput}>
                            <option value="">--</option>
                            {showrooms.map(s => <option key={s} value={s}>{s}</option>)}
                          </select>
                        </td>
                        <td style={styles.td}>
                          <select value={r.line} onChange={e => changeLine(r, e.target.value)} style={styles.tblInput}>
                            <option value="">{tr(`— தவிர் / தேர்வு —`, `— skip / select —`)}</option>
                            {lines.filter(l => l.showroom.toLowerCase() === r.showroom.toLowerCase()).map(l => (
                              <option key={lineKey(l)} value={lineKey(l)}>{tr(`${l.model} / ${l.design} / ${l.color} (${l.pcs} பீஸ்)`, `${l.model} / ${l.design} / ${l.color} (${l.pcs} Pcs)`)}</option>
                            ))}
                          </select>
                        </td>
                        <td style={{ ...styles.td, color: ok ? '#059669' : '#dc2626', fontWeight: 'bold' }}>{ok ? tr('✅ தயார்', '✅ Ready') : `❌ ${why}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                <button type="button" onClick={doImport} disabled={busy || okCount === 0} style={styles.successBtn}>{busy ? 'Importing...' : tr(`✅ ${okCount} வரிகளை இறக்குமதி செய்`, `✅ Import ${okCount} line(s)`)}</button>
                <span style={{ fontSize: '12px', color: '#64748b' }}>{tr(`❌ வரிகள் தவிர்க்கப்படும். பொருளை ஒரு முறை தேர்ந்தால் அடுத்த முறை தானாகப் பொருந்தும். ⚠️ = தேதி புரியவில்லை, இன்றைய தேதி எடுக்கப்பட்டது.`, `❌ lines will be skipped. Choose an item once and it will match automatically next time. ⚠️ = date not understood, today's date was used.`)}</span>
              </div>
            </>
          )}
          {result && <div style={{ background: '#f0fdf4', border: '1px solid #86efac', color: '#166534', padding: '10px', borderRadius: '8px', fontSize: '13px' }}>{result}</div>}
        </div>
      )}
    </div>
  );
}
