import { useState, type ReactNode } from 'react';
import { type ProdPlan, type PrepAlert } from '../lib/prodPlan';
import { CFG, dmy, type PlanData } from '../lib/stockPlan';
import { NO_SIZE } from '../lib/sizeLedger';
import { pcs } from '../lib/helpers';
const money = (n: number) => pcs(Math.round(n));
import ShareBar from '../components/ShareBar';
import { TableWrap, EmptyRow, Loading, styles } from '../components/ui';
import type { Cell } from '../lib/share';
import { tr } from '../lib/i18n';

const sz = (s: string) => (s === NO_SIZE ? '—' : s);
const m2f = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-IN');

/** 🏭 Production plan: what to cut, what fabric to buy, fabric to use first, stuck batches, speed, order readiness */
export default function ProductionPlanTab({ d, p, err }: { d: PlanData; p: ProdPlan | null; err: string }) {
  const [part, setPart] = useState<'cut' | 'speed' | 'fabric' | 'trims' | 'budget' | 'idle' | 'stuck' | 'orders'>('cut');
  const [sup, setSup] = useState('');
  const [mon, setMon] = useState<1 | 2>(1);
  if (err) return <div style={{ color: '#b91c1c' }}>⚠️ {err}</div>;
  if (!p) return <Loading />;

  const go = p.cuts.filter(c => !c.waits), wait = p.cuts.filter(c => c.waits);
  const buyCost = p.fabrics.reduce((a, f) => a + f.cost, 0), buyM = p.fabrics.reduce((a, f) => a + f.buy, 0);
  const buyCost2 = p.fabrics.reduce((a, f) => a + f.cost2, 0), buyM2 = p.fabrics.reduce((a, f) => a + f.buy2, 0);
  const M = p.month; const m1 = `${dmy(M.m1From)} → ${dmy(M.m1To)}`, m2 = `${dmy(M.m2From)} → ${dmy(M.m2To)}`;
  const trimC1 = p.trims.reduce((a, t) => a + t.cost, 0), trimC2 = p.trims.reduce((a, t) => a + t.cost2, 0);
  const spend1 = buyCost + trimC1, spend2 = buyCost2 + trimC2;
  const suppliers = Array.from(new Set(p.fabrics.map(f => f.supplier))).sort();
  const ready = p.orders.filter(o => o.state === 'ready').length;
  const note = (x: ReactNode) => <div style={{ fontSize: 12, color: '#64748b', margin: '6px 0 10px' }}>{x}</div>;
  const two = mon === 2;
  const RR = two ? M.rounds.slice(3, 6) : M.rounds.slice(0, 3);
  const rq = (c: (typeof go)[number]) => (two ? c.rounds2 : c.rounds), lq = (l: (typeof go)[number]['lines'][number]) => (two ? l.r2 : l.r);
  const list = p.cuts.filter(c => (two ? c.m2 : c.total) > 0);
  const monTot = list.reduce((a, c) => a + (two ? c.m2 : c.total), 0);
  const rTot = (i: number) => list.reduce((a, c) => a + rq(c)[i], 0);
  const cutTxt = (i: number) => RR[i].late ? tr('இன்றே வெட்டு', 'cut today') : tr(`${dmy(RR[i].cutBy).slice(0, 5)}-க்குள் வெட்டு`, `cut by ${dmy(RR[i].cutBy).slice(0, 5)}`);
  const rHead = (i: number) => tr(`🚚 ${dmy(RR[i].date).slice(0, 5)} டெஸ்பாட்ச் (${RR[i].pct}%)`, `🚚 ${dmy(RR[i].date).slice(0, 5)} dispatch (${RR[i].pct}%)`);
  const rCell = (c: (typeof go)[number], i: number) => { const t = rq(c)[i]; return t ? `${c.lines.filter(l => lq(l)[i]).map(l => `${sz(l.size)}×${lq(l)[i]}`).join('  ')} = ${t}` : '-'; };
  const cutRows: Cell[][] = list.map(c => [`${c.it.name}${c.urgent ? ' ⚡' : ''}`, rCell(c, 0), rCell(c, 1), rCell(c, 2), two ? c.m2 : c.total, c.fabric || '-', m2f(two ? c.meters2 : c.meters) || '-']);
  const cap = p.perDay * CFG.workDays; const tgt = p.target;
  const step = (n: string, t: string, v: string, c: string, bg: string, k: typeof part) => <button type="button" onClick={() => setPart(k)} style={{ background: bg, border: part === k ? `3px solid ${c}` : '3px solid transparent', borderRadius: 12, padding: '10px 14px', flex: '1 1 220px', textAlign: 'left', cursor: 'pointer' }}><div style={{ fontSize: 13, color: c, fontWeight: 800 }}><span style={{ background: c, color: 'white', borderRadius: 20, padding: '0 8px', marginRight: 6 }}>{n}</span>{t}</div><div style={{ fontSize: 22, fontWeight: 800, color: c }}>{v}</div></button>;
  const chip = (t: string, k: typeof part) => <button type="button" onClick={() => setPart(k)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 12, fontWeight: part === k ? 800 : 500, background: part === k ? '#e2e8f0' : undefined }}>{t}</button>;

  return (
    <div>
      <PrepAlerts alerts={p.alerts} />
      {/* 🎯 the month at a glance */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
        {[1, 2].map(m => <button key={m} type="button" onClick={() => setMon(m as 1 | 2)} style={{ ...styles.secondaryBtn, padding: '6px 14px', fontWeight: 800, background: mon === m ? '#1e3a8a' : undefined, color: mon === m ? 'white' : undefined }}>{tr(`மாதம் ${m}`, `Month ${m}`)} <span style={{ fontWeight: 400, fontSize: 12 }}>({m === 1 ? m1 : m2})</span></button>)}
      </div>
      <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 12, padding: '10px 14px', marginBottom: 10, fontSize: 14 }}>
        🎯 <b>{tr(`மாத உற்பத்தி இலக்கு: ${pcs(tgt.min)} – ${pcs(tgt.max)} பீஸ்`, `Monthly production target: ${pcs(tgt.min)} – ${pcs(tgt.max)} pcs`)}</b> → {tr('இந்த மாதம் வெட்ட:', 'to cut this month:')} <b style={{ fontSize: 20, color: '#166534' }}>{pcs(monTot)}</b> {tr('பீஸ்', 'pcs')}
        <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>{tr(`ஸ்டாக் தேவைக் கணக்கு மட்டும் ${pcs(two ? tgt.need2 : tgt.need1)} பீஸ்; மீதி இலக்கை அடைய, நன்றாக விற்கும் item-களுக்கு அவற்றின் சைஸ் விகிதப்படி பிரிக்கப்பட்டது. இலக்கை ⚙️ விதிகளில் மாற்றலாம்.`, `The stock need alone is ${pcs(two ? tgt.need2 : tgt.need1)} pcs; the rest of the target is shared over the best sellers by their size curve. Change the target in ⚙️ Rules.`)}</div>
        {cap > 0 && cap < monTot && <div style={{ fontSize: 13, color: '#b91c1c', fontWeight: 700, marginTop: 4 }}>⚠️ {tr(`இப்போதைய கட்டிங் வேகம் நாளுக்கு ~${Math.round(p.perDay)} பீஸ் (மாதம் ~${pcs(Math.round(cap))}). இலக்குக்கு நாளுக்கு ~${pcs(Math.ceil(monTot / CFG.workDays))} பீஸ் வேண்டும் — கட்டிங் / தையல் ஆட்களைக் கூட்ட வேண்டும்.`, `Cutting pace now ~${Math.round(p.perDay)} pcs a day (~${pcs(Math.round(cap))} a month). The target needs ~${pcs(Math.ceil(monTot / CFG.workDays))} a day — add cutting / stitching hands.`)}</div>}
      </div>

      {/* the 3 steps, in order */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
        {step('1', tr('வேகப்படுத்து — ஏற்கனவே உற்பத்தியில்', 'Speed up — already in production'), `${p.speed.length} ${tr('பேட்ச்', 'batches')} • ${pcs(p.speed.reduce((a, x) => a + x.need, 0))}`, '#be123c', '#ffe4e6', 'speed')}
        {step('2', tr('வெட்டு — டெஸ்பாட்ச் வாரி', 'Cut — by dispatch'), `${pcs(monTot)} ${tr('பீஸ்', 'pcs')}`, '#b45309', '#fef3c7', 'cut')}
        {step('3', tr('வாங்கு — துணி + டிரிம்ஸ்', 'Buy — fabric + trims'), `${m2f(two ? buyM2 : buyM)} m • ₹${money(Math.round(two ? spend2 : spend1))}`, '#1d4ed8', '#dbeafe', 'fabric')}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12, fontSize: 12, color: '#64748b' }}>
        {tr('மேலும்:', 'More:')} {chip(tr('🔘 டிரிம்ஸ்', '🔘 Trims'), 'trims')} {chip(tr('💰 பட்ஜெட்', '💰 Budget'), 'budget')} {chip(tr(`📦 கையிருப்புத் துணி (${p.idle.length})`, `📦 Fabric in stock (${p.idle.length})`), 'idle')} {chip(tr(`⏱️ நின்றவை (${p.stuck.length})`, `⏱️ Stuck (${p.stuck.length})`), 'stuck')} {chip(tr(`🧾 ஆர்டர் (${ready}/${p.orders.length})`, `🧾 Orders (${ready}/${p.orders.length})`), 'orders')}
      </div>
      {p.noSheet.length > 0 && <details style={{ fontSize: 12, color: '#b45309', marginBottom: 8 }}><summary style={{ cursor: 'pointer' }}>≈ {tr(`${p.noSheet.length} item-க்கு Cost Sheet இல்லை — அதே மாடலின் சராசரித் துணி அளவு / ரேட் பயன்படுத்தப்பட்டது. துல்லியமாக வேண்டுமென்றால் Cost Sheet சேர்க்கவும் (பார்க்க ▸)`, `${p.noSheet.length} items have no Cost Sheet — the same model’s average fabric / rate is used. Add Cost Sheets for exact figures (see ▸)`)}</summary><b>{p.noSheet.join(', ')}</b></details>}

      {part === 'cut' && <>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>{[0, 1, 2].map(i => <div key={i} style={{ flex: '1 1 200px', background: RR[i].late ? '#fee2e2' : '#eef2ff', borderRadius: 10, padding: '8px 12px' }}><div style={{ fontWeight: 800, color: '#3730a3' }}>{rHead(i)}</div><div style={{ fontSize: 20, fontWeight: 800 }}>{pcs(rTot(i))} {tr('பீஸ்', 'pcs')}</div><div style={{ fontSize: 12, fontWeight: 700, color: RR[i].late ? '#b91c1c' : '#475569' }}>✂️ {cutTxt(i)}</div></div>)}</div>
        {note(tr(`ஒவ்வொரு டெஸ்பாட்ச்சுக்கும் அந்த நாளுக்கு ${CFG.prodLead} நாள் முன் வெட்ட வேண்டும் (கட்டிங் → Ready). ⚡ = ஆர்டருக்குப் பற்றாக்குறை (முதல் டெஸ்பாட்ச்சிலேயே). ஒரு item-ன் மீது மவுஸ் வைத்தால் ஏன் இந்த எண் என்று காட்டும்.`, `Cut ${CFG.prodLead} days before each dispatch (cutting → Ready). ⚡ = orders short (in the first dispatch). Hover an item to see why.`))}
        <ShareBar doc={{ title: tr(`வெட்டும் திட்டம் — மாதம் ${mon} (${two ? m2 : m1})`, `Cutting plan — month ${mon} (${two ? m2 : m1})`), headers: [tr('Item', 'Item'), `${rHead(0)} — ${cutTxt(0)}`, `${rHead(1)} — ${cutTxt(1)}`, `${rHead(2)} — ${cutTxt(2)}`, tr('மொத்தம்', 'Total'), tr('துணி', 'Fabric'), tr('மீட்டர்', 'Meters')], rows: cutRows, summary: tr(`மொத்தம் ${pcs(monTot)} பீஸ்`, `Total ${pcs(monTot)} pcs`) }} />
        <TableWrap minWidth={900}>
          <thead><tr style={{ background: '#78350f', color: 'white' }}>{[tr('Item', 'Item'), rHead(0), rHead(1), rHead(2), tr('மொத்தம்', 'Total'), tr('துணி (மீ)', 'Fabric (m)')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{list.length === 0 ? <EmptyRow cols={6} text={tr('இந்த மாதம் வெட்ட வேண்டியது இல்லை.', 'Nothing to cut this month.')} /> : list.map(c => (
            <tr key={c.it.key} style={{ borderBottom: '1px solid #e2e8f0', verticalAlign: 'top' }}>
              <td style={styles.td} title={c.lines.map(l => tr(`${sz(l.size)}: ஷோரூம் + பாதுகாப்பு ${l.target}${l.orders ? ` + ஆர்டர் ${l.orders}` : ''} • இருப்பு ${l.have}${l.wip ? ` + உற்பத்தியில் ${l.wip}` : ''} • நாளுக்கு ${l.rate.toFixed(1)} விற்கிறது`, `${sz(l.size)}: showrooms + safety ${l.target}${l.orders ? ` + orders ${l.orders}` : ''} • have ${l.have}${l.wip ? ` + in production ${l.wip}` : ''} • ${l.rate.toFixed(1)} sold a day`)).join('\n')}><b>{c.it.name}</b>{c.urgent && <span style={{ color: '#b91c1c', fontWeight: 800 }}> ⚡</span>}<div style={{ fontSize: 11, color: '#64748b' }}>{c.it.model} · {c.it.design}</div></td>
              {[0, 1, 2].map(i => <td key={i} style={{ ...styles.td, fontSize: 12 }}>{rq(c)[i] ? <><b style={{ fontSize: 15 }}>{rq(c)[i]}</b><div style={{ color: '#475569' }}>{c.lines.filter(l => lq(l)[i]).map(l => `${sz(l.size)}×${lq(l)[i]}`).join('  ')}</div></> : <span style={{ color: '#cbd5e1' }}>-</span>}</td>)}
              <td style={{ ...styles.td, textAlign: 'right', fontWeight: 800, fontSize: 16 }}>{pcs(two ? c.m2 : c.total)}</td>
              <td style={{ ...styles.td, fontSize: 12 }}>{(two ? c.meters2 : c.meters) ? <b>{m2f(two ? c.meters2 : c.meters)}</b> : '-'}{c.noSheet && (two ? c.meters2 : c.meters) ? <span title={tr('சராசரி அளவு', 'average')} style={{ color: '#b45309' }}> ≈</span> : null}<div style={{ color: '#64748b' }}>{c.fabric || tr('துணி பதிவில்லை', 'fabric not recorded')}</div></td>
            </tr>))}</tbody>
        </TableWrap>
        {!two && wait.length > 0 && <div style={{ marginTop: 10, fontSize: 13, color: '#475569' }}>⏸️ <b>{tr(`இந்த மாதம் வெட்டவில்லை (${CFG.minBatch} பீஸுக்குக் குறைவு / இலக்கு நிரம்பியது):`, `Not cut this month (under ${CFG.minBatch} pcs / target full):`)}</b> {wait.map(c => `${c.it.name} (${c.needPcs})`).join(' • ')}</div>}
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

/** ⏰ cloth must be in the godown CFG.clothDays before a dispatch day, cut parts ready CFG.cutDays before — red once that day is passed */
export function PrepAlerts({ alerts, compact }: { alerts: PrepAlert[]; compact?: boolean }) {
  const [open, setOpen] = useState(!compact);
  const cloth = alerts.filter(a => a.kind === 'cloth' && !a.unknown), cut = alerts.filter(a => a.kind === 'cut'), unk = alerts.filter(a => a.unknown);
  if (!alerts.length) return <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 12, padding: '8px 14px', marginBottom: 10, fontSize: 13, color: '#166534', fontWeight: 700 }}>✅ {tr(`அடுத்த டெஸ்பாட்ச்சுகளுக்குத் துணி (${CFG.clothDays} நாள் முன்), வெட்டிய பாகங்கள் (${CFG.cutDays} நாள் முன்) — எச்சரிக்கை இல்லை`, `Cloth (${CFG.clothDays} days ahead) and cut parts (${CFG.cutDays} days ahead) for the next dispatches — no alerts`)}</div>;
  const red = alerts.filter(a => a.left < 0 && !a.unknown).length;
  const when = (a: PrepAlert) => (a.left < 0 ? tr(`${-a.left} நாள் தாமதம்`, `${-a.left} days late`) : a.left === 0 ? tr('இன்றே கடைசி', 'today is the last day') : tr(`${a.left} நாளில்`, `in ${a.left} days`));
  const grp = (title: string, xs: PrepAlert[], c: string, cell: (a: PrepAlert) => ReactNode) => xs.length > 0 && <div style={{ marginTop: 8 }}><b style={{ color: c }}>{title} ({xs.length})</b>
    <TableWrap minWidth={620}><thead><tr style={{ background: c, color: 'white' }}>{[tr('நிலை', 'Status'), tr('டெஸ்பாட்ச்', 'Dispatch'), 'Item', tr('என்ன குறை', 'What is missing')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
      <tbody>{xs.map((a, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0', background: a.left < 0 ? '#fef2f2' : '#fffbeb' }}><td style={{ ...styles.td, fontWeight: 800, color: a.left < 0 ? '#b91c1c' : '#b45309', whiteSpace: 'nowrap' }}>{a.left < 0 ? '🔴' : '🟠'} {when(a)}<div style={{ fontSize: 11, fontWeight: 400, color: '#64748b' }}>{tr(`கடைசி நாள் ${dmy(a.by)}`, `last day ${dmy(a.by)}`)}</div></td><td style={styles.td}>{dmy(a.dispatch)} ({a.pct}%)</td><td style={styles.td}>{a.item}</td><td style={styles.td}>{cell(a)}</td></tr>)}</tbody></TableWrap></div>;
  return (
    <div style={{ border: `2px solid ${red ? '#b91c1c' : '#d97706'}`, background: red ? '#fff1f2' : '#fffbeb', borderRadius: 12, padding: '10px 14px', marginBottom: 10 }}>
      <button type="button" onClick={() => setOpen(!open)} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontWeight: 800, fontSize: 15, color: red ? '#b91c1c' : '#b45309', textAlign: 'left' }}>
        ⏰ {tr(`முன்னெச்சரிக்கை: துணி இல்லை ${new Set(cloth.map(a => a.item + a.dispatch)).size} • வெட்டவில்லை ${new Set(cut.map(a => a.item + a.dispatch)).size}${unk.length ? ` • துணி பதிவில்லை ${unk.length}` : ''}`, `Alerts: cloth missing ${new Set(cloth.map(a => a.item + a.dispatch)).size} • not cut ${new Set(cut.map(a => a.item + a.dispatch)).size}${unk.length ? ` • fabric not recorded ${unk.length}` : ''}`)}{red ? tr(` — ${red} தாமதம்`, ` — ${red} late`) : ''} {open ? '▴' : '▾'}
      </button>
      <div style={{ fontSize: 12, color: '#475569' }}>{tr(`விதி: டெஸ்பாட்ச்சுக்கு ${CFG.clothDays} நாள் முன் துணி கோடவுனில், ${CFG.cutDays} நாள் முன் வெட்டிய பாகங்கள் தயார். 3 நாள் முன்பே 🟠, நாள் கடந்தால் 🔴.`, `Rule: cloth in the godown ${CFG.clothDays} days before a dispatch, cut parts ready ${CFG.cutDays} days before. 🟠 from 3 days ahead, 🔴 once the day has passed.`)}</div>
      {open && <>
        {grp(tr('🧵 துணி இல்லை — வாங்க / வரவழைக்க', '🧵 Cloth missing — buy / get it in'), cloth, '#9a3412', a => <>{a.fabric}: {tr(`${m2f(a.meters)} மீ தேவை, ${m2f(a.short)} மீ குறைவு`, `${m2f(a.meters)} m needed, ${m2f(a.short)} m short`)} <span style={{ color: '#64748b' }}>({pcs(a.pcs)} {tr('பீஸ்', 'pcs')})</span></>)}
        {grp(tr('❓ துணி பதிவில்லை — ஸ்டாக் சரிபார்க்க முடியவில்லை (கட்டிங்கில் / Cost Sheet-ல் துணியைப் பதியவும்)', '❓ Fabric not recorded — stock cannot be checked (record the fabric in Cutting / Cost Sheet)'), unk, '#64748b', a => tr(`${m2f(a.meters)} மீ தேவை — கோடவுனில் உள்ளதா என்று பார்க்கவும்`, `${m2f(a.meters)} m needed — check the godown`) as ReactNode)}
        {grp(tr('✂️ இன்னும் வெட்டவில்லை', '✂️ Not cut yet'), cut, '#b45309', a => tr(`${pcs(a.pcs)} பீஸ் வெட்ட வேண்டும் (${a.fabric})`, `${pcs(a.pcs)} pcs still to cut (${a.fabric})`))}
        <ShareBar doc={{ title: tr('⏰ உற்பத்தி முன்னெச்சரிக்கை', '⏰ Production alerts'), headers: [tr('வகை', 'Kind'), tr('நிலை', 'Status'), tr('கடைசி நாள்', 'Last day'), tr('டெஸ்பாட்ச்', 'Dispatch'), 'Item', tr('துணி', 'Fabric'), tr('பீஸ்', 'Pcs'), tr('குறைவு மீ', 'Short m')], rows: alerts.map(a => [a.unknown ? tr('துணி பதிவில்லை', 'Fabric not recorded') : a.kind === 'cloth' ? tr('துணி', 'Cloth') : tr('வெட்டு', 'Cut'), when(a), dmy(a.by), dmy(a.dispatch), a.item, a.fabric, a.pcs, a.kind === 'cloth' && !a.unknown ? m2f(a.short) : '-']) }} />
      </>}
    </div>
  );
}
