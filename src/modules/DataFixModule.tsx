import { useEffect, useState } from 'react';
import { fetchAll, errMsg } from '../lib/supabase';
import { num, pcs, todayStr } from '../lib/helpers';
import { buildPlan, CFG, dmy, type PlanData } from '../lib/stockPlan';
import { loadCostSheets, modelKey, type CostSheet } from '../lib/costSheets';
import { loadBatchNames, nameFor } from '../lib/batchNames';
import { NO_SIZE } from '../lib/sizeLedger';
import type { MenuKey } from '../lib/constants';
import ShareBar from '../components/ShareBar';
import { TableWrap, Loading, styles } from '../components/ui';
import type { Cell } from '../lib/share';
import { tr } from '../lib/i18n';

/**
 * 🧹 Entries to fix — one page for the people who enter data: every wrong / missing entry that makes the
 * Stock Plan, production plan or reports wrong, with where to fix it. Reads only – changes nothing.
 */
interface Check { key: string; title: string; why: string; fixAt: MenuKey; fixLabel: string; headers: string[]; rows: Cell[][]; color: string }
const daysAgo = (d: string) => (d ? Math.round((new Date(todayStr() + 'T00:00:00').getTime() - new Date(String(d).slice(0, 10) + 'T00:00:00').getTime()) / 86400000) : 0);

