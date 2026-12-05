import { readJson, writeJson, withKvRetry } from './masterStore';
import { fmtDate } from './helpers';
import { tr } from './i18n';

/**
 * Packing Slips (Godown → Showroom transfer OR direct party Bill). No database change – Storage JSON  store/slips.json.
 * The stock itself is reduced in pommys_ready_stock; Showroom slips also write pommys_showroom_transfers (challan = slip no).
 */
export type SlipKind = 'Showroom' | 'Bill' | 'Return';
export interface SlipLine { batch: string; model: string; design: string; color: string; size: string; qty: number; mrp: number; rate: number; /** Order only: colour wish (Assorted / Light / Dark / Medium) and free remark */ pref?: string; remark?: string; /** Order only: 'WIP' = booked against pieces still in production (batch = the WIP batch) */ src?: 'WIP'; stage?: string }
export interface PackingSlip { no: string; date: string; kind: SlipKind; party: string; partyPhone?: string; partyGst?: string; note: string; ref?: string; /** Sales Order (OR-0001) this slip was made from */ orderNo?: string; lines: SlipLine[]; by: string; at: string;
  /** bill extras (all optional) */
  discount?: number; discountPct?: number; freight?: number; other?: number; otherLabel?: string; gstPct?: number; transport?: string; lr?: string; bundles?: string;
  /** deleted slips stay in the file (number never re-used, audit trail) but are hidden everywhere */
  void?: boolean; voidAt?: string; voidBy?: string; editedAt?: string; editedBy?: string }
const PATH = 'store/slips.json';

/** every slip in the file, including deleted (void) ones – used for numbering and for edit / delete */
export async function loadSlipsAll(): Promise<PackingSlip[]> {
  const j: any = await readJson<any>(PATH);
  return Array.isArray(j.slips) ? j.slips : [];
}
export const activeSlips = (all: PackingSlip[]) => all.filter(s => !s.void);
export async function loadSlips(): Promise<PackingSlip[]> {
  return activeSlips(await loadSlipsAll());
}
export const saveSlipsAll = (slips: PackingSlip[]) => writeJson(PATH, { slips });

/** next number from the latest file: PS-0001, PS-0002 … */
export const nextSlipNo = (slips: PackingSlip[]): string => {
  const mx = slips.reduce((m, s) => { const n = /^(?:PS|RT)-(\d+)$/.exec(s.no); return n ? Math.max(m, Number(n[1])) : m; }, 0);
  return `PS-${String(mx + 1).padStart(4, '0')}`;
};

/** re-reads the latest file, lets `fn` add the slip (so two people never overwrite each other), writes */
export const addSlip = (make: (no: string) => PackingSlip): Promise<PackingSlip> => withKvRetry(async () => {
  const cur = await loadSlipsAll(); // deleted numbers are never given again
  const slip = make(nextSlipNo(cur));
  await writeJson(PATH, { slips: [...cur, slip] });
  return slip;
});

export const slipPcs = (s: PackingSlip) => s.lines.reduce((a, l) => a + l.qty, 0);

/** Busy-friendly rows: one line per Item / Design / Colour / Size */
export const SLIP_HEADERS = ['Slip No', tr('தேதி', 'Date'), tr('வகை', 'Type'), 'Party / Showroom', tr('பொருள்', 'Item'), tr('டிசைன்', 'Design'), tr('நிறம்', 'Colour'), tr('சைஸ்', 'Size'), tr('எண்ணிக்கை', 'Qty'), tr('அலகு', 'Unit'), tr('எம்ஆர்பி', 'MRP'), tr('ரேட்', 'Rate'), tr('தொகை', 'Amount'), tr('பார்ட்டி மொபைல்', 'Party Mobile'), tr('பார்ட்டி ஜிஎஸ்டி', 'Party GST')];
export function slipRows(s: PackingSlip): (string | number)[][] {
  return [SLIP_HEADERS, ...s.lines.map(l => [s.no, fmtDate(s.date), s.kind === 'Bill' ? 'Bill' : s.kind === 'Return' ? 'Return' : 'Transfer', s.party, l.model, l.design === '-' ? '' : l.design, l.color === '-' ? '' : l.color, l.size, l.qty, 'PCS', l.mrp || '', l.rate || '', l.rate ? Math.round(l.rate * l.qty * 100) / 100 : '', s.partyPhone || '', s.partyGst || ''])];
}

/** goods value, charges, GST and grand total (rounded to the rupee) of a slip */
export function slipTotals(s: Pick<PackingSlip, 'lines' | 'discount' | 'freight' | 'other' | 'gstPct'>) {
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const goods = r2(s.lines.reduce((a, l) => a + r2(l.qty * (l.rate || 0)), 0));
  const discount = r2(s.discount || 0), freight = r2(s.freight || 0), other = r2(s.other || 0);
  const taxable = r2(Math.max(0, goods - discount + freight + other));
  const gst = r2(taxable * (s.gstPct || 0) / 100);
  const raw = taxable + gst; const grand = Math.round(raw); const roundOff = r2(grand - raw);
  return { goods, discount, freight, other, taxable, gst, roundOff, grand };
}

/**
 * GST split for a bill: seller and buyer in the same State (first 2 digits of GSTIN) → CGST + SGST (half each, paise-exact: the two
 * always add up to the GST); different State → IGST; State unknown (GSTIN missing) → plain GST.
 */
export interface GstPart { label: string; amount: number }
export function gstSplit(gst: number, pct: number, sellerGst?: string, buyerGst?: string): { kind: 'NONE' | 'INTRA' | 'INTER' | 'UNKNOWN'; parts: GstPart[] } {
  if (!(gst > 0)) return { kind: 'NONE', parts: [] };
  const r = (x: number) => Math.round(x * 100) / 100;
  const a = (sellerGst || '').trim().slice(0, 2), b = (buyerGst || '').trim().slice(0, 2);
  const known = /^\d{2}$/.test(a) && /^\d{2}$/.test(b);
  if (known && a === b) { const cg = r(gst / 2); return { kind: 'INTRA', parts: [{ label: `CGST ${pct / 2}%`, amount: cg }, { label: `SGST ${pct / 2}%`, amount: r(gst - cg) }] }; }
  return { kind: known ? 'INTER' : 'UNKNOWN', parts: [{ label: `${known ? 'IGST' : 'GST'} ${pct}%`, amount: gst }] };
}

/** pieces of each Bill-slip line already returned: key = billSlipNo|batch|size */
export const returnedMap = (slips: PackingSlip[]): Map<string, number> => {
  const m = new Map<string, number>();
  slips.filter(s => s.kind === 'Return' && s.ref).forEach(s => s.lines.forEach(l => { const k = `${s.ref}|${l.batch}|${l.size}`; m.set(k, (m.get(k) || 0) + l.qty); }));
  return m;
};
