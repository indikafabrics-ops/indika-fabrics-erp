import { readJson, writeJson, withKvRetry } from './masterStore';
import { getSettings } from './settings';
import { fmtDate } from './helpers';
import { nameFor } from './batchNames';
import { partyLines, type Party } from './parties';
import { companyLines, termsOf, type Company } from './company';
import type { PackingSlip, SlipLine } from './packingSlip';
import type { ShareDoc } from './share';
import { NO_SIZE } from './sizeLedger';
import { tr } from './i18n';

/**
 * Sales Orders (கட்டம் 1: Party Order, Ready Stock).  Storage JSON  store/orders.json  – no database change.
 * An order never touches stock.  Stock is reduced only when the Office turns the order into a Packing Slip
 * (the slip carries `orderNo`, so one order can never be billed twice).
 */
export type OrderStatus = 'SUBMITTED' | 'PROCESSING' | 'PARTLY' | 'BILLED' | 'REJECTED' | 'CANCELLED';
export interface OrderEvent { t: string; by: string; at: string; note?: string }
export interface Order {
  no: string; date: string; party: string; partyPhone?: string; partyGst?: string; note: string; lines: SlipLine[];
  status: OrderStatus; by: string; byRole: string; at: string; expected?: string;
  /** Office has taken the order to make the slip (lock, so two people never bill it together) */
  lockedBy?: string; lockedAt?: string;
  slipNo?: string; reason?: string; events: OrderEvent[];
  /** 'INDENT' = a Showroom asking the Godown for stock (party = the Showroom name); default = customer / party order */
  kind?: 'ORDER' | 'INDENT'; showroom?: string;
  /** Showroom confirms the goods reached it */
  received?: { at: string; by: string };
  /** a customer's own order needs the Salesman's approval first (Admin can approve at any stage) */
  salesmanOk?: { by: string; at: string };
  /** all slips made from this order (a partly ready order gets more than one) */
  slipNos?: string[];
}
const PATH = 'store/orders.json';
const LOCK_MS = 10 * 60 * 1000; // an abandoned lock can be taken over after 10 minutes
export const PREFILL_KEY = 'pommys_order_to_slip';
export const NEW_ORDER_KEY = 'pommys_new_order';
/** set by the Catalog's "🛒 Order" button: `model|design` of the card to open on the Order form */
export const ORDER_ITEM_KEY = 'pommys_order_item';

export async function loadOrders(): Promise<Order[]> {
  const j: any = await readJson<any>(PATH);
  return Array.isArray(j.orders) ? j.orders : [];
}
const saveAll = (orders: Order[]) => writeJson(PATH, { orders });

export const nextOrderNo = (orders: Order[]): string => {
  const mx = orders.reduce((m, o) => { const n = /^OR-(\d+)$/.exec(o.no); return n ? Math.max(m, Number(n[1])) : m; }, 0);
  return `OR-${String(mx + 1).padStart(4, '0')}`;
};

/** re-reads the latest file first so two people never overwrite each other */
export const addOrder = (make: (no: string) => Order): Promise<Order> => withKvRetry(async () => {
  const cur = await loadOrders();
  const o = make(nextOrderNo(cur));
  await saveAll([...cur, o]);
  return o;
});

/** fn returns the changed order, or null = "not allowed now" (nothing is written) */
export const updateOrder = (no: string, fn: (o: Order) => Order | null): Promise<Order | null> => withKvRetry(async () => {
  const cur = await loadOrders();
  const i = cur.findIndex(o => o.no === no);
  if (i < 0) return null;
  const next = fn(cur[i]);
  if (!next) return null;
  cur[i] = next;
  await saveAll(cur);
  return next;
});

const ev = (o: Order, t: string, by: string, note?: string): OrderEvent[] => [...(o.events || []), { t, by, at: new Date().toISOString(), ...(note ? { note } : {}) }];

