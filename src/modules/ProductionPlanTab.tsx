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
const m2 = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-IN');

/** 🏭 Production plan: what to cut, what fabric to buy, fabric to use first, stuck batches, speed, order readiness */
export default function ProductionPlanTab({ d }: { d: PlanData }) {
  const [p, setP] = useState<ProdPlan | null>(null);
  const [err, setErr] = useState('');
  const [part, setPart] = useState<'cut' | 'fabric' | 'idle' | 'stuck' | 'orders'>('cut');
  useEffect(() => { let alive = true; setP(null); buildProdPlan(d).then(x => { if (alive) setP(x); }).catch(e => { if (alive) setErr(errMsg(e)); }); return () => { alive = false; }; }, [d]);
  if (err) return <div style={{ color: '#b91c1c' }}>⚠️ {err}</div>;
  if (!p) return <Loading />;

  const go = p.cuts.filter(c => !c.waits), wait = p.cuts.filter(c => c.waits);
  const buyCost = p.fabrics.reduce((a, f) => a + f.cost, 0), buyM = p.fabrics.reduce((a, f) => a + f.buy, 0);
  const ready = p.orders.filter(o => o.state === 'ready').length;
  const box = (t: string, v: string, c: string, bg: string, k: typeof part) => <button type="button" onClick={() => setPart(k)} style={{ background: bg, border: part === k ? `3px solid ${c}` : '3px solid transparent', borderRadius: 12, padding: '10px 14px', flex: '1 1 170px', textAlign: 'left', cursor: 'pointer' }}><div style={{ fontSize: 12, color: c, fontWeight: 700 }}>{t}</div><div style={{ fontSize: 22, fontWeight: 800, color: c }}>{v}</div></button>;
  const note = (x: ReactNode) => <div style={{ fontSize: 12, color: '#64748b', margin: '6px 0 10px' }}>{x}</div>;

  // cut plan rows
  const cutRows: Cell[][] = []; const cutBold: number[] = [];
  go.forEach(c => { cutBold.push(cutRows.length); cutRows.push([`${c.it.name}${c.urgent ? ' ⚡' : ''}`, c.lines.map(l => `${sz(l.size)}×${l.cut}`).join('  '), c.total, c.fabric || '-', c.meters ? m2(c.meters) : '-']); });

  return (
    <div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        {box(tr('✂️ வெட்ட வேண்டியவை', '✂️ To cut'), `${pcs(go.reduce((a, c) => a + c.total, 0))} ${tr('பீஸ்', 'pcs')}`, '#b45309', '#fef3c7', 'cut')}
        {box(tr('🧵 வாங்க வேண்டிய துணி', '🧵 Fabric to buy'), `${m2(buyM)} m${buyCost ? ` • ₹${money(buyCost)}` : ''}`, '#1d4ed8', '#dbeafe', 'fabric')}
        {box(tr('📦 கையிருப்புத் துணி', '📦 Fabric in stock'), `${p.idle.length}`, '#0f766e', '#ccfbf1', 'idle')}
        {box(tr('⏱️ உற்பத்தியில் நின்றவை', '⏱️ Stuck in production'), `${p.stuck.length}`, '#991b1b', '#fee2e2', 'stuck')}
        {box(tr('🧾 ஆர்டர் தயார் நிலை', '🧾 Order readiness'), `${ready} / ${p.orders.length}`, '#334155', '#e2e8f0', 'orders')}
      </div>
      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>
        ⏳ {p.days !== null ? tr(`இந்தத் திட்டம் (${pcs(p.planPcs)} பீஸ்) இப்போதைய வேகத்தில் (நாளுக்கு ~${Math.round(p.perDay)} பீஸ் கட்டிங், கடந்த 60 நாள்) சுமார் ${p.days} நாள் ஆகும்.`, `This plan (${pcs(p.planPcs)} pcs) takes about ${p.days} days at the current pace (~${Math.round(p.perDay)} pcs cut a day, last 60 days).`) : tr('உற்பத்தி வேகம் கணக்கிட கடந்த 60 நாளில் கட்டிங் பதிவு இல்லை.', 'No cutting in the last 60 days to work out the pace.')}
        {p.noSheet.length > 0 && <div style={{ color: '#b45309', marginTop: 4 }}>⚠️ {tr('Cost Sheet இல்லாத மாடல் — துணி அளவு கணக்கிட முடியவில்லை:', 'No Cost Sheet — fabric not worked out for:')} <b>{p.noSheet.join(', ')}</b> {tr('(காஸ்டிங் & விலை நிர்ணயம்-ல் சேர்க்கவும்)', '(add it in Costing & Rate Fixer)')}</div>}
      </div>

      {part === 'cut' && <>
        {note(tr(`ஒவ்வொரு தொடரும் (🟢 / 🆕) உற்பத்தி item-க்கும், சைஸ் வாரியாக: தேவை = அதை வைத்திருக்கும் ஷோரூம்களின் வழக்கமான அளவு + கோடவுன் பாதுகாப்பு இருப்பு ${CFG.safetyPcs} + நிலுவை ஆர்டர்; இருப்பது = கோடவுன் + ஷோரூம் + உற்பத்தியில். வெட்டுவது = தேவை − இருப்பது, ${CFG.cutLot}-ன் மடங்காக. ${CFG.minBatch} பீஸுக்குக் குறைவான item காத்திருக்கும் (ஆர்டர் இல்லையென்றால்). ⚡ = ஆர்டருக்குப் பற்றாக்குறை.`, `For every running (🟢 / 🆕) own item, size-wise: need = what the showrooms carrying it usually hold + godown safety stock ${CFG.safetyPcs} + open orders; have = godown + showrooms + in production. Cut = need − have, in multiples of ${CFG.cutLot}. Items under ${CFG.minBatch} pcs wait (unless orders are short). ⚡ = orders short.`))}
        <ShareBar doc={{ title: tr(`வெட்டும் திட்டம் — ${dmy(d.today)}`, `Cutting plan — ${dmy(d.today)}`), headers: [tr('Item', 'Item'), tr('சைஸ் × பீஸ்', 'Size × Pcs'), tr('மொத்தம்', 'Total'), tr('துணி', 'Fabric'), tr('மீட்டர்', 'Meters')], rows: cutRows, boldRows: cutBold }} />
        <TableWrap minWidth={900}>
          <thead><tr style={{ background: '#78350f', color: 'white' }}>{[tr('Item', 'Item'), tr('சைஸ் வாரி: வெட்டு (தேவை / ஆர்டர் / இருப்பு / உற்பத்தியில்)', 'Size-wise: cut (need / orders / have / in production)'), tr('மொத்தம்', 'Total'), tr('துணி', 'Fabric'), tr('மீட்டர்', 'Meters')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{go.length === 0 ? <EmptyRow cols={5} text={tr('இப்போது வெட்ட வேண்டியது இல்லை.', 'Nothing to cut now.')} /> : go.map(c => (
            <tr key={c.it.key} style={{ borderBottom: '1px solid #e2e8f0', verticalAlign: 'top' }}>
              <td style={styles.td}><b>{c.it.name}</b>{c.urgent && <span style={{ color: '#b91c1c', fontWeight: 800 }}> ⚡</span>}<div style={{ fontSize: 11, color: '#64748b' }}>{c.it.model} · {c.it.design}</div></td>
              <td style={{ ...styles.td, fontSize: 12 }}>{c.lines.map(l => <div key={l.size} style={{ display: 'inline-block', background: '#fef3c7', borderRadius: 8, padding: '3px 8px', margin: 2 }}><b style={{ fontSize: 14 }}>{sz(l.size)} × {l.cut}</b><div style={{ fontSize: 10, color: '#78350f' }}>{l.target}{l.orders ? ` + ${l.orders}` : ''} / {l.have}{l.wip ? ` + ${l.wip}` : ''}</div></div>)}</td>
              <td style={{ ...styles.td, textAlign: 'right', fontWeight: 800, fontSize: 16 }}>{pcs(c.total)}</td>
              <td style={{ ...styles.td, fontSize: 12 }}>{c.fabric || <span style={{ color: '#94a3b8' }}>{tr('பதிவில்லை', 'not recorded')}</span>}</td>
              <td style={{ ...styles.td, textAlign: 'right' }}>{c.meters ? m2(c.meters) : c.noSheet ? <span style={{ color: '#b45309', fontSize: 11 }}>{tr('Cost Sheet இல்லை', 'no Cost Sheet')}</span> : '-'}</td>
            </tr>))}</tbody>
        </TableWrap>
        {wait.length > 0 && <div style={{ marginTop: 10, fontSize: 13, color: '#475569' }}>⏸️ <b>{tr(`காத்திருப்பவை (${CFG.minBatch} பீஸுக்குக் குறைவு — அடுத்த கட்டிங்கில் சேர்க்கவும்):`, `Waiting (under ${CFG.minBatch} pcs — add to the next cutting):`)}</b> {wait.map(c => `${c.it.name} (${c.total})`).join(' • ')}</div>}
      </>}

      {part === 'fabric' && <>
        {note(tr('வெட்டும் திட்டம் × Cost Sheet-ல் சைஸ் வாரி துணி அளவு = தேவை. கையிருப்பைக் கழித்து வாங்க வேண்டியது. ரேட் = அந்தத் துணியின் கடைசி வாங்கு ரேட்.', 'Cutting plan × size-wise consumption from the Cost Sheet = need. Less fabric in stock = to buy. Rate = the last purchase rate of that fabric.'))}
        <ShareBar doc={{ title: tr(`துணி வாங்கும் பட்டியல் — ${dmy(d.today)}`, `Fabric purchase list — ${dmy(d.today)}`), headers: [tr('துணி', 'Fabric'), tr('தேவை (மீ)', 'Need (m)'), tr('கையிருப்பு (மீ)', 'In stock (m)'), tr('வாங்க (மீ)', 'Buy (m)'), tr('ரேட்', 'Rate'), tr('தொகை', 'Amount'), tr('எந்த item-க்கு', 'For items')], rows: p.fabrics.map(f => [f.fabric, m2(f.need), m2(f.stock), m2(f.buy), f.rate ? money(f.rate) : '-', f.cost ? money(f.cost) : '-', f.items.join(', ')]) }} />
        <TableWrap minWidth={900}>
          <thead><tr style={{ background: '#1e3a8a', color: 'white' }}>{[tr('துணி', 'Fabric'), tr('தேவை (மீ)', 'Need (m)'), tr('கையிருப்பு (மீ)', 'In stock (m)'), tr('வாங்க (மீ)', 'Buy (m)'), tr('ரேட்', 'Rate'), tr('தொகை ₹', 'Amount ₹'), tr('எந்த item-க்கு', 'For items')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{p.fabrics.length === 0 ? <EmptyRow cols={7} text={tr('வாங்க வேண்டிய துணி இல்லை.', 'No fabric to buy.')} /> : p.fabrics.map(f => (
            <tr key={f.fabric} style={{ borderBottom: '1px solid #e2e8f0' }}>
              <td style={styles.td}><b>{f.fabric}</b></td><td style={{ ...styles.td, textAlign: 'right' }}>{m2(f.need)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{m2(f.stock)}</td>
              <td style={{ ...styles.td, textAlign: 'right', fontWeight: 800, color: f.buy ? '#1d4ed8' : '#16a34a' }}>{f.buy ? m2(f.buy) : tr('✅ போதும்', '✅ enough')}</td>
              <td style={{ ...styles.td, textAlign: 'right' }}>{f.rate ? money(f.rate) : '-'}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 700 }}>{f.cost ? money(f.cost) : '-'}</td>
              <td style={{ ...styles.td, fontSize: 12 }}>{f.items.join(', ')}</td>
            </tr>))}</tbody>
        </TableWrap>
      </>}

      {part === 'idle' && <>
        {note(tr('கையிருப்பில் உள்ள துணி, பழையது முதலில். புதிதாக வாங்குவதற்கு முன் இதை வெட்டுங்கள். "முன்பு வெட்டியது" = இந்தத் துணியில் முன்பு வெட்டிய item-கள்; "வெட்டலாம்" = அவற்றின் சராசரி துணி அளவில் தோராயப் பீஸ்.', 'Fabric in stock, oldest first. Cut this before buying more. "Cut before" = items made from it; "can cut" = approx. pieces at their average consumption.'))}
        <ShareBar doc={{ title: tr('கையிருப்புத் துணி — முதலில் பயன்படுத்த', 'Fabric in stock — use first'), headers: [tr('துணி', 'Fabric'), tr('மீட்டர்', 'Meters'), tr('நாள்', 'Days'), tr('மதிப்பு', 'Value'), tr('முன்பு வெட்டியது', 'Cut before'), tr('வெட்டலாம் (பீஸ்)', 'Can cut (pcs)')], rows: p.idle.map(f => [f.fabric, m2(f.meters), f.age, f.rate ? money(f.meters * f.rate) : '-', f.usedBy.join(', ') || '-', f.canCut || '-']) }} />
        <TableWrap minWidth={820}>
          <thead><tr style={{ background: '#115e59', color: 'white' }}>{[tr('துணி', 'Fabric'), tr('மீட்டர்', 'Meters'), tr('நாள்', 'Days'), tr('மதிப்பு ₹', 'Value ₹'), tr('முன்பு வெட்டியது', 'Cut before'), tr('வெட்டலாம் (பீஸ்)', 'Can cut (pcs)')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{p.idle.length === 0 ? <EmptyRow cols={6} text={tr('கையிருப்புத் துணி இல்லை.', 'No fabric in stock.')} /> : p.idle.map((f, i) => (
            <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{f.fabric}</b></td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 700 }}>{m2(f.meters)}</td><td style={{ ...styles.td, textAlign: 'right', color: f.age > 60 ? '#b91c1c' : undefined }}>{f.age}</td><td style={{ ...styles.td, textAlign: 'right' }}>{f.rate ? money(f.meters * f.rate) : '-'}</td><td style={{ ...styles.td, fontSize: 12 }}>{f.usedBy.join(', ') || <span style={{ color: '#94a3b8' }}>{tr('இன்னும் வெட்டவில்லை', 'not cut yet')}</span>}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 700 }}>{f.canCut || '-'}</td></tr>))}</tbody>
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
