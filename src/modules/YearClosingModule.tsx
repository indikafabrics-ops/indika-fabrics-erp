import { useState } from 'react';
import { fetchAll, errMsg, supabase } from '../lib/supabase';
import { todayStr } from '../lib/helpers';
import { notify, styles } from '../components/ui';
import { tr } from '../lib/i18n';

// every business table (users / passwords are intentionally NOT exported)
const BACKUP_TABLES: { key: string; table: string; order: string }[] = [
  { key: 'bills', table: 'pommys_grn_bills', order: 'id' },
  { key: 'fabricStock', table: 'pommys_fabric_stock', order: 'id' },
  { key: 'cuttingBatches', table: 'pommys_cutting_batches', order: 'batch_code' },
  { key: 'productionWip', table: 'pommys_production_wip', order: 'id' },
  { key: 'readyStock', table: 'pommys_ready_stock', order: 'id' },
  { key: 'showrooms', table: 'pommys_showrooms', order: 'id' },
  { key: 'showroomTransfers', table: 'pommys_showroom_transfers', order: 'id' },
  { key: 'exceptionsStock', table: 'pommys_exceptions_stock', order: 'id' },
  { key: 'storeTrims', table: 'pommys_store_trims', order: 'id' },
  { key: 'tailorLedger', table: 'pommys_tailor_ledger', order: 'id' }
];

/** every .json file kept in the Storage bucket (orders, slips, sizes, designs, cost sheets, Busy stock, audit …) */
async function listJsonFiles(dir = '', depth = 0): Promise<string[]> {
  if (depth > 4) return [];
  const out: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await supabase.storage.from('assets').list(dir, { limit: 100, offset });
    if (error) throw error;
    const items = data || [];
    for (const it of items) {
      const path = dir ? `${dir}/${it.name}` : it.name;
      if (it.id === null || it.id === undefined) out.push(...await listJsonFiles(path, depth + 1)); // folder
      else if (/\.json$/i.test(it.name)) out.push(path);
    }
    if (items.length < 100) break;
  }
  return out;
}