/** Office takes the order to make a slip. Returns the order, or null if somebody else already has it. */
export async function claimOrder(no: string, by: string, isAdmin = false): Promise<Order | null> {
  return updateOrder(no, o => {
    // a customer's own order needs the Salesman's approval first (Admin may take it at any stage)
    if (o.status === 'SUBMITTED' && o.byRole === 'CUSTOMER' && !o.salesmanOk && !isAdmin) return null;
    const open = o.status === 'SUBMITTED' || o.status === 'PARTLY';
    const stale = o.status === 'PROCESSING' && (o.lockedBy === by || Date.now() - Date.parse(o.lockedAt || '') > LOCK_MS);
    if (!open && !stale) return null;
    const at = new Date().toISOString();
    return { ...o, status: 'PROCESSING', lockedBy: by, lockedAt: at, events: ev(o, 'CLAIM', by) };
  });
}
/** back to the waiting state (nothing billed yet → Pending, some billed → Partly) */
const idle = (o: Order): OrderStatus => ((o.slipNos || []).length > 0 ? 'PARTLY' : 'SUBMITTED');
export const releaseOrder = (no: string, by: string) => updateOrder(no, o => (o.status === 'PROCESSING' && o.lockedBy === by ? { ...o, status: idle(o), lockedBy: undefined, lockedAt: undefined, events: ev(o, 'RELEASE', by) } : null));
/** a slip was made from this order; whether it is now fully billed is worked out from the slips (effectiveStatus) */
export const markOrderBilled = (no: string, slipNo: string, by: string) => updateOrder(no, o => ((o.slipNos || []).includes(slipNo) ? null : { ...o, status: 'PARTLY', slipNo, slipNos: [...(o.slipNos || []), slipNo], lockedBy: undefined, lockedAt: undefined, events: ev(o, 'SLIP', by, slipNo) }));
export const rejectOrder = (no: string, by: string, reason: string) => updateOrder(no, o => (o.status === 'SUBMITTED' ? { ...o, status: 'REJECTED', reason, events: ev(o, 'REJECT', by, reason) } : null));
export const confirmReceived = (no: string, by: string) => updateOrder(no, o => (o.kind === 'INDENT' && (o.slipNos || []).length > 0 && !o.received ? { ...o, received: { at: new Date().toISOString(), by }, events: ev(o, 'RECEIVED', by) } : null));
/** Salesman approves a customer's own order (Office then makes the slip) */
export const approveBySalesman = (no: string, by: string) => updateOrder(no, o => (o.status === 'SUBMITTED' && !o.salesmanOk ? { ...o, salesmanOk: { by, at: new Date().toISOString() }, events: ev(o, 'SALESMAN_OK', by) } : null));
/** Office / Admin corrects a pending order (Pcs, Colour, Rate, Remarks, add / delete lines) before approving it */
export const editOrder = (no: string, by: string, patch: { lines: SlipLine[]; note: string; expected?: string }, summary: string) => updateOrder(no, o => (o.status === 'SUBMITTED' && patch.lines.length > 0 ? { ...o, lines: patch.lines, note: patch.note, expected: patch.expected || undefined, events: ev(o, 'EDIT', by, summary) } : null));
export const cancelOrder = (no: string, by: string, reason = '') => updateOrder(no, o => (o.status === 'SUBMITTED' ? { ...o, status: 'CANCELLED', reason: reason || o.reason, events: ev(o, 'CANCEL', by, reason || undefined) } : null));

/** an item is the same item whatever batch / colour it was taken from */
export const lineKey = (l: Pick<SlipLine, 'model' | 'design' | 'size'>) => `${l.model}|${l.design}|${l.size}`;
export interface Balance { key: string; model: string; design: string; size: string; ordered: number; billed: number; left: number; wipOrdered: number; /** pieces still waiting for production (billing fills the Ready part of an item first) */ leftWip: number; wip: boolean; stage?: string }
/** per item: ordered, billed so far (all non-deleted slips of this order) and what is still to be given */
export function orderBalance(o: Order, slips: PackingSlip[]): Balance[] {
  const billed = new Map<string, number>();
  slips.filter(s => !s.void && s.orderNo === o.no && s.kind !== 'Return').forEach(s => s.lines.forEach(l => billed.set(lineKey(l), (billed.get(lineKey(l)) || 0) + l.qty)));
  const rows = new Map<string, Balance>();
  o.lines.forEach(l => {
    const k = lineKey(l); const r = rows.get(k);
    const w = l.src === 'WIP' ? l.qty : 0;
    if (r) { r.ordered += l.qty; r.wipOrdered += w; if (l.src === 'WIP') r.stage = r.stage || l.stage; } else rows.set(k, { key: k, model: l.model, design: l.design, size: l.size, ordered: l.qty, billed: 0, left: 0, wipOrdered: w, leftWip: 0, wip: false, stage: l.stage });
  });
  rows.forEach(r => { r.billed = billed.get(r.key) || 0; r.left = Math.max(0, r.ordered - r.billed); r.leftWip = Math.min(r.left, Math.max(0, r.wipOrdered - Math.max(0, r.billed - (r.ordered - r.wipOrdered)))); r.wip = r.leftWip > 0; });
  return Array.from(rows.values());
}
/** pieces already promised (booked) against production by orders that are still open – per model|design|size */
export function wipBooked(orders: Order[], slips: PackingSlip[]): Map<string, number> {
  const m = new Map<string, number>();
  orders.filter(o => o.status !== 'REJECTED' && o.status !== 'CANCELLED').forEach(o => orderBalance(o, slips).filter(b => b.leftWip > 0).forEach(b => m.set(b.key, (m.get(b.key) || 0) + b.leftWip)));
  return m;
}

