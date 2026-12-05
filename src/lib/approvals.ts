import { supabase } from './supabase';
import { readJson, writeJson, withKvRetry } from './masterStore';
import { logAction } from './audit';
import { ADJ_TABLE, applyAdjOp, type AdjOp } from './showroomAdj';
import { SLIP_TABLE, applySlipOp, type SlipOp } from './slipOps';
import { safeDeleteRow } from './recycle';
import { assertNotLocked, rowDateOf } from './periodLock';
import { tr } from './i18n';

/**
 * Edit / Delete approval queue.
 * Staff (Office / Salesman) never change or remove a saved record directly: the change is filed as a request
 * (kept in Storage: assets/catalog/requests.json) and waits in the Admin login.
 * Only when the Admin approves is the change really written to the database. Admin's own changes run at once.
 */
const PATH = 'catalog/requests.json';

export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'failed';

export interface ChangeRequest {
  id: string;
  ts: string;
  by: string;
  byName: string;
  action: 'update' | 'delete';
  table: string;
  rowId: string | number;
  label: string;
  changes?: Record<string, any>;
  before?: Record<string, any>;
  status: RequestStatus;
  decidedBy?: string;
  decidedAt?: string;
  note?: string;
}

export async function loadRequests(): Promise<ChangeRequest[]> {
  const all = await readJson<ChangeRequest>(PATH);
  return Object.values(all).sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
}

const saveRequest = (r: ChangeRequest) => withKvRetry(async () => {
  const all = await readJson<ChangeRequest>(PATH); // re-read so two people do not overwrite each other
  all[r.id] = r;
  await writeJson(PATH, all);
});

/** really perform the change in the database */
export async function executeChange(r: Pick<ChangeRequest, 'action' | 'table' | 'rowId' | 'changes'> & { label?: string; before?: Record<string, any> }): Promise<void> {
  // Showroom hand corrections live in Storage JSON, not in a table: apply the saved operation
  if (r.table === ADJ_TABLE) {
    const op = r.changes?._op as AdjOp | undefined;
    if (!op) throw new Error(tr('மாற்றத் தகவல் இல்லை.', 'No change details.'));
    await applyAdjOp(String(r.rowId), op);
    return;
  }
  // Packing Slip edit / delete (slip file + Godown stock)
  if (r.table === SLIP_TABLE) {
    const op = r.changes?._op as SlipOp | undefined;
    if (!op) throw new Error(tr('மாற்றத் தகவல் இல்லை.', 'No change details.'));
    await applySlipOp(op);
    return;
  }
  const { data, error: readErr } = await supabase.from(r.table).select('*').eq('id', r.rowId).limit(1);
  if (readErr) throw readErr;
  if (!data || data.length === 0) throw new Error(tr('இந்தப் பதிவு இப்போது இல்லை (ஏற்கனவே நீக்கப்பட்டிருக்கலாம்).', 'This record no longer exists (it may already have been deleted).'));
  if (r.action === 'delete') {
    // a full copy goes to the ♻️ Recycle Bin first; if the copy cannot be saved nothing is deleted
    await safeDeleteRow(r.table, data[0], r.label || `${r.table} #${r.rowId}`, Array.isArray(r.changes?.['பாதிப்பு_list']) ? r.changes!['பாதிப்பு_list'] : undefined);
  } else {
    // the record may have been changed by someone else after this edit was prepared: never overwrite that silently
    const was = (r as any).before as Record<string, any> | undefined;
    if (was) {
      const same = (x: any, y: any) => { if (x === null || x === undefined || x === '') return y === null || y === undefined || y === ''; if (typeof x === 'object' || typeof y === 'object') return true; const nx = Number(x), ny = Number(y); return Number.isFinite(nx) && Number.isFinite(ny) && String(x).trim() !== '' && String(y).trim() !== '' ? Math.abs(nx - ny) < 1e-9 : String(x).trim() === String(y).trim(); };
      const moved = Object.keys(r.changes || {}).filter(k => k in was && !same(was[k], data[0][k]));
      if (moved.length > 0) throw new Error(tr(`இந்தப் பதிவு இதற்கிடையில் மாற்றப்பட்டுள்ளது (${moved.join(', ')}). ரெஃப்ரெஷ் செய்து மீண்டும் திருத்தவும்.`, `This record was changed in the meantime (${moved.join(', ')}). Refresh and edit again.`));
    }
    const { error } = await supabase.from(r.table).update(r.changes || {}).eq('id', r.rowId);
    if (error) throw error;
  }
}

export const isAdmin = (user: any) => String(user?.role || '').toUpperCase() === 'ADMIN';

/** Admin → runs now ('done'); anybody else → queued for Admin approval ('queued') */
export async function submitChange(user: any, input: { action: 'update' | 'delete'; table: string; rowId: string | number; label: string; changes?: Record<string, any>; before?: Record<string, any> }): Promise<'done' | 'queued'> {
  if (input.before) assertNotLocked(rowDateOf(input.before)); // closed period: no edit / delete, not even a request
  if (isAdmin(user)) {
    await executeChange(input);
    return 'done';
  }
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  await saveRequest({
    id, ts: new Date().toISOString(), by: String(user?.username || user?.full_name || 'staff'), byName: String(user?.full_name || user?.username || 'Staff'),
    ...input, status: 'pending'
  });
  return 'queued';
}

export async function decideRequest(r: ChangeRequest, approve: boolean, admin: any, note = ''): Promise<ChangeRequest> {
  // another tab / admin may have decided it already: never run the same change twice
  const fresh = (await readJson<ChangeRequest>(PATH))[r.id];
  if (fresh && fresh.status !== 'pending') throw new Error(tr(`இந்தக் கோரிக்கை ஏற்கனவே முடிவு செய்யப்பட்டது (${fresh.status}). பட்டியலை ரெஃப்ரெஷ் செய்யவும்.`, `This request was already decided (${fresh.status}). Refresh the list.`));
  const next: ChangeRequest = { ...r, decidedBy: String(admin?.full_name || admin?.username || 'Admin'), decidedAt: new Date().toISOString(), note };
  if (!approve) {
    next.status = 'rejected';
  } else {
    try {
      if (r.before) assertNotLocked(rowDateOf(r.before)); // the period may have been closed after the request was filed
      await executeChange(r);
      next.status = 'approved';
    } catch (err: any) {
      next.status = 'failed';
      next.note = String(err?.message || err);
    }
  }
  try { await saveRequest(next); } catch (err: any) {
    if (next.status === 'approved') {
      logAction(`Approve செய்யப்பட்டது ஆனால் நிலை சேமிக்கவில்லை: ${r.label}`);
      throw new Error(tr('மாற்றம் நடந்துவிட்டது, ஆனால் கோரிக்கையின் நிலையைச் சேமிக்க முடியவில்லை. மீண்டும் ஒப்புதல் அளிக்க வேண்டாம்; பட்டியலை ரெஃப்ரெஷ் செய்யவும்.', 'The change was applied, but the request status could not be saved. Do not approve again; refresh the list.'));
    }
    throw err;
  }
  logAction(`${approve ? 'Approve' : 'Reject'} (${next.status}): ${r.label}`);
  return next;
}

export async function pendingCount(): Promise<number> {
  try { return (await loadRequests()).filter(r => r.status === 'pending').length; } catch { return 0; }
}
