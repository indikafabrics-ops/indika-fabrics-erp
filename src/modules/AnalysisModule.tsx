import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchAll, errMsg } from '../lib/supabase';
import { baseBatchCode, money, num, r2, r3, todayStr, localDate } from '../lib/helpers';
import { loadTailorX, recPcsOf, type TailorX } from '../lib/tailorX';
import { loadBatchNames, nameFor } from '../lib/batchNames';
import { loadDesignMaster, designLookup, loadSupplierMaster } from '../lib/masterStore';
import { loadAlerts, type AlertCard } from '../lib/alerts';
import { loadAudit, type AuditEntry } from '../lib/audit';
import { code128Svg } from '../lib/code128';
import { docToText, openWhatsApp, type Cell } from '../lib/share';
import ShareBar from '../components/ShareBar';
import DetailModal from '../components/DetailModal';
import GrowthAnalysis from './GrowthAnalysis';
import StockPlanner from './StockPlanner';
import BusinessReports from './BusinessReports';
import DataQuality from './DataQuality';
import OwnerBrief from './OwnerBrief';
import FabricIssueView from '../components/FabricIssueView';
import { loadStockBale, saveStockBale } from '../lib/stockBale';
import { Loading, TableWrap, EmptyRow, notify, styles } from '../components/ui';
import type { MenuKey } from '../lib/constants';
import { tr } from '../lib/i18n';

type Tab = 'daily' | 'search' | 'profit' | 'plan' | 'growth' | 'biz' | 'quality' | 'owner' | 'supplier' | 'alerts' | 'labels' | 'bale' | 'audit';

interface Data {
  bills: any[]; stock: any[]; cut: any[]; wip: any[]; ready: any[]; trf: any[]; tailor: any[]; exc: any[];
  tx: Record<string, TailorX>; names: Record<string, string>; price: (model: string, design: string) => number; suppliers: Record<string, any>;
}

const dateOf = (v: any) => String(v || '').slice(0, 10);

async function loadAll(): Promise<Data> {
  const safe = <T,>(p: Promise<T>, d: T) => p.catch(() => d);
  const [bills, stock, cut, wip, ready, trf, tailor, exc, names, dm, suppliers, txs] = await Promise.all([
    fetchAll('pommys_grn_bills', '*'), fetchAll('pommys_fabric_stock', '*'), fetchAll('pommys_cutting_batches', '*', undefined, 'batch_code'),
    fetchAll('pommys_production_wip', '*'), fetchAll('pommys_ready_stock', '*'), fetchAll('pommys_showroom_transfers', '*'),
    safe(fetchAll('pommys_tailor_ledger', '*'), [] as any[]), fetchAll('pommys_exceptions_stock', '*'),
    safe(loadBatchNames(), {} as Record<string, string>), safe(loadDesignMaster(), {} as any), safe(loadSupplierMaster(), {} as any), safe(loadTailorX().then(t => t.rows), {} as Record<string, TailorX>)
  ]);
  const look = designLookup(dm);
  return { bills, stock, cut, wip, ready, trf, tailor, exc, tx: txs, names, suppliers, price: (m, d) => look(m, d)?.price || 0 };
}

const fabricsOf = (c: any): any[] => (Array.isArray(c.selected_fabrics_json) ? c.selected_fabrics_json : []);

/** everything that happened to one cutting batch, purchase → showroom, plus cost */
function timeline(d: Data, code: string) {
  const c = d.cut.find(x => x.batch_code === code);
  const fabrics = c ? fabricsOf(c) : [];
  const stockById = new Map(d.stock.map(s => [String(s.id), s]));
  const billById = new Map(d.bills.map(b => [String(b.id), b]));
  const own = (x: any) => baseBatchCode(x.batch_code) === code;
  const wip = d.wip.filter(own), ready = d.ready.filter(own), trf = d.trf.filter(own), tail = d.tailor.filter(own);
  const dmg = d.exc.filter(e => e.stock_type === 'DAMAGE' && baseBatchCode(e.ref_code) === code && String(e.unit || 'Pcs') !== 'Mtr');
  const total = num(c?.total_pieces);
  const wipPcs = wip.filter(w => w.current_status !== 'Ready Stock').reduce((a, w) => a + num(w.total_pieces), 0);
  const godown = ready.reduce((a, r) => a + num(r.ready_pieces), 0);
  const inShop = trf.filter(t => num(t.transferred_pieces) > 0).reduce((a, t) => a + num(t.transferred_pieces), 0);
  const sold = trf.filter(t => num(t.transferred_pieces) < 0).reduce((a, t) => a + num(t.transferred_pieces), 0);
  const damage = dmg.reduce((a, e) => a + num(e.qty), 0);

  let fabricCost = 0;
  const purchase: Cell[][] = fabrics.map((f: any) => {
    const s: any = stockById.get(String(f.stockId)); const b: any = s ? billById.get(String(s.bill_id)) : null;
    const rate = num(s?.rate_per_meter); fabricCost += num(f.issueMeters) * rate;
    return [f.item_name || s?.item_name || '-', f.design_no || '-', f.color || '-', b?.supplier_name || '-', b?.bill_no || '-', dateOf(b?.bill_date), `${r3(num(f.issueMeters))} M`, `₹${rate}`];
  });
  // wage basis = what the Tailor module pays: Received → pieces actually received, otherwise the issued pieces
  const wages = r2(tail.reduce((a, t) => a + r2((t.status === 'Received' ? recPcsOf(t, d.tx[String(t.id)]) : num(t.pieces)) * num(t.rate_per_pc)), 0));
  const first = fabrics[0] || {};
  const price = d.price(c?.product_model, first.design_no || '-');
  const costPc = total > 0 ? (fabricCost + wages) / total : 0;
  return { c, purchase, wip, ready, trf, tail, total, wipPcs, godown, inShop, sold, damage, fabricCost, wages, costPc, price, margin: price > 0 ? price - costPc : 0 };
}

