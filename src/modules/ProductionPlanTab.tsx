import { useEffect, useState, type ReactNode } from 'react';
import { buildProdPlan, type ProdPlan } from '../lib/prodPlan';
import { CFG, dmy, type PlanData } from '../lib/stockPlan';
import { NO_SIZE } from '../lib/sizeLedger';
import { money, pcs } from '../lib/helpers';
import { errMsg } from '../lib/supabase';
import ShareBar from '../components/ShareBar';
import { TableWrap, EmptyRow, Loading, styles } from '../components/ui';
import type { Cell } from '../lib/share';
import { tr } from '../lib/i18n';

const sz = (s: string) => (s === NO_SIZE ? '—' : s);
const m2f = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-IN');

/** 🏭 Production plan: what to cut, what fabric to buy, fabric to use first, stuck batches, speed, order readiness */
export default function ProductionPlanTab({ d }: { d: PlanData }) {
  const [p, setP] = useState<ProdPlan | null>(null);
  const [err, setErr] = useState('');
  const [part, setPart] = useState<'cut' | 'speed' | 'fabric' | 'trims' | 'budget' | 'idle' | 'stuck' | 'orders'>('cut');
  const [sup, setSup] = useState('');
  useEffect(() => { let alive = true; setP(null); buildProdPlan(d).then(x => { if (alive) setP(x); }).catch(e => { if (alive) setErr(errMsg(e)); }); return () => { alive = false; }; }, [d]);
  if (err) return <div style={{ color: '#b91c1c' }}>⚠️ {err}</div>;
  if (!p) return <Loading />;

  const go = p.cuts.filter(c => !c.waits), wait = p.cuts.filter(c => c.waits);
  const buyCost = p.fabrics.reduce((a, f) => a + f.cost, 0), buyM = p.fabrics.reduce((a, f) => a + f.buy, 0);
  const buyCost2 = p.fabrics.reduce((a, f) => a + f.cost2, 0), buyM2 = p.fabrics.reduce((a, f) => a + f.buy2, 0);
  const M = p.month; const m1 = `${dmy(M.m1From)} → ${dmy(M.m1To)}`, m2 = `${dmy(M.m2From)} → ${dmy(M.m2To)}`;
  const cut2 = p.cuts.reduce((a, c) => a + c.m2, 0);
  const trimC1 = p.trims.reduce((a, t) => a + t.cost, 0), trimC2 = p.trims.reduce((a, t) => a + t.cost2, 0);
  const spend1 = buyCost + trimC1, spend2 = buyCost2 + trimC2;
  const suppliers = Array.from(new Set(p.fabrics.map(f => f.supplier))).sort();
  const ready = p.orders.filter(o => o.state === 'ready').length;
  const box = (t: string, v: string, c: string, bg: string, k: typeof part) => <button type="button" onClick={() => setPart(k)} style={{ background: bg, border: part === k ? `3px solid ${c}` : '3px solid transparent', borderRadius: 12, padding: '10px 14px', flex: '1 1 170px', textAlign: 'left', cursor: 'pointer' }}><div style={{ fontSize: 12, color: c, fontWeight: 700 }}>{t}</div><div style={{ fontSize: 22, fontWeight: 800, color: c }}>{v}</div></button>;
  const note = (x: ReactNode) => <div style={{ fontSize: 12, color: '#64748b', margin: '6px 0 10px' }}>{x}</div>;

  const RR = M.rounds; const cutTxt = (i: number) => RR[i].late ? tr('இன்றே வெட்டு', 'cut today') : tr(`${dmy(RR[i].cutBy).slice(0, 5)}-க்குள் வெட்டு`, `cut by ${dmy(RR[i].cutBy).slice(0, 5)}`);
  const rLab = (i: number) => tr(`🚚 ${dmy(RR[i].date).slice(0, 5)} (${RR[i].pct}%) • ${cutTxt(i)}`, `🚚 ${dmy(RR[i].date).slice(0, 5)} (${RR[i].pct}%) • ${cutTxt(i)}`);
  const rCell = (c: (typeof go)[number], i: number) => { const t = c.rounds[i]; return t ? `${c.lines.filter(l => l.r[i]).map(l => `${sz(l.size)}×${l.r[i]}`).join('  ')} = ${t}` : '-'; };
  // cut plan rows
  const cutRows: Cell[][] = []; const cutBold: number[] = [];
  go.forEach(c => { cutBold.push(cutRows.length); cutRows.push([`${c.it.name}${c.urgent ? ' ⚡' : ''}`, rCell(c, 0), rCell(c, 1), rCell(c, 2), c.total, c.m2 || '-', c.fabric || '-', c.meters ? m2f(c.meters) : '-']); });
  const rTot = (i: number) => go.reduce((a, c) => a + c.rounds[i], 0);

  return (
    <div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        {box(tr('✂️ வெட்ட வேண்டியவை (மாதம் 1 / மாதம் 2)', '✂️ To cut (month 1 / month 2)'), `${pcs(go.reduce((a, c) => a + c.total, 0))} / ${pcs(cut2)}`, '#b45309', '#fef3c7', 'cut')}
        {box(tr('⚡ வேகப்படுத்த (உற்பத்தியில் உள்ளவை)', '⚡ Speed up (already in production)'), `${p.speed.length} ${tr('பேட்ச்', 'batches')} • ${pcs(p.speed.reduce((a, x) => a + x.need, 0))}`, '#be123c', '#ffe4e6', 'speed')}
        {box(tr('🧵 துணி வாங்க (மாதம் 1 / மாதம் 2)', '🧵 Fabric to buy (month 1 / month 2)'), `${m2f(buyM)} / ${m2f(buyM2)} m`, '#1d4ed8', '#dbeafe', 'fabric')}
        {box(tr('🔘 டிரிம்ஸ் வாங்க', '🔘 Trims to buy'), `${p.trims.filter(t => t.buy || t.buy2).length}`, '#7c3aed', '#ede9fe', 'trims')}
        {box(tr('💰 பட்ஜெட் (மா.1 / மா.2)', '💰 Budget (m.1 / m.2)'), `₹${money(spend1)} / ₹${money(spend2)}`, '#166534', '#dcfce7', 'budget')}
        {box(tr('📦 கையிருப்புத் துணி', '📦 Fabric in stock'), `${p.idle.length}`, '#0f766e', '#ccfbf1', 'idle')}
        {box(tr('⏱️ உற்பத்தியில் நின்றவை', '⏱️ Stuck in production'), `${p.stuck.length}`, '#991b1b', '#fee2e2', 'stuck')}
        {box(tr('🧾 ஆர்டர் தயார் நிலை', '🧾 Order readiness'), `${ready} / ${p.orders.length}`, '#334155', '#e2e8f0', 'orders')}
      </div>
      <div style={{ background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: 10, padding: '8px 12px', marginBottom: 8, fontSize: 13 }}>
        🚚 <b>{tr('மாதம் 3 டெஸ்பாட்ச் மட்டும்', 'Only 3 dispatches a month')}</b> — {RR.slice(0, 3).map((r, i) => <span key={r.date} title={cutTxt(i)} style={{ display: 'inline-block', background: i === 0 ? '#4338ca' : '#e0e7ff', color: i === 0 ? 'white' : '#3730a3', borderRadius: 6, padding: '1px 8px', margin: '2px 4px', fontWeight: 700 }}>{tr('டெஸ்பாட்ச்', 'Dispatch')} {dmy(r.date)} • {r.pct}% • {pcs(rTot(i))} {tr('பீஸ்', 'pcs')} <span style={{ fontWeight: 400 }}>({cutTxt(i)})</span></span>)}
        <div style={{ marginTop: 4, color: '#3730a3' }}>{tr(`டெஸ்பாட்ச் தேதியில் ஷோரூமுக்குச் சரக்கு போக, வெட்டுதல் ${CFG.prodLead} நாள் முன்பே (கட்டிங் → Ready ஆக ஆகும் நாள்) முடிய வேண்டும். வரிசை: ① 📤 இருக்கும் ஸ்டாக்கை அனுப்பு (Godown-1 → 3 → 2 → Online, பிறகு அதிகம் உள்ள ஷோரூம்) ② ⚡ உற்பத்தியில் உள்ளதை வேகப்படுத்து ③ ✂️ அதிலும் இல்லாததை மட்டும் வெட்டு.`, `For goods to leave for the showrooms on a dispatch day, cutting must finish ${CFG.prodLead} days earlier (cutting → Ready). Order: ① 📤 send stock on hand (Godown-1 → 3 → 2 → Online, then a showroom with surplus) ② ⚡ speed up what is in production ③ ✂️ cut only what is still missing.`)}</div>
      </div>
      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>
        ⏳ {p.days !== null ? tr(`இந்தத் திட்டம் (${pcs(p.planPcs)} பீஸ்) இப்போதைய வேகத்தில் (நாளுக்கு ~${Math.round(p.perDay)} பீஸ் கட்டிங், கடந்த 60 நாள்) சுமார் ${p.days} நாள் ஆகும்.`, `This plan (${pcs(p.planPcs)} pcs) takes about ${p.days} days at the current pace (~${Math.round(p.perDay)} pcs cut a day, last 60 days).`) : tr('உற்பத்தி வேகம் கணக்கிட கடந்த 60 நாளில் கட்டிங் பதிவு இல்லை.', 'No cutting in the last 60 days to work out the pace.')}
        {p.noSheet.length > 0 && <div style={{ color: '#b45309', marginTop: 4 }}>⚠️ {tr('Cost Sheet இல்லாத மாடல் — துணி அளவு கணக்கிட முடியவில்லை:', 'No Cost Sheet — fabric not worked out for:')} <b>{p.noSheet.join(', ')}</b> {tr('(காஸ்டிங் & விலை நிர்ணயம்-ல் சேர்க்கவும்)', '(add it in Costing & Rate Fixer)')}</div>}
      </div>

      {part === 'cut' && <>
        {note(tr(`ஒவ்வொரு தொடரும் (🟢 / 🆕) உற்பத்தி item-க்கும், சைஸ் வாரியாக: தேவை = அதை வைத்திருக்கும் ஷோரூம்களின் வழக்கமான அளவு + கோடவுன் பாதுகாப்பு இருப்பு ${CFG.safetyPcs} + நிலுவை ஆர்டர்; இருப்பது = கோடவுன் + ஷோரூம் + உற்பத்தியில். வெட்டுவது = தேவை − இருப்பது, ${CFG.cutLot}-ன் மடங்காக. மாதம் 1-ல் அதோடு ${CFG.workDays} வேலை நாள் விற்பனை வேகமும் (கடந்த ${CFG.salesWindow} நாள் Packing Slip வெளியேற்றம்) சேரும்; மாதம் 2 = அடுத்த ${CFG.workDays} நாள் வேகம். ${CFG.minBatch} பீஸுக்குக் குறைவான item காத்திருக்கும் (ஆர்டர் இல்லையென்றால்). ⚡ = ஆர்டருக்குப் பற்றாக்குறை.`, `For every running (🟢 / 🆕) own item, size-wise: need = what the showrooms carrying it usually hold + godown safety stock ${CFG.safetyPcs} + open orders; have = godown + showrooms + in production. Cut = need − have, in multiples of ${CFG.cutLot}. Month 1 also adds ${CFG.workDays} working days of the pace (pieces leaving on Packing Slips, last ${CFG.salesWindow} days); month 2 = ${CFG.workDays} more days of that pace. Items under ${CFG.minBatch} pcs wait (unless orders are short). ⚡ = orders short.`))}
        <ShareBar doc={{ title: tr(`வெட்டும் திட்டம் — ${dmy(d.today)}`, `Cutting plan — ${dmy(d.today)}`), headers: [tr('Item', 'Item'), rLab(0), rLab(1), rLab(2), tr('மாதம் 1 மொத்தம்', 'Month 1 total'), tr(`மாதம் 2 (${m2})`, `Month 2 (${m2})`), tr('துணி', 'Fabric'), tr('மீட்டர் (மா.1)', 'Meters (m.1)')], rows: cutRows, boldRows: cutBold }} />
        <TableWrap minWidth={900}>
          <thead><tr style={{ background: '#78350f', color: 'white' }}>{[tr('Item', 'Item'), tr(`மாதம் 1 — சைஸ் வாரி (${m1})`, `Month 1 — by size (${m1})`), tr('சுற்று வாரி', 'By round'), tr('மொத்தம்', 'Total'), tr(`மாதம் 2 (${m2})`, `Month 2 (${m2})`), tr('துணி', 'Fabric'), tr('மீட்டர் மா.1 / மா.2', 'Meters m.1 / m.2')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{go.length === 0 ? <EmptyRow cols={7} text={tr('இப்போது வெட்ட வேண்டியது இல்லை.', 'Nothing to cut now.')} /> : go.map(c => (
            <tr key={c.it.key} style={{ borderBottom: '1px solid #e2e8f0', verticalAlign: 'top' }}>
              <td style={styles.td}><b>{c.it.name}</b>{c.urgent && <span style={{ color: '#b91c1c', fontWeight: 800 }}> ⚡</span>}<div style={{ fontSize: 11, color: '#64748b' }}>{c.it.model} · {c.it.design}</div></td>
              <td style={{ ...styles.td, fontSize: 12 }}>{c.lines.filter(l => l.cut).map(l => <div key={l.size} title={tr(`தேவை ${l.target}${l.orders ? ` + ஆர்டர் ${l.orders}` : ''} • இருப்பு ${l.have}${l.wip ? ` + உற்பத்தியில் ${l.wip}` : ''} • நாளுக்கு ${l.rate.toFixed(1)} போகிறது`, `need ${l.target}${l.orders ? ` + orders ${l.orders}` : ''} • have ${l.have}${l.wip ? ` + in production ${l.wip}` : ''} • ${l.rate.toFixed(1)} a day going out`)} style={{ display: 'inline-block', background: '#fef3c7', borderRadius: 8, padding: '3px 8px', margin: 2 }}><b style={{ fontSize: 14 }}>{sz(l.size)} × {l.cut}</b><div style={{ fontSize: 10, color: '#78350f' }}>{l.target}{l.orders ? ` + ${l.orders}` : ''} / {l.have}{l.wip ? ` + ${l.wip}` : ''}{l.rate ? ` • ${l.rate.toFixed(1)}/${tr('நாள்', 'day')}` : ''}</div></div>)}</td>
              <td style={{ ...styles.td, fontSize: 12, whiteSpace: 'nowrap' }}>{[0, 1, 2].map(i => <div key={i} style={{ opacity: c.rounds[i] ? 1 : 0.4 }}><b style={{ color: '#3730a3' }}>{rLab(i)}</b>: {c.lines.filter(l => l.r[i]).map(l => `${sz(l.size)}×${l.r[i]}`).join(' ') || '-'}{c.rounds[i] ? <b> = {c.rounds[i]}</b> : null}</div>)}</td>
              <td style={{ ...styles.td, textAlign: 'right', fontWeight: 800, fontSize: 16 }}>{pcs(c.total)}</td>
              <td style={{ ...styles.td, fontSize: 12, color: '#475569' }}>{c.lines.filter(l => l.m2).map(l => `${sz(l.size)}×${l.m2}`).join('  ') || '-'}{c.m2 ? <b> = {pcs(c.m2)}</b> : null}</td>
              <td style={{ ...styles.td, fontSize: 12 }}>{c.fabric || <span style={{ color: '#94a3b8' }}>{tr('பதிவில்லை', 'not recorded')}</span>}</td>
              <td style={{ ...styles.td, textAlign: 'right' }}>{c.meters ? `${m2f(c.meters)}${c.meters2 ? ` / ${m2f(c.meters2)}` : ''}` : c.noSheet ? <span style={{ color: '#b45309', fontSize: 11 }}>{tr('Cost Sheet இல்லை', 'no Cost Sheet')}</span> : '-'}</td>
            </tr>))}</tbody>
        </TableWrap>
        {wait.length > 0 && <div style={{ marginTop: 10, fontSize: 13, color: '#475569' }}>⏸️ <b>{tr(`காத்திருப்பவை (${CFG.minBatch} பீஸுக்குக் குறைவு — அடுத்த கட்டிங்கில் சேர்க்கவும்):`, `Waiting (under ${CFG.minBatch} pcs — add to the next cutting):`)}</b> {wait.map(c => `${c.it.name} (${c.total})`).join(' • ')}</div>}
      </>}

      {part === 'fabric' && (() => {
        const F = p.fabrics.filter(f => !sup || f.supplier === sup);
        const rows: Cell[][] = []; const bold: number[] = [];
        bold.push(rows.length); rows.push([tr(`மாதம் 1 (${m1}) — இன்றே ஆர்டர் செய்யவும்`, `Month 1 (${m1}) — order today`), '', '', '', '']);
        F.filter(f => f.buy > 0).forEach(f => rows.push([f.fabric, m2f(f.buy), f.rate ? money(f.rate) : '-', f.cost ? money(f.cost) : '-', sup ? f.items.join(', ') : f.supplier]));
        rows.push([tr('மாதம் 1 மொத்தம்', 'Month 1 total'), m2f(F.reduce((a, f) => a + f.buy, 0)), '', money(F.reduce((a, f) => a + f.cost, 0)), '']); bold.push(rows.length - 1);
        bold.push(rows.length); rows.push([tr(`மாதம் 2 (${m2}) — ${dmy(M.order2)}-க்குள் ஆர்டர் செய்யவும் (வர ${CFG.leadDays} நாள்)`, `Month 2 (${m2}) — order by ${dmy(M.order2)} (${CFG.leadDays} days to arrive)`), '', '', '', '']);
        F.filter(f => f.buy2 > 0).forEach(f => rows.push([f.fabric, m2f(f.buy2), f.rate ? money(f.rate) : '-', f.cost2 ? money(f.cost2) : '-', sup ? f.items.join(', ') : f.supplier]));
        rows.push([tr('மாதம் 2 மொத்தம்', 'Month 2 total'), m2f(F.reduce((a, f) => a + f.buy2, 0)), '', money(F.reduce((a, f) => a + f.cost2, 0)), '']); bold.push(rows.length - 1);
        return <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
            <div style={{ flex: '1 1 260px', background: '#dbeafe', borderRadius: 12, padding: '10px 14px' }}><div style={{ fontWeight: 800, color: '#1e3a8a' }}>{tr('மாதம் 1', 'Month 1')} <span style={{ fontWeight: 400, fontSize: 12 }}>({m1}, {CFG.workDays} {tr('வேலை நாள்', 'working days')})</span></div><div style={{ fontSize: 22, fontWeight: 800, color: '#1d4ed8' }}>{m2f(buyM)} m • ₹{money(buyCost)}</div><div style={{ fontSize: 13, fontWeight: 700, color: '#b91c1c' }}>📅 {tr('இன்றே ஆர்டர் செய்யவும்', 'Order today')}</div></div>
            <div style={{ flex: '1 1 260px', background: '#e0e7ff', borderRadius: 12, padding: '10px 14px' }}><div style={{ fontWeight: 800, color: '#3730a3' }}>{tr('மாதம் 2', 'Month 2')} <span style={{ fontWeight: 400, fontSize: 12 }}>({m2}, {CFG.workDays} {tr('வேலை நாள்', 'working days')})</span></div><div style={{ fontSize: 22, fontWeight: 800, color: '#4338ca' }}>{m2f(buyM2)} m • ₹{money(buyCost2)}</div><div style={{ fontSize: 13, fontWeight: 700, color: '#3730a3' }}>📅 {tr(`${dmy(M.order2)}-க்குள் ஆர்டர் செய்யவும்`, `Order by ${dmy(M.order2)}`)}</div></div>
          </div>
          {note(tr(`மாதம் 1 = இப்போதைய பற்றாக்குறை + ${CFG.workDays} வேலை நாள் விற்பனை வேகம், கையிருப்புத் துணியைக் கழித்து. மாதம் 2 = அடுத்த ${CFG.workDays} நாள் வேகம், மாதம் 1-க்குப் பிறகு மீதமுள்ள துணியைக் கழித்து. ${CFG.rollM ? `ரோல் ${CFG.rollM} மீ-ன் மடங்காக.` : ''} ரேட் = அந்தத் துணியின் கடைசி வாங்கு ரேட். Print செய்து வாங்குபவருக்குக் கொடுக்கலாம்.`, `Month 1 = today\u2019s gap + ${CFG.workDays} working days of the pace, less fabric in stock. Month 2 = the next ${CFG.workDays} days of pace, less what is left after month 1. ${CFG.rollM ? `In rolls of ${CFG.rollM} m.` : ''} Rate = last purchase rate. Print it for the buyer.`))}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}>
            <select aria-label={tr('சப்ளையர்', 'Supplier')} value={sup} onChange={e => setSup(e.target.value)} style={{ ...styles.input, maxWidth: 280 }}><option value="">{tr('எல்லா சப்ளையரும்', 'Every supplier')}</option>{suppliers.map(x => <option key={x} value={x}>{x}</option>)}</select>
            <ShareBar doc={{ title: tr(`துணி வாங்கும் திட்டம் — 2 மாதம்${sup ? ` — ${sup}` : ''} (${dmy(d.today)})`, `Fabric purchase plan — 2 months${sup ? ` — ${sup}` : ''} (${dmy(d.today)})`), headers: [tr('துணி', 'Fabric'), tr('வாங்க (மீ)', 'Buy (m)'), tr('ரேட்', 'Rate'), tr('தொகை ₹', 'Amount ₹'), sup ? tr('எந்த item-க்கு', 'For items') : tr('சப்ளையர்', 'Supplier')], rows, boldRows: bold }} />
            <span style={{ fontSize: 12, color: '#64748b' }}>{tr('சப்ளையரைத் தேர்ந்து Print / WhatsApp செய்தால் அவருக்கான ஆர்டர் பட்டியல்.', 'Pick a supplier and Print / WhatsApp it: that supplier\u2019s order list.')}</span>
          </div>
          <TableWrap minWidth={1000}>
            <thead><tr style={{ background: '#1e3a8a', color: 'white' }}>{[tr('துணி', 'Fabric'), tr('சப்ளையர்', 'Supplier'), tr('கையிருப்பு (மீ)', 'In stock (m)'), tr('மா.1 தேவை', 'M.1 need'), tr('மா.1 வாங்க', 'M.1 buy'), tr('மா.1 ₹', 'M.1 ₹'), tr('மா.2 தேவை', 'M.2 need'), tr('மா.2 வாங்க', 'M.2 buy'), tr('மா.2 ₹', 'M.2 ₹'), tr('ரேட்', 'Rate'), tr('எந்த item-க்கு', 'For items')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>{F.length === 0 ? <EmptyRow cols={11} text={tr('வாங்க வேண்டிய துணி இல்லை.', 'No fabric to buy.')} /> : F.map(f => (
              <tr key={f.fabric} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={styles.td}><b>{f.fabric}</b></td><td style={{ ...styles.td, fontSize: 12 }}>{f.supplier}</td><td style={{ ...styles.td, textAlign: 'right' }}>{m2f(f.stock)}</td>
                <td style={{ ...styles.td, textAlign: 'right' }}>{m2f(f.need)}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 800, color: f.buy ? '#1d4ed8' : '#16a34a' }}>{f.buy ? m2f(f.buy) : '✅'}</td><td style={{ ...styles.td, textAlign: 'right' }}>{f.cost ? money(f.cost) : '-'}</td>
                <td style={{ ...styles.td, textAlign: 'right' }}>{m2f(f.need2)}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 800, color: f.buy2 ? '#4338ca' : '#16a34a' }}>{f.buy2 ? m2f(f.buy2) : '✅'}</td><td style={{ ...styles.td, textAlign: 'right' }}>{f.cost2 ? money(f.cost2) : '-'}</td>
                <td style={{ ...styles.td, textAlign: 'right' }}>{f.rate ? money(f.rate) : '-'}</td><td style={{ ...styles.td, fontSize: 12 }}>{f.items.join(', ')}</td>
              </tr>))}</tbody>
          </TableWrap>
        </>;
      })()}

      {part === 'trims' && <>
        {note(tr('டிரிம்ஸ் (பட்டன், லேபிள், கவர், நூல்…) = வெட்டும் திட்டம் × Cost Sheet-ல் "அளவு/பீஸ்" − Store Room கையிருப்பு. ரேட் = Cost Sheet ரேட் ÷ அளவு/பீஸ்.', 'Trims (buttons, labels, covers, thread…) = cutting plan × the Cost Sheet "qty/pc" − Store Room stock. Unit price = Cost Sheet rate ÷ qty/pc.'))}
        {p.noTrimQty.length > 0 && <div style={{ background: '#fef3c7', borderRadius: 8, padding: '8px 12px', fontSize: 13, marginBottom: 8 }}>⚠️ {tr('இந்த item-களின் Cost Sheet-ல் "அளவு/பீஸ்" இன்னும் இல்லை — காஸ்டிங் & விலை நிர்ணயம் → அந்த Cost Sheet-ல் ஒவ்வொரு பொருள் வரியின் அருகே "அளவு/பீஸ்" போடுங்கள் (உ.ம். பட்டன் 4, லேபிள் 1):', 'These items\u2019 Cost Sheets have no "qty/pc" yet — Costing & Rate Fixer → in that Cost Sheet enter "qty/pc" next to each material line (e.g. button 4, label 1):')} <b>{p.noTrimQty.slice(0, 12).join(', ')}{p.noTrimQty.length > 12 ? ' …' : ''}</b></div>}
        <ShareBar doc={{ title: tr(`டிரிம்ஸ் வாங்கும் திட்டம் — 2 மாதம் (${dmy(d.today)})`, `Trims purchase plan — 2 months (${dmy(d.today)})`), headers: [tr('பொருள்', 'Item'), tr('கையிருப்பு', 'In stock'), tr('மா.1 வாங்க', 'M.1 buy'), tr('மா.1 ₹', 'M.1 ₹'), tr('மா.2 வாங்க', 'M.2 buy'), tr('மா.2 ₹', 'M.2 ₹')], rows: p.trims.map(t => [`${t.name}${t.unit ? ` (${t.unit})` : ''}`, t.stock, t.buy || '-', t.cost ? money(t.cost) : '-', t.buy2 || '-', t.cost2 ? money(t.cost2) : '-']) }} />
        <TableWrap minWidth={900}>
          <thead><tr style={{ background: '#5b21b6', color: 'white' }}>{[tr('பொருள்', 'Item'), tr('கையிருப்பு', 'In stock'), tr('மா.1 தேவை', 'M.1 need'), tr('மா.1 வாங்க', 'M.1 buy'), tr('மா.1 ₹', 'M.1 ₹'), tr('மா.2 வாங்க', 'M.2 buy'), tr('மா.2 ₹', 'M.2 ₹'), tr('எந்த item-க்கு', 'For items')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{p.trims.length === 0 ? <EmptyRow cols={8} text={tr('Cost Sheet-ல் "அளவு/பீஸ்" போட்ட பிறகு இங்கே வரும்.', 'Appears once "qty/pc" is entered in the Cost Sheets.')} /> : p.trims.map(t => (
            <tr key={t.name} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{t.name}</b>{t.unit ? ` (${t.unit})` : ''}{!t.inStore && <div style={{ fontSize: 11, color: '#b45309' }}>{tr('Store Room-ல் இந்தப் பெயரில் பொருள் இல்லை', 'no Store Room item of this name')}</div>}</td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(t.stock)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(Math.ceil(t.need))}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 800, color: t.buy ? '#5b21b6' : '#16a34a' }}>{t.buy ? pcs(t.buy) : '✅'}</td><td style={{ ...styles.td, textAlign: 'right' }}>{t.cost ? money(t.cost) : '-'}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 800 }}>{t.buy2 ? pcs(t.buy2) : '✅'}</td><td style={{ ...styles.td, textAlign: 'right' }}>{t.cost2 ? money(t.cost2) : '-'}</td><td style={{ ...styles.td, fontSize: 12 }}>{t.items.slice(0, 5).join(', ')}{t.items.length > 5 ? ' …' : ''}</td></tr>))}</tbody>
        </TableWrap>
      </>}

      {part === 'budget' && (() => {
        const rows: Cell[][] = [
          [tr('🧵 துணி', '🧵 Fabric'), money(buyCost), money(buyCost2)],
          [tr('🔘 டிரிம்ஸ்', '🔘 Trims'), money(trimC1), money(trimC2)],
          [tr('மொத்தச் செலவு', 'Total spend'), money(spend1), money(spend2)],
          [tr('📦 Lot விற்பனையில் வரக்கூடியது (உறுதி செய்த மூடும் item)', '📦 Can come in from lots (confirmed closing items)'), money(p.lotInflow), '']
        ];
        return <>
          {note(tr(`2 மாதத்துக்கு வாங்க வேண்டியதன் பணத் தேவை. மாதம் 1 துணி இன்றே, மாதம் 2 துணி ${dmy(M.order2)}-க்குள் ஆர்டர். Lot வரவு = 📋-ல் 🔴 என்று உறுதி செய்த item-களின் Lot மதிப்பு.`, `The money needed to buy for 2 months. Month 1 fabric today, month 2 fabric by ${dmy(M.order2)}. Lot inflow = lot value of the items confirmed 🔴 in 📋.`))}
          <ShareBar doc={{ title: tr(`வாங்கும் பட்ஜெட் — 2 மாதம் (${dmy(d.today)})`, `Purchase budget — 2 months (${dmy(d.today)})`), headers: ['', tr(`மாதம் 1 (${m1})`, `Month 1 (${m1})`), tr(`மாதம் 2 (${m2})`, `Month 2 (${m2})`)], rows, boldRows: [2] }} />
          <TableWrap minWidth={600}>
            <thead><tr style={{ background: '#14532d', color: 'white' }}>{['', tr(`மாதம் 1 (${m1})`, `Month 1 (${m1})`), tr(`மாதம் 2 (${m2})`, `Month 2 (${m2})`)].map((h, i) => <th key={i} style={styles.thSub}>{h}</th>)}</tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0', fontWeight: i === 2 ? 800 : 400, background: i === 2 ? '#dcfce7' : i === 3 ? '#fef3c7' : undefined }}>{r.map((c, j) => <td key={j} style={{ ...styles.td, textAlign: j ? 'right' : 'left', fontSize: i === 2 ? 16 : 14 }}>{j && c ? `₹${c}` : c}</td>)}</tr>)}</tbody>
          </TableWrap>
        </>;
      })()}

      {part === 'idle' && <>
        {note(tr('கையிருப்பில் உள்ள துணி, பழையது முதலில். புதிதாக வாங்குவதற்கு முன் இதை வெட்டுங்கள். "முன்பு வெட்டியது" = இந்தத் துணியில் முன்பு வெட்டிய item-கள்; "வெட்டலாம்" = அவற்றின் சராசரி துணி அளவில் தோராயப் பீஸ்.', 'Fabric in stock, oldest first. Cut this before buying more. "Cut before" = items made from it; "can cut" = approx. pieces at their average consumption.'))}
        <ShareBar doc={{ title: tr('கையிருப்புத் துணி — முதலில் பயன்படுத்த', 'Fabric in stock — use first'), headers: [tr('துணி', 'Fabric'), tr('மீட்டர்', 'Meters'), tr('நாள்', 'Days'), tr('மதிப்பு', 'Value'), tr('முன்பு வெட்டியது', 'Cut before'), tr('வெட்டலாம் (பீஸ்)', 'Can cut (pcs)')], rows: p.idle.map(f => [f.fabric, m2f(f.meters), f.age, f.rate ? money(f.meters * f.rate) : '-', f.usedBy.join(', ') || '-', f.canCut || '-']) }} />
        <TableWrap minWidth={820}>
          <thead><tr style={{ background: '#115e59', color: 'white' }}>{[tr('துணி', 'Fabric'), tr('மீட்டர்', 'Meters'), tr('நாள்', 'Days'), tr('மதிப்பு ₹', 'Value ₹'), tr('முன்பு வெட்டியது', 'Cut before'), tr('வெட்டலாம் (பீஸ்)', 'Can cut (pcs)')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{p.idle.length === 0 ? <EmptyRow cols={6} text={tr('கையிருப்புத் துணி இல்லை.', 'No fabric in stock.')} /> : p.idle.map((f, i) => (
            <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{f.fabric}</b></td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 700 }}>{m2f(f.meters)}</td><td style={{ ...styles.td, textAlign: 'right', color: f.age > 60 ? '#b91c1c' : undefined }}>{f.age}</td><td style={{ ...styles.td, textAlign: 'right' }}>{f.rate ? money(f.meters * f.rate) : '-'}</td><td style={{ ...styles.td, fontSize: 12 }}>{f.usedBy.join(', ') || <span style={{ color: '#94a3b8' }}>{tr('இன்னும் வெட்டவில்லை', 'not cut yet')}</span>}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 700 }}>{f.canCut || '-'}</td></tr>))}</tbody>
        </TableWrap>
      </>}

      {part === 'speed' && <>
        {note(tr('ஷோரூம் தேவை / ஆர்டருக்கு ஸ்டாக் போதவில்லை, ஆனால் அந்த item ஏற்கனவே உற்பத்தியில் (தையல் / QC / Packing) உள்ளது → புதிதாக வெட்டும் முன் இந்தப் பேட்ச்களை முதலில் முடிக்கச் சொல்லுங்கள். "தேவை" = இந்தப் பேட்ச்சிலிருந்து உடனே வேண்டிய பீஸ். வெட்டும் திட்டம் இவற்றைக் கழித்தே கணக்கிடுகிறது. ⚡ = ஆர்டர் காத்திருக்கிறது.', 'Stock is short for the showrooms / orders, but the item is already in production (stitching / QC / packing) → have these batches finished first, before cutting more. "Needed" = pieces wanted from this batch now. The cutting plan already counts them. ⚡ = an order is waiting.'))}
        <ShareBar doc={{ title: tr(`வேகப்படுத்த வேண்டிய பேட்ச்கள் — ${dmy(d.today)}`, `Batches to speed up — ${dmy(d.today)}`), headers: [tr('பேட்ச்', 'Batch'), tr('Item', 'Item'), tr('நிலை', 'Stage'), tr('தையல்காரர்', 'Tailor'), tr('மொத்தப் பீஸ்', 'Batch pcs'), tr('தேவை (சைஸ்)', 'Needed (sizes)'), tr('நாள்', 'Days')], rows: p.speed.map(s => [s.code, s.name + (s.urgent ? ' ⚡' : ''), s.status, s.tailor, s.pcs, `${s.need} — ${s.sizes}`, s.days]) }} />
        <TableWrap minWidth={860}>
          <thead><tr style={{ background: '#9f1239', color: 'white' }}>{[tr('பேட்ச்', 'Batch'), tr('Item', 'Item'), tr('நிலை', 'Stage'), tr('தையல்காரர்', 'Tailor'), tr('மொத்தப் பீஸ்', 'Batch pcs'), tr('தேவை (சைஸ்)', 'Needed (sizes)'), tr('நாள்', 'Days')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{p.speed.length === 0 ? <EmptyRow cols={7} text={tr('✅ உற்பத்தியில் அவசரமாக முடிக்க வேண்டியது இல்லை.', '✅ Nothing in production needs rushing.')} /> : p.speed.map(s => (
            <tr key={s.code} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{s.code}</td><td style={styles.td}><b>{s.name}</b>{s.urgent && <span style={{ color: '#b91c1c', fontWeight: 800 }}> ⚡</span>}</td><td style={styles.td}>{s.status}</td><td style={styles.td}>{s.tailor}</td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(s.pcs)}</td><td style={{ ...styles.td, fontWeight: 700, color: '#9f1239' }}>{s.need} <span style={{ fontWeight: 400, fontSize: 12, color: '#475569' }}>{s.sizes}</span></td><td style={{ ...styles.td, textAlign: 'right' }}>{s.days}</td></tr>))}</tbody>
        </TableWrap>
      </>}

      {part === 'stuck' && <>
        {note(tr(`${CFG.stuckDays} நாளுக்கு மேல் உற்பத்தியில் (தையல் / QC / Packing) நிற்கும் பேட்ச்கள். ⚡ = அந்த item-க்குப் பற்றாக்குறை உள்ளது — இதை முதலில் முடிக்கச் சொல்லுங்கள்.`, `Batches in production (stitching / QC / packing) for over ${CFG.stuckDays} days. ⚡ = that item is short — get it finished first.`))}
        <ShareBar doc={{ title: tr('உற்பத்தியில் நின்ற பேட்ச்கள்', 'Batches stuck in production'), headers: [tr('பேட்ச்', 'Batch'), tr('Item', 'Item'), tr('நிலை', 'Stage'), tr('தையல்காரர்', 'Tailor'), tr('பீஸ்', 'Pcs'), tr('நாள்', 'Days')], rows: p.stuck.map(s => [s.code, s.name + (s.urgent ? ' ⚡' : ''), s.status, s.tailor, s.pcs, s.days]) }} />
        <TableWrap minWidth={760}>
          <thead><tr style={{ background: '#7f1d1d', color: 'white' }}>{[tr('பேட்ச்', 'Batch'), tr('Item', 'Item'), tr('நிலை', 'Stage'), tr('தையல்காரர்', 'Tailor'), tr('பீஸ்', 'Pcs'), tr('நாள்', 'Days')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{p.stuck.length === 0 ? <EmptyRow cols={6} text={tr('✅ நின்ற பேட்ச் இல்லை.', '✅ Nothing stuck.')} /> : p.stuck.map(s => (
            <tr key={s.code} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{s.code}</td><td style={styles.td}><b>{s.name}</b>{s.urgent && <span style={{ color: '#b91c1c', fontWeight: 800 }}> ⚡</span>}</td><td style={styles.td}>{s.status}</td><td style={styles.td}>{s.tailor}</td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(s.pcs)}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 800, color: '#b91c1c' }}>{s.days}</td></tr>))}</tbody>
        </TableWrap>
      </>}

      {part === 'orders' && <>
        {note(tr('ஒவ்வொரு நிலுவை ஆர்டர் வரியும் (பழைய ஆர்டர் முதலில்): ✅ கோடவுனில் உள்ளது — Packing Slip போடலாம் • 🧵 உற்பத்தியில் உள்ளது • ✂️ வெட்ட வேண்டும் (வெட்டும் திட்டத்தில் ⚡ ஆகச் சேர்ந்துள்ளது).', 'Every open order line (oldest order first): ✅ in the godown — make the Packing Slip • 🧵 in production • ✂️ to cut (added to the cutting plan as ⚡).'))}
        <ShareBar doc={{ title: tr('ஆர்டர் தயார் நிலை', 'Order readiness'), headers: [tr('ஆர்டர்', 'Order'), tr('தேதி', 'Date'), tr('பார்ட்டி', 'Party'), tr('Item', 'Item'), tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs'), tr('நிலை', 'State')], rows: p.orders.map(o => [o.order, dmy(o.date), o.party, o.item, sz(o.size), o.qty, o.note]) }} />
        <TableWrap minWidth={900}>
          <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('ஆர்டர்', 'Order'), tr('தேதி', 'Date'), tr('பார்ட்டி', 'Party'), tr('Item', 'Item'), tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs'), tr('நிலை', 'State')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{p.orders.length === 0 ? <EmptyRow cols={7} text={tr('நிலுவை ஆர்டர் இல்லை.', 'No open orders.')} /> : p.orders.map((o, i) => (
            <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{o.order}</td><td style={styles.td}>{dmy(o.date)}</td><td style={styles.td}>{o.party}</td><td style={styles.td}><b>{o.item}</b></td><td style={{ ...styles.td, fontWeight: 700 }}>{sz(o.size)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{o.qty}</td><td style={{ ...styles.td, fontWeight: 700, color: o.state === 'ready' ? '#166534' : o.state === 'wip' ? '#1d4ed8' : '#b45309' }}>{o.state === 'ready' ? '✅ ' : o.state === 'wip' ? '🧵 ' : '✂️ '}{o.note}</td></tr>))}</tbody>
        </TableWrap>
      </>}
    </div>
  );
}
