import { useCallback, useEffect, useState } from 'react';
import { loadRecycle, restoreEntry, type RecycleEntry } from '../lib/recycle';
import { errMsg } from '../lib/supabase';
import { isOffline, OFFLINE_MSG } from '../lib/net';
import { EmptyRow, ErrorBanner, Loading, TableWrap, notify, styles } from './ui';
import { tr } from '../lib/i18n';

const fmtTs = (ts: string) => { const d = new Date(ts); return isNaN(d.getTime()) ? ts : d.toLocaleString('en-IN'); };

/** ♻️ Admin: everything that was deleted, what depended on it, and a Restore button. */
export default function RecycleBin() {
  const [rows, setRows] = useState<RecycleEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [open, setOpen] = useState('');
  const [q, setQ] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setRows(await loadRecycle()); } catch (e: any) { setError(errMsg(e)); setRows([]); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const restore = async (e: RecycleEntry) => {
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    if (!window.confirm(tr(`"${e.label}" மீட்கவா?

இது நீக்கப்படுவதற்கு முன் இருந்த நிலையில் மீண்டும் சேர்க்கப்படும்.`, `Restore "${e.label}"?

It will be added back as it was before deletion.`))) return;
    setBusyId(e.id);
    try { notify(await restoreEntry(e)); await load(); }
    catch (err: any) { notify(errMsg(err), 'err'); }
    finally { setBusyId(''); }
  };

  const t = q.trim().toLowerCase();
  const shown = (t ? rows.filter(r => `${r.label} ${r.by}`.toLowerCase().includes(t)) : rows).slice(0, 200);

  return (
    <div style={styles.card}>
      <h4 style={{ margin: '0 0 6px 0', color: '#0f172a' }}>{tr(`♻️ ரீசைக்கிள் பின்`, `♻️ Recycle Bin`)}</h4>
      <div style={{ fontSize: 12, color: '#475569', marginBottom: 10 }}>{tr(`நீக்கப்பட்ட எதுவும் இங்கே பாதுகாப்பாக இருக்கும். "மீட்டு" அழுத்தினால் முன்பிருந்த நிலையில் திரும்பச் சேரும்.`, `Anything deleted is kept safely here. Press "Restore" to bring it back as it was.`)}</div>
      <input placeholder={tr('🔍 தேடு...', '🔍 Search...')} value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, maxWidth: 300, marginBottom: 10 }} />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {loading ? <Loading /> : (
        <TableWrap minWidth={640}>
          <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('நீக்கிய பதிவு', 'Deleted record'), tr('யார் / எப்போது', 'Who / When'), tr('நிலை', 'Status')].map(h => <th key={h} style={{ padding: '8px', textAlign: 'left', fontSize: 12 }}>{h}</th>)}</tr></thead>
          <tbody>
            {shown.length === 0 && <EmptyRow cols={3} text={tr('ரீசைக்கிள் பின் காலியாக உள்ளது.', 'The Recycle Bin is empty.')} />}
            {shown.map(e => (
              <tr key={e.id}>
                <td style={styles.td}>
                  <b>{e.label}</b>
                  {e.impact?.length > 0 && (
                    <div style={{ marginTop: 4 }}>
                      <button type="button" onClick={() => setOpen(open === e.id ? '' : e.id)} style={{ ...styles.secondaryBtn, padding: '2px 8px', fontSize: 11 }}>{open === e.id ? tr('மறை', 'Hide') : tr('அப்போதைய பாதிப்பு', 'Impact at the time')}</button>
                      {open === e.id && <ul style={{ margin: '6px 0 0 16px', padding: 0, fontSize: 12, color: '#475569' }}>{e.impact.map((l, i) => <li key={i}>{l}</li>)}</ul>}
                    </div>
                  )}
                </td>
                <td style={styles.td}>{e.by}<div style={{ fontSize: 11, color: '#64748b' }}>{fmtTs(e.ts)}</div></td>
                <td style={styles.td}>
                  {e.restored ? <span style={{ color: '#15803d', fontSize: 12 }}>{tr(`✅ மீட்கப்பட்டது`, `✅ Restored`)}<br />{e.restored.by} • {fmtTs(e.restored.at)}</span>
                    : e.restorable === false ? <span style={{ color: '#b45309', fontSize: 12 }}>{tr(`மீட்க இயலாது (பாஸ்வேர்டு சேமிக்கப்படவில்லை)`, `Cannot restore (password not stored)`)}</span>
                    : <button type="button" disabled={busyId === e.id} onClick={() => restore(e)} style={styles.primaryBtn}>{busyId === e.id ? '...' : tr('♻️ மீட்டு', '♻️ Restore')}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
    </div>
  );
}
