import { useState } from 'react';
import { uploadLocalPhoto } from '../lib/image';
import { logAction } from '../lib/audit';
import { isOffline, OFFLINE_MSG } from '../lib/net';
import { errMsg } from '../lib/supabase';
import { notify, styles } from './ui';
import { tr } from '../lib/i18n';

/** letters / digits only, upper case: "Riya Frock-Nighty (1).jpg" → "RIYAFROCKNIGHTY" */
const norm = (s: string) => String(s || '').toUpperCase().replace(/\.[A-Z0-9]+$/, '').replace(/\s*\(\d+\)\s*$/, '').replace(/[^A-Z0-9஀-௿]+/g, '');

/**
 * 📁 Many Local Name photos in one go: the FILE NAME must be the Local Name (e.g. "RIYA FROCK NIGHTY.jpg").
 * Only an exact name match is accepted – a photo is never put on a Local Name it was not named for.
 */
export default function BulkLocalPhotos({ names, hasPhoto, onDone }: { names: string[]; hasPhoto: (name: string) => boolean; onDone: () => void }) {
  const [picked, setPicked] = useState<{ file: File; name: string }[]>([]);
  const [busy, setBusy] = useState('');
  const byNorm = new Map(names.map(n => [norm(n), n]));
  const choose = (files: FileList | null) => {
    const list = Array.from(files || []).filter(f => /^image\//.test(f.type));
    setPicked(list.map(f => ({ file: f, name: byNorm.get(norm(f.name)) || '' })));
  };
  const ok = picked.filter(p => p.name);
  const twice = new Set(ok.map(p => p.name).filter((n, i, a) => a.indexOf(n) !== i));
  const run = async () => {
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    let done = 0, fail = 0, skipped = 0;
    for (let i = 0; i < ok.length; i++) {
      const p = ok[i];
      if (twice.has(p.name)) { skipped++; continue; }
      setBusy(tr(`${i + 1} / ${ok.length} ஏற்றுகிறது...`, `Uploading ${i + 1} / ${ok.length}...`));
      try { await uploadLocalPhoto(p.name, p.file); done++; } catch (e: any) { fail++; if (!/அதே படம்|same photo/i.test(errMsg(e))) notify(`${p.name}: ${errMsg(e)}`, 'err'); }
    }
    setBusy(''); setPicked([]);
    logAction(`Catalog Photo: bulk Local Name photos ${done}`);
    notify(tr(`✅ ${done} படம் சேமிக்கப்பட்டது${fail ? ` • ${fail} சேமிக்கப்படவில்லை` : ''}${skipped ? ` • ${skipped} (ஒரே பெயருக்கு 2 கோப்பு) விடப்பட்டது` : ''}.`, `✅ ${done} photo(s) saved${fail ? ` • ${fail} not saved` : ''}${skipped ? ` • ${skipped} skipped (2 files for one name)` : ''}.`), fail ? 'err' : 'ok');
    onDone();
  };
  return (
    <div style={{ border: '1px solid #bfdbfe', background: '#eff6ff', borderRadius: 10, padding: 12, marginBottom: 12 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <b style={{ color: '#1e3a8a' }}>{tr('📁 பல லோக்கல் பெயர் படங்கள் — ஒரே முறை', '📁 Many Local Name photos — at once')}</b>
        <label style={{ ...styles.secondaryBtn, padding: '5px 12px', fontSize: 12, cursor: 'pointer' }}>
          {tr('படங்களைத் தேர்வு செய்', 'Choose photos')}
          <input type="file" accept="image/*" multiple aria-label={tr('பல படங்கள்', 'Many photos')} style={{ display: 'none' }} onChange={e => { choose(e.target.files); e.target.value = ''; }} />
        </label>
        {ok.length > 0 && <button type="button" disabled={!!busy} onClick={() => void run()} style={{ ...styles.primaryBtn, padding: '6px 14px', fontSize: 13 }}>{busy || tr(`✅ ${ok.length - twice.size} படம் சேமி`, `✅ Save ${ok.length - twice.size} photo(s)`)}</button>}
      </div>
      <div style={{ fontSize: 12, color: '#1e40af', marginTop: 4 }}>{tr('கோப்பின் பெயர் லோக்கல் பெயராகவே இருக்க வேண்டும் (உ.ம். "RIYA FROCK NIGHTY.jpg"). பெயர் சரியாகப் பொருந்தும் படம் மட்டுமே சேரும் — பொருந்தாதவை சேமிக்கப்படாது.', 'The file name must be the Local Name (e.g. "RIYA FROCK NIGHTY.jpg"). Only an exact name match is saved — others are not saved.')}</div>
      {picked.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, marginTop: 8, background: 'white' }}>
          <thead><tr style={{ background: '#1e3a8a', color: 'white' }}><th style={styles.thSub}>{tr('கோப்பு', 'File')}</th><th style={styles.thSub}>{tr('லோக்கல் பெயர்', 'Local Name')}</th></tr></thead>
          <tbody>{picked.map((p, i) => (
            <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>
              <td style={styles.td}>{p.file.name}</td>
              <td style={{ ...styles.td, fontWeight: 700, color: !p.name || twice.has(p.name) ? '#b91c1c' : '#166534' }}>{!p.name ? tr('❌ பொருந்தும் லோக்கல் பெயர் இல்லை — சேமிக்கப்படாது', '❌ No matching Local Name — not saved') : twice.has(p.name) ? tr(`⚠ ${p.name} — 2 கோப்பு, எதுவும் சேமிக்கப்படாது`, `⚠ ${p.name} — 2 files, none saved`) : `✅ ${p.name}${hasPhoto(p.name) ? tr(' (பழைய படம் மாற்றப்படும்)', ' (old photo will be replaced)') : ''}`}</td>
            </tr>))}</tbody>
        </table>
      )}
    </div>
  );
}
