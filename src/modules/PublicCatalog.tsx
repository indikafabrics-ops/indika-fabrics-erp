import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { fetchAll, errMsg, POMMYS_LOGO_URL } from '../lib/supabase';
import { num, computeShowroomLines, sizeOfRow } from '../lib/helpers';
import { loadSizeLedger, loadCutSizes, sizesFor, sortSizes, NO_SIZE, type SizeMap } from '../lib/sizeLedger';
import { loadModelPhotos, loadBatchMeta } from '../lib/batchMeta';
import { loadDesignMaster, designLookup, rateFor, type Swatch } from '../lib/masterStore';
import { loadBatchNames, nameFor } from '../lib/batchNames';
import { loadBatchInfo, infoForBatch, bkey, unifyItemRates, type BatchInfo } from '../lib/batchInfo';
import { loadStockCats, catOf, type StockCat } from '../lib/stockCat';
import { tr } from '../lib/i18n';

/**
 * Public catalog page (no login) – opened from the link that Salesman / Customer Catalog sends on WhatsApp.
 *   /?m=<Model>&d=<Design>        one design
 *   /?list=<Stock பிரிவு | ALL>   every design that has stock
 * Shows every uploaded photo, the size-wise rate / MRP and the stock qty.
 */
export const catalogLink = (model: string, design: string) => `${window.location.origin}/?m=${encodeURIComponent(model)}&d=${encodeURIComponent(design)}`;
export const catalogListLink = (cat: string) => `${window.location.origin}/?list=${encodeURIComponent(cat || 'ALL')}`;
export const isPublicCatalogUrl = () => { try { const p = new URLSearchParams(window.location.search); return p.has('m') || p.has('list'); } catch { return false; } };

interface PCard { model: string; design: string; material: string; fit: string; photos: string[]; swatches: Swatch[]; colors: Map<string, number>; sizeStock: Map<string, number>; rateInfo: any }

