import { useCallback, useEffect, useMemo, useState } from 'react';
import { loadPays, addPay, removePay, payTotals, PAY_LABEL, type PayKind, type TailorPay } from '../lib/tailorPay';
import { errMsg } from '../lib/supabase';
import { money, num, todayStr, fmtDate } from '../lib/helpers';
import ShareBar from './ShareBar';
import { StatCard, TableWrap, EmptyRow, notify, styles } from './ui';
import { getAuditUser } from '../lib/audit';
import { tr } from '../lib/i18n';

/** 💳 wages actually paid to ONE tailor: paid / advance / deduction entries and the running balance */
export default function TailorPayPanel({ who, earned }: { who: string; earned: number }) {
  const [all, setAll] = useState<TailorPay[] | null>(null);
  const [date, setDate] = useState(todayStr());
  const [kind, setKind] = useState<PayKind>('PAID');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => { try { setAll(await loadPays()); } catch (e: any) { notify(tr('கூலிப் பதிவுகளை ஏற்ற முடியவில்லை: ', 'Could not load wage payments: ') + errMsg(e), 'err'); setAll([]); } }, []);
  useEffect(() => { load(); }, [load]);

  const mine = useMemo(() => (all || []).filter(e => e.tailor === who).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.at).localeCompare(String(a.at))), [all, who]);
  const tot = payTotals(all || [], who);
  const balance = earned - tot.out;

  const add = async () => {
    const a = num(amount);
    if (!(a > 0)) return notify(tr('தொகையை உள்ளிடவும் (0-க்கு மேல்).', 'Enter an amount above 0.'), 'err');
    if (!date) return notify(tr('தேதியைத் தேர்வு செய்யவும்.', 'Pick the date.'), 'err');
    setBusy(true);
    try {
      await addPay({ date, tailor: who, kind, amount: a, note: note.trim(), by: getAuditUser().who });
      setAmount(''); setNote(''); notify(tr('✅ பதிவு செய்யப்பட்டது.', '✅ Saved.'));
      await load();
    } catch (e: any) { notify(tr('சேமிக்க முடியவில்லை: ', 'Could not save: ') + errMsg(e), 'err'); }
    setBusy(false);
  };
  const del = async (e: TailorPay) => {
    if (!window.confirm(tr(`${fmtDate(e.date)} • ${PAY_LABEL[e.kind]()} ₹${money(e.amount)} நீக்கவா?\n\nதாக்கம்: ${who}-இன் பாக்கி மாறும். (Recycle Bin-ல் நகல் இருக்கும்.)`, `Delete ${fmtDate(e.date)} • ${PAY_LABEL[e.kind]()} ₹${money(e.amount)}?\n\nImpact: ${who}'s balance will change. (A copy stays in the Recycle Bin.)`))) return;
    setBusy(true);
    try { await removePay(e.id); notify(tr('🗑 நீக்கப்பட்டது.', '🗑 Deleted.')); await load(); } catch (er: any) { notify(tr('நீக்க முடியவில்லை: ', 'Could not delete: ') + errMsg(er), 'err'); }
    setBusy(false);
  };

  const doc = {
    title: `${tr('கூலிக் கணக்கு', 'Wage account')} — ${who}`,
    subtitle: tr('இதுவரை பெற்ற வேலைக்கான கூலி மற்றும் கொடுத்த தொகை', 'Wages for all work received so far, and what was paid'),
    headers: [tr('தேதி', 'Date'), tr('வகை', 'Type'), tr('தொகை ₹', 'Amount ₹'), tr('குறிப்பு', 'Note')],
    rows: mine.slice().reverse().map(e => [fmtDate(e.date), PAY_LABEL[e.kind](), money(e.amount), e.note || '']),
    footer: [`${tr('மொத்தக் கூலி (பெற்ற வேலை)', 'Total wages (received work)')}: ₹ ${money(earned)}`, `${tr('கொடுத்தது', 'Paid')}: ₹ ${money(tot.paid)} | ${tr('முன்பணம்', 'Advance')}: ₹ ${money(tot.advance)} | ${tr('பிடித்தம்', 'Deduction')}: ₹ ${money(tot.deduct)}`, `${tr('பாக்கி', 'Balance')}: ₹ ${money(balance)}`]
  };

  return (
    <div style={{ marginTop: 18, borderTop: '2px solid #0f172a', paddingTop: 12 }}>
      <h4 style={{ margin: '0 0 10px 0', color: '#0f172a' }}>{tr(`💳 கூலி கொடுத்த பதிவு — ${who}`, `💳 Wage payments — ${who}`)}</h4>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 12 }}>
        <StatCard label={tr('மொத்தக் கூலி (இதுவரை பெற்றவை)', 'Total wages (received so far)')} value={`₹ ${money(earned)}`} color="#2563eb" />
        <StatCard label={tr('கொடுத்தது', 'Paid')} value={`₹ ${money(tot.paid)}`} color="#059669" />
        <StatCard label={tr('முன்பணம்', 'Advance')} value={`₹ ${money(tot.advance)}`} color="#d97706" />
        <StatCard label={tr('பிடித்தம்', 'Deduction')} value={`₹ ${money(tot.deduct)}`} color="#7c3aed" />
        <StatCard label={balance >= 0 ? tr('கொடுக்க வேண்டிய பாக்கி', 'Balance to pay') : tr('அதிகமாகக் கொடுத்தது', 'Overpaid')} value={`₹ ${money(Math.abs(balance))}`} color={balance > 0 ? '#dc2626' : '#166534'} />
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 10 }}>
        <div><label style={styles.label}>{tr('தேதி', 'Date')}</label><input aria-label={tr('கூலி தேதி', 'Payment date')} type="date" value={date} onChange={e => setDate(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>{tr('வகை', 'Type')}</label>
          <select aria-label={tr('கூலி வகை', 'Payment type')} value={kind} onChange={e => setKind(e.target.value as PayKind)} style={styles.input}>{(['PAID', 'ADVANCE', 'DEDUCT'] as PayKind[]).map(k => <option key={k} value={k}>{PAY_LABEL[k]()}</option>)}</select></div>
        <div><label style={styles.label}>{tr('தொகை ₹', 'Amount ₹')}</label><input aria-label={tr('கூலி தொகை', 'Payment amount')} type="number" min="0" step="any" value={amount} onChange={e => setAmount(e.target.value)} style={{ ...styles.input, width: 130 }} /></div>
        <div style={{ flex: 1, minWidth: 160 }}><label style={styles.label}>{tr('குறிப்பு', 'Note')}</label><input aria-label={tr('கூலி குறிப்பு', 'Payment note')} value={note} onChange={e => setNote(e.target.value)} placeholder={tr('எ.கா. வாரச் சம்பளம் / GPay', 'e.g. weekly wages / GPay')} style={styles.input} /></div>
        <button type="button" disabled={busy} onClick={add} style={styles.primaryBtn}>{tr('➕ பதிவு செய்', '➕ Add')}</button>
        <ShareBar doc={doc} />
      </div>
      <TableWrap minWidth={520}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('தேதி', 'Date'), tr('வகை', 'Type'), tr('தொகை ₹', 'Amount ₹'), tr('குறிப்பு', 'Note'), tr('பதிந்தவர்', 'By'), ''].map((h, i) => <th key={i} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>{mine.length === 0 ? <EmptyRow cols={6} text={tr('இன்னும் கூலி கொடுத்த பதிவு இல்லை.', 'No payments recorded yet.')} /> : mine.map(e => (
          <tr key={e.id} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{fmtDate(e.date)}</td><td style={styles.td}>{PAY_LABEL[e.kind]()}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{money(e.amount)}</td><td style={styles.td}>{e.note || '-'}</td><td style={styles.td}>{e.by}</td>
            <td style={styles.td}><button type="button" aria-label={tr('பதிவை நீக்கு', 'Delete entry')} disabled={busy} onClick={() => del(e)} style={{ ...styles.dangerBtn, fontSize: 11 }}>🗑</button></td></tr>))}</tbody>
      </TableWrap>
      <div style={{ fontSize: 11, color: '#64748b', marginTop: 6 }}>{tr('பாக்கி = இதுவரை பெற்ற வேலைக்கான மொத்தக் கூலி − (கொடுத்தது + முன்பணம் + பிடித்தம்). மேலே உள்ள தேதி வரம்பு இதைப் பாதிக்காது.', 'Balance = total wages for all work received so far − (paid + advance + deduction). The date range above does not affect it.')}</div>
    </div>
  );
}
