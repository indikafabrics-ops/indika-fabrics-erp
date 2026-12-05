import { useState } from 'react';
import { tr } from '../lib/i18n';
import { once } from '../lib/once';
import { logAction } from '../lib/audit';
import { submitChange } from '../lib/approvals';
import { confirmDeleteRow } from '../lib/deleteGuard';
import { errMsg } from '../lib/supabase';
import { Modal, notify, styles } from './ui';
import PhotoPick from './PhotoPick';
import { uploadPhoto } from '../lib/image';

const HIDDEN = new Set(['id', 'created_at', 'updated_at']);

/** columns that can be edited as plain text / numbers (JSON & unknown objects are left alone) */
export const editableKeys = (row: any): string[] =>
  Object.keys(row || {}).filter(k => !HIDDEN.has(k) && (row[k] === null || ['string', 'number'].includes(typeof row[k])));

/**
 * ✏️ Edit and 🗑️ Delete for one saved record.
 * Admin: done at once.  Office / Salesman: becomes a request that waits for Admin approval.
 */
export default function RowActions({ user, table, row, label, onDone, fields, labels }: {
  user: any; table: string; row: any; label: string; onDone?: () => void; fields?: string[]; labels?: Record<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // Photos: Cutting Batch keeps its Model / Color photos inside selected_fabrics_json, Fabric Stock in image_url.
  const isCut = table === 'pommys_cutting_batches';
  const isFabric = table === 'pommys_fabric_stock';
  const fabs: any[] = isCut && Array.isArray(row?.selected_fabrics_json) ? row.selected_fabrics_json : [];
  const [modelFile, setModelFile] = useState<File | null>(null);
  const [lineFiles, setLineFiles] = useState<Record<number, File | null>>({});
  const [imgFile, setImgFile] = useState<File | null>(null);
  const keys = (fields || editableKeys(row)).filter(k => !(isFabric && k === 'image_url'));
  const admin = String(user?.role || '').toUpperCase() === 'ADMIN';

  const done = (r: 'done' | 'queued', what: string) => {
    logAction(`${what} ${r === 'done' ? 'செய்யப்பட்டது' : 'கோரிக்கை'}: ${label}`); // audit log stays in one language for every reader
    const wTa = what === 'Delete' ? tr('நீக்கம்', 'Delete') : tr('திருத்தம்', 'Edit');
    notify(r === 'done' ? tr(`✅ ${wTa} முடிந்தது.`, `✅ ${what} done.`) : tr(`📨 ${wTa} கோரிக்கை நிர்வாகி ஒப்புதலுக்கு அனுப்பப்பட்டது. நிர்வாகி ஏற்றபின் நடக்கும்.`, `📨 ${what} request sent for Admin approval. It happens after the Admin approves.`), r === 'done' ? 'ok' : 'info');
    onDone?.();
  };

  const startEdit = () => {
    const v: Record<string, string> = {};
    keys.forEach(k => { v[k] = row[k] === null || row[k] === undefined ? '' : String(row[k]); });
    setVals(v);
    setModelFile(null); setLineFiles({}); setImgFile(null);
    setOpen(true);
  };

  const save = once('RowActions.tsx:save:40', async () => {
    const changes: Record<string, any> = {};
    const before: Record<string, any> = {};
    keys.forEach(k => {
      const old = row[k] === null || row[k] === undefined ? '' : String(row[k]);
      if (vals[k] === old) return;
      before[k] = row[k];
      changes[k] = typeof row[k] === 'number' ? (vals[k] === '' ? 0 : Number(vals[k])) : vals[k];
      if (typeof row[k] === 'number' && !Number.isFinite(changes[k])) changes[k] = row[k];
    });
    const newPhotos = !!imgFile || !!modelFile || Object.values(lineFiles).some(Boolean);
    if (Object.keys(changes).length === 0 && !newPhotos) { setOpen(false); return; }
    setBusy(true);
    try {
      if (isFabric && imgFile) { before.image_url = row.image_url ?? ''; changes.image_url = await uploadPhoto(imgFile, 'fabrics'); }
      if (isCut && (modelFile || Object.values(lineFiles).some(Boolean))) {
        const modelUrl = modelFile ? await uploadPhoto(modelFile, 'models') : '';
        const next = [];
        for (let i = 0; i < fabs.length; i++) {
          const lf = lineFiles[i];
          next.push({ ...fabs[i], ...(modelUrl ? { model_image: modelUrl } : {}), ...(lf ? { color_image: await uploadPhoto(lf, 'models') } : {}) });
        }
        before.selected_fabrics_json = fabs; changes.selected_fabrics_json = next;
      }
      done(await submitChange(user, { action: 'update', table, rowId: row.id, label, changes, before }), 'Edit');
      setOpen(false);
    } catch (err: any) {
      notify(tr('திருத்தம் தோல்வி: ', 'Edit failed: ') + errMsg(err), 'err');
    } finally { setBusy(false); }
  });

  const del = once('RowActions.tsx:del:60', async () => {
    setBusy(true);
    try {
      const impact = await confirmDeleteRow(table, row, label, admin);
      if (!impact) return;
      done(await submitChange(user, { action: 'delete', table, rowId: row.id, label, before: row, changes: { 'பாதிப்பு': impact.join(' • '), 'பாதிப்பு_list': impact } }), 'Delete');
    } catch (err: any) {
      notify(tr('நீக்கம் தோல்வி: ', 'Delete failed: ') + errMsg(err), 'err');
    } finally { setBusy(false); }
  });

  return (
    <>
      <div style={{ display: 'flex', gap: '4px', justifyContent: 'center' }}>
        <button type="button" onClick={startEdit} disabled={busy} style={{ background: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc', padding: '5px 9px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' }}>✏️ {tr('திருத்து', 'Edit')}</button>
        <button type="button" onClick={del} disabled={busy} style={styles.dangerBtn}>🗑️ {tr('நீக்கு', 'Delete')}</button>
      </div>
      {open && (
        <Modal onClose={() => setOpen(false)}>
          <h4 style={{ margin: '0 0 4px 0', color: '#0f172a' }}>✏️ {tr('திருத்து', 'Edit')} — {label}</h4>
          <div style={{ fontSize: '12px', color: admin ? '#047857' : '#b45309', marginBottom: '10px' }}>
            {admin ? tr('நிர்வாகி: உடனே மாற்றப்படும்.', 'Admin: the change is made at once.') : tr('மாற்றம் நிர்வாகி ஒப்புதலுக்குப் பிறகே நடைமுறைக்கு வரும்.', 'The change takes effect only after Admin approval.')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '10px', maxHeight: '60vh', overflowY: 'auto', textAlign: 'left' }}>
            {keys.map(k => (
              <div key={k}>
                <label style={{ ...styles.label, fontSize: '11px' }}>{labels?.[k] || k}</label>
                <input type={typeof row[k] === 'number' ? 'number' : 'text'} step="any" value={vals[k] ?? ''} onChange={e => setVals(p => ({ ...p, [k]: e.target.value }))} style={styles.input} />
              </div>
            ))}
          </div>
          {(isFabric || isCut) && (
            <div aria-label={tr('படங்களைத் திருத்து', 'Edit photos')} style={{ marginTop: 12, textAlign: 'left', borderTop: '1px solid #e2e8f0', paddingTop: 10 }}>
              <div style={{ fontWeight: 'bold', fontSize: 13, marginBottom: 6 }}>{tr('📷 படங்கள் (இல்லையென்றால் ஏற்றலாம்; இருந்தால் மாற்றலாம்)', '📷 Photos (upload if missing; replace if present)')}</div>
              {isFabric && (
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  {row.image_url ? <a href={row.image_url} target="_blank" rel="noreferrer"><img src={row.image_url} alt={tr('தற்போதைய', 'Current')} style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 8, border: '1px solid #cbd5e1' }} /></a> : <span style={{ fontSize: 12, color: '#b45309' }}>{tr(`தற்போது படம் இல்லை`, `No photo at present`)}</span>}
                  <span aria-label={tr('துணிப் படம் திருத்து', 'Edit Fabric Photo')}><PhotoPick file={imgFile} onChange={setImgFile} label={row.image_url ? tr('🔄 படம் மாற்று', '🔄 Replace photo') : tr('📷 படம் ஏற்று', '📷 Upload photo')} /></span>
                </div>
              )}
              {isCut && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <b style={{ fontSize: 12, width: 90 }}>{tr('மாடல் படம்', 'Model photo')}</b>
                    {fabs.map(f => f.model_image).find(Boolean) ? <a href={fabs.map(f => f.model_image).find(Boolean)} target="_blank" rel="noreferrer"><img src={fabs.map(f => f.model_image).find(Boolean)} alt={tr('மாடல்', 'Model')} style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 8, border: '1px solid #cbd5e1' }} /></a> : <span style={{ fontSize: 12, color: '#b45309' }}>{tr(`இல்லை`, `None`)}</span>}
                    <span aria-label={tr('மாடல் படம் திருத்து', 'Edit Model Photo')}><PhotoPick file={modelFile} onChange={setModelFile} label={fabs.some(f => f.model_image) ? tr('🔄 மாற்று', '🔄 Replace') : tr('📷 ஏற்று', '📷 Upload')} /></span>
                  </div>
                  {fabs.map((f, i) => (
                    <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                      <b style={{ fontSize: 12, width: 90 }}>{`${f.design_no && f.design_no !== '-' ? f.design_no : f.item_name || 'Fabric'} ${f.color && f.color !== '-' ? f.color : ''}`.trim()}</b>
                      {f.color_image ? <a href={f.color_image} target="_blank" rel="noreferrer"><img src={f.color_image} alt={tr('நிறம்', 'Color')} style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 8, border: '1px solid #cbd5e1' }} /></a> : <span style={{ fontSize: 12, color: '#b45309' }}>{tr(`இல்லை`, `None`)}</span>}
                      <span aria-label={tr(`நிறப் படம் திருத்து ${i + 1}`, `Edit Color Photo ${i + 1}`)}><PhotoPick file={lineFiles[i] || null} onChange={fl => setLineFiles(p => ({ ...p, [i]: fl }))} label={f.color_image ? tr('🔄 நிறப் படம் மாற்று', '🔄 Replace colour photo') : tr('📷 நிறப் படம் ஏற்று', '📷 Upload colour photo')} /></span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '14px' }}>
            <button type="button" onClick={() => setOpen(false)} style={styles.secondaryBtn}>{tr('ரத்து', 'Cancel')}</button>
            <button type="button" onClick={save} disabled={busy} style={styles.primaryBtn}>{busy ? '...' : admin ? tr('சேமி', 'Save') : tr('நிர்வாகிக்கு அனுப்பு', 'Send to Admin')}</button>
          </div>
        </Modal>
      )}
    </>
  );
}
