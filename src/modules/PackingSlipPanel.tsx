import { loadLists, rememberName } from '../lib/lists';
import { isLockedDate, lockMessage } from '../lib/periodLock';
import { once } from '../lib/once';
import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, errMsg, adjustReady } from '../lib/supabase';
import { num, todayStr, downloadCsv, fmtDate, pcs as fmtPcs, normalizeRole } from '../lib/helpers';
import { saveSizeUpdates, sumSizes, sortSizes, fmtSizes, NO_SIZE, type SizeMap } from '../lib/sizeLedger';
import { rateFor, type DesignInfo } from '../lib/masterStore';
import { loadSlipsAll, activeSlips, addSlip, slipRows, slipPcs, slipTotals, gstSplit, nextSlipNo, returnedMap, type PackingSlip, type SlipLine, type SlipKind } from '../lib/packingSlip';
import { downloadXlsx } from '../lib/xlsxWrite';
import { logAction } from '../lib/audit';
import { loadParties, saveParty, PARTY_TYPES, blankParty, partyLines, searchParties, type Party, type PartyForm } from '../lib/parties';
import { loadIndex } from '../lib/tradeStock';
import { isOffline, OFFLINE_MSG } from '../lib/net';
import { loadCompany, saveCompany, emptyCompany, companyLines, termsOf, DECLARATION, rupeesInWords, type Company } from '../lib/company';
import { isAdmin, submitChange } from '../lib/approvals';
import { SLIP_TABLE, describeEdit, lineKey, type SlipOp, type SlipPatch } from '../lib/slipOps';
import { printDoc } from '../lib/share';
import { outboxAdd } from '../lib/outbox';
import { STOCK_CATS, catLabel, catOf, loadStockCats, saveStockCats, type StockCat } from '../lib/stockCat';
import { nameFor } from '../lib/batchNames';
import { gstChoices } from '../lib/settings';
import { addOrder, loadOrders, claimOrder, releaseOrder, markOrderBilled, orderBalance, lineKey as orderLineKey, orderDoc, orderPcs, orderValue, PREFILL_KEY, NEW_ORDER_KEY, ORDER_ITEM_KEY, type Order } from '../lib/orders';
import ShareBar from '../components/ShareBar';
import OrderPicker from './OrderPicker';
import type { ShareDoc } from '../lib/share';
import { EmptyRow, Modal, TableWrap, notify, styles } from '../components/ui';

interface Props {
  readyList: any[]; showrooms: { showroom_name: string; address?: string }[]; user?: any;
  designOf: (r: any) => string; colorOf: (r: any) => string; infoOf: (r: any) => DesignInfo | undefined;
  godownSizes: (r: any, pcs?: number) => SizeMap; onDone: () => void | Promise<void>;
  names?: Record<string, string>; cats?: Record<string, StockCat>;
}

