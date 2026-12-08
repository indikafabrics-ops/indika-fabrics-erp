import { useEffect, useMemo, useState } from 'react';
import { baseBatchCode, num, parseModelLabel, localDate } from '../lib/helpers';
import { loadCostSheets, modelKey, type CostSheet } from '../lib/costSheets';
import { loadOrders, type Order } from '../lib/orders';
import { nameFor } from '../lib/batchNames';
import { loadBatchInfo, bkey, type BatchInfo } from '../lib/batchInfo';
import { loadModelPhotos } from '../lib/batchMeta';
import ShareBar from '../components/ShareBar';
import { TableWrap, EmptyRow, styles } from '../components/ui';
import type { Cell } from '../lib/share';
import { tr } from '../lib/i18n';

/**
 * 🧹 Data Quality (Admin) – what is missing in the entered data that makes the reports wrong or empty.
 * Fix these and Batch Profit, Growth Analysis and Business Reports start giving real numbers. Reads only – changes nothing.
 */
interface Props { data: any; calcBatch: (code: string) => { costPc: number; price: number; total: number; fabricCost: number } }
interface Section { key: string; title: string; why: string; where: string; headers: string[]; rows: Cell[][]; color: string }

export default function DataQuality({ data, calcBatch }: Props) {
  const [sheets, setSheets] = useState<Record<string, CostSheet> | null>(null);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [binfo, setBinfo] = useState<Record<string, BatchInfo> | null>(null);
  const [photoFn, setPhotoFn] = useState<{ batchPhotoOf: (c: string) => string; localPhotoOf: (n: string) => string } | null>(null);
  useEffect(() => {
    let alive = true;
    loadCostSheets().then(s => { if (alive) setSheets(s); }).catch(() => { if (alive) setSheets({}); });
    loadOrders().then(o => { if (alive) setOrders(o); }).catch(() => { if (alive) setOrders([]); });
    loadBatchInfo().then(b => { if (alive) setBinfo(b); }).catch(() => { if (alive) setBinfo({}); });
    loadModelPhotos().then(p => { if (alive) setPhotoFn(p); }).catch(() => { if (alive) setPhotoFn({ batchPhotoOf: () => '', localPhotoOf: () => '' }); });
    return () => { alive = false; };
  }, []);

  const sections: Section[] = useMemo(() => {
    const cut: any[] = (data.cut || []).slice().reverse();
    const names: Record<string, string> = data.names || {};
    const calc = (c: any) => { try { return calcBatch(String(c.batch_code)); } catch { return { costPc: 0, price: 0, total: 0, fabricCost: 0 }; } };
    const label = (c: any) => `${c.batch_code}${nameFor(names, c.batch_code) ? ' · ' + nameFor(names, c.batch_code) : ''}`;

    const noRate = cut.filter(c => { const k = calc(c); return k.total > 0 && k.fabricCost <= 0; }).map(c => [label(c), String(c.product_model || '-'), num(c.total_pieces), localDate(c.created_at)] as Cell[]);
    const noPrice = cut.filter(c => { const k = calc(c); return k.total > 0 && k.price <= 0; }).map(c => [label(c), String(c.product_model || '-'), num(c.total_pieces), localDate(c.created_at)] as Cell[]);

    const zeroRate = new Map<string, { n: number; pcs: number }>();
    (data.tailor || []).filter((t: any) => num(t.rate_per_pc) <= 0).forEach((t: any) => { const k = `${t.tailor_name || '-'}|${baseBatchCode(t.batch_code)}`; const v = zeroRate.get(k) || { n: 0, pcs: 0 }; v.n += 1; v.pcs += num(t.pieces); zeroRate.set(k, v); });
    const noWage = Array.from(zeroRate.entries()).map(([k, v]) => { const [t, b] = k.split('|'); return [t, b, v.n, v.pcs] as Cell[]; }).sort((a, b) => Number(b[3]) - Number(a[3]));

    const cnt = new Map<string, number>();
    (data.wip || []).filter((w: any) => w.current_status !== 'Ready Stock').forEach((w: any) => { const m = parseModelLabel(String(w.model_name || '')).model; cnt.set(m, (cnt.get(m) || 0) + num(w.total_pieces)); });
    (data.ready || []).forEach((r: any) => { const m = String(r.model_name || '-'); cnt.set(m, (cnt.get(m) || 0) + num(r.ready_pieces)); });
    const noSheet = sheets ? Array.from(cnt.entries()).filter(([m, q]) => q > 0 && m !== '-' && !sheets[modelKey(m)]).sort((a, b) => b[1] - a[1]).map(([m, q]) => [m, q] as Cell[]) : [];

    // Ready Stock is now priced per BATCH (Local Name), size by size – list the batches that still have no size-wise rate / no photo
    const rb = new Map<string, { code: string; model: string; design: string; pcs: number }>();
    (data.ready || []).forEach((r: any) => { const q = num(r.ready_pieces); if (q <= 0) return; const k = bkey(r.batch_code); const v = rb.get(k) || { code: String(r.batch_code || '-'), model: String(r.model_name || '-'), design: String(r.design_no || '-'), pcs: 0 }; v.pcs += q; rb.set(k, v); });
    const noDesignPrice = binfo ? Array.from(rb.entries()).filter(([k]) => !Object.values(binfo[k]?.rates || {}).some((x: any) => (x?.price || 0) > 0)).sort((a, b) => b[1].pcs - a[1].pcs).map(([, v]) => [v.code, nameFor(names, v.code) || '-', v.model, v.design, v.pcs] as Cell[]) : [];
    const noPhoto = binfo && photoFn ? Array.from(rb.entries()).filter(([k, v]) => !binfo[k]?.main && !photoFn.batchPhotoOf(v.code) && !photoFn.localPhotoOf(nameFor(names, v.code))).sort((a, b) => b[1].pcs - a[1].pcs).map(([, v]) => [v.code, nameFor(names, v.code) || '-', v.model, v.design, v.pcs] as Cell[]) : [];

    const sizeNames = new Map<string, number>();
    (data.wip || []).filter((w: any) => /\s-\s*[A-Z0-9 ]*\sSIZE$/i.test(String(w.model_name || ''))).forEach((w: any) => { const m = String(w.model_name); sizeNames.set(m, (sizeNames.get(m) || 0) + num(w.total_pieces)); });
    const sizeInName = Array.from(sizeNames.entries()).sort((a, b) => b[1] - a[1]).map(([m, q]) => [m, q] as Cell[]);

    const noReason = (orders || []).filter(o => (o.status === 'REJECTED' || o.status === 'CANCELLED') && !String(o.reason || '').trim()).map(o => [o.no, String(o.date).slice(0, 10), o.party, o.status] as Cell[]);

    const t = (ta: string, en: string) => tr(ta, en);
    return [
      { key: 'rate', color: '#b91c1c', title: t('துணி விலை பதிவாகாத பேட்ச்கள்', 'Batches with no fabric rate'), why: t('செலவு ₹0 அல்லது மிகக் குறைவாகத் தெரியும் → லாபம் தவறாகக் காட்டும்.', 'Cost shows ₹0 or far too low → profit looks wrong.'), where: t('கொள்முதல் (GRN) → அந்தத் துணியின் ரேட் (மீட்டருக்கு) பதியவும்.', 'Purchase (GRN) → enter the rate per metre of that fabric.'), headers: [t('பேட்ச்', 'Batch'), t('மாடல்', 'Model'), t('பீஸ்', 'Pcs'), t('தேதி', 'Date')], rows: noRate },
      { key: 'price', color: '#b45309', title: t('விற்பனை விலை இல்லாத பேட்ச்கள்', 'Batches with no selling price'), why: t('லாபம் / லாப % கணக்கிட முடியாது.', 'Profit / margin % cannot be worked out.'), where: t('மாஸ்டர்கள் → பொருள் / டிசைன் → விலை பதியவும் (அல்லது கட்டிங்கில் விலை).', 'Masters → Product / Design → enter the price (or the price at cutting).'), headers: [t('பேட்ச்', 'Batch'), t('மாடல்', 'Model'), t('பீஸ்', 'Pcs'), t('தேதி', 'Date')], rows: noPrice },
      { key: 'dprice', color: '#b45309', title: t('சைஸ் வாரி ரேட் இல்லாத ரெடி ஸ்டாக் பேட்ச்கள்', 'Ready Stock batches with no size-wise rate'), why: t('கேட்டலாக் / ஆர்டரில் ரேட் "-" என்று வரும்.', 'Catalog / orders show the rate as "-".'), where: t('ரெடி ஸ்டாக் → ✏️ திருத்து → சைஸ் வாரி ரேட் / MRP.', 'Ready Stock → ✏️ Edit → size-wise Rate / MRP.'), headers: [t('பேட்ச்', 'Batch'), t('லோக்கல் பெயர்', 'Local Name'), t('மாடல்', 'Model'), t('டிசைன்', 'Design'), t('ரெடி பீஸ்', 'Ready pcs')], rows: noDesignPrice },
      { key: 'nophoto', color: '#0e7490', title: t('படம் இல்லாத ரெடி ஸ்டாக் பேட்ச்கள்', 'Ready Stock batches with no photo'), why: t('கேட்டலாக் அட்டையில் படம் காலியாக இருக்கும்.', 'The Catalog card shows no picture.'), where: t('கேட்டலாக் → "Take a picture" / ரெடி ஸ்டாக் → 🖼️.', 'Catalog → "Take a picture" / Ready Stock → 🖼️.'), headers: [t('பேட்ச்', 'Batch'), t('லோக்கல் பெயர்', 'Local Name'), t('மாடல்', 'Model'), t('டிசைன்', 'Design'), t('ரெடி பீஸ்', 'Ready pcs')], rows: noPhoto },
      { key: 'sheet', color: '#be123c', title: t('காஸ்ட் ஷீட் இல்லாத மாடல்கள்', 'Models without a Cost Sheet'), why: t('தையல் / பேக்கிங் / ஓவர்ஹெட் செலவு கணக்கில் வராது.', 'Stitching / packing / overhead cost is missing.'), where: t('காஸ்டிங் & ரேட் ஃபிக்ஸர் → காஸ்ட் ஷீட்.', 'Costing & Rate Fixer → Cost Sheet.'), headers: [t('மாடல்', 'Model'), t('பீஸ் (ஸ்டாக் + புரொடக்ஷன்)', 'Pcs (stock + WIP)')], rows: noSheet },
      { key: 'wage', color: '#7c3aed', title: t('கூலி ₹0 உள்ள தையல் பதிவுகள்', 'Stitching entries with rate ₹0'), why: t('தையல்காரர் கூலி / பேட்ச் செலவு குறைவாகத் தெரியும்.', 'Tailor wages / batch cost look too low.'), where: t('தையல்காரர் → பதிவேடு → அந்தப் பதிவைத் திருத்தி கூலி பதியவும்.', 'Tailor → Ledger → edit the entry and enter the rate.'), headers: [t('தையல்காரர்', 'Tailor'), t('பேட்ச்', 'Batch'), t('பதிவுகள்', 'Entries'), t('பீஸ்', 'Pcs')], rows: noWage },
      { key: 'name', color: '#0369a1', title: t('மாடல் பெயரில் சைஸ் சேர்ந்த தொடக்கப் பதிவுகள்', 'Opening entries with the size inside the model name'), why: t('ஒரே மாடல் பல பெயர்களாகப் பிரிந்து அறிக்கைகளில் தனித்தனியாகத் தெரியும்.', 'One model splits into many names and shows separately in reports.'), where: t('இவை தொடக்க இருப்புப் பதிவுகள்; மாடல் பெயரிலிருந்து " - L SIZE" பகுதியை நீக்கிச் சரிசெய்யலாம்.', 'These are opening-stock entries; remove the " - L SIZE" part from the model name.'), headers: [t('மாடல் பெயர்', 'Model name'), t('பீஸ்', 'Pcs')], rows: sizeInName },
      { key: 'reason', color: '#475569', title: t('காரணம் இல்லாமல் ரத்து / நிராகரித்த ஆர்டர்கள்', 'Cancelled / rejected orders with no reason'), why: t('ஆர்டர் ஏன் தவறியது என்று பகுப்பாய்வு செய்ய முடியாது.', 'You cannot analyse why orders are lost.'), where: t('இனி ரத்து / நிராகரிப்புக்குக் காரணம் கட்டாயம் (பழையவற்றுக்கு மட்டும் இல்லை).', 'A reason is now compulsory (only the old ones lack it).'), headers: [t('ஆர்டர்', 'Order'), t('தேதி', 'Date'), t('பார்ட்டி', 'Party'), t('நிலை', 'Status')], rows: noReason }
    ];
  }, [data, calcBatch, sheets, orders, binfo, photoFn]);

  const loading = sheets === null || orders === null || binfo === null || photoFn === null;
  const total = sections.reduce((a, s) => a + s.rows.length, 0);
  const doc = {
    title: tr('தரவுத் தரச் சரிபார்ப்பு', 'Data Quality Check'),
    headers: [tr('பிரிவு', 'Section'), tr('விவரம்', 'Details')],
    rows: sections.flatMap(s => s.rows.map(r => [s.title, r.join(' | ')] as Cell[])),
    footer: sections.map(s => `${s.title}: ${s.rows.length}`)
  };

  return (
    <div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        <div style={{ fontSize: 13, color: '#475569', flex: 1, minWidth: 240 }}>{tr('இவற்றைச் சரிசெய்தால் லாபம், வளர்ச்சிப் பகுப்பாய்வு, வணிக அறிக்கைகள் எல்லாம் உண்மையான எண்களைத் தரும். இந்தப் பக்கம் எதையும் மாற்றாது.', 'Fix these and Batch Profit, Growth Analysis and Business Reports give real numbers. This page changes nothing.')}</div>
        <ShareBar doc={doc} />
      </div>
      {loading ? <div style={{ color: '#64748b' }}>{tr('ஏற்றுகிறது…', 'Loading…')}</div> : total === 0 ? <div style={{ color: '#166534', fontWeight: 700 }}>{tr('👍 எல்லாத் தரவும் சரியாக உள்ளது.', '👍 All data looks complete.')}</div> : sections.map(s => (
        <div key={s.key} style={{ marginBottom: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, borderLeft: `5px solid ${s.color}`, background: '#f8fafc', padding: '8px 10px', borderRadius: 6 }}>
            <b style={{ fontSize: 14 }}>{s.title}</b>
            <span style={{ background: s.rows.length ? s.color : '#16a34a', color: 'white', borderRadius: 12, padding: '1px 9px', fontSize: 12, fontWeight: 700 }}>{s.rows.length ? s.rows.length : '✓'}</span>
          </div>
          {s.rows.length > 0 && <>
            <div style={{ fontSize: 12, color: '#64748b', margin: '4px 2px' }}>{s.why} <b>{tr('எங்கே சரிசெய்ய: ', 'Where to fix: ')}</b>{s.where}</div>
            <TableWrap minWidth={460}>
              <thead><tr style={{ background: s.color, color: 'white' }}>{s.headers.map((h, i) => <th key={i} style={styles.thSub}>{h}</th>)}</tr></thead>
              <tbody>{s.rows.length === 0 ? <EmptyRow cols={s.headers.length} text="-" /> : s.rows.slice(0, 15).map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}>{r.map((c, j) => <td key={j} style={j === 0 ? { ...styles.td, fontWeight: 'bold' } : styles.td}>{c}</td>)}</tr>)}</tbody>
            </TableWrap>
            {s.rows.length > 15 && <div style={{ fontSize: 11, color: '#64748b', marginTop: 3 }}>{tr(`மேலும் ${s.rows.length - 15} உள்ளன — எல்லாவற்றையும் காண Excel / PDF பொத்தானைப் பயன்படுத்தவும்.`, `${s.rows.length - 15} more — use the Excel / PDF button to see all.`)}</div>}
          </>}
        </div>
      ))}
    </div>
  );
}
