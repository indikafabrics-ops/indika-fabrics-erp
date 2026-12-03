import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchAll, errMsg } from '../lib/supabase';
import { baseBatchCode, money, num, r2, r3, todayStr } from '../lib/helpers';
import { loadBatchNames, nameFor } from '../lib/batchNames';
import { loadDesignMaster, designLookup, loadSupplierMaster } from '../lib/masterStore';
import { loadAlerts, type AlertCard } from '../lib/alerts';
import { loadAudit, logAction, type AuditEntry } from '../lib/audit';
import { loadStockBale, saveStockBale } from '../lib/stockBale';
import { code128Svg } from '../lib/code128';
import { docToText, openWhatsApp, type Cell } from '../lib/share';
import ShareBar from '../components/ShareBar';
import DetailModal from '../components/DetailModal';
import { Loading, TableWrap, EmptyRow, notify, styles } from '../components/ui';
import type { MenuKey } from '../lib/constants';

type Tab = 'daily' | 'search' | 'profit' | 'bale' | 'supplier' | 'alerts' | 'labels' | 'audit';

interface Data {
  bills: any[]; stock: any[]; cut: any[]; wip: any[]; ready: any[]; trf: any[]; tailor: any[]; exc: any[];
  names: Record<string, string>; price: (model: string, design: string) => number; suppliers: Record<string, any>;
  sbale: Record<string, string>; // fabric stock id → Bale No
}

const dateOf = (v: any) => String(v || '').slice(0, 10);

async function loadAll(): Promise<Data> {
  const safe = <T,>(p: Promise<T>, d: T) => p.catch(() => d);
  const [bills, stock, cut, wip, ready, trf, tailor, exc, names, dm, suppliers, sbale] = await Promise.all([
    fetchAll('pommys_grn_bills', '*'), fetchAll('pommys_fabric_stock', '*'), fetchAll('pommys_cutting_batches', '*', undefined, 'batch_code'),
    fetchAll('pommys_production_wip', '*'), fetchAll('pommys_ready_stock', '*'), fetchAll('pommys_showroom_transfers', '*'),
    safe(fetchAll('pommys_tailor_ledger', '*'), [] as any[]), fetchAll('pommys_exceptions_stock', '*'),
    safe(loadBatchNames(), {} as Record<string, string>), safe(loadDesignMaster(), {} as any), safe(loadSupplierMaster(), {} as any), safe(loadStockBale(), {} as Record<string, string>)
  ]);
  const look = designLookup(dm);
  return { bills, stock, cut, wip, ready, trf, tailor, exc, names, suppliers, sbale, price: (m, d) => look(m, d)?.price || 0 };
}

const fabricsOf = (c: any): any[] => (Array.isArray(c.selected_fabrics_json) ? c.selected_fabrics_json : []);

/** everything that happened to one cutting batch, purchase → showroom, plus cost */
type Basis = 'actual' | 'fixed' | 'both';
/** End Bit is valued at a share of the fabric rate (default 50 %) and credited against the fabric cost */
function timeline(d: Data, code: string, endPct = 50, basis: Basis = 'actual') {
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
  const wages = r2(tail.reduce((a, t) => a + r2(num(t.pieces) * num(t.rate_per_pc)), 0));
  const first = fabrics[0] || {};
  const price = d.price(c?.product_model, first.design_no || '-');
  // ---- End Bit credit, Actual and Fixed consumption
  const issuedM = fabrics.reduce((a: number, f: any) => a + num(f.issueMeters), 0);
  const avgRate = issuedM > 0 ? fabricCost / issuedM : 0;
  const endBitM = num(c?.end_bit_meters);
  const endBitValue = endBitM * avgRate * (Math.max(0, endPct) / 100);
  const netFabric = fabricCost - endBitValue; // Actual: what was really issued, less the End Bit that stays in stock
  const sizes: any[] = Array.isArray(c?.size_pieces_json) ? c.size_pieces_json : [];
  const cutSizes = sizes.filter(z => num(z.pieces) > 0);
  const hasFixed = cutSizes.length > 0 && cutSizes.every(z => num(z.consumption) > 0);
  const fixedM = hasFixed ? cutSizes.reduce((a, z) => a + num(z.pieces) * num(z.consumption), 0) : 0;
  const fixedFabric = hasFixed ? fixedM * avgRate : 0; // Fixed: the standard meters per piece × rate
  const wasteM = hasFixed ? issuedM - endBitM - fixedM : 0; // meters neither in pieces (standard) nor in End Bit
  const wasteValue = wasteM * avgRate;
  const costActual = total > 0 ? (netFabric + wages) / total : 0;
  const costFixed = total > 0 && hasFixed ? (fixedFabric + wages) / total : 0;
  const costPc = basis === 'fixed' && hasFixed ? costFixed : costActual;
  const marginOf = (cost: number) => (price > 0 && cost > 0 ? price - cost : 0);
  return { c, purchase, wip, ready, trf, tail, total, wipPcs, godown, inShop, sold, damage, fabricCost, wages, costPc, price, margin: marginOf(costPc),
    issuedM, endBitM, endBitValue, netFabric, hasFixed, fixedM, fixedFabric, wasteM, wasteValue, costActual, costFixed, marginActual: marginOf(costActual), marginFixed: marginOf(costFixed) };
}