export default function PublicCatalog() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const qModel = params.get('m') || ''; const qDesign = params.get('d') || ''; const qList = params.get('list');
  const [cards, setCards] = useState<PCard[] | null>(null);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const single = !!qModel;
        const [ready, transfers, photos, master, ledger, cutSizes, cats] = await Promise.all([
          fetchAll('pommys_ready_stock', '*', single ? (q: any) => q.eq('model_name', qModel) : undefined),
          fetchAll('pommys_showroom_transfers', '*', single ? (q: any) => q.eq('model_name', qModel) : undefined),
          loadModelPhotos(),
          loadDesignMaster(),
          loadSizeLedger().catch(() => ({} as Record<string, SizeMap>)),
          loadCutSizes().catch(() => ({} as Record<string, SizeMap>)),
          loadStockCats().catch(() => ({} as Record<string, StockCat>))
        ]);
        const dm = designLookup(master);
        const binfo0 = await loadBatchInfo().catch(() => ({} as Record<string, BatchInfo>));
        const rows = ready.filter((r: any) => num(r.ready_pieces) > 0 && (qList && qList !== 'ALL' ? catOf(cats, String(r.batch_code || '')) === qList : catOf(cats, String(r.batch_code || '')) !== 'Online Stock'));
        const meta = await loadBatchMeta(rows.map((r: any) => ({ batch_code: r.batch_code || '', model_name: r.model_name })));
        const bn = await loadBatchNames().catch(() => ({} as Record<string, string>));
        const binfo = unifyItemRates(binfo0, rows, (r: any) => { const nm = nameFor(bn, String(r.batch_code || '')); return nm ? `${r.model_name}|${r.design_no && r.design_no !== '-' ? r.design_no : meta[r.batch_code || '']?.design || '-'}|${nm}`.toLowerCase() : ''; });
        const map = new Map<string, PCard>();
        const keyOf = (m: string, d: string) => `${String(m || '-').trim() || '-'}|${String(d || '-').trim() || '-'}`.toLowerCase();
        const ensure = (m: string, d: string, batch = ''): PCard => {
          // one card per BATCH: its own rate / MRP / material / fit / photos – nothing is merged or averaged with another batch
          const k = keyOf(m, d) + '|' + batch.trim().toLowerCase(); let c = map.get(k);
          if (!c) { const mm0 = String(m || '-').trim() || '-', dd0 = String(d || '-').trim() || '-'; const info = batch ? infoForBatch(binfo[bkey(batch)], dm(mm0, dd0), mm0, dd0) : dm(mm0, dd0); c = { model: String(m || '-').trim() || '-', design: String(d || '-').trim() || '-', material: info?.material || '', fit: info?.fit || '', photos: (info?.photos || []).filter(Boolean), swatches: (info?.swatches || []).filter(s => s && (s.photo || s.name)), colors: new Map(), sizeStock: new Map(), rateInfo: info }; map.set(k, c); }
          return c;
        };
        rows.forEach((r: any) => {
          const mm = meta[r.batch_code || ''];
          const design = r.design_no && r.design_no !== '-' ? r.design_no : mm?.design || '-';
          const col = (r.color && r.color !== '-' ? r.color : mm?.color || '-') as string;
          const c = ensure(r.model_name, design, String(r.batch_code || ''));
          if (binfo[bkey(r.batch_code)]?.main && !c.photos.includes(binfo[bkey(r.batch_code)].main as string)) c.photos.unshift(binfo[bkey(r.batch_code)].main as string);
          const tot = Math.floor(num(r.ready_pieces));
          c.colors.set(col, (c.colors.get(col) || 0) + tot);
          const by = sizesFor(String(r.batch_code || ''), tot, ledger, cutSizes);
          const sizes = Object.keys(by).length ? by : { [NO_SIZE]: tot };
          Object.entries(sizes).forEach(([sz, q]) => c.sizeStock.set(sz, (c.sizeStock.get(sz) || 0) + q));
        });
        if (false) { // Showroom stock is retail — never shown in the public wholesale catalog
          computeShowroomLines(transfers).forEach(l => { if (l.pcs > 0) { const c = ensure(l.model, l.design); c.colors.set(l.color, (c.colors.get(l.color) || 0) + l.pcs); } });
          transfers.forEach((t: any) => {
            const q = num(t.transferred_pieces); if (!q) return;
            const c = map.get(keyOf(t.model_name, t.design_no)); if (!c) return;
            const sz = sizeOfRow(t) === '-' ? NO_SIZE : sizeOfRow(t);
            c.sizeStock.set(sz, (c.sizeStock.get(sz) || 0) + q);
          });
        }
        let list = Array.from(map.values());
        list.forEach(c => {
          c.sizeStock.forEach((v, k) => { if (v <= 0) c.sizeStock.delete(k); });
          // every uploaded photo: design photos, then each colour's photo
          const seen = new Set<string>(c.photos);
          const add = (u?: string) => { if (u && !seen.has(u)) { seen.add(u); c.photos.push(u); } };
          add(photos.photoOf(c.model, c.design, '-'));
          Array.from(c.colors.keys()).forEach(col => add(photos.photoOf(c.model, c.design, col)));
        });
        list = list.filter(c => Array.from(c.colors.values()).reduce((a, b) => a + b, 0) > 0);
        if (single) list = list.filter(c => !qDesign || c.design.toLowerCase() === qDesign.trim().toLowerCase());
        list.sort((a, b) => (a.model + a.design).localeCompare(b.model + b.design));
        setCards(list);
      } catch (err: any) { setError(tr('கேட்லாக்கை ஏற்ற முடியவில்லை: ', 'Could not load Catalog: ') + errMsg(err)); }
    })();
  }, [qModel, qDesign, qList]);

  const box: CSSProperties = { border: '1px solid #e2e8f0', borderRadius: 12, background: 'white', padding: 12, marginBottom: 16 };
  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: 12, fontFamily: 'system-ui, sans-serif', background: '#f1f5f9', minHeight: '100vh' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
        <img src={POMMYS_LOGO_URL} alt={tr('Pommys', 'Pommys')} style={{ height: 40, borderRadius: 6 }} />
        <b style={{ fontSize: 18, color: '#0f172a' }}>{tr(`Pommys Collection`, `Pommys Collection`)}</b>
      </div>
      {error && <div style={{ ...box, color: '#b91c1c' }}>{error}</div>}
      {!cards && !error && <div style={{ ...box, color: '#64748b', fontWeight: 'bold' }}>{tr(`⏳ ஏற்றுகிறது...`, `⏳ Loading...`)}</div>}
      {cards && cards.length === 0 && <div style={{ ...box, color: '#64748b' }}>{tr(`இந்த டிசைன் தற்போது ஸ்டாக்கில் இல்லை.`, `This design is not in stock at present.`)}</div>}
      {cards && cards.map((c, ci) => {
        const sizes = Array.from(new Set([...Array.from(c.sizeStock.keys()), ...Object.keys(c.rateInfo?.rates || {})])).sort(sortSizes);
        const total = Array.from(c.sizeStock.values()).reduce((a, b) => a + b, 0) || Array.from(c.colors.values()).reduce((a, b) => a + b, 0);
        return (
          <div key={ci} style={box}>
            <div style={{ fontSize: 17, fontWeight: 'bold', color: '#0f172a' }}>{c.model}</div>
            <div style={{ fontSize: 13, color: '#475569', marginBottom: 8 }}>{tr(`டிசைன்:`, `Design:`)} <b>{c.design}</b>{c.material ? ` • ${c.material}` : ''}{c.fit ? ` • ${c.fit}` : ''}</div>
            {c.photos.length > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8, marginBottom: 10 }}>
                {c.photos.map((u, i) => <img key={u + i} src={u} alt={`${c.model} ${i + 1}`} loading="lazy" onClick={() => setZoom(u)} style={{ width: '100%', aspectRatio: '3 / 4', objectFit: 'cover', objectPosition: 'center top', borderRadius: 8, cursor: 'zoom-in' }} />)}
              </div>
            )}
            {c.swatches.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                {c.swatches.map((s, i) => (
                  <div key={i} style={{ textAlign: 'center', fontSize: 11, color: '#475569' }}>
                    {s.photo ? <img src={s.photo} alt={s.name || 'colour'} loading="lazy" onClick={() => setZoom(s.photo || '')} style={{ width: 52, height: 52, objectFit: 'cover', borderRadius: 8, cursor: 'zoom-in' }} /> : <div style={{ width: 52, height: 52, borderRadius: 8, background: '#e2e8f0' }} />}
                    <div style={{ maxWidth: 56, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</div>
                  </div>))}
              </div>
            )}
            {sizes.length > 0 && (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                <thead><tr style={{ background: '#1e293b', color: 'white' }}>{[['Size', tr('சைஸ்', 'Size')], ['Rate ₹', tr('விலை ₹', 'Rate ₹')], ['MRP ₹', tr('எம்ஆர்பி ₹', 'MRP ₹')], ['Stock', tr('ஸ்டாக்', 'Stock')]].map(([k, h]) => <th key={k} style={{ padding: '6px 8px', textAlign: k === 'Size' ? 'left' : 'right' }}>{h}</th>)}</tr></thead>
                <tbody>{sizes.map(sz => { const r = rateFor(c.rateInfo, sz); const q = c.sizeStock.get(sz) || 0; return (
                  <tr key={sz} style={{ borderBottom: '1px solid #e2e8f0' }}>
                    <td style={{ padding: '6px 8px', fontWeight: 'bold' }}>{sz === NO_SIZE ? '—' : sz}</td>
                    <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 'bold', color: '#0369a1' }}>{r.price ? `₹${r.price}` : '-'}</td>
                    <td style={{ padding: '6px 8px', textAlign: 'right', color: '#64748b' }}>{r.mrp ? `₹${r.mrp}` : '-'}</td>
                    <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 'bold', color: q > 0 ? '#059669' : '#dc2626' }}>{q > 0 ? q : 'Out'}</td>
                  </tr>); })}
                </tbody>
              </table>
            )}
            <div style={{ marginTop: 8, fontSize: 13, color: '#334155' }}>
              <b>{tr(`மொத்த ஸ்டாக்: ${total} பீஸ்`, `Total stock: ${total} Pcs`)}</b>
              {c.colors.size > 0 && <div style={{ marginTop: 4 }}>Colours: {Array.from(c.colors.entries()).map(([k, v]) => `${k === '-' ? 'Stock' : k} (${v})`).join(' • ')}</div>}
            </div>
          </div>);
      })}
      {zoom && (
        <div onClick={() => setZoom('')} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.85)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'zoom-out' }}>
          <img src={zoom} alt="zoom" style={{ maxWidth: '96vw', maxHeight: '96vh', objectFit: 'contain' }} />
        </div>
      )}
    </div>
  );
}
