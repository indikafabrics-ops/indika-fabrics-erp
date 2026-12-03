import { useEffect, useState } from 'react';
import { loadSettings, saveSettings, sanitizeSettings, SETTING_DEFAULTS, getSettings, type AppSettings } from '../lib/settings';
import { logAction } from '../lib/audit';
import { errMsg } from '../lib/supabase';
import { isOffline, OFFLINE_MSG } from '../lib/net';
import { Field, notify, styles } from '../components/ui';

const FIELDS: { key: keyof AppSettings; label: string; hint: string; step?: string }[] = [
  { key: 'idleHours', label: 'தானியங்கி Logout (மணி)', hint: 'இத்தனை மணி நேரம் எதுவும் அழுத்தாவிட்டால் மீண்டும் Login கேட்கும்', step: '0.25' },
  { key: 'tempIdleMinutes', label: 'Admin வேறு கணினியில் (நிமிடம்)', hint: 'உங்கள் சொந்தக் கணினி அல்லாத இடத்தில் Admin Login-க்கு' },
  { key: 'maxOffice', label: 'அதிகபட்ச OFFICE கணக்குகள்', hint: 'Security பக்கத்தில் இதற்கு மேல் சேர்க்க முடியாது' },
  { key: 'maxSalesman', label: 'அதிகபட்ச SALESMAN கணக்குகள்', hint: '' },
  { key: 'maxLoginTries', label: 'தவறான Password முயற்சிகள்', hint: 'இதற்குப் பிறகு Login பூட்டப்படும்' },
  { key: 'lockMinutes', label: 'Login பூட்டு (நிமிடம்)', hint: '' },
  { key: 'fallbackDiscount', label: 'Cost இல்லாத Stock-க்கு தள்ளுபடி %', hint: 'Cost Sheet / Busy Cost இல்லையென்றால் Selling Price − இந்த % ஆக Stock Value கணக்கிடப்படும்' },
  { key: 'partlyLateDays', label: 'Order தாமத நாட்கள்', hint: 'பகுதி Production-ல் உள்ள Order இத்தனை நாளுக்குப் பின் "தாமதம்"' },
  { key: 'lowStockDefault', label: 'Store Room குறைந்தபட்ச அளவு (புதிய Trim)', hint: 'புதிய Trim சேர்க்கும்போது இயல்பாக வரும் எண்' }
];

export default function SettingsModule() {
  const [v, setV] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const fill = (s: AppSettings) => setV(Object.fromEntries(Object.entries(s).map(([k, x]) => [k, String(x)])));
  useEffect(() => { fill(getSettings()); loadSettings().then(fill).catch(() => undefined); }, []);

  const save = async () => {
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    const clean = sanitizeSettings(v);
    setBusy(true);
    try {
      await saveSettings(clean); fill(clean);
      logAction('Admin Settings மாற்றம்');
      notify('✅ Settings சேமிக்கப்பட்டன. (மற்ற கணினிகளில் அடுத்த Login / Refresh-க்குப் பின் அமலாகும்)');
    } catch (e: any) { notify('சேமிக்க முடியவில்லை: ' + errMsg(e), 'err'); } finally { setBusy(false); }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={styles.card}>
        <h4 style={{ margin: '0 0 4px 0', color: '#0f172a' }}>⚙️ Admin Settings</h4>
        <div style={{ fontSize: 12, color: '#475569', marginBottom: 12 }}>முன்பு Code-க்குள் நிலையாக இருந்த மதிப்புகளை இங்கிருந்தே மாற்றலாம். தவறான / அளவு மீறிய எண் தானாகப் பாதுகாப்பான எல்லைக்குள் சரி செய்யப்படும்.</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
          {FIELDS.map(f => (
            <Field key={f.key} label={f.label} hint={f.hint}>
              <input type="number" min="0" step={f.step || 'any'} value={v[f.key] ?? ''} onChange={e => setV(p => ({ ...p, [f.key]: e.target.value }))} style={styles.input} />
            </Field>
          ))}
          <Field label="🔒 பதிவுகளைப் பூட்டும் தேதி (முடிந்த காலம்)" hint="இந்தத் தேதி வரையுள்ள GRN / Slip / Order பதிவுகளை யாரும் சேர்க்கவோ திருத்தவோ நீக்கவோ முடியாது. காலியாக விட்டால் பூட்டு இல்லை. எ.கா. 31-03 ஆண்டு முடிவுக்குப் பிறகு 2026-03-31">
            <input type="date" value={v.lockedUpTo ?? ''} onChange={e => setV(p => ({ ...p, lockedUpTo: e.target.value }))} style={styles.input} />
          </Field>
          <Field label="GST % தேர்வுகள்" hint="கமாவால் பிரிக்கவும். எ.கா. 0,5,12,18">
            <input type="text" value={v.gstOptions ?? ''} onChange={e => setV(p => ({ ...p, gstOptions: e.target.value }))} style={styles.input} />
          </Field>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
          <button type="button" disabled={busy} onClick={save} style={styles.primaryBtn}>{busy ? 'சேமிக்கிறது…' : '💾 சேமி'}</button>
          <button type="button" disabled={busy} onClick={() => fill(SETTING_DEFAULTS)} style={styles.secondaryBtn}>இயல்பு மதிப்புகளை நிரப்பு</button>
        </div>
      </div>
    </div>
  );
}
