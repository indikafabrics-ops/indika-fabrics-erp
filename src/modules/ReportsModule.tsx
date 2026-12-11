import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchAll, errMsg } from '../lib/supabase';
import {
  downloadCsv, loadStockSnapshot, mergeExceptionRows, money, num, pcs, r3, todayStr, uniqueSorted,
  type StockSnapshot
} from '../lib/helpers';
import { useDrill } from '../components/DrillHost';
import { loadSupplierMaster } from '../lib/masterStore';
import { printDoc } from '../lib/share';
import ShareBar, { whatsAppPdf } from '../components/ShareBar';
import InsightsReport from './InsightsReport';
import BatchReport from './BatchReport';
import StageReport from '../components/StageReport';
import { loadBatchMeta, type BatchMeta } from '../lib/batchMeta';
import { loadBatchNames } from '../lib/batchNames';
import { STOCK_CATS, catLabel, catOf, loadStockCats, type StockCat } from '../lib/stockCat';
import { loadSizeLedger, loadCutSizes, sizesFor, sortSizes, type SizeMap } from '../lib/sizeLedger';
import { baseBatchCode, r2, fmtDate } from '../lib/helpers';
import { loadCtx, loadAllShowrooms, sumLines, type ShopBuilt } from '../lib/showroomStock';
import { WIP_STAGES } from '../lib/constants';
import { loadCostSheets, type CostSheet, type ValueStage } from '../lib/costSheets';
import { loadClothPerPc, makeValuer } from '../lib/valuation';
import { loadDesignMaster, designLookup, rateFor, type DesignInfo } from '../lib/masterStore';
import { parseModelLabel } from '../lib/helpers';
import type { ShareDoc as ShareDocT } from '../lib/share';
import { EmptyRow, ErrorBanner, ImagePreview, Loading, StatCard, TableWrap, styles } from '../components/ui';
import { tr } from '../lib/i18n';

type Tab = 'summary' | 'godown' | 'exceptions' | 'history' | 'insights' | 'batch';

const GODOWN = 'Central Godown';

