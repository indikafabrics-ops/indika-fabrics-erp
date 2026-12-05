import { useEffect, useState, type ChangeEvent } from 'react';
import { once } from '../lib/once';
import { errMsg } from '../lib/supabase';
import { parseCsv } from '../lib/csv';
import { readTableFile } from '../lib/xlsx';
import { fmtDate } from '../lib/helpers';
import { loadOutstandingFile, saveOutstandingFile, parseBalance, type OutstandingFile } from '../lib/outstanding';
import { logAction } from '../lib/audit';
import { notify, styles } from '../components/ui';
import { tr } from '../lib/i18n';

/** 💰 Outstanding from Busy: upload the "Outstanding / Sundry Debtors" report (Excel or CSV) – shown as a warning when an order is taken */
export default function OutstandingUpload({ user }: { user: any }) {
  const [cur, setCur] = useState<OutstandingFile | null>(null);
  const [grid, setGrid] = useState<string[][] | null>(null);
  const [fname, setFname] = useState('');
  const [hdr, setHdr] = useState(0); const [nameC, setNameC] = useState(0); const [amtC, setAmtC] = useState(1);
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadOutstandingFile().then(setCur).catch(() => { /* none yet */ }); }, []);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    try {
      const g = (await readTableFile(f, parseCsv)).filter(r => r.some(c => String(c || '').trim()));
      if (g.length < 2) return notify(tr('கோப்பில் தரவு இல்லை.', 'No data in the file.'), 'err');
      // header row = first of the top rows that has a party/name column
      let h = g.slice(0, 15).findIndex(r => r.filter(c => String(c || '').trim()).length >= 2 && r.some(c => /party|particular|name|account|ledger/i.test(String(c))));
      if (h < 0) h = 0;
      const head = g[h].map(c => String(c || ''));
      let n = head.findIndex(c => /party|particular|name|account|ledger/i.test(c)); if (n < 0) n = 0;
      let a = head.findIndex(c => /closing|outstanding|balance/i.test(c)); if (a < 0) a = head.findIndex(c => /amount|debit/i.test(c)); if (a < 0) a = Math.min(1, head.length - 1);
      setGrid(g); setFname(f.name); setHdr(h); setNameC(n); setAmtC(a);
    } catch (err: any) { notify(tr('கோப்பைப் படிக்க முடியவில்லை: ', 'Could not read the file: ') + errMsg(err), 'err'); }
  };

  const rows = (() => {
    if (!grid) return [];
    const m = new Map<string, number>();
    grid.slice(hdr + 1).forEach(r => {
      const name = String(r[nameC] || '').trim(); const amt = parseBalance(String(r[amtC] || ''));
      if (!name || /^(total|grand total)/i.test(name) || amt <= 0) return;
      m.set(name, (m.get(name) || 0) + amt);
    });
    return Array.from(m.entries()).map(([name, amount]) => ({ name, amount: Math.round(amount * 100) / 100 })).sort((a, b) => b.amount - a.amount);
  })();

  const save = once('OutstandingUpload.tsx:save:46', async () => {
    if (rows.length === 0) return notify(tr('அவுட்ஸ்டாண்டிங் உள்ள வரிகள் இல்லை — நெடுவரிசைத் தேர்வைச் சரிபார்க்கவும்.', 'No lines with outstanding — check the column selection.'), 'err');
    setBusy(true);
    try {
      const f: OutstandingFile = { asOf: new Date().toISOString(), by: String(user?.full_name || user?.username || ''), file: fname, rows };
      await saveOutstandingFile(f); setCur(f); setGrid(null);
      logAction(`Outstanding upload (Busy): ${rows.length} Party`);
      notify(tr(`✅ ${rows.length} பார்ட்டியின் அவுட்ஸ்டாண்டிங் சேமிக்கப்பட்டது.`, `✅ Outstanding of ${rows.length} part(ies) saved.`));
    } catch (err: any) { notify(tr('சேமிக்க முடியவில்லை: ', 'Could not save: ') + errMsg(err), 'err'); } finally { setBusy(false); }
  });
  const clear = async () => {
    if (!window.confirm(tr('அப்லோடு செய்த அவுட்ஸ்டாண்டிங் பட்டியலை நீக்கவா? (நெட் பொசிஷன் எஸ்.டி பட்டியல் பயன்படுத்தப்படும்)', 'Delete the uploaded Outstanding list? (The Net Position S.D list will be used)'))) return;
    try { await saveOutstandingFile({ asOf: '', by: '', file: '', rows: [] }); setCur(null); notify(tr('நீக்கப்பட்டது.', 'Deleted.')); } catch (err: any) { notify(errMsg(err), 'err'); }
  };
  const head = grid ? grid[hdr].map((c, i) => `${i + 1}. ${String(c || '').trim() || tr('(காலி)', '(blank)')}`) : [];

  return (
    <div style={styles.card}>
      <h4 style={{ margin: '0 0 6px 0', color: '#0f172a' }}>{tr(`💰 அவுட்ஸ்டாண்டிங் — பிசியில் இருந்து அப்லோடு`, `💰 Outstanding — upload from Busy`)}</h4>
      <div style={{ fontSize: 12, color: '#64748b', marginBottom: 10 }}>{tr(`பிசி → அறிக்கைகள் → சண்ட்ரி டெப்டர்ஸ் / அவுட்ஸ்டாண்டிங் அறிக்கையை எக்செல் அல்லது CSV ஆக ஏற்றுமதி செய்து இங்கே அப்லோடு செய்யவும். ஆர்டர் போடும்போது பார்ட்டி பெயர் பொருந்தினால் ⚠️ அவுட்ஸ்டாண்டிங் எச்சரிக்கை வரும். (Dr மட்டும்; Cr / அட்வான்ஸ் சேராது.)`, `Export the Sundry Debtors / Outstanding report from Busy → Reports as Excel or CSV and upload it here. When placing an order, if the party name matches, a ⚠️ Outstanding warning appears. (Dr only; Cr / Advance are not included.)`)}</div>
      <div style={{ fontSize: 13, marginBottom: 10 }}>
        {cur ? <>{tr(`தற்போதைய பட்டியல்:`, `Current list:`)} <b>{tr(`${cur.rows.length} பார்ட்டி`, `${cur.rows.length} Party`)}</b> • மொத்தம் ₹ {cur.rows.reduce((a, r) => a + r.amount, 0).toLocaleString('en-IN')} • {cur.file} • {fmtDate(cur.asOf.slice(0, 10))} ({cur.by}) <button type="button" onClick={clear} style={{ ...styles.dangerBtn, marginLeft: 8 }}>{tr(`🗑 நீக்கு`, `🗑 Delete`)}</button></> : <span style={{ color: '#b45309' }}>{tr(`அப்லோடு இல்லை — நெட் பொசிஷன் எஸ்.டி பட்டியல் பயன்படுத்தப்படுகிறது.`, `No upload — the Net Position S.D list is being used.`)}</span>}
      </div>
      <input type="file" aria-label={tr('அவுட்ஸ்டாண்டிங் கோப்பு', 'Outstanding File')} accept=".xlsx,.csv,.txt,.tsv,text/csv" onChange={onFile} />
      {grid && (
        <div style={{ marginTop: 12, border: '2px solid #bfdbfe', borderRadius: 10, padding: 10, background: '#f8fbff' }}>
          <div style={{ fontSize: 13, marginBottom: 8 }}>📄 <b>{fname}</b> {tr(`— சரியான நெடுவரிசைகளைத் தேர்வு செய்யவும்:`, `— select the correct columns:`)}</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
            <label style={{ fontSize: 12 }}>{tr(`பார்ட்டி பெயர் நெடுவரிசை`, `Party name column`)}<br /><select aria-label={tr('பெயர் நெடுவரிசை', 'Name Column')} value={nameC} onChange={e => setNameC(Number(e.target.value))} style={styles.input}>{head.map((h, i) => <option key={i} value={i}>{h}</option>)}</select></label>
            <label style={{ fontSize: 12 }}>{tr(`அவுட்ஸ்டாண்டிங் தொகை நெடுவரிசை`, `Outstanding Amount Column`)}<br /><select aria-label={tr('தொகை நெடுவரிசை', 'Amount Column')} value={amtC} onChange={e => setAmtC(Number(e.target.value))} style={styles.input}>{head.map((h, i) => <option key={i} value={i}>{h}</option>)}</select></label>
          </div>
          <div style={{ fontSize: 12, color: '#475569', marginBottom: 6 }}>{rows.length} Party • மொத்தம் ₹ {rows.reduce((a, r) => a + r.amount, 0).toLocaleString('en-IN')} — மாதிரி:</div>
          <div style={{ maxHeight: 160, overflowY: 'auto', fontSize: 12, background: 'white', border: '1px solid #e2e8f0', borderRadius: 8, padding: 6 }}>
            {rows.slice(0, 8).map(r => <div key={r.name} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{r.name}</span><b>₹ {r.amount.toLocaleString('en-IN')}</b></div>)}
            {rows.length === 0 && <span style={{ color: '#b91c1c' }}>{tr(`வரிகள் இல்லை — நெடுவரிசையை மாற்றிப் பார்க்கவும்.`, `No lines — try a different column.`)}</span>}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button type="button" disabled={busy || rows.length === 0} onClick={save} style={styles.successBtn}>{tr(`💾 சேமி`, `💾 Save`)}</button>
            <button type="button" onClick={() => setGrid(null)} style={styles.secondaryBtn}>{tr(`ரத்து`, `Cancel`)}</button>
          </div>
        </div>
      )}
    </div>
  );
}
