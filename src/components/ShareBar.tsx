import { useState, type CSSProperties } from 'react';
import { tr } from '../lib/i18n';
import { createPortal } from 'react-dom';
import { printDoc, exportDocCsv, type ShareDoc } from '../lib/share';
import { downloadPdf, sharePdfWhatsApp } from '../lib/pdf';
import { notify } from './ui';

const btn = (bg: string): CSSProperties => ({ background: bg, color: 'white', border: 'none', padding: '7px 12px', borderRadius: '6px', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer', whiteSpace: 'nowrap' });

/** 📲 the PDF of a document goes to WhatsApp (phone: share sheet with the file; computer: file saved + WhatsApp opens) */
export async function whatsAppPdf(doc: ShareDoc, phone?: string): Promise<void> {
  try {
    const r = await sharePdfWhatsApp(doc, phone);
    if (r === 'saved') notify(tr('📄 PDF சேமிக்கப்பட்டது. வாட்ஸ்அப் திறந்துள்ளது — 📎 (இணை) → ஆவணம் மூலம் அந்த PDF-ஐத் தேர்ந்து அனுப்பவும்.', '📄 PDF saved. WhatsApp is open — tap 📎 (attach) → Document and choose that PDF to send.'), 'info');
  } catch (e: any) {
    notify(tr('PDF உருவாக்க முடியவில்லை: ', 'Could not create the PDF: ') + String(e?.message || e), 'err');
  }
}

/** 🖨️ Print · 👁️ View · ✕ Close — the View window holds the PDF / WhatsApp / Excel buttons (compact mode) */
function ViewWindow({ doc, phone, onClose }: { doc: ShareDoc; phone?: string; onClose: () => void }) {
  const th: CSSProperties = { padding: '8px 10px', textAlign: 'left', fontSize: 12, background: '#0f172a', color: 'white', position: 'sticky', top: 0 };
  const td: CSSProperties = { padding: '7px 10px', fontSize: 13, borderBottom: '1px solid #e2e8f0', verticalAlign: 'top' };
  return createPortal(
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.75)', zIndex: 2000, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 14 }}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, width: '100%', maxWidth: 1200, maxHeight: '94vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontWeight: 'bold', fontSize: 16, color: '#0f172a' }}>{doc.title}</div>
            {doc.subtitle && <div style={{ fontSize: 12, color: '#64748b' }}>{doc.subtitle}</div>}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <ShareBar doc={doc} phone={phone} />
            <button type="button" onClick={onClose} style={{ ...btn('#64748b') }}>✕ {tr('மூடு', 'Close')}</button>
          </div>
        </div>
        <div style={{ overflow: 'auto', padding: '0 16px 14px' }}>
          {doc.header && doc.header.length > 0 && <div style={{ margin: '10px 0', fontSize: 12, color: '#475569' }}>{doc.header.map((h, i) => <div key={i}>{h}</div>)}</div>}
          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 10 }}>
            <thead><tr>{doc.headers.map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>
              {doc.rows.length === 0 && <tr><td colSpan={doc.headers.length} style={{ ...td, textAlign: 'center', color: '#64748b' }}>{tr('பதிவுகள் இல்லை.', 'No records.')}</td></tr>}
              {doc.rows.map((r, i) => {
                const sect = (typeof r[0] === 'string' && String(r[0]).startsWith('■ ')) || (doc.boldRows || []).includes(i);
                return <tr key={i} style={sect ? { background: '#e0e7ff', fontWeight: 'bold' } : undefined}>{r.map((c, j) => <td key={j} style={td}>{String(c ?? '')}</td>)}</tr>;
              })}
            </tbody>
          </table>
          {doc.summary && <div style={{ marginTop: 10, fontSize: 13 }}>{doc.summary}</div>}
          {doc.footer && doc.footer.length > 0 && <div style={{ marginTop: 10, fontWeight: 'bold', color: '#0f172a' }}>{doc.footer.map((f, i) => <div key={i}>{f}</div>)}</div>}
        </div>
      </div>
    </div>,
    document.body
  );
}

/** 🖨️ Print · 📄 PDF · 📲 WhatsApp (PDF) · 📊 Excel – the same four buttons on every report */
export default function ShareBar({ doc, phone, disabled, compact, onClose }: { doc: ShareDoc; phone?: string; disabled?: boolean; compact?: boolean; onClose?: () => void }) {
  const [busy, setBusy] = useState('');
  const [viewing, setViewing] = useState(false);
  const off = disabled || doc.rows.length === 0 || busy !== '';
  const o: CSSProperties = off ? { opacity: 0.5, cursor: 'not-allowed' } : {};
  const run = async (kind: string, f: () => Promise<void>) => {
    setBusy(kind);
    try { await f(); } catch (e: any) { notify(tr('PDF உருவாக்க முடியவில்லை: ', 'Could not create the PDF: ') + String(e?.message || e), 'err'); } finally { setBusy(''); }
  };
  if (compact) {
    return (
      <div className="share-bar" style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        <button type="button" disabled={off} onClick={() => printDoc(doc)} style={{ ...btn('#475569'), ...o }}>🖨️ {tr('அச்சிடு', 'Print')}</button>
        <button type="button" disabled={off} onClick={() => setViewing(true)} style={{ ...btn('#2563eb'), ...o }}>👁️ {tr('பார்', 'View')}</button>
        {onClose && <button type="button" onClick={onClose} style={btn('#64748b')}>✕ {tr('மூடு', 'Close')}</button>}
        {viewing && <ViewWindow doc={doc} phone={phone} onClose={() => setViewing(false)} />}
      </div>
    );
  }
  return (
    <div className="share-bar" style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
      <button type="button" disabled={off} onClick={() => printDoc(doc)} style={{ ...btn('#475569'), ...o }}>🖨️ {tr('அச்சிடு', 'Print')}</button>
      <button type="button" disabled={off} onClick={() => run('pdf', () => downloadPdf(doc))} title={tr('PDF கோப்பு பதிவிறக்கமாகும்', 'Downloads a PDF file')} style={{ ...btn('#dc2626'), ...o }}>{busy === 'pdf' ? tr('⏳ PDF தயாராகிறது...', '⏳ Preparing PDF...') : '📄 PDF'}</button>
      <button type="button" disabled={off} onClick={() => run('wa', () => whatsAppPdf(doc, phone))} title={tr('PDF கோப்பாக வாட்ஸ்அப்பில் அனுப்பும்', 'Sends a PDF file through WhatsApp')} style={{ ...btn('#16a34a'), ...o }}>{busy === 'wa' ? tr('⏳ PDF தயாராகிறது...', '⏳ Preparing PDF...') : tr('📲 வாட்ஸ்அப் (PDF)', '📲 WhatsApp (PDF)')}</button>
      <button type="button" disabled={off} onClick={() => exportDocCsv(doc)} style={{ ...btn('#059669'), ...o }}>📊 {tr('எக்செல்', 'Excel')}</button>
    </div>
  );
}
