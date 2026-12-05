import { readJson, writeJson } from './masterStore';
import { tr } from './i18n';

/**
 * Showroom / Customer logins. A Showroom user is stored in pommys_users as role CUSTOMER (so no database change is needed);
 * this file links the user id → Showroom name, and the app then treats that user as role SHOWROOM.
 * A Customer login can also be linked to a Party (so the customer can place orders for that Party only).
 * Storage JSON  store/showroom_users.json  { links: { "<user id>": "Showroom name" }, parties: { "<user id>": "Party name" } }
 */
const PATH = 'store/showroom_users.json';
interface Store { links: Record<string, string>; parties: Record<string, string> }
async function load(): Promise<Store> {
  try { const j: any = await readJson<any>(PATH); return { links: j && typeof j.links === 'object' && j.links ? j.links : {}, parties: j && typeof j.parties === 'object' && j.parties ? j.parties : {} }; } catch { return { links: {}, parties: {} }; }
}
export const loadShowroomLinks = async (): Promise<Record<string, string>> => (await load()).links;
export const loadPartyLinks = async (): Promise<Record<string, string>> => (await load()).parties;
export async function setShowroomLink(userId: any, showroom: string | null): Promise<void> {
  const st = await load();
  if (showroom) st.links[String(userId)] = showroom; else delete st.links[String(userId)];
  await writeJson(PATH, st);
}
/** link a Customer login to the Party whose orders it may place / see (null = remove) */
export async function setPartyLink(userId: any, party: string | null): Promise<void> {
  const st = await load();
  if (party) st.parties[String(userId)] = party; else delete st.parties[String(userId)];
  await writeJson(PATH, st);
}
/** returns the user as the app should see it (role SHOWROOM + showroom name, or CUSTOMER + party) when a link exists */
export async function withShowroom<T extends Record<string, any>>(u: T): Promise<T> {
  if (!u) return u;
  const st = await load();
  const sh = st.links[String(u.id)];
  if (sh) return { ...u, role: tr('ஷோரூம்', 'SHOWROOM'), showroom: sh };
  const pt = st.parties[String(u.id)];
  return pt ? { ...u, party: pt } : u;
}