export default function ReportsModule() {
  const [tab, setTab] = useState<Tab>('summary');
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const drill = useDrill();
  const [supMaster, setSupMaster] = useState<Record<string, any>>({});
  useEffect(() => { loadSupplierMaster().then(setSupMaster).catch(() => undefined); }, []);

  const [snapshot, setSnapshot] = useState<StockSnapshot | null>(null);
  const [readyStock, setReadyStock] = useState<any[]>([]);
  const [showrooms, setShowrooms] = useState<ShopBuilt[]>([]);
  const [mq, setMq] = useState('');
  const [wip, setWip] = useState<any[]>([]);
  const [wipMeta, setWipMeta] = useState<Record<string, BatchMeta>>({});
  const [bnames, setBnames] = useState<Record<string, string>>({});
  const [cats, setCats] = useState<Record<string, StockCat>>({});
  const [ledger, setLedger] = useState<Record<string, SizeMap>>({});
  const [cutSizes, setCutSizes] = useState<Record<string, SizeMap>>({});
  const [stage, setStage] = useState<string>('');
  const [centre, setCentre] = useState('');
  const [cView, setCView] = useState<'items' | 'sizes'>('items');
  const [showFull, setShowFull] = useState(false);
  const [fabItem, setFabItem] = useState('');
  const [exType, setExType] = useState('');
  const [supOpen, setSupOpen] = useState('');
  const [sheets, setSheets] = useState<Record<string, CostSheet>>({});
  const [fabricRows, setFabricRows] = useState<any[]>([]);
  const [designs, setDesigns] = useState<Record<string, DesignInfo>>({});
  const [clothPc, setClothPc] = useState<Record<string, number>>({});
  const [fabric, setFabric] = useState<any[]>([]);
  const [exceptions, setExceptions] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);

  const [supplier, setSupplier] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // a side list that failed to load must not silently give wrong totals
  const soft = () => { setError(tr('சில துணைத் தகவல்கள் ஏற்றப்படவில்லை — எண்கள் முழுமையாக இல்லாமல் இருக்கலாம். ரெஃப்ரெஷ் செய்யவும்.', 'Some supporting data did not load — figures may be incomplete. Refresh.')); };
  const load = useCallback(async (which: Tab) => {
    setLoading(true);
    setError('');
    try {
      if (which === 'summary') {
        // Showroom = Busy stock + ERP transfers (after the Busy date) + hand entries – one count everywhere
        const [snap, ready, shows] = await Promise.all([
          loadStockSnapshot(),
          fetchAll('pommys_ready_stock', '*'),
          loadCtx().then(loadAllShowrooms)
        ]);
        setSnapshot({ ...snap, showroomPieces: sumLines(shows.flatMap(b => b.lines)).pcs });
        setReadyStock(ready.filter(r => num(r.ready_pieces) > 0));
        setShowrooms(shows);
        const w = await fetchAll('pommys_production_wip', '*', q => q.neq('current_status', 'Ready Stock'));
        setWip(w);
        setWipMeta(await loadBatchMeta(w));
        loadBatchNames().then(setBnames).catch(soft);
        loadStockCats().then(setCats).catch(soft);
        loadSizeLedger().then(setLedger).catch(soft);
        loadCutSizes().then(setCutSizes).catch(soft);
        loadCostSheets().then(setSheets).catch(soft);
        loadDesignMaster().then(setDesigns).catch(soft);
        loadClothPerPc().then(setClothPc).catch(soft);
        fetchAll('pommys_fabric_stock', '*', q => q.gt('available_meters', 0.01)).then(setFabricRows).catch(soft);
      } else if (which === 'godown') {
        const rows = await fetchAll('pommys_fabric_stock', '*', q => q.gt('available_meters', 0.01));
        setFabric(rows.reverse());
      } else if (which === 'exceptions') {
        const [ex, cut] = await Promise.all([
          fetchAll('pommys_exceptions_stock', '*'),
          fetchAll('pommys_cutting_batches', 'batch_code,product_model,end_bit_meters', q => q.gt('end_bit_meters', 0), 'batch_code')
        ]);
        setExceptions(mergeExceptionRows(ex, cut).reverse());
      } else if (which === 'insights' || which === 'batch') {
        // loaded inside InsightsReport / BatchReport
      } else {
        const [bills, stocks] = await Promise.all([
          fetchAll('pommys_grn_bills', '*'),
          fetchAll('pommys_fabric_stock', '*')
        ]);
        const byBill = new Map<string, any[]>();
        stocks.forEach(s => {
          const k = String(s.bill_id);
          byBill.set(k, [...(byBill.get(k) || []), s]);
        });
        const combined = bills.map(b => ({ ...b, items: byBill.get(String(b.id)) || [] }));
        combined.sort((a, b) => String(b.bill_date || '').localeCompare(String(a.bill_date || '')) || num(b.id) - num(a.id));
        setHistory(combined);
      }
    } catch (err: any) {
      setError(tr('அறிக்கையை ஏற்ற முடியவில்லை: ', 'Could not load the report: ') + errMsg(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(tab); }, [tab, load]);

  // ---------- derived: stock summary ----------
  const showLines = showrooms.flatMap(b => b.lines.filter(l => l.qty !== 0).map(l => ({ ...l, shop: b.shop })));
  const showroomNames = uniqueSorted(showLines.map(l => l.shop));
  const matrixMap = new Map<string, any>();
  const addMatrix = (model: string, design: string, color: string, loc: string, pcs: number) => {
    const m = String(model || '-'); const d = String(design || '-'); const c = String(color || '-');
    const key = [m, d, c].map(s => s.toLowerCase()).join('|');
    const row = matrixMap.get(key) || { model: m, design: d, color: c, loc: {} as Record<string, number> };
    row.loc[loc] = (row.loc[loc] || 0) + pcs;
    matrixMap.set(key, row);
  };
  readyStock.forEach(r => addMatrix(r.model_name, r.design_no, r.color, GODOWN, num(r.ready_pieces)));
  showLines.forEach(l => addMatrix(l.item, l.design, l.colour, l.shop, l.qty));
  const matrix = Array.from(matrixMap.values()).sort((a, b) => (a.model + a.design + a.color).localeCompare(b.model + b.design + b.color));
  const locations = [GODOWN, ...showroomNames];
  // the Central Godown is split into Stock Godown-1 / 2 / 3 / Online – show each part so the total can be checked
  const godownByCat = STOCK_CATS.map(c => ({ c, p: readyStock.filter(r => catOf(cats, String(r.batch_code || '')) === c).reduce((a, r) => a + Math.floor(num(r.ready_pieces)), 0) })).filter(x => x.p !== 0);
  const rowTotal = (r: any) => Object.values(r.loc as Record<string, number>).reduce((s, v) => s + v, 0);

  // ---------- derived: size-wise ready goods + WIP sizes ----------
  const wipAvail = (code: string, total: number): SizeMap => {
    const own = ledger[code];
    const sz = wipMeta[code]?.size;
    if ((!own || !Object.keys(own).length) && !cutSizes[baseBatchCode(code)] && sz) return total > 0 ? { [sz]: total } : {};
    return sizesFor(code, total, ledger, cutSizes);
  };
  const valLines: { model: string; design: string; size: string; loc: string; qty: number; batch: string }[] = [];
  const sizeMap = new Map<string, any>();
  const addSz = (model: string, design: string, color: string, size: string, loc: string, pcs: number) => {
    const m = String(model || '-'), d = String(design || '-'), c = String(color || '-'), z = String(size || '—');
    const key = [m, d, c, z].map(x => x.toLowerCase()).join('|');
    const row = sizeMap.get(key) || { model: m, design: d, color: c, size: z, loc: {} as Record<string, number> };
    row.loc[loc] = (row.loc[loc] || 0) + pcs;
    sizeMap.set(key, row);
  };
  readyStock.forEach(r => {
    const tot = Math.floor(num(r.ready_pieces));
    const by = sizesFor(String(r.batch_code || ''), tot, ledger, cutSizes);
    const bb = Object.keys(by).length ? by : { '—': tot };
    Object.entries(bb).forEach(([z, q]) => { addSz(r.model_name, r.design_no, r.color, z, GODOWN, q); valLines.push({ model: String(r.model_name || '-'), design: String(r.design_no || '-'), size: z, loc: GODOWN, qty: q, batch: String(r.batch_code || '') }); });
  });
  showLines.forEach(l => addSz(l.item, l.design, l.colour, l.size, l.shop, l.qty));
  const sizeRows = Array.from(sizeMap.values()).sort((a, b) => (a.model + a.design + a.color).localeCompare(b.model + b.design + b.color) || sortSizes(a.size, b.size));
  const MAXR = 400; // Busy has thousands of lines – the screen shows the first rows, Print / PDF / Excel carry everything
  const mt = mq.trim().toLowerCase();
  const matrixShown = useMemo(() => matrix.filter(r => !mt || `${r.model} ${r.design} ${r.color}`.toLowerCase().includes(mt)), [matrix, mt]);
  const sizeShown = useMemo(() => sizeRows.filter(r => !mt || `${r.model} ${r.design} ${r.color} ${r.size}`.toLowerCase().includes(mt)), [sizeRows, mt]);
  const sizeDoc: ShareDocT = {
    title: tr('ரெடி குட்ஸ் — சைஸ் வாரி', 'Ready Goods — by size'),
    headers: ['Model', 'Design', 'Colour', 'Size', ...locations, 'Total'],
    rows: sizeRows.map(r => [r.model, r.design, r.color, r.size, ...locations.map(l => r.loc[l] || 0), rowTotal(r)]),
    footer: [tr(`மொத்தம்: ${sizeRows.reduce((a, r) => a + rowTotal(r), 0)} பீஸ்`, `Total: ${sizeRows.reduce((a, r) => a + rowTotal(r), 0)} Pcs`)]
  };

  // ---------- derived: stock value (cost from Cost Sheets, MRP from design master) ----------
  const lookup = designLookup(designs);
  const valuer = makeValuer(sheets, clothPc, designs);
  const missingModels = new Set<string>();
  const clothVal = r2(fabricRows.reduce((a, f) => a + r2(num(f.available_meters) * num(f.rate_per_meter)), 0));
  const clothNoRate = fabricRows.filter(f => !(num(f.rate_per_meter) > 0)).reduce((a, f) => a + num(f.available_meters), 0);
  const valueRows: { label: string; qty: string; cost: number; mrp: number | null; noCost: number; basis: string }[] = [
    { label: '🧵 Cloth (Fabric Godown)', qty: r3(fabricRows.reduce((a, f) => a + num(f.available_meters), 0)) + ' M', cost: clothVal, mrp: null, noCost: clothNoRate, basis: 'Purchase Rate' }
  ];
  WIP_STAGES.forEach(st => {
    let cost = 0, pcs = 0, noCost = 0; const bases = new Set<string>();
    wip.filter(w => w.current_status === st).forEach(w => {
      const model = wipMeta[w.batch_code]?.model || parseModelLabel(String(w.model_name || '')).model;
      const design = wipMeta[w.batch_code]?.design || '-';
      const q = Math.floor(num(w.total_pieces)); pcs += q;
      const by = Object.keys(wipAvail(w.batch_code, q)).length ? wipAvail(w.batch_code, q) : { '—': q };
      const v = valuer(model, design, by, st as ValueStage, w.batch_code);
      cost += v.value; noCost += v.missing; if (v.basis !== '-') bases.add(v.basis); if (v.missing) missingModels.add(model);
    });
    valueRows.push({ label: (st === 'Cutting' ? '✂️ Cut Parts — ' : '🏭 ') + st, qty: pcs + ' Pcs', cost, mrp: null, noCost, basis: Array.from(bases).join(' + ') || '-' });
  });
  const readyVal = (loc: (l: string) => boolean) => {
    let cost = 0, mrp = 0, pcs = 0, noCost = 0; const bases = new Set<string>();
    valLines.filter(v => loc(v.loc)).forEach(v => {
      pcs += v.qty;
      const sg = v.qty < 0 ? -1 : 1; // sold / returned pieces reduce the value (a negative qty used to be valued as 0)
      const r = valuer(v.model, v.design, { [v.size]: Math.abs(v.qty) }, 'Ready', v.batch);
      cost += sg * r.value; noCost += sg * r.missing; if (r.basis !== '-') bases.add(r.basis); if (r.missing) missingModels.add(v.model);
      mrp += rateFor(lookup(v.model, v.design), v.size).mrp * v.qty;
    });
    return { cost, mrp, pcs, noCost, basis: Array.from(bases).join(' + ') || '-' };
  };
  const g1 = readyVal(l => l === GODOWN);
  const g2 = (() => { // showrooms: Busy / hand-typed lines use the Busy cost rule, ERP lines their cost sheet (already priced in showroomStock)
    const t = sumLines(showLines);
    showLines.forEach(l => { if (l.missing && l.source === 'ERP') missingModels.add(l.item); });
    return { ...t, basis: Array.from(new Set(showLines.map(l => l.basis.replace(' ✎', '')).filter(b => b && b !== '-'))).join(' + ') || '-' };
  })();
  valueRows.push({ label: '👕 Godown Ready Goods', qty: g1.pcs + ' Pcs', cost: g1.cost, mrp: g1.mrp, noCost: g1.noCost, basis: g1.basis });
  valueRows.push({ label: '🏬 Showrooms (Busy + ERP)', qty: g2.pcs + ' Pcs', cost: g2.cost, mrp: g2.mrp, noCost: g2.noCost, basis: g2.basis });
  const valTotalCost = valueRows.reduce((a, r) => a + r.cost, 0);
  const valTotalMrp = valueRows.reduce((a, r) => a + (r.mrp || 0), 0);
  const valueDoc: ShareDocT = {
    title: tr('ஸ்டாக் மதிப்பு — ஸ்டேஜ் வாரி', 'Stock Value — by stage'), subtitle: tr('காஸ்ட் = காஸ்ட் ஷீட்; இல்லாவிட்டால் கட்டிங் துணித் தொகை; ரெடி குட்ஸுக்கு விற்பனை விலை −20%. எம்ஆர்பி = டிசைன் எம்ஆர்பி', 'Cost = Cost Sheet; otherwise Cutting cloth amount; for Ready Goods Selling Price −20%. MRP = Design MRP'),
    headers: ['Stage', 'Qty', 'Cost Value ₹', 'MRP Value ₹', tr('அடிப்படை', 'Basic'), tr('காஸ்ட் இல்லாதது', 'Without cost')],
    rows: valueRows.map(r => [r.label, r.qty, money(r.cost), r.mrp === null ? '-' : money(r.mrp), r.basis, r.noCost ? `⚠️ ${r.noCost}` : '-']),
    footer: [tr(`மொத்த காஸ்ட்: ₹ ${money(valTotalCost)}`, `Total cost: ₹ ${money(valTotalCost)}`), `Ready Goods MRP: ₹ ${money(valTotalMrp)}`, ...(missingModels.size ? [tr(`⚠️ காஸ்டிங் போடவும்: ${Array.from(missingModels).join(', ')}`, `⚠️ Add costing: ${Array.from(missingModels).join(', ')}`)] : [])]
  };

  // ---------- derived: history ----------
  const supplierOptions = uniqueSorted(history.map(h => h.supplier_name));
  const filteredHistory = history.filter(b => {
    if (supplier && b.supplier_name !== supplier) return false;
    const d = String(b.bill_date || '');
    if ((startDate || endDate) && !d) return false;
    if (startDate && d < startDate) return false;
    if (endDate && d > endDate) return false;
    return true;
  });
  const itemValue = (s: any) => {
    const base = r2(num(s.total_meters) * num(s.rate_per_meter));
    return r2(base + (base * num(s.gst_percentage)) / 100);
  };
  const billValue = (b: any) => b.items.reduce((sum: number, s: any) => sum + itemValue(s), 0);
  const historyTotal = filteredHistory.reduce((s, b) => s + billValue(b), 0);

  // ---------- derived: Center-wise (Godown + each showroom) ----------
  const centreRows = locations.map(name => {
    const mine = matrix.filter(r => (r.loc[name] || 0) !== 0);
    if (name === GODOWN) return { name, designs: mine.length, pcs: g1.pcs, cost: g1.cost, mrp: g1.mrp };
    const t = sumLines(showLines.filter(l => l.shop === name));
    return { name, designs: mine.length, pcs: t.pcs, cost: t.cost, mrp: t.mrp };
  });
  type CRow = { model: string; design: string; color: string; size?: string; qty: number };
  const showCostCol = centreRows.some(c => c.cost > 0);
  const showMrpCol = centreRows.some(c => c.mrp > 0);
  const centreAll: CRow[] = !centre ? [] : (cView === 'sizes' ? sizeRows : matrix).filter((r: any) => (r.loc[centre] || 0) !== 0)
    .map((r: any): CRow => ({ model: r.model, design: r.design, color: r.color, size: cView === 'sizes' ? r.size : undefined, qty: r.loc[centre] || 0 }));
  const centreDetail: CRow[] = centreAll.filter(r => !mt || `${r.model} ${r.design} ${r.color} ${r.size || ''}`.toLowerCase().includes(mt));
  const centreDoc: ShareDocT = {
    title: `Ready Goods — ${centre}`, subtitle: cView === 'sizes' ? tr('சைஸ் வாரி', 'By size') : 'Model / Design / Color',
    headers: cView === 'sizes' ? ['Model', 'Design', 'Color', 'Size', 'Pcs'] : ['Model', 'Design', 'Color', 'Pcs'],
    rows: centreDetail.map(r => cView === 'sizes' ? [r.model, r.design, r.color, r.size || '-', pcs(r.qty)] : [r.model, r.design, r.color, pcs(r.qty)]),
    footer: [tr(`மொத்தம்: ${pcs(centreDetail.reduce((a, r) => a + r.qty, 0))} பீஸ்`, `Total: ${pcs(centreDetail.reduce((a, r) => a + r.qty, 0))} Pcs`)]
  };

  const tabBtn = (key: Tab, label: string) => (
    <button type="button" onClick={() => setTab(key)} style={{ ...styles.secondaryBtn, background: tab === key ? '#1e293b' : 'transparent', color: tab === key ? 'white' : '#475569' }}>{label}</button>
  );
  const stockDoc: ShareDocT = {
    title: 'Ready Goods Stock', headers: ['Model', 'Design', 'Color', ...locations, 'Total'],
    rows: matrix.map(r => [r.model, r.design, r.color, ...locations.map(l => r.loc[l] || 0), rowTotal(r)]),
    footer: [`TOTAL: ${matrix.reduce((s, r) => s + rowTotal(r), 0)} Pcs`]
  };
  const fabricDoc: ShareDocT = {
    title: 'Fabric Godown', headers: ['Item', 'Design', 'Color', 'Meters', 'Rate', 'Value'],
    rows: fabric.map(s => [s.item_name, s.design_no, s.color || '-', r3(num(s.available_meters)), num(s.rate_per_meter), money(r2(num(s.available_meters) * num(s.rate_per_meter)))]),
    footer: [tr(`மொத்தம் ${r3(fabric.reduce((a, f) => a + num(f.available_meters), 0))} மீ | ₹ ${money(r2(fabric.reduce((a, f) => a + r2(num(f.available_meters) * num(f.rate_per_meter)), 0)))}`, `Total ${r3(fabric.reduce((a, f) => a + num(f.available_meters), 0))} M | ₹ ${money(r2(fabric.reduce((a, f) => a + r2(num(f.available_meters) * num(f.rate_per_meter)), 0)))}`)]
  };
  const exDoc: ShareDocT = {
    title: 'End Bits & Damage', headers: ['Type', 'Ref / Batch', 'Item / Model', 'Color', 'Qty', 'Remarks'],
    rows: exceptions.map(e => [e.stock_type === 'DAMAGE' ? 'Damage' : 'End Bit', e.ref_code || '-', e.model_or_item || '-', e.color || '-', `${num(e.qty)} ${e.unit || ''}`.trim(), e.remarks || '-'])
  };
  const histDoc: ShareDocT = {
    title: 'Supplier History', subtitle: supplier || 'All Suppliers', headers: ['Supplier', 'Bill No', 'Date', 'Item', 'Design', 'Color', 'Qty', 'Rate', 'Value'],
    rows: filteredHistory.flatMap(b => b.items.length === 0 ? [[b.supplier_name, b.bill_no, b.bill_date || '', '', '', '', '', '', '']] : b.items.map((s: any) => [b.supplier_name, b.bill_no, b.bill_date || '', s.item_name, s.design_no, s.color || '-', num(s.total_meters), num(s.rate_per_meter), money(itemValue(s))])),
    footer: [tr(`${filteredHistory.length} பில் | மொத்தம் ₹ ${money(historyTotal)}`, `${filteredHistory.length} bill(s) | Total ₹ ${money(historyTotal)}`)]
  };
  const supplierPhone = supMaster[String(supplier).trim().toLowerCase()]?.mobile as string | undefined;

  const fabricTotal = fabric.reduce((s, f) => s + num(f.available_meters), 0);
  const fabricValue = r2(fabric.reduce((s, f) => s + r2(num(f.available_meters) * num(f.rate_per_meter)), 0));
  const exEndBit = exceptions.filter(e => e.stock_type === 'END_BIT').reduce((s, e) => s + num(e.qty), 0);
  const exDmgPcs = exceptions.filter(e => e.stock_type === 'DAMAGE' && String(e.unit || 'Pcs') !== 'Mtr').reduce((s, e) => s + num(e.qty), 0);
  const exDmgMtr = exceptions.filter(e => e.stock_type === 'DAMAGE' && String(e.unit || '') === 'Mtr').reduce((s, e) => s + num(e.qty), 0);

  // ---------- derived: Fabric Godown by item, Exceptions by type, Supplier summary ----------
  const fabByItem = (() => {
    const m = new Map<string, { item: string; lines: number; meters: number; value: number }>();
    fabric.forEach(f => { const k = String(f.item_name || '-'); const c = m.get(k) || { item: k, lines: 0, meters: 0, value: 0 }; c.lines += 1; c.meters += num(f.available_meters); c.value = r2(c.value + r2(num(f.available_meters) * num(f.rate_per_meter))); m.set(k, c); });
    return Array.from(m.values()).sort((a, b) => b.value - a.value || a.item.localeCompare(b.item));
  })();
  const fabShown = fabItem === '*' ? fabric : fabric.filter(f => String(f.item_name || '-') === fabItem);
  const isDmgM = (e: any) => e.stock_type === 'DAMAGE' && String(e.unit || '') === 'Mtr';
  const exGroups = [
    { key: 'END_BIT', label: '✂️ End Bits', color: '#d97706', rows: exceptions.filter(e => e.stock_type !== 'DAMAGE'), qty: `${r3(exEndBit)} M` },
    { key: 'DMG_PCS', label: '👕 Damage / Seconds (Pcs)', color: '#dc2626', rows: exceptions.filter(e => e.stock_type === 'DAMAGE' && !isDmgM(e)), qty: `${exDmgPcs} Pcs` },
    { key: 'DMG_MTR', label: '🧵 Damage Fabric (M)', color: '#9a3412', rows: exceptions.filter(isDmgM), qty: `${r3(exDmgMtr)} M` }
  ].filter(g => g.rows.length > 0);
  const exShown = exType === '*' ? exceptions : (exGroups.find(g => g.key === exType)?.rows || []);
  const supSummary = (() => {
    const m = new Map<string, { name: string; bills: number; items: number; value: number; last: string }>();
    filteredHistory.forEach(b => { const k = String(b.supplier_name || '-'); const c = m.get(k) || { name: k, bills: 0, items: 0, value: 0, last: '' }; c.bills += 1; c.items += b.items.length; c.value += billValue(b); if (String(b.bill_date || '') > c.last) c.last = String(b.bill_date || ''); m.set(k, c); });
    return Array.from(m.values()).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  })();
  const supEff = supOpen || supplier;
  const historyShown = !supEff ? [] : supEff === '*' ? filteredHistory : filteredHistory.filter(b => String(b.supplier_name || '-') === supEff);

  return (
    <div style={styles.card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', borderBottom: '2px solid #e2e8f0', paddingBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {tabBtn('summary', tr('📊 ஸ்டாக் சுருக்கம்', '📊 Stock Summary'))}
          {tabBtn('godown', tr('📦 துணி கோடவுன்', '📦 Fabric Godown'))}
          {tabBtn('exceptions', tr('⚠️ எண்ட் பிட் & சேதம்', '⚠️ End Bits & Damage'))}
          {tabBtn('batch', tr('✂️ கட்டிங் பேட்ச் வாரி', '✂️ Cutting Batch-wise'))}
          {tabBtn('history', tr('📅 சப்ளையர் பில்கள்', '📅 Supplier Bills'))}
        </div>
        <button type="button" onClick={() => { setRefreshKey(k => k + 1); load(tab); }} style={styles.secondaryBtn}>{tr(`↻ புதுப்பி`, `↻ Refresh`)}</button>
      </div>

      {error && <div style={{ marginBottom: '14px' }}><ErrorBanner message={error} onRetry={() => load(tab)} /></div>}
      {loading && <Loading />}

      {tab === 'insights' && <InsightsReport key={refreshKey} />}
      {tab === 'batch' && <BatchReport key={refreshKey} />}

      {/* ---------------- SUMMARY ---------------- */}
      {tab === 'summary' && !loading && snapshot && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px' }}>
            <StatCard label={tr('துணி கோடவுன் (மீ)', 'Fabric Godown (M)')} value={r3(snapshot.fabricMeters)} color="#2563eb" onClick={() => drill.open('fabric')} sub={tr('கிளிக் → விவரம்', 'Click → details')} />
            <StatCard label={tr('புரொடக்ஷன் டபிள்யூஐபி (பீஸ்)', 'Production WIP (Pcs)')} value={snapshot.wipPieces} color="#d97706" onClick={() => drill.open('wip')} sub={Object.entries(snapshot.wipByStage).map(([k, v]) => `${k}: ${v}`).join(' • ') || tr('கிளிக் → விவரம்', 'Click → details')} />
            <StatCard label={tr('கோடவுன் ரெடி (பீஸ்)', 'Godown Ready (Pcs)')} value={snapshot.godownPieces} color="#059669" onClick={() => drill.open('godown')} sub={tr('கிளிக் → விவரம்', 'Click → details')} />
            <StatCard label={tr('ஷோரூம்கள் (பீஸ்)', 'Showrooms (Pcs)')} value={snapshot.showroomPieces} color="#7c3aed" onClick={() => drill.open('showroom')} sub={tr('கிளிக் → விவரம்', 'Click → details')} />
            <StatCard label={tr('எண்ட் பிட்ஸ் (மீ)', 'End Bits (M)')} value={r3(snapshot.endBitMeters)} color="#ea580c" onClick={() => drill.open('endbit')} sub={tr('கிளிக் → விவரம்', 'Click → details')} />
            <StatCard label={tr('டேமேஜ்', 'Damage')} value={`${snapshot.damagePieces} Pcs`} color="#dc2626" onClick={() => drill.open('damage')} sub={snapshot.damageMeters > 0 ? `+ ${r3(snapshot.damageMeters)} M fabric` : tr('கிளிக் → விவரம்', 'Click → details')} />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <h4 style={{ margin: 0, color: '#0f172a' }}>{tr(`🏬 ரெடி குட்ஸ் — சென்டர் வாரி (கோடவுன் + ஷோரூம்: பிசி + இஆர்பி)`, `🏬 Ready Goods — by centre (Godown + Showroom: Busy + ERP)`)}</h4>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: '#64748b' }}>{tr(`முழு அறிக்கை →`, `Full report →`)}</span>
              <ShareBar compact doc={stockDoc} />
            </div>
          </div>
          <TableWrap minWidth={640}>
            <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Center', tr('டிசைன் எண்ணிக்கை', 'Design count'), 'Pcs', ...(showCostCol ? ['Cost ₹'] : []), ...(showMrpCol ? ['MRP ₹'] : []), ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>
              {centreRows.length === 0 ? <EmptyRow cols={4 + (showCostCol ? 1 : 0) + (showMrpCol ? 1 : 0)} text={tr('ரெடி ஸ்டாக் எதுவும் இல்லை.', 'No Ready Stock.')} /> : centreRows.map(c => (
                <tr key={c.name} onClick={() => setCentre(centre === c.name ? '' : c.name)} style={{ borderBottom: '1px solid #e2e8f0', cursor: 'pointer', background: centre === c.name ? '#eff6ff' : undefined }}>
                  <td style={styles.td}><b>{c.name === GODOWN ? '👕 ' : '🏬 '}{c.name}</b></td><td style={styles.td}>{c.designs}</td>
                  <td style={{ ...styles.td, fontWeight: 'bold', color: '#059669' }}>{pcs(c.pcs)}</td>{showCostCol && <td style={styles.td}>₹ {money(c.cost)}</td>}{showMrpCol && <td style={styles.td}>₹ {money(c.mrp)}</td>}
                  <td style={styles.td}><button type="button" aria-label={tr(`மையம் ${c.name}`, `Centre ${c.name}`)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 12 }}>{centre === c.name ? tr('▲ மூடு', '▲ Close') : tr('விவரம் →', 'Details →')}</button></td>
                </tr>
              ))}
              {centreRows.length > 0 && <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td}>{tr(`மொத்தம்`, `Total`)}</td><td style={styles.td} /><td style={styles.td}>{pcs(centreRows.reduce((a, c) => a + c.pcs, 0))}</td>{showCostCol && <td style={styles.td}>₹ {money(centreRows.reduce((a, c) => a + c.cost, 0))}</td>}{showMrpCol && <td style={styles.td}>₹ {money(centreRows.reduce((a, c) => a + c.mrp, 0))}</td>}<td style={styles.td} /></tr>}
            </tbody>
          </TableWrap>

          {godownByCat.length > 0 && <div style={{ fontSize: 12, color: '#475569', marginTop: -8 }}>👕 Central Godown பிரிவு வாரி: {godownByCat.map(x => `${catLabel(x.c)}: ${pcs(x.p)}`).join(' • ')}</div>}

          {centre && (
            <div style={{ border: '2px solid #bfdbfe', borderRadius: 10, padding: 12, background: '#f8fbff' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                <h4 style={{ margin: 0 }}>{tr(`📦 ${centre} — விவரம்`, `📦 ${centre} — details`)}</h4>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button type="button" onClick={() => setCView('items')} style={{ ...styles.secondaryBtn, background: cView === 'items' ? '#1e293b' : 'transparent', color: cView === 'items' ? 'white' : '#475569' }}>{tr(`மாடல் / டிசைன் / நிறம்`, `Model / Design / Colour`)}</button>
                  <button type="button" onClick={() => setCView('sizes')} style={{ ...styles.secondaryBtn, background: cView === 'sizes' ? '#1e293b' : 'transparent', color: cView === 'sizes' ? 'white' : '#475569' }}>{tr(`📏 சைஸ் வாரியாக`, `📏 By size`)}</button>
                  <input aria-label={tr('அறிக்கைத் தேடல்', 'Report search')} placeholder={tr('🔍 மாடல் / டிசைன் / நிறம் / சைஸ் தேடு', '🔍 Search Model / Design / Color / Size')} value={mq} onChange={e => setMq(e.target.value)} style={{ ...styles.input, maxWidth: 230 }} />
                  <ShareBar compact doc={centreDoc} />
                  <button type="button" onClick={() => setCentre('')} style={styles.secondaryBtn}>{tr(`✕ மூடு`, `✕ Close`)}</button>
                </div>
              </div>
              <TableWrap minWidth={cView === 'sizes' ? 560 : 480}>
                <thead><tr style={{ background: '#0f172a', color: 'white' }}>{(cView === 'sizes' ? ['Model', 'Design', 'Color', 'Size', 'Pcs'] : ['Model', 'Design', 'Color', 'Pcs']).map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
                <tbody>
                  {centreDetail.length === 0 ? <EmptyRow cols={cView === 'sizes' ? 5 : 4} text={tr('பொருந்தும் ஸ்டாக் இல்லை.', 'No matching stock.')} /> : centreDetail.slice(0, MAXR).map((r, i) => (
                    <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={styles.td}><strong>{r.model}</strong></td><td style={styles.td}>{r.design}</td><td style={styles.td}>{r.color}</td>
                      {cView === 'sizes' && <td style={styles.td}><b>{r.size}</b></td>}
                      <td style={{ ...styles.td, fontWeight: 'bold' }}>{pcs(r.qty)}</td>
                    </tr>
                  ))}
                  {centreDetail.length > 0 && <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td} colSpan={cView === 'sizes' ? 4 : 3}>{tr(`மொத்தம்`, `TOTAL`)}</td><td style={styles.td}>{pcs(centreDetail.reduce((a, r) => a + r.qty, 0))}</td></tr>}
                </tbody>
              </TableWrap>
              {centreDetail.length > MAXR && <div style={{ fontSize: 12, color: '#64748b' }}>{tr(`முதல் ${MAXR} வரிகள் மட்டும் (மொத்தம் ${centreDetail.length}) — தேடுங்கள், அல்லது பிரிண்ட் / PDF / எக்செல்லில் முழுவதும் பெறுங்கள். மொத்தம் எல்லா வரிகளுக்கும் உரியது.`, `First ${MAXR} rows only (total ${centreDetail.length}) — search, or get everything via Print / PDF / Excel. TOTAL covers all rows.`)}</div>}
            </div>
          )}

          <div>
            <button type="button" aria-label={tr('முழு மேட்ரிக்ஸை மாற்று', 'Toggle full matrix')} onClick={() => setShowFull(v => !v)} style={styles.secondaryBtn}>{showFull ? tr('▲ முழு மேட்ரிக்ஸை மறை', '▲ Hide full matrix') : tr('📋 எல்லா சென்டரும் ஒரே மேட்ரிக்ஸில் (முழு விவரம்)', '📋 All centres in one matrix (full details)')}</button>
          </div>
          {showFull && (<>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <h4 style={{ margin: 0, color: '#0f172a' }}>{tr(`👕 ரெடி குட்ஸ் — மாடல் / டிசைன் / நிறம் வாரியாக (கோடவுன் + ஷோரூம்: பிசி + இஆர்பி)`, `👕 Ready Goods — by Model / Design / Color (Godown + Showroom: Busy + ERP)`)}</h4>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input aria-label={tr('அறிக்கைத் தேடல்', 'Report search')} placeholder={tr('🔍 மாடல் / டிசைன் / நிறம் / சைஸ் தேடு', '🔍 Search Model / Design / Color / Size')} value={mq} onChange={e => setMq(e.target.value)} style={{ ...styles.input, maxWidth: 240 }} />
              <ShareBar compact doc={stockDoc} />
            </div>
          </div>
          <TableWrap minWidth={520 + locations.length * 90}>
            <thead>
              <tr style={{ background: '#0f172a', color: 'white' }}>
                <th style={styles.thSub}>{tr(`மாடல்`, `Model`)}</th>
                <th style={styles.thSub}>{tr(`டிசைன்`, `Design`)}</th>
                <th style={styles.thSub}>{tr(`நிறம்`, `Color`)}</th>
                {locations.map(l => <th key={l} style={{ ...styles.thSub, background: l === GODOWN ? '#065f46' : '#0c4a6e' }}>{l}</th>)}
                <th style={{ ...styles.thSub, background: '#7c2d12' }}>{tr(`மொத்தம்`, `Total`)}</th>
              </tr>
            </thead>
            <tbody>
              {matrixShown.length === 0 ? <EmptyRow cols={4 + locations.length} text={tr('ரெடி ஸ்டாக் எதுவும் இல்லை.', 'No Ready Stock.')} /> : matrixShown.slice(0, MAXR).map((r, i) => (
                <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}><strong>{r.model}</strong></td>
                  <td style={styles.td}>{r.design}</td>
                  <td style={styles.td}>{r.color}</td>
                  {locations.map(l => <td key={l} style={{ ...styles.td, color: r.loc[l] ? '#0f172a' : '#cbd5e1', fontWeight: r.loc[l] ? 'bold' : 'normal' }}>{r.loc[l] || 0}</td>)}
                  <td style={{ ...styles.td, fontWeight: 'bold', background: '#fff7ed' }}>{rowTotal(r)}</td>
                </tr>
              ))}
              {matrix.length > 0 && (
                <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}>
                  <td style={styles.td} colSpan={3}>{tr(`மொத்தம்`, `TOTAL`)}</td>
                  {locations.map(l => <td key={l} style={styles.td}>{matrix.reduce((s, r) => s + (r.loc[l] || 0), 0)}</td>)}
                  <td style={styles.td}>{matrix.reduce((s, r) => s + rowTotal(r), 0)}</td>
                </tr>
              )}
            </tbody>
          </TableWrap>
          {matrixShown.length > MAXR && <div style={{ fontSize: 12, color: '#64748b' }}>{tr(`முதல் ${MAXR} வரிகள் மட்டும் (மொத்தம் ${matrixShown.length}) — தேடுங்கள், அல்லது பிரிண்ட் / PDF / எக்செல்லில் முழுவதும் பெறுங்கள். மொத்தம் எல்லா வரிகளுக்கும் உரியது.`, `First ${MAXR} rows only (total ${matrixShown.length}) — search, or get everything via Print / PDF / Excel. TOTAL covers all rows.`)}</div>}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <h4 style={{ margin: 0, color: '#0f172a' }}>{tr(`📏 ரெடி குட்ஸ் — சைஸ் வாரியாக (கோடவுன் + ஷோரூம்)`, `📏 Ready Goods — by size (Godown + Showroom)`)}</h4>
            <ShareBar compact doc={sizeDoc} />
          </div>
          <TableWrap minWidth={620 + locations.length * 90}>
            <thead>
              <tr style={{ background: '#0f172a', color: 'white' }}>
                <th style={styles.thSub}>{tr(`மாடல்`, `Model`)}</th><th style={styles.thSub}>{tr(`டிசைன்`, `Design`)}</th><th style={styles.thSub}>{tr(`நிறம்`, `Color`)}</th><th style={styles.thSub}>{tr(`சைஸ்`, `Size`)}</th>
                {locations.map(l => <th key={l} style={{ ...styles.thSub, background: l === GODOWN ? '#065f46' : '#0c4a6e' }}>{l}</th>)}
                <th style={{ ...styles.thSub, background: '#7c2d12' }}>{tr(`மொத்தம்`, `Total`)}</th>
              </tr>
            </thead>
            <tbody>
              {sizeShown.length === 0 ? <EmptyRow cols={5 + locations.length} text={tr('ரெடி ஸ்டாக் எதுவும் இல்லை.', 'No Ready Stock.')} /> : sizeShown.slice(0, MAXR).map((r, i) => (
                <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}><strong>{r.model}</strong></td><td style={styles.td}>{r.design}</td><td style={styles.td}>{r.color}</td><td style={styles.td}><b>{r.size}</b></td>
                  {locations.map(l => <td key={l} style={{ ...styles.td, color: r.loc[l] ? '#0f172a' : '#cbd5e1' }}>{r.loc[l] || 0}</td>)}
                  <td style={{ ...styles.td, fontWeight: 'bold', background: '#fff7ed' }}>{rowTotal(r)}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
          {sizeShown.length > MAXR && <div style={{ fontSize: 12, color: '#64748b' }}>{tr(`முதல் ${MAXR} வரிகள் மட்டும் (மொத்தம் ${sizeShown.length}) — தேடுங்கள், அல்லது பிரிண்ட் / PDF / எக்செல்லில் முழுவதும் பெறுங்கள்.`, `First ${MAXR} rows only (total ${sizeShown.length}) — search, or get everything via Print / PDF / Excel.`)}</div>}
          </>)}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <h4 style={{ margin: 0, color: '#0f172a' }}>{tr(`💰 ஸ்டாக் மதிப்பு — துணி → கட் பார்ட்ஸ் → ஸ்டேஜ் → ரெடி குட்ஸ்`, `💰 Stock Value — Cloth → Cut Parts → Stage → Ready Goods`)}</h4>
            <ShareBar compact doc={valueDoc} />
          </div>
          {missingModels.size > 0 && <div style={{ background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: '8px', padding: '10px 14px', fontSize: '13px' }}>{tr(`⚠️ இந்த மாடலுக்கு காஸ்டிங் இல்லை (மதிப்பில் சேரவில்லை):`, `⚠️ No costing for these models (not included in value):`)} <b>{Array.from(missingModels).join(', ')}</b> {tr(`— காஸ்டிங் & ரேட் ஃபிக்ஸர் → 📋 காஸ்ட் ஷீட்டில் போடவும்.`, `— add it in Costing & Rate Fixer → 📋 Cost Sheet.`)}</div>}
          <TableWrap minWidth={640}>
            <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Stage', 'Qty', 'Cost Value ₹', 'MRP Value ₹', tr('அடிப்படை', 'Basic'), tr('காஸ்ட் இல்லாதது', 'Without cost')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>
              {valueRows.map(r => (
                <tr key={r.label} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}><b>{r.label}</b></td><td style={styles.td}>{r.qty}</td>
                  <td style={{ ...styles.td, fontWeight: 'bold' }}>₹ {money(r.cost)}</td>
                  <td style={styles.td}>{r.mrp === null ? '-' : '₹ ' + money(r.mrp)}</td>
                  <td style={{ ...styles.td, fontSize: '12px' }}>{r.basis}</td>
                  <td style={{ ...styles.td, color: r.noCost ? '#b45309' : '#94a3b8' }}>{r.noCost ? `⚠️ ${r.noCost}` : '-'}</td>
                </tr>
              ))}
              <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td} colSpan={2}>{tr(`மொத்தம்`, `Total`)}</td><td style={styles.td}>₹ {money(valTotalCost)}</td><td style={styles.td}>₹ {money(valTotalMrp)}</td><td style={styles.td} /><td style={styles.td} /></tr>
            </tbody>
          </TableWrap>

          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {WIP_STAGES.map(st => (
              <button key={st} type="button" onClick={() => setStage(stage === st ? '' : st)} style={{ ...styles.secondaryBtn, background: stage === st ? '#1e293b' : 'transparent', color: stage === st ? 'white' : '#475569' }}>
                {st} ({wip.filter(w => w.current_status === st).reduce((a, w) => a + num(w.total_pieces), 0)})
              </button>
            ))}
          </div>
          {stage ? <StageReport wip={wip} meta={wipMeta} names={bnames} availOf={wipAvail} stage={stage} valuer={valuer} /> : <div style={{ fontSize: 12, color: '#64748b' }}>{tr(`மேலே ஸ்டேஜை கிளிக் செய்தால் அந்த ஸ்டேஜின் பேட்ச் வாரி விவரம் தெரியும்.`, `Click a stage above to see its batch-wise details.`)}</div>}
        </div>
      )}

      {/* ---------------- FABRIC GODOWN ---------------- */}
      {tab === 'godown' && !loading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#0f172a' }}>
              {tr(`மொத்தம்: ${r3(fabricTotal)} மீ \u00a0|\u00a0 மதிப்பு (ஜிஎஸ்டி தவிர): ₹ ${money(fabricValue)}`, `Total: ${r3(fabricTotal)} M \u00a0|\u00a0 Value (excl. GST): ₹ ${money(fabricValue)}`)}
            </div>
            <ShareBar compact doc={fabricDoc} />
          </div>
          <TableWrap minWidth={560}>
            <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Fabric Item', tr('டிசைன் / நிற வரிகள்', 'Design / Colour lines'), 'Available (M)', 'Value (₹)', ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>
              {fabByItem.length === 0 ? <EmptyRow cols={5} text={tr('துணி ஸ்டாக் இல்லை.', 'No fabric stock.')} /> : fabByItem.map(c => (
                <tr key={c.item} onClick={() => setFabItem(fabItem === c.item ? '' : c.item)} style={{ borderBottom: '1px solid #e2e8f0', cursor: 'pointer', background: fabItem === c.item ? '#eff6ff' : undefined }}>
                  <td style={styles.td}><b>🧵 {c.item}</b></td><td style={styles.td}>{c.lines}</td>
                  <td style={{ ...styles.td, color: '#059669', fontWeight: 'bold' }}>{r3(c.meters)}</td><td style={styles.td}>₹ {money(c.value)}</td>
                  <td style={styles.td}><button type="button" aria-label={tr(`துணி ${c.item}`, `Fabric ${c.item}`)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 12 }}>{fabItem === c.item ? tr('▲ மூடு', '▲ Close') : tr('விவரம் →', 'Details →')}</button></td>
                </tr>
              ))}
              {fabByItem.length > 0 && <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td}>{tr(`மொத்தம்`, `Total`)}</td><td style={styles.td}>{fabric.length}</td><td style={styles.td}>{r3(fabricTotal)}</td><td style={styles.td}>₹ {money(fabricValue)}</td><td style={styles.td} /></tr>}
            </tbody>
          </TableWrap>
          {fabric.length > 0 && <div><button type="button" onClick={() => setFabItem(fabItem === '*' ? '' : '*')} style={styles.secondaryBtn}>{fabItem === '*' ? tr('▲ எல்லா வரிகளையும் மறை', '▲ Hide all lines') : tr('📋 எல்லா துணி வரிகளையும் காட்டு', '📋 Show all fabric lines')}</button></div>}
          {fabItem && (
            <div style={{ border: '2px solid #bfdbfe', borderRadius: 10, padding: 12, background: '#f8fbff' }}>
              <h4 style={{ margin: '0 0 8px 0' }}>🧵 {fabItem === '*' ? tr('எல்லா துணி', 'All fabric') : fabItem} — விவரம்</h4>
          <TableWrap minWidth={680}>
            <thead>
              <tr style={{ background: '#0f172a', color: 'white' }}>
                <th style={styles.thSub}>{tr(`பொருள்`, `Item`)}</th><th style={styles.thSub}>{tr(`டிசைன்`, `Design`)}</th><th style={styles.thSub}>{tr(`நிறம்`, `Color`)}</th><th style={styles.thSub}>{tr(`படம்`, `Photo`)}</th>
                <th style={styles.thSub}>{tr(`கிடைப்பது (மீ)`, `Available (M)`)}</th><th style={styles.thSub}>{tr(`ரேட்`, `Rate`)}</th><th style={styles.thSub}>{tr(`மதிப்பு (₹)`, `Value (₹)`)}</th>
              </tr>
            </thead>
            <tbody>
              {fabShown.length === 0 ? <EmptyRow cols={7} text={tr('துணி ஸ்டாக் இல்லை.', 'No fabric stock.')} /> : fabShown.map((s, i) => (
                <tr key={s.id ?? i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}>{s.item_name}</td>
                  <td style={styles.td}>{s.design_no}</td>
                  <td style={styles.td}>{s.color || '-'}</td>
                  <td style={styles.td}>{s.image_url ? <button type="button" onClick={() => setPreview(s.image_url)} style={{ background: '#e0f2fe', color: '#0369a1', border: 'none', padding: '5px 10px', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>{tr(`படம் பார்`, `View Photo`)}</button> : '-'}</td>
                  <td style={{ ...styles.td, color: '#059669', fontWeight: 'bold' }}>{r3(num(s.available_meters))}</td>
                  <td style={styles.td}>₹{s.rate_per_meter || 0}</td>
                  <td style={styles.td}>₹ {money(r2(num(s.available_meters) * num(s.rate_per_meter)))}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
            </div>
          )}
        </div>
      )}

      {/* ---------------- EXCEPTIONS ---------------- */}
      {tab === 'exceptions' && !loading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#0f172a' }}>
              {tr(`எண்ட் பிட்ஸ்:`, `End Bits:`)} <span style={{ color: '#d97706' }}>{r3(exEndBit)} M</span> {tr(`\u00a0|\u00a0 டேமேஜ்:`, `\u00a0|\u00a0 Damage:`)} <span style={{ color: '#dc2626' }}>{exDmgPcs} Pcs{exDmgMtr > 0 ? ` + ${r3(exDmgMtr)} M` : ''}</span>
            </div>
            <ShareBar compact doc={exDoc} />
          </div>
          <TableWrap minWidth={460}>
            <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('வகை', 'Type'), tr('பதிவுகள்', 'Records'), tr('மொத்தம்', 'Total'), ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>
              {exGroups.length === 0 ? <EmptyRow cols={4} text={tr('எண்ட் பிட்ஸ் / டேமேஜ் பதிவுகள் இல்லை.', 'No End Bits / Damage records.')} /> : exGroups.map(g => (
                <tr key={g.key} onClick={() => setExType(exType === g.key ? '' : g.key)} style={{ borderBottom: '1px solid #e2e8f0', cursor: 'pointer', background: exType === g.key ? '#eff6ff' : undefined }}>
                  <td style={styles.td}><b style={{ color: g.color }}>{g.label}</b></td><td style={styles.td}>{g.rows.length}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{g.qty}</td>
                  <td style={styles.td}><button type="button" aria-label={tr(`விதிவிலக்கு ${g.key}`, `Exception ${g.key}`)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 12 }}>{exType === g.key ? tr('▲ மூடு', '▲ Close') : tr('விவரம் →', 'Details →')}</button></td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
          {exceptions.length > 0 && <div><button type="button" onClick={() => setExType(exType === '*' ? '' : '*')} style={styles.secondaryBtn}>{exType === '*' ? tr('▲ எல்லா வரிகளையும் மறை', '▲ Hide all lines') : tr('📋 எல்லா வரிகளையும் காட்டு', '📋 Show all lines')}</button></div>}
          {exType && (
            <div style={{ border: '2px solid #bfdbfe', borderRadius: 10, padding: 12, background: '#f8fbff' }}>
          <TableWrap minWidth={640}>
            <thead>
              <tr style={{ background: '#0f172a', color: 'white' }}>
                <th style={styles.thSub}>{tr(`வகை`, `Type`)}</th><th style={styles.thSub}>{tr(`குறிப்பு / பேட்ச்`, `Ref / Batch`)}</th><th style={styles.thSub}>{tr(`பொருள் / மாடல்`, `Item / Model`)}</th><th style={styles.thSub}>{tr(`எண்ணிக்கை`, `Qty`)}</th><th style={styles.thSub}>{tr(`குறிப்புகள்`, `Remarks`)}</th>
              </tr>
            </thead>
            <tbody>
              {exShown.length === 0 ? <EmptyRow cols={5} text={tr('எண்ட் பிட்ஸ் / டேமேஜ் பதிவுகள் இல்லை.', 'No End Bits / Damage records.')} /> : exShown.map((ex, i) => (
                <tr key={ex.id ?? i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}><strong style={{ color: ex.stock_type === 'DAMAGE' ? '#dc2626' : '#d97706' }}>{ex.stock_type === 'DAMAGE' ? 'Damage / Seconds' : 'End Bit'}</strong></td>
                  <td style={styles.td}>{ex.ref_code || '-'}</td>
                  <td style={styles.td}>{ex.model_or_item || '-'}</td>
                  <td style={{ ...styles.td, fontWeight: 'bold' }}>{ex.qty} {ex.unit || ''}</td>
                  <td style={styles.td}>{ex.remarks || '-'}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
            </div>
          )}
        </div>
      )}

      {/* ---------------- SUPPLIER HISTORY ---------------- */}
      {tab === 'history' && !loading && (
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px', background: '#f8fafc', padding: '14px', borderRadius: '8px', marginBottom: '16px', border: '1px solid #cbd5e1', alignItems: 'end' }}>
            <div>
              <label style={styles.label}>{tr(`சப்ளையர்:`, `Supplier:`)}</label>
              <select value={supplier} onChange={e => setSupplier(e.target.value)} style={styles.tblInput}>
                <option value="">{tr(`எல்லா சப்ளையர்களும்`, `All Suppliers`)}</option>
                {supplierOptions.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div><label style={styles.label}>{tr(`தொடக்கத் தேதி:`, `From Date:`)}</label><input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} style={styles.tblInput} /></div>
            <div><label style={styles.label}>{tr(`முடிவுத் தேதி:`, `To Date:`)}</label><input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} style={styles.tblInput} /></div>
            <div><button type="button" onClick={() => { setSupplier(''); setStartDate(''); setEndDate(''); }} style={{ ...styles.secondaryBtn, padding: '8px 12px', fontSize: '12px', width: '100%' }}>{tr(`வடிகட்டிகளை அழி`, `Clear Filters`)}</button></div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '14px' }}>
            <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#0f172a' }}>{tr(`${filteredHistory.length} பில்(கள்) \u00a0|\u00a0 மொத்த மதிப்பு (ஜிஎஸ்டி உட்பட): ₹ ${money(historyTotal)}`, `${filteredHistory.length} bill(s) \u00a0|\u00a0 Total value (incl. GST): ₹ ${money(historyTotal)}`)}</div>
            <ShareBar compact doc={histDoc} phone={supplierPhone} />
          </div>

          {supSummary.length === 0 ? (
            <p style={{ textAlign: 'center', color: '#64748b', padding: '20px' }}>{tr(`பொருந்தும் பதிவுகள் இல்லை.`, `No matching records.`)}</p>
          ) : (
            <TableWrap minWidth={620}>
              <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Supplier', 'Bills', tr('பொருள் வரிகள்', 'Item lines'), tr('கடைசி பில்', 'Last bill'), tr('மதிப்பு (ஜிஎஸ்டி உட்பட) ₹', 'Value (incl. GST) ₹'), ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
              <tbody>
                {supSummary.map(c => (
                  <tr key={c.name} onClick={() => setSupOpen(supEff === c.name ? '' : c.name)} style={{ borderBottom: '1px solid #e2e8f0', cursor: 'pointer', background: supEff === c.name ? '#eff6ff' : undefined }}>
                    <td style={styles.td}><b>🏭 {c.name}</b></td><td style={styles.td}>{c.bills}</td><td style={styles.td}>{c.items}</td><td style={styles.td}>{c.last || '-'}</td>
                    <td style={{ ...styles.td, fontWeight: 'bold' }}>₹ {money(c.value)}</td>
                    <td style={styles.td}><button type="button" aria-label={tr(`சப்ளையர் ${c.name}`, `Supplier ${c.name}`)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 12 }}>{supEff === c.name ? tr('▲ மூடு', '▲ Close') : 'Bills →'}</button></td>
                  </tr>
                ))}
                <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td}>{tr(`மொத்தம்`, `Total`)}</td><td style={styles.td}>{filteredHistory.length}</td><td style={styles.td} colSpan={2} /><td style={styles.td}>₹ {money(historyTotal)}</td><td style={styles.td} /></tr>
              </tbody>
            </TableWrap>
          )}
          {supSummary.length > 0 && <div style={{ margin: '10px 0' }}><button type="button" onClick={() => setSupOpen(supEff === '*' ? '' : '*')} style={styles.secondaryBtn}>{supEff === '*' ? tr('▲ எல்லா பில்லையும் மறை', '▲ Hide all bills') : tr('📋 எல்லா சப்ளையர் பில்லையும் காட்டு', '📋 Show all supplier bills')}</button></div>}
          {historyShown.map((bill, i) => (
            <div key={bill.id ?? i} style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '14px', marginBottom: '15px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #e2e8f0', paddingBottom: '8px', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                <div><strong>{tr(`சப்ளையர்:`, `Supplier:`)}</strong> {bill.supplier_name}{bill.supplier_place ? ` (${bill.supplier_place})` : ''} | <strong>{tr(`பில் எண்:`, `Bill No:`)}</strong> {bill.bill_no}</div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <span><strong>{tr(`தேதி:`, `Date:`)}</strong> {fmtDate(bill.bill_date) || 'N/A'} | <strong>{tr(`மதிப்பு:`, `Value:`)}</strong> ₹ {money(billValue(bill))}</span>
                  {(() => {
                    const doc = { title: `GRN Slip — Bill ${bill.bill_no}`, subtitle: `${bill.supplier_name}${bill.supplier_place ? ' (' + bill.supplier_place + ')' : ''} • ${bill.bill_date || ''} • Bale: ${bill.bale_no || '-'}`, headers: ['Item', 'Design', 'Color', 'Qty', 'Net Qty', 'Rate', 'GST %', 'Value'], rows: bill.items.map((st: any) => [st.item_name, st.design_no, st.color || '-', num(st.total_meters), num(st.net_meters), num(st.rate_per_meter), num(st.gst_percentage), money(itemValue(st))]), footer: [tr(`பில் மதிப்பு (ஜிஎஸ்டி உட்பட): ₹ ${money(billValue(bill))}`, `Bill value (incl. GST): ₹ ${money(billValue(bill))}`)] };
                    const ph = supMaster[String(bill.supplier_name).trim().toLowerCase()]?.mobile;
                    return (<>
                      <button type="button" onClick={() => printDoc(doc)} style={{ background: '#e2e8f0', border: 'none', borderRadius: '4px', cursor: 'pointer', padding: '4px 8px', fontSize: '12px' }}>{tr(`🖨️ ஸ்லிப்`, `🖨️ Slip`)}</button>
                      <button type="button" onClick={() => whatsAppPdf(doc, ph)} style={{ background: '#dcfce7', border: 'none', borderRadius: '4px', cursor: 'pointer', padding: '4px 8px', fontSize: '12px' }}>{tr(`📲 வாட்ஸ்அப்`, `📲 WhatsApp`)}</button>
                    </>);
                  })()}
                </div>
              </div>
              <TableWrap minWidth={640}>
                <thead>
                  <tr style={{ background: '#e2e8f0', color: '#334155' }}>
                    <th style={styles.thSub}>{tr(`பொருள்`, `Item`)}</th><th style={styles.thSub}>{tr(`டிசைன்`, `Design`)}</th><th style={styles.thSub}>{tr(`நிறம்`, `Color`)}</th><th style={styles.thSub}>{tr(`ரேட்`, `Rate`)}</th>
                    <th style={styles.thSub}>{tr(`ஜிஎஸ்டி %`, `GST %`)}</th><th style={styles.thSub}>{tr(`மொத்தம்`, `Total`)}</th><th style={styles.thSub}>{tr(`நிகர எண்ணிக்கை`, `Net Qty`)}</th><th style={styles.thSub}>{tr(`படம்`, `Photo`)}</th>
                  </tr>
                </thead>
                <tbody>
                  {bill.items.map((st: any, idx: number) => (
                    <tr key={st.id ?? idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={styles.td}>{st.item_name}</td><td style={styles.td}>{st.design_no}</td><td style={styles.td}>{st.color || '-'}</td>
                      <td style={styles.td}>₹{st.rate_per_meter}</td><td style={styles.td}>{st.gst_percentage}%</td>
                      <td style={styles.td}>{st.total_meters}</td><td style={styles.td}>{st.net_meters}</td>
                      <td style={styles.td}>{st.image_url ? <button type="button" onClick={() => setPreview(st.image_url)} style={{ background: '#e0f2fe', color: '#0369a1', border: 'none', padding: '3px 8px', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>{tr(`பார்`, `View`)}</button> : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            </div>
          ))}
        </div>
      )}

      {drill.node}
      {preview && <ImagePreview src={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}

