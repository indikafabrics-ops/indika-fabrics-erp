import { useEffect, useMemo, useState } from 'react';
import { num, money, todayStr, localDate } from '../lib/helpers';
import { loadOrders, orderBalance, effectiveStatus, orderValue, type Order } from '../lib/orders';
import { loadSlipsAll, type PackingSlip } from '../lib/packingSlip';
import { loadAlerts, type AlertCard } from '../lib/alerts';
import { docToText, openWhatsApp, type Cell } from '../lib/share';
import ShareBar from '../components/ShareBar';
import { StatCard, TableWrap, styles } from '../components/ui';
import { tr } from '../lib/i18n';

/**
 * ☀️ Owner Brief (Admin) – one screen / one WhatsApp message with the day's position, and a "what to cut this week" list.
 * Everything is read from the data already in the app; nothing is changed.
 */
const ageDays = (d: string) => (d ? Math.max(0, Math.round((new Date(todayStr() + 'T00:00:00').getTime() - new Date(d + 'T00:00:00').getTime()) / 86400000)) : 0);
const pc = (n: number) => String(Math.round(n));

export default function OwnerBrief({ data, onPlan }: { data: any; onPlan?: () => void }) {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [slips, setSlips] = useState<PackingSlip[]>([]);
  const [alerts, setAlerts] = useState<AlertCard[]>([]);
  useEffect(() => {
    let alive = true;
    Promise.all([loadOrders().catch(() => [] as Order[]), loadSlipsAll().catch(() => [] as PackingSlip[]), loadAlerts().catch(() => [] as AlertCard[])]).then(([o, s, a]) => { if (alive) { setOrders(o); setSlips(s); setAlerts(a); } });
    return () => { alive = false; };
  }, []);

  const B = useMemo(() => {
    const today = todayStr();
    const fabricM = (data.stock || []).reduce((a: number, s: any) => a + num(s.available_meters), 0);
    const wipPcs = (data.wip || []).filter((w: any) => w.current_status !== 'Ready Stock').reduce((a: number, w: any) => a + num(w.total_pieces), 0);
    const readyPcs = (data.ready || []).reduce((a: number, r: any) => a + num(r.ready_pieces), 0);
    const cutToday = (data.cut || []).filter((c: any) => localDate(c.created_at) === today);
    const issuedToday = (data.tailor || []).filter((t: any) => localDate(t.created_at) === today).reduce((a: number, t: any) => a + num(t.pieces), 0);
    const recToday = (data.tailor || []).filter((t: any) => t.status === 'Received' && String(data.tx?.[String(t.id)]?.recDate || '') === today).reduce((a: number, t: any) => a + num(data.tx?.[String(t.id)]?.recPcs ?? t.pieces), 0);
    const pend = new Map<string, { pcs: number; oldest: number }>();
    (data.tailor || []).filter((t: any) => t.status === 'Issued').forEach((t: any) => { const n = String(t.tailor_name || '-'); const v = pend.get(n) || { pcs: 0, oldest: 0 }; v.pcs += num(t.pieces); v.oldest = Math.max(v.oldest, ageDays(String(data.tx?.[String(t.id)]?.date || localDate(t.created_at)))); pend.set(n, v); });
    const tailorPcs = Array.from(pend.values()).reduce((a, v) => a + v.pcs, 0);
    const oldest = Array.from(pend.values()).reduce((a, v) => Math.max(a, v.oldest), 0);
    const slowest = Array.from(pend.entries()).sort((a, b) => b[1].oldest - a[1].oldest)[0];

    const open = (orders || []).filter(o => o.kind !== 'INDENT').map(o => ({ o, ef: effectiveStatus(o, slips) })).filter(x => x.ef.status !== 'REJECTED' && x.ef.status !== 'CANCELLED' && x.ef.status !== 'BILLED' && x.ef.left > 0);
    const openPcs = open.reduce((a, x) => a + x.ef.left, 0);
    const openVal = open.reduce((a, x) => { const tot = x.o.lines.reduce((s, l) => s + l.qty, 0); return a + (tot > 0 ? (x.ef.left / tot) * orderValue(x.o) : 0); }, 0);
    const oldOrders = open.filter(x => ageDays(String(x.o.date).slice(0, 10)) > 7).length;

    const lowCard = alerts.find(a => a.key === 'lowsize');
    const costCard = alerts.find(a => a.key === 'costing');
    let lastBackup = ''; try { lastBackup = localStorage.getItem('pommys_last_backup') || ''; } catch { /* storage blocked */ }
    const backupDays = lastBackup ? Math.floor((Date.now() - new Date(lastBackup).getTime()) / 86400000) : -1;

    // ordered more than the ready stock of that design → must be made
    const readyBy = new Map<string, number>();
    (data.ready || []).forEach((r: any) => { const k = `${r.model_name}|${r.design_no}`; readyBy.set(k, (readyBy.get(k) || 0) + num(r.ready_pieces)); });
    const need = new Map<string, { model: string; design: string; pending: number }>();
    open.forEach(x => orderBalance(x.o, slips).filter(b => b.left > 0).forEach(b => { const k = `${b.model}|${b.design}`; const v = need.get(k) || { model: b.model, design: b.design, pending: 0 }; v.pending += b.left; need.set(k, v); }));
    const orderShort = Array.from(need.entries()).map(([k, v]) => ({ ...v, ready: readyBy.get(k) || 0, short: Math.max(0, v.pending - (readyBy.get(k) || 0)) })).filter(v => v.short > 0).sort((a, b) => b.short - a.short);

    return { fabricM, wipPcs, readyPcs, cutToday, issuedToday, recToday, tailorCount: pend.size, tailorPcs, oldest, slowest, openN: open.length, openPcs, openVal, oldOrders, lowCard, costCard, backupDays, orderShort };
  }, [data, orders, slips, alerts]);

  const lines: Cell[][] = [
    [tr('கோடவுன் துணி', 'Fabric in godown'), `${money(B.fabricM)} M`],
    [tr('புரொடக்ஷனில்', 'In production'), `${pc(B.wipPcs)} ${tr('பீஸ்', 'pcs')}`],
    [tr('கோடவுன் ரெடி', 'Ready in godown'), `${pc(B.readyPcs)} ${tr('பீஸ்', 'pcs')}`],
    [tr('இன்று வெட்டியது', 'Cut today'), `${B.cutToday.length} ${tr('பேட்ச்', 'batches')} / ${pc(B.cutToday.reduce((a: number, c: any) => a + num(c.total_pieces), 0))} ${tr('பீஸ்', 'pcs')}`],
    [tr('இன்று தையலுக்குக் கொடுத்தது / பெற்றது', 'Issued / received today'), `${pc(B.issuedToday)} / ${pc(B.recToday)} ${tr('பீஸ்', 'pcs')}`],
    [tr('தையல்காரரிடம் நிலுவை', 'Pending with tailors'), `${pc(B.tailorPcs)} ${tr('பீஸ்', 'pcs')} (${B.tailorCount} ${tr('பேர்', 'tailors')}, ${tr('பழமையானது', 'oldest')} ${B.oldest} ${tr('நாள்', 'd')})`],
    [tr('திறந்த ஆர்டர்', 'Open orders'), `${B.openN} (${pc(B.openPcs)} ${tr('பீஸ்', 'pcs')}, ≈ ₹${money(B.openVal)})${B.oldOrders ? ` — ${B.oldOrders} ${tr('ஆர்டர் 7 நாளுக்கு மேல்', 'orders over 7 days')}` : ''}`],
    [tr('சைஸ் தீரும் டிசைன்', 'Designs running out of a size'), String(B.lowCard?.count ?? '-')],
    [tr('காஸ்ட் ஷீட் இல்லாத மாடல்', 'Models without Cost Sheet'), String(B.costCard?.count ?? '-')],
    [tr('Backup', 'Backup'), B.backupDays < 0 ? tr('இன்னும் எடுக்கவில்லை ⚠️', 'never taken ⚠️') : tr(`${B.backupDays} நாள் முன்பு`, `${B.backupDays} days ago`)]
  ];
  const doc = { title: tr('முதலாளி தினசரிச் சுருக்கம்', 'Owner Daily Brief'), headers: [tr('விவரம்', 'Item'), tr('நிலை', 'Status')], rows: lines };
  const th = (h: string, i: number) => <th key={i} style={styles.thSub}>{h}</th>;

  if (orders === null) return <div style={{ color: '#64748b' }}>{tr('ஏற்றுகிறது…', 'Loading…')}</div>;
  return (
    <div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        <button type="button" onClick={() => void openWhatsApp(docToText(doc))} style={styles.primaryBtn}>{tr('📲 என் வாட்ஸ்அப்புக்கு அனுப்பு', '📲 Send to my WhatsApp')}</button>
        <div style={{ marginLeft: 'auto' }}><ShareBar doc={doc} /></div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 14 }}>
        <StatCard label={tr('கோடவுன் ரெடி', 'Ready in godown')} value={`${pc(B.readyPcs)}`} color="#059669" sub={tr('பீஸ்', 'pcs')} />
        <StatCard label={tr('புரொடக்ஷனில்', 'In production')} value={`${pc(B.wipPcs)}`} color="#d97706" sub={tr('பீஸ்', 'pcs')} />
        <StatCard label={tr('தையல்காரரிடம் நிலுவை', 'With tailors')} value={`${pc(B.tailorPcs)}`} color="#7c3aed" sub={B.slowest ? `${tr('மெதுவானவர்', 'slowest')}: ${B.slowest[0]} (${B.slowest[1].oldest} ${tr('நாள்', 'd')})` : ''} />
        <StatCard label={tr('திறந்த ஆர்டர்', 'Open orders')} value={`${B.openN}`} color="#2563eb" sub={`≈ ₹ ${money(B.openVal)}`} />
      </div>
      <TableWrap minWidth={420}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('விவரம்', 'Item'), tr('நிலை', 'Status')].map(th)}</tr></thead>
        <tbody>{lines.map((l, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{l[0]}</td><td style={styles.td}>{l[1]}</td></tr>)}</tbody>
      </TableWrap>

      <div style={{ background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: 10, padding: '10px 12px', marginTop: 16, fontSize: 13, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>✂️ <span>{tr('என்ன வெட்டுவது (டெஸ்பாட்ச் வாரி), எதை அனுப்புவது, Lot — ஸ்டாக் திட்டத்தில் மட்டும் (எண்கள் ஒரே கணக்கில் வர).', 'What to cut (by dispatch), what to send, lots — only in the Stock Plan (so the numbers come from one calculation).')}</span>{onPlan && <button type="button" onClick={onPlan} style={{ ...styles.secondaryBtn, padding: '4px 10px' }}>{tr('🧭 ஸ்டாக் திட்டம் திற', '🧭 Open Stock Plan')}</button>}</div>
    </div>
  );
}
