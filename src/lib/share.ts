import { downloadCsv, todayStr, fmtDate, fmtDatesIn } from './helpers';
import { askWhatsAppNumber } from './waPhone';
import { tr } from './i18n';

export type Cell = string | number;
export interface ShareDoc {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: Cell[][];
  /** indexes of rows printed in bold (e.g. an item's total qty line) */
  boldRows?: number[];
  /** bold last line(s), e.g. totals */
  footer?: string[];
  summary?: string;
  /** lines printed above the title (company name / address / GST, party details) */
  header?: string[];
  /** standard wordings printed under the table */
  terms?: string[];
  /** signature captions printed at the very bottom */
  signatures?: string[];
}

/** every date inside a document is shown as DD-MM-YYYY (print, WhatsApp text and Excel/CSV) */
export const withDmy = (doc: ShareDoc): ShareDoc => ({
  ...doc,
  title: fmtDatesIn(doc.title),
  subtitle: doc.subtitle === undefined ? undefined : fmtDatesIn(doc.subtitle),
  summary: doc.summary === undefined ? undefined : fmtDatesIn(doc.summary),
  headers: doc.headers.map(h => fmtDatesIn(h)),
  rows: doc.rows.map(r => r.map(c => (typeof c === 'string' ? fmtDatesIn(c) : c))),
  footer: doc.footer?.map(f => fmtDatesIn(f))
});

const esc = (s: any) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

/** Opens a clean print page (choose "Save as PDF" in the print window for a PDF – Tamil text stays correct). */
export function printDoc(rawDoc: ShareDoc) {
  const doc = withDmy(rawDoc);
  const w = window.open('', '_blank');
  if (!w) { alert(tr('பாப்-அப் தடுக்கப்பட்டுள்ளது. பிரவுசரில் பாப்-அப்பை அனுமதிக்கவும்.', 'Pop-up is blocked. Allow pop-ups in the browser.')); return; }
  const head = doc.headers.map(h => `<th>${esc(h)}</th>`).join('');
  const bset = new Set(doc.boldRows || []);
  const body = doc.rows.map((r, i) => `<tr${bset.has(i) ? ' class="bt"' : ''}>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(doc.title)}</title><style>
    body{font-family:Arial,'Noto Sans Tamil',sans-serif;margin:18px;color:#0f172a}
    .co{border-bottom:1px solid #94a3b8;padding-bottom:6px;margin-bottom:8px;font-size:12px;color:#334155} h2{margin:0 0 2px 0} .sub{color:#475569;font-size:12px;margin-bottom:10px}
    table{border-collapse:collapse;width:100%;font-size:12px} th,td{border:1px solid #94a3b8;padding:4px 6px;text-align:left}
    th{background:#0f172a;color:#fff} tr:nth-child(even) td{background:#f8fafc} tr.bt td{font-weight:bold;background:#e2e8f0} .ft{margin-top:10px;font-weight:bold;font-size:13px}
    @media print{button{display:none}} .tc{margin-top:14px;font-size:11px;color:#334155} .tc ol{margin:4px 0 0 16px;padding:0} .sg{display:flex;gap:16px;margin-top:46px;font-size:12px} .sg div{flex:1;border-top:1px solid #64748b;padding-top:4px;text-align:center}
  </style></head><body>
  ${doc.header && doc.header.length ? `<div class="co"><b style="font-size:16px">${esc(doc.header[0])}</b>${doc.header.slice(1).map(h => `<div>${esc(h)}</div>`).join('')}</div>` : ''}
  <h2>${doc.header && doc.header.length ? '' : 'Pommys Garment — '}${esc(doc.title)}</h2>
  <div class="sub">${esc(doc.subtitle || '')} ${doc.subtitle ? '•' : ''} ${tr('தேதி', 'Date')}: ${fmtDate(todayStr())}</div>
  <table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
  ${(doc.footer || []).map(f => `<div class="ft">${esc(f)}</div>`).join('')}
  ${doc.terms && doc.terms.length ? `<div class="tc"><b>Terms &amp; conditions</b><ol>${doc.terms.map(t => `<li>${esc(t)}</li>`).join('')}</ol></div>` : ''}
  ${doc.signatures && doc.signatures.length ? `<div class="sg">${doc.signatures.map(t => `<div><span>${esc(t)}</span></div>`).join('')}</div>` : ''}
  <script>window.onload=function(){setTimeout(function(){window.print()},500)}<\/script></body></html>`);
  w.document.close();
}

export function docToText(rawDoc: ShareDoc, maxRows = 40): string {
  const doc = withDmy(rawDoc);
  const lines: string[] = doc.header && doc.header.length ? [`*${doc.header[0]}*`, ...doc.header.slice(1), '', `*${doc.title}*`] : [`*Pommys — ${doc.title}*`];
  if (doc.subtitle) lines.push(doc.subtitle);
  lines.push(tr(`தேதி: ${fmtDate(todayStr())}`, `Date: ${fmtDate(todayStr())}`), '');
  if (doc.summary) lines.push(doc.summary, '');
  const bset = new Set(doc.boldRows || []);
  doc.rows.slice(0, maxRows).forEach((r, i) => { const t = r.filter(c => String(c ?? '') !== '' && String(c) !== '-').join(' | '); lines.push(bset.has(i) ? `*${t}*` : `${i + 1}. ${t}`); });
  if (doc.rows.length > maxRows) lines.push(tr(`… மேலும் ${doc.rows.length - maxRows} வரிகள் (எக்செல் / பிரிண்ட்டில் பார்க்கவும்)`, `… ${doc.rows.length - maxRows} more rows (see Excel / Print)`));
  (doc.footer || []).forEach(f => lines.push('', `*${f}*`));
  return lines.join('\n');
}

export const cleanPhone = (p?: string): string => {
  const d = String(p || '').replace(/\D/g, '');
  if (d.length === 10) return '91' + d;
  return d.length >= 11 ? d : '';
};

/** asks "which number?" first (saved number = suggestion only); `ask:false` sends straight away */
export async function openWhatsApp(text: string, phone?: string, ask = true): Promise<boolean> {
  let use = phone;
  if (ask) { const r = await askWhatsAppNumber(phone, ''); if (r === null) return false; use = r; }
  const ph = cleanPhone(use);
  window.open(`https://wa.me/${ph}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  return true;
}

export function exportDocCsv(rawDoc: ShareDoc) {
  const doc = withDmy(rawDoc);
  const name = doc.title.replace(/[^\w஀-௿]+/g, '-').replace(/-+/g, '-').slice(0, 40);
  downloadCsv(`pommys-${name}-${fmtDate(todayStr())}.csv`, [doc.headers, ...doc.rows, ...(doc.footer || []).map(f => [f])]);
}
