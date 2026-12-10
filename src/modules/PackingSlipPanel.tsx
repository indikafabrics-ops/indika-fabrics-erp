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
import { tr } from '../lib/i18n';

interface Props {
  readyList: any[]; showrooms: { showroom_name: string; address?: string }[]; user?: any;
  designOf: (r: any) => string; colorOf: (r: any) => string; infoOf: (r: any) => DesignInfo | undefined;
  godownSizes: (r: any, pcs?: number) => SizeMap; onDone: () => void | Promise<void>;
  names?: Record<string, string>; cats?: Record<string, StockCat>;
}

/**
 * Slip rows size-wise, grouped item by item (Local Name + Item + Design + Colour); after every item one BOLD line with
 * that item's total Pcs (and amount), so the total quantity of each item is seen at a glance.
 */
export function slipItemRows(s: PackingSlip, names: Record<string, string>, m2: (n: number) => string): { rows: (string | number)[][]; boldRows: number[] } {
  const groups = new Map<string, SlipLine[]>();
  s.lines.forEach(l => { const k = [nameFor(names, l.batch) || '-', l.model, l.design, l.color].join('|').toLowerCase(); const g = groups.get(k) || []; g.push(l); groups.set(k, g); });
  const rows: (string | number)[][] = []; const boldRows: number[] = []; let sn = 0;
  groups.forEach(ls => {
    ls.forEach(l => rows.push([++sn, nameFor(names, l.batch) || '-', l.model, l.design === '-' ? '' : l.design, l.color === '-' ? '' : l.color, l.size === NO_SIZE || l.size === '-' ? '—' : l.size, l.qty, l.rate || '-', l.rate ? m2(l.qty * l.rate) : '-']));
    const q = ls.reduce((a, l) => a + l.qty, 0), amt = ls.reduce((a, l) => a + (l.rate ? l.qty * l.rate : 0), 0);
    boldRows.push(rows.length);
    rows.push(['', `${nameFor(names, ls[0].batch) || ls[0].model} — ${tr('மொத்தம்', 'Total')}`, '', '', '', '', q, '', amt ? m2(amt) : '']);
  });
  return { rows, boldRows };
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
  /** total pieces of every item (for 'most stock first') */
  const itemPcs = new Map<string, number>();
  stockRows.forEach(x => itemPcs.set(labelOf(x), (itemPcs.get(labelOf(x)) || 0) + x.left));
  const suggest = (i: number) => {
    const t = (rows[i]?.q || '').trim().toLowerCase();
    if (!t) return [];
    const used = new Set(rows.map((r, j) => (j !== i ? r.key : '')).filter(Boolean));
    const toks = t.split(/\s+/);
    return stockRows.filter(x => !used.has(x.key) && (!catF || catOf(cats, x.r.batch_code) === catF) && (kind !== 'Move' || catOf(cats, x.r.batch_code) !== moveTo) && toks.every(tk => hay(x).includes(tk)))
      .sort((a, b) => (itemPcs.get(labelOf(b)) || 0) - (itemPcs.get(labelOf(a)) || 0) || labelOf(a).localeCompare(labelOf(b)) || colorOf(a.r).localeCompare(colorOf(b.r)) || sortSizes(a.size, b.size) || String(a.r.batch_code).localeCompare(String(b.r.batch_code))).slice(0, 14); // item with most stock first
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
    if (!billSel) return notify(tr('எந்த பில் ஸ்லிப்புக்கான ரிட்டர்ன் என்று தேர்வு செய்யவும்.', 'Select which Bill Slip this Return is for.'), 'err');
    const lines: SlipLine[] = [];
    for (let i = 0; i < billSel.lines.length; i++) {
      const l = billSel.lines[i]; const q = Math.max(0, Math.floor(num(retBy[String(i)])));
      if (q > left(billSel, l)) return notify(tr(`${l.model}${l.design && l.design !== '-' ? ' ' + l.design : ''} சைஸ் ${l.size}: பில்லில் இன்னும் திரும்பாதது ${left(billSel, l)} பீஸ் மட்டுமே (நீங்கள் ${q} உள்ளிட்டுள்ளீர்கள்).`, `${l.model}${l.design && l.design !== '-' ? ' ' + l.design : ''} size ${l.size}: only ${left(billSel, l)} Pcs of the bill are still to be returned (you entered ${q}).`), 'err');
      if (q > 0) lines.push({ ...l, qty: q });
    }
    if (lines.length === 0) return notify(tr('திரும்பிய பீஸ் உள்ளிடவும்.', 'Enter the returned Pcs.'), 'err');
    setBusy(true);
    let madeNo = '';
    try {
      const slip = await addSlip(no => ({ no: no.replace('PS-', 'RT-'), date: date || todayStr(), kind: 'Return', party: billSel.party, partyPhone: billSel.partyPhone, partyGst: billSel.partyGst, note: note.trim(), ref: billSel.no, lines, by: String(user?.full_name || user?.username || ''), at: new Date().toISOString() }));
      madeNo = slip.no;
      // put the pieces back into the godown (same batch row; created again if it was fully used)
      const byBatch = new Map<string, SlipLine[]>(); lines.forEach(l => byBatch.set(l.batch, [...(byBatch.get(l.batch) || []), l]));
      for (const [batch, ls] of byBatch) {
        const add = ls.reduce((a, l) => a + l.qty, 0);
        const { data: cur } = await supabase.from('pommys_ready_stock').select('*').eq('batch_code', batch).limit(1);
        const sizes: SizeMap = cur && cur[0] ? godownSizes(cur[0], Math.floor(num(cur[0].ready_pieces))) : {};
        ls.forEach(l => { sizes[l.size] = (sizes[l.size] || 0) + l.qty; });
        if (cur && cur[0]) { await adjustReady(cur[0].id, add); }
        else { const { error } = await supabase.from('pommys_ready_stock').insert([{ batch_code: batch, model_name: ls[0].model, design_no: ls[0].design, color: ls[0].color, ready_pieces: add }]); if (error) throw error; }
        try { await saveSizeUpdates({ [batch]: sizes }); } catch { notify(tr('சைஸ் விவரத்தைச் சேமிக்க முடியவில்லை.', 'Could not save size details.'), 'warn'); }
      }
      logAction(`Return Slip ${slip.no} (Bill ${billSel.no}): ${billSel.party} ${slipPcs(slip)} pcs`);
      notify(tr(`✅ ரிட்டர்ன் ${slip.no}: ${slipPcs(slip)} பீஸ் கோடவுனுக்குத் திரும்பியது.`, `✅ Return ${slip.no}: ${slipPcs(slip)} Pcs returned to Godown.`));
      setLast(slip); setAllSlips(x => [...x, slip]); setRetBy({}); setRetSlip(''); setNote('');
      await onDone();
    } catch (err: any) { notify(tr('ரிட்டர்ன் தோல்வி: ', 'Return failed: ') + errMsg(err) + (madeNo ? tr(` — ⚠️ ஸ்லிப் ${madeNo} உருவாகிவிட்டது; கோடவுன் ஸ்டாக் முழுமையாகச் சேரவில்லை. ஸ்லிப்பை நீக்கி மீண்டும் முயற்சிக்கவும், அல்லது ஸ்டாக்கைச் சரிபார்க்கவும்.`, ` — ⚠️ Slip ${madeNo} was created; Godown stock was not fully added. Delete the slip and try again, or check the stock.`) : ''), 'err'); } finally { setBusy(false); }
  });

  const byName = String(user?.full_name || user?.username || '');

  /** Party Order: nothing is taken from stock; the Office approves and turns it into a Packing Slip */
  const createOrder = once('PackingSlipPanel.tsx:createOrder:179', async () => {
    if (isOffline()) return notify(OFFLINE_MSG + tr(' (ஆர்டர் ஸ்டாக் சரிபார்ப்புடன் ஆன்லைனில் மட்டுமே.)', ' (Online only, with order stock check.)'), 'err');
    if (cart.length === 0) return notify(tr('ஆர்டரில் எந்தப் பொருளும் இல்லை.', 'The order has no items.'), 'err');
    if (!partyRec) return notify(tr('பட்டியலில் இருந்து பார்ட்டியைத் தேர்வு செய்யவும் (அல்லது ➕ புதிய பார்ட்டி சேர்க்கவும்).', 'Select a party from the list (or add a ➕ new party).'), 'err');
    { // an item+size must not be promised more than the godown holds (colour wishes share the item's total)
      const need = new Map<string, number>(); const have = new Map<string, number>();
      oLines.forEach(l => { const x = byKey.get(`${l.batch}|${l.size}`); if (!x) return; const g = `${labelOf(x)}|${l.size}`; need.set(g, (need.get(g) || 0) + l.qty); if (!have.has(g)) have.set(g, stockRows.filter(y => labelOf(y) === labelOf(x) && y.size === l.size).reduce((a, y) => a + y.left, 0)); });
      for (const [g, n] of need) if (n > (have.get(g) || 0)) return notify(tr(`${g.replace('|', ' சைஸ் ')}: ஸ்டாக்கில் ${have.get(g) || 0} பீஸ் மட்டுமே உள்ளது.`, `${g.replace('|', ' Size ')}: only ${have.get(g) || 0} Pcs in stock.`), 'err');
    }
    setBusy(true);
    try {
      const o = await addOrder(no => ({ no, date: date || todayStr(), party: partyRec.name, partyPhone: partyRec.phone, partyGst: partyRec.gst, note: note.trim(), lines: cart, status: 'SUBMITTED', by: byName, byRole: normalizeRole(user?.role), at: new Date().toISOString(), ...(expected ? { expected } : {}), events: [{ t: 'CREATE', by: byName, at: new Date().toISOString() }] }));
      logAction(`Order ${o.no}: ${o.party} ${orderPcs(o)} pcs`);
      notify(tr(`✅ ஆர்டர் ${o.no} பதிவானது (${orderPcs(o)} பீஸ்). ஆபீஸ் ஒப்புதல் அளித்தபின் பேக்கிங் ஸ்லிப் ஆகும்.`, `✅ Order ${o.no} recorded (${orderPcs(o)} Pcs). It becomes a Packing Slip after the Office approves.`));
      setLastOrder(o); resetBill(); chooseParty(''); setNote(''); setExpected('');
    } catch (err: any) { notify(tr('ஆர்டர் பதிவு தோல்வி: ', 'Order entry failed: ') + errMsg(err), 'err'); } finally { setBusy(false); }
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
        else notify(tr('இந்த ஆர்டரை எடுக்க முடியவில்லை (வேறொருவர் எடுத்திருக்கலாம்). சேல்ஸ் ஆர்டர்களில் பார்க்கவும்.', 'Could not take this order (someone else may have taken it). Check Sales Orders.'), 'err');
      }).catch(() => notify(tr('ஆர்டரைப் படிக்க முடியவில்லை.', 'Could not read the order.'), 'err'));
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
      if (order.length === 0) { short.push(`${nm} ×${want} (${l.src === 'WIP' ? tr('இன்னும் புரொடக்ஷனில் / ஸ்டாக் வரவில்லை', 'Still in Production / stock not arrived') : tr('ஸ்டாக் இல்லை', 'No stock')})`); return; }
      let need = want;
      for (const y of order) { const room = y.left - (put.get(y.key) || 0); const t = Math.min(need, Math.max(0, room)); if (t > 0) { put.set(y.key, (put.get(y.key) || 0) + t); need -= t; } if (need <= 0) break; }
      if (need > 0) short.push(tr(`${nm}: ${want} வேண்டும், ${want - need} மட்டுமே கிடைத்தது${l.src === 'WIP' ? tr(' (மீதி புரொடக்ஷனில்)', ' (rest in Production)') : ''}`, `${nm}: ${want} needed, only ${want - need} available${l.src === 'WIP' ? tr(' (மீதி புரொடக்ஷனில்)', ' (rest in Production)') : ''}`));
      if (l.pref) short.push(tr(`${nm}: நிற விருப்பம் "${l.pref}" — நிறத்தைச் சரிபார்க்கவும்`, `${nm}: colour preference "${l.pref}" — check the colour`));
      if (l.remark) remarks.push(`${nm}: ${l.remark}`);
    });
    put.forEach((qn, key) => { const y = byKey.get(key)!; out.push({ q: labelOf(y), key, qty: String(qn) }); });
    if (fromOrder.kind === 'INDENT') { setKind('Showroom'); setShowroom(fromOrder.showroom || fromOrder.party); } else { setKind('Bill'); chooseParty(fromOrder.party); }
    setDate(todayStr()); setNote(`Order ${fromOrder.no}${fromOrder.note ? ' — ' + fromOrder.note : ''}${remarks.length ? ' | ' + remarks.join('; ') : ''}`);
    setRows([...out, blank()]);
    if (short.length) notify(tr('⚠️ கவனிக்க — எண்ணிக்கை தானாகக் குறைக்கப்பட்டது / சரிபார்க்கவும்:\n', '⚠️ Note — quantity was reduced automatically / please check:\n') + short.join('\n'), 'warn');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromOrder, fromSlips, stockRows]);
  const dropFromOrder = async () => {
    if (fromOrder) { try { await releaseOrder(fromOrder.no, byName); } catch { /* ignore */ } }
    setFromOrder(null); resetBill(); chooseParty(''); setNote(''); notify(tr('ஆர்டர் விடுவிக்கப்பட்டது (நிலுவையில் மீண்டும் உள்ளது).', 'Order released (back in Pending).'));
  };

  /** Stock மாற்றம்: Central Godown-ல் உள்ள எந்த Item / எந்த Qty-ஐயும் வேறு Stock பிரிவுக்கு மாற்றும் (Slip No / Print இல்லை) */
  const createMove = once('PackingSlipPanel.tsx:createMove:247', async () => {
    if (isLockedDate(date || todayStr())) return notify(lockMessage(date || todayStr()), 'err');
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    if (cart.length === 0) return notify(tr('மாற்ற வேண்டிய பொருளைத் தேர்வு செய்யவும்.', 'Select the item to move.'), 'err');
    setBusy(true);
    const undo: (() => Promise<void>)[] = [];
    try {
      const fresh = await loadStockCats();
      const groups = new Map<string, SlipLine[]>();
      cart.forEach(l => groups.set(l.batch, [...(groups.get(l.batch) || []), l]));
      let moved = 0;
      for (const [batch, ls] of groups) {
        const row = readyList.find(r => r.batch_code === batch);
        if (!row) throw new Error(tr(`பேட்ச் ${batch} கிடைக்கவில்லை.`, `Batch ${batch} not found.`));
        const { data: curA, error: ce } = await supabase.from('pommys_ready_stock').select('*').eq('id', row.id).limit(1);
        if (ce || !curA || !curA[0]) throw ce || new Error(tr(`பேட்ச் ${batch} கிடைக்கவில்லை.`, `Batch ${batch} not found.`));
        const cur = curA[0]; const have = Math.floor(num(cur.ready_pieces)); const av = godownSizes(cur, have);
        const take: SizeMap = {}; ls.forEach(l => { take[l.size] = (take[l.size] || 0) + l.qty; });
        for (const k of Object.keys(take)) if (take[k] > (av[k] || 0)) throw new Error(tr(`${batch} சைஸ் ${k === NO_SIZE ? '—' : k}: ${av[k] || 0} பீஸ் மட்டுமே உள்ளது.`, `${batch} size ${k === NO_SIZE ? '—' : k}: only ${av[k] || 0} Pcs.`));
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
          try { await saveSizeUpdates({ [batch]: rest, [kidCode]: kidSizes }); } catch { notify(tr('சைஸ் விவரத்தைச் சேமிக்க முடியவில்லை (பீஸ் சரியாக மாறியுள்ளது).', 'Could not save size details (Pcs were changed correctly).'), 'warn'); }
        }
        moved += pcs;
      }
      logAction(`Stock மாற்றம்: ${moved} pcs → ${moveTo} (${cart.map(l => `${l.batch} ${l.size} ×${l.qty}`).join(', ')})`);
      notify(tr(`✅ ${moved} பீஸ் → ${moveTo}-க்கு மாற்றப்பட்டது.`, `✅ ${moved} Pcs moved → ${moveTo}.`));
      resetBill(); setNote('');
      try { await onDone(); } finally { /* list refresh */ }
    } catch (err: any) {
      for (const u of undo.reverse()) { try { await u(); } catch { logAction('⚠️ Rollback முழுமையடையவில்லை — Stock / Slip-ஐச் சரிபார்க்கவும்'); } }
      notify(tr('ஸ்டாக் மாற்றம் தோல்வி (எதுவும் மாறவில்லை): ', 'Stock move failed (nothing changed): ') + errMsg(err), 'err');
    } finally { setBusy(false); }
  });

  const create = once('PackingSlipPanel.tsx:create:309', async () => {
    if (isLockedDate(date || todayStr())) return notify(lockMessage(date || todayStr()), 'err');
    if (kind === 'Move') return createMove();
    if (kind === 'Order') return createOrder();
    if (isOffline()) return notify(OFFLINE_MSG + tr(' (ஸ்டாக் குறைவதால் ஸ்லிப் ஆன்லைனில் மட்டுமே.)', ' (Since stock reduces, the slip works online only.)'), 'err');
    if (cart.length === 0) return notify(tr('ஸ்லிப்பில் எந்தப் பொருளும் இல்லை.', 'The slip has no items.'), 'err');
    if (kind === 'Bill' && !partyRec) return notify(tr('பட்டியலில் இருந்து பார்ட்டியைத் தேர்வு செய்யவும் (அல்லது புதிய பார்ட்டி சேர்க்கவும்).', 'Select a party from the list (or add a new party).'), 'err');
    if (!dest) return notify(kind === 'Showroom' ? tr('ஷோரூம் தேர்வு செய்யவும்.', 'Select a showroom.') : tr('பார்ட்டி பெயர் உள்ளிடவும்.', 'Enter the party name.'), 'err');
    { const noRate = kind === 'Bill' ? cart.filter(l => !(num(l.rate) > 0)) : []; if (noRate.length > 0 && !window.confirm(tr(`${noRate.length} வரியில் ரேட் இல்லை (₹0): ${noRate.slice(0, 3).map(l => `${l.model} ${l.design !== '-' ? l.design : ''} ${l.size}`.trim()).join(', ')}${noRate.length > 3 ? '…' : ''}

பில்லில் இவற்றின் தொகை ₹0 ஆக வரும். அப்படியே பில் போடவா?
(ரத்து = காஸ்டிங் & ரேட் ஃபிக்ஸர் / டிசைன் மாஸ்டரில் ரேட் போட்டுவிட்டு வரவும்)`, `${noRate.length} line(s) have no rate (₹0): ${noRate.slice(0, 3).map(l => `${l.model} ${l.design !== '-' ? l.design : ''} ${l.size}`.trim()).join(', ')}${noRate.length > 3 ? '…' : ''}

Their amount will be ₹0 on the bill. Make the bill anyway?
(Cancel = set the rate in Costing & Rate Fixer / Design Master and come back)`))) return; }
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
        if (!row) throw new Error(tr(`பேட்ச் ${batch} கிடைக்கவில்லை.`, `Batch ${batch} not found.`));
        const { data: cur, error: ce } = await supabase.from('pommys_ready_stock').select('*').eq('id', row.id).limit(1);
        if (ce || !cur || !cur[0]) throw ce || new Error(tr(`பேட்ச் ${batch} கிடைக்கவில்லை.`, `Batch ${batch} not found.`));
        const have = Math.floor(num(cur[0].ready_pieces)); const av = godownSizes(cur[0], have);
        const take: SizeMap = {}; ls.forEach(l => { take[l.size] = (take[l.size] || 0) + l.qty; });
        for (const k of Object.keys(take)) if (take[k] > (av[k] || 0)) throw new Error(tr(`${batch} சைஸ் ${k === NO_SIZE ? '—' : k}: கோடவுனில் ${av[k] || 0} பீஸ் மட்டுமே உள்ளது.`, `${batch} size ${k === NO_SIZE ? '—' : k}: only ${av[k] || 0} Pcs in Godown.`));
        const p = sumSizes(take); if (p > have) throw new Error(tr(`${batch}: கோடவுனில் ${have} பீஸ் மட்டுமே உள்ளது.`, `${batch}: only ${have} Pcs in Godown.`));
        plan.push({ cur: cur[0], avail: av, take, pcs: p });
      }
      // 1b) order → slip: the order must still be ours and must not already have a slip
      if (fromOrder) {
        const o = (await loadOrders()).find(x => x.no === fromOrder.no);
        if (!o || o.status !== 'PROCESSING' || o.lockedBy !== byName) throw new Error(tr(`ஆர்டர் ${fromOrder.no} இப்போது உங்களிடம் இல்லை (மாற்றப்பட்டது / வேறொருவர் எடுத்தார்).`, `Order ${fromOrder.no} is no longer with you (moved / taken by someone else).`));
        if (orderBalance(o, await loadSlipsAll()).every(b => b.left === 0)) throw new Error(tr(`ஆர்டர் ${fromOrder.no} முழுவதும் ஏற்கனவே அனுப்பப்பட்டுவிட்டது.`, `Order ${fromOrder.no} has already been fully dispatched.`));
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
        try { await saveSizeUpdates({ [p.cur.batch_code]: rest }); } catch { notify(tr('சைஸ் விவரத்தைச் சேமிக்க முடியவில்லை (பீஸ் சரியாகக் குறைந்துள்ளது).', 'Could not save size details (Pcs were reduced correctly).'), 'warn'); }
      }
      rememberName('transport', transport);
      logAction(`Packing Slip ${challan}: ${kind === 'Bill' ? 'Bill' : 'Transfer'} → ${dest} ${slipPcs(slip)} pcs (${fmtSizes(Object.fromEntries(plan.flatMap(p => Object.entries(p.take))))})`);
      notify(tr(`✅ பேக்கிங் ஸ்லிப் ${challan}: ${slipPcs(slip)} பீஸ் → ${dest}. கோடவுன் ஸ்டாக் குறைந்தது.`, `✅ Packing Slip ${challan}: ${slipPcs(slip)} Pcs → ${dest}. Godown stock reduced.`));
      if (fromOrder) { try { await markOrderBilled(fromOrder.no, slip.no, byName); } catch { notify(tr(`ஸ்லிப் ${slip.no} உருவானது; ஆர்டர் நிலை சேல்ஸ் ஆர்டர்களில் தானாகச் சரியாகும்.`, `Slip ${slip.no} created; the order status will fix itself in Sales Orders.`), 'warn'); } setFromOrder(null); }
      setLast(slip); setAllSlips(s => [...s, slip]); resetBill(); setNote('');
      await onDone();
    } catch (err: any) {
      // undo stock already reduced; the half-written slip (if any) is removed too
      for (const d of done) { try { await adjustReady(d.id, d.prev); await saveSizeUpdates({ [d.batch]: d.prevSizes }); } catch { logAction('⚠️ Rollback முழுமையடையவில்லை — Stock / Slip-ஐச் சரிபார்க்கவும்'); } }
      if (challan) { try { await supabase.from('pommys_showroom_transfers').delete().eq('challan_no', challan); } catch { /* */ } try { const { readJson, writeJson } = await import('../lib/masterStore'); const j: any = await readJson<any>('store/slips.json'); await writeJson('store/slips.json', { slips: (j.slips || []).filter((s: any) => s.no !== challan) }); } catch { /* */ } }
      notify(tr('பேக்கிங் ஸ்லிப் தோல்வி (ஸ்டாக் மாறவில்லை): ', 'Packing Slip failed (stock unchanged): ') + errMsg(err), 'err');
    } finally { setBusy(false); }
  });

  // ---- history: view / edit / delete (Admin: at once, others: Admin approval)
  const who = () => String(user?.full_name || user?.username || '');
  const reloadSlips = async () => { try { setAllSlips(await loadSlipsAll()); } catch { /* optional */ } await onDone(); };
  const delSlip = once('PackingSlipPanel.tsx:delSlip:377', async (s: PackingSlip) => {
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    const effect = s.kind === 'Return' ? tr(`கோடவுனில் இருந்து ${slipPcs(s)} பீஸ் குறையும்`, `${slipPcs(s)} Pcs will be deducted from Godown`) : tr(`${slipPcs(s)} பீஸ் கோடவுனுக்குத் திரும்பச் சேரும்${s.kind === 'Showroom' ? tr('; ஷோரூம் டிரான்ஸ்ஃபரும் நீங்கும்', '; the Showroom Transfer will also be removed') : ''}`, `${slipPcs(s)} Pcs will return to Godown${s.kind === 'Showroom' ? tr('; ஷோரூம் டிரான்ஸ்ஃபரும் நீங்கும்', '; the Showroom Transfer will also be removed') : ''}`);
    if (!window.confirm(isAdmin(user) ? tr(`ஸ்லிப் ${s.no} (${s.party}) நீக்கவா?
${effect}.`, `Delete Slip ${s.no} (${s.party})?
${effect}.`) : tr(`ஸ்லிப் ${s.no} நீக்க அட்மினிடம் கோரிக்கை அனுப்பவா?
(அட்மின் ஒப்புதலுக்குப் பிறகு ${effect}.)`, `Send a request to Admin to delete Slip ${s.no}?
(After Admin approval: ${effect}.)`))) return;
    setBusy(true);
    try {
      const op: SlipOp = { t: 'delete', no: s.no, by: who() };
      const r = await submitChange(user, { action: 'delete', table: SLIP_TABLE, rowId: s.no, label: `Packing Slip ${s.no} — ${s.party} (${slipPcs(s)} Pcs)`, changes: { 'மாற்றம்': `Slip நீக்கம்: ${effect}`, _op: op } });
      logAction(`Packing Slip ${s.no} Delete ${r === 'done' ? 'செய்யப்பட்டது' : 'கோரிக்கை'}`);
      notify(r === 'done' ? tr(`✅ ஸ்லிப் ${s.no} நீக்கப்பட்டது; ${effect}.`, `✅ Slip ${s.no} deleted; ${effect}.`) : tr('📨 நீக்கக் கோரிக்கை அட்மின் ஒப்புதலுக்கு அனுப்பப்பட்டது.', '📨 Delete request sent for Admin approval.'), r === 'done' ? 'ok' : 'info');
      if (r === 'done') { if (last?.no === s.no) setLast(null); await reloadSlips(); }
    } catch (err: any) { notify(tr('நீக்க முடியவில்லை: ', 'Delete failed: ') + errMsg(err), 'err'); } finally { setBusy(false); }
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
    if (!ef.date) return notify(tr('தேதி தேவை.', 'Date is required.'), 'err');
    if (s.kind !== 'Return' && !ef.party.trim()) return notify(s.kind === 'Showroom' ? tr('ஷோரூம் தேர்வு செய்யவும்.', 'Select a showroom.') : tr('பார்ட்டி தேர்வு செய்யவும்.', 'Select a party.'), 'err');
    if (s.kind !== 'Return' && c.lines.length === 0) return notify(tr('எல்லா வரிகளையும் 0 ஆக்க முடியாது. ஸ்லிப்பை நீக்கவும்.', 'Cannot set all lines to 0. Delete the slip instead.'), 'err');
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
      notify(r === 'done' ? tr(`✅ ஸ்லிப் ${s.no} மாற்றப்பட்டது${Object.keys(qty).length ? tr('; கோடவுன் ஸ்டாக் சரிசெய்யப்பட்டது', '; Godown stock adjusted') : ''}.`, `✅ Slip ${s.no} changed${Object.keys(qty).length ? tr('; கோடவுன் ஸ்டாக் சரிசெய்யப்பட்டது', '; Godown stock adjusted') : ''}.`) : tr('📨 திருத்தக் கோரிக்கை அட்மின் ஒப்புதலுக்கு அனுப்பப்பட்டது. அட்மின் ஒப்புதல் அளித்தபின் நடக்கும்.', '📨 Edit request sent for Admin approval. It happens after Admin approves.'), r === 'done' ? 'ok' : 'info');
      setEdit(null); setEf(null);
      if (r === 'done') { setLast(l => (l?.no === s.no ? null : l)); await reloadSlips(); }
    } catch (err: any) { notify(tr('திருத்த முடியவில்லை: ', 'Edit failed: ') + errMsg(err), 'err'); } finally { setBusy(false); }
  });

  const slipButtons = (s: PackingSlip) => (
    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
      <button type="button" aria-label={tr(`ஸ்லிப் CSV ${s.no}`, `Slip CSV ${s.no}`)} onClick={() => slipCsv(s)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '12px' }}>{tr(`⬇️ CSV`, `⬇️ CSV`)}</button>
      <button type="button" aria-label={tr(`ஸ்லிப் எக்செல் ${s.no}`, `Slip Excel ${s.no}`)} onClick={() => slipXlsx(s)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '12px', background: '#dcfce7', color: '#166534' }}>{tr(`⬇️ எக்செல்`, `⬇️ Excel`)}</button>
    </div>
  );
  const slipDoc = (s: PackingSlip): ShareDoc => {
    const t = slipTotals(s); const m2 = (n: number) => n.toFixed(2);
    const pr = parties.find(x => x.name === s.party);
    const buyer = s.kind === 'Bill' ? partyLines({ ...(pr || {}), phone: pr?.phone || s.partyPhone || '', gst: pr?.gst || s.partyGst || '' }) : [];
    const toLine = `${s.kind === 'Bill' ? 'To' : 'Showroom'}: ${s.party}`;
    const meta = [s.orderNo && `${tr('ஆர்டர்', 'Order')}: ${s.orderNo}`, s.transport && `${tr('போக்குவரத்து', 'Transport')}: ${s.transport}`, s.lr && `${tr('எல்ஆர் / வாகனம்', 'LR / Vehicle')}: ${s.lr}`, s.bundles && `${tr('கட்டுகள்', 'Bundles')}: ${s.bundles}`].filter(Boolean).join(' • ');
    const gstLines = gstSplit(t.gst, s.gstPct || 0, company.gst, pr?.gst || s.partyGst).parts.map(g => `${g.label}: ₹ ${m2(g.amount)}`);
    const money = t.goods > 0;
    return {
      title: `Packing Slip ${s.no}`, subtitle: `${s.party} • ${fmtDate(s.date)}`,
      header: company.name ? [...companyLines(company), toLine, ...buyer, ...(meta ? [meta] : [])] : [toLine, ...buyer, ...(meta ? [meta] : [])],
      headers: [tr('வ.எண்', 'S.N'), tr('லோக்கல் பெயர்', 'Local Name'), tr('பொருள்', 'Item'), tr('டிசைன்', 'Design'), tr('நிறம்', 'Colour'), tr('சைஸ்', 'Size'), tr('எண்ணிக்கை', 'Qty'), tr('விலை ₹', 'Rate ₹'), tr('தொகை ₹', 'Amount ₹')],
      ...slipItemRows(s, names, m2),
      footer: [tr(`மொத்தம்: ${slipPcs(s)} பீஸ்`, `Total: ${slipPcs(s)} Pcs`),
        ...(money ? [`${tr('பொருள் மதிப்பு', 'Goods value')}: ₹ ${m2(t.goods)}`, ...(t.discount ? [`${tr('தள்ளுபடி', 'Discount')}${s.discountPct ? ` (${s.discountPct}%)` : ''}: − ₹ ${m2(t.discount)}`] : []), ...(t.freight ? [`${tr('சரக்குக் கூலி', 'Freight')}: ₹ ${m2(t.freight)}`] : []), ...(t.other ? [`${s.otherLabel || tr('மற்ற கட்டணங்கள்', 'Other charges')}: ₹ ${m2(t.other)}`] : []), ...gstLines, ...(t.roundOff ? [`${tr('ரவுண்ட் ஆஃப்', 'Round off')}: ₹ ${m2(t.roundOff)}`] : []), `${tr('இறுதி மொத்தம்', 'GRAND TOTAL')}: ₹ ${m2(t.grand)}`, rupeesInWords(t.grand)] : []),
        ...(s.note ? [`Note: ${s.note}`] : []), DECLARATION],
      terms: s.kind === 'Return' ? undefined : termsOf(company),
      signatures: ['Prepared by', 'Checked by', "Receiver's signature", `For ${company.name || 'Company'} — Authorised signatory`]
    };
  };

  return (
    <div style={styles.card}>
      {fromOrder && (
        <div style={{ marginBottom: 12, border: '2px solid #2563eb', background: '#eff6ff', borderRadius: 8, padding: '10px 12px', display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ fontSize: 13 }}><b>{tr(`📝 ஆர்டர் ${fromOrder.no}`, `📝 Order ${fromOrder.no}`)}</b> {tr(`→ பேக்கிங் ஸ்லிப் • ${fromOrder.party} • ${orderPcs(fromOrder)} பீஸ் (₹ ${orderValue(fromOrder).toFixed(2)})`, `→ Packing Slip • ${fromOrder.party} • ${orderPcs(fromOrder)} Pcs (₹ ${orderValue(fromOrder).toFixed(2)})`)}<div style={{ fontSize: 11, color: '#475569' }}>{tr(`வரிகள் நிரப்பப்பட்டுள்ளன. சரிபார்த்து (தள்ளுபடி / ஜிஎஸ்டி / போக்குவரத்து சேர்த்து) "பேக்கிங் ஸ்லிப் உருவாக்கு" அழுத்தவும். இப்போது ஸ்டாக் குறையும்.`, `Rows are filled in. Check them (add Discount / GST / Transport) and press "Create Packing Slip". Stock will reduce now.`)}</div></div>
          <button type="button" aria-label={tr('ஆர்டர் விடுவி', 'Release Order')} onClick={dropFromOrder} style={{ ...styles.secondaryBtn, padding: '6px 12px' }}>{tr(`↩️ ஆர்டரை விடு`, `↩️ Release order`)}</button>
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', paddingBottom: 12, borderBottom: '1px solid #e2e8f0', marginBottom: 12 }}>
        <div>
          {company.name ? <>
            <div style={{ fontSize: 20, fontWeight: 'bold', color: '#0f172a' }}>{company.name}</div>
            <div style={{ fontSize: 12, color: '#475569' }}>{[company.address, company.city].filter(Boolean).join(', ')}</div>
            <div style={{ fontSize: 12, color: '#475569' }}>{[company.gst && `GSTIN: ${company.gst}`, company.phone && `Mobile: ${company.phone}`, company.email].filter(Boolean).join(' • ')}</div>
          </> : <div style={{ fontSize: 13, color: '#b45309' }}>{tr(`⚠️ நிறுவனப் பெயர் / முகவரி / ஜிஎஸ்டி இன்னும் சேர்க்கவில்லை — பில்லின் மேலே வர இதை நிரப்பவும்.`, `⚠️ Company name / address / GST not added yet — fill this so it appears at the top of the bill.`)}</div>}
          {isAdmin(user) && <button type="button" aria-label={tr('நிறுவனத்தைத் திருத்து', 'Edit Company')} onClick={() => { setCoForm(company); setCoEdit(v => !v); }} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 12, marginTop: 6 }}>{tr(`✏️ நிறுவன விவரம்`, `✏️ Company details`)}</button>}
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontWeight: 'bold', color: '#0f172a' }}>{tr(`📦 பேக்கிங் ஸ்லிப் / பில்`, `📦 PACKING SLIP / BILL`)}</div>
          <div style={{ fontSize: 12, color: '#475569', margin: '2px 0 6px' }}>{tr(`ஸ்லிப் எண்:`, `Slip No:`)} <b>{kind === 'Move' ? tr('— (ஸ்லிப் இல்லை)', '— (no slip)') : isOrder ? tr('— (ஆர்டர் எண் சமர்ப்பித்ததும் வரும்)', '— (appears once the order is submitted)') : isRet ? nextSlipNo(allSlips).replace('PS-', 'RT-') : nextSlipNo(allSlips)}</b></div>
          <input aria-label={tr('ஸ்லிப் தேதி', 'Slip Date')} type="date" value={date} onChange={e => setDate(e.target.value)} style={{ ...styles.input, width: 160 }} />
        </div>
      </div>
      {coEdit && (
        <div style={{ border: '2px solid #bfdbfe', background: '#f8fbff', borderRadius: 10, padding: 12, marginBottom: 12 }}>
          <b>{tr(`🏢 நிறுவன விவரம் (பில்லின் மேலே அச்சாகும்)`, `🏢 Company details (printed at the top of the bill)`)}</b>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginTop: 8 }}>
            <div><label style={styles.label}>{tr(`நிறுவனப் பெயர் *`, `Company name *`)}</label><input aria-label={tr('நிறுவனப் பெயர்', 'Company Name')} value={coForm.name} onChange={e => setCoForm({ ...coForm, name: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>{tr(`முகவரி`, `Address`)}</label><input aria-label={tr('நிறுவன முகவரி', 'Company Address')} value={coForm.address} onChange={e => setCoForm({ ...coForm, address: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>{tr(`ஊர் / பின்கோடு`, `Town / Pincode`)}</label><input aria-label={tr('நிறுவன ஊர்', 'Company City')} value={coForm.city} onChange={e => setCoForm({ ...coForm, city: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>{tr(`ஜிஎஸ்டிஐஎன்`, `GSTIN`)}</label><input aria-label={tr('நிறுவன ஜிஎஸ்டி', 'Company GST')} maxLength={15} value={coForm.gst} onChange={e => setCoForm({ ...coForm, gst: e.target.value.toUpperCase() })} style={styles.input} /></div>
            <div><label style={styles.label}>{tr(`மொபைல்`, `Mobile`)}</label><input aria-label={tr('நிறுவன தொலைபேசி', 'Company Phone')} value={coForm.phone} onChange={e => setCoForm({ ...coForm, phone: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>{tr(`மின்னஞ்சல்`, `Email`)}</label><input aria-label={tr('நிறுவன மின்னஞ்சல்', 'Company Email')} value={coForm.email} onChange={e => setCoForm({ ...coForm, email: e.target.value })} style={styles.input} /></div>
          </div>
          <label style={{ ...styles.label, marginTop: 10 }}>{tr(`விதிமுறைகள் & நிபந்தனைகள் (ஒவ்வொரு வரியும் தனி விதி; காலியாக விட்டால் ஸ்டாண்டர்டு வாசகங்கள்; ${'{city}'} = உங்கள் ஊர்)`, `Terms & conditions (each line is a separate term; if left blank the standard wording is used; ${'{city}'} = your town)`)}</label>
          <textarea aria-label={tr('நிறுவன விதிமுறைகள்', 'Company Terms')} rows={4} value={coForm.terms} placeholder={'Goods once sold will not be taken back or exchanged.\nSubject to {city} jurisdiction only. E. & O.E.'} onChange={e => setCoForm({ ...coForm, terms: e.target.value })} style={{ ...styles.input, width: '100%' }} />
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button type="button" aria-label={tr('நிறுவனம் சேமி', 'Save Company')} style={{ ...styles.successBtn, padding: '8px 16px' }} onClick={async () => { try { setCompany(await saveCompany(coForm)); setCoEdit(false); notify(tr('✅ நிறுவன விவரம் சேமிக்கப்பட்டது.', '✅ Company details saved.')); } catch (err: any) { notify(errMsg(err), 'err'); } }}>{tr(`💾 சேமி`, `💾 Save`)}</button>
            <button type="button" style={styles.secondaryBtn} onClick={() => setCoEdit(false)}>{tr(`ரத்து`, `Cancel`)}</button>
          </div>
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '12px', marginBottom: '12px' }}>
        <div>
          <label style={styles.label}>{tr(`ஸ்லிப் வகை`, `Slip Type`)}</label>
          <select aria-label={tr('ஸ்லிப் வகை', 'Slip Type')} value={kind} onChange={e => setKind(e.target.value as SlipKind | 'Move' | 'Order')} style={styles.input}>
            {<option value={tr('ஷோரூம்', 'Showroom')}>{tr(`🚚 ஷோரூம் டிரான்ஸ்ஃபர்`, `🚚 Showroom Transfer`)}</option>}
            {<option value="Move">{tr(`🔁 ஸ்டாக் மாற்றம் (கோடவுன்-1 / ஆன்லைன் / கோடவுன்-2 / கோடவுன்-3)`, `🔁 Stock move (Godown-1 / Online / Godown-2 / Godown-3)`)}</option>}
            {<option value="Bill">{tr(`🧾 பார்ட்டி பில் (நேரடி விற்பனை)`, `🧾 Party Bill (direct sale)`)}</option>}
            {<option value="Return">{tr(`↩️ ரிட்டர்ன் (பார்ட்டி பில் திரும்பியது)`, `↩️ Return (Party Bill returned)`)}</option>}
          </select>
        </div>
        {!isRet && <div>
          <label style={styles.label}>{tr(`எங்கிருந்து (கோடவுன்)`, `From (Godown)`)}</label>
          <select aria-label={tr('ஸ்லிப் ஸ்டாக் பிரிவு', 'Slip Stock Category')} value={catF} onChange={e => setCatF(e.target.value)} style={styles.input}><option value="">{tr(`சென்ட்ரல் கோடவுன் — எல்லா பிரிவு`, `Central Godown — all sections`)}</option>{STOCK_CATS.map(c => <option key={c} value={c}>{catLabel(c)}</option>)}</select>
        </div>}
        {kind === 'Showroom' ? (
          <div>
            <label style={styles.label}>{tr(`ஷோரூம் *`, `Showroom *`)}</label>
            <select aria-label={tr('ஸ்லிப் ஷோரூம்', 'Slip Showroom')} value={showroom} onChange={e => setShowroom(e.target.value)} style={styles.input}>
              {shopList.length === 0 && <option value="">{tr(`-- ஷோரூம் சேர்க்கவும் --`, `-- Add a showroom --`)}</option>}
              {shopList.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
        ) : isRet ? (
          <div>
            <label style={styles.label}>{tr(`எந்த பில் ஸ்லிப்? *`, `Which Bill Slip? *`)}</label>
            <select aria-label={tr('ரிட்டர்ன் பில் ஸ்லிப்', 'Return Bill Slip')} value={retSlip} onChange={e => { setRetSlip(e.target.value); setRetBy({}); }} style={styles.input}>
              <option value="">{tr(`-- பில் ஸ்லிப் தேர்வு --`, `-- Select Bill Slip --`)}</option>
              {[...billSlips].reverse().map(b => <option key={b.no} value={b.no}>{b.no} — {b.party} ({fmtDate(b.date)})</option>)}
            </select>
          </div>
        ) : kind === 'Move' ? (
          <div>
            <label style={styles.label}>{tr(`எங்கே (மாற்ற வேண்டிய ஸ்டாக்) *`, `To (stock to move) *`)}</label>
            <select aria-label={tr('ஸ்டாக்குக்கு மாற்று', 'Move To Stock')} value={moveTo} onChange={e => { setMoveTo(e.target.value as StockCat); setRows([blank()]); }} style={styles.input}>
              {STOCK_CATS.map(c => <option key={c} value={c}>{catLabel(c)}</option>)}
            </select>
          </div>
        ) : (
          <div style={{ position: 'relative' }}>
            <label style={styles.label}>{tr(`பார்ட்டி / வாடிக்கையாளர் * — 1-4 எழுத்து தட்டவும்`, `Party / Customer * — type 1-4 characters`)}</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input aria-label={tr('ஸ்லிப் பார்ட்டி', 'Slip Party')} autoComplete="off" value={partyQ} placeholder={tr('பார்ட்டி பெயர் / ஊர் / மொபைல்', 'Party name / town / Mobile')} style={{ ...styles.input, flex: 1 }}
                onFocus={() => { setPartyOpen(true); setPartyHi(0); }} onBlur={() => setTimeout(() => setPartyOpen(false), 150)}
                onChange={e => { setPartyQ(e.target.value); setParty(''); setPartyOpen(true); setPartyHi(0); }}
                onKeyDown={e => {
                  const l = searchParties(parties, partyQ);
                  if (e.key === 'ArrowDown') { e.preventDefault(); setPartyHi(h => Math.min(h + 1, Math.max(0, l.length - 1))); }
                  else if (e.key === 'ArrowUp') { e.preventDefault(); setPartyHi(h => Math.max(0, h - 1)); }
                  else if (e.key === 'Enter') { e.preventDefault(); if (l[partyHi]) chooseParty(l[partyHi].name); }
                  else if (e.key === 'Escape') setPartyOpen(false);
                }} />
              <button type="button" aria-label={tr('புதிய பார்ட்டி', 'New Party')} title={tr('புதிய பார்ட்டி சேர்க்க', 'Add a new party')} onClick={() => setNewParty({ ...blankParty(), name: partyQ.trim() })} style={{ ...styles.secondaryBtn, padding: '6px 10px' }}>➕</button>
            </div>
            {partyOpen && !party && partyQ.trim() && (() => {
              const l = searchParties(parties, partyQ);
              return (
                <div role="listbox" style={{ position: 'absolute', zIndex: 20, left: 0, right: 0, border: '1px solid #94a3b8', borderRadius: 8, background: 'white', boxShadow: '0 6px 18px rgba(0,0,0,.15)', maxHeight: 280, overflowY: 'auto' }}>
                  {l.length === 0 ? <div style={{ padding: '8px 10px', fontSize: 12, color: '#64748b' }}>{tr(`பொருந்தும் பார்ட்டி இல்லை — ➕ அழுத்தி புதிதாகச் சேர்க்கவும்.`, `No matching party — press ➕ to add a new one.`)}</div> : l.map((x, j) => (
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
          <b>{tr(`🧑‍💼 புதிய பார்ட்டி / வாடிக்கையாளர்`, `🧑‍💼 New Party / Customer`)}</b>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, marginTop: 8 }}>
            <div><label style={styles.label}>{tr(`பெயர் *`, `Name *`)}</label><input aria-label={tr('பார்ட்டி பெயர்', 'Party Name')} value={newParty.name} onChange={e => setNewParty({ ...newParty, name: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>{tr(`வகை`, `Type`)}</label><select aria-label={tr('பார்ட்டி வகை', 'Party Type')} value={newParty.type} onChange={e => setNewParty({ ...newParty, type: e.target.value })} style={styles.input}>{PARTY_TYPES.map(t => <option key={t}>{t}</option>)}</select></div>
            <div><label style={styles.label}>{tr(`மொபைல்`, `Mobile`)}</label><input aria-label={tr('பார்ட்டி மொபைல்', 'Party Mobile')} value={newParty.phone} onChange={e => setNewParty({ ...newParty, phone: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>{tr(`ஜிஎஸ்டி (விருப்பம்)`, `GST (Optional)`)}</label><input aria-label={tr('பார்ட்டி ஜிஎஸ்டி', 'Party GST')} maxLength={15} value={newParty.gst} onChange={e => setNewParty({ ...newParty, gst: e.target.value.toUpperCase() })} style={styles.input} /></div>
            <div><label style={styles.label}>{tr(`2வது மொபைல்`, `2nd Mobile`)}</label><input aria-label={tr('பார்ட்டி மொபைல் 2', 'Party Mobile 2')} value={newParty.phone2} onChange={e => setNewParty({ ...newParty, phone2: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>{tr(`தொடர்பு நபர்`, `Contact person`)}</label><input aria-label={tr('பார்ட்டி தொடர்பு', 'Party Contact')} value={newParty.contact} onChange={e => setNewParty({ ...newParty, contact: e.target.value })} style={styles.input} /></div>
            <div style={{ gridColumn: '1 / -1' }}><label style={styles.label}>{tr(`முகவரி`, `Address`)}</label><input aria-label={tr('பார்ட்டி முகவரி', 'Party Address')} value={newParty.address} onChange={e => setNewParty({ ...newParty, address: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>{tr(`ஊர்`, `Town`)}</label><input aria-label={tr('பார்ட்டி ஊர்', 'Party City')} value={newParty.city} onChange={e => setNewParty({ ...newParty, city: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>{tr(`மாவட்டம்`, `District`)}</label><input aria-label={tr('பார்ட்டி மாவட்டம்', 'Party District')} value={newParty.district} onChange={e => setNewParty({ ...newParty, district: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>{tr(`மாநிலம்`, `State`)}</label><input aria-label={tr('பார்ட்டி மாநிலம்', 'Party State')} value={newParty.state} onChange={e => setNewParty({ ...newParty, state: e.target.value })} style={styles.input} /></div>
            <div><label style={styles.label}>{tr(`பின்கோடு`, `Pincode`)}</label><input aria-label={tr('பார்ட்டி பின்கோடு', 'Party Pincode')} maxLength={6} value={newParty.pincode} onChange={e => setNewParty({ ...newParty, pincode: e.target.value.replace(/\D/g, '') })} style={styles.input} /></div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button type="button" aria-label={tr('பார்ட்டி சேமி', 'Save Party')} style={{ ...styles.successBtn, padding: '8px 16px' }} onClick={async () => { try { if (isOffline()) { const nm = newParty.name.trim(); if (!nm) throw new Error(tr('பார்ட்டி பெயர் தேவை.', 'Party name is required.')); await outboxAdd('party', newParty); const tmp: Party = { id: 'tmp-' + nm, ...newParty, name: nm }; setParties(ps => [...ps.filter(x => x.name !== nm), tmp]); chooseParty(nm); setNewParty(null); notify(tr(`📴 ஆஃப்லைன்: "${nm}" சேமிக்கப்பட்டது — இன்டர்நெட் வந்ததும் தானாக அனுப்பப்படும்.`, `📴 Offline: "${nm}" saved — it will be sent automatically when the internet returns.`), 'info'); return; } const r = await saveParty(newParty); setParties(await loadParties()); chooseParty(r.name); setNewParty(null); notify(tr(`✅ பார்ட்டி "${r.name}" சேர்க்கப்பட்டது.`, `✅ Party "${r.name}" added.`)); } catch (err: any) { notify(errMsg(err), 'err'); } }}>{tr(`💾 சேமி`, `💾 Save`)}</button>
            <button type="button" style={styles.secondaryBtn} onClick={() => setNewParty(null)}>{tr(`ரத்து`, `Cancel`)}</button>
          </div>
        </div>
      )}
      {isRet && billSel && (
        <div style={{ marginBottom: '12px' }}>
          <TableWrap minWidth={600}>
            <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Item', 'Design', 'Colour', 'Size', 'Billed', tr('திரும்பப் பெறலாம்', 'Can be returned'), tr('திரும்பிய பீஸ்', 'Returned Pcs')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>{billSel.lines.map((l, i) => (
              <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={styles.td}>{nameFor(names, l.batch) ? <><b>{nameFor(names, l.batch)}</b><div style={{ fontSize: 10, color: '#64748b' }}>{l.model}</div></> : l.model}</td><td style={styles.td}>{l.design}</td><td style={styles.td}>{l.color}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{l.size === NO_SIZE || l.size === '-' ? '—' : l.size}</td>
                <td style={styles.td}>{l.qty}</td><td style={styles.td}>{left(billSel, l)}</td>
                <td style={styles.td}><input aria-label={tr(`ரிட்டர்ன் எண்ணிக்கை ${i + 1}`, `Return Qty ${i + 1}`)} type="number" min={0} max={left(billSel, l)} value={retBy[String(i)] || ''} onChange={e => setRetBy(p => ({ ...p, [String(i)]: e.target.value }))} style={{ ...styles.tblInput, width: 70 }} /></td>
              </tr>))}</tbody>
          </TableWrap>
          <button type="button" aria-label={tr('ரிட்டர்ன் ஸ்லிப் உருவாக்கு', 'Create Return Slip')} disabled={busy} onClick={() => createReturn().catch(() => notify(tr('திரும்பும் பீஸ் அதிகம் உள்ளது.', 'Returned Pcs is too high.'), 'err'))} style={{ ...styles.primaryBtn, background: '#7c3aed', marginTop: 10 }}>{busy ? 'Saving...' : tr('↩️ ரிட்டர்ன் ஸ்லிப் உருவாக்கு (கோடவுன் ஸ்டாக் கூடும்)', '↩️ Create Return Slip (Godown stock will increase)')}</button>
        </div>
      )}
      {!isRet && (
        <div>
          {isOrder ? <OrderPicker stock={stockRows.filter(x => !catF || catOf(cats, x.r.batch_code) === catF)} labelOf={labelOf} colorOf={colorOf} designOf={designOf} infoOf={infoOf} lines={oLines} onChange={setOLines} focusItem={focusItem} onFocused={() => setFocusItem(null)} /> : (
          <TableWrap minWidth={880}>
            <thead><tr style={{ background: '#1e293b', color: 'white' }}>
              <th style={{ ...styles.thSub, width: 44 }}>S.N</th><th style={styles.thSub}>{tr(`பொருள் — 2–3 எழுத்து தட்டவும்`, `Item — type 2–3 characters`)}</th><th style={{ ...styles.thSub, width: 70 }}>{tr(`சைஸ்`, `Size`)}</th><th style={{ ...styles.thSub, width: 110 }}>{tr(`நிறம்`, `Color`)}</th><th style={{ ...styles.thSub, width: 64 }}>{tr(`ஸ்டாக்`, `Stock`)}</th><th style={{ ...styles.thSub, width: 74 }}>{tr(`விலை`, `Price`)}</th><th style={{ ...styles.thSub, width: 84 }}>{tr(`எண்ணிக்கை`, `Qty`)}</th><th style={{ ...styles.thSub, width: 100, textAlign: 'right' }}>{tr(`தொகை`, `Amount`)}</th><th style={{ ...styles.thSub, width: 40 }} />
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
                      <input aria-label={tr(`பொருள் தேடல் ${i + 1}`, `Item search ${i + 1}`)} ref={el => { itemRefs.current[i] = el; }} value={r.q} autoComplete="off" placeholder={tr('லோக்கல் பெயர் / டிசைன் / மாடல் / பேட்ச்', 'Local Name / Design / Model / Batch')} style={{ ...styles.tblInput, width: '100%' }}
                        onFocus={() => { setOpenRow(i); setHi(0); }} onBlur={() => setTimeout(() => setOpenRow(o => (o === i ? -1 : o)), 150)}
                        onChange={e => { const v = e.target.value; setRows(prev => prev.map((row, j) => (j === i ? { q: v, key: '', qty: row.qty } : row))); setOpenRow(i); setHi(0); }}
                        onKeyDown={e => {
                          if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, Math.max(0, sg.length - 1))); }
                          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(0, h - 1)); }
                          else if (e.key === 'Enter') { e.preventDefault(); if (sg[hi]) pick(i, sg[hi]); }
                          else if (e.key === 'Escape') setOpenRow(-1);
                        }} />
                      {x && <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>{x.r.model_name} · {x.r.batch_code} · <b style={{ color: '#92400e' }}>{catLabel(catOf(cats, x.r.batch_code))}</b></div>}
                    </td>
                    <td style={{ ...styles.td, fontWeight: 'bold' }}>{x ? (x.size === NO_SIZE ? '—' : x.size) : ''}</td>
                    <td style={styles.td}>{x ? colorOf(x.r) : ''}</td>
                    <td style={{ ...styles.td, color: '#059669', fontWeight: 'bold' }}>{x ? x.left : ''}</td>
                    <td style={styles.td}>{x ? (rt?.price ? `₹${rt.price}` : '-') : ''}</td>
                    <td style={styles.td}>
                      <input aria-label={tr(`பில் எண்ணிக்கை ${i + 1}`, `Bill Qty ${i + 1}`)} ref={el => { qtyRefs.current[i] = el; }} type="number" min={0} step={1} disabled={!x} max={x?.left} placeholder="0" value={r.qty} style={{ ...styles.tblInput, width: 72 }}
                        onChange={e => { const v = e.target.value; setRows(prev => prev.map((row, j) => (j === i && x ? { ...row, qty: v === '' ? '' : String(Math.min(x.left, Math.max(0, Math.floor(num(v))))) } : row))); }}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); itemRefs.current[i + 1]?.focus(); } }} />
                    </td>
                    <td style={{ ...styles.td, textAlign: 'right', fontWeight: 'bold' }}>{x && qn > 0 && rt?.price ? (qn * rt.price).toFixed(2) : ''}</td>
                    <td style={styles.td}>{(x || r.q) && <button type="button" aria-label={tr(`பில் வரியை நீக்கு ${i + 1}`, `Remove bill row ${i + 1}`)} onClick={() => removeRow(i)} style={styles.dangerBtn}>✕</button>}</td>
                  </tr>,
                  (sg.length > 0 || (openRow === i && !x && r.q.trim() && sg.length === 0)) && (
                    <tr key={'s' + i}><td style={styles.td} />
                      <td colSpan={8} style={{ padding: '0 8px 8px' }}>
                        <div role="listbox" style={{ border: '1px solid #94a3b8', borderRadius: 8, background: 'white', overflow: 'hidden', maxWidth: 760 }}>
                          {(() => { // where the typed item's stock is: every godown section (whatever section the slip is set to)
                            const toks = r.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
                            if (!toks.length) return null;
                            const per = new Map<string, number>();
                            stockRows.filter(x => toks.every(tk => hay(x).includes(tk))).forEach(x => { const c = catOf(cats, x.r.batch_code); per.set(c, (per.get(c) || 0) + x.left); });
                            if (!per.size) return null;
                            return <div style={{ padding: '6px 10px', fontSize: 12, background: '#fffbeb', borderBottom: '1px solid #fde68a', color: '#78350f' }}>📍 {tr('ஸ்டாக் உள்ள இடம்', 'Stock is at')}: {STOCK_CATS.filter(c => per.get(c)).map(c => <span key={c} style={{ marginRight: 10 }}>{catLabel(c)}: <b>{per.get(c)}</b></span>)}{catF && !per.get(catF) ? <b style={{ color: '#b91c1c' }}>{tr(` • தேர்வு செய்த ${catLabel(catF)}-ல் இல்லை`, ` • none in the chosen ${catLabel(catF)}`)}</b> : null}</div>;
                          })()}
                          {sg.length === 0 ? <div style={{ padding: '8px 10px', fontSize: 12, color: '#64748b' }}>{tr(`பொருந்தும் ஸ்டாக் இல்லை.`, `No matching stock.`)}</div> : sg.map((c, j) => (
                            <div key={c.key} role="option" data-key={c.key} onMouseDown={e => { e.preventDefault(); pick(i, c); }} onMouseEnter={() => setHi(j)}
                              style={{ padding: '7px 10px', display: 'flex', justifyContent: 'space-between', gap: 12, cursor: 'pointer', fontSize: 13, background: j === hi ? '#e0f2fe' : 'white', borderBottom: '1px solid #f1f5f9' }}>
                              <span><b>{labelOf(c)}</b> <span style={{ color: '#64748b', fontSize: 11 }}>{c.r.model_name} · {colorOf(c.r)} · {c.r.batch_code}</span></span>
                              <span style={{ color: '#334155', whiteSpace: 'nowrap' }}><span style={{ background: '#fef3c7', color: '#92400e', borderRadius: 6, padding: '1px 6px', fontSize: 11, fontWeight: 700, marginRight: 6 }}>{catLabel(catOf(cats, c.r.batch_code))}</span>{c.size === NO_SIZE ? '—' : c.size} · {tr('ஸ்டாக்', 'stock')} <b style={{ color: '#059669' }}>{c.left}</b> · {rateFor(infoOf(c.r), c.size).price ? `₹${rateFor(infoOf(c.r), c.size).price}` : '-'}</span>
                            </div>))}
                          {sg.length > 0 && <div style={{ padding: '5px 10px', fontSize: 11, color: '#94a3b8' }}>{tr(`↑ ↓ தேர்வு • என்டர் எடு • பிறகு எண்ணிக்கை தட்டி என்டர்`, `↑ ↓ to choose • Enter to pick • then type Qty and Enter`)}</div>}
                        </div>
                      </td>
                    </tr>)
                ];
              })}
            </tbody>
          </TableWrap>
          )}
          {cart.length > 0 && (() => {
            const g = new Map<string, { label: string; sizes: string[]; q: number }>();
            cart.forEach(l => { const nm = nameFor(names, l.batch) || l.model; const k = [nm, l.model, l.design, l.color].join('|').toLowerCase(); const x = g.get(k) || { label: `${nm}${l.design && l.design !== '-' ? ' · ' + l.design : ''}${l.color && l.color !== '-' ? ' · ' + l.color : ''}`, sizes: [], q: 0 }; x.q += l.qty; x.sizes.push(`${l.size === NO_SIZE || l.size === '-' ? '—' : l.size}:${l.qty}`); g.set(k, x); });
            return <div style={{ marginTop: 10, border: '1px solid #cbd5e1', borderRadius: 8, background: '#f8fafc', padding: '8px 12px' }}>
              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>{tr('பொருள் வாரி மொத்தம்', 'Item-wise total')}</div>
              {Array.from(g.values()).map((x, i) => <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13, padding: '3px 0', borderTop: i ? '1px dashed #e2e8f0' : undefined }}><span>{x.label} <span style={{ color: '#64748b', fontSize: 11 }}>({x.sizes.join(', ')})</span></span><b style={{ fontSize: 15 }}>{x.q} {tr('பீஸ்', 'Pcs')}</b></div>)}
            </div>;
          })()}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16, marginTop: 14, alignItems: 'start' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
              <div style={{ gridColumn: '1 / -1' }}><label style={styles.label}>{tr(`குறிப்பு (விருப்பம்)`, `Note (Optional)`)}</label><input aria-label={tr('ஸ்லிப் குறிப்பு', 'Slip Note')} type="text" value={note} onChange={e => setNote(e.target.value)} style={styles.input} /></div>
              {kind !== 'Move' && !isOrder && <><div><label style={styles.label}>{tr(`போக்குவரத்து`, `Transport`)}</label><input aria-label={tr('ஸ்லிப் போக்குவரத்து', 'Slip Transport')} list="slip-transports" value={transport} onChange={e => setTransport(e.target.value)} style={styles.input} /><datalist id="slip-transports">{transportList.map(t => <option key={t} value={t} />)}</datalist></div>
              <div><label style={styles.label}>{tr(`எல்ஆர் / வாகன எண்`, `LR / Vehicle No`)}</label><input aria-label={tr('ஸ்லிப் எல்ஆர்', 'Slip LR')} value={lr} onChange={e => setLr(e.target.value)} style={styles.input} /></div>
              <div><label style={styles.label}>{tr(`கட்டுகள் / பார்சல்கள்`, `Bundles / Packages`)}</label><input aria-label={tr('ஸ்லிப் கட்டுகள்', 'Slip Bundles')} value={bundles} onChange={e => setBundles(e.target.value)} style={styles.input} /></div></>}
            </div>
            {kind === 'Move' || isOrder ? <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 12px', fontSize: 13 }}><div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{tr(`பொருட்கள் / பீஸ்`, `Items / Pcs`)}</span><b>{cart.length} / {fmtPcs(cartPcs)}</b></div>{isOrder ? <><div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}><span>{tr(`ஆர்டர் மதிப்பு (ஜிஎஸ்டி தவிர)`, `Order value (excl. GST)`)}</span><b>₹ {goodsNow.toFixed(2)}</b></div><div style={{ marginTop: 8 }}><label style={styles.label}>{tr(`எதிர்பார்க்கும் தேதி (விருப்பம்)`, `Expected date (optional)`)}</label><input aria-label={tr('ஆர்டர் எதிர்பார்க்கும் தேதி', 'Order Expected Date')} type="date" value={expected} onChange={e => setExpected(e.target.value)} style={styles.input} /></div></> : <div style={{ color: '#64748b', marginTop: 4 }}>→ {moveTo}</div>}</div> : <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 12px', fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{tr(`பொருட்கள் / பீஸ்`, `Items / Pcs`)}</span><b>{cart.length} / {fmtPcs(cartPcs)}</b></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{tr(`பொருள் மதிப்பு`, `Goods value`)}</span><b>₹ {totals.goods.toFixed(2)}</b></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, gap: 6 }}>
                <span>{tr(`தள்ளுபடி (−)`, `Discount (−)`)}</span>
                <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <select aria-label={tr('தள்ளுபடி முறை', 'Discount mode')} value={discMode} onChange={e => { setDiscMode(e.target.value as 'amt' | 'pct'); setDisc(''); }} style={{ ...styles.tblInput, width: 58 }}><option value="amt">₹</option><option value="pct">%</option></select>
                  <input aria-label={tr('ஸ்லிப் தள்ளுபடி', 'Slip Discount')} type="number" min={0} max={discMode === 'pct' ? 100 : undefined} step="any" placeholder={discMode === 'pct' ? tr('% எ.கா. 5', '% e.g. 5') : '₹'} value={disc} onChange={e => setDisc(e.target.value)} style={{ ...styles.tblInput, width: 100, textAlign: 'right' }} />
                </span>
              </div>
              {discMode === 'pct' && discPct > 0 && <div aria-label={tr('தள்ளுபடித் தொகை', 'Discount amount')} style={{ textAlign: 'right', fontSize: 11, color: '#64748b' }}>{tr(`₹ ${goodsNow.toFixed(2)}-ல் ${discPct}% = − ₹ ${discAmt.toFixed(2)}`, `${discPct}% of ₹ ${goodsNow.toFixed(2)} = − ₹ ${discAmt.toFixed(2)}`)}</div>}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}><span>{tr(`சரக்குக் கூலி ₹`, `Freight ₹`)}</span><input aria-label={tr('ஸ்லிப் சரக்குக் கூலி', 'Slip Freight')} type="number" min={0} value={freight} onChange={e => setFreight(e.target.value)} style={{ ...styles.tblInput, width: 100, textAlign: 'right' }} /></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, gap: 6 }}><input aria-label={tr('ஸ்லிப் மற்றவை பெயர்', 'Slip Other Label')} value={otherLbl} placeholder={tr('மற்ற கட்டணங்கள் (எ.கா. பேக்கிங்)', 'Other charges (e.g. Packing)')} onChange={e => setOtherLbl(e.target.value)} style={{ ...styles.tblInput, flex: 1 }} /><input aria-label={tr('ஸ்லிப் மற்றவை', 'Slip Other')} type="number" min={0} value={other} onChange={e => setOther(e.target.value)} style={{ ...styles.tblInput, width: 100, textAlign: 'right' }} /></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}><span>{tr(`ஜிஎஸ்டி %`, `GST %`)}</span>
                <select aria-label={tr('ஸ்லிப் ஜிஎஸ்டி சதவீதம்', 'Slip GST Percent')} value={gstPct} onChange={e => setGstPct(e.target.value)} style={{ ...styles.tblInput, width: 100 }}>{gstChoices(gstPct).map(g => <option key={g} value={g}>{g === '0' ? tr('ஜிஎஸ்டி இல்லை', 'No GST') : g + '%'}</option>)}</select></div>
              {gstSplit(totals.gst, num(gstPct), company.gst, partyRec?.gst).parts.map(g => <div key={g.label} style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}><span>{g.label}</span><b>₹ {g.amount.toFixed(2)}</b></div>)}
              {totals.roundOff !== 0 && <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 2, color: '#64748b' }}><span>{tr(`ரவுண்ட் ஆஃப்`, `Round off`)}</span><span>{totals.roundOff.toFixed(2)}</span></div>}
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, paddingTop: 6, borderTop: '1px solid #cbd5e1', fontSize: 16 }}><b>{tr(`மொத்தம்`, `Total`)}</b><b aria-label={tr('இறுதி மொத்தம்', 'Grand total')}>₹ {totals.grand.toFixed(2)}</b></div>
              {totals.grand > 0 && <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>{rupeesInWords(totals.grand)}</div>}
            </div>}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
            <button type="button" aria-label={tr('பேக்கிங் ஸ்லிப் உருவாக்கு', 'Create Packing Slip')} disabled={busy} onClick={create} style={{ ...styles.primaryBtn, background: '#059669' }}>{busy ? 'Saving...' : kind === 'Move' ? tr(`🔁 ${moveTo}-க்கு மாற்று`, `🔁 Move to ${moveTo}`) : isOrder ? tr('📝 ஆர்டர் சமர்ப்பி (ஸ்டாக் குறையாது)', '📝 Submit order (stock does not reduce)') : tr('📦 பேக்கிங் ஸ்லிப் உருவாக்கு (ஸ்டாக் குறையும்)', '📦 Create Packing Slip (stock reduces)')}</button>
          </div>
        </div>
      )}
      {lastOrder && (
        <div style={{ marginTop: '14px', borderLeft: '4px solid #2563eb', background: '#eff6ff', padding: '10px 12px', borderRadius: 6 }}>
          <b>📝 {lastOrder.no}</b> <span style={{ color: '#64748b', fontSize: '12px' }}>{tr(`${lastOrder.party} • ${fmtDate(lastOrder.date)} • ${fmtPcs(orderPcs(lastOrder))} பீஸ் • ஆபீஸ் ஒப்புதலுக்குக் காத்திருக்கிறது`, `${lastOrder.party} • ${fmtDate(lastOrder.date)} • ${fmtPcs(orderPcs(lastOrder))} Pcs • Waiting for Office approval`)}</span>
          <div style={{ marginTop: '6px' }}><ShareBar doc={orderDoc(lastOrder, company, parties, names || {})} phone={lastOrder.partyPhone} /></div>
        </div>
      )}
      {last && (
        <div style={{ marginTop: '14px', borderLeft: '4px solid #059669', background: '#f0fdf4', padding: '10px 12px', borderRadius: 6 }}>
          <b>✅ {last.no}</b> <span style={{ color: '#64748b', fontSize: '12px' }}>{tr(`${last.party} • ${fmtDate(last.date)} • ${fmtPcs(slipPcs(last))} பீஸ்`, `${last.party} • ${fmtDate(last.date)} • ${fmtPcs(slipPcs(last))} Pcs`)}</span>
          <div style={{ marginTop: '6px', display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>{slipButtons(last)}<ShareBar doc={slipDoc(last)} /></div>
        </div>
      )}
      <div style={{ marginTop: '16px' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <b style={{ fontSize: '13px' }}>{tr(`🗂️ முந்தைய பேக்கிங் ஸ்லிப்கள்`, `🗂️ Previous Packing Slips`)}</b>
          <input aria-label={tr('ஸ்லிப் தேடல்', 'Slip Search')} placeholder={tr('🔍 ஸ்லிப் எண் / பார்ட்டி / ஆர்டர் / தேதி...', '🔍 Slip No / Party / Order / Date...')} value={slipQ} onChange={e => { setSlipQ(e.target.value); setSlipMax(50); }} style={{ ...styles.tblInput, maxWidth: 260 }} />
          <span style={{ fontSize: 12, color: '#64748b' }}>{Math.min(slipMax, slipFiltered.length)} / {slipFiltered.length}</span>
        </div>
        <TableWrap minWidth={760}>
          <thead><tr style={{ background: '#334155', color: 'white' }}>{['Slip No', 'Date', 'Type', 'Party / Showroom', 'Pcs', 'Amount', 'View / Print / Download', 'Edit / Delete'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>
            {slips.length === 0 ? <EmptyRow cols={8} text={tr('பேக்கிங் ஸ்லிப் இன்னும் இல்லை.', 'No Packing Slip yet.')} /> : slipFiltered.slice(0, slipMax).map(s => {
              const g = slipTotals(s).grand;
              return (
              <tr key={s.no} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={styles.td}><b>{s.no}</b>{s.editedAt && <div style={{ fontSize: 10, color: '#b45309' }}>{tr(`திருத்தப்பட்டது`, `edited`)}</div>}</td><td style={styles.td}>{fmtDate(s.date)}</td><td style={styles.td}>{s.kind === 'Bill' ? '🧾 Bill' : s.kind === 'Return' ? '↩️ Return' : '🚚 Transfer'}</td>
                <td style={styles.td}>{s.party}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{fmtPcs(slipPcs(s))}</td><td style={styles.td}>{g > 0 ? `₹ ${g.toLocaleString('en-IN')}` : '-'}</td>
                <td style={styles.td}>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: 6 }}>
                    <button type="button" aria-label={tr(`ஸ்லிப் பார் ${s.no}`, `Slip View ${s.no}`)} onClick={() => setView(s)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '12px', background: '#e0f2fe', color: '#0369a1' }}>{tr(`👁️ பார்`, `👁️ View`)}</button>
                    <button type="button" aria-label={tr(`ஸ்லிப் பிரிண்ட் ${s.no}`, `Slip Print ${s.no}`)} onClick={() => printDoc(slipDoc(s))} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '12px' }}>{tr(`🖨️ பிரிண்ட்`, `🖨️ Print`)}</button>
                    <button type="button" aria-label={tr(`ஸ்லிப் PDF ${s.no}`, `Slip PDF ${s.no}`)} title={tr('பிரிண்ட் விண்டோவில் \'Save as PDF\' தேர்வு செய்யவும்', 'In the print window choose \'Save as PDF\'')} onClick={() => printDoc(slipDoc(s))} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: '12px', background: '#fee2e2', color: '#b91c1c' }}>{tr(`📄 PDF`, `📄 PDF`)}</button>
                  </div>
                  {slipButtons(s)}
                </td>
                <td style={styles.td}>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button type="button" aria-label={tr(`ஸ்லிப் திருத்து ${s.no}`, `Slip Edit ${s.no}`)} disabled={busy} onClick={() => startEdit(s)} style={{ background: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc', padding: '5px 9px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' }}>{tr(`✏️ திருத்து`, `✏️ Edit`)}</button>
                    <button type="button" aria-label={tr(`ஸ்லிப் நீக்கு ${s.no}`, `Slip Delete ${s.no}`)} disabled={busy} onClick={() => delSlip(s)} style={styles.dangerBtn}>{tr(`🗑️ நீக்கு`, `🗑️ Delete`)}</button>
                  </div>
                  {!isAdmin(user) && <div style={{ fontSize: 10, color: '#b45309', marginTop: 3 }}>{tr(`அட்மின் ஒப்புதல் தேவை`, `Admin approval required`)}</div>}
                </td>
              </tr>); })}
          </tbody>
        </TableWrap>
        {slipFiltered.length > slipMax && <div style={{ textAlign: 'center', marginTop: 8 }}><button type="button" style={styles.secondaryBtn} onClick={() => setSlipMax(m => m + 100)}>{tr(`⬇️ மேலும் 100 காட்டு (${slipFiltered.length - slipMax} மீதம்)`, `⬇️ Show 100 more (${slipFiltered.length - slipMax} left)`)}</button></div>}
      </div>

      {view && (() => { const d = slipDoc(view); return (
        <Modal onClose={() => setView(null)}>
          <div aria-label={tr('ஸ்லிப் முன்னோட்டம்', 'Slip preview')} style={{ textAlign: 'left', maxHeight: '78vh', overflowY: 'auto' }}>
            <div style={{ fontWeight: 'bold', fontSize: 17, color: '#0f172a' }}>{d.title}</div>
            {(d.header || [d.subtitle || '']).map((h, i) => <div key={i} style={{ fontSize: 12, color: '#475569' }}>{h}</div>)}
            <TableWrap minWidth={560}>
              <thead><tr style={{ background: '#1e293b', color: 'white' }}>{d.headers.map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
              <tbody>{d.rows.map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>{r.map((c, j) => <td key={j} style={styles.td}>{c}</td>)}</tr>)}</tbody>
            </TableWrap>
            <div style={{ marginTop: 8, fontSize: 13 }}>{(d.footer || []).map((f, i) => <div key={i} style={{ fontWeight: /TOTAL|மொத்தம்/.test(f) ? 'bold' : 'normal' }}>{f}</div>)}</div>
            {d.terms && d.terms.length > 0 && <div style={{ marginTop: 8, fontSize: 11, color: '#64748b' }}><b>{tr(`விதிமுறைகள் & நிபந்தனைகள்`, `Terms & conditions`)}</b>{d.terms.map((t, i) => <div key={i}>{i + 1}. {t}</div>)}</div>}
            <div style={{ marginTop: 12, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>{slipButtons(view)}<ShareBar doc={d} phone={view.partyPhone} /></div>
          </div>
          <div style={{ textAlign: 'right', marginTop: 10 }}><button type="button" aria-label={tr('ஸ்லிப் பார்வையை மூடு', 'Close Slip View')} onClick={() => setView(null)} style={styles.secondaryBtn}>{tr(`மூடு`, `Close`)}</button></div>
        </Modal>); })()}

      {edit && ef && (() => { const c = editCalc(edit, ef); const admin = isAdmin(user); const ret = edit.kind === 'Return'; return (
        <Modal onClose={() => { setEdit(null); setEf(null); }}>
          <div aria-label={tr('ஸ்லிப் திருத்தப் படிவம்', 'Slip edit form')} style={{ textAlign: 'left', maxHeight: '78vh', overflowY: 'auto' }}>
            <h4 style={{ margin: '0 0 4px 0', color: '#0f172a' }}>{tr(`✏️ திருத்து — ${edit.no} (${edit.party})`, `✏️ Edit — ${edit.no} (${edit.party})`)}</h4>
            <div style={{ fontSize: 12, color: admin ? '#047857' : '#b45309', marginBottom: 10 }}>{admin ? tr('அட்மின்: உடனே மாற்றப்படும்.', 'Admin: changes apply immediately.') : tr('மாற்றம் அட்மின் ஒப்புதலுக்குப் பிறகே நடைமுறைக்கு வரும்.', 'The change takes effect only after Admin approval.')}{!ret && tr(' எண்ணிக்கையை மாற்றினால் கோடவுன் ஸ்டாக் அதற்கேற்ப கூடும் / குறையும்.', ' If you change a Qty, Godown stock increases / decreases accordingly.')}</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
              <div><label style={styles.label}>{tr(`தேதி`, `Date`)}</label><input aria-label={tr('ஸ்லிப் தேதி திருத்து', 'Edit Slip Date')} type="date" value={ef.date} onChange={e => setEf({ ...ef, date: e.target.value })} style={styles.input} /></div>
              {!ret && (edit.kind === 'Showroom' ? (
                <div><label style={styles.label}>{tr(`ஷோரூம்`, `Showroom`)}</label><select aria-label={tr('ஸ்லிப் பார்ட்டி திருத்து', 'Edit Slip Party')} value={ef.party} onChange={e => setEf({ ...ef, party: e.target.value })} style={styles.input}>{[...new Set([ef.party, ...shopList])].map(n => <option key={n} value={n}>{n}</option>)}</select></div>
              ) : (
                <div><label style={styles.label}>{tr(`பார்ட்டி`, `Party`)}</label><select aria-label={tr('ஸ்லிப் பார்ட்டி திருத்து', 'Edit Slip Party')} value={ef.party} onChange={e => setEf({ ...ef, party: e.target.value })} style={styles.input}>{[...new Set([ef.party, ...parties.map(x => x.name)])].map(n => <option key={n} value={n}>{n}</option>)}</select></div>
              ))}
              <div style={{ gridColumn: '1 / -1' }}><label style={styles.label}>{tr(`குறிப்பு`, `Note`)}</label><input aria-label={tr('ஸ்லிப் குறிப்பு திருத்து', 'Edit Slip Note')} value={ef.note} onChange={e => setEf({ ...ef, note: e.target.value })} style={styles.input} /></div>
            </div>
            {!ret && <>
              <div style={{ margin: '12px 0 4px', fontWeight: 'bold', fontSize: 13 }}>{tr(`பொருட்கள் (எண்ணிக்கை 0 = அந்த வரி நீங்கும்; புதிய பொருள் சேர்க்க புதிய ஸ்லிப் போடவும்)`, `Items (Qty 0 = that line is removed; to add a new item make a new Slip)`)}</div>
              <TableWrap minWidth={520}>
                <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Item', 'Design', 'Size', 'Rate', 'Qty', 'Amount'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
                <tbody>{edit.lines.map(l => { const k = lineKey(l); const q = Math.max(0, Math.floor(num(ef.qty[k]))); return (
                  <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}>
                    <td style={styles.td}>{nameFor(names, l.batch) ? <><b>{nameFor(names, l.batch)}</b><div style={{ fontSize: 10, color: '#64748b' }}>{l.model} · {l.batch}</div></> : <>{l.model}<div style={{ fontSize: 10, color: '#64748b' }}>{l.batch}</div></>}</td><td style={styles.td}>{l.design === '-' ? '' : l.design}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{l.size === '-' ? '—' : l.size}</td>
                    <td style={styles.td}>{l.rate ? `₹${l.rate}` : '-'}</td>
                    <td style={styles.td}><input aria-label={tr(`எண்ணிக்கை திருத்து ${k}`, `Edit Qty ${k}`)} type="number" min={0} step={1} value={ef.qty[k] ?? ''} onChange={e => setEf({ ...ef, qty: { ...ef.qty, [k]: e.target.value } })} style={{ ...styles.tblInput, width: 76 }} /></td>
                    <td style={{ ...styles.td, textAlign: 'right' }}>{l.rate ? (q * l.rate).toFixed(2) : '-'}</td>
                  </tr>); })}</tbody>
              </TableWrap>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginTop: 10 }}>
                <div><label style={styles.label}>{tr(`தள்ளுபடி`, `Discount`)}</label><div style={{ display: 'flex', gap: 4 }}>
                  <select aria-label={tr('தள்ளுபடி முறை திருத்து', 'Edit mode of Discount')} value={ef.dMode} onChange={e => setEf({ ...ef, dMode: e.target.value as 'amt' | 'pct', disc: '' })} style={{ ...styles.input, width: 64 }}><option value="amt">₹</option><option value="pct">%</option></select>
                  <input aria-label={tr('தள்ளுபடி திருத்து', 'Edit Discount')} type="number" min={0} step="any" value={ef.disc} onChange={e => setEf({ ...ef, disc: e.target.value })} style={styles.input} /></div></div>
                <div><label style={styles.label}>{tr(`சரக்குக் கூலி ₹`, `Freight ₹`)}</label><input aria-label={tr('சரக்குக் கூலி திருத்து', 'Edit Freight')} type="number" min={0} value={ef.freight} onChange={e => setEf({ ...ef, freight: e.target.value })} style={styles.input} /></div>
                <div><label style={styles.label}>{tr(`மற்றவை பெயர்`, `Other name`)}</label><input aria-label={tr('மற்றவை பெயர் திருத்து', 'Edit Other Label')} value={ef.otherLbl} onChange={e => setEf({ ...ef, otherLbl: e.target.value })} style={styles.input} /></div>
                <div><label style={styles.label}>{tr(`மற்றவை ₹`, `Other ₹`)}</label><input aria-label={tr('மற்றவை திருத்து', 'Edit Other')} type="number" min={0} value={ef.other} onChange={e => setEf({ ...ef, other: e.target.value })} style={styles.input} /></div>
                <div><label style={styles.label}>{tr(`ஜிஎஸ்டி %`, `GST %`)}</label><select aria-label={tr('ஜிஎஸ்டி சதவீதம் திருத்து', 'Edit GST Percent')} value={ef.gst} onChange={e => setEf({ ...ef, gst: e.target.value })} style={styles.input}>{gstChoices(ef.gst).map(g => <option key={g} value={g}>{g === '0' ? tr('ஜிஎஸ்டி இல்லை', 'No GST') : g + '%'}</option>)}</select></div>
                <div><label style={styles.label}>{tr(`போக்குவரத்து`, `Transport`)}</label><input aria-label={tr('போக்குவரத்து திருத்து', 'Edit Transport')} list="slip-transports" value={ef.transport} onChange={e => setEf({ ...ef, transport: e.target.value })} style={styles.input} /></div>
                <div><label style={styles.label}>{tr(`எல்ஆர் / வாகனம்`, `LR / Vehicle`)}</label><input aria-label={tr('எல்ஆர் திருத்து', 'Edit LR')} value={ef.lr} onChange={e => setEf({ ...ef, lr: e.target.value })} style={styles.input} /></div>
                <div><label style={styles.label}>{tr(`கட்டுகள்`, `Bundles`)}</label><input aria-label={tr('கட்டுகள் திருத்து', 'Edit Bundles')} value={ef.bundles} onChange={e => setEf({ ...ef, bundles: e.target.value })} style={styles.input} /></div>
              </div>
              <div style={{ marginTop: 10, textAlign: 'right', fontSize: 13 }}>{c.lines.reduce((a, l) => a + l.qty, 0)} Pcs{c.totals.goods > 0 && <> • Goods ₹ {c.totals.goods.toFixed(2)}{c.discount > 0 && <> {tr(`• தள்ளுபடி − ₹ ${c.discount.toFixed(2)}`, `• Discount − ₹ ${c.discount.toFixed(2)}`)}</>} • <b aria-label={tr('இறுதி மொத்தம் திருத்து', 'Edit Grand total')}>{tr(`மொத்தம் ₹ ${c.totals.grand.toFixed(2)}`, `Total ₹ ${c.totals.grand.toFixed(2)}`)}</b></>}</div>
            </>}
            {ret && <div style={{ fontSize: 12, color: '#64748b', marginTop: 8 }}>{tr(`ரிட்டர்ன் ஸ்லிப்பில் தேதி / குறிப்பு மட்டும் மாற்றலாம். பீஸ் தவறு என்றால் நீக்கி புதிதாக ரிட்டர்ன் போடவும்.`, `In a Return Slip only Date / Note can be changed. If the Pcs are wrong, delete it and make a new Return.`)}</div>}
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
            <button type="button" onClick={() => { setEdit(null); setEf(null); }} style={styles.secondaryBtn}>{tr(`ரத்து`, `Cancel`)}</button>
            <button type="button" aria-label={tr('ஸ்லிப் திருத்தம் சேமி', 'Save Slip Edit')} disabled={busy} onClick={saveEdit} style={styles.primaryBtn}>{busy ? '...' : admin ? 'Save' : tr('அட்மினுக்கு அனுப்பு', 'Send to Admin')}</button>
          </div>
        </Modal>); })()}
    </div>
  );
}