/**
 * The real status, worked out from the slips (a deleted slip opens the order again):
 * every item given → BILLED, only some → PARTLY (the rest waits, e.g. for production), none → as stored.
 */
export function effectiveStatus(o: Order, slips: PackingSlip[]): { status: OrderStatus; slipNo?: string; slipNos: string[]; reopened?: boolean; left: number; leftWip: number; late?: boolean } {
  const mine = slips.filter(x => !x.void && x.orderNo === o.no);
  const slipNos = mine.map(x => x.no);
  const bal = orderBalance(o, slips);
  const left = bal.reduce((a, b) => a + b.left, 0), leftWip = bal.reduce((a, b) => a + b.leftWip, 0);
  const late = leftWip > 0 && Date.now() - Date.parse(o.at || o.date) > getSettings().partlyLateDays * 24 * 3600 * 1000;
  const base = { slipNos, slipNo: slipNos[slipNos.length - 1], left, leftWip, late };
  if (o.status === 'REJECTED' || o.status === 'CANCELLED') return { ...base, status: o.status };
  if (mine.length > 0) return { ...base, status: left === 0 ? 'BILLED' : 'PARTLY' };
  if (o.status === 'BILLED' || o.status === 'PARTLY') return { ...base, status: 'SUBMITTED', reopened: true };
  return { ...base, status: o.status };
}
/** Office gives up the part still waiting for production (customer will not wait) */
export const releaseWip = (no: string, by: string, slips: PackingSlip[]) => updateOrder(no, o => {
  if (o.status === 'PROCESSING') return null;
  // per item keep only the WIP pieces that were already given (billing fills the Ready part first)
  const keep = new Map(orderBalance(o, slips).map(b => [b.key, Math.max(0, b.billed - (b.ordered - b.wipOrdered))]));
  const lines = o.lines.map(l => { if (l.src !== 'WIP') return l; const k = lineKey(l); const q = Math.min(l.qty, keep.get(k) || 0); keep.set(k, (keep.get(k) || 0) - q); return { ...l, qty: q }; }).filter(l => l.qty > 0);
  if (lines.length === o.lines.length && lines.every((l, i) => l.qty === o.lines[i].qty)) return null;
  const cancelAll = lines.length === 0;
  return { ...o, lines: cancelAll ? o.lines : lines, status: cancelAll ? 'CANCELLED' : o.status, events: ev(o, 'RELEASE_WIP', by) };
});

export const orderPcs = (o: Pick<Order, 'lines'>) => o.lines.reduce((a, l) => a + l.qty, 0);
export const orderValue = (o: Pick<Order, 'lines'>) => Math.round(o.lines.reduce((a, l) => a + Math.round(l.qty * (l.rate || 0) * 100) / 100, 0) * 100) / 100;

export const STATUS_LABEL: Record<OrderStatus, { text: string; bg: string; color: string }> = {
  SUBMITTED: { get text() { return tr('நிலுவை', 'Pending'); }, bg: '#fef3c7', color: '#92400e' },
  PROCESSING: { get text() { return tr('சீட்டு தயாராகிறது', 'Slip in progress'); }, bg: '#dbeafe', color: '#1e40af' },
  PARTLY: { get text() { return tr('பாதி அனுப்பப்பட்டது', 'Partly sent'); }, bg: '#ede9fe', color: '#5b21b6' },
  BILLED: { get text() { return tr('பில் போடப்பட்டது ✔', 'Billed ✔'); }, bg: '#dcfce7', color: '#166534' },
  REJECTED: { get text() { return tr('நிராகரிப்பு', 'Rejected'); }, bg: '#fee2e2', color: '#991b1b' },
  CANCELLED: { get text() { return tr('ரத்து', 'Cancelled'); }, bg: '#e2e8f0', color: '#475569' }
};