export default function DataFixModule({ onNavigate }: { onNavigate?: (k: MenuKey) => void }) {
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      const [d, ready, wip, cut, sheets, names] = await Promise.all([
        buildPlan() as Promise<PlanData>,
        fetchAll('pommys_ready_stock', 'id,batch_code,model_name,design_no,ready_pieces'),
        fetchAll('pommys_production_wip', 'id,batch_code,model_name,total_pieces,current_status,assigned_tailor,created_at').catch(() => [] as any[]),
        fetchAll('pommys_cutting_batches', 'batch_code,product_model,total_pieces,created_at,selected_fabrics_json').catch(() => [] as any[]),
        loadCostSheets().catch(() => ({} as Record<string, CostSheet>)), loadBatchNames().catch(() => ({} as Record<string, string>))
      ]);
      const list: Check[] = [];
      const codes = (b: string[]) => b.slice(0, 6).join(', ') + (b.length > 6 ? ` +${b.length - 6}` : '');
      // 1) godown pieces without a selling price
      const noPrice = d.items.filter(it => it.godownPcs > 0).map(it => { const zs = Object.entries(it.sizes).filter(([, c]) => !c.price && Object.values(c.godown).some(q => q > 0)); return { it, zs, q: zs.reduce((a, [, c]) => a + Object.values(c.godown).reduce((x, y) => x + y, 0), 0) }; }).filter(x => x.q > 0).sort((a, b) => b.q - a.q);
      list.push({ key: 'price', color: '#b91c1c', fixAt: 'readystock', fixLabel: tr('👕 தயார் ஸ்டாக் → ✏️ Edit → ரேட் / MRP', '👕 Ready Stock → ✏️ Edit → Rate / MRP'), title: tr('விற்பனை விலை இல்லாத ஸ்டாக்', 'Stock without a selling price'), why: tr('Lot விலை, பட்ஜெட், ABC, மதிப்பு எல்லாம் தவறாகும்.', 'Lot prices, budget, ABC and values go wrong.'), headers: [tr('Item', 'Item'), tr('சைஸ்', 'Sizes'), tr('பீஸ்', 'Pcs'), tr('பேட்ச்', 'Batches')], rows: noPrice.map(x => [x.it.name, x.zs.map(([z]) => (z === NO_SIZE ? '—' : z)).join(' '), x.q, codes(x.it.batches)]) });
      // 2) pieces with no size
      const noSize = d.items.map(it => ({ it, q: it.sizes[NO_SIZE] ? Object.values(it.sizes[NO_SIZE].godown).reduce((a, b) => a + b, 0) : 0 })).filter(x => x.q > 0).sort((a, b) => b.q - a.q);
      list.push({ key: 'size', color: '#b45309', fixAt: 'readystock', fixLabel: tr('👕 தயார் ஸ்டாக் → ✏️ Edit → சைஸ்', '👕 Ready Stock → ✏️ Edit → Size'), title: tr('சைஸ் இல்லாத ("—") பீஸ்', 'Pieces with no size ("—")'), why: tr('சைஸ் வாரி அனுப்புதல், வெட்டுதல் கணக்கில் வராது.', 'They are left out of size-wise sending and cutting.'), headers: [tr('Item', 'Item'), tr('பீஸ்', 'Pcs'), tr('பேட்ச்', 'Batches')], rows: noSize.map(x => [x.it.name, x.q, codes(x.it.batches)]) });
      // 3) godown items without a Local Name
      const noName = d.items.filter(it => it.key.startsWith('M:') && it.godownPcs > 0).sort((a, b) => b.godownPcs - a.godownPcs);
      list.push({ key: 'name', color: '#7c3aed', fixAt: 'readystock', fixLabel: tr('👕 தயார் ஸ்டாக் → ✏️ Edit → Local Name', '👕 Ready Stock → ✏️ Edit → Local Name'), title: tr('Local Name இல்லாத கோடவுன் item', 'Godown items without a Local Name'), why: tr('ஷோரூம் (Busy) பெயருடன் சேராது — இடமாற்றம், கேட்லாக் தவறும்.', 'They don’t join with showroom (Busy) names — transfers and catalog miss them.'), headers: [tr('மாடல் · டிசைன்', 'Model · Design'), tr('பீஸ்', 'Pcs'), tr('பேட்ச்', 'Batches')], rows: noName.map(it => [it.name, it.godownPcs, codes(it.batches)]) });
      // 4) one batch code used for different items
      const byCode = new Map<string, Set<string>>(); const pcsByCode = new Map<string, number>();
      (ready as any[]).forEach(r => { const c = String(r.batch_code || ''); if (!c) return; const s = byCode.get(c) || new Set<string>(); s.add(`${String(r.model_name || '').trim()} · ${String(r.design_no || '').trim()}`); byCode.set(c, s); pcsByCode.set(c, (pcsByCode.get(c) || 0) + num(r.ready_pieces)); });
      const shared = Array.from(byCode.entries()).filter(([, s]) => s.size > 1);
      list.push({ key: 'code', color: '#991b1b', fixAt: 'readystock', fixLabel: tr('👕 தயார் ஸ்டாக் → 🛠️ பேட்ச் கோடு சரிசெய் (நிர்வாகி)', '👕 Ready Stock → 🛠️ Batch code repair (Admin)'), title: tr('ஒரே பேட்ச் கோடில் வெவ்வேறு item', 'One batch code used for different items'), why: tr('பெயர், விலை, படம் தவறான item-க்குப் போகும்.', 'Name, price and photo go to the wrong item.'), headers: [tr('பேட்ச்', 'Batch'), tr('item-கள்', 'Items'), tr('பீஸ்', 'Pcs')], rows: shared.map(([c, s]) => [c, Array.from(s).join(' | '), pcsByCode.get(c) || 0]) });
      // 5) negative stock rows
      const neg = (ready as any[]).filter(r => num(r.ready_pieces) < 0);
      list.push({ key: 'neg', color: '#dc2626', fixAt: 'readystock', fixLabel: tr('👕 தயார் ஸ்டாக்', '👕 Ready Stock'), title: tr('மைனஸ் இருப்பு', 'Negative stock'), why: tr('ஒரே பீஸ் இரண்டு முறை அனுப்பப்பட்டிருக்கலாம்.', 'A piece may have been sent twice.'), headers: [tr('பேட்ச்', 'Batch'), tr('மாடல்', 'Model'), tr('பீஸ்', 'Pcs')], rows: neg.map(r => [String(r.batch_code), `${r.model_name || ''} ${r.design_no || ''}`.trim(), num(r.ready_pieces)]) });
      // 6) batches standing in production too long
      const stuck = (wip as any[]).filter(w => String(w.current_status || '') !== 'Ready Stock' && num(w.total_pieces) > 0 && daysAgo(String(w.created_at || '')) > CFG.stuckDays).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      list.push({ key: 'wip', color: '#0f766e', fixAt: 'production', fixLabel: tr('🏭 நடப்பு உற்பத்தி → அடுத்த நிலை / Ready Stock', '🏭 Production → next stage / Ready Stock'), title: tr(`${CFG.stuckDays} நாளுக்கு மேல் உற்பத்தியில் நிற்கும் பேட்ச்`, `Batches in production for over ${CFG.stuckDays} days`), why: tr('உண்மையில் முடிந்திருந்தால் Ready Stock-க்கு மாற்றவும் — இல்லையென்றால் ஸ்டாக்கும் வெட்டும் திட்டமும் தவறும்.', 'If really finished, move them to Ready Stock — else stock and the cutting plan go wrong.'), headers: [tr('பேட்ச்', 'Batch'), tr('Item', 'Item'), tr('நிலை', 'Stage'), tr('தையல்காரர்', 'Tailor'), tr('பீஸ்', 'Pcs'), tr('நாள்', 'Days')], rows: stuck.map(w => [String(w.batch_code), nameFor(names as Record<string, string>, String(w.batch_code)) || String(w.model_name || ''), String(w.current_status || '-'), String(w.assigned_tailor || '-'), num(w.total_pieces), daysAgo(String(w.created_at))]) });
      // 7) cutting without the fabric used
      const noFab = (cut as any[]).filter(c => { const f: any[] = Array.isArray(c.selected_fabrics_json) ? c.selected_fabrics_json : []; return num(c.total_pieces) > 0 && f.reduce((a, x) => a + num(x.issueMeters), 0) <= 0; });
      list.push({ key: 'fabric', color: '#1d4ed8', fixAt: 'cutting', fixLabel: tr('✂️ துணி வழங்கல் & கட்டிங்', '✂️ Fabric Issue & Cutting'), title: tr('துணி மீட்டர் பதியாத கட்டிங்', 'Cutting without the fabric meters'), why: tr('துணி வாங்கும் திட்டம், துணி வீண் அறிக்கை, சப்ளையர் கணக்கு வராது.', 'Fabric purchase plan, fabric waste report and supplier lists can’t be worked out.'), headers: [tr('பேட்ச்', 'Batch'), tr('Item', 'Item'), tr('பீஸ்', 'Pcs'), tr('தேதி', 'Date')], rows: noFab.map(c => [String(c.batch_code), nameFor(names as Record<string, string>, String(c.batch_code)) || String(c.product_model || ''), num(c.total_pieces), dmy(String(c.created_at || '').slice(0, 10))]) });
      // 8) own items without a Cost Sheet
      const S = sheets as Record<string, CostSheet>;
      const noSheet = d.items.filter(it => it.kind === 'prod' && it.godownPcs > 0 && it.key.startsWith('P:') && !(S[modelKey(it.name)] || S[modelKey(`${it.design} ${it.model}`)] || S[modelKey(it.model)])).sort((a, b) => b.godownPcs - a.godownPcs);
      list.push({ key: 'sheet', color: '#475569', fixAt: 'costing', fixLabel: tr('🧮 காஸ்டிங் & விலை நிர்ணயம் → Cost Sheet', '🧮 Costing & Rate Fixer → Cost Sheet'), title: tr('Cost Sheet இல்லாத உற்பத்தி item', 'Own items without a Cost Sheet'), why: tr('துணி அளவு சராசரியாகக் கணக்கிடப்படுகிறது (≈); லாபம் தெரியாது.', 'Fabric is worked out from an average (≈); profit is unknown.'), headers: [tr('Item', 'Item'), tr('கோடவுன் பீஸ்', 'Godown pcs')], rows: noSheet.map(it => [it.name, it.godownPcs]) });
      // 9) showroom Busy stock not uploaded recently
      const stale = d.shops.filter(sh => !d.asOn[sh] || daysAgo(d.asOn[sh]) > CFG.staleDays);
      list.push({ key: 'busy', color: '#9a3412', fixAt: 'trading', fixLabel: tr('📦 பிஸி ஸ்டாக் பதிவேற்றம்', '📦 Busy stock upload'), title: tr(`${CFG.staleDays} நாளுக்கு மேல் பழைய ஷோரூம் ஸ்டாக் (Busy)`, `Showroom stock (Busy) older than ${CFG.staleDays} days`), why: tr('அந்த ஷோரூமுக்கு அனுப்ப வேண்டியது தவறாகும்.', 'What to send that showroom goes wrong.'), headers: [tr('ஷோரூம்', 'Showroom'), tr('கடைசி upload', 'Last upload')], rows: stale.map(sh => [sh, d.asOn[sh] ? dmy(d.asOn[sh]) : '-']) });
      if (alive) setChecks(list);
    })().catch(e => { if (alive) setErr(errMsg(e)); });
    return () => { alive = false; };
  }, []);

  if (err) return <div style={{ ...styles.card, color: '#b91c1c' }}>⚠️ {err}</div>;
  if (!checks) return <div style={styles.card}><Loading /></div>;
  const bad = checks.filter(c => c.rows.length > 0), good = checks.filter(c => !c.rows.length);
  return (
    <div style={styles.card}>
      <div style={{ background: bad.length ? '#fef2f2' : '#f0fdf4', border: `1px solid ${bad.length ? '#fecaca' : '#bbf7d0'}`, borderRadius: 10, padding: '10px 14px', marginBottom: 12, fontSize: 14 }}>
        {bad.length ? <><b>🧹 {tr(`${bad.length} வகைப் பதிவுகளைத் திருத்த வேண்டும்.`, `${bad.length} kinds of entries need fixing.`)}</b> {tr('ஒவ்வொன்றையும் அழுத்தி, பட்டியலைப் பார்த்து, "திருத்த" பொத்தானில் அந்தப் பக்கத்துக்குச் சென்று சரி செய்யுங்கள். சரியானதும் இந்தப் பட்டியலிலிருந்து தானாக மறையும்.', 'Press each one, see the list, go to the page with the "Fix" button and correct it. Once correct it disappears from here by itself.')}</> : <b>✅ {tr('திருத்த வேண்டிய பதிவு எதுவும் இல்லை.', 'Nothing to fix.')}</b>}
      </div>
      {bad.map(c => (
        <div key={c.key} style={{ border: `2px solid ${c.color}`, borderRadius: 12, marginBottom: 10, overflow: 'hidden' }}>
          <button type="button" onClick={() => setOpen(open === c.key ? '' : c.key)} style={{ width: '100%', display: 'flex', gap: 10, alignItems: 'center', background: 'white', border: 'none', padding: '10px 14px', cursor: 'pointer', textAlign: 'left' }}>
            <span style={{ background: c.color, color: 'white', borderRadius: 20, padding: '2px 10px', fontWeight: 800, minWidth: 34, textAlign: 'center' }}>{pcs(c.rows.length)}</span>
            <span style={{ flex: 1 }}><b style={{ color: c.color }}>{c.title}</b><br /><span style={{ fontSize: 12, color: '#64748b' }}>{c.why}</span></span>
            <span style={{ fontSize: 13, color: '#475569' }}>{open === c.key ? '▴' : '▾'}</span>
          </button>
          {open === c.key && <div style={{ padding: '0 14px 12px' }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '4px 0 8px' }}>
              {onNavigate && <button type="button" onClick={() => onNavigate(c.fixAt)} style={{ ...styles.primaryBtn, padding: '6px 12px' }}>✏️ {tr('திருத்த:', 'Fix in:')} {c.fixLabel}</button>}
              <ShareBar doc={{ title: c.title, headers: c.headers, rows: c.rows }} />
            </div>
            <TableWrap minWidth={560}>
              <thead><tr style={{ background: c.color, color: 'white' }}>{c.headers.map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
              <tbody>{c.rows.slice(0, 200).map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>{r.map((v, j) => <td key={j} style={{ ...styles.td, fontWeight: j === 0 ? 700 : 400 }}>{typeof v === 'number' ? pcs(v) : v}</td>)}</tr>)}</tbody>
            </TableWrap>
            {c.rows.length > 200 && <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>{tr(`மேலும் ${c.rows.length - 200} — Print / Excel-ல் முழுப் பட்டியல்.`, `${c.rows.length - 200} more — full list in Print / Excel.`)}</div>}
          </div>}
        </div>))}
      {good.length > 0 && <div style={{ fontSize: 13, color: '#166534', marginTop: 8 }}>✅ {tr('சரியாக உள்ளவை:', 'All right:')} {good.map(c => c.title).join(' • ')}</div>}
    </div>
  );
}