export default function YearClosingModule() {
  const [exporting, setExporting] = useState(false);

  const handleDownloadBackup = async () => {
    setExporting(true);
    try {
      const payload: Record<string, any> = { exportedAt: new Date().toISOString(), brand: 'Pommys Garment ERP' };
      const failed: string[] = [];
      for (const t of BACKUP_TABLES) {
        try {
          payload[t.key] = await fetchAll(t.table, '*', undefined, t.order);
        } catch (err: any) {
          payload[t.key] = [];
          failed.push(`${t.table} (${errMsg(err)})`);
        }
      }
      // the Storage JSON files are real data too – a backup without them is incomplete
      const files: Record<string, unknown> = {};
      try {
        for (const path of await listJsonFiles()) {
          try {
            const { data, error } = await supabase.storage.from('assets').download(path);
            if (error || !data) throw error || new Error('empty');
            files[path] = JSON.parse(await data.text());
          } catch (err: any) { failed.push(`${path} (${errMsg(err)})`); }
        }
      } catch (err: any) { failed.push(`Storage list (${errMsg(err)})`); }
      try { for (const r of await fetchAll('pommys_kv', 'path,data')) files[String(r.path)] = r.data; } catch { /* table not created yet */ }
      payload.storageJson = files;
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pommys-erp-backup-${todayStr()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      try { localStorage.setItem('pommys_last_backup', todayStr()); } catch { /* ignore */ }
      if (failed.length > 0) notify(tr(`பேக்கப் டவுன்லோடு ஆனது, ஆனால் இவற்றைப் படிக்க முடியவில்லை: ${failed.join('; ')}`, `Backup downloaded, but these could not be read: ${failed.join('; ')}`), 'warn');
      else notify(tr('✅ முழு பேக்கப் டவுன்லோடு ஆனது.', '✅ Full backup downloaded.'));
    } catch (err: any) {
      notify(tr('பேக்கப் தோல்வி: ', 'Backup failed: ') + errMsg(err), 'err');
    } finally {
      setExporting(false);
    }
  };

  /** read-only check of a saved backup file: shows what it holds, changes nothing */
  const [report, setReport] = useState<string[]>([]);
  const verifyFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (!j || typeof j !== 'object' || j.brand !== 'Pommys Garment ERP') throw new Error(tr('இது பொம்மிஸ் பேக்கப் கோப்பு அல்ல', 'This is not a Pommys backup file'));
      const lines = [tr(`எடுத்த நேரம்: ${String(j.exportedAt || '?').replace('T', ' ').slice(0, 16)}`, `Taken at: ${String(j.exportedAt || '?').replace('T', ' ').slice(0, 16)}`)];
      for (const t of BACKUP_TABLES) lines.push(`${t.table}: ${Array.isArray(j[t.key]) ? j[t.key].length : tr('இல்லை ⚠️', 'None ⚠️')} rows`);
      lines.push(`Storage JSON files: ${Object.keys(j.storageJson || {}).length}`);
      setReport(lines);
    } catch (err: any) { setReport([]); notify(tr('பேக்கப் கோப்பு சரியில்லை: ', 'The backup file is invalid: ') + errMsg(err), 'err'); }
  };

  return (
    <div style={styles.card}>
      <h4 style={{ margin: '0 0 12px 0', color: '#0f172a' }}>{tr(`📁 நிதியாண்டு முடிவு & பேக்கப்`, `📁 Financial Year Closing & Backup`)}</h4>
      <p style={{ color: '#475569', fontSize: '13px', marginBottom: '16px', lineHeight: 1.6 }}>
        {tr(`ஜிஆர்என் பில்கள், துணி ஸ்டாக், கட்டிங் பேட்ச்கள், டபிள்யூஐபி, ரெடி ஸ்டாக், ஷோரூம்கள் & டிரான்ஸ்ஃபர்கள், எண்ட் பிட்/டேமேஜ், டிரிம்ஸ், தையல்காரர் லெட்ஜர், மற்றும் ஆர்டர்கள் / பேக்கிங் ஸ்லிப்கள் / சைஸ் / டிசைன் / காஸ்ட் ஷீட் / பிசி ஸ்டாக் JSON கோப்புகள் — அனைத்தின் முழு JSON பேக்கப். (பாதுகாப்புக்காக பயனர் / பாஸ்வேர்டு விவரங்கள் சேர்க்கப்படாது.)
        ஆண்டு முடிவில் மற்றும் பெரிய மாற்றங்களுக்கு முன் பேக்கப் எடுத்து வைக்கவும்.`, `A full JSON backup of GRN Bills, Fabric Stock, Cutting Batches, WIP, Ready Stock, Showrooms & Transfers, End-Bit/Damage, Trims, Tailor Ledger, and the Orders / Packing Slips / Size / Design / Cost Sheet / Busy Stock JSON files. (User / password details are not included for security.)
        Take a backup at year end and before big changes.`)}
      </p>
      <button type="button" onClick={handleDownloadBackup} disabled={exporting} style={styles.primaryBtn}>
        {exporting ? 'Preparing Backup...' : '⬇️ Download Full ERP JSON Backup'}
      </button>
      <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid #e2e8f0' }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a', marginBottom: 6 }}>{tr(`🔎 பேக்கப் கோப்பைச் சரிபார்க்க (எதையும் மாற்றாது)`, `🔎 Verify backup file (changes nothing)`)}</div>
        <input type="file" accept="application/json,.json" aria-label={tr('பேக்கப் கோப்புத் தேர்வு', 'Select backup file')} onChange={e => { verifyFile(e.target.files?.[0]); e.target.value = ''; }} />
        {report.length > 0 && <ul style={{ fontSize: 12, color: '#334155', lineHeight: 1.7 }}>{report.map(l => <li key={l}>{l}</li>)}</ul>}
        <div style={{ fontSize: 11, color: '#64748b', marginTop: 6 }}>{tr(`மீட்டெடுக்க வேண்டுமெனில் sql/README_SQL.md-ல் உள்ள "Restore" படிகளைப் பின்பற்றவும்.`, `If you need to restore, follow the "Restore" steps in sql/README_SQL.md.`)}</div>
      </div>
    </div>
  );
}
