import { useCallback, useEffect, useMemo, useState } from 'react';
import { errMsg } from '../lib/supabase';
import { todayStr, money, r2, fmtDate } from '../lib/helpers';
import { loadStockValue, type StockValRow } from '../lib/stockValue';
import { loadNet, saveDraft, saveSnap, deleteSnap, compute, emptySheet, sumE, type Sheet, type Entry, type Snap } from '../lib/netWorth';
import { logAction } from '../lib/audit';
import ShareBar from '../components/ShareBar';
import { ErrorBanner, Loading, TableWrap, notify, styles } from '../components/ui';
import { tr } from '../lib/i18n';

const SUGG: Record<string, string[]> = {
  otherA: [tr('ஜிஎஸ்டி இன்புட் (வரவு)', 'GST Input (credit)'), 'Supplier Advance', 'Deposits / Rent Advance', tr('காசோலை வரவேண்டியது', 'Cheques to receive'), 'Employee Advance'],
  otherL: ['GST Payable', 'Salary Payable', tr('தையல்காரர் பாக்கி', 'Tailor dues'), 'Expenses Payable', tr('காசோலை கொடுக்க வேண்டியது', 'Cheques to give')],
  bank: ['Bank A/c 1', 'Bank A/c 2', 'OD / CC Account'],
  fixed: ['Machinery', 'Furniture & Fittings', 'Vehicle', 'Building / Shop', 'Computer']
};