export default function AnalysisModule({ user, onNavigate }: { user: any; onNavigate?: (k: MenuKey) => void }) {
  const admin = String(user?.role || '').toUpperCase() === 'ADMIN';
  const [tab, setTab] = useState<Tab>('daily');
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [alerts, setAlerts] = useState<AlertCard[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [date, setDate] = useState(todayStr());
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [fiv, setFiv] = useState<any | null>(null);
  const [sbale, setSbale] = useState<Record<string, string>>({});
  const [baleEdit, setBaleEdit] = useState<Record<string, string>>({});
  const [baleQ, setBaleQ] = useState('');
  const [baleBusy, setBaleBusy] = useState(false);
  useEffect(() => { loadStockBale().then(setSbale).catch(() => undefined); }, []);
  const [alertDoc, setAlertDoc] = useState<AlertCard | null>(null);
  const [sup, setSup] = useState('');
  const [labelSel, setLabelSel] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      setData(await loadAll());
      loadAlerts().then(setAlerts).catch(() => undefined);
      if (admin) loadAudit().then(setAudit).catch(() => undefined);
    } catch (e: any) { setError(errMsg(e)); }
    setLoading(false);
  }, [admin]);
  useEffect(() => { load(); }, [load]);
  void onNavigate;

  // ---------- Daily ----------
  const daily = useMemo(() => {
    if (!data) return null;
    const rows: Cell[][] = [];
    const bills = data.bills.filter(b => dateOf(b.bill_date) === date);
    bills.forEach(b => rows.push([tr('வாங்கியது', 'Purchased'), `${b.supplier_name} / Bill ${b.bill_no}`, data.stock.filter(s => String(s.bill_id) === String(b.id)).reduce((a, s) => a + num(s.total_meters), 0) + ' M']));
    const cuts = data.cut.filter(c => localDate(c.created_at) === date);
    cuts.forEach(c => rows.push([tr('வெட்டியது', 'Cut'), `${c.batch_code} ${nameFor(data.names, c.batch_code)} ${c.product_model || ''}`.trim(), num(c.total_pieces) + ' Pcs']));
    const tail = data.tailor.filter(t => localDate(t.created_at) === date);
    tail.forEach(t => rows.push([tr('தையலுக்குக் கொடுத்தது', 'Given for stitching'), `${t.tailor_name} / ${t.batch_code}`, num(t.pieces) + ' Pcs']));
    const moves = data.trf.filter(t => dateOf(t.transfer_date) === date);
    moves.filter(t => num(t.transferred_pieces) > 0 && !String(t.challan_no).startsWith('OPN')).forEach(t => rows.push([tr('ஷோரூமுக்கு அனுப்பியது', 'Sent to showroom'), `${t.showroom_name} / ${t.model_name} ${t.design_no || ''}`, num(t.transferred_pieces) + ' Pcs']));
    moves.filter(t => num(t.transferred_pieces) < 0).forEach(t => rows.push([t.status === 'Showroom Sale' ? tr('விற்பனை', 'Sales') : String(t.status || 'Return/Damage'), `${t.showroom_name} / ${t.model_name} ${t.design_no || ''}`, Math.abs(num(t.transferred_pieces)) + ' Pcs']));
    const soldPcs = moves.filter(t => t.status === 'Showroom Sale').reduce((a, t) => a + Math.abs(num(t.transferred_pieces)), 0);
    const summary = tr(`வாங்கிய பில்: ${bills.length} | கட்டிங்: ${cuts.length} பேட்ச் (${cuts.reduce((a, c) => a + num(c.total_pieces), 0)} பீஸ்) | தையலுக்கு: ${tail.reduce((a, t) => a + num(t.pieces), 0)} பீஸ் | விற்பனை: ${soldPcs} பீஸ்`, `Bills purchased: ${bills.length} | Cutting: ${cuts.length} batches (${cuts.reduce((a, c) => a + num(c.total_pieces), 0)} Pcs) | To tailors: ${tail.reduce((a, t) => a + num(t.pieces), 0)} Pcs | Sales: ${soldPcs} Pcs`);
    return { rows, summary };
  }, [data, date]);

  // ---------- Search ----------
  const results = useMemo(() => {
    if (!data || q.trim().length < 2) return null;
    const t = q.trim().toLowerCase();
    const has = (...v: any[]) => v.some(x => String(x ?? '').toLowerCase().includes(t));
    const batches = data.cut.filter(c => has(c.batch_code, c.product_model, nameFor(data.names, c.batch_code), ...fabricsOf(c).flatMap((f: any) => [f.design_no, f.color, f.item_name])));
    // a local name search also finds child codes
    const fabric = data.stock.filter(s => num(s.available_meters) > 0 && has(s.item_name, s.design_no, s.color));
    const ready = data.ready.filter(r => num(r.ready_pieces) > 0 && has(r.batch_code, r.model_name, r.design_no, r.color, nameFor(data.names, r.batch_code)));
    return { batches, fabric, ready };
  }, [data, q]);

  const tl = open && data ? timeline(data, open) : null;
  const calcBatch = useCallback((code: string) => { const t = timeline(data as Data, code); return { costPc: t.costPc, price: t.price, margin: t.margin, total: t.total, fabricCost: t.fabricCost, wages: t.wages, damage: t.damage, wipPcs: t.wipPcs, godown: t.godown, inShop: t.inShop, model: String(t.c?.product_model || '') }; }, [data]);

  // ---------- Profit ----------
  const profitRows = useMemo(() => {
    if (!data) return [] as Cell[][];
    return data.cut.slice().reverse().map(c => {
      const t = timeline(data, c.batch_code);
      return [c.batch_code, nameFor(data.names, c.batch_code) || '-', c.product_model || '-', t.total, money(t.fabricCost), money(t.wages), r3(t.costPc), t.price || '-', t.price ? r3(t.margin) : '-', t.price && t.costPc ? `${r3((t.margin / t.price) * 100)}%` : '-'] as Cell[];
    });
  }, [data]);

  // ---------- Supplier ----------
  const suppliers = useMemo(() => {
    if (!data) return [];
    const map = new Map<string, { name: string; bills: any[] }>();
    data.bills.forEach(b => { const k = String(b.supplier_name); const c = map.get(k) || { name: k, bills: [] }; c.bills.push(b); map.set(k, c); });
    return Array.from(map.values()).map(s => {
      const items = data.stock.filter(x => s.bills.some(b => String(b.id) === String(x.bill_id)));
      const value = items.reduce((a, x) => { const base = r2(num(x.total_meters) * num(x.rate_per_meter)); return a + base + r2((base * num(x.gst_percentage)) / 100); }, 0);
      return { ...s, meters: items.reduce((a, x) => a + num(x.total_meters), 0), value, items, last: s.bills.map(b => dateOf(b.bill_date)).sort().pop() || '' };
    }).sort((a, b) => b.value - a.value);
  }, [data]);

  const supDetail = suppliers.find(s => s.name === sup);
  const rateTrend = useMemo(() => {
    if (!supDetail) return [] as Cell[][];
    const byItem = new Map<string, any[]>();
    supDetail.items.forEach((x: any) => { const a = byItem.get(x.item_name) || []; a.push(x); byItem.set(x.item_name, a); });
    return Array.from(byItem.entries()).map(([item, a]) => {
      const sorted = a.slice().sort((x, y) => num(x.id) - num(y.id));
      const f = num(sorted[0].rate_per_meter), l = num(sorted[sorted.length - 1].rate_per_meter);
      return [item, a.reduce((s, x) => s + num(x.total_meters), 0), f, l, f > 0 ? `${r3(((l - f) / f) * 100)}%` : '-'] as Cell[];
    });
  }, [supDetail]);

  // ---------- Labels ----------
  const printLabels = () => {
    if (!data || labelSel.length === 0) return notify(tr('லேபிள் வேண்டிய பேட்ச்சைத் தேர்வு செய்யவும்.', 'Select the batch you need a label for.'), 'err');
    const w = window.open('', '_blank'); if (!w) return;
    const esc = (s: any) => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
    const cards = labelSel.map(code => {
      const c = data.cut.find(x => x.batch_code === code); const f0 = c ? fabricsOf(c)[0] || {} : {};
      return `<div class="l">${code128Svg(code, 50, 2)}<div class="c">${esc(code)}</div><div>${esc(nameFor(data.names, code))}</div><div class="s">${esc(c?.product_model || '')} ${esc(f0.design_no || '')} ${esc(f0.color || '')}</div></div>`;
    }).join('');
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Labels</title><style>body{font-family:Arial,sans-serif;margin:10px}.g{display:flex;flex-wrap:wrap;gap:8px}.l{border:1px dashed #64748b;padding:6px;width:240px;text-align:center;page-break-inside:avoid}.l svg{max-width:100%;height:auto}.c{font-weight:bold;font-size:14px}.s{font-size:11px;color:#334155}</style></head><body><div class="g">${cards}</div><script>window.onload=function(){setTimeout(function(){window.print()},500)}<\/script></body></html>`);
    w.document.close();
  };

  const tabBtn = (k: Tab, label: string) => <button key={k} type="button" onClick={() => setTab(k)} style={{ ...styles.secondaryBtn, background: tab === k ? '#1e293b' : 'transparent', color: tab === k ? 'white' : '#475569' }}>{label}</button>;
  const th = (h: string) => <th key={h} style={styles.thSub}>{h}</th>;

  return (
    <div style={styles.card}>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', borderBottom: '2px solid #e2e8f0', paddingBottom: '10px', marginBottom: '16px' }}>
        {tabBtn('daily', tr('📅 தினசரிச் சுருக்கம்', '📅 Daily Summary'))}{tabBtn('search', tr('🔎 தேடல் & பேட்ச் வரலாறு', '🔎 Search & Batch Timeline'))}{tabBtn('profit', tr('💰 பேட்ச் லாபம்', '💰 Batch Profit'))}{admin && tabBtn('plan', tr('🧭 ஸ்டாக் திட்டம்', '🧭 Stock Plan'))}{admin && tabBtn('growth', tr('📈 வளர்ச்சிப் பகுப்பாய்வு', '📈 Growth Analysis'))}{admin && tabBtn('biz', tr('📑 வணிக அறிக்கைகள்', '📑 Business Reports'))}{admin && tabBtn('owner', tr('☀️ முதலாளிச் சுருக்கம்', '☀️ Owner Brief'))}{admin && tabBtn('quality', tr('🧹 தரவுத் தரம்', '🧹 Data Quality'))}{tabBtn('supplier', tr('🏭 சப்ளையர் கணக்கு', '🏭 Supplier Account'))}
        {tabBtn('alerts', tr(`🚨 எச்சரிக்கை${alerts.reduce((a, x) => a + x.count, 0) ? ` (${alerts.reduce((a, x) => a + x.count, 0)})` : ''}`, `🚨 Alerts${alerts.reduce((a, x) => a + x.count, 0) ? ` (${alerts.reduce((a, x) => a + x.count, 0)})` : ''}`))}{tabBtn('labels', '🏷️ Barcode Label')}{tabBtn('bale', tr('📦 பில் / பேல் கணக்கு', '📦 Bill / Bale account'))}{admin && tabBtn('audit', '🕵️ Audit Log')}
        <button type="button" onClick={load} style={{ ...styles.secondaryBtn, marginLeft: 'auto' }}>{tr(`↻ புதுப்பி`, `↻ Refresh`)}</button>
      </div>
      {error && <div style={{ color: '#b91c1c', marginBottom: '10px' }}>⚠️ {error}</div>}
      {loading && <Loading />}

      {admin && tab === 'plan' && <StockPlanner />}
      {!loading && data && admin && tab === 'growth' && <GrowthAnalysis data={data} calcBatch={calcBatch} />}
      {!loading && data && admin && tab === 'biz' && <BusinessReports data={data} calcBatch={calcBatch} />}
      {!loading && data && admin && tab === 'owner' && <OwnerBrief data={data} />}
      {!loading && data && admin && tab === 'quality' && <DataQuality data={data} calcBatch={calcBatch} />}

      {!loading && data && tab === 'daily' && daily && (
        <div>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '12px' }}>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} style={{ ...styles.input, maxWidth: '180px' }} />
            <ShareBar doc={{ title: `Daily Summary — ${date}`, headers: [tr('வகை', 'Type'), tr('விவரம்', 'Details'), tr('அளவு', 'Quantity')], rows: daily.rows, summary: daily.summary, footer: [daily.summary] }} />
            <button type="button" onClick={() => void openWhatsApp(docToText({ title: `Daily Summary ${date}`, headers: [], rows: daily.rows, summary: daily.summary }))} style={{ ...styles.secondaryBtn }}>{tr(`📲 என் வாட்ஸ்அப்புக்கு`, `📲 To my WhatsApp`)}</button>
          </div>
          <div style={{ background: '#eff6ff', border: '1px solid #93c5fd', borderRadius: '8px', padding: '10px', marginBottom: '10px', fontWeight: 'bold', color: '#1e3a8a' }}>{daily.summary}</div>
          <TableWrap minWidth={520}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('வகை', 'Type'), tr('விவரம்', 'Details'), tr('அளவு', 'Quantity')].map(th)}</tr></thead>
            <tbody>{daily.rows.length === 0 ? <EmptyRow cols={3} text={tr('இந்த நாளுக்குப் பதிவுகள் இல்லை.', 'No records for this day.')} /> : daily.rows.map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>{r.map((c, j) => <td key={j} style={styles.td}>{c}</td>)}</tr>)}</tbody></TableWrap>
        </div>
      )}

      {!loading && data && tab === 'search' && (
        <div>
          <input autoFocus placeholder={tr('🔎 பேட்ச் கோடு / லோக்கல் பெயர் / டிசைன் / நிறம் / மாடல் / பொருள்… (பார்கோடு ஸ்கேனரையும் இங்கே பயன்படுத்தலாம்)', '🔎 Batch Code / Local Name / Design / Color / Model / Item… (a barcode scanner can also be used here)')} value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && results?.batches.length === 1) setOpen(results.batches[0].batch_code); }} style={{ ...styles.input, marginBottom: '12px' }} />
          {!results && <p style={{ color: '#64748b', fontSize: '13px' }}>{tr(`குறைந்தது 2 எழுத்து தட்டவும்.`, `Type at least 2 characters.`)}</p>}
          {results && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <h4 style={{ margin: '0 0 6px 0' }}>{tr(`✂️ பேட்ச் (${results.batches.length}) — கிளிக் செய்தால் முழு பயணம்`, `✂️ Batch (${results.batches.length}) — click for the full journey`)}</h4>
                <TableWrap minWidth={560}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('பேட்ச்', 'Batch'), tr('லோக்கல் பெயர்', 'Local Name'), tr('மாடல்', 'Model'), tr('பீஸ்', 'Pcs'), tr('டிசைன் / நிறம்', 'Design / Color')].map(th)}</tr></thead>
                  <tbody>{results.batches.length === 0 ? <EmptyRow cols={5} text={tr('பொருந்தும் பேட்ச் இல்லை.', 'No matching batch.')} /> : results.batches.slice(0, 60).map(c => (
                    <tr key={c.batch_code} onClick={() => setOpen(c.batch_code)} style={{ cursor: 'pointer', borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ ...styles.td, color: '#2563eb', fontWeight: 'bold' }}>{c.batch_code}</td><td style={{ ...styles.td, fontWeight: 'bold', color: '#6d28d9' }}>{nameFor(data.names, c.batch_code) || '-'}</td><td style={styles.td}>{c.product_model}</td><td style={styles.td}>{num(c.total_pieces)}</td>
                      <td style={styles.td}>{fabricsOf(c).map((f: any) => `${f.design_no || '-'} ${f.color || ''}`.trim()).join(' | ')} <button type="button" aria-label={tr(`துணி இஷ்யூ ${c.batch_code}`, `Fabric Issue ${c.batch_code}`)} onClick={e => { e.stopPropagation(); setFiv(c); }} style={{ ...styles.secondaryBtn, padding: '2px 8px', fontSize: 11, marginLeft: 6 }}>{tr(`👁️ துணி இஷ்யூ`, `👁️ Fabric Issue`)}</button></td>
                    </tr>))}</tbody></TableWrap>
              </div>
              <div>
                <h4 style={{ margin: '0 0 6px 0' }}>{tr(`🧵 துணி கோடவுன் (${results.fabric.length})`, `🧵 Fabric Godown (${results.fabric.length})`)}</h4>
                <TableWrap minWidth={480}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Item', 'Design', 'Color', 'Meters'].map(th)}</tr></thead>
                  <tbody>{results.fabric.length === 0 ? <EmptyRow cols={4} text={tr('இல்லை.', 'None.')} /> : results.fabric.slice(0, 60).map((s, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{s.item_name}</td><td style={styles.td}>{s.design_no}</td><td style={styles.td}>{s.color || '-'}</td><td style={styles.td}>{r3(num(s.available_meters))}</td></tr>)}</tbody></TableWrap>
              </div>
              <div>
                <h4 style={{ margin: '0 0 6px 0' }}>{tr(`👕 கோடவுன் ரெடி (${results.ready.length})`, `👕 Godown Ready (${results.ready.length})`)}</h4>
                <TableWrap minWidth={480}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Batch', 'Local Name', 'Model', 'Design', 'Color', 'Pcs'].map(th)}</tr></thead>
                  <tbody>{results.ready.length === 0 ? <EmptyRow cols={6} text={tr('இல்லை.', 'None.')} /> : results.ready.slice(0, 60).map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{r.batch_code}</td><td style={styles.td}>{nameFor(data.names, r.batch_code) || '-'}</td><td style={styles.td}>{r.model_name}</td><td style={styles.td}>{r.design_no}</td><td style={styles.td}>{r.color}</td><td style={styles.td}>{r.ready_pieces}</td></tr>)}</tbody></TableWrap>
              </div>
            </div>
          )}
        </div>
      )}

      {!loading && data && tab === 'profit' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
            <div style={{ fontSize: '12px', color: '#64748b' }}>{tr(`காஸ்ட் = துணி (தள்ளுபடிக்குப் பின் ரேட் × மீட்டர்) + தையல் கூலி. ஜிஎஸ்டி, டிரிம்ஸ் சேராது. விலை = கட்டிங்கில் போட்ட விற்பனை விலை.`, `Cost = Fabric (rate after discount × meters) + stitching wages. GST and Trims are not included. Price = the Selling Price entered in Cutting.`)}</div>
            <ShareBar doc={{ title: tr('பேட்ச் லாபம்', 'Batch Profit'), headers: [tr('பேட்ச்', 'Batch'), tr('லோக்கல் பெயர்', 'Local Name'), tr('மாடல்', 'Model'), tr('பீஸ்', 'Pcs'), tr('துணி ₹', 'Fabric ₹'), tr('கூலி ₹', 'Wages ₹'), tr('காஸ்ட்/பீஸ்', 'Cost/Pc'), tr('விலை', 'Price'), tr('மார்ஜின்/பீஸ்', 'Margin/Pc'), tr('மார்ஜின் %', 'Margin %')], rows: profitRows }} />
          </div>
          <TableWrap minWidth={900}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Batch', 'Local Name', 'Model', 'Pcs', 'Fabric ₹', 'Wages ₹', 'Cost/Pc', 'Price', 'Margin/Pc', 'Margin %'].map(th)}</tr></thead>
            <tbody>{profitRows.length === 0 ? <EmptyRow cols={10} text={tr('பேட்ச் இல்லை.', 'No batch.')} /> : profitRows.map((r, i) => <tr key={i} onClick={() => setOpen(String(r[0]))} style={{ cursor: 'pointer', borderBottom: '1px solid #e2e8f0', background: typeof r[8] === 'number' && (r[8] as number) < 0 ? '#fef2f2' : 'white' }}>{r.map((c, j) => <td key={j} style={styles.td}>{c}</td>)}</tr>)}</tbody></TableWrap>
        </div>
      )}

      {!loading && data && tab === 'supplier' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
            <h4 style={{ margin: 0 }}>{tr(`🏭 சப்ளையர் வாரியாக வாங்கியது`, `🏭 Purchases by supplier`)}</h4>
            <ShareBar compact doc={{ title: tr('சப்ளையர் கணக்கு', 'Supplier Account'), headers: [tr('சப்ளையர்', 'Supplier'), tr('பில்கள்', 'Bills'), tr('மீட்டர்', 'Meters'), tr('மதிப்பு ₹ (ஜிஎஸ்டி உட்பட)', 'Value ₹ (incl. GST)'), tr('கடைசி பில்', 'Last bill')], rows: suppliers.map(s => [s.name, s.bills.length, r3(s.meters), money(s.value), s.last]) }} />
          </div>
          <TableWrap minWidth={560}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Supplier', 'Bills', 'Meters', tr('மதிப்பு ₹ (ஜிஎஸ்டி உட்பட)', 'Value ₹ (incl. GST)'), tr('கடைசி பில்', 'Last bill')].map(th)}</tr></thead>
            <tbody>{suppliers.length === 0 ? <EmptyRow cols={5} text={tr('பில் இல்லை.', 'No bill.')} /> : suppliers.map(s => <tr key={s.name} onClick={() => setSup(s.name)} style={{ cursor: 'pointer', background: sup === s.name ? '#eff6ff' : 'white', borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold', color: '#2563eb' }}>{s.name}</td><td style={styles.td}>{s.bills.length}</td><td style={styles.td}>{r3(s.meters)}</td><td style={styles.td}>₹ {money(s.value)}</td><td style={styles.td}>{s.last || '-'}</td></tr>)}</tbody></TableWrap>
          {supDetail && (
            <div style={{ marginTop: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '6px' }}>
                <h4 style={{ margin: 0 }}>{tr(`${supDetail.name} — பொருள் ரேட் மாற்றம் (முதல் → கடைசி பில், தள்ளுபடிக்குப் பின்)`, `${supDetail.name} — Item rate change (first → last bill, after discount)`)}</h4>
                <ShareBar compact phone={data.suppliers[supDetail.name.trim().toLowerCase()]?.mobile} doc={{ title: `Supplier Account — ${supDetail.name}`, headers: ['Item', 'Total M', tr('முதல் ரேட்', 'First rate'), tr('கடைசி ரேட்', 'Last rate'), tr('மாற்றம்', 'Change')], rows: rateTrend, footer: [`${supDetail.bills.length} Bill | ₹ ${money(supDetail.value)}`] }} />
              </div>
              <TableWrap minWidth={480}><thead><tr style={{ background: '#e2e8f0' }}>{['Item', 'Total M', tr('முதல் ரேட்', 'First rate'), tr('கடைசி ரேட்', 'Last rate'), tr('மாற்றம்', 'Change')].map(th)}</tr></thead>
                <tbody>{rateTrend.map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>{r.map((c, j) => <td key={j} style={styles.td}>{c}</td>)}</tr>)}</tbody></TableWrap>
            </div>
          )}
        </div>
      )}

      {!loading && tab === 'alerts' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '12px' }}>
          {alerts.length === 0 && <p style={{ color: '#64748b' }}>{tr(`கணக்கிடுகிறது…`, `Calculating…`)}</p>}
          {alerts.map(a => (
            <div key={a.key} onClick={() => setAlertDoc(a)} style={{ ...styles.card, borderTop: `4px solid ${a.color}`, cursor: 'pointer' }}>
              <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 'bold' }}>{a.label}</div>
              <div style={{ fontSize: '28px', fontWeight: 'bold', color: a.count ? a.color : '#16a34a' }}>{a.count}</div>
              <div style={{ fontSize: '11px', color: a.color }}>{a.count ? tr('கிளிக் → விவரம்', 'Click → details') : tr('✅ பிரச்சினை இல்லை', '✅ No problems')}</div>
            </div>
          ))}
        </div>
      )}

      {!loading && data && tab === 'labels' && (
        <div>
          <p style={{ fontSize: '13px', color: '#475569' }}>{tr(`பேட்ச்சைத் தேர்வு செய்து லேபிள் அச்சிடுங்கள் (Code 128 பார்கோடு). பார்கோடு ஸ்கேனரால் ஸ்கேன் செய்தால் அந்த பேட்ச் கோடு "தேடல்" பெட்டியில் விழும்.`, `Select a batch and print the label (Code 128 barcode). When scanned with a barcode scanner, that batch code lands in the "Search" box.`)}</p>
          <div style={{ display: 'flex', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setLabelSel(data.cut.map(c => c.batch_code))} style={styles.secondaryBtn}>{tr(`எல்லாம்`, `All`)}</button>
            <button type="button" onClick={() => setLabelSel([])} style={styles.secondaryBtn}>{tr(`எதுவுமில்லை`, `None`)}</button>
            <button type="button" onClick={printLabels} style={styles.primaryBtn}>{tr(`🏷️ லேபிள் பிரிண்ட் (${labelSel.length})`, `🏷️ Labels Print (${labelSel.length})`)}</button>
          </div>
          <div style={{ maxHeight: '320px', overflow: 'auto', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '8px' }}>
            {data.cut.slice().reverse().map(c => (
              <label key={c.batch_code} style={{ display: 'flex', gap: '8px', padding: '4px 0', fontSize: '13px', cursor: 'pointer' }}>
                <input type="checkbox" checked={labelSel.includes(c.batch_code)} onChange={e => setLabelSel(s => e.target.checked ? [...s, c.batch_code] : s.filter(x => x !== c.batch_code))} />
                <b>{c.batch_code}</b> {tr(`${nameFor(data.names, c.batch_code)} — ${c.product_model} (${num(c.total_pieces)} பீஸ்)`, `${nameFor(data.names, c.batch_code)} — ${c.product_model} (${num(c.total_pieces)} Pcs)`)}
              </label>
            ))}
          </div>
        </div>
      )}

      {!loading && data && tab === 'bale' && (() => {
        const bt = baleQ.trim().toLowerCase();
        const billOf = (id: any) => data.bills.find(b => String(b.id) === String(id));
        const lines = data.stock.map(st => ({ st, b: billOf(st.bill_id) })).filter(({ st, b }) => !bt || `${st.item_name} ${st.design_no} ${st.color} ${b?.bill_no || ''} ${b?.supplier_name || ''} ${sbale[String(st.id)] || ''}`.toLowerCase().includes(bt)).sort((x, y) => String(y.b?.bill_date || '').localeCompare(String(x.b?.bill_date || '')));
        const dirty = Object.keys(baleEdit).filter(k => (baleEdit[k] ?? '').trim() !== (sbale[k] || ''));
        const saveBales = async () => {
          if (dirty.length === 0) return notify(tr('மாற்றம் இல்லை.', 'No changes.'), 'warn');
          setBaleBusy(true);
          try { const entries: Record<string, string> = {}; dirty.forEach(k => { entries[k] = baleEdit[k]; }); setSbale(await saveStockBale(entries)); setBaleEdit({}); notify(tr(`✅ ${dirty.length} வரிக்கு பேல் எண் சேமிக்கப்பட்டது.`, `✅ Bale number saved for ${dirty.length} line(s).`)); }
          catch (e: any) { notify(tr('சேமிக்க முடியவில்லை: ', 'Could not save: ') + errMsg(e), 'err'); } finally { setBaleBusy(false); }
        };
        const withBale = lines.filter(({ st }) => sbale[String(st.id)]).length;
        const byBale: Record<string, number> = {};
        lines.forEach(({ st, b }) => { const k = sbale[String(st.id)] || b?.bale_no || ''; if (k) byBale[k] = (byBale[k] || 0) + num(st.available_meters); });
        return (
          <div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
              <h4 style={{ margin: 0 }}>{tr(`📦 பில் / பேல் கணக்கு`, `📦 Bill / Bale account`)}</h4>
              <span style={{ fontSize: 12, color: '#64748b' }}>{tr(`${lines.length} துணி வரி • பேல் பதிந்தவை ${withBale}`, `${lines.length} fabric lines • with Bale recorded ${withBale}`)}</span>
              <input aria-label={tr('பேல் தேடல்', 'Bale Search')} placeholder={tr('🔍 பில் / சப்ளையர் / பொருள் / டிசைன் / பேல்', '🔍 Bill / Supplier / Item / Design / Bale')} value={baleQ} onChange={e => setBaleQ(e.target.value)} style={{ ...styles.input, maxWidth: 280 }} />
              <button type="button" disabled={baleBusy || dirty.length === 0} onClick={saveBales} style={{ ...styles.successBtn, marginLeft: 'auto' }}>{baleBusy ? 'Saving...' : tr(`💾 சேமி (${dirty.length})`, `💾 Save (${dirty.length})`)}</button>
            </div>
            <div style={{ fontSize: 11, color: '#64748b', marginBottom: 8 }}>{tr(`ஒவ்வொரு துணி வரியும் எந்த பேலில் இருந்து வந்தது என்று இங்கே பதியலாம்; துணி இஷ்யூ வியூவில் பில் / பேல் தெரியும். (டேட்டாபேஸ் மாறாது.)`, `Record here which Bale each fabric line came from; the Bill / Bale shows in Fabric Issue View. (The database is not changed.)`)}</div>
            {Object.keys(byBale).length > 0 && <div style={{ fontSize: 12, marginBottom: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}>{Object.entries(byBale).sort((a, b) => a[0].localeCompare(b[0])).slice(0, 40).map(([k, m]) => <span key={k} style={{ background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: 12, padding: '2px 10px' }}>{tr(`பேல் ${k}:`, `Bale ${k}:`)} <b>{r3(m)} M</b> {tr(`இருப்பு`, `Stock`)}</span>)}</div>}
            <TableWrap minWidth={820}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('தேதி', 'Date'), 'Supplier', 'Bill No', 'Item', 'Design', 'Color', tr('இருப்பு மீ', 'Stock M'), 'Bale No'].map(th)}</tr></thead>
              <tbody>{lines.length === 0 ? <EmptyRow cols={8} text={tr('துணி வரிகள் இல்லை.', 'No fabric lines.')} /> : lines.slice(0, 300).map(({ st, b }) => { const k = String(st.id); return (
                <tr key={k} style={{ borderBottom: '1px solid #e2e8f0', background: baleEdit[k] !== undefined && baleEdit[k].trim() !== (sbale[k] || '') ? '#fffbeb' : 'white' }}>
                  <td style={styles.td}>{dateOf(b?.bill_date) || '-'}</td><td style={styles.td}>{b?.supplier_name || '-'}</td><td style={styles.td}>{b?.bill_no || '-'}</td><td style={styles.td}>{st.item_name}</td><td style={styles.td}>{st.design_no}</td><td style={styles.td}>{st.color || '-'}</td><td style={styles.td}>{r3(num(st.available_meters))}</td>
                  <td style={styles.td}><input aria-label={tr(`பேல் ${st.item_name} ${st.design_no}`, `Bale ${st.item_name} ${st.design_no}`)} value={baleEdit[k] ?? sbale[k] ?? ''} placeholder={b?.bale_no || ''} onChange={e => setBaleEdit(p => ({ ...p, [k]: e.target.value }))} style={{ ...styles.tblInput, width: 120 }} /></td>
                </tr>); })}</tbody></TableWrap>
            {lines.length > 300 && <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>{tr(`முதல் 300 வரிகள் மட்டும் — தேடலைப் பயன்படுத்தவும்.`, `First 300 rows only — use search.`)}</div>}
          </div>
        );
      })()}

      {tab === 'audit' && admin && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
            <h4 style={{ margin: 0 }}>{tr(`🕵️ யார், எப்போது, என்ன செய்தார்`, `🕵️ Who did what, and when`)}</h4>
            <ShareBar doc={{ title: tr('தணிக்கைப் பதிவு', 'Audit Log'), headers: [tr('நேரம்', 'Time'), tr('யார்', 'Who'), tr('பங்கு', 'Role'), tr('செயல்', 'Action')], rows: audit.map(a => [new Date(a.ts).toLocaleString('en-IN'), a.who, a.role, a.text]) }} />
          </div>
          <TableWrap minWidth={600}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('நேரம்', 'Time'), tr('யார்', 'Who'), tr('பங்கு', 'Role'), tr('செயல்', 'Action')].map(th)}</tr></thead>
            <tbody>{audit.length === 0 ? <EmptyRow cols={4} text={tr('பதிவுகள் இல்லை.', 'No records.')} /> : audit.slice(0, 200).map(a => <tr key={a.id} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{new Date(a.ts).toLocaleString('en-IN')}</td><td style={styles.td}>{a.who}</td><td style={styles.td}>{a.role}</td><td style={styles.td}>{a.text}</td></tr>)}</tbody></TableWrap>
        </div>
      )}

      {alertDoc && <DetailModal {...alertDoc.doc} onClose={() => setAlertDoc(null)} />}
      {fiv && <FabricIssueView cut={fiv} onClose={() => setFiv(null)} />}

      {open && tl && tl.c && data && (
        <DetailModal
          title={tr(`பேட்ச் பயணம் — ${open}${nameFor(data.names, open) ? ' (' + nameFor(data.names, open) + ')' : ''}`, `Batch journey — ${open}${nameFor(data.names, open) ? ' (' + nameFor(data.names, open) + ')' : ''}`)}
          subtitle={`${tl.c.product_model || ''} • Cut ${tl.total} Pcs • ${localDate(tl.c.created_at)}`}
          headers={[tr('படி', 'Read'), tr('விவரம்', 'Details'), tr('அளவு', 'Quantity')]}
          rows={[
            ...tl.purchase.map(p => [tr('1. வாங்கியது', '1. Purchased'), `${p[0]} ${p[1]} ${p[2]} — ${p[3]} / Bill ${p[4]} (${p[5]}) @ ${p[7]}`, p[6]] as Cell[]),
            ['2. Cutting', `${tl.c.product_model} — Sizes: ${(Array.isArray(tl.c.size_pieces_json) ? tl.c.size_pieces_json : []).map((s: any) => `${s.size}:${s.pieces}`).join(', ') || '-'}${num(tl.c.end_bit_meters) > 0 ? ` • End Bit ${r3(num(tl.c.end_bit_meters))} M` : ''}`, `${tl.total} Pcs`],
            ...tl.tail.map(t => [tr('3. தையல்', '3. Stitching'), `${t.tailor_name} — ${t.status} @ ₹${t.rate_per_pc}`, `${num(t.pieces)} Pcs`] as Cell[]),
            ...tl.wip.filter(w => w.current_status !== 'Ready Stock').map(w => ['4. Production', `${w.batch_code} — ${w.current_status}`, `${num(w.total_pieces)} Pcs`] as Cell[]),
            ...tl.ready.map(r => ['5. Godown Ready', `${r.batch_code} ${r.model_name} ${r.design_no || ''} ${r.color || ''}`, `${num(r.ready_pieces)} Pcs`] as Cell[]),
            ...tl.trf.map(t => [num(t.transferred_pieces) < 0 ? tr('7. விற்பனை / திரும்பல்', '7. Sales / Return') : '6. Showroom', `${t.showroom_name} (${t.challan_no}) ${t.status || ''}`, `${num(t.transferred_pieces)} Pcs`] as Cell[]),
            ...(tl.damage > 0 ? [['Damage', 'Damage / Seconds', `${tl.damage} Pcs`] as Cell[]] : [])
          ]}
          footer={[
            `Fabric ₹${money(tl.fabricCost)} + கூலி ₹${money(tl.wages)} = Cost/Pc ₹${r3(tl.costPc)}${tl.price ? ` | Price ₹${tl.price} | Margin/Pc ₹${r3(tl.margin)}` : tr(' | (விற்பனை விலை போடவில்லை)', ' | (Selling Price not set)')}`,
            tr(`இப்போது: புரொடக்ஷன் ${tl.wipPcs} • கோடவுன் ${tl.godown} • ஷோரூமுக்கு அனுப்பியது ${tl.inShop} • விற்றது/திரும்பியது ${Math.abs(tl.sold)} • டேமேஜ் ${tl.damage}`, `Now: Production ${tl.wipPcs} • Godown ${tl.godown} • Sent to showroom ${tl.inShop} • Sold/returned ${Math.abs(tl.sold)} • Damage ${tl.damage}`)
          ]}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
