import { useCallback, useEffect, useState } from 'react';
import { loadRequests, decideRequest, type ChangeRequest } from '../lib/approvals';
import { errMsg } from '../lib/supabase';
import { Loading, notify, styles } from '../components/ui';
import { STATUS_STYLE } from './RecordsModule';
import { tr } from '../lib/i18n';

const imgsOf = (v: any): string[] => (Array.isArray(v) ? v.flatMap((f: any) => [f?.model_image, f?.color_image]).filter(Boolean) : []);
const show = (v: any) => (v === null || v === undefined || v === '' ? tr('(காலி)', '(blank)') : Array.isArray(v) ? tr(`${v.length} துணி வரி (படம்: ${imgsOf(v).length})`, `${v.length} fabric line(s) (photos: ${imgsOf(v).length})`) : typeof v === 'object' ? tr('(விவரம்)', '(details)') : String(v));
const thumbs = (v: any) => imgsOf(v).slice(0, 4).map((u, i) => <img key={i} src={u} alt={tr('படம்', 'Photo')} style={{ width: 36, height: 36, objectFit: 'cover', borderRadius: 4, marginLeft: 4, verticalAlign: 'middle' }} />);

/** Admin screen: staff Edit / Delete requests wait here until approved. */
export default function ApprovalsModule({ admin }: { admin: any }) {
  const [list, setList] = useState<ChangeRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');

  const load = useCallback(async () => {
    setLoading(true);
    try { setList(await loadRequests()); } catch (e: any) { notify(errMsg(e), 'err'); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const decide = async (r: ChangeRequest, ok: boolean) => {
    if (ok && r.action === 'delete' && !window.confirm(tr(`"${r.label}" நீக்கப்படும் (♻️ நகல் ரீசைக்கிள் பின்னில் இருக்கும்).

பாதிப்பு: ${r.changes?.['பாதிப்பு'] || tr('(பாதிப்புத் தகவல் இல்லை)', '(no impact information)')}

ஒப்புதல் அளிக்கவா?`, `"${r.label}" will be deleted (♻️ a copy stays in the Recycle Bin).

Impact: ${r.changes?.['பாதிப்பு'] || tr('(பாதிப்புத் தகவல் இல்லை)', '(no impact information)')}

Approve?`))) return;
    setBusy(r.id);
    try {
      const res = await decideRequest(r, ok, admin);
      notify(res.status === 'approved' ? tr('✅ ஒப்புதல் அளிக்கப்பட்டு நடைமுறைப்படுத்தப்பட்டது.', '✅ Approved and applied.') : res.status === 'rejected' ? tr('கோரிக்கை நிராகரிக்கப்பட்டது.', 'Request rejected.') : tr(`⚠️ நடைமுறைப்படுத்த முடியவில்லை: ${res.note}`, `⚠️ Could not apply: ${res.note}`), res.status === 'failed' ? 'err' : 'ok');
      await load();
    } catch (e: any) { notify(errMsg(e), 'err'); }
    setBusy('');
  };

  if (loading) return <Loading />;
  const rows = list.filter(r => filter === 'all' || r.status === 'pending');
  return (
    <div style={styles.card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
        <h4 style={{ margin: 0, color: '#0f172a' }}>{tr(`✅ ஒப்புதல்கள் — திருத்து / நீக்கு கோரிக்கைகள்`, `✅ Approvals — Edit / Delete requests`)}</h4>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button type="button" onClick={() => setFilter('pending')} style={filter === 'pending' ? styles.primaryBtn : styles.secondaryBtn}>காத்திருப்பவை ({list.filter(r => r.status === 'pending').length})</button>
          <button type="button" onClick={() => setFilter('all')} style={filter === 'all' ? styles.primaryBtn : styles.secondaryBtn}>{tr(`எல்லாம்`, `All`)}</button>
        </div>
      </div>
      {rows.length === 0 && <div style={{ padding: '20px', textAlign: 'center', color: '#64748b' }}>{tr(`கோரிக்கைகள் எதுவும் இல்லை.`, `No requests.`)}</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {rows.map(r => {
          const st = STATUS_STYLE[r.status];
          return (
            <div key={r.id} style={{ border: '1px solid #cbd5e1', borderRadius: '10px', padding: '12px', background: r.status === 'pending' ? '#fffbeb' : '#f8fafc' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                <strong>{r.action === 'delete' ? tr('🗑️ நீக்கு', '🗑️ DELETE') : tr('✏️ திருத்து', '✏️ EDIT')} — {r.label}</strong>
                <span style={{ background: st.bg, color: st.color, borderRadius: '10px', padding: '2px 10px', fontWeight: 'bold', fontSize: '12px' }}>{st.text}</span>
              </div>
              <div style={{ fontSize: '12px', color: '#475569', margin: '4px 0' }}>
                {tr(`கோரியவர்:`, `Requested by:`)} <b>{r.byName}</b> {tr(`• ${new Date(r.ts).toLocaleString('en-IN')} • அட்டவணை: ${r.table}`, `• ${new Date(r.ts).toLocaleString('en-IN')} • Table: ${r.table}`)}
              </div>
              {r.action === 'update' && r.changes && (
                <div style={{ fontSize: '13px', margin: '6px 0' }}>
                  {Object.keys(r.changes).filter(k => !k.startsWith('_')).map(k => (
                    <div key={k}><b>{k}</b>: <span style={{ color: '#b91c1c', textDecoration: 'line-through' }}>{show(r.before?.[k])}</span>{thumbs(r.before?.[k])} → <span style={{ color: '#15803d', fontWeight: 'bold' }}>{show(r.changes![k])}</span>{thumbs(r.changes![k])}{k === 'image_url' && r.changes![k] && <img src={String(r.changes![k])} alt={tr('புதிய', 'New')} style={{ width: 36, height: 36, objectFit: 'cover', borderRadius: 4, marginLeft: 4, verticalAlign: 'middle' }} />}</div>
                  ))}
                </div>
              )}
              {r.action === 'delete' && r.changes?.['பாதிப்பு'] && (
                <div style={{ fontSize: '12px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '8px', padding: '6px 10px', margin: '6px 0' }}>{tr(`⚠️ நீக்கினால்: ${String(r.changes['பாதிப்பு'])}`, `⚠️ If deleted: ${String(r.changes['பாதிப்பு'])}`)}</div>
              )}
              {r.action === 'delete' && r.before && (
                <div style={{ fontSize: '12px', color: '#475569' }}>{Object.entries(r.before).filter(([, v]) => typeof v !== 'object').slice(0, 8).map(([k, v]) => `${k}: ${show(v)}`).join(' | ')}</div>
              )}
              {r.status === 'pending' ? (
                <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                  <button type="button" disabled={busy === r.id} onClick={() => decide(r, true)} style={{ ...styles.primaryBtn, background: '#059669' }}>{busy === r.id ? '...' : tr('✅ ஒப்புதல்', '✅ Approve')}</button>
                  <button type="button" disabled={busy === r.id} onClick={() => decide(r, false)} style={styles.dangerBtn}>{tr(`❌ நிராகரி`, `❌ Reject`)}</button>
                </div>
              ) : (
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>{r.decidedBy} • {r.decidedAt ? new Date(r.decidedAt).toLocaleString('en-IN') : ''}{r.note ? ` • ${r.note}` : ''}</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
