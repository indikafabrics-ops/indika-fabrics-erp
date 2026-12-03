import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { once } from '../lib/once';
import { supabase, fetchAll, errMsg } from '../lib/supabase';
import { useMasters } from '../lib/useMasters';
import { num, todayStr, fmtDate, uniqueSorted, pcs } from '../lib/helpers';
import { loadBatchNames, nameFor } from '../lib/batchNames';
import { loadIssues, updateIssues, newIssueId, holdings, DEFAULT_ISSUE_WORKS, type IssueKind, type IssueStore, type TrimIssue } from '../lib/storeIssue';
import { logAction } from '../lib/audit';
import ShareBar from '../components/ShareBar';
import { EmptyRow, SelectNew, TableWrap, notify, styles } from '../components/ui';

const KIND_LABEL: Record<IssueKind, string> = { Tailor: '🧵 Tailor', Jobwork: '🏭 வெளி Jobwork' };

/**
 * Store Room → Tailor / outside Jobwork.
 * Trim stock is reduced exactly like "OUT" above, but the entry also remembers WHO took it, for WHICH work and batch.
 * Work types (1st Work, 2nd Work, Full Work, Kaja Button, Ironing, Extra …) and the outside parties are kept in ⚙️ Setup.
 */
export default function TrimIssuePanel({ trims, user, onStockChanged }: { trims: any[]; user?: any; onStockChanged: () => void | Promise<void> }) {
  const masters = useMasters();
  const [store, setStore] = useState<IssueStore | null>(null);
  const [batches, setBatches] = useState<any[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');

  const [kind, setKind] = useState<IssueKind>('Tailor');
  const [party, setParty] = useState('');
  const [work, setWork] = useState('');
  const [batch, setBatch] = useState('');
  const [item, setItem] = useState('');
  const [qty, setQty] = useState('');
  const [date, setDate] = useState(todayStr());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const [newWork, setNewWork] = useState('');
  const [newParty, setNewParty] = useState('');

  const [fKind, setFKind] = useState<'' | IssueKind>('');
  const [fParty, setFParty] = useState('');
  const [fWork, setFWork] = useState('');
  const [fItem, setFItem] = useState('');
  const [fFrom, setFFrom] = useState('');
  const [fTo, setFTo] = useState('');

  const who = String(user?.full_name || user?.username || 'staff');

  const load = useCallback(async () => {
    try {
      const [s, wip, nm] = await Promise.all([loadIssues(), fetchAll('pommys_production_wip', 'id,batch_code,model_name').catch(() => [] as any[]), loadBatchNames().catch(() => ({} as Record<string, string>))]);
      setStore(s); setBatches(wip); setNames(nm); setErr('');
    } catch (e: any) { setErr('Issue பதிவுகள் load தோல்வி: ' + errMsg(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const works = store?.setup.works || DEFAULT_ISSUE_WORKS;
  const issues = store?.issues || [];
  const partyOptions = useMemo(() => {
    if (kind === 'Tailor') return masters.tailors;
    return uniqueSorted([...(store?.setup.parties || []), ...issues.filter(i => i.kind === 'Jobwork').map(i => i.party)]);
  }, [kind, masters.tailors, store, issues]);

  const trim = trims.find(t => String(t.item_name).trim().toLowerCase() === item.trim().toLowerCase());
  const batchLabel = (b: any) => `${b.batch_code}${nameFor(names, b.batch_code) ? ` (${nameFor(names, b.batch_code)})` : ''}${b.model_name ? ` | ${b.model_name}` : ''}`;

  const submit = once('TrimIssuePanel.tsx:submit:65', async (e: FormEvent) => {
    e.preventDefault();
    const p = party.trim(), w = work.trim(), q = num(qty);
    if (!p) return notify(kind === 'Tailor' ? 'Tailor தேர்வு செய்யவும்.' : 'Jobwork நபர் / நிறுவனம் தேர்வு செய்யவும்.', 'err');
    if (!w) return notify('Work தேர்வு செய்யவும் (1st Work, Kaja Button …).', 'err');
    if (!trim) return notify('Stock-ல் உள்ள Trim / Accessory-ஐத் தேர்வு செய்யவும்.', 'err');
    if (!(q > 0)) return notify('Quantity 0-ஐ விடப் பெரிதாக இருக்க வேண்டும்.', 'err');
    setSaving(true);
    let reduced = false, before = 0;
    try {
      const { data: cur, error: ce } = await supabase.from('pommys_store_trims').select('qty').eq('id', trim.id).limit(1);
      if (ce || !cur || !cur[0]) throw ce || new Error('Item கிடைக்கவில்லை');
      before = num(cur[0].qty);
      if (q > before) throw new Error(`Stock-ல் ${before} ${trim.unit} மட்டுமே உள்ளது.`);
      const { error: ue } = await supabase.from('pommys_store_trims').update({ qty: before - q }).eq('id', trim.id);
      if (ue) throw ue;
      reduced = true;
      const rec: TrimIssue = { id: newIssueId(), date: date || todayStr(), kind, party: p, work: w, batch: batch.trim(), item: String(trim.item_name), unit: String(trim.unit || ''), qty: q, note: note.trim(), by: who, at: new Date().toISOString() };
      await updateIssues(s => ({
        issues: [...s.issues, rec],
        setup: { works: s.setup.works.includes(w) ? s.setup.works : [...s.setup.works, w], parties: kind === 'Jobwork' && !s.setup.parties.includes(p) ? [...s.setup.parties, p] : s.setup.parties }
      }));
      logAction(`Store Issue: ${trim.item_name} ${q} ${trim.unit} → ${KIND_LABEL[kind]} ${p} (${w}${rec.batch ? ', ' + rec.batch : ''})`);
      notify(`✅ ${trim.item_name}: ${q} ${trim.unit} → ${p} (${w}). Stock மீதம் ${before - q}.`);
      setQty(''); setNote(''); setItem(''); setBatch('');
      await onStockChanged(); await load();
    } catch (e2: any) {
      if (reduced) { // the log could not be saved → give the stock back so nothing is lost silently
        try { await supabase.from('pommys_store_trims').update({ qty: before }).eq('id', trim.id); } catch { /* ignore */ }
      }
      notify('Issue சேமிக்க முடியவில்லை: ' + errMsg(e2), 'err');
    } finally { setSaving(false); }
  });

  const reverse = async (i: TrimIssue) => {
    if (!window.confirm(`${i.item} ${i.qty} ${i.unit} (${i.party}, ${i.work}) Issue-ஐ ரத்து செய்து Stock-ல் திரும்பச் சேர்க்கவா?`)) return;
    try {
      const t = trims.find(x => String(x.item_name).trim().toLowerCase() === i.item.trim().toLowerCase());
      if (!t) throw new Error('இந்த Item இப்போது Stock பட்டியலில் இல்லை.');
      const { data: cur, error: ce } = await supabase.from('pommys_store_trims').select('qty').eq('id', t.id).limit(1);
      if (ce || !cur || !cur[0]) throw ce || new Error('Item கிடைக்கவில்லை');
      const { error: ue } = await supabase.from('pommys_store_trims').update({ qty: num(cur[0].qty) + i.qty }).eq('id', t.id);
      if (ue) throw ue;
      try { await updateIssues(s => ({ ...s, issues: s.issues.map(x => (x.id === i.id ? { ...x, reversed: true } : x)) })); }
      catch (e3) { await supabase.from('pommys_store_trims').update({ qty: num(cur[0].qty) }).eq('id', t.id); throw e3; }
      logAction(`Store Issue ரத்து: ${i.item} ${i.qty} ${i.unit} ← ${i.party}`);
      notify('✅ ரத்து செய்யப்பட்டது; Stock-ல் திரும்பச் சேர்ந்தது.');
      await onStockChanged(); await load();
    } catch (e: any) { notify('ரத்து செய்ய முடியவில்லை: ' + errMsg(e), 'err'); }
  };

  const saveSetup = async (fn: (s: IssueStore) => IssueStore, okMsg: string) => {
    try { await updateIssues(fn); notify(okMsg, 'ok'); await load(); } catch (e: any) { notify('Setup சேமிக்க முடியவில்லை: ' + errMsg(e), 'err'); }
  };

  const shown = issues.filter(i =>
    (!fKind || i.kind === fKind) && (!fParty || i.party === fParty) && (!fWork || i.work === fWork) && (!fItem || i.item === fItem) &&
    (!fFrom || i.date >= fFrom) && (!fTo || i.date <= fTo)
  ).sort((a, b) => (b.date + b.at).localeCompare(a.date + a.at));
  const live = shown.filter(i => !i.reversed);
  const hold = holdings(shown);
  const allParties = uniqueSorted(issues.map(i => i.party));
  const allItems = uniqueSorted(issues.map(i => i.item));
  const allWorks = uniqueSorted([...works, ...issues.map(i => i.work)]);
  const totalByUnit = (() => { const m = new Map<string, number>(); live.forEach(i => m.set(i.unit, (m.get(i.unit) || 0) + i.qty)); return Array.from(m.entries()).map(([u, q]) => `${pcs(q)} ${u}`).join(' • ') || '0'; })();

  const logDoc = {
    title: 'Store Room — Tailor / Jobwork Issue', subtitle: [fKind && KIND_LABEL[fKind], fParty, fWork, fFrom && `From ${fmtDate(fFrom)}`, fTo && `To ${fmtDate(fTo)}`].filter(Boolean).join(' • '),
    headers: ['தேதி', 'Type', 'யாருக்கு', 'Work', 'Batch', 'Trim', 'Qty', 'Unit', 'குறிப்பு', 'நிலை'],
    rows: shown.map(i => [fmtDate(i.date), i.kind, i.party, i.work, i.batch || '-', i.item, pcs(i.qty), i.unit, i.note || '-', i.reversed ? 'ரத்து' : 'Issued']),
    footer: [`மொத்தம் (ரத்து தவிர): ${totalByUnit}`]
  };
  const holdDoc = {
    title: 'Store Room — யாரிடம் எந்த Trim', headers: ['Type', 'யார்', 'Trim', 'Qty', 'Unit'],
    rows: hold.map(h => [h.kind, h.party, h.item, pcs(h.qty), h.unit])
  };
  const sel = { ...styles.input, minWidth: 0 } as const;

  return (
    <div style={{ ...styles.card, marginTop: '18px', borderTop: '4px solid #7c3aed' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 6 }}>
        <h4 style={{ margin: 0, color: '#0f172a' }}>📤 Tailor / Jobwork-க்கு Trim Issue</h4>
        <button type="button" onClick={() => setShowSetup(v => !v)} style={styles.secondaryBtn}>⚙️ Work / Jobwork Setup</button>
      </div>
      <p style={{ fontSize: 12, color: '#64748b', margin: '0 0 10px 0' }}>Tailor-க்கோ வெளியே Jobwork-க்கோ Trim கொடுத்தால் இங்கே பதிவு செய்யுங்கள் — Stock தானாகக் குறையும்; யார், என்ன Work, எந்த Batch என்பதும் பதிவாகும்.</p>
      {err && <div style={{ color: '#b91c1c', fontSize: 12, marginBottom: 8 }}>{err}</div>}

      {showSetup && (
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 10, marginBottom: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
          <div>
            <b style={{ fontSize: 13 }}>Work வகைகள்</b>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '6px 0' }}>
              {works.map(w => (
                <span key={w} style={{ background: '#ede9fe', color: '#5b21b6', borderRadius: 14, padding: '3px 10px', fontSize: 12, display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  {w}
                  <button type="button" aria-label={`Remove work ${w}`} onClick={() => saveSetup(s => ({ ...s, setup: { ...s.setup, works: s.setup.works.filter(x => x !== w) } }), `"${w}" நீக்கப்பட்டது.`)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#7c3aed', fontWeight: 'bold' }}>×</button>
                </span>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input aria-label="New work type" value={newWork} onChange={e => setNewWork(e.target.value)} placeholder="புதிய Work (எ.கா. Embroidery)" style={sel} />
              <button type="button" aria-label="Add work type" style={styles.primaryBtn} onClick={() => { const v = newWork.trim(); if (!v) return; saveSetup(s => ({ ...s, setup: { ...s.setup, works: s.setup.works.includes(v) ? s.setup.works : [...s.setup.works, v] } }), `"${v}" சேர்க்கப்பட்டது.`); setNewWork(''); }}>➕</button>
            </div>
          </div>
          <div>
            <b style={{ fontSize: 13 }}>வெளி Jobwork நபர் / நிறுவனம்</b>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '6px 0' }}>
              {(store?.setup.parties || []).length === 0 && <span style={{ fontSize: 12, color: '#94a3b8' }}>இன்னும் இல்லை</span>}
              {(store?.setup.parties || []).map(p => (
                <span key={p} style={{ background: '#fef3c7', color: '#92400e', borderRadius: 14, padding: '3px 10px', fontSize: 12, display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  {p}
                  <button type="button" aria-label={`Remove party ${p}`} onClick={() => saveSetup(s => ({ ...s, setup: { ...s.setup, parties: s.setup.parties.filter(x => x !== p) } }), `"${p}" நீக்கப்பட்டது.`)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#b45309', fontWeight: 'bold' }}>×</button>
                </span>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input aria-label="New jobwork party" value={newParty} onChange={e => setNewParty(e.target.value)} placeholder="புதிய Jobwork பெயர்" style={sel} />
              <button type="button" aria-label="Add jobwork party" style={styles.primaryBtn} onClick={() => { const v = newParty.trim(); if (!v) return; saveSetup(s => ({ ...s, setup: { ...s.setup, parties: s.setup.parties.includes(v) ? s.setup.parties : [...s.setup.parties, v] } }), `"${v}" சேர்க்கப்பட்டது.`); setNewParty(''); }}>➕</button>
            </div>
          </div>
        </div>
      )}

      <form onSubmit={submit} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, alignItems: 'end', marginBottom: 14 }}>
        <div>
          <label style={styles.label}>யாருக்கு (Type) *</label>
          <select aria-label="Issue Type" value={kind} onChange={e => { setKind(e.target.value as IssueKind); setParty(''); }} style={styles.input}>
            <option value="Tailor">{KIND_LABEL.Tailor}</option>
            <option value="Jobwork">{KIND_LABEL.Jobwork}</option>
          </select>
        </div>
        <div>
          <label style={styles.label}>{kind === 'Tailor' ? 'Tailor *' : 'Jobwork நபர் / நிறுவனம் *'}</label>
          <SelectNew value={party} onChange={setParty} options={partyOptions} placeholder={kind === 'Tailor' ? '-- Tailor --' : '-- Jobwork --'} newLabel={kind === 'Tailor' ? '+ New Tailor' : '+ New Jobwork'} />
        </div>
        <div>
          <label style={styles.label}>Work *</label>
          <SelectNew value={work} onChange={setWork} options={works} placeholder="-- Work --" newLabel="+ New Work" />
        </div>
        <div>
          <label style={styles.label}>Batch (விருப்பம்)</label>
          <select aria-label="Issue Batch" value={batch} onChange={e => setBatch(e.target.value)} style={styles.input}>
            <option value="">-- Batch இல்லை --</option>
            {batches.map(b => <option key={b.id} value={b.batch_code}>{batchLabel(b)}</option>)}
          </select>
        </div>
        <div>
          <label style={styles.label}>Trim / Accessory *</label>
          <select aria-label="Issue Trim" value={item} onChange={e => setItem(e.target.value)} style={styles.input}>
            <option value="">-- Trim --</option>
            {trims.map(t => <option key={t.id} value={t.item_name}>{t.item_name} ({num(t.qty)} {t.unit})</option>)}
          </select>
        </div>
        <div>
          <label style={styles.label}>Quantity *{trim ? ` (இருப்பு ${num(trim.qty)} ${trim.unit})` : ''}</label>
          <input aria-label="Issue Quantity" type="number" min="0" step="any" value={qty} onChange={e => setQty(e.target.value)} style={styles.input} placeholder="Issue Qty" />
        </div>
        <div>
          <label style={styles.label}>Date</label>
          <input type="date" value={date} onChange={e => setDate(e.target.value)} style={styles.input} />
        </div>
        <div>
          <label style={styles.label}>குறிப்பு</label>
          <input aria-label="Issue Note" value={note} onChange={e => setNote(e.target.value)} style={styles.input} placeholder="விருப்பம்" />
        </div>
        <button type="submit" disabled={saving} style={{ ...styles.primaryBtn, background: '#7c3aed' }}>{saving ? 'Saving...' : '📤 Issue'}</button>
      </form>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8, marginBottom: 10, alignItems: 'end' }}>
        <div><label style={styles.label}>Type</label><select aria-label="Filter Issue Type" value={fKind} onChange={e => setFKind(e.target.value as any)} style={styles.input}><option value="">எல்லாம்</option><option value="Tailor">{KIND_LABEL.Tailor}</option><option value="Jobwork">{KIND_LABEL.Jobwork}</option></select></div>
        <div><label style={styles.label}>யார்</label><select aria-label="Filter Issue Party" value={fParty} onChange={e => setFParty(e.target.value)} style={styles.input}><option value="">எல்லோரும்</option>{allParties.map(p => <option key={p}>{p}</option>)}</select></div>
        <div><label style={styles.label}>Work</label><select aria-label="Filter Issue Work" value={fWork} onChange={e => setFWork(e.target.value)} style={styles.input}><option value="">எல்லாம்</option>{allWorks.map(w => <option key={w}>{w}</option>)}</select></div>
        <div><label style={styles.label}>Trim</label><select aria-label="Filter Issue Trim" value={fItem} onChange={e => setFItem(e.target.value)} style={styles.input}><option value="">எல்லாம்</option>{allItems.map(p => <option key={p}>{p}</option>)}</select></div>
        <div><label style={styles.label}>From</label><input type="date" aria-label="Filter Issue From" value={fFrom} onChange={e => setFFrom(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>To</label><input type="date" aria-label="Filter Issue To" value={fTo} onChange={e => setFTo(e.target.value)} style={styles.input} /></div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '4px 0 6px' }}>
        <b style={{ fontSize: 13 }}>📋 Issue பதிவுகள் ({live.length}) • மொத்தம்: {totalByUnit}</b>
        <ShareBar doc={logDoc} />
      </div>
      <TableWrap minWidth={900}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['தேதி', 'Type', 'யாருக்கு', 'Work', 'Batch', 'Trim', 'Qty', 'குறிப்பு', 'நிலை', ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>
          {shown.length === 0 ? <EmptyRow cols={10} text="Issue பதிவுகள் இல்லை." /> : shown.slice(0, 300).map(i => (
            <tr key={i.id} style={{ borderBottom: '1px solid #e2e8f0', opacity: i.reversed ? 0.5 : 1, textDecoration: i.reversed ? 'line-through' : 'none' }}>
              <td style={styles.td}>{fmtDate(i.date)}</td><td style={styles.td}>{KIND_LABEL[i.kind]}</td><td style={styles.td}><b>{i.party}</b></td><td style={styles.td}>{i.work}</td>
              <td style={styles.td}>{i.batch || '-'}</td><td style={styles.td}>{i.item}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{pcs(i.qty)} {i.unit}</td>
              <td style={styles.td}>{i.note || '-'}</td><td style={styles.td}>{i.reversed ? '↩️ ரத்து' : '📤 Issued'}</td>
              <td style={styles.td}>{!i.reversed && <button type="button" aria-label={`Reverse issue ${i.item} ${i.party}`} onClick={() => reverse(i)} style={{ ...styles.secondaryBtn, padding: '4px 8px', fontSize: 12 }}>↩️ ரத்து</button>}</td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
      {shown.length > 300 && <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>முதல் 300 பதிவுகள் மட்டும் — Filter பயன்படுத்தவும்.</div>}

      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '16px 0 6px' }}>
        <b style={{ fontSize: 13 }}>👥 யாரிடம் எந்த Trim (மொத்தம்)</b>
        <ShareBar doc={holdDoc} />
      </div>
      <TableWrap minWidth={520}>
        <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Type', 'யார்', 'Trim', 'மொத்தம் கொடுத்தது'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>
          {hold.length === 0 ? <EmptyRow cols={4} text="இன்னும் எதுவும் கொடுக்கப்படவில்லை." /> : hold.map((h, k) => (
            <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}>
              <td style={styles.td}>{KIND_LABEL[h.kind]}</td><td style={styles.td}><b>{h.party}</b></td><td style={styles.td}>{h.item}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{pcs(h.qty)} {h.unit}</td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </div>
  );
}
