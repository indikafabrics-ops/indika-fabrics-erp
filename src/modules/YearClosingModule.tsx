import { useState } from 'react';
import { fetchAll, errMsg, supabase } from '../lib/supabase';
import { todayStr } from '../lib/helpers';
import { notify, styles } from '../components/ui';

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
      if (failed.length > 0) notify(`Backup download ஆனது, ஆனால் இவை படிக்க முடியவில்லை: ${failed.join('; ')}`, 'warn');
      else notify('✅ முழு Backup download ஆனது.');
    } catch (err: any) {
      notify('Backup தோல்வி: ' + errMsg(err), 'err');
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
      if (!j || typeof j !== 'object' || j.brand !== 'Pommys Garment ERP') throw new Error('இது Pommys Backup file அல்ல');
      const lines = [`எடுத்த நேரம்: ${String(j.exportedAt || '?').replace('T', ' ').slice(0, 16)}`];
      for (const t of BACKUP_TABLES) lines.push(`${t.table}: ${Array.isArray(j[t.key]) ? j[t.key].length : 'இல்லை ⚠️'} rows`);
      lines.push(`Storage JSON files: ${Object.keys(j.storageJson || {}).length}`);
      setReport(lines);
    } catch (err: any) { setReport([]); notify('Backup file சரியில்லை: ' + errMsg(err), 'err'); }
  };

  return (
    <div style={styles.card}>
      <h4 style={{ margin: '0 0 12px 0', color: '#0f172a' }}>📁 Financial Year Closing & Backup</h4>
      <p style={{ color: '#475569', fontSize: '13px', marginBottom: '16px', lineHeight: 1.6 }}>
        GRN Bills, Fabric Stock, Cutting Batches, WIP, Ready Stock, Showrooms & Transfers, End-Bit/Damage, Trims, Tailor Ledger, மற்றும் Orders / Packing Slips / Size / Design / Cost Sheet / Busy Stock JSON கோப்புகள் — அனைத்தின் முழு JSON Backup. (பாதுகாப்புக்காக User / Password விவரங்கள் சேர்க்கப்படாது.)
        ஆண்டு முடிவில் மற்றும் பெரிய மாற்றங்களுக்கு முன் Backup எடுத்து வைக்கவும்.
      </p>
      <button type="button" onClick={handleDownloadBackup} disabled={exporting} style={styles.primaryBtn}>
        {exporting ? 'Preparing Backup...' : '⬇️ Download Full ERP JSON Backup'}
      </button>
      <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid #e2e8f0' }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a', marginBottom: 6 }}>🔎 Backup file சரிபார்க்க (எதையும் மாற்றாது)</div>
        <input type="file" accept="application/json,.json" aria-label="Backup file தேர்வு" onChange={e => { verifyFile(e.target.files?.[0]); e.target.value = ''; }} />
        {report.length > 0 && <ul style={{ fontSize: 12, color: '#334155', lineHeight: 1.7 }}>{report.map(l => <li key={l}>{l}</li>)}</ul>}
        <div style={{ fontSize: 11, color: '#64748b', marginTop: 6 }}>Restore தேவைப்பட்டால் sql/README_SQL.md-ல் உள்ள "Restore" படிகளைப் பின்பற்றவும்.</div>
      </div>
    </div>
  );
}