export default function AnalysisModule({ user, onNavigate }: { user: any; onNavigate?: (k: MenuKey) => void }) {
  const admin = String(user?.role || '').toUpperCase() === 'ADMIN';
  const [tab, setTab] = useState<Tab>('daily');
  const [endPct, setEndPct] = useState('50'); // End Bit value as % of fabric rate
  const [basis, setBasis] = useState<Basis>('actual');
  const pct = Math.min(100, Math.max(0, num(endPct)));
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [alerts, setAlerts] = useState<AlertCard[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [date, setDate] = useState(todayStr());
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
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
    bills.forEach(b => rows.push(['வாங்கியது', `${b.supplier_name} / Bill ${b.bill_no}`, data.stock.filter(s => String(s.bill_id) === String(b.id)).reduce((a, s) => a + num(s.total_meters), 0) + ' M']));
    const cuts = data.cut.filter(c => dateOf(c.created_at) === date);
    cuts.forEach(c => rows.push(['வெட்டியது', `${c.batch_code} ${nameFor(data.names, c.batch_code)} ${c.product_model || ''}`.trim(), num(c.total_pieces) + ' Pcs']));
    const tail = data.tailor.filter(t => dateOf(t.created_at) === date);
    tail.forEach(t => rows.push(['தையலுக்குக் கொடுத்தது', `${t.tailor_name} / ${t.batch_code}`, num(t.pieces) + ' Pcs']));
    const moves = data.trf.filter(t => dateOf(t.transfer_date) === date);
    moves.filter(t => num(t.transferred_pieces) > 0 && !String(t.challan_no).startsWith('OPN')).forEach(t => rows.push(['Showroom-க்கு அனுப்பியது', `${t.showroom_name} / ${t.model_name} ${t.design_no || ''}`, num(t.transferred_pieces) + ' Pcs']));
    moves.filter(t => num(t.transferred_pieces) < 0).forEach(t => rows.push([t.status === 'Showroom Sale' ? 'விற்பனை' : String(t.status || 'Return/Damage'), `${t.showroom_name} / ${t.model_name} ${t.design_no || ''}`, Math.abs(num(t.transferred_pieces)) + ' Pcs']));
    const soldPcs = moves.filter(t => t.status === 'Showroom Sale').reduce((a, t) => a + Math.abs(num(t.transferred_pieces)), 0);
    const summary = `வாங்கிய Bill: ${bills.length} | Cutting: ${cuts.length} Batch (${cuts.reduce((a, c) => a + num(c.total_pieces), 0)} Pcs) | தையலுக்கு: ${tail.reduce((a, t) => a + num(t.pieces), 0)} Pcs | விற்பனை: ${soldPcs} Pcs`;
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

  const tl = open && data ? timeline(data, open, pct, basis) : null;

  // ---------- Profit ----------
  const profitHeaders = useMemo(() => ['Batch', 'Local Name', 'Model', 'Pcs', 'Fabric M', 'End Bit M', `End Bit ₹ (${pct}%)`, 'Fabric ₹ (நிகர)', ...(basis === 'actual' ? [] : ['Fixed M', 'Fixed Fabric ₹']), 'Wages ₹',
    ...(basis === 'both' ? ['Cost/Pc Actual', 'Cost/Pc Fixed'] : ['Cost/Pc']), 'Price',
    ...(basis === 'both' ? ['Margin/Pc Actual', 'Margin/Pc Fixed', 'வீணான M', 'வீணான ₹'] : ['Margin/Pc', 'Margin %']), 'Profit ₹'], [pct, basis]);
  const profitRows = useMemo(() => {
    if (!data) return [] as Cell[][];
    const dash = (v: any) => (v ? v : '-');
    const rows = data.cut.slice().reverse().map(c => {
      const t = timeline(data, c.batch_code, pct, basis);
      const mg = basis === 'fixed' ? t.marginFixed : t.marginActual;
      const profit = t.price && mg ? money(mg * t.total) : '-';
      return [c.batch_code, nameFor(data.names, c.batch_code) || '-', c.product_model || '-', t.total, r3(t.issuedM), r3(t.endBitM), money(t.endBitValue), money(basis === 'fixed' && t.hasFixed ? t.fixedFabric : t.netFabric),
        ...(basis === 'actual' ? [] : [t.hasFixed ? r3(t.fixedM) : '-', t.hasFixed ? money(t.fixedFabric) : '-']), money(t.wages),
        ...(basis === 'both' ? [r3(t.costActual), t.hasFixed ? r3(t.costFixed) : '-'] : [r3(t.costPc)]), t.price || '-',
        ...(basis === 'both' ? [t.price ? r3(t.marginActual) : '-', t.price && t.hasFixed ? r3(t.marginFixed) : '-', t.hasFixed ? r3(t.wasteM) : '-', t.hasFixed ? money(t.wasteValue) : '-']
          : [t.price ? r3(t.margin) : '-', t.price && t.costPc ? `${r3((t.margin / t.price) * 100)}%` : '-']), profit] as Cell[];
    });
    void dash;
    return rows;
  }, [data, pct, basis]);

  // ---------- Bill / Bale account (purchase bill → what happened to its fabric) ----------
  const [baleOpen, setBaleOpen] = useState<string | null>(null);
  const [baleMode, setBaleMode] = useState<'bill' | 'bale'>('bill');
  const [assign, setAssign] = useState<Record<string, string>>({});
  const baleAcc = useMemo(() => {
    if (!data) return [] as any[];
    const cache = new Map<string, ReturnType<typeof timeline>>();
    const tlOf = (code: string) => { let t = cache.get(code); if (!t) { t = timeline(data, code, pct, basis); cache.set(code, t); } return t; };
    // one line per Purchase Bill, or (Bale வாரி) one line per Bale of each bill
    const groups: { id: string; b: any; bale: string; items: any[] }[] = [];
    data.bills.slice().reverse().forEach(b => {
      const all = data.stock.filter(x => String(x.bill_id) === String(b.id));
      if (baleMode === 'bill') { groups.push({ id: String(b.id), b, bale: String(b.bale_no || ''), items: all }); return; }
      const by = new Map<string, any[]>();
      all.forEach(x => { const k = data.sbale[String(x.id)] || ''; by.set(k, [...(by.get(k) || []), x]); });
      Array.from(by.entries()).sort((p, q) => p[0].localeCompare(q[0], undefined, { numeric: true })).forEach(([k, items]) => groups.push({ id: `${b.id}|${k}`, b, bale: k, items }));
    });
    return groups.map(g => {
      const { b, items } = g;
      const ids = new Set(items.map(x => String(x.id)));
      const a = { purchM: 0, purchV: 0, balM: 0, issuedM: 0, pcs: 0, endM: 0, endV: 0, wages: 0, profit: 0, hasProfit: false };
      items.forEach(x => { a.purchM += num(x.total_meters); a.purchV += num(x.total_meters) * num(x.rate_per_meter); a.balM += num(x.available_meters); });
      const used: { code: string; name: string; model: string; m: number; pcs: number; endM: number }[] = [];
      data.cut.forEach(c => {
        const m = fabricsOf(c).filter((f: any) => ids.has(String(f.stockId))).reduce((x: number, f: any) => x + num(f.issueMeters), 0);
        if (m <= 0) return;
        const t = tlOf(c.batch_code); const frac = t.issuedM > 0 ? m / t.issuedM : 0; // a batch may use several bills: its pieces / End Bit / wages are shared by meters
        a.issuedM += m; a.pcs += t.total * frac; a.endM += t.endBitM * frac; a.endV += t.endBitValue * frac; a.wages += t.wages * frac;
        const mg = basis === 'fixed' ? t.marginFixed : t.marginActual;
        if (t.price && mg) { a.profit += mg * t.total * frac; a.hasProfit = true; }
        used.push({ code: c.batch_code, name: nameFor(data.names, c.batch_code) || '-', model: String(c.product_model || '-'), m, pcs: t.total * frac, endM: t.endBitM * frac });
      });
      return { id: g.id, b, bale: g.bale, items, used, ...a };
    });
  }, [data, pct, basis, baleMode]);
  const baleHeaders = ['Bill No', 'Date', 'Supplier', 'Bale No(s)', 'Bales', 'வாங்கிய M', 'வாங்கிய ₹', 'Issue ஆன M', 'மீதம் M', 'வெட்டிய Pcs', 'End Bit M', `End Bit ₹ (${pct}%)`, 'கூலி ₹', 'Profit ₹'];
  const baleRows = useMemo(() => baleAcc.map(x => [x.b.bill_no, dateOf(x.b.bill_date), x.b.supplier_name || '-', (baleMode === 'bale' ? x.bale || '(குறிக்கவில்லை)' : x.bale || '-'), baleMode === 'bale' ? '-' : x.b.no_of_bales || '-', r3(x.purchM), money(x.purchV), r3(x.issuedM), r3(x.balM), r3(x.pcs), r3(x.endM), money(x.endV), money(x.wages), x.hasProfit ? money(x.profit) : '-'] as Cell[]), [baleAcc, pct, baleMode]);
  const baleSel = baleAcc.find(x => x.id === baleOpen) || null;
  const baleDoc = (x: any) => ({
    title: baleMode === 'bale' ? `Bale ${x.bale || '(குறிக்கவில்லை)'} — Bill ${x.b.bill_no}` : `Bale கணக்கு — Bill ${x.b.bill_no}`,
    subtitle: `${x.b.supplier_name || ''} • ${dateOf(x.b.bill_date)} • Bale: ${baleMode === 'bale' ? x.bale || '(குறிக்கவில்லை)' : x.b.bale_no || '-'}${baleMode === 'bill' && x.b.no_of_bales ? ` (${x.b.no_of_bales})` : ''}`,
    headers: ['Item', 'Design', 'Color', 'வாங்கிய M', 'Rate ₹', 'Issue ஆன M', 'மீதம் M', 'Value ₹'],
    rows: x.items.map((i: any) => { const iss = data ? data.cut.reduce((a: number, c: any) => a + fabricsOf(c).filter((f: any) => String(f.stockId) === String(i.id)).reduce((y: number, f: any) => y + num(f.issueMeters), 0), 0) : 0; return [i.item_name || '-', i.design_no || '-', i.color || '-', r3(num(i.total_meters)), num(i.rate_per_meter), r3(iss), r3(num(i.available_meters)), money(num(i.total_meters) * num(i.rate_per_meter))] as Cell[]; }),
    footer: [
      `மொத்தம்: வாங்கிய ${r3(x.purchM)} M = ₹${money(x.purchV)} • Issue ஆனது ${r3(x.issuedM)} M • மீதம் ${r3(x.balM)} M`,
      ...(x.used.length ? ['இந்த Bill துணி போன Batch-கள்:', ...x.used.map((u: any) => `  ${u.code}${u.name !== '-' ? ' (' + u.name + ')' : ''} ${u.model}: ${r3(u.m)} M → ${r3(u.pcs)} Pcs, End Bit ${r3(u.endM)} M`)] : ['இந்த Bill துணி இன்னும் Cutting-க்கு Issue ஆகவில்லை.']),
      `வெட்டிய Pcs ${r3(x.pcs)} • End Bit ${r3(x.endM)} M (₹${money(x.endV)} @ ${pct}%) • கூலி ₹${money(x.wages)}${x.hasProfit ? ` • Profit ₹${money(x.profit)} (${basis === 'fixed' ? 'Fixed' : 'Actual'} Consumption)` : ' • Profit: Selling Price / Cost இல்லை'}`
    ]
  });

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
    if (!data || labelSel.length === 0) return notify('Label வேண்டிய Batch-ஐத் தேர்வு செய்யவும்.', 'err');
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
        {tabBtn('daily', '📅 Daily Summary')}{tabBtn('search', '🔎 Search & Batch Timeline')}{tabBtn('profit', '💰 Batch Profit')}{tabBtn('bale', '📦 Bill / Bale கணக்கு')}{tabBtn('supplier', '🏭 Supplier Account')}
        {tabBtn('alerts', `🚨 எச்சரிக்கை${alerts.reduce((a, x) => a + x.count, 0) ? ` (${alerts.reduce((a, x) => a + x.count, 0)})` : ''}`)}{tabBtn('labels', '🏷️ Barcode Label')}{admin && tabBtn('audit', '🕵️ Audit Log')}
        <button type="button" onClick={load} style={{ ...styles.secondaryBtn, marginLeft: 'auto' }}>↻ Refresh</button>
      </div>
      {error && <div style={{ color: '#b91c1c', marginBottom: '10px' }}>⚠️ {error}</div>}
      {loading && <Loading />}

      {!loading && data && tab === 'daily' && daily && (
        <div>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '12px' }}>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} style={{ ...styles.input, maxWidth: '180px' }} />
            <ShareBar doc={{ title: `Daily Summary — ${date}`, headers: ['வகை', 'விவரம்', 'அளவு'], rows: daily.rows, summary: daily.summary, footer: [daily.summary] }} />
            <button type="button" onClick={() => void openWhatsApp(docToText({ title: `Daily Summary ${date}`, headers: [], rows: daily.rows, summary: daily.summary }))} style={{ ...styles.secondaryBtn }}>📲 என் WhatsApp-க்கு</button>
          </div>
          <div style={{ background: '#eff6ff', border: '1px solid #93c5fd', borderRadius: '8px', padding: '10px', marginBottom: '10px', fontWeight: 'bold', color: '#1e3a8a' }}>{daily.summary}</div>
          <TableWrap minWidth={520}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{['வகை', 'விவரம்', 'அளவு'].map(th)}</tr></thead>
            <tbody>{daily.rows.length === 0 ? <EmptyRow cols={3} text="இந்த நாளுக்குப் பதிவுகள் இல்லை." /> : daily.rows.map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>{r.map((c, j) => <td key={j} style={styles.td}>{c}</td>)}</tr>)}</tbody></TableWrap>
        </div>
      )}

      {!loading && data && tab === 'search' && (
        <div>
          <input autoFocus placeholder="🔎 Batch Code / Local Name / Design / Color / Model / Item… (Barcode Scanner-ஐயும் இங்கே பயன்படுத்தலாம்)" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && results?.batches.length === 1) setOpen(results.batches[0].batch_code); }} style={{ ...styles.input, marginBottom: '12px' }} />
          {!results && <p style={{ color: '#64748b', fontSize: '13px' }}>குறைந்தது 2 எழுத்து தட்டவும்.</p>}
          {results && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <h4 style={{ margin: '0 0 6px 0' }}>✂️ Batch ({results.batches.length}) — Click செய்தால் முழு பயணம்</h4>
                <TableWrap minWidth={560}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Batch', 'Local Name', 'Model', 'Pcs', 'Design / Color'].map(th)}</tr></thead>
                  <tbody>{results.batches.length === 0 ? <EmptyRow cols={5} text="பொருந்தும் Batch இல்லை." /> : results.batches.slice(0, 60).map(c => (
                    <tr key={c.batch_code} onClick={() => setOpen(c.batch_code)} style={{ cursor: 'pointer', borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ ...styles.td, color: '#2563eb', fontWeight: 'bold' }}>{c.batch_code}</td><td style={{ ...styles.td, fontWeight: 'bold', color: '#6d28d9' }}>{nameFor(data.names, c.batch_code) || '-'}</td><td style={styles.td}>{c.product_model}</td><td style={styles.td}>{num(c.total_pieces)}</td>
                      <td style={styles.td}>{fabricsOf(c).map((f: any) => `${f.design_no || '-'} ${f.color || ''}`.trim()).join(' | ')}</td>
                    </tr>))}</tbody></TableWrap>
              </div>
              <div>
                <h4 style={{ margin: '0 0 6px 0' }}>🧵 Fabric Godown ({results.fabric.length})</h4>
                <TableWrap minWidth={480}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Item', 'Design', 'Color', 'Meters'].map(th)}</tr></thead>
                  <tbody>{results.fabric.length === 0 ? <EmptyRow cols={4} text="இல்லை." /> : results.fabric.slice(0, 60).map((s, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{s.item_name}</td><td style={styles.td}>{s.design_no}</td><td style={styles.td}>{s.color || '-'}</td><td style={styles.td}>{r3(num(s.available_meters))}</td></tr>)}</tbody></TableWrap>
              </div>
              <div>
                <h4 style={{ margin: '0 0 6px 0' }}>👕 Godown Ready ({results.ready.length})</h4>
                <TableWrap minWidth={480}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Batch', 'Local Name', 'Model', 'Design', 'Color', 'Pcs'].map(th)}</tr></thead>
                  <tbody>{results.ready.length === 0 ? <EmptyRow cols={6} text="இல்லை." /> : results.ready.slice(0, 60).map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{r.batch_code}</td><td style={styles.td}>{nameFor(data.names, r.batch_code) || '-'}</td><td style={styles.td}>{r.model_name}</td><td style={styles.td}>{r.design_no}</td><td style={styles.td}>{r.color}</td><td style={styles.td}>{r.ready_pieces}</td></tr>)}</tbody></TableWrap>
              </div>
            </div>
          )}
        </div>
      )}

      {!loading && data && tab === 'profit' && (
        <div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 12px', marginBottom: 8 }}>
            <b style={{ fontSize: 13 }}>Consumption கணக்கு:</b>
            {([['actual', 'Actual (உண்மையில் Issue − End Bit)'], ['fixed', 'Fixed (Avg Mtr/Pc × Pcs)'], ['both', 'Both (இரண்டும்)']] as [Basis, string][]).map(([k, t]) => (
              <button key={k} type="button" aria-label={`Profit basis ${k}`} onClick={() => setBasis(k)} style={{ ...styles.secondaryBtn, padding: '5px 12px', fontSize: 12, background: basis === k ? '#1e293b' : 'white', color: basis === k ? 'white' : '#334155' }}>{t}</button>))}
            <label style={{ fontSize: 13, fontWeight: 'bold', marginLeft: 'auto' }}>End Bit மதிப்பு % (Fabric Rate-ல்): <input aria-label="End Bit percent" type="number" min={0} max={100} value={endPct} onChange={e => setEndPct(e.target.value)} style={{ ...styles.tblInput, width: 64 }} /></label>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
            <div style={{ fontSize: '12px', color: '#64748b' }}>நிகர Fabric = (Issue Meter × Rate) − (End Bit M × Rate × {pct}%). Rate = Discount-க்குப் பின். GST, Trims சேராது. Fixed = Cutting-ல் போட்ட Avg Mtr/Pc இருந்தால் மட்டும். Price = Selling Price.</div>
            <ShareBar doc={{ title: `Batch Profit (${basis === 'actual' ? 'Actual' : basis === 'fixed' ? 'Fixed' : 'Actual & Fixed'} Consumption, End Bit ${pct}%)`, headers: profitHeaders, rows: profitRows }} />
          </div>
          <TableWrap minWidth={1000}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{profitHeaders.map(th)}</tr></thead>
            <tbody>{profitRows.length === 0 ? <EmptyRow cols={profitHeaders.length} text="Batch இல்லை." /> : profitRows.map((r, i) => { const mi = profitHeaders.indexOf(basis === 'both' ? 'Margin/Pc Actual' : 'Margin/Pc'); return <tr key={i} onClick={() => setOpen(String(r[0]))} style={{ cursor: 'pointer', borderBottom: '1px solid #e2e8f0', background: typeof r[mi] === 'number' && (r[mi] as number) < 0 ? '#fef2f2' : 'white' }}>{r.map((c, j) => <td key={j} style={styles.td}>{c}</td>)}</tr>; })}</tbody></TableWrap>
        </div>
      )}

      {!loading && data && tab === 'bale' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <div style={{ fontSize: 12, color: '#64748b', maxWidth: 640 }}>ஒவ்வொரு Purchase Bill / Bale-ன் துணி: வாங்கியது → Issue ஆனது → மீதம் → வெட்டிய Pcs → End Bit ({pct}% மதிப்பு) → Profit. Row-ஐ Click செய்தால் விவரம் + Print. (End Bit %, Fixed / Actual — 💰 Batch Profit tab-ல் மாற்றலாம்; இங்கும் அதே பயன்படும்.)</div>
            <ShareBar doc={{ title: baleMode === 'bale' ? 'Bale வாரிக் கணக்கு' : 'Bill / Bale கணக்கு', headers: baleHeaders, rows: baleRows }} />
          </div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {([['bill', '🧾 Bill வாரி'], ['bale', '📦 Bale வாரி']] as ['bill' | 'bale', string][]).map(([k, t]) => (
              <button key={k} type="button" aria-label={`Bale view ${k}`} onClick={() => { setBaleMode(k); setBaleOpen(null); }} style={{ ...styles.secondaryBtn, padding: '5px 12px', fontSize: 12, background: baleMode === k ? '#1e293b' : 'white', color: baleMode === k ? 'white' : '#334155' }}>{t}</button>))}
            {baleMode === 'bale' && <span style={{ fontSize: 12, color: '#64748b' }}>Bale எண் குறிக்காத Fabric வரிகள் "(குறிக்கவில்லை)" என வரும் — Row-ஐ Click செய்து எண் ஒதுக்கலாம்.</span>}
          </div>
          <TableWrap minWidth={1100}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{baleHeaders.map(th)}</tr></thead>
            <tbody>{baleRows.length === 0 ? <EmptyRow cols={baleHeaders.length} text="Purchase Bill இல்லை." /> : baleRows.map((r, i) => (
              <tr key={i} aria-label={`Bale row ${r[0]}`} onClick={() => { setBaleOpen(baleAcc[i].id); setAssign({}); }} style={{ cursor: 'pointer', borderBottom: '1px solid #e2e8f0', background: baleAcc[i].id === baleOpen ? '#e0f2fe' : 'white' }}>{r.map((c, j) => <td key={j} style={styles.td}>{c}</td>)}</tr>))}</tbody></TableWrap>
          {baleSel && (() => { const d = baleDoc(baleSel); return (
            <div aria-label="Bale detail" style={{ marginTop: 14, border: '1px solid #bae6fd', borderRadius: 10, padding: 12, background: '#f0f9ff' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <h4 style={{ margin: 0 }}>📦 {d.title}</h4>
                <ShareBar doc={d} />
              </div>
              <div style={{ fontSize: 12, color: '#475569', margin: '4px 0 8px' }}>{d.subtitle}</div>
              <TableWrap minWidth={640}><thead><tr style={{ background: '#1e293b', color: 'white' }}>{d.headers.map(th)}</tr></thead>
                <tbody>{d.rows.map((r: Cell[], i: number) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>{r.map((c, j) => <td key={j} style={styles.td}>{c}</td>)}</tr>)}</tbody></TableWrap>
              <div style={{ marginTop: 8, fontSize: 13, whiteSpace: 'pre-wrap' }}>{d.footer.join('\n')}</div>
              <div aria-label="Bale assign" style={{ marginTop: 10, borderTop: '1px dashed #7dd3fc', paddingTop: 8 }}>
                <b style={{ fontSize: 12 }}>📝 இந்த Fabric வரிகள் எந்த Bale? (எண் ஒதுக்க / மாற்ற)</b>
                <datalist id="bale-assign-list">{String(baleSel.b.bale_no || '').split(/[,\s]+/).map(x => x.trim()).filter(Boolean).map(x => <option key={x} value={x} />)}</datalist>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                  {baleSel.items.map((it: any) => (
                    <div key={it.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 }}>
                      <span style={{ minWidth: 220 }}>{it.item_name} {it.design_no && it.design_no !== '-' ? it.design_no : ''} {it.color && it.color !== '-' ? it.color : ''} ({r3(num(it.total_meters))} M)</span>
                      <input aria-label={`Assign Bale ${it.id}`} list="bale-assign-list" placeholder="Bale எண்" value={assign[String(it.id)] ?? (data.sbale[String(it.id)] || '')} onChange={e => setAssign(p => ({ ...p, [String(it.id)]: e.target.value }))} style={{ ...styles.tblInput, width: 120 }} />
                    </div>))}
                </div>
                <button type="button" aria-label="Save Bale numbers" disabled={Object.keys(assign).length === 0} onClick={async () => {
                  try {
                    const all = await saveStockBale(assign);
                    setData(dd => (dd ? { ...dd, sbale: all } : dd));
                    logAction(`Bale எண் ஒதுக்கீடு: Bill ${baleSel.b.bill_no} — ${Object.entries(assign).map(([k, v]) => `#${k}=${v || '-'}`).join(', ')}`);
                    notify('✅ Bale எண் சேமிக்கப்பட்டது.', 'ok'); setAssign({}); if (baleMode === 'bale') setBaleOpen(null);
                  } catch (err: any) { notify('Bale எண் சேமிக்க முடியவில்லை: ' + errMsg(err), 'err'); }
                }} style={{ ...styles.primaryBtn, marginTop: 8, padding: '6px 14px', fontSize: 12 }}>💾 Bale எண் சேமி</button>
              </div>
            </div>); })()}
        </div>
      )}

      {!loading && data && tab === 'supplier' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
            <h4 style={{ margin: 0 }}>🏭 Supplier வாரியாக வாங்கியது</h4>
            <ShareBar doc={{ title: 'Supplier Account', headers: ['Supplier', 'Bills', 'Meters', 'Value ₹ (GST உட்பட)', 'கடைசி Bill'], rows: suppliers.map(s => [s.name, s.bills.length, r3(s.meters), money(s.value), s.last]) }} />
          </div>
          <TableWrap minWidth={560}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Supplier', 'Bills', 'Meters', 'Value ₹ (GST உட்பட)', 'கடைசி Bill'].map(th)}</tr></thead>
            <tbody>{suppliers.length === 0 ? <EmptyRow cols={5} text="Bill இல்லை." /> : suppliers.map(s => <tr key={s.name} onClick={() => setSup(s.name)} style={{ cursor: 'pointer', background: sup === s.name ? '#eff6ff' : 'white', borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold', color: '#2563eb' }}>{s.name}</td><td style={styles.td}>{s.bills.length}</td><td style={styles.td}>{r3(s.meters)}</td><td style={styles.td}>₹ {money(s.value)}</td><td style={styles.td}>{s.last || '-'}</td></tr>)}</tbody></TableWrap>
          {supDetail && (
            <div style={{ marginTop: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '6px' }}>
                <h4 style={{ margin: 0 }}>{supDetail.name} — Item Rate மாற்றம் (முதல் → கடைசி Bill, Discount-க்குப் பின்)</h4>
                <ShareBar phone={data.suppliers[supDetail.name.trim().toLowerCase()]?.mobile} doc={{ title: `Supplier Account — ${supDetail.name}`, headers: ['Item', 'Total M', 'முதல் Rate', 'கடைசி Rate', 'மாற்றம்'], rows: rateTrend, footer: [`${supDetail.bills.length} Bill | ₹ ${money(supDetail.value)}`] }} />
              </div>
              <TableWrap minWidth={480}><thead><tr style={{ background: '#e2e8f0' }}>{['Item', 'Total M', 'முதல் Rate', 'கடைசி Rate', 'மாற்றம்'].map(th)}</tr></thead>
                <tbody>{rateTrend.map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>{r.map((c, j) => <td key={j} style={styles.td}>{c}</td>)}</tr>)}</tbody></TableWrap>
            </div>
          )}
        </div>
      )}

      {!loading && tab === 'alerts' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '12px' }}>
          {alerts.length === 0 && <p style={{ color: '#64748b' }}>கணக்கிடுகிறது…</p>}
          {alerts.map(a => (
            <div key={a.key} onClick={() => setAlertDoc(a)} style={{ ...styles.card, borderTop: `4px solid ${a.color}`, cursor: 'pointer' }}>
              <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 'bold' }}>{a.label}</div>
              <div style={{ fontSize: '28px', fontWeight: 'bold', color: a.count ? a.color : '#16a34a' }}>{a.count}</div>
              <div style={{ fontSize: '11px', color: a.color }}>{a.count ? 'Click → விவரம்' : '✅ பிரச்சினை இல்லை'}</div>
            </div>
          ))}
        </div>
      )}

      {!loading && data && tab === 'labels' && (
        <div>
          <p style={{ fontSize: '13px', color: '#475569' }}>Batch-ஐத் தேர்வு செய்து Label அச்சிடுங்கள் (Code 128 Barcode). Barcode Scanner-ஆல் Scan செய்தால் அந்த Batch Code "Search" பெட்டியில் விழும்.</p>
          <div style={{ display: 'flex', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setLabelSel(data.cut.map(c => c.batch_code))} style={styles.secondaryBtn}>எல்லாம்</button>
            <button type="button" onClick={() => setLabelSel([])} style={styles.secondaryBtn}>எதுவுமில்லை</button>
            <button type="button" onClick={printLabels} style={styles.primaryBtn}>🏷️ Labels Print ({labelSel.length})</button>
          </div>
          <div style={{ maxHeight: '320px', overflow: 'auto', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '8px' }}>
            {data.cut.slice().reverse().map(c => (
              <label key={c.batch_code} style={{ display: 'flex', gap: '8px', padding: '4px 0', fontSize: '13px', cursor: 'pointer' }}>
                <input type="checkbox" checked={labelSel.includes(c.batch_code)} onChange={e => setLabelSel(s => e.target.checked ? [...s, c.batch_code] : s.filter(x => x !== c.batch_code))} />
                <b>{c.batch_code}</b> {nameFor(data.names, c.batch_code)} — {c.product_model} ({num(c.total_pieces)} Pcs)
              </label>
            ))}
          </div>
        </div>
      )}

      {tab === 'audit' && admin && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
            <h4 style={{ margin: 0 }}>🕵️ யார், எப்போது, என்ன செய்தார்</h4>
            <ShareBar doc={{ title: 'Audit Log', headers: ['நேரம்', 'யார்', 'Role', 'செயல்'], rows: audit.map(a => [new Date(a.ts).toLocaleString('en-IN'), a.who, a.role, a.text]) }} />
          </div>
          <TableWrap minWidth={600}><thead><tr style={{ background: '#0f172a', color: 'white' }}>{['நேரம்', 'யார்', 'Role', 'செயல்'].map(th)}</tr></thead>
            <tbody>{audit.length === 0 ? <EmptyRow cols={4} text="பதிவுகள் இல்லை." /> : audit.slice(0, 200).map(a => <tr key={a.id} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{new Date(a.ts).toLocaleString('en-IN')}</td><td style={styles.td}>{a.who}</td><td style={styles.td}>{a.role}</td><td style={styles.td}>{a.text}</td></tr>)}</tbody></TableWrap>
        </div>
      )}

      {alertDoc && <DetailModal {...alertDoc.doc} onClose={() => setAlertDoc(null)} />}

      {open && tl && tl.c && data && (
        <DetailModal
          title={`Batch பயணம் — ${open}${nameFor(data.names, open) ? ' (' + nameFor(data.names, open) + ')' : ''}`}
          subtitle={`${tl.c.product_model || ''} • Cut ${tl.total} Pcs • ${dateOf(tl.c.created_at)}`}
          headers={['படி', 'விவரம்', 'அளவு']}
          rows={[
            ...tl.purchase.map(p => ['1. வாங்கியது', `${p[0]} ${p[1]} ${p[2]} — ${p[3]} / Bill ${p[4]} (${p[5]}) @ ${p[7]}`, p[6]] as Cell[]),
            ['2. Cutting', `${tl.c.product_model} — Sizes: ${(Array.isArray(tl.c.size_pieces_json) ? tl.c.size_pieces_json : []).map((s: any) => `${s.size}:${s.pieces}`).join(', ') || '-'}${num(tl.c.end_bit_meters) > 0 ? ` • End Bit ${r3(num(tl.c.end_bit_meters))} M` : ''}`, `${tl.total} Pcs`],
            ...tl.tail.map(t => ['3. தையல்', `${t.tailor_name} — ${t.status} @ ₹${t.rate_per_pc}`, `${num(t.pieces)} Pcs`] as Cell[]),
            ...tl.wip.filter(w => w.current_status !== 'Ready Stock').map(w => ['4. Production', `${w.batch_code} — ${w.current_status}`, `${num(w.total_pieces)} Pcs`] as Cell[]),
            ...tl.ready.map(r => ['5. Godown Ready', `${r.batch_code} ${r.model_name} ${r.design_no || ''} ${r.color || ''}`, `${num(r.ready_pieces)} Pcs`] as Cell[]),
            ...tl.trf.map(t => [num(t.transferred_pieces) < 0 ? '7. விற்பனை/Return' : '6. Showroom', `${t.showroom_name} (${t.challan_no}) ${t.status || ''}`, `${num(t.transferred_pieces)} Pcs`] as Cell[]),
            ...(tl.damage > 0 ? [['Damage', 'Damage / Seconds', `${tl.damage} Pcs`] as Cell[]] : [])
          ]}
          footer={[
            `Fabric ₹${money(tl.fabricCost)}${tl.endBitValue > 0 ? ` − End Bit ${r3(tl.endBitM)} M (${pct}%) ₹${money(tl.endBitValue)} = நிகர ₹${money(tl.netFabric)}` : ''} + கூலி ₹${money(tl.wages)} = Cost/Pc ₹${r3(tl.costPc)}${tl.price ? ` | Price ₹${tl.price} | Margin/Pc ₹${r3(tl.margin)}` : ' | (Selling Price போடவில்லை)'}`,
            ...(basis !== 'actual' ? [tl.hasFixed ? `Fixed Consumption: ${r3(tl.fixedM)} M × Rate = ₹${money(tl.fixedFabric)} → Cost/Pc ₹${r3(tl.costFixed)} | வீணான ${r3(tl.wasteM)} M (₹${money(tl.wasteValue)})` : 'Fixed Consumption: Cutting-ல் Avg Mtr/Pc போடவில்லை.'] : []),
            `இப்போது: Production ${tl.wipPcs} • Godown ${tl.godown} • Showroom-ல் அனுப்பியது ${tl.inShop} • விற்றது/திரும்பியது ${Math.abs(tl.sold)} • Damage ${tl.damage}`
          ]}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