/** Admin only: S.D, S.C, Fixed Assets, Loans, Bank, Cash + live Stock value = Net result. Entries can be tried ("what-if") and saved as dated snapshots. */
export default function NetPositionModule() {
  const [sheet, setSheet] = useState<Sheet>(emptySheet());
  const [snaps, setSnaps] = useState<Snap[]>([]);
  const [stock, setStock] = useState<StockValRow[] | null>(null);
  const [error, setError] = useState('');
  const [date, setDate] = useState(todayStr());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const n = await loadNet(); setSheet(n.draft); setSnaps(n.snaps); setDirty(false);
      setStock(await loadStockValue());
    } catch (e: any) { setError(tr('ஏற்ற முடியவில்லை: ', 'Load failed: ') + errMsg(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const stockTotal = r2((stock || []).reduce((a, r) => a + r.cost, 0));
  const stockMissing = (stock || []).reduce((a, r) => a + r.noCost, 0);
  const t = useMemo(() => compute(sheet, stockTotal), [sheet, stockTotal]);
  const prev = snaps[0];

  const setList = (k: 'sd' | 'sc' | 'fixed' | 'loans' | 'bank' | 'otherA' | 'otherL', list: Entry[]) => { setSheet(s => ({ ...s, [k]: list })); setDirty(true); };

  const saveD = async () => { setBusy(true); try { await saveDraft(sheet); setDirty(false); notify(tr('✅ சேமிக்கப்பட்டது (வரைவு).', '✅ Saved (Draft).'), 'ok'); } catch (e: any) { notify(errMsg(e), 'err'); } finally { setBusy(false); } };
  const saveS = async () => {
    setBusy(true);
    try {
      const id = `${date}-${Date.now()}`;
      const s: Snap = { id, date, note: note.trim(), ts: new Date().toISOString(), sheet, stock: (stock || []).map(r => ({ label: r.label, cost: Math.round(r.cost) })), totals: t };
      await saveSnap(s, sheet); logAction(`Net Position Snapshot ${date}: Net ₹${money(t.net)}`);
      notify(tr('✅ ஸ்னாப்ஷாட் சேமிக்கப்பட்டது.', '✅ Snapshot saved.'), 'ok'); setNote(''); setDirty(false); setSnaps((await loadNet()).snaps);
    } catch (e: any) { notify(errMsg(e), 'err'); } finally { setBusy(false); }
  };
  const del = async (id: string) => { const sn = snaps.find((x: any) => x.id === id) as any; if (!window.confirm(tr(`இந்த ஸ்னாப்ஷாட்டை நீக்கவா?${sn?.date ? tr(`

தேதி: ${sn.date}`, `

Date: ${sn.date}`) : ''}

• இது சேமித்து வைத்த ஒரு அறிக்கை நகல் மட்டுமே; ஸ்டாக் / கணக்குப் பதிவுகள் பாதிக்கப்படாது.
• நீக்கினால் இந்த ஸ்னாப்ஷாட்டை மீண்டும் பெற முடியாது (ரீசைக்கிள் பின்னில் சேராது).`, `Delete this snapshot?${sn?.date ? tr(`

தேதி: ${sn.date}`, `

Date: ${sn.date}`) : ''}

• It is only a saved copy of a report; stock / account records are not affected.
• Once deleted this snapshot cannot be recovered (it does not go to the Recycle Bin).`))) return; try { await deleteSnap(id); setSnaps((await loadNet()).snaps); } catch (e: any) { notify(errMsg(e), 'err'); } };

  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!stock) return <Loading />;

  const list = (k: 'sd' | 'sc' | 'fixed' | 'loans' | 'bank' | 'otherA' | 'otherL', title: string, nameLabel: string, color: string) => (
    <div style={{ ...styles.card, borderTop: `4px solid ${color}` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}><b>{title}</b><b style={{ color }}>₹{money(sumE(sheet[k]))}</b></div>
      {sheet[k].map((e, i) => (
        <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 4 }}>
          <input aria-label={tr(`${title} பெயர் ${i + 1}`, `${title} name ${i + 1}`)} list={`nl-${k}`} placeholder={nameLabel} value={e.name} onChange={ev => setList(k, sheet[k].map((x, j) => (j === i ? { ...x, name: ev.target.value } : x)))} style={{ ...styles.tblInput, flex: 1 }} />
          <input aria-label={tr(`${title} தொகை ${i + 1}`, `${title} amount ${i + 1}`)} type="number" placeholder="₹" value={e.amount} onChange={ev => setList(k, sheet[k].map((x, j) => (j === i ? { ...x, amount: ev.target.value } : x)))} style={{ ...styles.tblInput, width: 120 }} />
          <button type="button" onClick={() => setList(k, sheet[k].filter((_, j) => j !== i))} style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer' }}>✕</button>
        </div>
      ))}
      <datalist id={`nl-${k}`}>{(SUGG[k] || []).map(o => <option key={o} value={o} />)}</datalist>
      <button type="button" onClick={() => setList(k, [...sheet[k], { name: '', amount: '' }])} style={{ ...styles.secondaryBtn, fontSize: 12, padding: '4px 10px' }}>{tr(`+ சேர்`, `+ Add`)}</button>
    </div>
  );

  const rowsDoc = [
    ['Stock (ERP + Busy)', Math.round(t.stock)], ['Sundry Debtors (S.D)', Math.round(t.sd)], ['Fixed Assets', Math.round(t.fixed)], ['Bank', Math.round(t.bank)], ['Cash', Math.round(t.cash)], ['Other Assets', Math.round(t.otherA)], [tr('மொத்த சொத்து', 'Total assets'), Math.round(t.assets)],
    ['Sundry Creditors (S.C)', Math.round(t.sc)], ['Loans', Math.round(t.loans)], ['Other Liabilities', Math.round(t.otherL)], [tr('மொத்த கடன் / பாக்கி', 'Total liabilities / dues'), Math.round(t.liab)], [tr('நிகர மதிப்பு', 'Net worth'), Math.round(t.net)], ['Working Capital', Math.round(t.working)]
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ ...styles.card, borderLeft: '5px solid #0f172a' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <h3 style={{ margin: 0 }}>{tr(`💰 நெட் பொசிஷன் (அட்மின் மட்டும்)`, `💰 Net Position (Admin only)`)}</h3>
          <ShareBar doc={{ title: 'Net Position', subtitle: `As on ${date}`, headers: [tr('விவரம்', 'Details'), '₹'], rows: rowsDoc, footer: [tr(`நிகர மதிப்பு ₹${money(t.net)}`, `Net worth ₹${money(t.net)}`)] }} />
        </div>
        <p style={{ fontSize: 12, color: '#64748b', margin: '4px 0 10px' }}>{tr(`ஸ்டாக் மதிப்பு இஆர்பி + பிசியிலிருந்து தானாக வரும். மற்றவற்றை நீங்கள் உள்ளிடுங்கள் — "சேமி" செய்யாமல் எண்களை மாற்றிப் பார்க்கலாம் (முடிவு உடனே மாறும்).`, `Stock value comes automatically from ERP + Busy. Enter the rest yourself — you can try different numbers without pressing "Save" (the result updates instantly).`)}</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
          <div style={{ background: '#ecfdf5', borderRadius: 8, padding: 10 }}><div style={{ fontSize: 12, color: '#047857' }}>{tr(`மொத்த சொத்து`, `Total assets`)}</div><b style={{ fontSize: 20 }}>₹{money(t.assets)}</b></div>
          <div style={{ background: '#fef2f2', borderRadius: 8, padding: 10 }}><div style={{ fontSize: 12, color: '#b91c1c' }}>{tr(`மொத்த கடன் / பாக்கி`, `Total liabilities / dues`)}</div><b style={{ fontSize: 20 }}>₹{money(t.liab)}</b></div>
          <div style={{ background: t.net >= 0 ? '#eff6ff' : '#fff7ed', borderRadius: 8, padding: 10 }}><div style={{ fontSize: 12, color: '#1d4ed8' }}>{tr(`நிகர மதிப்பு`, `Net worth`)}</div><b data-testid="net" style={{ fontSize: 22, color: t.net >= 0 ? '#1d4ed8' : '#c2410c' }}>₹{money(t.net)}</b>{prev && <div style={{ fontSize: 11, color: '#64748b' }}>{prev.date}-லிருந்து {t.net - prev.totals.net >= 0 ? '▲' : '▼'} ₹{money(Math.abs(t.net - prev.totals.net))}</div>}</div>
          <div style={{ background: '#faf5ff', borderRadius: 8, padding: 10 }}><div style={{ fontSize: 12, color: '#7e22ce' }}>{tr(`செயல்பாட்டு மூலதனம்`, `Working Capital`)}</div><b style={{ fontSize: 20 }}>₹{money(t.working)}</b><div style={{ fontSize: 11, color: '#64748b' }}>{tr(`ஸ்டாக் + எஸ்.டி + வங்கி + ரொக்கம் − எஸ்.சி`, `Stock + S.D + Bank + Cash − S.C`)}</div></div>
        </div>
      </div>

      <div style={styles.card}>
        <b>{tr(`📦 ஸ்டாக் மதிப்பு (தானாக — காஸ்ட் அடிப்படையில்)`, `📦 Stock value (automatic — based on cost)`)}</b>
        <TableWrap minWidth={520}>
          <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('விவரம்', 'Details'), 'Qty', 'Cost ₹', tr('காஸ்ட் இல்லாதது', 'Without cost')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>
            {stock.map(r => <tr key={r.label} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{r.label}</td><td style={styles.td}>{r.qty}</td><td style={styles.td}>₹{money(r.cost)}</td><td style={{ ...styles.td, color: r.noCost ? '#b45309' : '#64748b' }}>{r.noCost ? `⚠️ ${Math.round(r.noCost * 100) / 100}` : '-'}</td></tr>)}
            <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}><td style={styles.td}>{tr(`மொத்த ஸ்டாக்`, `Total stock`)}</td><td style={styles.td}></td><td style={styles.td}>₹{money(stockTotal)}</td><td style={styles.td}>{stockMissing ? '⚠️' : ''}</td></tr>
          </tbody>
        </TableWrap>
        {stockMissing > 0 && <div style={{ fontSize: 12, color: '#92400e' }}>{tr(`⚠️ காஸ்டிங் இல்லாத ஸ்டாக் மொத்தத்தில் சேரவில்லை (காஸ்ட் ஷீட் போட்டால் சேரும்).`, `⚠️ Stock without costing is not included in the total (it will be once a Cost Sheet is added).`)}</div>}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
        {list('sd', tr('👥 சண்ட்ரி டெப்டர்ஸ் (எஸ்.டி) — வர வேண்டியது', '👥 Sundry Debtors (S.D) — receivable'), tr('பார்ட்டி பெயர்', 'Party name'), '#059669')}
        {list('bank', tr('🏦 வங்கி இருப்பு', '🏦 Bank balance'), 'Bank / Account', '#0369a1')}
        <div style={{ ...styles.card, borderTop: '4px solid #0891b2' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}><b>{tr(`💵 கையிருப்பு ரொக்கம்`, `💵 Cash in Hand`)}</b><b style={{ color: '#0891b2' }}>₹{money(Number(sheet.cash) || 0)}</b></div>
          <input aria-label={tr('ரொக்கம்', 'Cash')} type="number" placeholder="₹" value={sheet.cash} onChange={e => { setSheet(s => ({ ...s, cash: e.target.value })); setDirty(true); }} style={styles.input} />
        </div>
        {list('fixed', '🏭 Fixed Assets', 'Asset', '#7c3aed')}
        {list('otherA', tr('➕ மற்ற சொத்துகள் (அட்வான்ஸ், ஜிஎஸ்டி இன்புட்…)', '➕ Other assets (Advance, GST Input…)'), tr('விவரம்', 'Details'), '#65a30d')}
        {list('sc', tr('🧾 சண்ட்ரி கிரெடிடர்ஸ் (எஸ்.சி) — கொடுக்க வேண்டியது', '🧾 Sundry Creditors (S.C) — payable'), tr('பார்ட்டி பெயர்', 'Party name'), '#dc2626')}
        {list('loans', '🏛️ Loans', 'Loan / Lender', '#b91c1c')}
        {list('otherL', tr('➖ மற்ற கடன்கள் (ஜிஎஸ்டி செலுத்த வேண்டியது, சம்பளம்…)', '➖ Other liabilities (GST Payable, Salary…)'), tr('விவரம்', 'Details'), '#ea580c')}
      </div>

      <div style={{ ...styles.card, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" disabled={busy || !dirty} onClick={saveD} style={styles.secondaryBtn}>{tr(`💾 வரைவு சேமி`, `💾 Save draft`)}</button>
        <span style={{ color: '#94a3b8' }}>|</span>
        <input aria-label={tr('ஸ்னாப்ஷாட் தேதி', 'Snapshot date')} type="date" value={date} onChange={e => setDate(e.target.value)} style={{ ...styles.input, maxWidth: 160 }} />
        <input aria-label={tr('ஸ்னாப்ஷாட் குறிப்பு', 'Snapshot note')} placeholder={tr('குறிப்பு (எ.கா. மாத முடிவு)', 'Note (e.g. month end)')} value={note} onChange={e => setNote(e.target.value)} style={{ ...styles.input, maxWidth: 260 }} />
        <button type="button" disabled={busy} onClick={saveS} style={styles.primaryBtn}>{tr(`📸 இந்தத் தேதிக்கு ஸ்னாப்ஷாட் சேமி`, `📸 Save snapshot for this date`)}</button>
        <button type="button" onClick={() => { if (window.confirm(tr('எல்லா உள்ளீடுகளையும் அழிக்கவா? (ஸ்னாப்ஷாட்கள் அழியாது)', 'Clear all entries? (Snapshots are not deleted)'))) { setSheet(emptySheet()); setDirty(true); } }} style={styles.secondaryBtn}>{tr(`🧹 புதிதாகத் தொடங்கு`, `🧹 Start fresh`)}</button>
      </div>

      <div style={styles.card}>
        <b>{tr(`🕒 சேமித்த ஸ்னாப்ஷாட்கள் (மாற்றம் பார்க்க)`, `🕒 Saved snapshots (to see changes)`)}</b>
        <TableWrap minWidth={760}>
          <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('தேதி', 'Date'), tr('குறிப்பு', 'Note'), 'Stock', 'S.D', 'Bank + Cash', 'S.C + Loans', 'Net Worth', tr('முந்தையதிலிருந்து', 'Since previous'), ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>
            {snaps.length === 0 ? <tr><td style={styles.td} colSpan={9}>{tr(`இன்னும் ஸ்னாப்ஷாட் இல்லை.`, `No snapshots yet.`)}</td></tr> : snaps.map((s, i) => {
              const older = snaps[i + 1]; const d = older ? s.totals.net - older.totals.net : null;
              return (
                <tr key={s.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={styles.td}><b>{fmtDate(s.date)}</b></td><td style={styles.td}>{s.note || '-'}</td><td style={styles.td}>₹{money(s.totals.stock)}</td><td style={styles.td}>₹{money(s.totals.sd)}</td>
                  <td style={styles.td}>₹{money(s.totals.bank + s.totals.cash)}</td><td style={styles.td}>₹{money(s.totals.sc + s.totals.loans)}</td>
                  <td style={{ ...styles.td, fontWeight: 'bold' }}>₹{money(s.totals.net)}</td>
                  <td style={{ ...styles.td, color: d === null ? '#64748b' : d >= 0 ? '#059669' : '#dc2626' }}>{d === null ? '-' : `${d >= 0 ? '▲' : '▼'} ₹${money(Math.abs(d))}`}</td>
                  <td style={styles.td}>
                    <button type="button" onClick={() => { setSheet(s.sheet); setDirty(true); setDate(s.date); notify(tr('இந்த ஸ்னாப்ஷாட்டின் உள்ளீடுகள் ஏற்றப்பட்டன (ஸ்டாக் மதிப்பு இப்போதையது).', 'This snapshot\'s entries were loaded (stock value is the current one).'), 'info'); }} style={{ ...styles.secondaryBtn, padding: '3px 8px', fontSize: 12 }}>{tr(`ஏற்று`, `Load`)}</button>{' '}
                    <button type="button" onClick={() => del(s.id)} style={{ ...styles.dangerBtn, padding: '3px 8px', fontSize: 12 }}>🗑️</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableWrap>
      </div>
    </div>
  );
}
