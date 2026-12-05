import { deleteImpact, type Impact } from './impact';
import { tr } from './i18n';

/**
 * The question asked before ANY delete – even for Admin: what depends on it, and that a copy goes to the Recycle Bin.
 * When other live records depend on it (heavy) the question is asked a second time.
 */
export function askDelete(title: string, impact: Impact, how: string): boolean {
  const body = tr(`🗑️ ${title}

நீக்கினால் என்ன ஆகும்:
${impact.lines.map(l => '• ' + l).join('\n')}

♻️ நீக்கும் முன் முழு நகல் "ரீசைக்கிள் பின்"-ல் சேமிக்கப்படும் (அட்மின் மீட்டெடுக்கலாம்).
${how}`, `🗑️ ${title}

What happens if deleted:
${impact.lines.map(l => '• ' + l).join('\n')}

♻️ A full copy is saved in the "Recycle Bin" before deleting (Admin can restore it).
${how}`);
  if (!window.confirm(body)) return false;
  if (impact.heavy) return window.confirm(tr(`⚠️ கடைசி உறுதி

"${title}" பிற பதிவுகளைப் பாதிக்கும்.
உறுதியாக நீக்கவா?`, `⚠️ Final confirmation

"${title}" will affect other records.
Delete for sure?`));
  return true;
}

/** impact of a database row + the question. Returns the impact lines when the user agrees, otherwise null. */
export async function confirmDeleteRow(table: string, row: any, label: string, admin: boolean): Promise<string[] | null> {
  const imp = await deleteImpact(table, row);
  const how = admin ? tr('உறுதியாக நீக்கவா?', 'Delete for sure?') : tr('அட்மினிடம் நீக்கக் கோரிக்கை அனுப்பவா? (அட்மின் ஒப்புதலுக்குப் பிறகே நீக்கப்படும்)', 'Send a delete request to Admin? (It is deleted only after Admin approves)');
  return askDelete(label, imp, how) ? imp.lines : null;
}