/** the printable / WhatsApp-able Order Form */
export function orderDoc(o: Order, company: Company, parties: Party[], names: Record<string, string>): ShareDoc {
  const pr = parties.find(x => x.name === o.party);
  const buyer = partyLines({ ...(pr || {}), phone: pr?.phone || o.partyPhone || '', gst: pr?.gst || o.partyGst || '' });
  const m2 = (n: number) => n.toFixed(2);
  const val = orderValue(o);
  return {
    title: `${o.kind === 'INDENT' ? tr('ஷோரூம் இண்டென்ட்', 'Showroom Indent') : tr('ஆர்டர் படிவம்', 'Order Form')} ${o.no}`, subtitle: `${o.party} • ${fmtDate(o.date)}`,
    header: [...(company.name ? companyLines(company) : []), `${tr('பார்ட்டி', 'Party')}: ${o.party}`, ...buyer, `${tr('ஆர்டர் எடுத்தவர்', 'Order taken by')}: ${o.by}${o.expected ? ` • ${tr('எதிர்பார்க்கும் தேதி', 'Expected date')}: ${fmtDate(o.expected)}` : ''}`],
    headers: o.kind === 'INDENT' ? [tr('வ.எண்', 'S.N'), tr('உள்ளூர் பெயர்', 'Local Name'), tr('பொருள்', 'Item'), tr('டிசைன்', 'Design'), tr('நிறம்', 'Colour'), tr('சைஸ்', 'Size'), tr('எண்ணிக்கை', 'Qty'), 'MRP ₹'] : [tr('வ.எண்', 'S.N'), tr('உள்ளூர் பெயர்', 'Local Name'), tr('பொருள்', 'Item'), tr('டிசைன்', 'Design'), tr('நிறம்', 'Colour'), tr('சைஸ்', 'Size'), tr('எண்ணிக்கை', 'Qty'), tr('விலை ₹', 'Rate ₹'), tr('தொகை ₹', 'Amount ₹')],
    rows: o.lines.map((l, i) => {
      const base = [i + 1, (nameFor(names, l.batch) || '-') + (l.remark ? ` (${l.remark})` : ''), l.model, l.design === '-' ? '' : l.design, l.color === '-' ? '' : l.color, l.size === NO_SIZE || l.size === '-' ? '—' : l.size, l.qty];
      return o.kind === 'INDENT' ? [...base, l.mrp || '-'] : [...base, l.rate || '-', l.rate ? m2(l.qty * l.rate) : '-'];
    }),
    footer: [`${tr('மொத்தம்', 'Total')}: ${orderPcs(o)} ${tr('பீஸ்', 'Pcs')}`, ...(o.kind !== 'INDENT' && val > 0 ? [`${tr('ஆர்டர் மதிப்பு (GST தவிர)', 'Order value (excl. GST)')}: ₹ ${m2(val)}`] : []), ...(o.note ? [`${tr('குறிப்பு', 'Note')}: ${o.note}`] : []), o.kind === 'INDENT' ? tr('இது இண்டென்ட் படிவம் மட்டுமே; கிடங்கில் பேக்கிங் சீட்டு ஆனபின்பே இருப்பு குறையும்.', 'This is only an Indent form; stock reduces only after the Godown makes the Packing Slip.') : tr('இது ஆர்டர் படிவம் மட்டுமே; ஏற்று பேக்கிங் சீட்டு ஆனபின்பே இருப்பு குறையும்.', 'This is only an Order form; stock reduces only after approval and the Packing Slip.')],
    terms: termsOf(company),
    signatures: [tr('ஆர்டர் எடுத்தவர்', 'Order taken by'), tr('ஏற்றவர்', 'Approved by'), `${tr('For', 'For')} ${company.name || tr('நிறுவனம்', 'Company')} — ${tr('அங்கீகரிக்கப்பட்ட கையொப்பம்', 'Authorised signatory')}`]
  };
}
