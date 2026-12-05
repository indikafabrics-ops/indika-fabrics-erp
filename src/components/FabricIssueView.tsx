import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchAll } from '../lib/supabase';
import { money, num, r3 } from '../lib/helpers';
import { loadBatchNames, nameFor } from '../lib/batchNames';
import type { Cell, ShareDoc } from '../lib/share';
import ShareBar from './ShareBar';
import { loadStockBale } from '../lib/stockBale';
import { TableWrap, styles, useDialogA11y } from './ui';
import { tr } from '../lib/i18n';

const dateOf = (v: any) => String(v || '').slice(0, 10);

/** 👁️ Full view of one saved Fabric Issue / Cutting entry (fabrics with Supplier, Bill, Bale, sizes, End Bit, photos) with Print / PDF / WhatsApp. */
export default function FabricIssueView({ cut, onClose }: { cut: any; onClose: () => void }) {
  const [stock, setStock] = useState<any[]>([]);
  const [bills, setBills] = useState<any[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [sbale, setSbale] = useState<Record<string, string>>({});
  const box = useRef<HTMLDivElement>(null);
  useDialogA11y(box, onClose);
  useEffect(() => {
    (async () => {
      try {
        const ids = (Array.isArray(cut.selected_fabrics_json) ? cut.selected_fabrics_json : []).map((f: any) => f.stockId).filter(Boolean);
        loadStockBale().then(setSbale).catch(() => { /* optional */ });
        const [s, b, n] = await Promise.all([
          fetchAll('pommys_fabric_stock', 'id,item_name,design_no,color,bill_id,rate_per_meter'),
          fetchAll('pommys_grn_bills', 'id,bill_no,bill_date,supplier_name,bale_no,no_of_bales'),
          loadBatchNames().catch(() => ({} as Record<string, string>))
        ]);
        setStock(s.filter((x: any) => ids.some((i: any) => String(i) === String(x.id)))); setBills(b); setNames(n);
      } catch { /* the view still shows what the batch itself holds */ }
    })();
  }, [cut]);

  const d = useMemo(() => {
    const fs: any[] = Array.isArray(cut.selected_fabrics_json) ? cut.selected_fabrics_json : [];
    const lines = fs.map(f => {
      const s: any = stock.find(x => String(x.id) === String(f.stockId)); const b: any = s ? bills.find(x => String(x.id) === String(s.bill_id)) : null;
      const rate = num(s?.rate_per_meter);
      return { item: f.item_name || s?.item_name || '-', design: f.design_no || '-', color: f.color || '-', supplier: b?.supplier_name || '-', billNo: b?.bill_no || '-', bale: sbale[String(f.stockId)] || b?.bale_no || '-', m: num(f.issueMeters), rate, value: num(f.issueMeters) * rate, colorImg: f.color_image || '' };
    });
    const issued = lines.reduce((a, l) => a + l.m, 0);
    const value = lines.reduce((a, l) => a + l.value, 0);
    const sizes: any[] = (Array.isArray(cut.size_pieces_json) ? cut.size_pieces_json : []).filter((z: any) => num(z.pieces) > 0);
    const hasFixed = sizes.length > 0 && sizes.every(z => num(z.consumption) > 0);
    const fixedM = sizes.reduce((a, z) => a + num(z.pieces) * num(z.consumption), 0);
    const end = num(cut.end_bit_meters);
    const local = nameFor(names, cut.batch_code);
    const doc: ShareDoc = {
      title: `Fabric Issue — ${cut.batch_code}`,
      subtitle: `${cut.product_model || '-'}${local ? ' • ' + local : ''} • ${dateOf(cut.created_at)}`,
      headers: [tr('பொருள்', 'Item'), tr('டிசைன்', 'Design'), tr('நிறம்', 'Color'), tr('சப்ளையர்', 'Supplier'), tr('பில் எண்', 'Bill No'), tr('பேல் எண்(கள்)', 'Bale No(s)'), tr('இஷ்யூ மீ', 'Issue M'), tr('ரேட் ₹', 'Rate ₹'), tr('மதிப்பு ₹', 'Value ₹')],
      rows: lines.map(l => [l.item, l.design, l.color, l.supplier, l.billNo, l.bale, r3(l.m), l.rate, money(l.value)] as Cell[]),
      footer: [
        tr(`மொத்த இஷ்யூ: ${r3(issued)} மீ • துணி ₹${money(value)}`, `Total issued: ${r3(issued)} M • Fabric ₹${money(value)}`),
        tr(`சைஸ் வாரி: ${sizes.map(z => `${z.size} × ${z.pieces}${num(z.consumption) ? ` (${z.consumption} மீ/பீஸ்)` : ''}`).join(', ') || '-'} • மொத்தம் ${num(cut.total_pieces)} பீஸ்`, `By size: ${sizes.map(z => `${z.size} × ${z.pieces}${num(z.consumption) ? ` (${z.consumption} M/Pc)` : ''}`).join(', ') || '-'} • Total ${num(cut.total_pieces)} Pcs`),
        tr(`எண்ட் பிட்: ${r3(end)} மீ${hasFixed ? tr(` • நிலையான பயன்பாடு ${r3(fixedM)} மீ • வீணானது ${r3(issued - end - fixedM)} மீ`, ` • Fixed consumption ${r3(fixedM)} M • wasted ${r3(issued - end - fixedM)} M`) : ''}`, `End Bit: ${r3(end)} M${hasFixed ? tr(` • நிலையான பயன்பாடு ${r3(fixedM)} மீ • வீணானது ${r3(issued - end - fixedM)} மீ`, ` • Fixed consumption ${r3(fixedM)} M • wasted ${r3(issued - end - fixedM)} M`) : ''}`)
      ]
    };
    const modelImg = fs.map(f => f.model_image).find(Boolean) || '';
    const imgs = [modelImg && { t: 'Model', u: modelImg }, ...lines.filter(l => l.colorImg).map(l => ({ t: `${l.design} ${l.color}`, u: l.colorImg }))].filter(Boolean) as { t: string; u: string }[];
    return { doc, sizes, imgs };
  }, [cut, stock, bills, names, sbale]);

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.75)', zIndex: 1000, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 14 }}>
      <div ref={box} role="dialog" aria-modal="true" tabIndex={-1} aria-label={tr('துணி இஷ்யூ விவரம்', 'Fabric Issue detail')} onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, width: '100%', maxWidth: 900, maxHeight: '92vh', overflowY: 'auto', padding: 18, textAlign: 'left' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <div><div style={{ fontWeight: 'bold', fontSize: 17 }}>{d.doc.title}</div><div style={{ fontSize: 12, color: '#64748b' }}>{d.doc.subtitle}</div></div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><ShareBar doc={d.doc} /><button type="button" aria-label={tr('துணி இஷ்யூ பார்வையை மூடு', 'Close Fabric Issue View')} onClick={onClose} style={styles.secondaryBtn}>{tr(`மூடு`, `Close`)}</button></div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', margin: '12px 0' }}>
          {d.imgs.length === 0 ? <div style={{ fontSize: 12, color: '#b45309', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '8px 12px' }}>{tr(`📷 படம் இல்லை — பட்டியலில் ✏️ திருத்து அழுத்தி படம் ஏற்றலாம்.`, `📷 No photo — press ✏️ Edit in the list to upload one.`)}</div>
            : d.imgs.map((m, k) => <a key={k} href={m.u} target="_blank" rel="noreferrer" style={{ textAlign: 'center', fontSize: 11, color: '#475569', textDecoration: 'none' }}><img src={m.u} alt={m.t} style={{ width: 120, height: 120, objectFit: 'cover', borderRadius: 8, border: '1px solid #cbd5e1' }} /><div>{m.t}</div></a>)}
        </div>
        <TableWrap minWidth={720}><thead><tr style={{ background: '#1e293b', color: 'white' }}>{d.doc.headers.map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{d.doc.rows.map((r, k) => <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}>{r.map((c, j) => <td key={j} style={styles.td}>{String(c ?? '')}</td>)}</tr>)}</tbody></TableWrap>
        <TableWrap minWidth={420}><thead><tr style={{ background: '#475569', color: 'white' }}>{[tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs'), tr('சராசரி மீ/பீஸ்', 'Avg M/Pc'), tr('மீட்டர்', 'Meters'), tr('விலை', 'Price'), tr('எம்ஆர்பி', 'MRP')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>{d.sizes.map((z, k) => <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{z.size}</td><td style={styles.td}>{z.pieces}</td><td style={styles.td}>{num(z.consumption) || '-'}</td><td style={styles.td}>{num(z.consumption) ? r3(num(z.pieces) * num(z.consumption)) : '-'}</td><td style={styles.td}>{num(z.price) || '-'}</td><td style={styles.td}>{num(z.mrp) || '-'}</td></tr>)}</tbody></TableWrap>
        <div style={{ marginTop: 10, fontSize: 13, fontWeight: 'bold', color: '#0f172a' }}>{(d.doc.footer || []).map((f, k) => <div key={k}>{f}</div>)}</div>
      </div>
    </div>
  );
}
