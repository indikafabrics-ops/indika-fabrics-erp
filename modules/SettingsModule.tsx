import { useEffect, useState } from 'react';
import { loadSettings, saveSettings, sanitizeSettings, SETTING_DEFAULTS, getSettings, type AppSettings } from '../lib/settings';
import { logAction } from '../lib/audit';
import { errMsg } from '../lib/supabase';
import { isOffline, OFFLINE_MSG } from '../lib/net';
import { Field, notify, styles } from '../components/ui';
import { tr } from '../lib/i18n';

const FIELDS: { key: keyof AppSettings; label: string; hint: string; step?: string }[] = [
  { key: 'idleHours', label: tr('தானியங்கி வெளியேற்றம் (மணி)', 'Auto logout (hours)'), hint: tr('இத்தனை மணி நேரம் எதுவும் அழுத்தாவிட்டால் மீண்டும் உள்நுழைவு கேட்கும்', 'Asks for login again if nothing is touched for this many hours'), step: '0.25' },
  { key: 'tempIdleMinutes', label: tr('அட்மின் வேறு கணினியில் (நிமிடம்)', 'Admin on another computer (minutes)'), hint: tr('உங்கள் சொந்தக் கணினி அல்லாத இடத்தில் அட்மின் உள்நுழைவுக்கு', 'For Admin login on a computer that is not your own') },
  { key: 'maxOffice', label: tr('அதிகபட்ச ஆபீஸ் கணக்குகள்', 'Maximum OFFICE accounts'), hint: tr('செக்யூரிட்டி பக்கத்தில் இதற்கு மேல் சேர்க்க முடியாது', 'No more can be added on the Security page beyond this') },
  { key: 'maxSalesman', label: tr('அதிகபட்ச சேல்ஸ்மேன் கணக்குகள்', 'Maximum SALESMAN accounts'), hint: '' },
  { key: 'maxLoginTries', label: tr('தவறான பாஸ்வேர்டு முயற்சிகள்', 'Wrong password attempts'), hint: tr('இதற்குப் பிறகு உள்நுழைவு பூட்டப்படும்', 'Login is locked after this') },
  { key: 'lockMinutes', label: tr('உள்நுழைவுப் பூட்டு (நிமிடம்)', 'Login lock (minutes)'), hint: '' },
  { key: 'fallbackDiscount', label: tr('காஸ்ட் இல்லாத ஸ்டாக்குக்கு தள்ளுபடி %', 'Discount % for stock without cost'), hint: tr('காஸ்ட் ஷீட் / பிசி காஸ்ட் இல்லையென்றால் விற்பனை விலை − இந்த % ஆக ஸ்டாக் மதிப்பு கணக்கிடப்படும்', 'If there is no Cost Sheet / Busy cost, stock value is calculated as Selling Price − this %') },
  { key: 'partlyLateDays', label: tr('ஆர்டர் தாமத நாட்கள்', 'Order delay days'), hint: tr('பகுதி புரொடக்ஷனில் உள்ள ஆர்டர் இத்தனை நாளுக்குப் பின் "தாமதம்"', 'A part-produced order is "late" after this many days') },
  { key: 'lowStockDefault', label: tr('ஸ்டோர் ரூம் குறைந்தபட்ச அளவு (புதிய டிரிம்)', 'Store Room minimum level (new Trim)'), hint: tr('புதிய டிரிம் சேர்க்கும்போது இயல்பாக வரும் எண்', 'Default number when a new Trim is added') }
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
      notify(tr('✅ செட்டிங்ஸ் சேமிக்கப்பட்டன. (மற்ற கணினிகளில் அடுத்த உள்நுழைவு / ரெஃப்ரெஷுக்குப் பின் அமலாகும்)', '✅ Settings saved. (Applies on other computers after next login / refresh)'));
    } catch (e: any) { notify(tr('சேமிக்க முடியவில்லை: ', 'Could not save: ') + errMsg(e), 'err'); } finally { setBusy(false); }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={styles.card}>
        <h4 style={{ margin: '0 0 4px 0', color: '#0f172a' }}>{tr(`⚙️ அட்மின் செட்டிங்ஸ்`, `⚙️ Admin Settings`)}</h4>
        <div style={{ fontSize: 12, color: '#475569', marginBottom: 12 }}>{tr(`முன்பு நிரலுக்குள் நிலையாக இருந்த மதிப்புகளை இங்கிருந்தே மாற்றலாம். தவறான / அளவு மீறிய எண் தானாகப் பாதுகாப்பான எல்லைக்குள் சரி செய்யப்படும்.`, `Values that were previously fixed inside the code can be changed from here. Invalid / out-of-range numbers are automatically corrected to a safe limit.`)}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
          {FIELDS.map(f => (
            <Field key={f.key} label={f.label} hint={f.hint}>
              <input type="number" min="0" step={f.step || 'any'} value={v[f.key] ?? ''} onChange={e => setV(p => ({ ...p, [f.key]: e.target.value }))} style={styles.input} />
            </Field>
          ))}
          <Field label={tr('🔒 பதிவுகளைப் பூட்டும் தேதி (முடிந்த காலம்)', '🔒 Records lock date (closed period)')} hint={tr('இந்தத் தேதி வரையுள்ள ஜிஆர்என் / ஸ்லிப் / ஆர்டர் பதிவுகளை யாரும் சேர்க்கவோ திருத்தவோ நீக்கவோ முடியாது. காலியாக விட்டால் பூட்டு இல்லை. எ.கா. 31-03 ஆண்டு முடிவுக்குப் பிறகு 2026-03-31', 'Nobody can add, edit or delete GRN / Slip / Order records up to this date. Leave blank for no lock. E.g. after the 31-03 year end: 2026-03-31')}>
            <input type="date" value={v.lockedUpTo ?? ''} onChange={e => setV(p => ({ ...p, lockedUpTo: e.target.value }))} style={styles.input} />
          </Field>
          <Field label={tr('ஜிஎஸ்டி % தேர்வுகள்', 'GST % options')} hint={tr('கமாவால் பிரிக்கவும். எ.கா. 0,5,12,18', 'Separate with commas. E.g. 0,5,12,18')}>
            <input type="text" value={v.gstOptions ?? ''} onChange={e => setV(p => ({ ...p, gstOptions: e.target.value }))} style={styles.input} />
          </Field>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
          <button type="button" disabled={busy} onClick={save} style={styles.primaryBtn}>{busy ? tr('சேமிக்கிறது…', 'Saving…') : tr('💾 சேமி', '💾 Save')}</button>
          <button type="button" disabled={busy} onClick={() => fill(SETTING_DEFAULTS)} style={styles.secondaryBtn}>{tr(`இயல்பு மதிப்புகளை நிரப்பு`, `Fill default values`)}</button>
        </div>
      </div>
    </div>
  );
}
