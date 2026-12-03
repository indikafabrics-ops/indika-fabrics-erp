import { useState, type CSSProperties } from 'react';
import { printDoc, exportDocCsv, type ShareDoc } from '../lib/share';
import { downloadPdf, sharePdfWhatsApp } from '../lib/pdf';
import { notify } from './ui';

const btn = (bg: string): CSSProperties => ({ background: bg, color: 'white', border: 'none', padding: '7px 12px', borderRadius: '6px', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer', whiteSpace: 'nowrap' });

/** 📲 the PDF of a document goes to WhatsApp (phone: share sheet with the file; computer: file saved + WhatsApp opens) */
export async function whatsAppPdf(doc: ShareDoc, phone?: string): Promise<void> {
  try {
    const r = await sharePdfWhatsApp(doc, phone);
    if (r === 'saved') notify('📄 PDF சேமிக்கப்பட்டது. WhatsApp திறந்துள்ளது — 📎 (இணை) → Document மூலம் அந்த PDF-ஐத் தேர்ந்து அனுப்பவும்.', 'info');
  } catch (e: any) {
    notify('PDF உருவாக்க முடியவில்லை: ' + String(e?.message || e), 'err');
  }
}

/** 🖨️ Print · 📄 PDF · 📲 WhatsApp (PDF) · 📊 Excel – the same four buttons on every report */
export default function ShareBar({ doc, phone, disabled }: { doc: ShareDoc; phone?: string; disabled?: boolean }) {
  const [busy, setBusy] = useState('');
  const off = disabled || doc.rows.length === 0 || busy !== '';
  const o: CSSProperties = off ? { opacity: 0.5, cursor: 'not-allowed' } : {};
  const run = async (kind: string, f: () => Promise<void>) => {
    setBusy(kind);
    try { await f(); } catch (e: any) { notify('PDF உருவாக்க முடியவில்லை: ' + String(e?.message || e), 'err'); } finally { setBusy(''); }
  };
  return (
    <div className="share-bar" style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
      <button type="button" disabled={off} onClick={() => printDoc(doc)} style={{ ...btn('#475569'), ...o }}>🖨️ Print</button>
      <button type="button" disabled={off} onClick={() => run('pdf', () => downloadPdf(doc))} title="PDF கோப்பு Download ஆகும்" style={{ ...btn('#dc2626'), ...o }}>{busy === 'pdf' ? '⏳ PDF...' : '📄 PDF'}</button>
      <button type="button" disabled={off} onClick={() => run('wa', () => whatsAppPdf(doc, phone))} title="PDF கோப்பாக WhatsApp-ல் அனுப்பும்" style={{ ...btn('#16a34a'), ...o }}>{busy === 'wa' ? '⏳ PDF...' : '📲 WhatsApp (PDF)'}</button>
      <button type="button" disabled={off} onClick={() => exportDocCsv(doc)} style={{ ...btn('#059669'), ...o }}>📊 Excel</button>
    </div>
  );
}
