import { logAction } from './audit';
import { supabase, adjustReady } from './supabase';
import { assertNotLocked } from './periodLock';
import { num } from './helpers';
import { loadSlipsAll, saveSlipsAll, type PackingSlip, type SlipLine } from './packingSlip';
import { loadSizeLedger, loadCutSizes, saveSizeUpdates, sizesFor, NO_SIZE, type SizeMap } from './sizeLedger';
import { tr } from './i18n';

/**
 * Edit / Delete of a saved Packing Slip (no database change – slips are Storage JSON, stock is the normal ready-stock table).
 * The operation is kept as plain data so it can wait in the Admin approval queue and be run by the Admin later.
 *  delete : Bill / Showroom → the pieces go back to the Godown (Showroom transfer rows removed);
 *           Return → the pieces are taken out of the Godown again. The slip is only marked void (number is never re-used).
 *  edit   : header fields (date, party, note, transport, charges, GST …) and the Qty of existing lines (0 = remove the line);
 *           the Godown stock moves by the difference.
 */
export const SLIP_TABLE = 'json:packing-slip';

export interface SlipPatch {
  date?: string; party?: string; partyPhone?: string; partyGst?: string; note?: string; transport?: string; lr?: string; bundles?: string;
  discount?: number; discountPct?: number; freight?: number; other?: number; otherLabel?: string; gstPct?: number;
}
export type SlipOp =
  | { t: 'delete'; no: string; by: string }
  | { t: 'edit'; no: string; by: string; patch: SlipPatch; qty?: Record<string, number> };

/** key of a slip line used in edit requests */
export const lineKey = (l: Pick<SlipLine, 'batch' | 'size'>) => `${l.batch}|${l.size}`;
const sz = (s: string) => (s === '-' || !s ? NO_SIZE : s);

async function readyRow(batch: string) {
  const { data, error } = await supabase.from('pommys_ready_stock').select('*').eq('batch_code', batch).limit(1);
  if (error) throw error;
  return data && data[0] ? data[0] : null;
}

/** move Godown stock: delta > 0 puts pieces back, delta < 0 takes pieces out. Throws (nothing changed for that batch) when the stock is not enough. */
async function moveStock(lines: { batch: string; size: string; delta: number; model?: string; design?: string; color?: string }[]): Promise<() => Promise<void>> {
  const byBatch = new Map<string, typeof lines>();
  lines.filter(l => l.delta !== 0).forEach(l => byBatch.set(l.batch, [...(byBatch.get(l.batch) || []), l]));
  if (byBatch.size === 0) return async () => { /* nothing to undo */ };
  const [ledger, cut] = await Promise.all([loadSizeLedger(), loadCutSizes()]);
  const undo: (() => Promise<void>)[] = [];
  const rollback = async () => { for (const u of undo.reverse()) { try { await u(); } catch { logAction('⚠️ Rollback முழுமையடையவில்லை — Stock / Slip-ஐச் சரிபார்க்கவும்'); } } };
  try {
    for (const [batch, ls] of byBatch) {
      const row = await readyRow(batch);
      const total = ls.reduce((a, l) => a + l.delta, 0);
      if (!row) {
        if (total < 0) throw new Error(tr(`பேட்ச் ${batch} கோடவுனில் இல்லை.`, `Batch ${batch} is not in Godown.`));
        const { data, error } = await supabase.from('pommys_ready_stock').insert([{ batch_code: batch, model_name: ls[0].model || '-', design_no: ls[0].design || '-', color: ls[0].color || '-', ready_pieces: total }]).select('id');
        if (error) throw error;
        const sizes: SizeMap = {}; ls.forEach(l => { sizes[sz(l.size)] = (sizes[sz(l.size)] || 0) + l.delta; });
        await saveSizeUpdates({ [batch]: sizes });
        undo.push(async () => { if (data && data[0]) await supabase.from('pommys_ready_stock').delete().eq('id', data[0].id); await saveSizeUpdates({ [batch]: null }); });
        continue;
      }
      const have = Math.floor(num(row.ready_pieces));
      const before = sizesFor(batch, have, ledger, cut);
      const after: SizeMap = { ...before };
      ls.forEach(l => { const k = sz(l.size); after[k] = (after[k] || 0) + l.delta; });
      for (const k of Object.keys(after)) if (after[k] < 0) throw new Error(tr(`${batch} சைஸ் ${k}: கோடவுனில் போதுமான பீஸ் இல்லை (${before[k] || 0} மட்டுமே).`, `${batch} size ${k}: not enough Pcs in Godown (only ${before[k] || 0}).`));
      if (have + total < 0) throw new Error(tr(`${batch}: கோடவுனில் போதுமான பீஸ் இல்லை (${have} மட்டுமே).`, `${batch}: not enough Pcs in Godown (only ${have}).`));
      let error: any = null; try { await adjustReady(row.id, total); } catch (e) { error = e; }
      if (error) throw error;
      undo.push(async () => { await adjustReady(row.id, -total); await saveSizeUpdates({ [batch]: before }); });
      try { await saveSizeUpdates({ [batch]: after }); } catch { /* Pcs are right; size detail can be fixed by hand */ }
    }
  } catch (e) { await rollback(); throw e; }
  return rollback;
}

