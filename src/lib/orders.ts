import { readJson, writeJson } from './masterStore';
import { fmtDate } from './helpers';
import { nameFor } from './batchNames';
import { partyLines, type Party } from './parties';
import { companyLines, termsOf, type Company } from './company';
import type { PackingSlip, SlipLine } from './packingSlip';
import type { ShareDoc } from './share';
import { NO_SIZE } from './sizeLedger';

/**
 * Sales Orders (கட்டம் 1: Party Order, Ready Stock).  Storage JSON  store/orders.json  – no database change.
 * An order never touches stock.  Stock is reduced only when the Office turns the order into a Packing Slip
 * (the slip carries `orderNo`, so one order can never be billed twice).
 */
export type OrderStatus = 'SUBMITTED' | 'PROCESSING' | 'BILLED' | 'REJECTED' | 'CANCELLED';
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
export async function addOrder(make: (no: string) => Order): Promise<Order> {
  const cur = await loadOrders();
  const o = make(nextOrderNo(cur));
  await saveAll([...cur, o]);
  return o;
}

/** fn returns the changed order, or null = "not allowed now" (nothing is written) */
export async function updateOrder(no: string, fn: (o: Order) => Order | null): Promise<Order | null> {
  const cur = await loadOrders();
  const i = cur.findIndex(o => o.no === no);
  if (i < 0) return null;
  const next = fn(cur[i]);
  if (!next) return null;
  cur[i] = next;
  await saveAll(cur);
  return next;
}

const ev = (o: Order, t: string, by: string, note?: string): OrderEvent[] => [...(o.events || []), { t, by, at: new Date().toISOString(), ...(note ? { note } : {}) }];

/** Office takes the order to make its slip. Returns the order, or null if somebody else already has it. */
export async function claimOrder(no: string, by: string): Promise<Order | null> {
  return updateOrder(no, o => {
    const stale = o.status === 'PROCESSING' && (o.lockedBy === by || Date.now() - Date.parse(o.lockedAt || '') > LOCK_MS);
    if (o.status !== 'SUBMITTED' && !stale) return null;
    const at = new Date().toISOString();
    return { ...o, status: 'PROCESSING', lockedBy: by, lockedAt: at, events: ev(o, 'CLAIM', by) };
  });
}
export const releaseOrder = (no: string, by: string) => updateOrder(no, o => (o.status === 'PROCESSING' && o.lockedBy === by ? { ...o, status: 'SUBMITTED', lockedBy: undefined, lockedAt: undefined, events: ev(o, 'RELEASE', by) } : null));
export const markOrderBilled = (no: string, slipNo: string, by: string) => updateOrder(no, o => (o.status === 'BILLED' ? null : { ...o, status: 'BILLED', slipNo, lockedBy: undefined, lockedAt: undefined, events: ev(o, 'BILLED', by, slipNo) }));
export const rejectOrder = (no: string, by: string, reason: string) => updateOrder(no, o => (o.status === 'SUBMITTED' ? { ...o, status: 'REJECTED', reason, events: ev(o, 'REJECT', by, reason) } : null));
export const confirmReceived = (no: string, by: string) => updateOrder(no, o => (o.kind === 'INDENT' && o.status === 'BILLED' && !o.received ? { ...o, received: { at: new Date().toISOString(), by }, events: ev(o, 'RECEIVED', by) } : null));
/** Office / Admin corrects a pending order (Pcs, Colour, Rate, Remarks, delete lines) before approving it */
export const editOrder = (no: string, by: string, patch: { lines: SlipLine[]; note: string; expected?: string }, summary: string) => updateOrder(no, o => (o.status === 'SUBMITTED' && patch.lines.length > 0 ? { ...o, lines: patch.lines, note: patch.note, expected: patch.expected || undefined, events: ev(o, 'EDIT', by, summary) } : null));
export const cancelOrder = (no: string, by: string) => updateOrder(no, o => (o.status === 'SUBMITTED' ? { ...o, status: 'CANCELLED', events: ev(o, 'CANCEL', by) } : null));

