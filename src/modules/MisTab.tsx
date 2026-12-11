import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { fetchAll, errMsg } from '../lib/supabase';
import { num, pcs, todayStr } from '../lib/helpers';
import { loadBatchNames, nameFor } from '../lib/batchNames';
import { loadSlips, type PackingSlip } from '../lib/packingSlip';
import { loadCostSheets, modelKey, type CostSheet } from '../lib/costSheets';
import { CFG, dmy, nextRounds, norm, type PlanData, type PlanItem } from '../lib/stockPlan';
import ShareBar from '../components/ShareBar';
import { TableWrap, EmptyRow, Loading, styles } from '../components/ui';
import type { Cell } from '../lib/share';
import { tr } from '../lib/i18n';

/**
 * 📈 Production MIS — the month's management reports, built only from what the ERP records:
 * cutting batches, Packing Slips (pieces leaving the godown), the Stock Plan items (stock, age, price) and Cost Sheets.
 * Money reports (receivables / bank) are deliberately not here — this is the production software.
 */
const rs = (n: number) => pcs(Math.round(n));
const daysAgo = (d: string) => (d ? Math.round((new Date(todayStr() + 'T00:00:00').getTime() - new Date(d.slice(0, 10) + 'T00:00:00').getTime()) / 86400000) : 9999);
const priceOf = (it: PlanItem) => { const p = Object.values(it.sizes).map(c => c.price).filter(x => x > 0); return p.length ? p.reduce((a, b) => a + b, 0) / p.length : 0; };
type Part = 'target' | 'sell' | 'abc' | 'age' | 'shops' | 'fabric' | 'dispatch';

