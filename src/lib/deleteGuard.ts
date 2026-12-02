import { deleteImpact, type Impact } from './impact';

/**
 * The question asked before ANY delete – even for Admin: what depends on it, and that a copy goes to the Recycle Bin.
 * When other live records depend on it (heavy) the question is asked a second time.
 */
export function askDelete(title: string, impact: Impact, how: string): boolean {
  const body = `🗑️ ${title}\n\nநீக்கினால் என்ன ஆகும்:\n${impact.lines.map(l => '• ' + l).join('\n')}\n\n♻️ நீக்கும் முன் முழு நகல் "Recycle Bin"-ல் சேமிக்கப்படும் (Admin மீட்டெடுக்கலாம்).\n${how}`;
  if (!window.confirm(body)) return false;
  if (impact.heavy) return window.confirm(`⚠️ கடைசி உறுதி\n\n"${title}" பிற பதிவுகளைப் பாதிக்கும்.\nஉறுதியாக நீக்கவா?`);
  return true;
}

/** impact of a database row + the question. Returns the impact lines when the user agrees, otherwise null. */
export async function confirmDeleteRow(table: string, row: any, label: string, admin: boolean): Promise<string[] | null> {
  const imp = await deleteImpact(table, row);
  const how = admin ? 'உறுதியாக நீக்கவா?' : 'Admin-இடம் நீக்கக் கோரிக்கை அனுப்பவா? (Admin ஒப்புதலுக்குப் பிறகே நீக்கப்படும்)';
  return askDelete(label, imp, how) ? imp.lines : null;
}