const transferRows = (s: PackingSlip) => {
  const m = new Map<string, any>();
  s.lines.forEach(l => {
    const k = `${l.batch}|${l.size}`;
    const cur = m.get(k);
    if (cur) cur.transferred_pieces += l.qty;
    else m.set(k, { challan_no: s.no, transfer_date: s.date, showroom_name: s.party, batch_code: l.batch, design_no: l.design || '-', color: l.color || '-', model_name: l.model || '-', size_details: sz(l.size) === NO_SIZE ? '-' : `Size ${l.size}`, transferred_pieces: l.qty, status: 'Transferred to Showroom' });
  });
  return [...m.values()];
};

export async function applySlipOp(op: SlipOp): Promise<void> {
  const all = await loadSlipsAll();
  const slip = all.find(s => s.no === op.no && !s.void);
  if (!slip) throw new Error(tr(`ஸ்லிப் ${op.no} இப்போது இல்லை (ஏற்கனவே நீக்கப்பட்டிருக்கலாம்).`, `Slip ${op.no} no longer exists (it may already have been deleted).`));
  assertNotLocked(slip.date);
  const now = new Date().toISOString();

  if (op.t === 'delete') {
    if (slip.kind === 'Bill' && all.some(x => !x.void && x.kind === 'Return' && x.ref === slip.no)) throw new Error(tr(`${slip.no}-க்கு ரிட்டர்ன் ஸ்லிப் உள்ளது. முதலில் அந்த ரிட்டர்ன் ஸ்லிப்பை நீக்கவும்.`, `${slip.no} has a Return Slip. Delete that Return Slip first.`));
    const sign = slip.kind === 'Return' ? -1 : 1; // Bill / Showroom gave pieces away → they come back; Return brought pieces in → they go out
    const undoStock = await moveStock(slip.lines.map(l => ({ batch: l.batch, size: l.size, delta: sign * l.qty, model: l.model, design: l.design, color: l.color })));
    try {
      if (slip.kind === 'Showroom') { const { error } = await supabase.from('pommys_showroom_transfers').delete().eq('challan_no', slip.no); if (error) throw error; }
      await saveSlipsAll(all.map(x => (x.no === slip.no ? { ...x, void: true, voidAt: now, voidBy: op.by } : x)));
    } catch (e) { await undoStock(); throw e; }
    return;
  }

  // ---- edit
  const patch = op.patch || {};
  const qtyMap = op.qty || {};
  if (patch.date) { assertNotLocked(patch.date); if (patch.date > new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)) throw new Error(tr('ஸ்லிப் தேதி எதிர்காலமாக இருக்க முடியாது.', 'Slip date cannot be in the future.')); } // a slip must not be moved into a closed period (or the future)
  let lines = slip.lines;
  const moves: { batch: string; size: string; delta: number; model?: string; design?: string; color?: string }[] = [];
  if (slip.kind !== 'Return' && Object.keys(qtyMap).length) {
    const retDone = new Map<string, number>();
    if (slip.kind === 'Bill') all.filter(x => !x.void && x.kind === 'Return' && x.ref === slip.no).forEach(r => r.lines.forEach(l => retDone.set(lineKey(l), (retDone.get(lineKey(l)) || 0) + l.qty)));
    lines = slip.lines.map(l => {
      const k = lineKey(l);
      if (!(k in qtyMap)) return l;
      const q = Math.max(0, Math.floor(num(qtyMap[k])));
      if (q < (retDone.get(k) || 0)) throw new Error(tr(`${l.model} ${l.size}: ${retDone.get(k)} பீஸ் ஏற்கனவே திரும்பிவிட்டது; அதற்குக் கீழ் குறைக்க முடியாது.`, `${l.model} ${l.size}: ${retDone.get(k)} Pcs already returned; cannot reduce below that.`));
      if (q !== l.qty) moves.push({ batch: l.batch, size: l.size, delta: l.qty - q, model: l.model, design: l.design, color: l.color });
      return { ...l, qty: q };
    }).filter(l => l.qty > 0);
    if (lines.length === 0) throw new Error(tr('எல்லா வரிகளும் நீங்கிவிடும். அதற்குப் பதில் ஸ்லிப்பை நீக்கவும்.', 'All lines would be removed. Delete the slip instead.'));
  }
  const next: PackingSlip = { ...slip, ...patch, lines, editedAt: now, editedBy: op.by };
  (['transport', 'lr', 'bundles', 'otherLabel'] as const).forEach(k => { if (next[k] === '') delete next[k]; });
  (['discount', 'discountPct', 'freight', 'other', 'gstPct'] as const).forEach(k => { if (!next[k]) delete next[k]; });
  const undoStock = await moveStock(moves);
  try {
    if (slip.kind === 'Showroom') {
      const { data: old, error: re } = await supabase.from('pommys_showroom_transfers').select('*').eq('challan_no', slip.no);
      if (re) throw re;
      const { error: de } = await supabase.from('pommys_showroom_transfers').delete().eq('challan_no', slip.no);
      if (de) throw de;
      const { error: ie } = await supabase.from('pommys_showroom_transfers').insert(transferRows(next));
      if (ie) { if (old && old.length) await supabase.from('pommys_showroom_transfers').insert(old.map((o: any) => { const { id, ...rest } = o; return rest; })); throw ie; }
    }
    await saveSlipsAll(all.map(x => (x.no === slip.no ? next : x)));
  } catch (e) { await undoStock(); throw e; }
}

/** short Tamil/English text of what an edit changes – shown to the Admin in the approval queue */
export function describeEdit(slip: PackingSlip, patch: SlipPatch, qty: Record<string, number>): string {
  const parts: string[] = [];
  const lbl: Record<string, string> = { date: 'Date', party: 'Party/Showroom', note: 'Note', transport: 'Transport', lr: 'LR', bundles: 'Bundles', discount: 'Discount ₹', discountPct: 'Discount %', freight: 'Freight', other: 'Other', otherLabel: tr('மற்றவை பெயர்', 'Other name'), gstPct: 'GST %' };
  (Object.keys(patch) as (keyof SlipPatch)[]).forEach(k => { if (lbl[k]) parts.push(`${lbl[k]}: ${String((slip as any)[k] ?? '—') || '—'} → ${String(patch[k]) || '—'}`); });
  slip.lines.forEach(l => { const k = lineKey(l); if (k in qty && qty[k] !== l.qty) parts.push(`${l.model} ${l.size}: ${l.qty} → ${qty[k]} Pcs`); });
  return parts.join(' • ');
}