export default function MisTab({ d }: { d: PlanData }) {
  const [raw, setRaw] = useState<{ cut: any[]; slips: PackingSlip[]; names: Record<string, string>; sheets: Record<string, CostSheet> } | null>(null);
  const [err, setErr] = useState('');
  const [part, setPart] = useState<Part>('target');
  const [win, setWin] = useState(30);
  useEffect(() => {
    let alive = true;
    Promise.all([
      fetchAll('pommys_cutting_batches', 'batch_code,product_model,total_pieces,created_at,selected_fabrics_json').catch(() => [] as any[]),
      loadSlips().catch(() => [] as PackingSlip[]), loadBatchNames().catch(() => ({} as Record<string, string>)), loadCostSheets().catch(() => ({} as Record<string, CostSheet>))
    ]).then(([cut, slips, names, sheets]) => { if (alive) setRaw({ cut: cut as any[], slips: (slips as PackingSlip[]).filter(s => !s.void), names: names as Record<string, string>, sheets: sheets as Record<string, CostSheet> }); }).catch(e => { if (alive) setErr(errMsg(e)); });
    return () => { alive = false; };
  }, []);

  const R = useMemo(() => {
    if (!raw) return null;
    const byKey = new Map(d.items.map(it => [it.key, it]));
    const ln = d.items.filter(it => it.key.startsWith('P:')).map(it => ({ n: it.key.slice(2), it })).sort((a, b) => b.n.length - a.n.length);
    const itemOfBatch = (b: string) => { const nn = norm(nameFor(raw.names, b) || ''); return nn ? byKey.get('P:' + nn) || ln.find(x => nn.startsWith(x.n))?.it : undefined; };
    const today = todayStr(); const month = today.slice(0, 7);

    // 1) production vs target (pieces cut, calendar month)
    const cutMonth = raw.cut.filter(c => String(c.created_at || '').slice(0, 7) === month);
    const cutPcs = cutMonth.reduce((a, c) => a + num(c.total_pieces), 0);
    const dayOfMonth = +today.slice(8, 10); const daysInMonth = new Date(+today.slice(0, 4), +today.slice(5, 7), 0).getDate();
    const workPerDay = CFG.workDays / 30; const workedDays = Math.max(1, Math.round(dayOfMonth * workPerDay)); const leftDays = Math.max(0, Math.round((daysInMonth - dayOfMonth) * workPerDay));
    const daily = new Map<string, number>(); raw.cut.filter(c => daysAgo(String(c.created_at || '')) < 30).forEach(c => { const k = String(c.created_at).slice(0, 10); daily.set(k, (daily.get(k) || 0) + num(c.total_pieces)); });
    const byModel = new Map<string, number>(); cutMonth.forEach(c => { const k = nameFor(raw.names, String(c.batch_code)) || String(c.product_model || '-'); byModel.set(k, (byModel.get(k) || 0) + num(c.total_pieces)); });

    // pieces leaving the godown (bills + showroom sends) per item in the window
    const outBy = new Map<string, number>(); const outWin = (days: number) => { const m = new Map<string, number>(); raw.slips.filter(s => s.kind !== 'Return' && daysAgo(s.date) < days).forEach(s => s.lines.forEach(l => { const it = itemOfBatch(l.batch); const k = it ? it.key : `?${l.model}`; m.set(k, (m.get(k) || 0) + num(l.qty)); })); return m; };
    outWin(win).forEach((v, k) => outBy.set(k, v));

    // 2) sell-through + weeks of cover
    const sell = d.items.map(it => { const out = outBy.get(it.key) || 0; const g = it.godownPcs; const st = g + out > 0 ? (out / (g + out)) * 100 : 0; const perWeek = (out / win) * 7; return { it, out, stock: g, st, weeks: perWeek > 0 ? g / perWeek : Infinity }; }).filter(x => x.out > 0 || x.stock > 0);

    // 3) ABC on the value that left the godown (last 90 days)
    const out90 = outWin(90);
    const val = d.items.map(it => ({ it, v: (out90.get(it.key) || 0) * priceOf(it), q: out90.get(it.key) || 0 })).filter(x => x.v > 0).sort((a, b) => b.v - a.v);
    const totV = val.reduce((a, x) => a + x.v, 0); let run = 0;
    const abc = val.map(x => { run += x.v; const cls = run <= totV * 0.8 || run - x.v === 0 ? 'A' : run <= totV * 0.95 ? 'B' : 'C'; return { ...x, cls }; });
    const abcSum = (['A', 'B', 'C'] as const).map(c => { const xs = abc.filter(x => x.cls === c); return { c, n: xs.length, v: xs.reduce((a, x) => a + x.v, 0), stock: xs.reduce((a, x) => a + x.it.total, 0) }; });
    const noMove = d.items.filter(it => !out90.get(it.key) && it.total > 0);

    // 4) stock age buckets (pieces whose cutting date is known; showroom / opening stock age unknown)
    const B = [{ t: '0-30', lo: 0, hi: 30 }, { t: '31-60', lo: 31, hi: 60 }, { t: '61-90', lo: 61, hi: 90 }, { t: '91-180', lo: 91, hi: 180 }, { t: '180+', lo: 181, hi: 99999 }];
    const age = B.map(b => ({ ...b, pcs: 0, v: 0 })); const unknown = { pcs: 0, v: 0 };
    d.items.forEach(it => { const p = priceOf(it); it.parts.forEach(x => { if (x.age === null || !x.known) { unknown.pcs += x.pcs; unknown.v += x.pcs * p; return; } const b = age.find(a => x.age! >= a.lo && x.age! <= a.hi)!; b.pcs += x.pcs; b.v += x.pcs * p; }); });

    // 5) showrooms: stock held vs pieces sent to them
    const sentTo = new Map<string, number>(); raw.slips.filter(s => s.kind === 'Showroom' && daysAgo(s.date) < win).forEach(s => { const p = norm(s.party); const sh = d.shops.find(x => { const n = norm(x); return n === p || p.includes(n) || n.includes(p); }) || s.party; sentTo.set(norm(sh), (sentTo.get(norm(sh)) || 0) + s.lines.reduce((a, l) => a + num(l.qty), 0)); });
    const showSlips = raw.slips.filter(s => s.kind === 'Showroom').length;
    const shops = d.shops.map(sh => { const stock = d.items.reduce((a, it) => a + Object.values(it.sizes).reduce((x, c) => x + (c.shops[sh] || 0), 0), 0); const value = d.items.reduce((a, it) => a + Object.values(it.sizes).reduce((x, c) => x + (c.shops[sh] || 0) * c.price, 0), 0); const sent = sentTo.get(norm(sh)) || 0; return { sh, stock, value, sent, weeks: sent > 0 ? stock / ((sent / win) * 7) : Infinity, asOn: d.asOn[sh] || '' }; }).sort((a, b) => b.value - a.value);

    // 6) fabric: actual meters per piece (cutting) vs the Cost Sheet
    const S = raw.sheets; const fy = new Map<string, { name: string; m: number; p: number; sheet: number; rate: number }>();
    raw.cut.forEach(c => { const fabs: any[] = Array.isArray(c.selected_fabrics_json) ? c.selected_fabrics_json : []; const m = fabs.reduce((a, f) => a + num(f.issueMeters), 0); const p = num(c.total_pieces); if (m <= 0 || p <= 0) return; const it = itemOfBatch(String(c.batch_code)); const name = it?.name || nameFor(raw.names, String(c.batch_code)) || String(c.product_model || '-'); const sh = S[modelKey(name)] || (it ? S[modelKey(`${it.design} ${it.model}`)] || S[modelKey(it.model)] : undefined) || S[modelKey(String(c.product_model || ''))]; const v = fy.get(name) || { name, m: 0, p: 0, sheet: num(sh?.consumption), rate: num(sh?.clothRate) }; v.m += m; v.p += p; fy.set(name, v); });
    const fabric = Array.from(fy.values()).map(v => { const act = v.m / v.p; const extra = v.sheet > 0 ? (act - v.sheet) * v.p : 0; return { ...v, act, varPct: v.sheet > 0 ? ((act - v.sheet) / v.sheet) * 100 : null, extra, loss: extra * v.rate }; }).sort((a, b) => b.loss - a.loss);

    // 7) dispatch: pieces sent to showrooms in each window ending on a dispatch day (this and last month)
    const days = [CFG.r1Day, CFG.r2Day, CFG.r3Day].sort((a, b) => a - b); const pctOf = (dd: number) => (dd === CFG.r1Day ? CFG.r1Pct : dd === CFG.r2Day ? CFG.r2Pct : CFG.r3Pct);
    const ends: string[] = []; for (let back = 2; back >= 0; back--) { const dt = new Date(+today.slice(0, 4), +today.slice(5, 7) - 1 - back, 1); days.forEach(dd => { const x = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(Math.min(dd, new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate())).padStart(2, '0')}`; if (x <= today) ends.push(x); }); }
    const sendSlips = raw.slips.filter(s => s.kind === 'Showroom');
    const disp = ends.slice(-6).map((e, i, a) => { const from = i === 0 ? '0000' : a[i - 1]; const q = sendSlips.filter(s => s.date > from && s.date <= e).reduce((t, s) => t + s.lines.reduce((x, l) => x + num(l.qty), 0), 0); return { e, pct: pctOf(days.find(dd => dd >= +e.slice(8, 10)) || days[2]), q, first: i === 0, share: 0 }; }).filter(x => !x.first);
    disp.forEach(x => { const mt = disp.filter(y => y.e.slice(0, 7) === x.e.slice(0, 7)).reduce((a, y) => a + y.q, 0); x.share = mt ? (x.q / mt) * 100 : 0; });
    const dispTot = disp.reduce((a, x) => a + x.q, 0);

    return { showSlips, cutPcs, workedDays, leftDays, daily: Array.from(daily.entries()).sort(), byModel: Array.from(byModel.entries()).sort((a, b) => b[1] - a[1]), sell, abc, abcSum, totV, noMove, age, unknown, shops, fabric, disp, dispTot };
  }, [raw, d, win]);

  if (err) return <div style={{ color: '#b91c1c' }}>⚠️ {err}</div>;
  if (!R) return <Loading />;
  const note = (x: ReactNode) => <div style={{ fontSize: 12, color: '#64748b', margin: '6px 0 10px' }}>{x}</div>;
  const chip = (k: Part, t: string) => <button key={k} type="button" onClick={() => setPart(k)} style={{ ...styles.secondaryBtn, fontWeight: part === k ? 800 : 500, background: part === k ? '#0f172a' : undefined, color: part === k ? 'white' : undefined }}>{t}</button>;
  const head = (hs: string[], bg: string) => <thead><tr style={{ background: bg, color: 'white' }}>{hs.map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>;
  const wk = (w: number) => (Number.isFinite(w) ? `${w.toFixed(1)}` : '∞');
  const winSel = <label style={{ fontSize: 13, display: 'inline-flex', gap: 6, alignItems: 'center' }}>{tr('காலம்:', 'Period:')}<select aria-label={tr('காலம்', 'Period')} value={win} onChange={e => setWin(+e.target.value)} style={{ ...styles.input, width: 100, padding: '3px 6px' }}>{[15, 30, 60, 90].map(n => <option key={n} value={n}>{tr(`${n} நாள்`, `${n} days`)}</option>)}</select></label>;

  const target = CFG.monthMin; const pct = target > 0 ? (R.cutPcs / target) * 100 : 0; const need = Math.max(0, target - R.cutPcs);
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {chip('target', tr('🎯 உற்பத்தி vs இலக்கு', '🎯 Production vs target'))}{chip('sell', tr('🔄 Sell-through & போதும் வாரம்', '🔄 Sell-through & weeks of cover'))}{chip('abc', tr('🅰️ ABC பகுப்பாய்வு', '🅰️ ABC analysis'))}{chip('age', tr('⏳ ஸ்டாக் வயது', '⏳ Stock age'))}{chip('shops', tr('🏬 ஷோரூம்கள்', '🏬 Showrooms'))}{chip('fabric', tr('🧵 துணி: Cost Sheet vs உண்மை', '🧵 Fabric: Cost Sheet vs actual'))}{chip('dispatch', tr('🚚 டெஸ்பாட்ச்', '🚚 Dispatch'))}
      </div>

      {part === 'target' && <>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
          {[[tr('இந்த மாதம் வெட்டியது', 'Cut this month'), `${pcs(R.cutPcs)}`, '#166534', '#dcfce7'], [tr('இலக்கு (குறைந்தது)', 'Target (minimum)'), `${pcs(target)}`, '#1e3a8a', '#dbeafe'], [tr('அடைந்தது', 'Achieved'), `${pct.toFixed(0)}%`, pct >= 100 ? '#166534' : '#b45309', '#fef3c7'], [tr('மீதி வேலை நாளுக்கு நாளுக்கு', 'Per remaining working day'), R.leftDays ? `${pcs(Math.ceil(need / R.leftDays))}` : '-', '#991b1b', '#fee2e2']].map(([t, v, c, bg]) => <div key={t} style={{ flex: '1 1 180px', background: bg, borderRadius: 12, padding: '10px 14px' }}><div style={{ fontSize: 12, color: c, fontWeight: 700 }}>{t}</div><div style={{ fontSize: 24, fontWeight: 800, color: c }}>{v}</div></div>)}
        </div>
        <div style={{ background: '#e2e8f0', borderRadius: 8, height: 14, overflow: 'hidden', marginBottom: 8 }}><div style={{ width: `${Math.min(100, pct)}%`, background: pct >= 100 ? '#16a34a' : '#f59e0b', height: '100%' }} /></div>
        {note(tr(`இதுவரை ~${R.workedDays} வேலை நாள், மீதி ~${R.leftDays}. வெட்டிய பீஸ் = கட்டிங் பதிவுகள். இலக்கை ⚙️ விதிகளில் மாற்றலாம்.`, `~${R.workedDays} working days so far, ~${R.leftDays} left. Pieces cut = cutting entries. Change the target in ⚙️ Rules.`))}
        <ShareBar doc={{ title: tr(`உற்பத்தி vs இலக்கு — ${dmy(todayStr()).slice(3)}`, `Production vs target — ${dmy(todayStr()).slice(3)}`), headers: [tr('Item', 'Item'), tr('வெட்டியது', 'Cut')], rows: R.byModel.map(([k, v]) => [k, v] as Cell[]), summary: tr(`மொத்தம் ${pcs(R.cutPcs)} / இலக்கு ${pcs(target)} (${pct.toFixed(0)}%)`, `Total ${pcs(R.cutPcs)} / target ${pcs(target)} (${pct.toFixed(0)}%)`) }} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 12 }}>
          <TableWrap minWidth={300}>{head([tr('இந்த மாதம் — Item', 'This month — item'), tr('வெட்டியது', 'Cut')], '#14532d')}<tbody>{R.byModel.length === 0 ? <EmptyRow cols={2} text={tr('இந்த மாதம் கட்டிங் இல்லை.', 'No cutting this month.')} /> : R.byModel.map(([k, v]) => <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{k}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 700 }}>{pcs(v)}</td></tr>)}</tbody></TableWrap>
          <TableWrap minWidth={300}>{head([tr('கடந்த 30 நாள் — தேதி', 'Last 30 days — date'), tr('வெட்டியது', 'Cut')], '#14532d')}<tbody>{R.daily.length === 0 ? <EmptyRow cols={2} text="-" /> : R.daily.map(([k, v]) => <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{dmy(k)}</td><td style={{ ...styles.td, textAlign: 'right' }}><div style={{ display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'flex-end' }}><div style={{ width: Math.min(160, (v / Math.max(1, target / CFG.workDays)) * 80), height: 8, background: v >= target / CFG.workDays ? '#16a34a' : '#f59e0b', borderRadius: 4 }} /><b>{pcs(v)}</b></div></td></tr>)}</tbody></TableWrap>
        </div>
      </>}

      {part === 'sell' && <>
        {note(<>{winSel} — {tr('Sell-through % = போன பீஸ் ÷ (போனது + இருப்பது). "போதும் வாரம்" = இப்போதைய ஸ்டாக் இந்த வேகத்தில் எத்தனை வாரம் தாங்கும். "போனது" = கோடவுனிலிருந்து Packing Slip-ல் வெளியேறியது (பில் + ஷோரூம்); ஷோரூம் கடை விற்பனை ERP-ல் இல்லை.', 'Sell-through % = pieces out ÷ (out + on hand). "Weeks of cover" = how long today’s stock lasts at this pace. "Out" = left the godown on Packing Slips (bills + showroom); showroom till sales are not in the ERP.')}</>)}
        {(['fast', 'slow'] as const).map(kind => { const xs = kind === 'fast' ? R.sell.filter(x => x.out > 0).sort((a, b) => a.weeks - b.weeks).slice(0, 25) : R.sell.filter(x => x.stock > 20).sort((a, b) => b.weeks - a.weeks || b.stock - a.stock).slice(0, 25); const H = [tr('Item', 'Item'), tr('போனது', 'Out'), tr('கோடவுன் இருப்பு', 'Godown stock'), 'Sell-through %', tr('போதும் வாரம்', 'Weeks of cover')]; return <div key={kind} style={{ marginBottom: 12 }}>
          <div style={{ fontWeight: 800, margin: '8px 0 4px', color: kind === 'fast' ? '#b91c1c' : '#475569' }}>{kind === 'fast' ? tr('🔥 வேகமாகப் போகிறவை — விரைவில் தீரும் (முதல் 25)', '🔥 Moving fast — running out soon (top 25)') : tr('🐢 மெதுவாகப் போகிறவை — ஸ்டாக் அதிகம் (முதல் 25)', '🐢 Moving slowly — too much stock (top 25)')}</div>
          <ShareBar doc={{ title: kind === 'fast' ? tr('வேகமாகப் போகிறவை', 'Fast movers') : tr('மெதுவாகப் போகிறவை', 'Slow movers'), headers: H, rows: xs.map(x => [x.it.name, x.out, x.stock, `${x.st.toFixed(0)}%`, wk(x.weeks)]) }} />
          <TableWrap minWidth={620}>{head(H, kind === 'fast' ? '#991b1b' : '#334155')}<tbody>{xs.length === 0 ? <EmptyRow cols={5} text="-" /> : xs.map(x => <tr key={x.it.key} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{x.it.name}</b></td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(x.out)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(x.stock)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{x.st.toFixed(0)}%</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 800, color: x.weeks < 2 ? '#b91c1c' : x.weeks > 26 ? '#475569' : '#166534' }}>{wk(x.weeks)}</td></tr>)}</tbody></TableWrap>
        </div>; })}
      </>}

      {part === 'abc' && <>
        {note(tr('கடந்த 90 நாளில் கோடவுனிலிருந்து போன மதிப்பு (பீஸ் × விற்பனை விலை) படி: A = மதிப்பில் 80% தரும் item-கள் (இவை எப்போதும் இருப்பில் இருக்க வேண்டும்), B = அடுத்த 15%, C = கடைசி 5%. நகராதவை = 90 நாளில் ஒரு பீஸும் போகாதவை.', 'By value that left the godown in the last 90 days (pcs × selling price): A = items giving 80% of the value (never let them run out), B = next 15%, C = last 5%. Not moving = no piece out in 90 days.'))}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>{R.abcSum.map(x => <div key={x.c} style={{ flex: '1 1 180px', background: x.c === 'A' ? '#dcfce7' : x.c === 'B' ? '#fef9c3' : '#f1f5f9', borderRadius: 12, padding: '10px 14px' }}><div style={{ fontWeight: 800, fontSize: 18 }}>{x.c}</div><div style={{ fontSize: 13 }}>{tr(`${x.n} item • ₹${rs(x.v)} (${R.totV ? ((x.v / R.totV) * 100).toFixed(0) : 0}%)`, `${x.n} items • ₹${rs(x.v)} (${R.totV ? ((x.v / R.totV) * 100).toFixed(0) : 0}%)`)}</div><div style={{ fontSize: 12, color: '#475569' }}>{tr(`இருப்பு ${pcs(x.stock)} பீஸ்`, `on hand ${pcs(x.stock)} pcs`)}</div></div>)}<div style={{ flex: '1 1 180px', background: '#fee2e2', borderRadius: 12, padding: '10px 14px' }}><div style={{ fontWeight: 800, fontSize: 18, color: '#991b1b' }}>{tr('நகராதவை', 'Not moving')}</div><div style={{ fontSize: 13 }}>{tr(`${R.noMove.length} item • ${pcs(R.noMove.reduce((a, it) => a + it.total, 0))} பீஸ்`, `${R.noMove.length} items • ${pcs(R.noMove.reduce((a, it) => a + it.total, 0))} pcs`)}</div></div></div>
        <ShareBar doc={{ title: tr('ABC பகுப்பாய்வு (90 நாள்)', 'ABC analysis (90 days)'), headers: [tr('வகை', 'Class'), tr('Item', 'Item'), tr('போனது', 'Out'), tr('மதிப்பு ₹', 'Value ₹'), tr('இருப்பு', 'On hand')], rows: R.abc.map(x => [x.cls, x.it.name, x.q, rs(x.v), x.it.total]) }} />
        <TableWrap minWidth={620}>{head([tr('வகை', 'Class'), tr('Item', 'Item'), tr('போனது', 'Out'), tr('மதிப்பு ₹', 'Value ₹'), tr('இருப்பு', 'On hand')], '#0f172a')}<tbody>{R.abc.length === 0 ? <EmptyRow cols={5} text={tr('90 நாளில் Packing Slip இல்லை.', 'No Packing Slips in 90 days.')} /> : R.abc.slice(0, 60).map(x => <tr key={x.it.key} style={{ borderBottom: '1px solid #e2e8f0', background: x.cls === 'A' ? '#f0fdf4' : undefined }}><td style={{ ...styles.td, fontWeight: 800 }}>{x.cls}</td><td style={styles.td}>{x.it.name}</td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(x.q)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{rs(x.v)}</td><td style={{ ...styles.td, textAlign: 'right', color: x.cls === 'A' && x.it.total < 20 ? '#b91c1c' : undefined, fontWeight: x.cls === 'A' && x.it.total < 20 ? 800 : 400 }}>{pcs(x.it.total)}</td></tr>)}</tbody></TableWrap>
      </>}

      {part === 'age' && <>
        {note(tr('கோடவுன் ஸ்டாக்கின் வயது = அதன் கட்டிங் தேதியிலிருந்து. ஷோரூம் ஸ்டாக் மற்றும் ERP-க்கு முந்தைய தொடக்க இருப்புக்கு வயது தெரியாது. மதிப்பு = விற்பனை விலையில்.', 'Godown stock age = from its cutting date. Showroom stock and opening stock from before the ERP have no known age. Value = at selling price.'))}
        {(() => { const H = [tr('வயது (நாள்)', 'Age (days)'), tr('பீஸ்', 'Pcs'), tr('மதிப்பு ₹', 'Value ₹')]; const rows: Cell[][] = [...R.age.map(a => [a.t, a.pcs, rs(a.v)] as Cell[]), [tr('தெரியாது', 'Not known'), R.unknown.pcs, rs(R.unknown.v)]]; const max = Math.max(1, ...R.age.map(a => a.pcs)); return <>
          <ShareBar doc={{ title: tr('ஸ்டாக் வயது', 'Stock age'), headers: H, rows }} />
          <TableWrap minWidth={520}>{head([...H, ''], '#7c2d12')}<tbody>{R.age.map(a => <tr key={a.t} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 700 }}>{a.t}</td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(a.pcs)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{rs(a.v)}</td><td style={styles.td}><div style={{ width: `${(a.pcs / max) * 100}%`, minWidth: a.pcs ? 2 : 0, height: 10, borderRadius: 4, background: a.lo > CFG.oldProd ? '#dc2626' : a.lo > 60 ? '#f59e0b' : '#16a34a' }} /></td></tr>)}<tr style={{ color: '#64748b' }}><td style={styles.td}>{tr('தெரியாது', 'Not known')}</td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(R.unknown.pcs)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{rs(R.unknown.v)}</td><td style={styles.td} /></tr></tbody></TableWrap>
        </>; })()}
      </>}

      {part === 'shops' && <>
        {R.showSlips === 0 && <div style={{ background: '#fef3c7', borderRadius: 8, padding: '8px 12px', fontSize: 13, marginBottom: 8 }}>⚠️ {tr('ஷோரூமுக்கு அனுப்பியது ERP-ல் இன்னும் பதிவாகவில்லை (Packing Slip → "ஷோரூம்" வகையில் ஒன்றும் இல்லை). ஷோரூமுக்கு அனுப்பும்போது Packing Slip போட்டால்தான் இந்த அறிக்கை எண் காட்டும்.', 'Showroom dispatches are not recorded in the ERP yet (no Packing Slip of kind "Showroom"). This report shows numbers once dispatches go out on Packing Slips.')}</div>}
        {note(<>{winSel} — {tr('ஒவ்வொரு ஷோரூமும் வைத்திருக்கும் ஸ்டாக் (Busy) vs அதற்கு நாம் அனுப்பியது. "எத்தனை வாரத்துக்கு" = இப்போதைய ஸ்டாக் ÷ வாரத்துக்கு அனுப்பியது — பெரிய எண் = அங்கே ஸ்டாக் தேங்குகிறது.', 'Stock each showroom holds (Busy) vs what we sent it. "Weeks held" = stock ÷ pieces sent a week — a big number = stock piling up there.')}</>)}
        {(() => { const H = [tr('ஷோரூம்', 'Showroom'), tr('ஸ்டாக் (பீஸ்)', 'Stock (pcs)'), tr('மதிப்பு ₹', 'Value ₹'), tr(`அனுப்பியது (${win} நாள்)`, `Sent (${win} d)`), tr('எத்தனை வாரத்துக்கு', 'Weeks held'), tr('Busy தேதி', 'Busy date')]; return <>
          <ShareBar doc={{ title: tr('ஷோரூம் செயல்திறன்', 'Showroom performance'), headers: H, rows: R.shops.map(s => [s.sh, s.stock, rs(s.value), s.sent, wk(s.weeks), dmy(s.asOn)]) }} />
          <TableWrap minWidth={720}>{head(H, '#4c1d95')}<tbody>{R.shops.map(s => <tr key={s.sh} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 700 }}>{s.sh}</td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(s.stock)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{rs(s.value)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(s.sent)}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 800, color: s.weeks > 26 ? '#b91c1c' : '#166534' }}>{wk(s.weeks)}</td><td style={styles.td}>{dmy(s.asOn)}</td></tr>)}</tbody></TableWrap>
        </>; })()}
      </>}

      {part === 'fabric' && <>
        {note(tr('ஒவ்வொரு item-க்கும் கட்டிங்கில் உண்மையில் போன துணி (மீ / பீஸ்) vs Cost Sheet அளவு. கூடுதல் மீட்டர் × Cost Sheet துணி ரேட் = வீணான ₹. Cost Sheet இல்லாதவற்றுக்கு ஒப்பீடு இல்லை.', 'For each item: fabric actually used in cutting (m / pc) vs the Cost Sheet. Extra meters × Cost Sheet fabric rate = ₹ wasted. No comparison without a Cost Sheet.'))}
        {(() => { const H = [tr('Item', 'Item'), tr('பீஸ்', 'Pcs'), tr('உண்மை மீ/பீஸ்', 'Actual m/pc'), tr('Cost Sheet மீ/பீஸ்', 'Cost Sheet m/pc'), tr('வேறுபாடு %', 'Variance %'), tr('கூடுதல் மீ', 'Extra m'), tr('₹ வீண்', '₹ wasted')]; return <>
          <ShareBar doc={{ title: tr('துணி: Cost Sheet vs உண்மை', 'Fabric: Cost Sheet vs actual'), headers: H, rows: R.fabric.map(f => [f.name, f.p, f.act.toFixed(2), f.sheet ? f.sheet.toFixed(2) : '-', f.varPct === null ? '-' : `${f.varPct.toFixed(1)}%`, f.sheet ? Math.round(f.extra) : '-', f.loss ? rs(f.loss) : '-']), summary: tr(`மொத்த வீண் ₹${rs(R.fabric.reduce((a, f) => a + Math.max(0, f.loss), 0))}`, `Total wasted ₹${rs(R.fabric.reduce((a, f) => a + Math.max(0, f.loss), 0))}`) }} />
          <TableWrap minWidth={760}>{head(H, '#1e3a8a')}<tbody>{R.fabric.length === 0 ? <EmptyRow cols={7} text={tr('கட்டிங்கில் துணி மீட்டர் பதிவு இல்லை.', 'No fabric meters recorded in cutting.')} /> : R.fabric.map(f => <tr key={f.name} style={{ borderBottom: '1px solid #e2e8f0', background: f.varPct !== null && f.varPct > 3 ? '#fef2f2' : undefined }}><td style={{ ...styles.td, fontWeight: 700 }}>{f.name}</td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(f.p)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{f.act.toFixed(2)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{f.sheet ? f.sheet.toFixed(2) : <span style={{ color: '#94a3b8' }}>{tr('இல்லை', 'none')}</span>}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 800, color: f.varPct !== null && f.varPct > 3 ? '#b91c1c' : '#166534' }}>{f.varPct === null ? '-' : `${f.varPct > 0 ? '+' : ''}${f.varPct.toFixed(1)}%`}</td><td style={{ ...styles.td, textAlign: 'right' }}>{f.sheet ? pcs(Math.round(f.extra)) : '-'}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 700 }}>{f.loss > 0 ? rs(f.loss) : '-'}</td></tr>)}</tbody></TableWrap>
        </>; })()}
      </>}

      {part === 'dispatch' && <>
        {R.showSlips === 0 && <div style={{ background: '#fef3c7', borderRadius: 8, padding: '8px 12px', fontSize: 13, marginBottom: 8 }}>⚠️ {tr('ஷோரூமுக்கு அனுப்பியது ERP-ல் இன்னும் பதிவாகவில்லை (Packing Slip → "ஷோரூம்" வகையில் ஒன்றும் இல்லை). ஷோரூமுக்கு அனுப்பும்போது Packing Slip போட்டால்தான் இந்த அறிக்கை எண் காட்டும்.', 'Showroom dispatches are not recorded in the ERP yet (no Packing Slip of kind "Showroom"). This report shows numbers once dispatches go out on Packing Slips.')}</div>}
        {note(tr(`ஒவ்வொரு டெஸ்பாட்ச் தேதி (${CFG.r1Day} / ${CFG.r2Day} / ${CFG.r3Day}) வரை ஷோரூம்களுக்கு Packing Slip-ல் போன பீஸ், அதன் பங்கு % vs திட்டமிட்ட %. அடுத்த டெஸ்பாட்ச்: ${dmy(nextRounds(1)[0].date)}.`, `Pieces sent to showrooms on Packing Slips up to each dispatch day (${CFG.r1Day} / ${CFG.r2Day} / ${CFG.r3Day}), their share % vs the planned %. Next dispatch: ${dmy(nextRounds(1)[0].date)}.`))}
        {(() => { const H = [tr('டெஸ்பாட்ச் தேதி வரை', 'Up to dispatch day'), tr('அனுப்பிய பீஸ்', 'Pcs sent'), tr('அந்த மாதத்தில் பங்கு %', 'Share of that month %'), tr('திட்டம் %', 'Plan %')]; return <>
          <ShareBar doc={{ title: tr('டெஸ்பாட்ச் — திட்டம் vs உண்மை', 'Dispatch — plan vs actual'), headers: H, rows: R.disp.map(x => [dmy(x.e), x.q, R.dispTot ? `${x.share.toFixed(0)}%` : '-', `${x.pct}%`]) }} />
          <TableWrap minWidth={520}>{head(H, '#312e81')}<tbody>{R.disp.length === 0 ? <EmptyRow cols={4} text="-" /> : R.disp.map(x => { const share = x.share; return <tr key={x.e} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 700 }}>{dmy(x.e)}</td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(x.q)}</td><td style={{ ...styles.td, textAlign: 'right', fontWeight: 800, color: Math.abs(share - x.pct) > 10 ? '#b91c1c' : '#166534' }}>{R.dispTot ? `${share.toFixed(0)}%` : '-'}</td><td style={{ ...styles.td, textAlign: 'right' }}>{x.pct}%</td></tr>; })}</tbody></TableWrap>
        </>; })()}
      </>}
    </div>
  );
}