/**
 * The real status: an order is BILLED only while a slip (not deleted) carries its number.
 * If that slip was deleted later, the order opens again.
 */
export function effectiveStatus(o: Order, slips: PackingSlip[]): { status: OrderStatus; slipNo?: string; reopened?: boolean } {
  const s = slips.find(x => !x.void && x.orderNo === o.no);
  if (s) return { status: 'BILLED', slipNo: s.no };
  if (o.status === 'BILLED') return { status: 'SUBMITTED', reopened: true };
  return { status: o.status };
}

export const orderPcs = (o: Pick<Order, 'lines'>) => o.lines.reduce((a, l) => a + l.qty, 0);
export const orderValue = (o: Pick<Order, 'lines'>) => Math.round(o.lines.reduce((a, l) => a + l.qty * (l.rate || 0), 0) * 100) / 100;

export const STATUS_LABEL: Record<OrderStatus, { text: string; bg: string; color: string }> = {
  SUBMITTED: { text: 'Pending', bg: '#fef3c7', color: '#92400e' },
  PROCESSING: { text: 'Slip தயாராகிறது', bg: '#dbeafe', color: '#1e40af' },
  BILLED: { text: 'Billed ✔', bg: '#dcfce7', color: '#166534' },
  REJECTED: { text: 'Rejected', bg: '#fee2e2', color: '#991b1b' },
  CANCELLED: { text: 'Cancelled', bg: '#e2e8f0', color: '#475569' }
};

/** the printable / WhatsApp-able Order Form */
export function orderDoc(o: Order, company: Company, parties: Party[], names: Record<string, string>): ShareDoc {
  const pr = parties.find(x => x.name === o.party);
  const buyer = partyLines({ ...(pr || {}), phone: pr?.phone || o.partyPhone || '', gst: pr?.gst || o.partyGst || '' });
  const m2 = (n: number) => n.toFixed(2);
  const val = orderValue(o);
  return {
    title: `${o.kind === 'INDENT' ? 'Showroom Indent' : 'Order Form'} ${o.no}`, subtitle: `${o.party} • ${fmtDate(o.date)}`,
    header: [...(company.name ? companyLines(company) : []), `Party: ${o.party}`, ...buyer, `Order எடுத்தவர்: ${o.by}${o.expected ? ` • எதிர்பார்க்கும் தேதி: ${fmtDate(o.expected)}` : ''}`],
    headers: o.kind === 'INDENT' ? ['S.N', 'Local Name', 'Item', 'Design', 'Colour', 'Size', 'Qty', 'MRP ₹'] : ['S.N', 'Local Name', 'Item', 'Design', 'Colour', 'Size', 'Qty', 'Rate ₹', 'Amount ₹'],
    rows: o.lines.map((l, i) => {
      const base = [i + 1, (nameFor(names, l.batch) || '-') + (l.remark ? ` (${l.remark})` : ''), l.model, l.design === '-' ? '' : l.design, l.color === '-' ? '' : l.color, l.size === NO_SIZE || l.size === '-' ? '—' : l.size, l.qty];
      return o.kind === 'INDENT' ? [...base, l.mrp || '-'] : [...base, l.rate || '-', l.rate ? m2(l.qty * l.rate) : '-'];
    }),
    footer: [`மொத்தம்: ${orderPcs(o)} Pcs`, ...(o.kind !== 'INDENT' && val > 0 ? [`Order மதிப்பு (GST தவிர): ₹ ${m2(val)}`] : []), ...(o.note ? [`Note: ${o.note}`] : []), o.kind === 'INDENT' ? 'இது Indent படிவம் மட்டுமே; Godown Packing Slip ஆனபின்பே Stock குறையும்.' : 'இது Order படிவம் மட்டுமே; Approve செய்து Packing Slip ஆனபின்பே Stock குறையும்.'],
    terms: termsOf(company),
    signatures: ['Order taken by', 'Approved by', `For ${company.name || 'Company'} — Authorised signatory`]
  };
}