export const slipFileBase = (s: PackingSlip) => `${s.no}-${String(s.party).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
export const slipCsv = (s: PackingSlip) => downloadCsv(`${slipFileBase(s)}.csv`, slipRows(s));
export const slipXlsx = (s: PackingSlip) => downloadXlsx(`${slipFileBase(s)}.xlsx`, slipRows(s), s.no);

export default function PackingSlipPanel({ readyList, showrooms, user, designOf, colorOf, infoOf, godownSizes, onDone, names = {}, cats = {} }: Props) {
  const isSales = normalizeRole(user?.role) === 'SALESMAN'; // Salesman only takes Orders; the Office turns them into slips
  const [kind, setKind] = useState<SlipKind | 'Move' | 'Order'>('Showroom');
  const [fromOrder, setFromOrder] = useState<Order | null>(null); // order being turned into a slip
  const [fromSlips, setFromSlips] = useState<PackingSlip[]>([]); // slips already made from it (a partly ready order gets several)
  const [lastOrder, setLastOrder] = useState<Order | null>(null);
  const [expected, setExpected] = useState('');
  const [focusItem, setFocusItem] = useState<{ model: string; design: string } | null>(null); // from the Catalog's Order button
  const [oLines, setOLines] = useState<SlipLine[]>([]); // Party Order lines (picked on item cards)
  const prefillDone = useRef(false);
  const [moveTo, setMoveTo] = useState<StockCat>('Main Stock');
  const [partyQ, setPartyQ] = useState(''); const [partyOpen, setPartyOpen] = useState(false); const [partyHi, setPartyHi] = useState(0);
  const chooseParty = (n: string) => { setParty(n); setPartyQ(n); setPartyOpen(false); };
  const [showroom, setShowroom] = useState('');
  const [party, setParty] = useState('');
  const [date, setDate] = useState(todayStr());
  const [note, setNote] = useState('');
  const [catF, setCatF] = useState('');
  // bill rows: type 2–3 letters in "Item" → pick from the list → Qty
  type BillRow = { q: string; key: string; qty: string };
  const blank = (): BillRow => ({ q: '', key: '', qty: '' });
  const [rows, setRows] = useState<BillRow[]>([blank()]);
  const [openRow, setOpenRow] = useState(-1);
  const [hi, setHi] = useState(0);
  const itemRefs = useRef<(HTMLInputElement | null)[]>([]);
  const qtyRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [disc, setDisc] = useState(''); const [discMode, setDiscMode] = useState<'amt' | 'pct'>('amt'); const [freight, setFreight] = useState(''); const [other, setOther] = useState(''); const [otherLbl, setOtherLbl] = useState('');
  const [transportList, setTransportList] = useState<string[]>([]);
  useEffect(() => { loadLists().then(l => setTransportList(l.transport || [])).catch(() => { /* optional */ }); }, []);
  const [gstPct, setGstPct] = useState('0'); const [transport, setTransport] = useState(''); const [lr, setLr] = useState(''); const [bundles, setBundles] = useState('');
  const [company, setCompany] = useState<Company>(emptyCompany());
  const [coEdit, setCoEdit] = useState(false);
  const [coForm, setCoForm] = useState<Company>(emptyCompany());
  const [busy, setBusy] = useState(false);
  const [allSlips, setAllSlips] = useState<PackingSlip[]>([]); // incl. deleted ones (numbering)
  const slips = useMemo(() => activeSlips(allSlips), [allSlips]);
  const [view, setView] = useState<PackingSlip | null>(null);
  const [slipQ, setSlipQ] = useState(''); const [slipMax, setSlipMax] = useState(50);
  const slipFiltered = useMemo(() => {
    const t = slipQ.trim().toLowerCase();
    const all = [...slips].reverse();
    return t ? all.filter(s => `${s.no} ${s.party} ${s.orderNo || ''} ${s.date} ${s.kind} ${s.lr || ''} ${s.transport || ''}`.toLowerCase().includes(t)) : all;
  }, [slips, slipQ]);
  const [edit, setEdit] = useState<PackingSlip | null>(null);
  const [last, setLast] = useState<PackingSlip | null>(null);
  const [parties, setParties] = useState<Party[]>([]);
  const [busyShops, setBusyShops] = useState<string[]>([]);
  const [newParty, setNewParty] = useState<PartyForm | null>(null);
  const [retSlip, setRetSlip] = useState('');
  const [retBy, setRetBy] = useState<Record<string, string>>({});

  useEffect(() => { loadSlipsAll().then(setAllSlips).catch(() => { /* optional */ }); loadParties().then(setParties).catch(() => { /* optional */ }); loadIndex().then(ix => setBusyShops(Object.keys(ix))).catch(() => { /* optional */ }); loadCompany().then(setCompany).catch(() => { /* optional */ }); }, []);
  // Showroom list = ERP showrooms + every shop already uploaded from Busy (same name → same stock)
  const shopList = useMemo(() => {
    const seen = new Set<string>(); const out: string[] = [];
    [...showrooms.map(x => String(x.showroom_name || '').trim()), ...busyShops].forEach(n => { const k = n.toLowerCase().replace(/[^a-z0-9]+/g, ''); if (n && !seen.has(k)) { seen.add(k); out.push(n); } });
    return out.sort((a, b) => a.localeCompare(b));
  }, [showrooms, busyShops]);
  const partyRec = parties.find(x => x.name === party.trim());
  useEffect(() => { if (!showroom && shopList[0]) setShowroom(shopList[0]); }, [shopList, showroom]);

  // already put on the slip from this batch (so the same pieces cannot be added twice)
  // one row per Batch × Size that still has stock → qty typed straight into the row
  const stockRows = useMemo(() => {
    const out: { key: string; r: any; size: string; left: number }[] = [];
    readyList.forEach(r => {
      const m = godownSizes(r); const keys = Object.keys(m).length ? Object.keys(m).sort(sortSizes) : [NO_SIZE];
      keys.forEach(k => { const have = Object.keys(m).length ? m[k] : Math.floor(num(r.ready_pieces)); const left = have; if (left > 0) out.push({ key: `${r.batch_code}|${k}`, r, size: k, left }); });
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyList, godownSizes]);
  const byKey = useMemo(() => new Map(stockRows.map(x => [x.key, x])), [stockRows]);
  const labelOf = (x: { r: any }) => `${nameFor(names, x.r.batch_code) || x.r.model_name} · ${designOf(x.r)}`;
  const hay = (x: { r: any; size: string }) => `${x.r.batch_code} ${nameFor(names, x.r.batch_code)} ${x.r.model_name} ${designOf(x.r)} ${colorOf(x.r)} ${x.size}`.toLowerCase();
  const suggest = (i: number) => {
    const t = (rows[i]?.q || '').trim().toLowerCase();
    if (!t) return [];
    const used = new Set(rows.map((r, j) => (j !== i ? r.key : '')).filter(Boolean));
    const toks = t.split(/\s+/);
    return stockRows.filter(x => !used.has(x.key) && (!catF || catOf(cats, x.r.batch_code) === catF) && (kind !== 'Move' || catOf(cats, x.r.batch_code) !== moveTo) && toks.every(tk => hay(x).includes(tk)))
      .sort((a, b) => labelOf(a).localeCompare(labelOf(b)) || colorOf(a.r).localeCompare(colorOf(b.r)) || sortSizes(a.size, b.size) || String(a.r.batch_code).localeCompare(String(b.r.batch_code))).slice(0, 14);
  };
  const pick = (i: number, x: { key: string; r: any }) => {
    setRows(prev => { const n = [...prev]; n[i] = { q: labelOf(x), key: x.key, qty: '' }; if (i === n.length - 1) n.push(blank()); return n; });
    setOpenRow(-1);
    setTimeout(() => qtyRefs.current[i]?.focus(), 0);
  };
  const removeRow = (i: number) => setRows(prev => { const n = prev.filter((_, j) => j !== i); if (n.length === 0 || n[n.length - 1].key) n.push(blank()); return n; });
  const picked = rows.map(r => ({ r, x: r.key ? byKey.get(r.key) : undefined })).filter(p => p.x && Math.floor(num(p.r.qty)) > 0).map(p => {
    const x = p.x!; const rt = rateFor(infoOf(x.r), x.size);
    const line: SlipLine = { batch: x.r.batch_code, model: x.r.model_name || '-', design: designOf(x.r), color: colorOf(x.r), size: x.size, qty: Math.floor(num(p.r.qty)), mrp: rt.mrp || 0, rate: rt.price || 0 };
    return { key: x.key, line };
  });
  const cart: SlipLine[] = kind === 'Order' ? oLines : picked.map(p => p.line);
  const goodsNow = Math.round(cart.reduce((a, l) => a + l.qty * (l.rate || 0), 0) * 100) / 100;
  const discPct = discMode === 'pct' ? Math.min(100, Math.max(0, num(disc))) : 0;
  const discAmt = discMode === 'pct' ? Math.round(goodsNow * discPct) / 100 : Math.max(0, num(disc));
  const extras = { discount: discAmt, freight: Math.max(0, num(freight)), other: Math.max(0, num(other)), gstPct: num(gstPct) };
  const totals = slipTotals({ lines: cart, ...extras });
  const resetBill = () => { setOLines([]); setRows([blank()]); setDisc(''); setDiscMode('amt'); setFreight(''); setOther(''); setOtherLbl(''); setGstPct('0'); setTransport(''); setLr(''); setBundles(''); };

  const cartPcs = cart.reduce((a, l) => a + l.qty, 0);
  const dest = kind === 'Showroom' ? showroom : kind === 'Move' ? moveTo : party.trim();
  const isOrder = kind === 'Order';
  const isRet = kind === 'Return';

  const billSlips = slips.filter(x => x.kind === 'Bill');
  const retDone = useMemo(() => returnedMap(slips), [slips]);
  const billSel = billSlips.find(x => x.no === retSlip);
  const left = (b: PackingSlip, l: SlipLine) => l.qty - (retDone.get(`${b.no}|${l.batch}|${l.size}`) || 0);

  const createReturn = once('PackingSlipPanel.tsx:createReturn:150', async () => {
    if (isLockedDate(date || todayStr())) return notify(lockMessage(date || todayStr()), 'err');
    if (!billSel) return notify('எந்த Bill Slip-க்கான Return என்று தேர்வு செய்யவும்.', 'err');
    const lines: SlipLine[] = [];
    billSel.lines.forEach((l, i) => { const q = Math.max(0, Math.floor(num(retBy[String(i)]))); if (q > left(billSel, l)) throw new Error('over'); if (q > 0) lines.push({ ...l, qty: q }); });
    if (lines.length === 0) return notify('திரும்பிய Pcs உள்ளிடவும்.', 'err');
    setBusy(true);
    try {
      const slip = await addSlip(no => ({ no: no.replace('PS-', 'RT-'), date: date || todayStr(), kind: 'Return', party: billSel.party, partyPhone: billSel.partyPhone, partyGst: billSel.partyGst, note: note.trim(), ref: billSel.no, lines, by: String(user?.full_name || user?.username || ''), at: new Date().toISOString() }));
      // put the pieces back into the godown (same batch row; created again if it was fully used)
      const byBatch = new Map<string, SlipLine[]>(); lines.forEach(l => byBatch.set(l.batch, [...(byBatch.get(l.batch) || []), l]));
      for (const [batch, ls] of byBatch) {
        const add = ls.reduce((a, l) => a + l.qty, 0);
        const { data: cur } = await supabase.from('pommys_ready_stock').select('*').eq('batch_code', batch).limit(1);
        const sizes: SizeMap = cur && cur[0] ? godownSizes(cur[0], Math.floor(num(cur[0].ready_pieces))) : {};
        ls.forEach(l => { sizes[l.size] = (sizes[l.size] || 0) + l.qty; });
        if (cur && cur[0]) { await adjustReady(cur[0].id, add); }
        else { const { error } = await supabase.from('pommys_ready_stock').insert([{ batch_code: batch, model_name: ls[0].model, design_no: ls[0].design, color: ls[0].color, ready_pieces: add }]); if (error) throw error; }
        try { await saveSizeUpdates({ [batch]: sizes }); } catch { notify('Size விவரம் சேமிக்க முடியவில்லை.', 'warn'); }
      }
      logAction(`Return Slip ${slip.no} (Bill ${billSel.no}): ${billSel.party} ${slipPcs(slip)} pcs`);
      notify(`✅ Return ${slip.no}: ${slipPcs(slip)} Pcs Godown-க்குத் திரும்பியது.`);
      setLast(slip); setAllSlips(x => [...x, slip]); setRetBy({}); setRetSlip(''); setNote('');
      await onDone();
    } catch (err: any) { notify('Return தோல்வி: ' + errMsg(err), 'err'); } finally { setBusy(false); }
  });

  const byName = String(user?.full_name || user?.username || '');

  /** Party Order: nothing is taken from stock; the Office approves and turns it into a Packing Slip */
  const createOrder = once('PackingSlipPanel.tsx:createOrder:179', async () => {
    if (isOffline()) return notify(OFFLINE_MSG + ' (Order Stock சரிபார்ப்புடன் Online-ல் மட்டுமே.)', 'err');
    if (cart.length === 0) return notify('Order-ல் எந்த Item-உம் இல்லை.', 'err');
    if (!partyRec) return notify('பட்டியலில் இருந்து Party-ஐத் தேர்வு செய்யவும் (அல்லது ➕ புதிய Party சேர்க்கவும்).', 'err');
    { // an item+size must not be promised more than the godown holds (colour wishes share the item's total)
      const need = new Map<string, number>(); const have = new Map<string, number>();
      oLines.forEach(l => { const x = byKey.get(`${l.batch}|${l.size}`); if (!x) return; const g = `${labelOf(x)}|${l.size}`; need.set(g, (need.get(g) || 0) + l.qty); if (!have.has(g)) have.set(g, stockRows.filter(y => labelOf(y) === labelOf(x) && y.size === l.size).reduce((a, y) => a + y.left, 0)); });
      for (const [g, n] of need) if (n > (have.get(g) || 0)) return notify(`${g.replace('|', ' Size ')}: Stock-ல் ${have.get(g) || 0} Pcs மட்டுமே உள்ளது.`, 'err');
    }
    setBusy(true);
    try {
      const o = await addOrder(no => ({ no, date: date || todayStr(), party: partyRec.name, partyPhone: partyRec.phone, partyGst: partyRec.gst, note: note.trim(), lines: cart, status: 'SUBMITTED', by: byName, byRole: normalizeRole(user?.role), at: new Date().toISOString(), ...(expected ? { expected } : {}), events: [{ t: 'CREATE', by: byName, at: new Date().toISOString() }] }));
      logAction(`Order ${o.no}: ${o.party} ${orderPcs(o)} pcs`);
      notify(`✅ Order ${o.no} பதிவானது (${orderPcs(o)} Pcs). Office Approve செய்தபின் Packing Slip ஆகும்.`);
      setLastOrder(o); resetBill(); chooseParty(''); setNote(''); setExpected('');
    } catch (err: any) { notify('Order பதிவு தோல்வி: ' + errMsg(err), 'err'); } finally { setBusy(false); }
  });

  // opened from "Sales Orders": Approve → Slip (the order rows are filled in; Office checks and creates the slip)
  useEffect(() => {
    try {
      const no = sessionStorage.getItem(PREFILL_KEY);
      if (!no) return;
      sessionStorage.removeItem(PREFILL_KEY);
      Promise.all([loadOrders(), loadSlipsAll()]).then(([all, sl]) => {
        const o = all.find(x => x.no === no);
        if (o && o.status === 'PROCESSING' && o.lockedBy === byName) { prefillDone.current = false; setFromSlips(sl); setFromOrder(o); }
        else notify('இந்த Order-ஐ எடுக்க முடியவில்லை (வேறொருவர் எடுத்திருக்கலாம்). Sales Orders-ல் பார்க்கவும்.', 'err');
      }).catch(() => notify('Order படிக்க முடியவில்லை.', 'err'));
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!fromOrder || prefillDone.current || stockRows.length === 0) return;
    prefillDone.current = true;
    const short: string[] = []; const out: BillRow[] = [];
    const put = new Map<string, number>(); const remarks: string[] = [];
    const left = new Map(orderBalance(fromOrder, fromSlips).map(b => [b.key, b.left]));
    fromOrder.lines.forEach(l => {
      const k = orderLineKey(l); const want = Math.min(l.qty, left.get(k) || 0);
      if (want <= 0) return; // already given by an earlier slip
      left.set(k, (left.get(k) || 0) - want);
      const x = byKey.get(`${l.batch}|${l.size}`);
      const same = stockRows.filter(y => String(y.r.model_name) === l.model && designOf(y.r) === l.design && y.size === l.size).sort((a, b) => b.left - a.left);
      // a colour wish, or pieces booked in production (now ready, maybe in another batch), may be filled from any colour of the same item
      const flexible = !!l.pref || l.src === 'WIP' || !x;
      const order = flexible ? [...(x ? [x] : []), ...same.filter(y => !x || y.key !== x.key)] : [x!];
      const nm = `${l.model} ${l.design === '-' ? '' : l.design} ${l.size}`;
      if (order.length === 0) { short.push(`${nm} ×${want} (${l.src === 'WIP' ? 'இன்னும் Production-ல் / Stock வரவில்லை' : 'Stock இல்லை'})`); return; }
      let need = want;
      for (const y of order) { const room = y.left - (put.get(y.key) || 0); const t = Math.min(need, Math.max(0, room)); if (t > 0) { put.set(y.key, (put.get(y.key) || 0) + t); need -= t; } if (need <= 0) break; }
      if (need > 0) short.push(`${nm}: ${want} வேண்டும், ${want - need} மட்டுமே கிடைத்தது${l.src === 'WIP' ? ' (மீதி Production-ல்)' : ''}`);
      if (l.pref) short.push(`${nm}: Colour விருப்பம் "${l.pref}" — Colour-ஐ சரிபார்க்கவும்`);
      if (l.remark) remarks.push(`${nm}: ${l.remark}`);
    });
    put.forEach((qn, key) => { const y = byKey.get(key)!; out.push({ q: labelOf(y), key, qty: String(qn) }); });
    if (fromOrder.kind === 'INDENT') { setKind('Showroom'); setShowroom(fromOrder.showroom || fromOrder.party); } else { setKind('Bill'); chooseParty(fromOrder.party); }
    setDate(todayStr()); setNote(`Order ${fromOrder.no}${fromOrder.note ? ' — ' + fromOrder.note : ''}${remarks.length ? ' | ' + remarks.join('; ') : ''}`);
    setRows([...out, blank()]);
    if (short.length) notify('⚠️ கவனிக்க — qty தானாகக் குறைக்கப்பட்டது / சரிபார்க்கவும்:\n' + short.join('\n'), 'warn');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromOrder, fromSlips, stockRows]);
  const dropFromOrder = async () => {
    if (fromOrder) { try { await releaseOrder(fromOrder.no, byName); } catch { /* ignore */ } }
    setFromOrder(null); resetBill(); chooseParty(''); setNote(''); notify('Order விடுவிக்கப்பட்டது (Pending-ல் மீண்டும் உள்ளது).');
  };

  /** Stock மாற்றம்: Central Godown-ல் உள்ள எந்த Item / எந்த Qty-ஐயும் வேறு Stock பிரிவுக்கு மாற்றும் (Slip No / Print இல்லை) */
  const createMove = once('PackingSlipPanel.tsx:createMove:247', async () => {
    if (isLockedDate(date || todayStr())) return notify(lockMessage(date || todayStr()), 'err');
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    if (cart.length === 0) return notify('மாற்ற வேண்டிய Item-ஐத் தேர்வு செய்யவும்.', 'err');
    setBusy(true);
    const undo: (() => Promise<void>)[] = [];
    try {
      const fresh = await loadStockCats();
      const groups = new Map<string, SlipLine[]>();
      cart.forEach(l => groups.set(l.batch, [...(groups.get(l.batch) || []), l]));
      let moved = 0;
      for (const [batch, ls] of groups) {
        const row = readyList.find(r => r.batch_code === batch);
        if (!row) throw new Error(`Batch ${batch} கிடைக்கவில்லை.`);
        const { data: curA, error: ce } = await supabase.from('pommys_ready_stock').select('*').eq('id', row.id).limit(1);
        if (ce || !curA || !curA[0]) throw ce || new Error(`Batch ${batch} கிடைக்கவில்லை.`);
        const cur = curA[0]; const have = Math.floor(num(cur.ready_pieces)); const av = godownSizes(cur, have);
        const take: SizeMap = {}; ls.forEach(l => { take[l.size] = (take[l.size] || 0) + l.qty; });
        for (const k of Object.keys(take)) if (take[k] > (av[k] || 0)) throw new Error(`${batch} Size ${k === NO_SIZE ? '—' : k}: ${av[k] || 0} Pcs மட்டுமே உள்ளது.`);
        const pcs = sumSizes(take);
        if (pcs >= have) {
          // the whole batch row moves → only its Stock பிரிவு changes
          const before = catOf(fresh, batch);
          await saveStockCats({ [batch]: moveTo }); undo.push(async () => { await saveStockCats({ [batch]: before }); });
        } else {
          // part of the batch moves → a child row (-P1, -P2 …) is made / topped-up in the new Stock பிரிவு
          const base = String(batch).replace(/(-P\d*)+$/, '');
          const { data: sib } = await supabase.from('pommys_ready_stock').select('*').like('batch_code', `${base}-P%`);
          const kids = (sib || []) as any[];
          const kid = kids.find(k => k.batch_code !== batch && catOf(fresh, k.batch_code) === moveTo && String(k.design_no || '') === String(cur.design_no || '') && String(k.color || '') === String(cur.color || '') && String(k.model_name || '') === String(cur.model_name || ''));
          const kidSizes: SizeMap = kid ? { ...godownSizes(kid, Math.floor(num(kid.ready_pieces))) } : {};
          Object.keys(take).forEach(k => { kidSizes[k] = (kidSizes[k] || 0) + take[k]; });
          const rest: SizeMap = {}; Object.keys(av).forEach(k => { rest[k] = av[k] - (take[k] || 0); });
          let kidCode = kid ? String(kid.batch_code) : '';
          if (kid) {
            await adjustReady(kid.id, pcs);
            undo.push(async () => { await adjustReady(kid.id, -pcs); });
          } else {
            const taken = new Set<string>(kids.map(k => String(k.batch_code)));
            let n = 1; while (taken.has(`${base}-P${n}`) || `${base}-P${n}` === batch) n++;
            kidCode = `${base}-P${n}`;
            const { data: ins, error } = await supabase.from('pommys_ready_stock').insert([{ batch_code: kidCode, model_name: cur.model_name, design_no: cur.design_no, color: cur.color, ready_pieces: pcs }]).select('id');
            if (error) throw error;
            const newId = ins && ins[0] ? ins[0].id : null;
            undo.push(async () => { if (newId != null) await supabase.from('pommys_ready_stock').delete().eq('id', newId); else await supabase.from('pommys_ready_stock').delete().eq('batch_code', kidCode); });
          }
          await adjustReady(cur.id, -pcs);
          undo.push(async () => { await adjustReady(cur.id, pcs); });
          await saveStockCats({ [kidCode]: moveTo });
          try { await saveSizeUpdates({ [batch]: rest, [kidCode]: kidSizes }); } catch { notify('Size விவரம் சேமிக்க முடியவில்லை (Pcs சரியாக மாறியுள்ளது).', 'warn'); }
        }
        moved += pcs;
      }
      logAction(`Stock மாற்றம்: ${moved} pcs → ${moveTo} (${cart.map(l => `${l.batch} ${l.size} ×${l.qty}`).join(', ')})`);
      notify(`✅ ${moved} Pcs → ${moveTo}-க்கு மாற்றப்பட்டது.`);
      resetBill(); setNote('');
      try { await onDone(); } finally { /* list refresh */ }
    } catch (err: any) {
      for (const u of undo.reverse()) { try { await u(); } catch { logAction('⚠️ Rollback முழுமையடையவில்லை — Stock / Slip-ஐச் சரிபார்க்கவும்'); } }
      notify('Stock மாற்றம் தோல்வி (எதுவும் மாறவில்லை): ' + errMsg(err), 'err');
    } finally { setBusy(false); }
  });

  const create = once('PackingSlipPanel.tsx:create:309', async () => {
    if (isLockedDate(date || todayStr())) return notify(lockMessage(date || todayStr()), 'err');
    if (kind === 'Move') return createMove();
    if (kind === 'Order') return createOrder();
    if (isOffline()) return notify(OFFLINE_MSG + ' (Stock குறைவதால் Slip Online-ல் மட்டுமே.)', 'err');
    if (cart.length === 0) return notify('Slip-ல் எந்த Item-உம் இல்லை.', 'err');
    if (kind === 'Bill' && !partyRec) return notify('பட்டியலில் இருந்து Party-ஐத் தேர்வு செய்யவும் (அல்லது புதிய Party சேர்க்கவும்).', 'err');
    if (!dest) return notify(kind === 'Showroom' ? 'Showroom தேர்வு செய்யவும்.' : 'Party பெயர் உள்ளிடவும்.', 'err');
    setBusy(true);
    const done: { id: any; prev: number; batch: string; prevSizes: SizeMap }[] = [];
    let challan = '';
    try {
      // 1) fresh read + validate everything before touching stock
      const groups = new Map<string, SlipLine[]>();
      cart.forEach(l => groups.set(l.batch, [...(groups.get(l.batch) || []), l]));
      const plan: { cur: any; avail: SizeMap; take: SizeMap; pcs: number }[] = [];
      for (const [batch, ls] of groups) {
        const row = readyList.find(r => r.batch_code === batch);
        if (!row) throw new Error(`Batch ${batch} கிடைக்கவில்லை.`);
        const { data: cur, error: ce } = await supabase.from('pommys_ready_stock').select('*').eq('id', row.id).limit(1);
        if (ce || !cur || !cur[0]) throw ce || new Error(`Batch ${batch} கிடைக்கவில்லை.`);
        const have = Math.floor(num(cur[0].ready_pieces)); const av = godownSizes(cur[0], have);
        const take: SizeMap = {}; ls.forEach(l => { take[l.size] = (take[l.size] || 0) + l.qty; });
        for (const k of Object.keys(take)) if (take[k] > (av[k] || 0)) throw new Error(`${batch} Size ${k === NO_SIZE ? '—' : k}: Godown-ல் ${av[k] || 0} Pcs மட்டுமே உள்ளது.`);
        const p = sumSizes(take); if (p > have) throw new Error(`${batch}: Godown-ல் ${have} Pcs மட்டுமே உள்ளது.`);
        plan.push({ cur: cur[0], avail: av, take, pcs: p });
      }
      // 1b) order → slip: the order must still be ours and must not already have a slip
      if (fromOrder) {
        const o = (await loadOrders()).find(x => x.no === fromOrder.no);
        if (!o || o.status !== 'PROCESSING' || o.lockedBy !== byName) throw new Error(`Order ${fromOrder.no} இப்போது உங்களிடம் இல்லை (மாற்றப்பட்டது / வேறொருவர் எடுத்தார்).`);
        if (orderBalance(o, await loadSlipsAll()).every(b => b.left === 0)) throw new Error(`Order ${fromOrder.no} முழுவதும் ஏற்கனவே அனுப்பப்பட்டுவிட்டது.`);
      }
      // 2) slip number from the latest file
      const slip = await addSlip(no => ({ no, date: date || todayStr(), kind: kind as SlipKind, ...(fromOrder ? { orderNo: fromOrder.no } : {}), party: dest, ...(kind === 'Bill' && partyRec ? { partyPhone: partyRec.phone, partyGst: partyRec.gst } : {}), note: note.trim(), ...(totals.discount ? { discount: totals.discount, ...(discPct ? { discountPct: discPct } : {}) } : {}), ...(totals.freight ? { freight: totals.freight } : {}), ...(totals.other ? { other: totals.other, otherLabel: otherLbl.trim() || 'Other charges' } : {}), ...(extras.gstPct ? { gstPct: extras.gstPct } : {}), ...(transport.trim() ? { transport: transport.trim() } : {}), ...(lr.trim() ? { lr: lr.trim() } : {}), ...(bundles.trim() ? { bundles: bundles.trim() } : {}), lines: cart.map(l => ({ ...l, size: l.size === NO_SIZE ? '-' : l.size })), by: String(user?.full_name || user?.username || ''), at: new Date().toISOString() }));
      challan = slip.no;
      // 3) reduce stock (and write the showroom transfer rows for Showroom slips); undo everything if anything fails
      for (const p of plan) {
        if (kind === 'Showroom') {
          const rows = Object.keys(p.take).filter(k => p.take[k] > 0).map(k => ({
            challan_no: challan, transfer_date: slip.date, showroom_name: dest, batch_code: p.cur.batch_code, design_no: p.cur.design_no || '-', color: p.cur.color || '-',
            model_name: p.cur.model_name || '-', size_details: k === NO_SIZE ? '-' : `Size ${k}`, transferred_pieces: p.take[k], status: 'Transferred to Showroom'
          }));
          const { error } = await supabase.from('pommys_showroom_transfers').insert(rows);
          if (error) throw error;
        }
        let ue: any = null; try { await adjustReady(p.cur.id, -p.pcs); } catch (e) { ue = e; }
        if (ue) { if (kind === 'Showroom') await supabase.from('pommys_showroom_transfers').delete().eq('challan_no', challan).eq('batch_code', p.cur.batch_code); throw ue; }
        done.push({ id: p.cur.id, prev: p.pcs, batch: p.cur.batch_code, prevSizes: p.avail });
        const rest: SizeMap = {}; Object.keys(p.avail).forEach(k => { rest[k] = p.avail[k] - (p.take[k] || 0); });
        try { await saveSizeUpdates({ [p.cur.batch_code]: rest }); } catch { notify('Size விவரம் சேமிக்க முடியவில்லை (Pcs சரியாக குறைந்துள்ளது).', 'warn'); }
      }
      rememberName('transport', transport);
      logAction(`Packing Slip ${challan}: ${kind === 'Bill' ? 'Bill' : 'Transfer'} → ${dest} ${slipPcs(slip)} pcs (${fmtSizes(Object.fromEntries(plan.flatMap(p => Object.entries(p.take))))})`);
      notify(`✅ Packing Slip ${challan}: ${slipPcs(slip)} Pcs → ${dest}. Godown Stock குறைந்தது.`);
      if (fromOrder) { try { await markOrderBilled(fromOrder.no, slip.no, byName); } catch { notify(`Slip ${slip.no} உருவானது; Order நிலை Sales Orders-ல் தானாகச் சரியாகும்.`, 'warn'); } setFromOrder(null); }
      setLast(slip); setAllSlips(s => [...s, slip]); resetBill(); setNote('');
      await onDone();
    } catch (err: any) {
      // undo stock already reduced; the half-written slip (if any) is removed too
      for (const d of done) { try { await adjustReady(d.id, d.prev); await saveSizeUpdates({ [d.batch]: d.prevSizes }); } catch { logAction('⚠️ Rollback முழுமையடையவில்லை — Stock / Slip-ஐச் சரிபார்க்கவும்'); } }
      if (challan) { try { await supabase.from('pommys_showroom_transfers').delete().eq('challan_no', challan); } catch { /* */ } try { const { readJson, writeJson } = await import('../lib/masterStore'); const j: any = await readJson<any>('store/slips.json'); await writeJson('store/slips.json', { slips: (j.slips || []).filter((s: any) => s.no !== challan) }); } catch { /* */ } }
      notify('Packing Slip தோல்வி (Stock மாறவில்லை): ' + errMsg(err), 'err');
    } finally { setBusy(false); }
  });

  // ---- history: view / edit / delete (Admin: at once, others: Admin approval)
  const who = () => String(user?.full_name || user?.username || '');
  const reloadSlips = async () => { try { setAllSlips(await loadSlipsAll()); } catch { /* optional */ } await onDone(); };
  const delSlip = once('PackingSlipPanel.tsx:delSlip:377', async (s: PackingSlip) => {
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    const effect = s.kind === 'Return' ? `Godown-ல் இருந்து ${slipPcs(s)} Pcs குறையும்` : `${slipPcs(s)} Pcs Godown-க்குத் திரும்பச் சேரும்${s.kind === 'Showroom' ? '; Showroom Transfer-ம் நீங்கும்' : ''}`;
    if (!window.confirm(isAdmin(user) ? `Slip ${s.no} (${s.party}) Delete செய்யவா?\n${effect}.` : `Slip ${s.no} Delete செய்ய Admin-இடம் கோரிக்கை அனுப்பவா?\n(Admin ஒப்புதலுக்குப் பிறகு ${effect}.)`)) return;
    setBusy(true);
    try {
      const op: SlipOp = { t: 'delete', no: s.no, by: who() };
      const r = await submitChange(user, { action: 'delete', table: SLIP_TABLE, rowId: s.no, label: `Packing Slip ${s.no} — ${s.party} (${slipPcs(s)} Pcs)`, changes: { 'மாற்றம்': `Slip நீக்கம்: ${effect}`, _op: op } });
      logAction(`Packing Slip ${s.no} Delete ${r === 'done' ? 'செய்யப்பட்டது' : 'கோரிக்கை'}`);
      notify(r === 'done' ? `✅ Slip ${s.no} நீக்கப்பட்டது; ${effect}.` : `📨 Delete கோரிக்கை Admin ஒப்புதலுக்கு அனுப்பப்பட்டது.`, r === 'done' ? 'ok' : 'info');
      if (r === 'done') { if (last?.no === s.no) setLast(null); await reloadSlips(); }
    } catch (err: any) { notify('Delete தோல்வி: ' + errMsg(err), 'err'); } finally { setBusy(false); }
  });
  type EditForm = { date: string; party: string; note: string; transport: string; lr: string; bundles: string; dMode: 'amt' | 'pct'; disc: string; freight: string; other: string; otherLbl: string; gst: string; qty: Record<string, string> };
  const [ef, setEf] = useState<EditForm | null>(null);
  const startEdit = (s: PackingSlip) => {
    const q: Record<string, string> = {}; s.lines.forEach(l => { q[lineKey(l)] = String(l.qty); });
    setEf({ date: s.date, party: s.party, note: s.note || '', transport: s.transport || '', lr: s.lr || '', bundles: s.bundles || '', dMode: s.discountPct ? 'pct' : 'amt', disc: s.discountPct ? String(s.discountPct) : s.discount ? String(s.discount) : '', freight: s.freight ? String(s.freight) : '', other: s.other ? String(s.other) : '', otherLbl: s.otherLabel || '', gst: String(s.gstPct || 0), qty: q });
    setEdit(s);
  };
  const editLines = (s: PackingSlip, f: EditForm) => s.lines.map(l => ({ ...l, qty: s.kind === 'Return' ? l.qty : Math.max(0, Math.floor(num(f.qty[lineKey(l)]))) })).filter(l => l.qty > 0);
  const editCalc = (s: PackingSlip, f: EditForm) => {
    const lines = editLines(s, f);
    const goods = Math.round(lines.reduce((a, l) => a + l.qty * (l.rate || 0), 0) * 100) / 100;
    const pct = f.dMode === 'pct' ? Math.min(100, Math.max(0, num(f.disc))) : 0;
    const discount = f.dMode === 'pct' ? Math.round(goods * pct) / 100 : Math.max(0, num(f.disc));
    return { lines, pct, discount, totals: slipTotals({ lines, discount, freight: Math.max(0, num(f.freight)), other: Math.max(0, num(f.other)), gstPct: num(f.gst) }) };
  };
  const saveEdit = once('PackingSlipPanel.tsx:saveEdit:405', async () => {
    if (!edit || !ef) return;
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    const s = edit; const c = editCalc(s, ef);
    if (!ef.date) return notify('Date தேவை.', 'err');
    if (s.kind !== 'Return' && !ef.party.trim()) return notify(s.kind === 'Showroom' ? 'Showroom தேர்வு செய்யவும்.' : 'Party தேர்வு செய்யவும்.', 'err');
    if (s.kind !== 'Return' && c.lines.length === 0) return notify('எல்லா வரிகளையும் 0 ஆக்க முடியாது. Slip-ஐ Delete செய்யவும்.', 'err');
    const patch: SlipPatch = {};
    if (ef.date !== s.date) patch.date = ef.date;
    if ((ef.note.trim()) !== (s.note || '')) patch.note = ef.note.trim();
    if (s.kind !== 'Return') {
      if (ef.party.trim() !== s.party) { patch.party = ef.party.trim(); if (s.kind === 'Bill') { const pr = parties.find(x => x.name === ef.party.trim()); patch.partyPhone = pr?.phone || ''; patch.partyGst = pr?.gst || ''; } }
      if (ef.transport.trim() !== (s.transport || '')) patch.transport = ef.transport.trim();
      if (ef.lr.trim() !== (s.lr || '')) patch.lr = ef.lr.trim();
      if (ef.bundles.trim() !== (s.bundles || '')) patch.bundles = ef.bundles.trim();
      if (c.discount !== (s.discount || 0)) patch.discount = c.discount;
      if (c.pct !== (s.discountPct || 0)) patch.discountPct = c.pct;
      if (Math.max(0, num(ef.freight)) !== (s.freight || 0)) patch.freight = Math.max(0, num(ef.freight));
      if (Math.max(0, num(ef.other)) !== (s.other || 0)) patch.other = Math.max(0, num(ef.other));
      if (ef.otherLbl.trim() !== (s.otherLabel || '')) patch.otherLabel = ef.otherLbl.trim() || 'Other charges';
      if (num(ef.gst) !== (s.gstPct || 0)) patch.gstPct = num(ef.gst);
    }
    const qty: Record<string, number> = {};
    if (s.kind !== 'Return') s.lines.forEach(l => { const k = lineKey(l); const n = Math.max(0, Math.floor(num(ef.qty[k]))); if (n !== l.qty) qty[k] = n; });
    // a % discount follows the goods value, so it is re-calculated when the Qty changes
    if (Object.keys(qty).length && c.pct && !('discount' in patch)) patch.discount = c.discount;
    if (Object.keys(patch).length === 0 && Object.keys(qty).length === 0) { setEdit(null); setEf(null); return; }
    setBusy(true);
    try {
      const op: SlipOp = { t: 'edit', no: s.no, by: who(), patch, ...(Object.keys(qty).length ? { qty } : {}) };
      const r = await submitChange(user, { action: 'update', table: SLIP_TABLE, rowId: s.no, label: `Packing Slip ${s.no} — ${s.party}`, changes: { 'மாற்றம்': describeEdit(s, patch, qty), _op: op } });
      logAction(`Packing Slip ${s.no} Edit ${r === 'done' ? 'செய்யப்பட்டது' : 'கோரிக்கை'}: ${describeEdit(s, patch, qty)}`);
      notify(r === 'done' ? `✅ Slip ${s.no} மாற்றப்பட்டது${Object.keys(qty).length ? '; Godown Stock சரிசெய்யப்பட்டது' : ''}.` : `📨 Edit கோரிக்கை Admin ஒப்புதலுக்கு அனுப்பப்பட்டது. Admin Approve செய்தபின் நடக்கும்.`, r === 'done' ? 'ok' : 'info');
      setEdit(null); setEf(null);
      if (r === 'done') { setLast(l => (l?.no === s.no ? null : l)); await reloadSlips(); }
    } catch (err: any) { notify('Edit தோல்வி: ' + errMsg(err), 'err'); } finally { setBusy(false); }
  });

  const slipButtons = (s: PackingSlip) => (
    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
      <button type="button" aria-label={`Slip CSV ${s.no}`} onClick={() => slipCsv(s)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '12px' }}>⬇️ CSV</button>
      <button type="button" aria-label={`Slip Excel ${s.no}`} onClick={() => slipXlsx(s)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '12px', background: '#dcfce7', color: '#166534' }}>⬇️ Excel</button>
    </div>
  );
  const slipDoc = (s: PackingSlip): ShareDoc => {
    const t = slipTotals(s); const m2 = (n: number) => n.toFixed(2);
    const pr = parties.find(x => x.name === s.party);
    const buyer = s.kind === 'Bill' ? partyLines({ ...(pr || {}), phone: pr?.phone || s.partyPhone || '', gst: pr?.gst || s.partyGst || '' }) : [];
    const toLine = `${s.kind === 'Bill' ? 'To' : 'Showroom'}: ${s.party}`;
    const meta = [s.orderNo && `Order: ${s.orderNo}`, s.transport && `Transport: ${s.transport}`, s.lr && `LR / Vehicle: ${s.lr}`, s.bundles && `Bundles: ${s.bundles}`].filter(Boolean).join(' • ');
    const gstLines = gstSplit(t.gst, s.gstPct || 0, company.gst, pr?.gst || s.partyGst).parts.map(g => `${g.label}: ₹ ${m2(g.amount)}`);
    const money = t.goods > 0;
    return {
      title: `Packing Slip ${s.no}`, subtitle: `${s.party} • ${fmtDate(s.date)}`,
      header: company.name ? [...companyLines(company), toLine, ...buyer, ...(meta ? [meta] : [])] : [toLine, ...buyer, ...(meta ? [meta] : [])],
      headers: ['S.N', 'Local Name', 'Item', 'Design', 'Colour', 'Size', 'Qty', 'Rate ₹', 'Amount ₹'],
      rows: s.lines.map((l, i) => [i + 1, nameFor(names, l.batch) || '-', l.model, l.design === '-' ? '' : l.design, l.color === '-' ? '' : l.color, l.size === NO_SIZE || l.size === '-' ? '—' : l.size, l.qty, l.rate || '-', l.rate ? m2(l.qty * l.rate) : '-']),
      footer: [`மொத்தம்: ${slipPcs(s)} Pcs`,
        ...(money ? [`Goods value: ₹ ${m2(t.goods)}`, ...(t.discount ? [`Discount${s.discountPct ? ` (${s.discountPct}%)` : ''}: − ₹ ${m2(t.discount)}`] : []), ...(t.freight ? [`Freight: ₹ ${m2(t.freight)}`] : []), ...(t.other ? [`${s.otherLabel || 'Other charges'}: ₹ ${m2(t.other)}`] : []), ...gstLines, ...(t.roundOff ? [`Round off: ₹ ${m2(t.roundOff)}`] : []), `GRAND TOTAL: ₹ ${m2(t.grand)}`, rupeesInWords(t.grand)] : []),
        ...(s.note ? [`Note: ${s.note}`] : []), DECLARATION],
      terms: s.kind === 'Return' ? undefined : termsOf(company),
      signatures: ['Prepared by', 'Checked by', "Receiver's signature", `For ${company.name || 'Company'} — Authorised signatory`]
    };
  };

  return (
    <div style={styles.card}>
      {fromOrder && (
        <div style={{ marginBottom: 12, border: '2px solid #2563eb', background: '#eff6ff', borderRadius: 8, padding: '10px 12px', display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ fontSize: 13 }}><b>📝 Order {fromOrder.no}</b> → Packing Slip • {fromOrder.party} • {orderPcs(fromOrder)} Pcs (₹ {orderValue(fromOrder).toFixed(2)})<div style={{ fontSize: 11, color: '#475569' }}>Rows நிரப்பப்பட்டுள்ளன. சரிபார்த்து (Discount / GST / Transport சேர்த்து) "Packing Slip உருவாக்கு" அழுத்தவும். இப்போது Stock குறையும்.</div></div>
          <button type="button" aria-label="Release Order" onClick={dropFromOrder} style={{ ...styles.secondaryBtn, padding: '6px 12px' }}>↩️ Order-ஐ விடு</button>
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', paddingBottom: 12, borderBottom: '1px solid #e2e8f0', marginBottom: 12 }}>
        <div>
          {company.name ? <>
            <div style={{ fontSize: 20, fontWeight: 'bold', color: '#0f172a' }}>{company.name}</div>
            <div style={{ fontSize: 12, color: '#475569' }}>{[company.address, company.city].filter(Boolean).join(', ')}</div>
            <div style={{ fontSize: 12, color: '#475569' }}>{[company.gst && `GSTIN: ${company.gst}`, company.phone && `Mobile: ${company.phone}`, company.email].filter(Boolean).join(' • ')}</div>
          </> : <div style={{ fontSize: 13, color: '#b45309' }}>⚠️ Company பெயர் / முகவரி / GST இன்னும் சேர்க்கவில்லை — Bill-ன் மேலே வர இதை நிரப்பவும்.</div>}
          {isAdmin(user) && <button type="button" aria-label="Edit Company" onClick={() => { setCoForm(company); setCoEdit(v => !v); }} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 12, marginTop: 6 }}>✏️ Company விவரம்</button>}
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontWeight: 'bold', color: '#0f172a' }}>📦 PACKING SLIP / BILL</div>
          <div style={{ fontSize: 12, color: '#475569', margin: '2px 0 6px' }}>Slip No: <b>{kind === 'Move' ? '— (Slip இல்லை)' : isOrder ? '— (Order No சமர்ப்பித்ததும் வரும்)' : isRet ? nextSlipNo(allSlips).replace('PS-', 'RT-') : nextSlipNo(allSlips)}</b></div>
          <input aria-label="Slip Date" type="date" value={date} onChange={e => setDate(e.target.value)} style={{ ...styles.input, width: 160 }} />
        </div>
      </div>
      {coEdit && (
        <div style={{ border: '2px solid #bfdbfe', background: '#f8fbff', borderRadius: 10, padding: 12, marginBottom: 12 }}>
          <b>🏢 Company விவரம் (Bill-ன் மேலே அச்சாகும்)</b>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginTop: 8 }}>
            <div><label style={styles.label}>Company பெயர் *</label><input aria-label="Company Name" value={coForm.name} onChange={e => setCoForm({ ...coForm, name: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>முகவரி</label><input aria-label="Company Address" value={coForm.address} onChange={e => setCoForm({ ...coForm, address: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>ஊர் / Pincode</label><input aria-label="Company City" value={coForm.city} onChange={e => setCoForm({ ...coForm, city: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>GSTIN</label><input aria-label="Company GST" maxLength={15} value={coForm.gst} onChange={e => setCoForm({ ...coForm, gst: e.target.value.toUpperCase() })} style={styles.input} /></div>
            <div><label style={styles.label}>Mobile</label><input aria-label="Company Phone" value={coForm.phone} onChange={e => setCoForm({ ...coForm, phone: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>Email</label><input aria-label="Company Email" value={coForm.email} onChange={e => setCoForm({ ...coForm, email: e.target.value })} style={styles.input} /></div>
          </div>
          <label style={{ ...styles.label, marginTop: 10 }}>Terms &amp; conditions (ஒவ்வொரு வரியும் தனி விதி; காலியாக விட்டால் standard வாசகங்கள்; {'{city}'} = உங்கள் ஊர்)</label>
          <textarea aria-label="Company Terms" rows={4} value={coForm.terms} placeholder={'Goods once sold will not be taken back or exchanged.\nSubject to {city} jurisdiction only. E. & O.E.'} onChange={e => setCoForm({ ...coForm, terms: e.target.value })} style={{ ...styles.input, width: '100%' }} />
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button type="button" aria-label="Save Company" style={{ ...styles.successBtn, padding: '8px 16px' }} onClick={async () => { try { setCompany(await saveCompany(coForm)); setCoEdit(false); notify('✅ Company விவரம் சேமிக்கப்பட்டது.'); } catch (err: any) { notify(errMsg(err), 'err'); } }}>💾 சேமி</button>
            <button type="button" style={styles.secondaryBtn} onClick={() => setCoEdit(false)}>ரத்து</button>
          </div>
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '12px', marginBottom: '12px' }}>
        <div>
          <label style={styles.label}>Slip Type</label>
          <select aria-label="Slip Type" value={kind} onChange={e => setKind(e.target.value as SlipKind | 'Move' | 'Order')} style={styles.input}>
            {<option value="Showroom">🚚 Showroom Transfer</option>}
            {<option value="Move">🔁 Stock மாற்றம் (Main / Online / Existing / Others)</option>}
            {<option value="Bill">🧾 Party Bill (நேரடி விற்பனை)</option>}
            {<option value="Return">↩️ Return (Party Bill திரும்பியது)</option>}
          </select>
        </div>
        {!isRet && <div>
          <label style={styles.label}>From (Godown)</label>
          <select aria-label="Slip Stock Category" value={catF} onChange={e => setCatF(e.target.value)} style={styles.input}><option value="">Central Godown — எல்லா பிரிவு</option>{STOCK_CATS.map(c => <option key={c} value={c}>{catLabel(c)}</option>)}</select>
        </div>}
        {kind === 'Showroom' ? (
          <div>
            <label style={styles.label}>Showroom *</label>
            <select aria-label="Slip Showroom" value={showroom} onChange={e => setShowroom(e.target.value)} style={styles.input}>
              {shopList.length === 0 && <option value="">-- Showroom சேர்க்கவும் --</option>}
              {shopList.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
        ) : isRet ? (
          <div>
            <label style={styles.label}>எந்த Bill Slip? *</label>
            <select aria-label="Return Bill Slip" value={retSlip} onChange={e => { setRetSlip(e.target.value); setRetBy({}); }} style={styles.input}>
              <option value="">-- Bill Slip தேர்வு --</option>
              {[...billSlips].reverse().map(b => <option key={b.no} value={b.no}>{b.no} — {b.party} ({fmtDate(b.date)})</option>)}
            </select>
          </div>
        ) : kind === 'Move' ? (
          <div>
            <label style={styles.label}>To (மாற்ற வேண்டிய Stock) *</label>
            <select aria-label="Move To Stock" value={moveTo} onChange={e => { setMoveTo(e.target.value as StockCat); setRows([blank()]); }} style={styles.input}>
              {STOCK_CATS.map(c => <option key={c} value={c}>{catLabel(c)}</option>)}
            </select>
          </div>
        ) : (
          <div style={{ position: 'relative' }}>
            <label style={styles.label}>Party / Customer * — 1-4 எழுத்து தட்டவும்</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input aria-label="Slip Party" autoComplete="off" value={partyQ} placeholder="Party பெயர் / ஊர் / Mobile" style={{ ...styles.input, flex: 1 }}
                onFocus={() => { setPartyOpen(true); setPartyHi(0); }} onBlur={() => setTimeout(() => setPartyOpen(false), 150)}
                onChange={e => { setPartyQ(e.target.value); setParty(''); setPartyOpen(true); setPartyHi(0); }}
                onKeyDown={e => {
                  const l = searchParties(parties, partyQ);
                  if (e.key === 'ArrowDown') { e.preventDefault(); setPartyHi(h => Math.min(h + 1, Math.max(0, l.length - 1))); }
                  else if (e.key === 'ArrowUp') { e.preventDefault(); setPartyHi(h => Math.max(0, h - 1)); }
                  else if (e.key === 'Enter') { e.preventDefault(); if (l[partyHi]) chooseParty(l[partyHi].name); }
                  else if (e.key === 'Escape') setPartyOpen(false);
                }} />
              <button type="button" aria-label="New Party" title="புதிய Party சேர்க்க" onClick={() => setNewParty({ ...blankParty(), name: partyQ.trim() })} style={{ ...styles.secondaryBtn, padding: '6px 10px' }}>➕</button>
            </div>
            {partyOpen && !party && partyQ.trim() && (() => {
              const l = searchParties(parties, partyQ);
              return (
                <div role="listbox" style={{ position: 'absolute', zIndex: 20, left: 0, right: 0, border: '1px solid #94a3b8', borderRadius: 8, background: 'white', boxShadow: '0 6px 18px rgba(0,0,0,.15)', maxHeight: 280, overflowY: 'auto' }}>
                  {l.length === 0 ? <div style={{ padding: '8px 10px', fontSize: 12, color: '#64748b' }}>பொருந்தும் Party இல்லை — ➕ அழுத்தி புதிதாகச் சேர்க்கவும்.</div> : l.map((x, j) => (
                    <div key={x.id} role="option" onMouseDown={e => { e.preventDefault(); chooseParty(x.name); }} onMouseEnter={() => setPartyHi(j)}
                      style={{ padding: '7px 10px', cursor: 'pointer', fontSize: 13, background: j === partyHi ? '#e0f2fe' : 'white', borderBottom: '1px solid #f1f5f9' }}>
                      <b>{x.name}</b> <span style={{ color: '#64748b', fontSize: 11 }}>{[x.city, x.phone, x.type].filter(Boolean).join(' • ')}</span>
                    </div>))}
                </div>);
            })()}
            {partyRec && <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>{partyLines(partyRec).join(' • ')}</div>}
          </div>
        )}
      </div>
      {(kind === 'Bill' || kind === 'Order') && newParty && (
        <div style={{ border: '2px solid #bfdbfe', background: '#f8fbff', borderRadius: 10, padding: 12, marginBottom: 12 }}>
          <b>🧑‍💼 புதிய Party / Customer</b>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, marginTop: 8 }}>
            <div><label style={styles.label}>பெயர் *</label><input aria-label="Party Name" value={newParty.name} onChange={e => setNewParty({ ...newParty, name: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>வகை</label><select aria-label="Party Type" value={newParty.type} onChange={e => setNewParty({ ...newParty, type: e.target.value })} style={styles.input}>{PARTY_TYPES.map(t => <option key={t}>{t}</option>)}</select></div>
            <div><label style={styles.label}>Mobile</label><input aria-label="Party Mobile" value={newParty.phone} onChange={e => setNewParty({ ...newParty, phone: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>GST (Optional)</label><input aria-label="Party GST" maxLength={15} value={newParty.gst} onChange={e => setNewParty({ ...newParty, gst: e.target.value.toUpperCase() })} style={styles.input} /></div>
            <div><label style={styles.label}>2வது Mobile</label><input aria-label="Party Mobile 2" value={newParty.phone2} onChange={e => setNewParty({ ...newParty, phone2: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>தொடர்பு நபர்</label><input aria-label="Party Contact" value={newParty.contact} onChange={e => setNewParty({ ...newParty, contact: e.target.value })} style={styles.input} /></div>
            <div style={{ gridColumn: '1 / -1' }}><label style={styles.label}>முகவரி</label><input aria-label="Party Address" value={newParty.address} onChange={e => setNewParty({ ...newParty, address: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>ஊர்</label><input aria-label="Party City" value={newParty.city} onChange={e => setNewParty({ ...newParty, city: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>மாவட்டம்</label><input aria-label="Party District" value={newParty.district} onChange={e => setNewParty({ ...newParty, district: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>மாநிலம்</label><input aria-label="Party State" value={newParty.state} onChange={e => setNewParty({ ...newParty, state: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>Pincode</label><input aria-label="Party Pincode" maxLength={6} value={newParty.pincode} onChange={e => setNewParty({ ...newParty, pincode: e.target.value.replace(/\D/g, '') })} style={styles.input} /></div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button type="button" aria-label="Save Party" style={{ ...styles.successBtn, padding: '8px 16px' }} onClick={async () => { try { if (isOffline()) { const nm = newParty.name.trim(); if (!nm) throw new Error('Party பெயர் தேவை.'); await outboxAdd('party', newParty); const tmp: Party = { id: 'tmp-' + nm, ...newParty, name: nm }; setParties(ps => [...ps.filter(x => x.name !== nm), tmp]); chooseParty(nm); setNewParty(null); notify(`📴 Offline: "${nm}" சேமிக்கப்பட்டது — Internet வந்ததும் தானாக அனுப்பப்படும்.`, 'info'); return; } const r = await saveParty(newParty); setParties(await loadParties()); chooseParty(r.name); setNewParty(null); notify(`✅ Party "${r.name}" சேர்க்கப்பட்டது.`); } catch (err: any) { notify(errMsg(err), 'err'); } }}>💾 சேமி</button>
            <button type="button" style={styles.secondaryBtn} onClick={() => setNewParty(null)}>ரத்து</button>
          </div>
        </div>
      )}
      {isRet && billSel && (
        <div style={{ marginBottom: '12px' }}>
          <TableWrap minWidth={600}>
            <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Item', 'Design', 'Colour', 'Size', 'Billed', 'திரும்பப் பெறலாம்', 'திரும்பிய Pcs'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>{billSel.lines.map((l, i) => (
              <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={styles.td}>{l.model}</td><td style={styles.td}>{l.design}</td><td style={styles.td}>{l.color}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{l.size === NO_SIZE || l.size === '-' ? '—' : l.size}</td>
                <td style={styles.td}>{l.qty}</td><td style={styles.td}>{left(billSel, l)}</td>
                <td style={styles.td}><input aria-label={`Return Qty ${i + 1}`} type="number" min={0} max={left(billSel, l)} value={retBy[String(i)] || ''} onChange={e => setRetBy(p => ({ ...p, [String(i)]: e.target.value }))} style={{ ...styles.tblInput, width: 70 }} /></td>
              </tr>))}</tbody>
          </TableWrap>
          <button type="button" aria-label="Create Return Slip" disabled={busy} onClick={() => createReturn().catch(() => notify('திரும்பும் Pcs அதிகம் உள்ளது.', 'err'))} style={{ ...styles.primaryBtn, background: '#7c3aed', marginTop: 10 }}>{busy ? 'Saving...' : '↩️ Return Slip உருவாக்கு (Godown Stock கூடும்)'}</button>
        </div>
      )}
      {!isRet && (
        <div>
          {isOrder ? <OrderPicker stock={stockRows.filter(x => !catF || catOf(cats, x.r.batch_code) === catF)} labelOf={labelOf} colorOf={colorOf} designOf={designOf} infoOf={infoOf} lines={oLines} onChange={setOLines} focusItem={focusItem} onFocused={() => setFocusItem(null)} /> : (
          <TableWrap minWidth={880}>
            <thead><tr style={{ background: '#1e293b', color: 'white' }}>
              <th style={{ ...styles.thSub, width: 44 }}>S.N</th><th style={styles.thSub}>Item — 2–3 எழுத்து தட்டவும்</th><th style={{ ...styles.thSub, width: 70 }}>Size</th><th style={{ ...styles.thSub, width: 110 }}>Color</th><th style={{ ...styles.thSub, width: 64 }}>Stock</th><th style={{ ...styles.thSub, width: 74 }}>Price</th><th style={{ ...styles.thSub, width: 84 }}>Qty</th><th style={{ ...styles.thSub, width: 100, textAlign: 'right' }}>Amount</th><th style={{ ...styles.thSub, width: 40 }} />
            </tr></thead>
            <tbody>
              {rows.map((r, i) => {
                const x = r.key ? byKey.get(r.key) : undefined;
                const sg = openRow === i && !x ? suggest(i) : [];
                const rt = x ? rateFor(infoOf(x.r), x.size) : null;
                const qn = Math.floor(num(r.qty));
                return [
                  <tr key={'r' + i} data-bill-row={i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                    <td style={styles.td}>{i + 1}</td>
                    <td style={styles.td}>
                      <input aria-label={`Item search ${i + 1}`} ref={el => { itemRefs.current[i] = el; }} value={r.q} autoComplete="off" placeholder="Local Name / Design / Model / Batch" style={{ ...styles.tblInput, width: '100%' }}
                        onFocus={() => { setOpenRow(i); setHi(0); }} onBlur={() => setTimeout(() => setOpenRow(o => (o === i ? -1 : o)), 150)}
                        onChange={e => { const v = e.target.value; setRows(prev => prev.map((row, j) => (j === i ? { q: v, key: '', qty: row.qty } : row))); setOpenRow(i); setHi(0); }}
                        onKeyDown={e => {
                          if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, Math.max(0, sg.length - 1))); }
                          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(0, h - 1)); }
                          else if (e.key === 'Enter') { e.preventDefault(); if (sg[hi]) pick(i, sg[hi]); }
                          else if (e.key === 'Escape') setOpenRow(-1);
                        }} />
                      {x && <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>{x.r.model_name} · {x.r.batch_code}</div>}
                    </td>
                    <td style={{ ...styles.td, fontWeight: 'bold' }}>{x ? (x.size === NO_SIZE ? '—' : x.size) : ''}</td>
                    <td style={styles.td}>{x ? colorOf(x.r) : ''}</td>
                    <td style={{ ...styles.td, color: '#059669', fontWeight: 'bold' }}>{x ? x.left : ''}</td>
                    <td style={styles.td}>{x ? (rt?.price ? `₹${rt.price}` : '-') : ''}</td>
                    <td style={styles.td}>
                      <input aria-label={`Bill Qty ${i + 1}`} ref={el => { qtyRefs.current[i] = el; }} type="number" min={0} step={1} disabled={!x} max={x?.left} placeholder="0" value={r.qty} style={{ ...styles.tblInput, width: 72 }}
                        onChange={e => { const v = e.target.value; setRows(prev => prev.map((row, j) => (j === i && x ? { ...row, qty: v === '' ? '' : String(Math.min(x.left, Math.max(0, Math.floor(num(v))))) } : row))); }}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); itemRefs.current[i + 1]?.focus(); } }} />
                    </td>
                    <td style={{ ...styles.td, textAlign: 'right', fontWeight: 'bold' }}>{x && qn > 0 && rt?.price ? (qn * rt.price).toFixed(2) : ''}</td>
                    <td style={styles.td}>{(x || r.q) && <button type="button" aria-label={`Remove bill row ${i + 1}`} onClick={() => removeRow(i)} style={styles.dangerBtn}>✕</button>}</td>
                  </tr>,
                  (sg.length > 0 || (openRow === i && !x && r.q.trim() && sg.length === 0)) && (
                    <tr key={'s' + i}><td style={styles.td} />
                      <td colSpan={8} style={{ padding: '0 8px 8px' }}>
                        <div role="listbox" style={{ border: '1px solid #94a3b8', borderRadius: 8, background: 'white', overflow: 'hidden', maxWidth: 760 }}>
                          {sg.length === 0 ? <div style={{ padding: '8px 10px', fontSize: 12, color: '#64748b' }}>பொருந்தும் Stock இல்லை.</div> : sg.map((c, j) => (
                            <div key={c.key} role="option" data-key={c.key} onMouseDown={e => { e.preventDefault(); pick(i, c); }} onMouseEnter={() => setHi(j)}
                              style={{ padding: '7px 10px', display: 'flex', justifyContent: 'space-between', gap: 12, cursor: 'pointer', fontSize: 13, background: j === hi ? '#e0f2fe' : 'white', borderBottom: '1px solid #f1f5f9' }}>
                              <span><b>{labelOf(c)}</b> <span style={{ color: '#64748b', fontSize: 11 }}>{c.r.model_name} · {colorOf(c.r)} · {c.r.batch_code}</span></span>
                              <span style={{ color: '#334155', whiteSpace: 'nowrap' }}>{c.size === NO_SIZE ? '—' : c.size} · stock <b style={{ color: '#059669' }}>{c.left}</b> · {rateFor(infoOf(c.r), c.size).price ? `₹${rateFor(infoOf(c.r), c.size).price}` : '-'}</span>
                            </div>))}
                          {sg.length > 0 && <div style={{ padding: '5px 10px', fontSize: 11, color: '#94a3b8' }}>↑ ↓ தேர்வு • Enter எடு • பிறகு Qty தட்டி Enter</div>}
                        </div>
                      </td>
                    </tr>)
                ];
              })}
            </tbody>
          </TableWrap>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16, marginTop: 14, alignItems: 'start' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
              <div style={{ gridColumn: '1 / -1' }}><label style={styles.label}>Note (Optional)</label><input aria-label="Slip Note" type="text" value={note} onChange={e => setNote(e.target.value)} style={styles.input} /></div>
              {kind !== 'Move' && !isOrder && <><div><label style={styles.label}>Transport</label><input aria-label="Slip Transport" list="slip-transports" value={transport} onChange={e => setTransport(e.target.value)} style={styles.input} /><datalist id="slip-transports">{transportList.map(t => <option key={t} value={t} />)}</datalist></div>
              <div><label style={styles.label}>LR / Vehicle No</label><input aria-label="Slip LR" value={lr} onChange={e => setLr(e.target.value)} style={styles.input} /></div>
              <div><label style={styles.label}>Bundles / Packages</label><input aria-label="Slip Bundles" value={bundles} onChange={e => setBundles(e.target.value)} style={styles.input} /></div></>}
            </div>
            {kind === 'Move' || isOrder ? <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 12px', fontSize: 13 }}><div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Items / Pcs</span><b>{cart.length} / {fmtPcs(cartPcs)}</b></div>{isOrder ? <><div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}><span>Order மதிப்பு (GST தவிர)</span><b>₹ {goodsNow.toFixed(2)}</b></div><div style={{ marginTop: 8 }}><label style={styles.label}>எதிர்பார்க்கும் தேதி (விருப்பம்)</label><input aria-label="Order Expected Date" type="date" value={expected} onChange={e => setExpected(e.target.value)} style={styles.input} /></div></> : <div style={{ color: '#64748b', marginTop: 4 }}>→ {moveTo}</div>}</div> : <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 12px', fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Items / Pcs</span><b>{cart.length} / {fmtPcs(cartPcs)}</b></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Goods value</span><b>₹ {totals.goods.toFixed(2)}</b></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, gap: 6 }}>
                <span>Discount (−)</span>
                <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <select aria-label="Discount mode" value={discMode} onChange={e => { setDiscMode(e.target.value as 'amt' | 'pct'); setDisc(''); }} style={{ ...styles.tblInput, width: 58 }}><option value="amt">₹</option><option value="pct">%</option></select>
                  <input aria-label="Slip Discount" type="number" min={0} max={discMode === 'pct' ? 100 : undefined} step="any" placeholder={discMode === 'pct' ? '% எ.கா. 5' : '₹'} value={disc} onChange={e => setDisc(e.target.value)} style={{ ...styles.tblInput, width: 100, textAlign: 'right' }} />
                </span>
              </div>
              {discMode === 'pct' && discPct > 0 && <div aria-label="Discount amount" style={{ textAlign: 'right', fontSize: 11, color: '#64748b' }}>{discPct}% of ₹ {goodsNow.toFixed(2)} = − ₹ {discAmt.toFixed(2)}</div>}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}><span>Freight ₹</span><input aria-label="Slip Freight" type="number" min={0} value={freight} onChange={e => setFreight(e.target.value)} style={{ ...styles.tblInput, width: 100, textAlign: 'right' }} /></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, gap: 6 }}><input aria-label="Slip Other Label" value={otherLbl} placeholder="Other charges (எ.கா. Packing)" onChange={e => setOtherLbl(e.target.value)} style={{ ...styles.tblInput, flex: 1 }} /><input aria-label="Slip Other" type="number" min={0} value={other} onChange={e => setOther(e.target.value)} style={{ ...styles.tblInput, width: 100, textAlign: 'right' }} /></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}><span>GST %</span>
                <select aria-label="Slip GST Percent" value={gstPct} onChange={e => setGstPct(e.target.value)} style={{ ...styles.tblInput, width: 100 }}>{gstChoices(gstPct).map(g => <option key={g} value={g}>{g === '0' ? 'GST இல்லை' : g + '%'}</option>)}</select></div>
              {gstSplit(totals.gst, num(gstPct), company.gst, partyRec?.gst).parts.map(g => <div key={g.label} style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}><span>{g.label}</span><b>₹ {g.amount.toFixed(2)}</b></div>)}
              {totals.roundOff !== 0 && <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 2, color: '#64748b' }}><span>Round off</span><span>{totals.roundOff.toFixed(2)}</span></div>}
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, paddingTop: 6, borderTop: '1px solid #cbd5e1', fontSize: 16 }}><b>Total</b><b aria-label="Grand total">₹ {totals.grand.toFixed(2)}</b></div>
              {totals.grand > 0 && <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>{rupeesInWords(totals.grand)}</div>}
            </div>}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
            <button type="button" aria-label="Create Packing Slip" disabled={busy} onClick={create} style={{ ...styles.primaryBtn, background: '#059669' }}>{busy ? 'Saving...' : kind === 'Move' ? `🔁 ${moveTo}-க்கு மாற்று` : isOrder ? '📝 Order சமர்ப்பி (Stock குறையாது)' : '📦 Packing Slip உருவாக்கு (Stock குறையும்)'}</button>
          </div>
        </div>
      )}
      {lastOrder && (
        <div style={{ marginTop: '14px', borderLeft: '4px solid #2563eb', background: '#eff6ff', padding: '10px 12px', borderRadius: 6 }}>
          <b>📝 {lastOrder.no}</b> <span style={{ color: '#64748b', fontSize: '12px' }}>{lastOrder.party} • {fmtDate(lastOrder.date)} • {fmtPcs(orderPcs(lastOrder))} Pcs • Office Approve-க்குக் காத்திருக்கிறது</span>
          <div style={{ marginTop: '6px' }}><ShareBar doc={orderDoc(lastOrder, company, parties, names || {})} phone={lastOrder.partyPhone} /></div>
        </div>
      )}
      {last && (
        <div style={{ marginTop: '14px', borderLeft: '4px solid #059669', background: '#f0fdf4', padding: '10px 12px', borderRadius: 6 }}>
          <b>✅ {last.no}</b> <span style={{ color: '#64748b', fontSize: '12px' }}>{last.party} • {fmtDate(last.date)} • {fmtPcs(slipPcs(last))} Pcs</span>
          <div style={{ marginTop: '6px', display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>{slipButtons(last)}<ShareBar doc={slipDoc(last)} /></div>
        </div>
      )}
      <div style={{ marginTop: '16px' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <b style={{ fontSize: '13px' }}>🗂️ முந்தைய Packing Slips</b>
          <input aria-label="Slip Search" placeholder="🔍 Slip No / Party / Order / தேதி..." value={slipQ} onChange={e => { setSlipQ(e.target.value); setSlipMax(50); }} style={{ ...styles.tblInput, maxWidth: 260 }} />
          <span style={{ fontSize: 12, color: '#64748b' }}>{Math.min(slipMax, slipFiltered.length)} / {slipFiltered.length}</span>
        </div>
        <TableWrap minWidth={760}>
          <thead><tr style={{ background: '#334155', color: 'white' }}>{['Slip No', 'Date', 'Type', 'Party / Showroom', 'Pcs', 'Amount', 'View / Print / Download', 'Edit / Delete'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>
            {slips.length === 0 ? <EmptyRow cols={8} text="Packing Slip இன்னும் இல்லை." /> : slipFiltered.slice(0, slipMax).map(s => {
              const g = slipTotals(s).grand;
              return (
              <tr key={s.no} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={styles.td}><b>{s.no}</b>{s.editedAt && <div style={{ fontSize: 10, color: '#b45309' }}>edited</div>}</td><td style={styles.td}>{fmtDate(s.date)}</td><td style={styles.td}>{s.kind === 'Bill' ? '🧾 Bill' : s.kind === 'Return' ? '↩️ Return' : '🚚 Transfer'}</td>
                <td style={styles.td}>{s.party}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{fmtPcs(slipPcs(s))}</td><td style={styles.td}>{g > 0 ? `₹ ${g.toLocaleString('en-IN')}` : '-'}</td>
                <td style={styles.td}>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: 6 }}>
                    <button type="button" aria-label={`Slip View ${s.no}`} onClick={() => setView(s)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '12px', background: '#e0f2fe', color: '#0369a1' }}>👁️ View</button>
                    <button type="button" aria-label={`Slip Print ${s.no}`} onClick={() => printDoc(slipDoc(s))} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '12px' }}>🖨️ Print</button>
                    <button type="button" aria-label={`Slip PDF ${s.no}`} title="Print window-ல் 'Save as PDF' தேர்வு செய்யவும்" onClick={() => printDoc(slipDoc(s))} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '12px', background: '#fee2e2', color: '#b91c1c' }}>📄 PDF</button>
                  </div>
                  {slipButtons(s)}
                </td>
                <td style={styles.td}>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button type="button" aria-label={`Slip Edit ${s.no}`} disabled={busy} onClick={() => startEdit(s)} style={{ background: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc', padding: '5px 9px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' }}>✏️ Edit</button>
                    <button type="button" aria-label={`Slip Delete ${s.no}`} disabled={busy} onClick={() => delSlip(s)} style={styles.dangerBtn}>🗑️ Delete</button>
                  </div>
                  {!isAdmin(user) && <div style={{ fontSize: 10, color: '#b45309', marginTop: 3 }}>Admin ஒப்புதல் தேவை</div>}
                </td>
              </tr>); })}
          </tbody>
        </TableWrap>
        {slipFiltered.length > slipMax && <div style={{ textAlign: 'center', marginTop: 8 }}><button type="button" style={styles.secondaryBtn} onClick={() => setSlipMax(m => m + 100)}>⬇️ மேலும் 100 காட்டு ({slipFiltered.length - slipMax} மீதம்)</button></div>}
      </div>

      {view && (() => { const d = slipDoc(view); return (
        <Modal onClose={() => setView(null)}>
          <div aria-label="Slip preview" style={{ textAlign: 'left', maxHeight: '78vh', overflowY: 'auto' }}>
            <div style={{ fontWeight: 'bold', fontSize: 17, color: '#0f172a' }}>{d.title}</div>
            {(d.header || [d.subtitle || '']).map((h, i) => <div key={i} style={{ fontSize: 12, color: '#475569' }}>{h}</div>)}
            <TableWrap minWidth={560}>
              <thead><tr style={{ background: '#1e293b', color: 'white' }}>{d.headers.map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
              <tbody>{d.rows.map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>{r.map((c, j) => <td key={j} style={styles.td}>{c}</td>)}</tr>)}</tbody>
            </TableWrap>
            <div style={{ marginTop: 8, fontSize: 13 }}>{(d.footer || []).map((f, i) => <div key={i} style={{ fontWeight: /TOTAL|மொத்தம்/.test(f) ? 'bold' : 'normal' }}>{f}</div>)}</div>
            {d.terms && d.terms.length > 0 && <div style={{ marginTop: 8, fontSize: 11, color: '#64748b' }}><b>Terms &amp; conditions</b>{d.terms.map((t, i) => <div key={i}>{i + 1}. {t}</div>)}</div>}
            <div style={{ marginTop: 12, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>{slipButtons(view)}<ShareBar doc={d} phone={view.partyPhone} /></div>
          </div>
          <div style={{ textAlign: 'right', marginTop: 10 }}><button type="button" aria-label="Close Slip View" onClick={() => setView(null)} style={styles.secondaryBtn}>மூடு</button></div>
        </Modal>); })()}

      {edit && ef && (() => { const c = editCalc(edit, ef); const admin = isAdmin(user); const ret = edit.kind === 'Return'; return (
        <Modal onClose={() => { setEdit(null); setEf(null); }}>
          <div aria-label="Slip edit form" style={{ textAlign: 'left', maxHeight: '78vh', overflowY: 'auto' }}>
            <h4 style={{ margin: '0 0 4px 0', color: '#0f172a' }}>✏️ Edit — {edit.no} ({edit.party})</h4>
            <div style={{ fontSize: 12, color: admin ? '#047857' : '#b45309', marginBottom: 10 }}>{admin ? 'Admin: உடனே மாற்றப்படும்.' : 'மாற்றம் Admin ஒப்புதலுக்குப் பிறகே நடைமுறைக்கு வரும்.'}{!ret && ' Qty மாற்றினால் Godown Stock அதற்கேற்ப கூடும் / குறையும்.'}</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
              <div><label style={styles.label}>Date</label><input aria-label="Edit Slip Date" type="date" value={ef.date} onChange={e => setEf({ ...ef, date: e.target.value })} style={styles.input} /></div>
              {!ret && (edit.kind === 'Showroom' ? (
                <div><label style={styles.label}>Showroom</label><select aria-label="Edit Slip Party" value={ef.party} onChange={e => setEf({ ...ef, party: e.target.value })} style={styles.input}>{[...new Set([ef.party, ...shopList])].map(n => <option key={n} value={n}>{n}</option>)}</select></div>
              ) : (
                <div><label style={styles.label}>Party</label><select aria-label="Edit Slip Party" value={ef.party} onChange={e => setEf({ ...ef, party: e.target.value })} style={styles.input}>{[...new Set([ef.party, ...parties.map(x => x.name)])].map(n => <option key={n} value={n}>{n}</option>)}</select></div>
              ))}
              <div style={{ gridColumn: '1 / -1' }}><label style={styles.label}>Note</label><input aria-label="Edit Slip Note" value={ef.note} onChange={e => setEf({ ...ef, note: e.target.value })} style={styles.input} /></div>
            </div>
            {!ret && <>
              <div style={{ margin: '12px 0 4px', fontWeight: 'bold', fontSize: 13 }}>Items (Qty 0 = அந்த வரி நீங்கும்; புதிய Item சேர்க்க புதிய Slip போடவும்)</div>
              <TableWrap minWidth={520}>
                <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Item', 'Design', 'Size', 'Rate', 'Qty', 'Amount'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
                <tbody>{edit.lines.map(l => { const k = lineKey(l); const q = Math.max(0, Math.floor(num(ef.qty[k]))); return (
                  <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}>
                    <td style={styles.td}>{l.model}<div style={{ fontSize: 10, color: '#64748b' }}>{l.batch}</div></td><td style={styles.td}>{l.design === '-' ? '' : l.design}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{l.size === '-' ? '—' : l.size}</td>
                    <td style={styles.td}>{l.rate ? `₹${l.rate}` : '-'}</td>
                    <td style={styles.td}><input aria-label={`Edit Qty ${k}`} type="number" min={0} step={1} value={ef.qty[k] ?? ''} onChange={e => setEf({ ...ef, qty: { ...ef.qty, [k]: e.target.value } })} style={{ ...styles.tblInput, width: 76 }} /></td>
                    <td style={{ ...styles.td, textAlign: 'right' }}>{l.rate ? (q * l.rate).toFixed(2) : '-'}</td>
                  </tr>); })}</tbody>
              </TableWrap>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginTop: 10 }}>
                <div><label style={styles.label}>Discount</label><div style={{ display: 'flex', gap: 4 }}>
                  <select aria-label="Edit mode of Discount" value={ef.dMode} onChange={e => setEf({ ...ef, dMode: e.target.value as 'amt' | 'pct', disc: '' })} style={{ ...styles.input, width: 64 }}><option value="amt">₹</option><option value="pct">%</option></select>
                  <input aria-label="Edit Discount" type="number" min={0} step="any" value={ef.disc} onChange={e => setEf({ ...ef, disc: e.target.value })} style={styles.input} /></div></div>
                <div><label style={styles.label}>Freight ₹</label><input aria-label="Edit Freight" type="number" min={0} value={ef.freight} onChange={e => setEf({ ...ef, freight: e.target.value })} style={styles.input} /></div>
                <div><label style={styles.label}>Other பெயர்</label><input aria-label="Edit Other Label" value={ef.otherLbl} onChange={e => setEf({ ...ef, otherLbl: e.target.value })} style={styles.input} /></div>
                <div><label style={styles.label}>Other ₹</label><input aria-label="Edit Other" type="number" min={0} value={ef.other} onChange={e => setEf({ ...ef, other: e.target.value })} style={styles.input} /></div>
                <div><label style={styles.label}>GST %</label><select aria-label="Edit GST Percent" value={ef.gst} onChange={e => setEf({ ...ef, gst: e.target.value })} style={styles.input}>{gstChoices(ef.gst).map(g => <option key={g} value={g}>{g === '0' ? 'GST இல்லை' : g + '%'}</option>)}</select></div>
                <div><label style={styles.label}>Transport</label><input aria-label="Edit Transport" list="slip-transports" value={ef.transport} onChange={e => setEf({ ...ef, transport: e.target.value })} style={styles.input} /></div>
                <div><label style={styles.label}>LR / Vehicle</label><input aria-label="Edit LR" value={ef.lr} onChange={e => setEf({ ...ef, lr: e.target.value })} style={styles.input} /></div>
                <div><label style={styles.label}>Bundles</label><input aria-label="Edit Bundles" value={ef.bundles} onChange={e => setEf({ ...ef, bundles: e.target.value })} style={styles.input} /></div>
              </div>
              <div style={{ marginTop: 10, textAlign: 'right', fontSize: 13 }}>{c.lines.reduce((a, l) => a + l.qty, 0)} Pcs{c.totals.goods > 0 && <> • Goods ₹ {c.totals.goods.toFixed(2)}{c.discount > 0 && <> • Discount − ₹ {c.discount.toFixed(2)}</>} • <b aria-label="Edit Grand total">Total ₹ {c.totals.grand.toFixed(2)}</b></>}</div>
            </>}
            {ret && <div style={{ fontSize: 12, color: '#64748b', marginTop: 8 }}>Return Slip-ல் Date / Note மட்டும் மாற்றலாம். Pcs தவறு என்றால் Delete செய்து புதிதாக Return போடவும்.</div>}
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
            <button type="button" onClick={() => { setEdit(null); setEf(null); }} style={styles.secondaryBtn}>Cancel</button>
            <button type="button" aria-label="Save Slip Edit" disabled={busy} onClick={saveEdit} style={styles.primaryBtn}>{busy ? '...' : admin ? 'Save' : 'Admin-க்கு அனுப்பு'}</button>
          </div>
        </Modal>); })()}
    </div>
  );
}
