import { readJson, writeJson, archiveJsonItem, withKvRetry } from './masterStore';
import { tr } from './i18n';

/** Customer / party master for Packing Slip bills (Storage JSON store/parties.json – no database change). */
export const PARTY_TYPES = ['Retail Customer', 'Wholesale', 'Dealer / Agent', 'Other'] as const;
export interface Party { id: string; name: string; type: string; phone: string; gst: string; address: string; city: string; district?: string; state?: string; pincode?: string; phone2?: string; contact?: string }
export type PartyForm = { name: string; type: string; phone: string; gst: string; address: string; city: string; district: string; state: string; pincode: string; phone2: string; contact: string };
export const blankParty = (): PartyForm => ({ name: '', type: PARTY_TYPES[0], phone: '', gst: '', address: '', city: '', district: '', state: 'Tamil Nadu', pincode: '', phone2: '', contact: '' });
/** every detail of a party, one line each, for the printed bill */
export const partyLines = (p: Partial<Party>): string[] => [
  [p.address, p.city].filter(Boolean).join(', '),
  [p.district, [p.state, p.pincode].filter(Boolean).join(' - ')].filter(Boolean).join(', '),
  p.contact ? `Contact: ${p.contact}` : '',
  [p.phone && `Mobile: ${p.phone}`, p.phone2 && `Mobile 2: ${p.phone2}`].filter(Boolean).join(' • '),
  p.gst ? `GSTIN: ${p.gst}` : ''
].filter(Boolean);
/** typed 1-4 letters → matches name / city / district / mobile / GST (every word must match) */
export const searchParties = (list: Party[], q: string, max = 8): Party[] => {
  const toks = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!toks.length) return [];
  const hay = (p: Party) => `${p.name} ${p.city} ${p.district || ''} ${p.phone} ${p.phone2 || ''} ${p.gst} ${p.contact || ''}`.toLowerCase();
  const starts = (p: Party) => (p.name.toLowerCase().startsWith(toks[0]) ? 0 : 1);
  return list.filter(p => toks.every(t => hay(p).includes(t))).sort((a, b) => starts(a) - starts(b) || a.name.localeCompare(b.name)).slice(0, max);
};
const PATH = 'store/parties.json';
const key = (s: string) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

export async function loadParties(): Promise<Party[]> {
  const j: any = await readJson<any>(PATH);
  return (Array.isArray(j.parties) ? j.parties : []).filter((p: any) => p && p.name).sort((a: Party, b: Party) => a.name.localeCompare(b.name));
}

/** re-reads the latest file, blocks a duplicate name, writes */
export const saveParty = (p: Omit<Party, 'id'> & { id?: string }): Promise<Party> => withKvRetry(async () => {
  const name = p.name.trim();
  if (!name) throw new Error(tr('பார்ட்டி பெயர் தேவை.', 'Party name is required.'));
  const gst = p.gst.trim().toUpperCase();
  if (gst && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(gst)) throw new Error(tr('ஜிஎஸ்டி எண் தவறு (15 எழுத்து).', 'Invalid GST number (15 characters).'));
  const phone = p.phone.trim();
  if (phone && !/^[0-9+\-\s]{7,15}$/.test(phone)) throw new Error(tr('மொபைல் எண் தவறு.', 'Invalid mobile number.'));
  const phone2 = (p.phone2 || '').trim();
  if (phone2 && !/^[0-9+\-\s]{7,15}$/.test(phone2)) throw new Error(tr('2வது மொபைல் எண் தவறு.', 'Invalid 2nd mobile number.'));
  const pincode = (p.pincode || '').trim();
  if (pincode && !/^\d{6}$/.test(pincode)) throw new Error(tr('பின்கோடு 6 இலக்கம் இருக்க வேண்டும்.', 'Pincode must be 6 digits.'));
  const cur = await loadParties();
  const dup = cur.find(x => key(x.name) === key(name) && x.id !== p.id);
  if (dup) throw new Error(tr(`"${dup.name}" ஏற்கனவே உள்ளது.`, `"${dup.name}" already exists.`));
  const rec: Party = { id: p.id || `pt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name, type: p.type || PARTY_TYPES[0], phone, gst, address: p.address.trim(), city: p.city.trim(), district: (p.district || '').trim(), state: (p.state || '').trim(), pincode, phone2, contact: (p.contact || '').trim() };
  await writeJson(PATH, { parties: [...cur.filter(x => x.id !== rec.id), rec] });
  return rec;
});

/** removes a party from the master (re-reads the latest file first). Old orders / bills keep the printed name. */
export const deleteParty = (id: string, impact?: string[]): Promise<void> => withKvRetry(async () => {
  const cur = await loadParties();
  const gone = cur.find(x => x.id === id);
  if (gone) await archiveJsonItem({ path: PATH, arrayKey: 'parties', value: gone, label: `Party: ${gone.name}`, impact });
  await writeJson(PATH, { parties: cur.filter(x => x.id !== id) });
});
