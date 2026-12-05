import { readJson, writeJson, archiveJsonItem, withKvRetry } from './masterStore';
import { logAction } from './audit';
import { tr } from './i18n';

/**
 * 💳 Tailor wage payments – money actually given to a tailor (wages paid, advance, deduction).
 * Storage JSON  store/tailor_pay.json  (no database change).  Balance = wages earned (received work) − paid − advance − deduction.
 * Deleting an entry keeps a copy in the Recycle Bin.
 */
export type PayKind = 'PAID' | 'ADVANCE' | 'DEDUCT';
export interface TailorPay { id: string; date: string; tailor: string; kind: PayKind; amount: number; note: string; by: string; at: string }
const PATH = 'store/tailor_pay.json';

export const PAY_LABEL: Record<PayKind, () => string> = {
  PAID: () => tr('கூலி கொடுத்தது', 'Wages paid'),
  ADVANCE: () => tr('முன்பணம்', 'Advance'),
  DEDUCT: () => tr('பிடித்தம்', 'Deduction')
};

export async function loadPays(): Promise<TailorPay[]> {
  const j: any = await readJson<any>(PATH);
  return Array.isArray(j.entries) ? j.entries : [];
}

export const addPay = (e: { date: string; tailor: string; kind: PayKind; amount: number; note: string; by: string }): Promise<TailorPay> => withKvRetry(async () => {
  const cur = await loadPays();
  const row: TailorPay = { ...e, id: `tp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, at: new Date().toISOString() };
  await writeJson(PATH, { entries: [...cur, row] });
  logAction(`Tailor pay: ${e.tailor} ${e.kind} ₹${e.amount}${e.note ? ' (' + e.note + ')' : ''}`);
  return row;
});

export const removePay = (id: string): Promise<void> => withKvRetry(async () => {
  const cur = await loadPays();
  const it = cur.find(x => x.id === id);
  if (!it) return;
  await archiveJsonItem({ path: PATH, arrayKey: 'entries', value: it, label: `Tailor pay: ${it.tailor} ${it.kind} ₹${it.amount} (${it.date})`, impact: [tr('தையல்காரர் பாக்கி மாறும்', 'The tailor\'s balance will change')] });
  await writeJson(PATH, { entries: cur.filter(x => x.id !== id) });
  logAction(`Tailor pay removed: ${it.tailor} ${it.kind} ₹${it.amount}`);
});

export interface PayTotals { paid: number; advance: number; deduct: number; out: number }
/** what has already gone out to (or been taken from) one tailor */
export function payTotals(list: TailorPay[], tailor: string): PayTotals {
  const t: PayTotals = { paid: 0, advance: 0, deduct: 0, out: 0 };
  list.filter(e => e.tailor === tailor).forEach(e => {
    const a = Number(e.amount) || 0;
    if (e.kind === 'PAID') t.paid += a; else if (e.kind === 'ADVANCE') t.advance += a; else t.deduct += a;
  });
  t.out = t.paid + t.advance + t.deduct;
  return t;
}
