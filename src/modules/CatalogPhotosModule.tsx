import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchAll, errMsg } from '../lib/supabase';
import { num } from '../lib/helpers';
import { loadBatchNames, nameFor } from '../lib/batchNames';
import { loadModelPhotos } from '../lib/batchMeta';
import { uploadBatchPhoto, uploadLocalPhoto } from '../lib/image';
import { logAction } from '../lib/audit';
import { isOffline, OFFLINE_MSG } from '../lib/net';
import { EmptyRow, ErrorBanner, Loading, TableWrap, MoreRow, notify, styles, useCap } from '../components/ui';
import { tr } from '../lib/i18n';
import PhotoCheck from '../components/PhotoCheck';
import BulkLocalPhotos from '../components/BulkLocalPhotos';

interface BRow { code: string; model: string; design: string; name: string; photo: string; localPhoto: string }

/** 📷 Catalog Photos – ENTRY page: upload / replace the photo of a Local Name (shared by all its batches) or of a single Batch.
 *  The Catalog page itself is now a pure report (view / share). */
export default function CatalogPhotosModule() {
  const [rows, setRows] = useState<BRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [noPhotoOnly, setNoPhotoOnly] = useState(false);
  const [busy, setBusy] = useState('');
  const [cap, moreRows] = useCap();

  const load = useCallback(async () => {
    try {
      setError('');
      const [cut, names, ph, ready] = await Promise.all([fetchAll('pommys_cutting_batches', 'batch_code,product_model,selected_fabrics_json', undefined, 'batch_code'), loadBatchNames().catch(() => ({} as Record<string, string>)), loadModelPhotos(), fetchAll('pommys_ready_stock', 'batch_code,model_name,design_no,color,ready_pieces').catch(() => [] as any[])]);
      const cutRows: BRow[] = cut.slice().reverse().map((c: any) => {
        const f0 = (Array.isArray(c.selected_fabrics_json) ? c.selected_fabrics_json : [])[0] || {};
        const name = nameFor(names, c.batch_code);
        return { code: String(c.batch_code), model: String(c.product_model || '-'), design: `${f0.design_no || '-'} ${f0.color || ''}`.trim(), name, photo: ph.batchPhotoOf(String(c.batch_code)), localPhoto: name ? ph.localPhotoOf(name) : '' };
      });
      // opening-stock batches (OPN-…, Stock Godown-2) are not cutting batches – they must be listed too, or their Local Names can never get a photo here
      const seen = new Set(cutRows.map(r => r.code));
      const opn: BRow[] = [];
      ready.filter((r: any) => num(r.ready_pieces) > 0 && r.batch_code).forEach((r: any) => {
        const code = String(r.batch_code).replace(/(-P\d*)+$/, '');
        if (seen.has(code)) return; seen.add(code);
        const name = nameFor(names, code);
        opn.push({ code, model: String(r.model_name || '-'), design: `${r.design_no || '-'} ${r.color && r.color !== '-' ? r.color : ''}`.trim(), name, photo: ph.batchPhotoOf(code), localPhoto: name ? ph.localPhotoOf(name) : '' });
      });
      setRows([...cutRows, ...opn]);
    } catch (e: any) { setError(tr('படப் பட்டியலை ஏற்ற முடியவில்லை: ', 'Could not load the photo list: ') + errMsg(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const upload = async (kind: 'batch' | 'local', key: string, file: File | undefined) => {
    if (!file) return;
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    if (!/^image\//.test(file.type)) return notify(tr('படக் கோப்பை (JPG / PNG) மட்டும் தேர்வு செய்யவும்.', 'Select an image file (JPG / PNG) only.'), 'err');
    setBusy(`${kind}:${key}`);
    try {
      if (kind === 'batch') await uploadBatchPhoto(key, file); else await uploadLocalPhoto(key, file);
      logAction(`Catalog Photo: ${kind === 'batch' ? 'Batch' : 'Local Name'} ${key}`);
      notify(tr(`📷 ${key} படம் சேமிக்கப்பட்டது.`, `📷 ${key} photo saved.`)); await load();
    } catch (e: any) { notify(tr('படம் ஏறவில்லை: ', 'Photo did not upload: ') + errMsg(e), 'err'); } finally { setBusy(''); }
  };

  const t = q.trim().toLowerCase();
  const shown = useMemo(() => rows.filter(r => (!t || `${r.code} ${r.name} ${r.model} ${r.design}`.toLowerCase().includes(t)) && (!noPhotoOnly || !(r.photo || r.localPhoto))), [rows, t, noPhotoOnly]);
  const missing = rows.filter(r => !(r.photo || r.localPhoto)).length;

  if (loading) return <Loading />;
  const thumb = (u: string) => u ? <a href={u} target="_blank" rel="noreferrer"><img src={u} alt="" style={{ width: 46, height: 46, objectFit: 'cover', borderRadius: 6, border: '1px solid #cbd5e1' }} /></a> : <span style={{ color: '#b45309', fontSize: 11 }}>—</span>;
  const pick = (label: string, kind: 'batch' | 'local', key: string) => (
    <label style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 11, cursor: busy ? 'wait' : 'pointer', display: 'inline-block' }}>
      {busy === `${kind}:${key}` ? '...' : label}
      <input type="file" accept="image/*" aria-label={`${label} ${key}`} disabled={!!busy} style={{ display: 'none' }} onChange={e => { void upload(kind, key, e.target.files?.[0]); e.target.value = ''; }} />
    </label>
  );

  return (
    <div style={styles.card}>
      {error && <ErrorBanner message={error} onRetry={load} />}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
        <h4 style={{ margin: 0, color: '#0f172a' }}>{tr(`📷 கேட்லாக் படங்கள் (பதிவு)`, `📷 Catalog Photos (Entry)`)}</h4>
        <span style={{ fontSize: 12, color: '#64748b' }}>{tr(`${shown.length} / ${rows.length} பேட்ச் • படம் இல்லாதவை ${missing}`, `${shown.length} / ${rows.length} batches • without photo ${missing}`)}</span>
        <input type="text" aria-label={tr('படத் தேடல்', 'Photo Search')} placeholder={tr('🔍 பேட்ச் / லோக்கல் பெயர் / மாடல் / டிசைன்', '🔍 Batch / Local Name / Model / Design')} value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, maxWidth: 280 }} />
        <label style={{ fontSize: 12, display: 'flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={noPhotoOnly} onChange={e => setNoPhotoOnly(e.target.checked)} /> {tr(`படம் இல்லாதவை மட்டும்`, `Without photo only`)}</label>
        <button type="button" onClick={load} style={{ ...styles.secondaryBtn, marginLeft: 'auto' }}>{tr(`↻ புதுப்பி`, `↻ Refresh`)}</button>
      </div>
      <div style={{ fontSize: 11, color: '#64748b', marginBottom: 8 }}>{tr(`லோக்கல் பெயர் படம் — அந்தப் பெயரில் வெட்டிய எல்லா பேட்ச்சுக்கும் பொதுவானது. பேட்ச் படம் — அந்த ஒரு பேட்ச்சுக்கு மட்டும். கேட்லாக் (அறிக்கை) பக்கத்தில் இவை தானாகத் தெரியும்.`, `Local Name photo — common to every batch cut under that name. Batch photo — for that one batch only. These show automatically on the Catalog (Report) page.`)}</div>
      <BulkLocalPhotos names={Array.from(new Set(rows.map(r => r.name).filter(Boolean)))} hasPhoto={n => rows.some(r => r.name === n && !!r.localPhoto)} onDone={load} />
      <PhotoCheck onChanged={load} />
      <TableWrap minWidth={760}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('பேட்ச்', 'Batch'), tr('லோக்கல் பெயர்', 'Local Name'), tr('மாடல்', 'Model'), tr('டிசைன் / நிறம்', 'Design / Color'), tr('பேட்ச் படம்', 'Batch Photo'), tr('லோக்கல் படம்', 'Local Photo'), tr('செயல்', 'Action')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>
          {shown.length === 0 && <EmptyRow cols={7} text={tr('பொருந்தும் பேட்ச் இல்லை.', 'No matching batch.')} />}
          {shown.slice(0, cap).map(r => (
            <tr key={r.code} style={{ borderBottom: '1px solid #e2e8f0' }}>
              <td style={{ ...styles.td, fontWeight: 'bold' }}>{r.code}</td><td style={{ ...styles.td, color: '#6d28d9', fontWeight: 'bold' }}>{r.name || '-'}</td><td style={styles.td}>{r.model}</td><td style={styles.td}>{r.design}</td>
              <td style={styles.td}>{thumb(r.photo)}</td><td style={styles.td}>{r.name ? thumb(r.localPhoto) : <span style={{ fontSize: 11, color: '#94a3b8' }}>{tr(`லோக்கல் பெயர் இல்லை`, `No Local Name`)}</span>}</td>
              <td style={styles.td}><div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>{pick(r.photo ? tr('📷 பேட்ச் படம் மாற்று', '📷 Change batch photo') : tr('📷 பேட்ச் படம்', '📷 Batch Photo'), 'batch', r.code)}{r.name && pick(r.localPhoto ? tr('📷 லோக்கல் படம் மாற்று', '📷 Change local photo') : tr('📷 லோக்கல் படம்', '📷 Local Photo'), 'local', r.name)}</div></td>
            </tr>))}
          <MoreRow cols={7} total={shown.length} cap={cap} onMore={moreRows} />
        </tbody>
      </TableWrap>
    </div>
  );
}
