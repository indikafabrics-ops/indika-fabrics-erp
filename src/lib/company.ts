import { readJson, writeJson } from './masterStore';
import { tr } from './i18n';

/** Company details printed at the top of every Packing Slip / Bill (assets/store/company.json — no database change) */
export interface Company { name: string; address: string; city: string; gst: string; phone: string; email: string; terms: string }
const PATH = 'store/company.json';
export const emptyCompany = (): Company => ({ name: '', address: '', city: '', gst: '', phone: '', email: '', terms: '' });

/** standard wordings printed at the foot of every slip (editable in Company details) */
export const DEFAULT_TERMS = [
  'Goods once sold will not be taken back or exchanged.',
  'Please check the goods at the time of delivery. Shortage or damage must be informed within 24 hours.',
  'Goods are packed and despatched at the buyer\'s risk after they leave our godown.',
  'Subject to {city} jurisdiction only. E. & O.E.'
];
export const termsOf = (c: Company): string[] => {
  const mine = c.terms.split('\n').map(x => x.trim()).filter(Boolean);
  return (mine.length ? mine : DEFAULT_TERMS).map(t => t.replace('{city}', c.city || 'local'));
};
export const DECLARATION = 'We declare that this slip shows the actual particulars of the goods supplied and that all details are true and correct.';

/** Indian-style amount in words: 3950 → "Rupees Three Thousand Nine Hundred Fifty Only" */
export function rupeesInWords(n: number): string {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (x: number) => (x < 20 ? ones[x] : tens[Math.floor(x / 10)] + (x % 10 ? ' ' + ones[x % 10] : ''));
  const three = (x: number) => (x >= 100 ? ones[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' + two(x % 100) : '') : two(x));
  const v = Math.round(Math.abs(n) * 100) / 100; let r = Math.floor(v); const paise = Math.round((v - r) * 100);
  if (r === 0 && paise === 0) return 'Rupees Zero Only';
  const parts: string[] = [];
  const cr = Math.floor(r / 10000000); r %= 10000000; const lk = Math.floor(r / 100000); r %= 100000; const th = Math.floor(r / 1000); r %= 1000;
  if (cr) parts.push(three(cr) + ' Crore'); if (lk) parts.push(two(lk) + ' Lakh'); if (th) parts.push(two(th) + ' Thousand'); if (r) parts.push(three(r));
  return 'Rupees ' + parts.join(' ') + (paise ? ' and ' + two(paise) + ' Paise' : '') + ' Only';
}
const GST_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export async function loadCompany(): Promise<Company> {
  const raw: any = await readJson<any>(PATH);
  const c = raw && raw.company ? raw.company : {};
  const o = emptyCompany();
  (Object.keys(o) as (keyof Company)[]).forEach(k => { if (typeof c[k] === 'string') o[k] = c[k]; });
  return o;
}

export async function saveCompany(c: Company): Promise<Company> {
  const clean: Company = { name: c.name.trim(), address: c.address.trim(), city: c.city.trim(), gst: c.gst.trim().toUpperCase(), phone: c.phone.trim(), email: c.email.trim(), terms: c.terms.trim() };
  if (!clean.name) throw new Error(tr('நிறுவனப் பெயர் தேவை.', 'Company name is required.'));
  if (clean.gst && !GST_RE.test(clean.gst)) throw new Error(tr('ஜிஎஸ்டி எண் சரியான வடிவில் இல்லை (15 எழுத்து, எ.கா. 33ABCDE1234F1Z5).', 'GST number is not in the correct format (15 characters, e.g. 33ABCDE1234F1Z5).'));
  if (clean.phone && !/^[0-9 +\-]{10,15}$/.test(clean.phone)) throw new Error(tr('மொபைல் எண் சரியாக இல்லை.', 'Mobile number is not valid.'));
  await writeJson(PATH, { company: clean });
  return clean;
}

/** lines for the top of a printed bill */
export const companyLines = (c: Company): string[] => [
  c.name,
  [c.address, c.city].filter(Boolean).join(', '),
  [c.gst && `GSTIN: ${c.gst}`, c.phone && `Mobile: ${c.phone}`, c.email].filter(Boolean).join(' • ')
].filter(Boolean);
