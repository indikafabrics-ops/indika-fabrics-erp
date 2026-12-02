import { readJson, writeJson } from './masterStore';

/**
 * Showroom logins. A Showroom user is stored in pommys_users as role CUSTOMER (so no database change is needed);
 * this file links the user id → Showroom name, and the app then treats that user as role SHOWROOM.
 * Storage JSON  store/showroom_users.json  { links: { "<user id>": "Showroom name" } }
 */
const PATH = 'store/showroom_users.json';
export async function loadShowroomLinks(): Promise<Record<string, string>> {
  try { const j: any = await readJson<any>(PATH); return j && typeof j.links === 'object' && j.links ? j.links : {}; } catch { return {}; }
}
export async function setShowroomLink(userId: any, showroom: string | null): Promise<void> {
  const links = await loadShowroomLinks();
  if (showroom) links[String(userId)] = showroom; else delete links[String(userId)];
  await writeJson(PATH, { links });
}
/** returns the user as the app should see it (role SHOWROOM + showroom name) when a link exists */
export async function withShowroom<T extends Record<string, any>>(u: T): Promise<T> {
  if (!u) return u;
  const sh = (await loadShowroomLinks())[String(u.id)];
  return sh ? { ...u, role: 'SHOWROOM', showroom: sh } : u;
}
