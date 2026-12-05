import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { once } from '../lib/once';
import { supabase, fetchAll, errMsg } from '../lib/supabase';
import { useMasters } from '../lib/useMasters';
import { num, todayStr, fmtDate, uniqueSorted, pcs } from '../lib/helpers';
import { loadBatchNames, nameFor } from '../lib/batchNames';
import { loadIssues, updateIssues, newIssueId, holdings, adjustTrimQty, DEFAULT_ISSUE_WORKS, type IssueKind, type IssueStore, type TrimIssue } from '../lib/storeIssue';
import { logAction } from '../lib/audit';
import { isLockedDate, lockMessage } from '../lib/periodLock';
import ShareBar from '../components/ShareBar';
import { EmptyRow, SelectNew, TableWrap, notify, styles } from '../components/ui';
import { tr } from '../lib/i18n';

const KIND_LABEL: Record<IssueKind, string> = { Tailor: tr('🧵 தையல்காரர்', '🧵 Tailor'), Jobwork: tr('🏭 வெளி ஜாப்வொர்க்', '🏭 External jobwork') };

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
    } catch (e: any) { setErr(tr('இஷ்யூ பதிவுகளை ஏற்ற முடியவில்லை: ', 'Could not load issue records: ') + errMsg(e)); }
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
    if (!p) return notify(kind === 'Tailor' ? tr('தையல்காரரைத் தேர்வு செய்யவும்.', 'Select a tailor.') : tr('ஜாப்வொர்க் நபர் / நிறுவனத்தைத் தேர்வு செய்யவும்.', 'Select the jobwork person / firm.'), 'err');
    if (!w) return notify(tr('வேலையைத் தேர்வு செய்யவும் (1st Work, Kaja Button …).', 'Select the work (1st Work, Kaja Button …).'), 'err');
    if (!trim) return notify(tr('ஸ்டாக்கில் உள்ள டிரிம் / அக்சசரியைத் தேர்வு செய்யவும்.', 'Select a Trim / Accessory that is in stock.'), 'err');
    if (!(q > 0)) return notify(tr('அளவு 0-ஐ விடப் பெரிதாக இருக்க வேண்டும்.', 'Quantity must be greater than 0.'), 'err');
    if (isLockedDate(date || todayStr())) return notify(lockMessage(date || todayStr()), 'err');
    setSaving(true);
    let reduced = false, before = 0;
    try {
      before = (await adjustTrimQty(trim.id, -q, String(trim.unit || ''))).before;
      reduced = true;
      const rec: TrimIssue = { id: newIssueId(), date: date || todayStr(), kind, party: p, work: w, batch: batch.trim(), item: String(trim.item_name), unit: String(trim.unit || ''), qty: q, note: note.trim(), by: who, at: new Date().toISOString() };
      await updateIssues(s => ({
        issues: [...s.issues, rec],
        setup: { works: s.setup.works.includes(w) ? s.setup.works : [...s.setup.works, w], parties: kind === 'Jobwork' && !s.setup.parties.includes(p) ? [...s.setup.parties, p] : s.setup.parties }
      }));
      logAction(`Store Issue: ${trim.item_name} ${q} ${trim.unit} → ${KIND_LABEL[kind]} ${p} (${w}${rec.batch ? ', ' + rec.batch : ''})`);
      notify(tr(`✅ ${trim.item_name}: ${q} ${trim.unit} → ${p} (${w}). ஸ்டாக் மீதம் ${before - q}.`, `✅ ${trim.item_name}: ${q} ${trim.unit} → ${p} (${w}). Stock left ${before - q}.`));
      setQty(''); setNote(''); setItem(''); setBatch('');
      await onStockChanged(); await load();
    } catch (e2: any) {
      if (reduced) { // the log could not be saved → give the stock back so nothing is lost silently
        try { await adjustTrimQty(trim.id, q); } catch { /* ignore */ }
      }
      notify(tr('இஷ்யூவைச் சேமிக்க முடியவில்லை: ', 'Could not save the issue: ') + errMsg(e2), 'err');
    } finally { setSaving(false); }
  });

  const reverse = async (i: TrimIssue) => {
    if (!window.confirm(tr(`${i.item} ${i.qty} ${i.unit} (${i.party}, ${i.work}) இஷ்யூவை ரத்து செய்து ஸ்டாக்கில் திரும்பச் சேர்க்கவா?`, `Cancel the issue of ${i.item} ${i.qty} ${i.unit} (${i.party}, ${i.work}) and return it to stock?`))) return;
    try {
      if (isLockedDate(i.date)) throw new Error(lockMessage(i.date));
      const t = trims.find(x => String(x.item_name).trim().toLowerCase() === i.item.trim().toLowerCase());
      if (!t) throw new Error(tr('இந்தப் பொருள் இப்போது ஸ்டாக் பட்டியலில் இல்லை.', 'This item is no longer in the stock list.'));
      await adjustTrimQty(t.id, i.qty);
      try { await updateIssues(s => ({ ...s, issues: s.issues.map(x => (x.id === i.id ? { ...x, reversed: true } : x)) })); }
      catch (e3) { try { await adjustTrimQty(t.id, -i.qty); } catch { /* the message below tells the user */ } throw e3; }
      logAction(`Store Issue ரத்து: ${i.item} ${i.qty} ${i.unit} ← ${i.party}`);
      notify(tr('✅ ரத்து செய்யப்பட்டது; ஸ்டாக்கில் திரும்பச் சேர்ந்தது.', '✅ Cancelled; returned to stock.'));
      await onStockChanged(); await load();
    } catch (e: any) { notify(tr('ரத்து செய்ய முடியவில்லை: ', 'Could not cancel: ') + errMsg(e), 'err'); }
  };

  const saveSetup = async (fn: (s: IssueStore) => IssueStore, okMsg: string) => {
    try { await updateIssues(fn); notify(okMsg, 'ok'); await load(); } catch (e: any) { notify(tr('அமைப்பைச் சேமிக்க முடியவில்லை: ', 'Could not save setup: ') + errMsg(e), 'err'); }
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
    title: tr('ஸ்டோர் ரூம் — தையல்காரர் / ஜாப்வொர்க் இஷ்யூ', 'Store Room — Tailor / Jobwork Issue'), subtitle: [fKind && KIND_LABEL[fKind], fParty, fWork, fFrom && `${tr('முதல்', 'From')} ${fmtDate(fFrom)}`, fTo && `${tr('வரை', 'To')} ${fmtDate(fTo)}`].filter(Boolean).join(' • '),
    headers: [tr('தேதி', 'Date'), 'Type', tr('யாருக்கு', 'To whom'), 'Work', 'Batch', 'Trim', 'Qty', 'Unit', tr('குறிப்பு', 'Note'), tr('நிலை', 'Status')],
    rows: shown.map(i => [fmtDate(i.date), i.kind, i.party, i.work, i.batch || '-', i.item, pcs(i.qty), i.unit, i.note || '-', i.reversed ? tr('ரத்து', 'Cancel') : 'Issued']),
    footer: [tr(`மொத்தம் (ரத்து தவிர): ${totalByUnit}`, `Total (excluding cancelled): ${totalByUnit}`)]
  };
  const holdDoc = {
    title: tr('ஸ்டோர் ரூம் — யாரிடம் எந்த டிரிம்', 'Store Room — which Trim is with whom'), headers: ['Type', tr('யார்', 'Who'), 'Trim', 'Qty', 'Unit'],
    rows: hold.map(h => [h.kind, h.party, h.item, pcs(h.qty), h.unit])
  };
  const sel = { ...styles.input, minWidth: 0 } as const;

  return (
    <div style={{ ...styles.card, marginTop: '18px', borderTop: '4px solid #7c3aed' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 6 }}>
        <h4 style={{ margin: 0, color: '#0f172a' }}>{tr(`📤 தையல்காரர் / ஜாப்வொர்க்குக்கு டிரிம் இஷ்யூ`, `📤 Trim issue to Tailor / Jobwork`)}</h4>
        <button type="button" onClick={() => setShowSetup(v => !v)} style={styles.secondaryBtn}>{tr(`⚙️ வேலை / ஜாப்வொர்க் அமைப்பு`, `⚙️ Work / Jobwork Setup`)}</button>
      </div>
      <p style={{ fontSize: 12, color: '#64748b', margin: '0 0 10px 0' }}>{tr(`தையல்காரருக்கோ வெளியே ஜாப்வொர்க்குக்கோ டிரிம் கொடுத்தால் இங்கே பதிவு செய்யுங்கள் — ஸ்டாக் தானாகக் குறையும்; யார், என்ன வேலை, எந்த பேட்ச் என்பதும் பதிவாகும்.`, `Record here whenever Trim is given to a Tailor or outside Jobwork — stock reduces automatically; who, what work and which batch are also recorded.`)}</p>
      {err && <div style={{ color: '#b91c1c', fontSize: 12, marginBottom: 8 }}>{err}</div>}

      {showSetup && (
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 10, marginBottom: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
          <div>
            <b style={{ fontSize: 13 }}>{tr(`வேலை வகைகள்`, `Work types`)}</b>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '6px 0' }}>
              {works.map(w => (
                <span key={w} style={{ background: '#ede9fe', color: '#5b21b6', borderRadius: 14, padding: '3px 10px', fontSize: 12, display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  {w}
                  <button type="button" aria-label={tr(`வேலையை நீக்கு ${w}`, `Remove work ${w}`)} onClick={() => saveSetup(s => ({ ...s, setup: { ...s.setup, works: s.setup.works.filter(x => x !== w) } }), tr(`"${w}" நீக்கப்பட்டது.`, `"${w}" removed.`))} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#7c3aed', fontWeight: 'bold' }}>×</button>
                </span>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input aria-label={tr('புதிய வேலை வகை', 'New work type')} value={newWork} onChange={e => setNewWork(e.target.value)} placeholder={tr('புதிய வேலை (எ.கா. எம்ப்ராய்டரி)', 'New work (e.g. Embroidery)')} style={sel} />
              <button type="button" aria-label={tr('வேலை வகை சேர்', 'Add work type')} style={styles.primaryBtn} onClick={() => { const v = newWork.trim(); if (!v) return; saveSetup(s => ({ ...s, setup: { ...s.setup, works: s.setup.works.includes(v) ? s.setup.works : [...s.setup.works, v] } }), tr(`"${v}" சேர்க்கப்பட்டது.`, `"${v}" added.`)); setNewWork(''); }}>➕</button>
            </div>
          </div>
          <div>
            <b style={{ fontSize: 13 }}>{tr(`வெளி ஜாப்வொர்க் நபர் / நிறுவனம்`, `External jobwork person / firm`)}</b>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '6px 0' }}>
              {(store?.setup.parties || []).length === 0 && <span style={{ fontSize: 12, color: '#94a3b8' }}>{tr(`இன்னும் இல்லை`, `None yet`)}</span>}
              {(store?.setup.parties || []).map(p => (
                <span key={p} style={{ background: '#fef3c7', color: '#92400e', borderRadius: 14, padding: '3px 10px', fontSize: 12, display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  {p}
                  <button type="button" aria-label={tr(`பார்ட்டியை நீக்கு ${p}`, `Remove party ${p}`)} onClick={() => saveSetup(s => ({ ...s, setup: { ...s.setup, parties: s.setup.parties.filter(x => x !== p) } }), tr(`"${p}" நீக்கப்பட்டது.`, `"${p}" removed.`))} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#b45309', fontWeight: 'bold' }}>×</button>
                </span>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input aria-label={tr('புதிய ஜாப்வொர்க் பார்ட்டி', 'New jobwork party')} value={newParty} onChange={e => setNewParty(e.target.value)} placeholder={tr('புதிய ஜாப்வொர்க் பெயர்', 'New jobwork name')} style={sel} />
              <button type="button" aria-label={tr('ஜாப்வொர்க் பார்ட்டி சேர்', 'Add jobwork party')} style={styles.primaryBtn} onClick={() => { const v = newParty.trim(); if (!v) return; saveSetup(s => ({ ...s, setup: { ...s.setup, parties: s.setup.parties.includes(v) ? s.setup.parties : [...s.setup.parties, v] } }), tr(`"${v}" சேர்க்கப்பட்டது.`, `"${v}" added.`)); setNewParty(''); }}>➕</button>
            </div>
          </div>
        </div>
      )}

      <form onSubmit={submit} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, alignItems: 'end', marginBottom: 14 }}>
        <div>
          <label style={styles.label}>{tr(`யாருக்கு (வகை) *`, `To whom (Type) *`)}</label>
          <select aria-label={tr('இஷ்யூ வகை', 'Issue Type')} value={kind} onChange={e => { setKind(e.target.value as IssueKind); setParty(''); }} style={styles.input}>
            <option value={tr('தையல்காரர்', 'Tailor')}>{KIND_LABEL.Tailor}</option>
            <option value="Jobwork">{KIND_LABEL.Jobwork}</option>
          </select>
        </div>
        <div>
          <label style={styles.label}>{kind === 'Tailor' ? tr('தையல்காரர் *', 'Tailor *') : tr('ஜாப்வொர்க் நபர் / நிறுவனம் *', 'Jobwork person / firm *')}</label>
          <SelectNew value={party} onChange={setParty} options={partyOptions} placeholder={kind === 'Tailor' ? tr('-- தையல்காரர் --', '-- Tailor --') : tr('-- ஜாப்வொர்க் --', '-- Jobwork --')} newLabel={kind === 'Tailor' ? tr('+ புதிய தையல்காரர்', '+ New Tailor') : tr('+ புதிய ஜாப்வொர்க்', '+ New Jobwork')} />
        </div>
        <div>
          <label style={styles.label}>{tr(`வேலை *`, `Work *`)}</label>
          <SelectNew value={work} onChange={setWork} options={works} placeholder={tr('-- வேலை --', '-- Work --')} newLabel={tr('+ புதிய வேலை', '+ New Work')} />
        </div>
        <div>
          <label style={styles.label}>{tr(`பேட்ச் (விருப்பம்)`, `Batch (optional)`)}</label>
          <select aria-label={tr('இஷ்யூ பேட்ச்', 'Issue Batch')} value={batch} onChange={e => setBatch(e.target.value)} style={styles.input}>
            <option value="">{tr(`-- பேட்ச் இல்லை --`, `-- No batch --`)}</option>
            {batches.map(b => <option key={b.id} value={b.batch_code}>{batchLabel(b)}</option>)}
          </select>
        </div>
        <div>
          <label style={styles.label}>{tr(`டிரிம் / அக்சசரி *`, `Trim / Accessory *`)}</label>
          <select aria-label={tr('இஷ்யூ டிரிம்', 'Issue Trim')} value={item} onChange={e => setItem(e.target.value)} style={styles.input}>
            <option value="">{tr(`-- டிரிம் --`, `-- Trim --`)}</option>
            {trims.map(t => <option key={t.id} value={t.item_name}>{t.item_name} ({num(t.qty)} {t.unit})</option>)}
          </select>
        </div>
        <div>
          <label style={styles.label}>Quantity *{trim ? tr(` (இருப்பு ${num(trim.qty)} ${trim.unit})`, ` (stock ${num(trim.qty)} ${trim.unit})`) : ''}</label>
          <input aria-label={tr('இஷ்யூ அளவு', 'Issue Quantity')} type="number" min="0" step="any" value={qty} onChange={e => setQty(e.target.value)} style={styles.input} placeholder={tr('இஷ்யூ எண்ணிக்கை', 'Issue Qty')} />
        </div>
        <div>
          <label style={styles.label}>{tr(`தேதி`, `Date`)}</label>
          <input type="date" value={date} onChange={e => setDate(e.target.value)} style={styles.input} />
        </div>
        <div>
          <label style={styles.label}>{tr(`குறிப்பு`, `Note`)}</label>
          <input aria-label={tr('இஷ்யூ குறிப்பு', 'Issue Note')} value={note} onChange={e => setNote(e.target.value)} style={styles.input} placeholder={tr('விருப்பம்', 'Optional')} />
        </div>
        <button type="submit" disabled={saving} style={{ ...styles.primaryBtn, background: '#7c3aed' }}>{saving ? tr('சேமிக்கிறது...', 'Saving...') : tr('📤 இஷ்யூ', '📤 Issue')}</button>
      </form>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8, marginBottom: 10, alignItems: 'end' }}>
        <div><label style={styles.label}>{tr(`வகை`, `Type`)}</label><select aria-label={tr('இஷ்யூ வகை வடிகட்டி', 'Filter Issue Type')} value={fKind} onChange={e => setFKind(e.target.value as any)} style={styles.input}><option value="">{tr(`எல்லாம்`, `All`)}</option><option value={tr('தையல்காரர்', 'Tailor')}>{KIND_LABEL.Tailor}</option><option value="Jobwork">{KIND_LABEL.Jobwork}</option></select></div>
        <div><label style={styles.label}>{tr(`யார்`, `Who`)}</label><select aria-label={tr('இஷ்யூ பார்ட்டி வடிகட்டி', 'Filter Issue Party')} value={fParty} onChange={e => setFParty(e.target.value)} style={styles.input}><option value="">{tr(`எல்லோரும்`, `Everyone`)}</option>{allParties.map(p => <option key={p}>{p}</option>)}</select></div>
        <div><label style={styles.label}>{tr(`வேலை`, `Work`)}</label><select aria-label={tr('இஷ்யூ வேலை வடிகட்டி', 'Filter Issue Work')} value={fWork} onChange={e => setFWork(e.target.value)} style={styles.input}><option value="">{tr(`எல்லாம்`, `All`)}</option>{allWorks.map(w => <option key={w}>{w}</option>)}</select></div>
        <div><label style={styles.label}>{tr(`டிரிம்`, `Trim`)}</label><select aria-label={tr('இஷ்யூ டிரிம் வடிகட்டி', 'Filter Issue Trim')} value={fItem} onChange={e => setFItem(e.target.value)} style={styles.input}><option value="">{tr(`எல்லாம்`, `All`)}</option>{allItems.map(p => <option key={p}>{p}</option>)}</select></div>
        <div><label style={styles.label}>{tr(`எங்கிருந்து`, `From`)}</label><input type="date" aria-label={tr('இஷ்யூ முதல் வடிகட்டி', 'Filter Issue From')} value={fFrom} onChange={e => setFFrom(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>To</label><input type="date" aria-label={tr('இஷ்யூ வரை வடிகட்டி', 'Filter Issue To')} value={fTo} onChange={e => setFTo(e.target.value)} style={styles.input} /></div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '4px 0 6px' }}>
        <b style={{ fontSize: 13 }}>{tr(`📋 இஷ்யூ பதிவுகள் (${live.length}) • மொத்தம்: ${totalByUnit}`, `📋 Issue records (${live.length}) • Total: ${totalByUnit}`)}</b>
        <ShareBar doc={logDoc} />
      </div>
      <TableWrap minWidth={900}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('தேதி', 'Date'), 'Type', tr('யாருக்கு', 'To whom'), 'Work', 'Batch', 'Trim', 'Qty', tr('குறிப்பு', 'Note'), tr('நிலை', 'Status'), ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>
          {shown.length === 0 ? <EmptyRow cols={10} text={tr('இஷ்யூ பதிவுகள் இல்லை.', 'No issue records.')} /> : shown.slice(0, 300).map(i => (
            <tr key={i.id} style={{ borderBottom: '1px solid #e2e8f0', opacity: i.reversed ? 0.5 : 1, textDecoration: i.reversed ? 'line-through' : 'none' }}>
              <td style={styles.td}>{fmtDate(i.date)}</td><td style={styles.td}>{KIND_LABEL[i.kind]}</td><td style={styles.td}><b>{i.party}</b></td><td style={styles.td}>{i.work}</td>
              <td style={styles.td}>{i.batch || '-'}</td><td style={styles.td}>{i.item}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{pcs(i.qty)} {i.unit}</td>
              <td style={styles.td}>{i.note || '-'}</td><td style={styles.td}>{i.reversed ? tr('↩️ ரத்து', '↩️ Cancel') : tr('📤 இஷ்யூ ஆனது', '📤 Issued')}</td>
              <td style={styles.td}>{!i.reversed && <button type="button" aria-label={tr(`இஷ்யூவை ரத்து செய் ${i.item} ${i.party}`, `Reverse issue ${i.item} ${i.party}`)} onClick={() => reverse(i)} style={{ ...styles.secondaryBtn, padding: '4px 8px', fontSize: 12 }}>{tr(`↩️ ரத்து`, `↩️ Cancel`)}</button>}</td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
      {shown.length > 300 && <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>{tr(`முதல் 300 பதிவுகள் மட்டும் — வடிகட்டி பயன்படுத்தவும்.`, `First 300 records only — use the filter.`)}</div>}

      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '16px 0 6px' }}>
        <b style={{ fontSize: 13 }}>{tr(`👥 யாரிடம் எந்த டிரிம் (மொத்தம்)`, `👥 Which Trim is with whom (total)`)}</b>
        <ShareBar doc={holdDoc} />
      </div>
      <TableWrap minWidth={520}>
        <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Type', tr('யார்', 'Who'), 'Trim', tr('மொத்தம் கொடுத்தது', 'Total given')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>
          {hold.length === 0 ? <EmptyRow cols={4} text={tr('இன்னும் எதுவும் கொடுக்கப்படவில்லை.', 'Nothing has been given yet.')} /> : hold.map((h, k) => (
            <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}>
              <td style={styles.td}>{KIND_LABEL[h.kind]}</td><td style={styles.td}><b>{h.party}</b></td><td style={styles.td}>{h.item}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{pcs(h.qty)} {h.unit}</td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </div>
  );
}
