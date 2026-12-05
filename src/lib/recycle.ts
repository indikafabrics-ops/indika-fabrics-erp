import { readJson, writeJson, putRecycleEntry, newRecycleId, RECYCLE_PATH, type RecycleEntry, withKvRetry } from './masterStore';
import { supabase } from './supabase';
import { deleteImpact } from './impact';
import { getAuditUser, logAction } from './audit';
import { tr } from './i18n';

/**
 * ♻️ Recycle Bin – nothing the app deletes is really lost.
 * Before a database row (or a master such as a Supplier / Design / Party) is removed, a full copy is kept in
 * Storage  catalog/recycle.json  together with who deleted it, when, and what depended on it. Admin can restore it.
 */
const PATH = RECYCLE_PATH;
export type { RecycleEntry };
const who = () => { const a = getAuditUser(); return a.who + (a.role ? ` (${a.role})` : ''); };

export async function loadRecycle(): Promise<RecycleEntry[]> {
  const all = await readJson<RecycleEntry>(PATH);
  return Object.values(all).sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
}

const put = putRecycleEntry;
const drop = (id: string): Promise<void> => withKvRetry(async () => {
  try { const all = await readJson<RecycleEntry>(PATH); delete all[id]; await writeJson(PATH, all); } catch { /* only our own bin copy */ }
});

/** copy → delete. If the copy cannot be saved, NOTHING is deleted. */
export async function safeDeleteRow(table: string, row: any, label: string, impactLines?: string[]): Promise<void> {
  if (row === null || row === undefined || row.id === undefined) throw new Error(tr('நீக்க வேண்டிய பதிவு கிடைக்கவில்லை.', 'The record to delete was not found.'));
  const lines = impactLines || (await deleteImpact(table, row).catch(() => ({ lines: [] as string[] }))).lines;
  const isUser = table === 'pommys_users';
  const copy = { ...row }; if (isUser) delete copy.password; // passwords are never copied into the bin
  const entry: RecycleEntry = { id: newRecycleId(), ts: new Date().toISOString(), by: who(), label, impact: lines, kind: 'db', table, row: copy, restorable: !isUser };
  await put(entry);
  const { error } = await supabase.from(table).delete().eq('id', row.id);
  if (error) { await drop(entry.id); throw error; }
  logAction(`நீக்கம் (♻️ Recycle Bin-ல் சேமிப்பு): ${label}`);
}

export async function restoreEntry(e: RecycleEntry): Promise<string> {
  if (e.restored) throw new Error(tr('இது ஏற்கனவே மீட்கப்பட்டுவிட்டது.', 'This has already been restored.'));
  if (e.restorable === false) throw new Error(tr('இதை மீட்க முடியாது (பாதுகாப்புக்காக பாஸ்வேர்டு சேமிக்கப்படவில்லை). புதிய பயனரை உருவாக்கவும்.', 'This cannot be restored (the password is not stored for security). Create a new user.'));
  let note = '';
  if (e.kind === 'db') {
    const { error } = await supabase.from(e.table!).insert([e.row]);
    if (error) {
      if (/duplicate|23505/i.test(String(error.message) + String((error as any).code))) throw new Error(tr('இதே எண்ணுடன் ஒரு பதிவு ஏற்கனவே உள்ளது; மீட்க முடியாது.', 'A record with this same number already exists; cannot restore.'));
      // the id column may refuse a given id – restore with a new id
      const { id: _drop, ...rest } = e.row;
      const r2 = await supabase.from(e.table!).insert([rest]);
      if (r2.error) throw r2.error;
      note = tr(' (புதிய எண்ணுடன்)', ' (with a new number)');
    }
  } else {
    await withKvRetry(async () => {
      const obj: any = await readJson<any>(e.path!);
      if (e.arrayKey) {
        const list: any[] = Array.isArray(obj[e.arrayKey]) ? obj[e.arrayKey] : [];
        obj[e.arrayKey] = [...list.filter(x => x?.id !== e.value?.id), e.value];
      } else obj[e.key!] = e.value;
      await writeJson(e.path!, obj);
    });
  }
  await put({ ...e, restored: { at: new Date().toISOString(), by: who() } });
  logAction(`♻️ மீட்பு: ${e.label}`);
  return tr(`✅ "${e.label}" மீட்கப்பட்டது${note}.`, `✅ "${e.label}" restored${note}.`);
}
