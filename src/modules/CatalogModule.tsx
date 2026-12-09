import { useEffect, useMemo, useState } from 'react';
import { openWhatsApp } from '../lib/share';
import { fetchAll, errMsg } from '../lib/supabase';
import { r3, num, uniqueSorted, computeShowroomLines, sizeOfRow } from '../lib/helpers';
import { loadSizeLedger, loadCutSizes, sizesFor, sortSizes, NO_SIZE, type SizeMap } from '../lib/sizeLedger';
import { code128Svg } from '../lib/code128';
import ZoomViewer, { type ZoomItem } from '../components/ZoomViewer';
import { GalleryEditor } from '../components/GallerySlots';
import { loadModelPhotos } from '../lib/batchMeta';
import { uploadBatchPhoto, uploadLocalPhoto } from '../lib/image';
import { loadBatchMeta } from '../lib/batchMeta';
import { loadDesignMaster, designLookup, type Swatch } from '../lib/masterStore';
import { loadBatchInfo, infoForBatch, bkey, unifyItemRates, type BatchInfo } from '../lib/batchInfo';
import { SwatchChips } from '../components/GallerySlots';
import { loadBatchNames, nameFor } from '../lib/batchNames';
import { STOCK_CATS, catLabel, catOf, loadStockCats, type StockCat } from '../lib/stockCat';
import { catalogLink, catalogListLink } from './PublicCatalog';
import { ErrorBanner, Loading, Modal, notify, styles } from '../components/ui';
import { addToCart, inCartQty, useCart } from '../lib/orderCart';
import { loadReserved } from '../lib/orderStock';
import { tr } from '../lib/i18n';

function FabricCatalog({ hideCostRate, hideStockQty }: { hideCostRate: boolean; hideStockQty: boolean }) {
  const [designs, setDesigns] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [color, setColor] = useState('');
  const [inStockOnly, setInStockOnly] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const rows = await fetchAll('pommys_fabric_stock', 'id,item_name,design_no,color,rate_per_meter,image_url,available_meters');
        // one card per Design + Color (latest purchase wins for photo / rate)
        const map = new Map<string, any>();
        rows.forEach(r => {
          const key = `${String(r.design_no || '-').toLowerCase()}|${String(r.color || '-').toLowerCase()}|${String(r.item_name || '').toLowerCase()}`;
          const cur = map.get(key);
          map.set(key, {
            item_name: r.item_name, design_no: r.design_no, color: r.color,
            rate_per_meter: r.rate_per_meter || cur?.rate_per_meter,
            image_url: r.image_url || cur?.image_url,
            available: (cur?.available || 0) + num(r.available_meters)
          });
        });
        setDesigns(Array.from(map.values()).reverse());
      } catch (err: any) {
        setError(tr('கேட்லாக்கை ஏற்ற முடியவில்லை: ', 'Could not load Catalog: ') + errMsg(err));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const colors = uniqueSorted(designs.map(d => d.color));
  const q = search.trim().toLowerCase();
  const shown = designs.filter(d => {
    if (color && d.color !== color) return false;
    if (inStockOnly && d.available <= 0.01) return false;
    if (q && !`${d.design_no} ${d.item_name} ${d.color}`.toLowerCase().includes(q)) return false;
    return true;
  });

  return (
    <div>
      {error && <div style={{ marginBottom: '12px' }}><ErrorBanner message={error} /></div>}
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '16px', alignItems: 'center' }}>
        <input type="text" placeholder={tr('🔍 டிசைன் / பொருள் தேடுக...', '🔍 Search Design / Item...')} value={search} onChange={e => setSearch(e.target.value)} style={{ ...styles.input, maxWidth: '260px' }} />
        <select value={color} onChange={e => setColor(e.target.value)} style={{ ...styles.input, maxWidth: '180px' }}>
          <option value="">{tr(`எல்லா நிறங்களும்`, `All Colors`)}</option>
          {colors.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 'bold', color: '#475569', cursor: 'pointer' }}>
          <input type="checkbox" checked={inStockOnly} onChange={e => setInStockOnly(e.target.checked)} /> {tr(`ஸ்டாக்கில் உள்ளவை மட்டும்`, `In stock only`)}
        </label>
        <span style={{ fontSize: '12px', color: '#64748b' }}>{tr(`${shown.length} டிசைன்(கள்)`, `${shown.length} Design(s)`)}</span>
      </div>
      {loading ? <Loading /> : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '14px' }}>
          {shown.length === 0 ? <p style={{ color: '#64748b' }}>{tr(`கேட்லாக்கில் டிசைன் எதுவும் இல்லை.`, `No designs in the Catalog.`)}</p> : shown.map((d, i) => (
            <div key={i} style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px', background: '#f8fafc' }}>
              {d.image_url ? (
                <img src={d.image_url} alt={d.design_no || 'Design'} loading="lazy" style={{ width: '100%', height: '160px', objectFit: 'cover', objectPosition: 'center top', borderRadius: '6px', marginBottom: '10px' }} />
              ) : (
                <div style={{ height: '160px', background: '#e2e8f0', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '10px', color: '#64748b', fontSize: '12px' }}>{tr(`படம் இல்லை`, `No Image`)}</div>
              )}
              <div style={{ fontWeight: 'bold', color: '#0f172a' }}>Design: {d.design_no || '-'}</div>
              <div style={{ fontSize: '12px', color: '#475569' }}>Item: {d.item_name || '-'}{d.color && d.color !== '-' ? ` | Color: ${d.color}` : ''}</div>
              <div style={{ fontSize: '12px', marginTop: '4px', fontWeight: 'bold', color: d.available > 0.01 ? '#059669' : '#dc2626' }}>
                {d.available > 0.01 ? (hideStockQty ? tr('✅ ஸ்டாக் உள்ளது', '✅ In Stock') : tr(`✅ ${r3(d.available)} மீ உள்ளது`, `✅ ${r3(d.available)} M available`)) : tr('❌ ஸ்டாக் இல்லை', '❌ Out of Stock')}
              </div>
              {!hideCostRate && <div style={{ fontSize: '13px', color: '#0369a1', fontWeight: 'bold', marginTop: '6px' }}>Fabric Rate: ₹{d.rate_per_meter || 0}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}


interface ColorLine { color: string; godown: number; showroom: number }
interface GarmentCard { model: string; design: string; image: string; colorCount: number; colors: Map<string, ColorLine>; batches: Set<string>; names: Set<string>; material: string; fit: string; sizes: string; price: number; mrp: number; photos: string[]; swatches: Swatch[]; rates: { size: string; price: number; mrp: number }[]; sizeStock: Map<string, { godown: number; showroom: number }>; nameSizes: Map<string, SizeMap>; batchInfo: Map<string, { name: string; sizes: SizeMap; photo: string }>; designImg: boolean; hideMain: boolean; /** size → every distinct 'price|mrp' given by this Local Name's batches (only when they differ) */ conflicts: Map<string, string[]>; /** Local Name this card stands for ('' = every name / unnamed) */ name: string; /** unique card key: model|design|name */ ckey: string }

/** Salesman "menu card": one card per Model + Design with photo, colors and live stock. */
function GarmentCatalog({ hideStockQty, canEdit, cartKind, onOpenCart, mrpOnly = false, hideMrp = false }: { hideStockQty: boolean; canEdit: boolean; cartKind?: 'order' | 'indent'; onOpenCart?: () => void; mrpOnly?: boolean; hideMrp?: boolean }) {
  const cart = useCart();
  const [reserved, setReserved] = useState<Map<string, number>>(new Map()); // Ready pieces promised to booked (On Process) orders
  useEffect(() => { if (cartKind) loadReserved().then(setReserved).catch(() => undefined); }, [cartKind]);
  const [qtyIn, setQtyIn] = useState<Record<string, Record<string, string>>>({}); // `${model}|${design}` → size → typed Pcs
  const [raw, setRaw] = useState<any>(null);
  // Godown division shown: Main Stock first; 'ALL' = every division + Showroom (customers always see ALL)
  const [catF, setCatF] = useState<string>(hideStockQty ? 'ALL' : 'Main Stock');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [color, setColor] = useState('');
  const [inStockOnly, setInStockOnly] = useState(true);
  const [filterOpen, setFilterOpen] = useState(true);
  const [fModel, setFModel] = useState('');
  const [fDesign, setFDesign] = useState('');
  const [fMaterial, setFMaterial] = useState('');
  const [fFit, setFFit] = useState('');
  const [fSize, setFSize] = useState('');
  const [sortRate, setSortRate] = useState<'' | 'low' | 'high' | 'stock' | 'new'>('stock'); // default: most stock first
  const [zoom, setZoom] = useState<{ items: ZoomItem[]; start: number } | null>(null);
  const [batchBusy, setBatchBusy] = useState('');
  const uploadForBatch = async (code: string, file: File | null) => {
    if (!file) return;
    setBatchBusy(code);
    try { await uploadBatchPhoto(code, file); notify(tr(`📷 ${code} படம் சேமிக்கப்பட்டது.`, `📷 ${code} photo saved.`), 'ok'); setReloadKey(k => k + 1); }
    catch (e: any) { notify(tr('படம் ஏறவில்லை: ', 'Photo did not upload: ') + errMsg(e), 'err'); } finally { setBatchBusy(''); }
  };
  const [localBusy, setLocalBusy] = useState('');
  const [noPhotoOnly, setNoPhotoOnly] = useState(false);
  const uploadForLocal = async (name: string, file: File | null) => {
    if (!file || !name) return;
    setLocalBusy(name);
    try { await uploadLocalPhoto(name, file); notify(tr(`📷 ${name} படம் சேமிக்கப்பட்டது.`, `📷 ${name} photo saved.`), 'ok'); setReloadKey(k => k + 1); }
    catch (e: any) { notify(tr('படம் ஏறவில்லை: ', 'Photo did not upload: ') + errMsg(e), 'err'); } finally { setLocalBusy(''); }
  };
  const [view, setView] = useState<'grid' | 'slide'>('grid');
  const [slideIdx, setSlideIdx] = useState(0);
  const [editing, setEditing] = useState<{ model: string; design: string; batch: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [labelCopies, setLabelCopies] = useState('1');
  // ✔ choose many designs and send them to a customer in ONE WhatsApp message with rates
  const [waSel, setWaSel] = useState<Set<string>>(new Set());
  const [waOpen, setWaOpen] = useState(false);
  const [waRate, setWaRate] = useState(true); const [waMrp, setWaMrp] = useState(true); const [waMeta, setWaMeta] = useState(true);
  const [waText, setWaText] = useState('');
  const [touchX, setTouchX] = useState<number | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [ready, transfers, photos, cats] = await Promise.all([
          fetchAll('pommys_ready_stock', '*'),
          fetchAll('pommys_showroom_transfers', '*'),
          loadModelPhotos(),
          loadStockCats().catch(() => ({} as Record<string, StockCat>))
        ]);
        const readyRows = ready.filter((r: any) => num(r.ready_pieces) > 0);
        // rows that carry no design/color (older entries) are resolved from their cutting batch
        const meta = await loadBatchMeta(readyRows.map((r: any) => ({ batch_code: r.batch_code || '', model_name: r.model_name })));
        const dm = designLookup(await loadDesignMaster());
        const bnames = await loadBatchNames().catch(() => ({} as Record<string, string>));
        const [ledger, cutSizes] = await Promise.all([loadSizeLedger().catch(() => ({} as Record<string, SizeMap>)), loadCutSizes().catch(() => ({} as Record<string, SizeMap>))]);
        const binfoRaw = await loadBatchInfo().catch(() => ({} as Record<string, BatchInfo>));
        // one item (Model + Design + Local Name) = one rate per size: the last edited one
        const binfo = unifyItemRates(binfoRaw, readyRows, (r: any) => { const nm = nameFor(bnames, String(r.batch_code || '')); return nm ? `${r.model_name}|${r.design_no && r.design_no !== '-' ? r.design_no : meta[r.batch_code || '']?.design || '-'}|${nm}`.toLowerCase() : ''; });
        setRaw({ readyRows, transfers, photos, meta, dm, bnames, ledger, cutSizes, cats, binfo });
      } catch (err: any) {
        setError(tr('கேட்லாக்கை ஏற்ற முடியவில்லை: ', 'Could not load Catalog: ') + errMsg(err));
      } finally {
        setLoading(false);
      }
    })();
  }, [reloadKey]);

  /** cards for the chosen Godown division (the data is loaded once; switching the tab only re-groups it) */
  const cards: GarmentCard[] = useMemo(() => {
    if (!raw) return [];
    const { readyRows: allReady, transfers, photos, meta, bnames, ledger, cutSizes, cats } = raw;
    const binfo = raw.binfo as Record<string, BatchInfo>;
    const dm = raw.dm as ReturnType<typeof designLookup>;
    const { photoOf, countOf, batchPhotoOf, localPhotoOf } = photos;
    const whole = catF === 'ALL';
    /** wholesale Order Form: Online Stock and Showroom Stock are never offered */
    const wholesale = !!cartKind;
    /** one card per Local Name (the Staff 'எல்லாம் + Showroom' summary stays design-wise because Showroom stock has no Local Name) */
    const split = true; // every batch (Local Name) is its OWN card – nothing is merged by Model + Design
    const readyRows = whole ? (wholesale ? allReady.filter((r: any) => catOf(cats, String(r.batch_code || '')) !== 'Online Stock') : allReady) : allReady.filter((r: any) => catOf(cats, String(r.batch_code || '')) === catF);
        const map = new Map<string, GarmentCard>();
        const bump = (card: GarmentCard, sizes: SizeMap, where: 'godown' | 'showroom', nm: string) => {
          Object.entries(sizes).forEach(([sz, q]) => {
            const cur = card.sizeStock.get(sz) || { godown: 0, showroom: 0 };
            cur[where] += q; card.sizeStock.set(sz, cur);
            if (nm) { const ns = card.nameSizes.get(nm) || {}; ns[sz] = (ns[sz] || 0) + q; card.nameSizes.set(nm, ns); }
          });
        };
        /** every batch of one Local Name (+ Model + Design) shares ONE card with all its sizes – a card is split only when the SAME size would need two different rates (a rate is never averaged or borrowed) */
        const add = (model: string, design: string, col: string, godown: number, showroom: number, batch = '', nm = '', rowSizes: SizeMap = {}) => {
          const m = String(model || '-').trim() || '-';
          const d = String(design || '-').trim() || '-';
          const c = String(col || '-').trim() || '-';
          const info = batch ? infoForBatch(binfo[bkey(batch)], dm(m, d), m, d) : dm(m, d);
          const newCard = (key: string): GarmentCard => ({ model: m, design: d, image: '', colorCount: 0, colors: new Map(), batches: new Set<string>(), names: new Set<string>(), material: info?.material || '', fit: info?.fit || '', sizes: info?.sizes || '', price: 0, mrp: 0, photos: (info?.photos || []).filter(Boolean), swatches: info?.swatches || [], rates: Object.entries(info?.rates || {}).map(([size, r]) => ({ size, price: Number(r.price || 0), mrp: Number(r.mrp || 0) })), sizeStock: new Map(), nameSizes: new Map(), batchInfo: new Map(), designImg: false, hideMain: !!info?.hideMain, conflicts: new Map(), name: nm, ckey: key });
          let card: GarmentCard | undefined;
          if (!batch) { // Showroom-only line: no batch, so the design's own size rates are kept for it
            const key = `${m}|${d}||`.toLowerCase();
            card = map.get(key);
            if (!card) { card = newCard(key); map.set(key, card); }
          } else {
            const ak = [m, d, nm].join('|').toLowerCase(); // ONE card per Model + Design + Local Name – never split by size or by rate
            card = map.get(ak);
            if (!card) { card = newCard(ak); map.set(ak, card); }
            else {
              Object.entries(info?.rates || {}).forEach(([size, r]) => {
                const p = Number(r.price || 0), mr = Number(r.mrp || 0);
                const cur = card!.rates.find(x => x.size === size);
                if (!cur) { card!.rates.push({ size, price: p, mrp: mr }); return; }
                if (cur.price !== p || cur.mrp !== mr) { // two batches of this Local Name carry different rates for this size: show both, never average
                  const set = card!.conflicts.get(size) || [`${cur.price}|${cur.mrp}`];
                  if (!set.includes(`${p}|${mr}`)) set.push(`${p}|${mr}`);
                  card!.conflicts.set(size, set);
                }
              });
              (info?.photos || []).filter(Boolean).forEach(u => { if (!card!.photos.includes(u)) card!.photos.push(u); });
              (info?.swatches || []).forEach(w => { if (!card!.swatches.some(x => x.name === w.name && x.photo === w.photo)) card!.swatches.push(w); });
            }
          }
          if (batch) { card.batches.add(batch); if (nameFor(bnames, batch)) card.names.add(nameFor(bnames, batch)); }
          const ck = c.toLowerCase();
          const line = card.colors.get(ck) || { color: c, godown: 0, showroom: 0 };
          line.godown += godown;
          line.showroom += showroom;
          card.colors.set(ck, line);
          return card;
        };
        readyRows.forEach((r: any) => {
          const mm = meta[r.batch_code || ''];
          const design = r.design_no && r.design_no !== '-' ? r.design_no : mm?.design || '-';
          const col = r.color && r.color !== '-' ? r.color : mm?.color || '-';
          const tot = Math.floor(num(r.ready_pieces));
          const by = sizesFor(String(r.batch_code || ''), tot, ledger, cutSizes);
          const sizes = Object.keys(by).length ? by : { [NO_SIZE]: tot };
          const card = add(r.model_name, design, col, num(r.ready_pieces), 0, String(r.batch_code || ''), nameFor(bnames, String(r.batch_code || '')), sizes);
          if (card) {
            bump(card, sizes, 'godown', nameFor(bnames, String(r.batch_code || '')));
            const bc = String(r.batch_code || '');
            if (bc) { const bi = card.batchInfo.get(bc) || { name: nameFor(bnames, bc), sizes: {} as SizeMap, photo: binfo[bkey(bc)]?.main || batchPhotoOf(bc) }; Object.entries(sizes).forEach(([sz, q]) => { bi.sizes[sz] = (bi.sizes[sz] || 0) + q; }); card.batchInfo.set(bc, bi); }
          }
        });
        if (whole && !wholesale) computeShowroomLines(transfers).forEach(l => { if (l.pcs > 0) add(l.model, l.design, l.color, 0, l.pcs); });
        if (whole && !wholesale) transfers.forEach((t: any) => {
          const q = num(t.transferred_pieces); if (!q) return;
          const card = map.get(`${String(t.model_name || '-').trim() || '-'}|${String(t.design_no || '-').trim() || '-'}||`.toLowerCase());
          if (card) bump(card, { [sizeOfRow(t) === '-' ? NO_SIZE : sizeOfRow(t)]: q }, 'showroom', nameFor(bnames, String(t.batch_code || '')));
        });
        map.forEach(card => card.sizeStock.forEach((v, k) => { if (v.godown + v.showroom <= 0) card.sizeStock.delete(k); }));

        const list = Array.from(map.values());
        const namesPerDesign = new Map<string, number>(); // how many DIFFERENT Local Names share this Model + Design
        { // counted over EVERY godown (not only the tab shown), so a design whose other Local Name sits in another godown is never taken as "one name only"
          const seenN = new Map<string, Set<string>>();
          const note = (m: string, d: string, nm: string) => { const k = `${String(m || '-').trim() || '-'}|${String(d || '-').trim() || '-'}`; const st = seenN.get(k) || new Set<string>(); st.add(nm || '-'); seenN.set(k, st); };
          allReady.forEach((r: any) => { const mm = meta[r.batch_code || '']; note(r.model_name, r.design_no && r.design_no !== '-' ? r.design_no : mm?.design || '-', nameFor(bnames, String(r.batch_code || ''))); });
          list.forEach(c => note(c.model, c.design, c.name));
          seenN.forEach((st, k) => namesPerDesign.set(k, st.size));
        }
        list.forEach(card => {
          card.colorCount = countOf(card.model, card.design);
          const own = Array.from(card.batchInfo.keys()).map(b => binfo[bkey(b)]?.main).find(Boolean) || '';
          const lp = card.name ? localPhotoOf(card.name) : '';
          const bp = Array.from(card.batchInfo.values()).find(b => b.photo);
          if (own) { card.image = own; return; } // the cover uploaded in 🖼️ for this batch
          // a design with ONE Local Name only: the design's already-uploaded photos clearly belong to it, so they are used when the Local Name has no photo of its own
          const soleName = !!card.name && namesPerDesign.get(`${card.model}|${card.design}`) === 1;
          if (soleName && !lp && !bp) {
            const info = dm(card.model, card.design);
            card.photos = card.photos.length ? card.photos : (info?.photos || []).filter(Boolean); card.swatches = card.swatches.length ? card.swatches : (info?.swatches || []);
          } else if (card.name) { // a Local Name card shows ONLY its own photo: the Local Name's photo, else the first photo of its own batches — never the design's shared photo
            card.image = card.hideMain ? '' : lp || (bp ? bp.photo : '') || card.photos[0] || '';
            return;
          }
          if (card.batchInfo.size > 0) { // the main picture is the first BATCH photo; only when no batch has one, the design's photo is shown (marked "Design Photo")
            const first = Array.from(card.batchInfo.values()).find(b => b.photo);
            if (first) { card.image = first.photo; return; }
            // Existing (opening) stock without its own photo stays EMPTY – it is never shown with another design's picture
            // …except the photo uploaded for exactly this Model + Design when this design's ONLY Local Name in stock is this card (then it is this stock's own photo)
            if (!soleName && [...card.batchInfo.keys()].every(b => catOf(cats, b) === 'Existing Stock')) { card.image = ''; return; }
            card.designImg = true;
          }
          for (const line of card.colors.values()) {
            const img = photoOf(card.model, card.design, line.color);
            if (img) { card.image = card.image || img; }
          }
          if (card.hideMain) card.image = '';
          if (!card.image && !card.hideMain) card.image = photoOf(card.model, card.design, '-');
          if (!card.image && card.photos[0]) card.image = card.photos[0];
        });
        list.sort((a, b) => (a.model + a.design + a.name).localeCompare(b.model + b.design + b.name));
        return list;
  }, [raw, catF, cartKind]);

  /** Pcs promised to booked orders are shared out over the Local Name cards of one Item + Size, so no card offers more than is really free */
  const resShare = useMemo(() => {
    const m = new Map<string, number>(); const groups = new Map<string, GarmentCard[]>();
    cards.forEach(c => { const k = `${c.model}|${c.design}`; groups.set(k, [...(groups.get(k) || []), c]); });
    groups.forEach((cs, k) => {
      const sizes = new Set<string>(); cs.forEach(c => c.sizeStock.forEach((_v, sz) => sizes.add(sz)));
      sizes.forEach(sz => { let rem = reserved.get(`${k}|${sz}`) || 0; cs.forEach(c => { const take = Math.min(rem, c.sizeStock.get(sz)?.godown || 0); m.set(`${c.ckey}|${sz}`, take); rem -= take; }); });
    });
    return m;
  }, [cards, reserved]);
  const resOf = (card: GarmentCard, sz: string) => resShare.get(`${card.ckey}|${sz}`) || 0;

  /** one barcode label per size (Code 128 = MODEL-DESIGN-SIZE) */
  const printSizeLabels = (card: GarmentCard) => {
    const sizes = visSizes(card).filter(sz => sz !== NO_SIZE);
    if (sizes.length === 0) return notify(tr('இந்த டிசைனுக்கு சைஸ் விவரம் இல்லை.', 'This design has no size details.'), 'err');
    const w = window.open('', '_blank'); if (!w) return;
    const esc = (x: any) => String(x ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
    const ascii = (x: string) => x.replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, '-');
    const n = Math.max(1, Math.min(50, Number(labelCopies) || 1));
    const cards = sizes.map(sz => {
      const r = rateOf(card, sz); const code = ascii(`${card.model}-${card.design}-${sz}`);
      const one = `<div class="l">${code128Svg(code, 45, 2)}<div class="c">${esc(code)}</div><div class="s">${esc(card.model)} • ${esc(card.design)} • Size <b>${esc(sz)}</b></div>${r.mrp ? `<div class="m">MRP ₹${r.mrp}</div>` : ''}</div>`;
      return one.repeat(n);
    }).join('');
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Size Labels</title><style>body{font-family:Arial,sans-serif;margin:10px}.g{display:flex;flex-wrap:wrap;gap:8px}.l{border:1px dashed #64748b;padding:6px;width:220px;text-align:center;page-break-inside:avoid}.l svg{max-width:100%;height:auto}.c{font-size:11px}.s{font-size:12px}.m{font-weight:bold;font-size:15px}</style></head><body><div class="g">${cards}</div><script>window.onload=function(){setTimeout(function(){window.print()},500)}<\/script></body></html>`);
    w.document.close();
  };
  // WhatsApp-ல் Link மட்டும் போகும்; Link-ஐத் திறந்தால் எல்லா Photo, Size, Rate, Stock-ம் தெரியும் (Login தேவையில்லை)
  const shareCard = (card: GarmentCard, _lines: ColorLine[]) => { void openWhatsApp(catalogLink(card.model, card.design)); };

  const shareAll = () => { void openWhatsApp(catalogListLink(catF)); };

  // ----- many designs → one WhatsApp message with rates -----
  const keyOf = (c: GarmentCard) => c.ckey;
  const toggleSel = (c: GarmentCard) => setWaSel(prev => { const n = new Set(prev); const k = keyOf(c); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const buildMsg = (rate: boolean, mrp: boolean, meta: boolean): string => {
    const picked = cards.filter(c => waSel.has(keyOf(c)));
    const out: string[] = [tr('🧵 *பொம்மிஸ் கலெக்ஷன்*', '🧵 *Pommys Collection*'), ''];
    picked.forEach((c, i) => {
      const ln = c.name || Array.from(c.names)[0];
      out.push(`${i + 1}) *${c.model} — ${c.design}*${ln && !hideStockQty ? ` (${ln})` : ''}`);
      if (meta) { const m = [c.material && `${tr('மெட்டீரியல்', 'Material')}: ${c.material}`, c.fit && `${tr('ஃபிட்', 'Fit')}: ${c.fit}`].filter(Boolean).join(' | '); if (m) out.push(m); }
      const groups = new Map<string, string[]>();
      visSizes(c).forEach(sz => { const r = rateOf(c, sz); const k = `${r.price || 0}|${r.mrp || 0}`; groups.set(k, [...(groups.get(k) || []), sz]); });
      groups.forEach((szs, k) => {
        const [pr, mr] = k.split('|').map(Number);
        const bits = [rate && !mrpOnly && pr > 0 ? `₹${pr}` : '', mrp && !hideMrp && mr > 0 ? `${tr('எம்ஆர்பி', 'MRP')} ₹${mr}` : ''].filter(Boolean).join('  ');
        if (bits) out.push(`${szs.join(', ')} : ${bits}`);
      });
      visSizes(c).filter(sz => c.conflicts.has(sz)).forEach(sz => out.push(`⚠ ${sz}: ${uniqVals(c.conflicts.get(sz)!, 0).map(v => v ? '₹' + v : '-').join(' / ')}`));
      out.push('');
    });
    out.push(tr(`மொத்தம் ${picked.length} டிசைன்(கள்)`, `Total ${picked.length} design(s)`));
    return out.join('\n');
  };
  const openWaPanel = () => { setWaText(buildMsg(waRate, waMrp, waMeta)); setWaOpen(true); };
  const rebuildWa = (r: boolean, m: boolean, me: boolean) => setWaText(buildMsg(r, m, me));

  const printSheet = () => {
    const esc = (t: string) => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
    const body = shown.map(({ card, lines }) => `
      <div class="c">
        ${card.image ? `<img src="${esc(card.image)}"/>` : `<div class="np">${tr('படம் இல்லை', 'No Photo')}</div>`}
        <b>${esc(card.model)}</b><br/>${tr('டிசைன்', 'Design')}: ${esc(card.design)}${card.colorCount > 0 ? ` • ${card.colorCount} ${tr('நிறங்கள்', 'Colours')}` : ''}${!hideStockQty && card.batches.size ? `<br/>${tr('பேட்ச்', 'Batch')}: ${esc(Array.from(card.batches).join(', '))}${card.names.size ? ' (' + esc(Array.from(card.names).join(', ')) + ')' : ''}` : ''}${card.material ? `<br/>${tr('மெட்டீரியல்', 'Material')}: ${esc(card.material)}` : ''}${card.fit ? ` • ${tr('ஃபிட்', 'Fit')}: ${esc(card.fit)}` : ''}${card.sizes ? `<br/>${tr('சைஸ்', 'Size')}: ${esc(card.sizes)}` : ''}${card.price > 0 ? `<br/><b>${tr('விலை', 'Price')}: ₹${card.price}${card.mrp > 0 ? ` • ${tr('எம்ஆர்பி', 'MRP')} ₹${card.mrp}` : ''}</b>` : ''}${card.rates.length ? `<br/>${tr('சைஸ் ரேட்', 'Size Rate')}: ${esc(card.rates.map(r => `${r.size} ₹${r.price || '-'}${r.mrp ? '/' + r.mrp : ''}`).join(', '))}` : ''}
        <div class="cl">${lines.map(l => esc(l.color === '-' ? tr('ஸ்டாக்', 'Stock') : l.color) + (hideStockQty ? '' : ` (${l.godown + l.showroom})`)).join(' • ')}</div>
      </div>`).join('');
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(`<html><head><meta charset="utf-8"><title>${tr('பொம்மிஸ் கேட்லாக்', 'Pommys Catalog')}</title><style>
      body{font-family:sans-serif;margin:14px} h2{margin:0 0 10px}
      .g{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
      .c{border:1px solid #ccc;border-radius:8px;padding:8px;page-break-inside:avoid;font-size:13px}
      .c img{width:100%;height:210px;object-fit:cover;border-radius:6px;margin-bottom:6px}
      .np{height:210px;background:#eee;display:flex;align-items:center;justify-content:center;color:#777;margin-bottom:6px}
      .cl{color:#555;margin-top:4px;font-size:12px}
    </style></head><body><h2>${tr('பொம்மிஸ் கேட்லாக்', 'Pommys Catalog')} – ${new Date().toLocaleDateString('en-IN')}</h2><div class="g">${body}</div>
    <script>window.onload=function(){setTimeout(function(){window.print()},600)}<\/script></body></html>`);
    w.document.close();
  };

  const sizeKeys = (card: GarmentCard) => { const inStock = Array.from(card.sizeStock.keys()); const all = hideStockQty && inStock.length ? inStock : Array.from(new Set([...inStock, ...card.rates.map(r => r.size)])); /* sizes with no stock are never shown */ const have = all.filter(sz => { const st = card.sizeStock.get(sz); return !!st && (cartKind ? st.godown > 0 : st.godown + st.showroom > 0); }); return have.sort(sortSizes); };
  /** distinct prices (i=0) or MRPs (i=1) of a size whose batches disagree */
  const uniqVals = (vals: string[], i: number) => Array.from(new Set(vals.map(v => Number(v.split('|')[i] || 0))));
  const visSizes = (card: GarmentCard) => { const all = sizeKeys(card); return fSize ? all.filter(sz => sz === fSize) : all; };
  const sizePcs = (card: GarmentCard, sz: string) => { const st = card.sizeStock.get(sz); return st ? st.godown + st.showroom : 0; };
  /** each size has its OWN rate; the design's general price is used only for a size that has none */
  const rateOf = (card: GarmentCard, size: string) => { const r = card.rates.find(x => x.size === size); return { price: r && r.price > 0 ? r.price : 0, mrp: r && r.mrp > 0 ? r.mrp : 0, own: !!(r && r.price > 0) }; };
  const zoomItemsOf = (card: GarmentCard): ZoomItem[] => {
    const items: ZoomItem[] = [];
    if (card.image) items.push({ src: card.image, label: `${card.model} ${card.design}` });
    if (card.name) Array.from(card.batchInfo.values()).forEach(b => { if (b.photo && b.photo !== card.image) items.push({ src: b.photo, label: b.name || 'Batch' }); });
    card.photos.forEach((u, i) => { if (u && u !== card.image) items.push({ src: u, label: ['Front', 'Back', 'Side', 'Close-up'][i] || `Photo ${i + 1}` }); });
    card.swatches.forEach(sw => { if (sw.photo) items.push({ src: sw.photo, label: `Colour: ${sw.name || ''}`.trim() }); });
    return items;
  };
  const openZoom = (card: GarmentCard, start: number) => setZoom({ items: zoomItemsOf(card), start });
  const addCard = (card: GarmentCard) => {
    const k = card.ckey; const q = qtyIn[k] || {};
    const items = visSizes(card).map(sz => ({ sz, n: Math.floor(Number(q[sz]) || 0) })).filter(x => x.n > 0);
    if (items.length === 0) return notify(tr('ஏதேனும் ஒரு சைஸுக்கு ஆர்டர் பீஸ் உள்ளிடவும்.', 'Enter order Pcs for at least one size.'), 'err');
    for (const x of items) { const have = Math.max(0, (card.sizeStock.get(x.sz)?.godown || 0) - resOf(card, x.sz)); const used = inCartQty(cart, card.model, card.design, x.sz, catF === 'ALL' ? '' : catF, undefined, card.name); if (x.n + used > have) return notify(tr(`சைஸ் ${x.sz}: ஸ்டாக் ${have} பீஸ் மட்டுமே (கார்ட்டில் ${used}).`, `Size ${x.sz}: only ${have} Pcs in stock (${used} in Cart).`), 'err'); }
    addToCart(items.map(x => ({ model: card.model, design: card.design, size: x.sz, qty: x.n, cat: catF === 'ALL' ? '' : catF, nm: card.name })));
    setQtyIn(p => ({ ...p, [k]: {} }));
    notify(tr(`🛒 ${items.reduce((t, x) => t + x.n, 0)} பீஸ் கார்ட்டில் சேர்க்கப்பட்டது.`, `🛒 ${items.reduce((t, x) => t + x.n, 0)} Pcs added to Cart.`));
  };
  const renderCard = (card: GarmentCard, lines: ColorLine[], big = false) => {
    const sizes = visSizes(card);
    const zi = zoomItemsOf(card);
    return (
      <div key={card.ckey} style={{ border: '1px solid #e5e7eb', borderRadius: '14px', padding: '12px', background: 'white', boxShadow: '0 2px 10px rgba(15,23,42,0.08)' }}>
        {!cartKind && <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: waSel.has(keyOf(card)) ? '#166534' : '#475569', marginBottom: 6, cursor: 'pointer' }}><input type="checkbox" aria-label={tr(`தேர்வு ${card.model} ${card.design}`, `Select ${card.model} ${card.design}`)} checked={waSel.has(keyOf(card))} onChange={() => toggleSel(card)} /> {tr(`📲 அனுப்ப தேர்வு`, `📲 Select to send`)}</label>}
        <div style={big ? { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '20px', alignItems: 'start' } : undefined}>
        <div>
        {(() => {
          const tot = fSize ? sizePcs(card, fSize) : totalOf(lines);
          const badge = hideStockQty ? null : tot <= 0 ? { t: 'Sold Out', bg: '#dc2626' } : tot <= 10 ? { t: tr(`குறைவு • ${tot}`, `Low • ${tot}`), bg: '#f59e0b' } : null;
          return (
            <div style={{ position: 'relative', marginBottom: '10px' }}>
              {card.image ? (
                <img src={card.image} alt={card.design} loading="lazy" onClick={() => openZoom(card, 0)} style={{ width: '100%', aspectRatio: '3 / 4', maxHeight: big ? '78vh' : '420px', objectFit: 'cover', objectPosition: 'center top', borderRadius: '10px', cursor: 'zoom-in', background: '#f1f5f9', display: 'block' }} />
              ) : (
                <div style={{ aspectRatio: '3 / 4', background: '#e2e8f0', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b', fontSize: '12px' }}>{tr(`படம் இல்லை`, `No Photo`)}</div>
              )}
              {badge && <span style={{ position: 'absolute', right: 8, top: 8, background: badge.bg, color: 'white', borderRadius: 6, padding: '3px 9px', fontWeight: 700, fontSize: 11 }}>{badge.t}</span>}
              {card.colorCount > 1 && <span style={{ position: 'absolute', left: 8, top: 8, background: 'rgba(255,255,255,0.92)', color: '#334155', borderRadius: 6, padding: '3px 8px', fontWeight: 700, fontSize: 11 }}>{tr(`🎨 ${card.colorCount} நிறங்கள்`, `🎨 ${card.colorCount} ${tr('நிறங்கள்', 'Colours')}`)}</span>}
            </div>
          );
        })()}
        {!hideStockQty && card.name && (
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', margin: '-2px 0 8px', fontSize: 11 }}>
            <label style={{ fontWeight: 700, color: '#0369a1', cursor: localBusy === card.name ? 'wait' : 'pointer' }}>
              {localBusy === card.name ? tr('⏳ ஏற்றுகிறது...', '⏳ Loading...') : tr('📷 படம் எடு', '📷 Take photo')}
              <input type="file" accept="image/*" capture="environment" disabled={localBusy === card.name} aria-label={tr(`கேமரா படம் ${card.name}`, `Camera photo ${card.name}`)} style={{ display: 'none' }} onChange={e => { uploadForLocal(card.name, e.target.files && e.target.files[0] ? e.target.files[0] : null); e.target.value = ''; }} />
            </label>
            <label style={{ fontWeight: 700, color: '#0369a1', cursor: localBusy === card.name ? 'wait' : 'pointer' }}>
              🖼️ {card.image ? tr('கேலரியில் மாற்று', 'Change from gallery') : 'Gallery'}
              <input type="file" accept="image/*" disabled={localBusy === card.name} aria-label={tr(`படம் ${card.name}`, `Photo ${card.name}`)} style={{ display: 'none' }} onChange={e => { uploadForLocal(card.name, e.target.files && e.target.files[0] ? e.target.files[0] : null); e.target.value = ''; }} />
            </label>
            <span style={{ color: '#64748b' }}>{tr(`(${card.name}-க்கான படம்)`, `(Photo for ${card.name})`)}</span>
          </div>
        )}
        {card.photos.length > 1 && (
          <div style={{ display: 'flex', gap: '4px', marginBottom: '8px' }}>
            {card.photos.map((u, i) => <img key={i} src={u} alt={['Front', 'Back', 'Side', 'Close-up'][i] || ''} title={['Front', 'Back', 'Side', 'Close-up'][i] || ''} loading="lazy" onClick={() => { const at = zi.findIndex(x => x.src === u); openZoom(card, at < 0 ? 0 : at); }} style={{ width: 46, height: 58, objectFit: 'cover', objectPosition: 'center top', borderRadius: 6, border: '1px solid #cbd5e1', cursor: 'zoom-in' }} />)}
          </div>
        )}
        {card.swatches.length > 0 && <div style={{ marginBottom: '8px' }}><SwatchChips swatches={card.swatches} size={34} onZoom={i => { const sw = card.swatches[i]; const at = sw.photo ? zi.findIndex(x => x.src === sw.photo) : -1; if (at >= 0) openZoom(card, at); }} /></div>}
        </div>
        <div>
        <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '17px', letterSpacing: '0.2px' }}>{card.model}</div>
        <div style={{ fontSize: '13px', color: '#475569', marginBottom: '4px' }}>{tr(`டிசைன்:`, `Design:`)} <b>{card.design}</b></div>
        <div style={{ fontSize: '12px', color: '#334155', marginBottom: '8px', lineHeight: 1.6 }}>
          {!hideStockQty && card.names.size > 0 && <div>{tr(`லோக்கல் பெயர்:`, `Local Name:`)} <b style={{ color: '#6d28d9', fontSize: '14px' }}>{Array.from(card.names).slice(0, 2).join(', ')}{card.names.size > 2 ? ` +${card.names.size - 2}` : ''}</b>{card.batchInfo.size > 1 && <span style={{ color: '#64748b' }}> {tr(`• ${card.batchInfo.size} பேட்ச்`, `• ${card.batchInfo.size} Batch`)}</span>}</div>}
          {card.material && <div>{tr(`மெட்டீரியல்:`, `Material:`)} <b>{card.material}</b></div>}
          {card.fit && <div>{tr(`ஃபிட்:`, `Fit:`)} <b>{card.fit}</b></div>}
          {sizes.length === 0 && card.sizes && <div>{tr(`சைஸ்:`, `Size:`)} <b>{card.sizes}</b></div>}
          {sizes.length === 0 && (mrpOnly ? card.mrp > 0 : card.price > 0) && <div>{!mrpOnly && <>{tr(`விலை:`, `Price:`)} <b style={{ color: '#b91c1c' }}>₹{card.price}</b>{card.mrp > 0 && !hideMrp && ' • '}</>}{card.mrp > 0 && !hideMrp && <>{tr(`எம்ஆர்பி:`, `MRP:`)} <b>₹{card.mrp}</b></>}</div>}
        </div>
        {sizes.length > 0 && (
          <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, overflow: 'hidden', marginBottom: 10, background: 'white' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ background: 'linear-gradient(90deg,#0f172a,#334155)', color: 'white' }}>
                  <th style={{ padding: '7px 10px', textAlign: 'left', fontWeight: 600 }}>{tr(`சைஸ்`, `Size`)}</th>
                  {!hideStockQty && <th style={{ padding: '7px 8px', fontWeight: 600 }}>{tr(`எண்ணிக்கை`, `Qty`)}</th>}
                  {hideStockQty && cartKind && <th style={{ padding: '7px 8px', fontWeight: 600 }}>{tr(`ஸ்டாக்`, `Stock`)}</th>}
                  {!mrpOnly && <th style={{ padding: '7px 8px', fontWeight: 600 }}>{tr(`ரேட்`, `Rate`)}</th>}
                  {(mrpOnly || (!cartKind && !hideMrp)) && <th style={{ padding: '7px 8px', fontWeight: 600 }}>{tr(`எம்ஆர்பி`, `MRP`)}</th>}
                  {cartKind && <th style={{ padding: '7px 8px', fontWeight: 600, background: '#0f766e' }}>{tr(`ஆர்டர்`, `Order`)}</th>}
                </tr>
              </thead>
              <tbody>
                {sizes.map((sz, i) => {
                  const r = rateOf(card, sz); const st = card.sizeStock.get(sz) || { godown: 0, showroom: 0 };
                  return (
                    <tr key={sz} style={{ background: i % 2 ? '#f8fafc' : 'white', textAlign: 'center', borderTop: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '6px 10px', textAlign: 'left' }}><span style={{ display: 'inline-block', minWidth: 34, textAlign: 'center', background: '#eef2ff', color: '#3730a3', fontWeight: 700, borderRadius: 6, padding: '2px 8px' }}>{sz}</span></td>
                      {hideStockQty && cartKind && <td style={{ padding: '6px 8px' }}><span style={{ fontSize: 11, fontWeight: 700, color: st.godown > 0 ? '#166534' : '#b91c1c' }}>{st.godown > 0 ? tr('✅ உள்ளது', '✅ Available') : tr('— இல்லை', '— None')}</span></td>}
                      {!hideStockQty && <td style={{ padding: '6px 8px' }}><span style={{ display: 'inline-block', minWidth: 36, borderRadius: 999, padding: '2px 10px', fontWeight: 700, background: st.godown > 0 ? '#dcfce7' : '#fee2e2', color: st.godown > 0 ? '#166534' : '#b91c1c' }}>{st.godown}</span></td>}
                      {!mrpOnly && <td style={{ padding: '6px 8px', color: '#b91c1c', fontWeight: 800, fontSize: 15 }} title={card.conflicts.has(sz) ? tr('இந்த Local Name-ன் பேட்ச்களில் இந்த சைஸுக்கு வேறு வேறு ரேட் உள்ளது — Ready Stock → ✏️ Edit-ல் சரிசெய்யவும்', 'Batches of this Local Name have different rates for this size — fix in Ready Stock → ✏️ Edit') : undefined}>{card.conflicts.has(sz) ? <>{uniqVals(card.conflicts.get(sz)!, 0).map(v => v ? `₹${v}` : '-').join(' / ')} <span style={{ color: '#b45309' }}>⚠</span></> : r.price ? `₹${r.price}` : '-'}</td>}
                      {(mrpOnly || (!cartKind && !hideMrp)) && <td style={{ padding: '6px 8px', color: '#334155', fontWeight: 600 }}>{card.conflicts.has(sz) && uniqVals(card.conflicts.get(sz)!, 1).length > 1 ? <>{uniqVals(card.conflicts.get(sz)!, 1).map(v => v ? `₹${v}` : '-').join(' / ')} <span style={{ color: '#b45309' }}>⚠</span></> : r.mrp ? `₹${r.mrp}` : '-'}</td>}
                      {cartKind && <td style={{ padding: '4px 6px' }}>
                        {(() => { const free = Math.max(0, st.godown - resOf(card, sz) - inCartQty(cart, card.model, card.design, sz, catF === 'ALL' ? '' : catF, undefined, card.name)); return (
                        <input aria-label={tr(`ஆர்டர் பீஸ் ${card.model} ${card.design} ${sz}`, `Order Pcs ${card.model} ${card.design} ${sz}`)} type="number" min={0} step={1} max={free} disabled={free <= 0} title={st.godown <= 0 ? tr('ஸ்டாக் இல்லை', 'No stock') : free < st.godown ? tr(`கார்ட்டில் ஏற்கனவே ${st.godown - free} பீஸ் உள்ளது`, `${st.godown - free} Pcs already in Cart`) : ''} placeholder={free <= 0 ? (st.godown > 0 ? 'Cart' : '—') : '0'} value={(qtyIn[card.ckey] || {})[sz] || ''}
                          onChange={e => { const v = e.target.value; const k = card.ckey; setQtyIn(p => ({ ...p, [k]: { ...(p[k] || {}), [sz]: v === '' ? '' : String(Math.min(free, Math.max(0, Math.floor(Number(v) || 0)))) } })); }}
                          style={{ ...styles.tblInput, width: 70, textAlign: 'center', border: '2px solid #5eead4' }} />); })()}
                      </td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!hideStockQty && card.batchInfo.size > 0 && (
          <details open={card.batchInfo.size <= 2} style={{ marginBottom: 8, border: '1px solid #e9d5ff', borderRadius: 8, background: '#faf5ff' }}>
            <summary style={{ cursor: 'pointer', padding: '6px 8px', fontSize: 12, fontWeight: 700, color: '#6d28d9' }}>{tr('📦 பேட்ச் வாரி', '📦 By batch')} {card.name ? tr('ஸ்டாக்', 'Stock') : tr('படம் / ஸ்டாக்', 'Photo / Stock')} ({card.batchInfo.size})</summary>
            <div style={{ padding: '4px 8px 8px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {Array.from(card.batchInfo.entries()).map(([code, bi]) => (
                <div key={code} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', borderTop: '1px dashed #e9d5ff', paddingTop: 6 }}>
                  {bi.photo
                    ? <img src={bi.photo} alt={code} loading="lazy" onClick={() => setZoom({ items: [{ src: bi.photo, label: `${code}${bi.name ? ' — ' + bi.name : ''}` }], start: 0 })} style={{ width: 46, height: 58, objectFit: 'cover', objectPosition: 'center top', borderRadius: 6, border: '1px solid #cbd5e1', cursor: 'zoom-in', flex: 'none' }} />
                    : <div style={{ width: 46, height: 58, borderRadius: 6, background: '#e2e8f0', color: '#64748b', fontSize: 9, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', flex: 'none' }}>{tr(`படம் இல்லை`, `No Photo`)}</div>}
                  <div style={{ flex: 1, minWidth: 0, fontSize: 12 }}>
                    <div><b style={{ color: '#6d28d9' }}>{bi.name || code}</b>{bi.name && <span style={{ color: '#64748b' }}> • {code}</span>}</div>
                    <div style={{ color: '#334155' }}>{Object.keys(bi.sizes).filter(k => !fSize || k === fSize).sort(sortSizes).map(k => `${k === NO_SIZE ? 'Pcs' : k} ${bi.sizes[k]}`).join(' • ')}</div>
                    {!card.name && (
                    <div style={{ display: 'flex', gap: 10, marginTop: 3, flexWrap: 'wrap' }}>
                      <label style={{ fontSize: 11, fontWeight: 700, color: '#0369a1', cursor: batchBusy === code ? 'wait' : 'pointer' }}>
                        {batchBusy === code ? tr('⏳ ஏற்றுகிறது...', '⏳ Loading...') : tr('📷 படம் எடு', '📷 Take photo')}
                        <input type="file" accept="image/*" capture="environment" disabled={batchBusy === code} aria-label={tr(`கேமரா படம் ${code}`, `Camera photo ${code}`)} style={{ display: 'none' }} onChange={e => { uploadForBatch(code, e.target.files && e.target.files[0] ? e.target.files[0] : null); e.target.value = ''; }} />
                      </label>
                      <label style={{ fontSize: 11, fontWeight: 700, color: '#0369a1', cursor: batchBusy === code ? 'wait' : 'pointer' }}>
                        🖼️ {bi.photo ? tr('கேலரியில் மாற்று', 'Change from gallery') : 'Gallery'}
                        <input type="file" accept="image/*" disabled={batchBusy === code} aria-label={tr(`படம் ${code}`, `Photo ${code}`)} style={{ display: 'none' }} onChange={e => { uploadForBatch(code, e.target.files && e.target.files[0] ? e.target.files[0] : null); e.target.value = ''; }} />
                      </label>
                    </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </details>
        )}
        {cartKind && (() => {
          const k = card.ckey; const q = qtyIn[k] || {};
          const n = visSizes(card).reduce((t, sz) => t + Math.floor(Number(q[sz]) || 0), 0);
          return <button type="button" aria-label={tr(`கார்ட்டில் சேர் ${card.model} ${card.design}`, `Add to Cart ${card.model} ${card.design}`)} disabled={n <= 0} onClick={() => addCard(card)} style={{ ...styles.primaryBtn, width: '100%', padding: '8px', fontSize: '13px', marginTop: '8px', background: n > 0 ? '#0f766e' : '#94a3b8' }}>🛒 Add to Cart{n > 0 ? ` (${n} Pcs)` : ''}</button>;
        })()}
        {!cartKind && <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
          <button type="button" onClick={() => shareCard(card, lines)} style={{ ...styles.secondaryBtn, flex: 1, padding: '6px', fontSize: '12px', background: '#dcfce7', color: '#166534' }}>{tr(`📲 வாட்ஸ்அப்பில் பகிர்`, `📲 Share on WhatsApp`)}</button>
          {canEdit && sizes.length > 0 && <button type="button" title={tr('சைஸ் வாரி பார்கோடு லேபிள்', 'Size-wise barcode label')} onClick={() => printSizeLabels(card)} style={{ ...styles.secondaryBtn, padding: '6px 8px', fontSize: '12px' }}>🏷️</button>}
          {canEdit && <button type="button" onClick={() => setEditing({ model: card.model, design: card.design, batch: Array.from(card.batches)[0] || '' })} style={{ ...styles.secondaryBtn, flex: 1, padding: '6px', fontSize: '12px' }}>{tr(`🖼️ படம் திருத்து / நீக்கு`, `🖼️ Photo Edit / Delete`)}</button>}
        </div>}
        </div>
        </div>
      </div>
    );
  };

  const allColors = uniqueSorted(cards.flatMap(c => Array.from(c.colors.values()).map(l => l.color)));
  const allModels = uniqueSorted(cards.map(c => c.model));
  // the same word typed two ways (V NECK / V-NECK, Regular / REGULAR) is ONE entry in the filter lists
  const nk = (v: any) => String(v ?? '').toLowerCase().replace(/[\s\-_.]+/g, '');
  const dedupe = (a: string[]) => { const m = new Map<string, string>(); a.forEach(v => { const k = nk(v); if (!m.has(k)) m.set(k, v); }); return Array.from(m.values()); };
  const allDesigns = dedupe(uniqueSorted(cards.filter(c => !fModel || c.model === fModel).map(c => c.design)));
  const allMaterials = dedupe(uniqueSorted(cards.map(c => c.material).filter(Boolean)));
  const allFits = dedupe(uniqueSorted(cards.map(c => c.fit).filter(Boolean)));
  const allSizes = Array.from(new Set(cards.flatMap(c => sizeKeys(c)))).sort(sortSizes);
  const q = search.trim().toLowerCase();
  // lowest selling rate of a card (for Rate sort)
  const minRate = (card: GarmentCard) => { const rs = visSizes(card).map(sz => rateOf(card, sz).price).filter(v => v > 0); return rs.length ? Math.min(...rs) : (card.price > 0 ? card.price : 0); };
  let shown = cards.map(card => {
    const lines = Array.from(card.colors.values()).filter(l => (!color || l.color === color) && (!inStockOnly || l.godown + l.showroom > 0));
    return { card, lines };
  }).filter(x => x.lines.length > 0
    && (!fModel || x.card.model === fModel)
    && (!fDesign || nk(x.card.design) === nk(fDesign))
    && (!fMaterial || nk(x.card.material) === nk(fMaterial))
    && (!fFit || nk(x.card.fit) === nk(fFit))
    && (!noPhotoOnly || (!!x.card.name && !x.card.image))
    && (!fSize || (sizeKeys(x.card).includes(fSize) && (hideStockQty || !inStockOnly || sizePcs(x.card, fSize) > 0)))
    && (!q || `${x.card.model} ${x.card.design} ${x.lines.map(l => l.color).join(' ')}${hideStockQty ? '' : ` ${Array.from(x.card.names).join(' ')} ${Array.from(x.card.batches).join(' ')}`}`.toLowerCase().includes(q)));
  const totalOf = (lines: ColorLine[]) => lines.reduce((a, l) => a + l.godown + l.showroom, 0);
  const pcsOfCard = (card: GarmentCard, lines: ColorLine[]) => (fSize ? sizePcs(card, fSize) : totalOf(lines));
  if (sortRate === 'stock') {
    shown = [...shown].sort((a, b) => pcsOfCard(b.card, b.lines) - pcsOfCard(a.card, a.lines));
  } else if (sortRate === 'new') { // latest uploaded / entered first (to find new products)
    const addedAt = new Map<string, number>();
    (raw?.readyRows || []).forEach((r: any) => { const b = String(r.batch_code || ''); addedAt.set(b, Math.max(addedAt.get(b) || 0, num(r.id))); });
    const newest = (c: GarmentCard) => Array.from(c.batches).reduce((m, b) => Math.max(m, addedAt.get(b) || 0), 0);
    shown = [...shown].sort((a, b) => newest(b.card) - newest(a.card) || pcsOfCard(b.card, b.lines) - pcsOfCard(a.card, a.lines));
  } else if (sortRate) {
    shown = [...shown].sort((a, b) => { const ra = minRate(a.card), rb = minRate(b.card); if (!ra && !rb) return 0; if (!ra) return 1; if (!rb) return -1; return sortRate === 'low' ? ra - rb : rb - ra; });
  }
  const anyFilter = !!(fModel || fDesign || fMaterial || fFit || fSize || (sortRate && sortRate !== 'stock') || color || search);
  const clearAll = () => { setFModel(''); setFDesign(''); setFMaterial(''); setFFit(''); setFSize(''); setSortRate('stock'); setColor(''); setSearch(''); setSlideIdx(0); };
  const sel = (value: string, set: (v: string) => void, label: string, opts: string[]) => (
    <select aria-label={label} value={value} onChange={e => { set(e.target.value); setSlideIdx(0); }} style={{ ...styles.input, maxWidth: '170px', background: value ? '#eef2ff' : undefined }}>
      <option value="">{label}</option>
      {opts.map(o => <option key={o} value={o}>{o}</option>)}
    </select>
  );

  return (
    <div>
      {error && <div style={{ marginBottom: '12px' }}><ErrorBanner message={error} /></div>}
      {cartKind && cart.length > 0 && (
        <div style={{ position: 'sticky', top: 0, zIndex: 30, marginBottom: 10, background: '#0f766e', color: 'white', borderRadius: 10, padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', boxShadow: '0 4px 14px rgba(0,0,0,.2)' }}>
          <b>🛒 Cart: {new Set(cart.map(l => `${l.model}|${l.design}`)).size} Items • {cart.reduce((t, l) => t + l.qty, 0)} Pcs</b>
          <button type="button" aria-label={tr('கார்ட் திற', 'Open Cart')} onClick={() => onOpenCart && onOpenCart()} style={{ background: 'white', color: '#0f766e', border: 'none', borderRadius: 8, padding: '7px 16px', fontWeight: 'bold', cursor: 'pointer' }}>{cartKind === 'indent' ? tr('கார்ட் திற → இண்டென்ட் படிவம்', 'Open Cart → Indent Form') : tr('கார்ட் திற → ஆர்டர் படிவம்', 'Open Cart → Order Form')}</button>
        </div>
      )}
      {!hideStockQty && raw && (() => {
        const pcsIn = (c: string) => raw.readyRows.filter((r: any) => catOf(raw.cats, String(r.batch_code || '')) === c).reduce((a: number, r: any) => a + Math.floor(num(r.ready_pieces)), 0);
        const allPcs = raw.readyRows.filter((r: any) => !cartKind || catOf(raw.cats, String(r.batch_code || '')) !== 'Online Stock').reduce((a: number, r: any) => a + Math.floor(num(r.ready_pieces)), 0);
        // Order Form (Salesman / Customer): wholesale only — no Online Stock, no Showroom Stock
        const tabs: { k: string; t: string; n: number }[] = [...STOCK_CATS.filter(c => !cartKind || c !== 'Online Stock').map(c => ({ k: c as string, t: catLabel(c), n: pcsIn(c) })), { k: 'ALL', t: cartKind ? tr('எல்லாம் (கோடவுன் 1+2+3)', 'All (Godown 1+2+3)') : tr('எல்லாம் + ஷோரூம்', 'All + Showroom'), n: allPcs }];
        return (
          <div style={{ marginBottom: '12px' }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {tabs.map(x => (
                <button key={x.k} type="button" aria-label={tr(`கேட்லாக் ஸ்டாக் டேப் ${x.k}`, `Catalog stock tab ${x.k}`)} onClick={() => { setCatF(x.k); setSlideIdx(0); }}
                  style={{ padding: '7px 14px', borderRadius: 8, border: 'none', cursor: 'pointer', fontWeight: 700, fontSize: 13, background: catF === x.k ? '#0f172a' : '#e2e8f0', color: catF === x.k ? 'white' : '#334155' }}>
                  {x.k === 'ALL' ? '🏬 ' : '🏭 '}{x.t} ({x.n})
                </button>))}
            </div>
            <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>{catF === 'ALL' ? (cartKind ? tr('ஸ்டாக் கோடவுன்-1, 2, 3 சேர்த்துக் காட்டுகிறது.', 'Stock shows Godown-1, 2 and 3 combined.') : tr('எல்லா கோடவுன் பிரிவும் + ஷோரூம் ஸ்டாக் சேர்த்துக் காட்டுகிறது.', 'Shows all Godown sections + Showroom stock combined.')) : pcsIn(catF) === 0 ? tr(`${catLabel(catF)}-ல் ஸ்டாக் இல்லை — மற்ற பிரிவு டேப்களைப் பார்க்கவும். (ஸ்டாக் பிரிவை ரெடி ஸ்டாக் பக்கத்தில் மாற்றலாம்.)`, `No stock in ${catLabel(catF)} — check the other section tabs. (The stock section can be changed on the Ready Stock page.)`) : tr(`${catLabel(catF)} ஸ்டாக் மட்டும்${cartKind ? '.' : tr(' (ஷோரூம் ஸ்டாக் சேர்க்கப்படவில்லை — அதற்கு "எல்லாம் + ஷோரூம்" டேப்).', ' (Showroom stock is not included — use the "All + Showroom" tab for that).')}`, `${catLabel(catF)} stock only${cartKind ? '.' : tr(' (ஷோரூம் ஸ்டாக் சேர்க்கப்படவில்லை — அதற்கு "எல்லாம் + ஷோரூம்" டேப்).', ' (Showroom stock is not included — use the "All + Showroom" tab for that).')}`)}</div>
          </div>);
      })()}
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '16px', alignItems: 'center' }}>
        <input type="text" placeholder={hideStockQty ? tr('🔍 மாடல் / டிசைன் தேடுக...', '🔍 Search Model / Design...') : tr('🔍 மாடல் / டிசைன் / லோக்கல் பெயர் தேடுக...', '🔍 Search Model / Design / Local Name...')} value={search} onChange={e => setSearch(e.target.value)} style={{ ...styles.input, maxWidth: '260px' }} />
        <select value={color} onChange={e => setColor(e.target.value)} style={{ ...styles.input, maxWidth: '180px' }}>
          <option value="">{tr(`எல்லா நிறங்களும்`, `All Colors`)}</option>
          {allColors.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 'bold', color: '#475569', cursor: 'pointer' }}>
          <input type="checkbox" checked={inStockOnly} onChange={e => setInStockOnly(e.target.checked)} /> {tr(`ஸ்டாக்கில் உள்ளவை மட்டும்`, `In stock only`)}
        </label>
        {!hideStockQty && !cartKind && (
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 'bold', color: noPhotoOnly ? '#b45309' : '#475569', cursor: 'pointer' }}>
            <input type="checkbox" checked={noPhotoOnly} onChange={e => setNoPhotoOnly(e.target.checked)} /> 📷 Photo இல்லாத Local Name ({cards.filter(c => c.name && !c.image).length})
          </label>
        )}
<span style={{ fontSize: '12px', color: '#64748b' }}>{tr(`${shown.length} கார்டு(கள்)`, `${shown.length} Card(s)`)}</span>
        <div style={{ display: 'flex', gap: '4px' }}>
          {([['grid', tr('▦ கட்டம்', '▦ Grid')], ['slide', tr('🎞️ ஸ்லைடு', '🎞️ Slide')]] as const).map(([k, l]) => (
            <button key={k} type="button" onClick={() => { setView(k); setSlideIdx(0); setFilterOpen(k !== 'slide'); }} style={{ ...styles.secondaryBtn, padding: '6px 12px', background: view === k ? '#1e293b' : '#e2e8f0', color: view === k ? 'white' : '#475569' }}>{l}</button>
          ))}
        </div>
        {canEdit && <label style={{ fontSize: '12px', color: '#475569' }}>{tr(`🏷️ லேபிள்/சைஸ்`, `🏷️ Label/Size`)} <input type="number" min="1" max="50" value={labelCopies} onChange={e => setLabelCopies(e.target.value)} style={{ ...styles.input, width: '56px', display: 'inline-block' }} /></label>}
        {!cartKind && <>
          <button type="button" onClick={() => setWaSel(prev => { const n = new Set(prev); shown.forEach(x => n.add(keyOf(x.card))); return n; })} disabled={shown.length === 0} style={styles.secondaryBtn}>{tr(`☑ தெரிவதை எல்லாம் தேர்வு`, `☑ Select everything shown`)}</button>
          {waSel.size > 0 && <button type="button" onClick={() => setWaSel(new Set())} style={styles.secondaryBtn}>{tr(`✖ தேர்வு நீக்கு`, `✖ Clear selection`)}</button>}
          <button type="button" onClick={openWaPanel} disabled={waSel.size === 0} style={{ ...styles.primaryBtn, background: waSel.size ? '#16a34a' : undefined }}>{tr(`📲 தேர்ந்தவை (${waSel.size}) — விலையுடன் அனுப்பு`, `📲 Selected (${waSel.size}) — send with price`)}</button>
        </>}
        <button type="button" onClick={shareAll} disabled={shown.length === 0} style={{ ...styles.secondaryBtn, marginLeft: 'auto', background: '#dcfce7', color: '#166534' }}>{tr(`📲 இந்தப் பட்டியலை வாட்ஸ்அப்பில் பகிர்`, `📲 Share this list on WhatsApp`)}</button>
        <button type="button" onClick={printSheet} disabled={shown.length === 0} style={styles.secondaryBtn}>{tr(`🖨️ பிரிண்ட் / PDF`, `🖨️ Print / PDF`)}</button>
      </div>
      {!filterOpen && (
        <div style={{ marginBottom: 12 }}>
          <button type="button" onClick={() => setFilterOpen(true)} style={{ ...styles.secondaryBtn, padding: '6px 14px', fontSize: 13 }}>🔎 Filter / Sort காட்டு {anyFilter ? tr('● (தேர்ந்தவை உள்ளன)', '● (some selected)') : ''}</button>
        </div>
      )}
      {filterOpen && (
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px', alignItems: 'center', padding: '10px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10 }}>
        <b style={{ fontSize: 12, color: '#475569' }}>{tr(`🔎 வடிகட்டி:`, `🔎 Filter:`)}</b>
        {sel(fModel, v => { setFModel(v); setFDesign(''); }, tr('பொருள் (அனைத்தும்)', 'Product (All)'), allModels)}
        {sel(fDesign, setFDesign, tr('டிசைன் (அனைத்தும்)', 'Design (All)'), allDesigns)}
        {sel(fMaterial, setFMaterial, tr('மெட்டீரியல் (அனைத்தும்)', 'Material (All)'), allMaterials)}
        {sel(fFit, setFFit, tr('ஃபிட் (அனைத்தும்)', 'Fit (All)'), allFits)}
        {sel(fSize, setFSize, tr('சைஸ் (அனைத்தும்)', 'Size (All)'), allSizes)}
        <select aria-label={tr('வரிசை', 'Sort')} value={sortRate} onChange={e => { setSortRate(e.target.value as '' | 'low' | 'high' | 'stock' | 'new'); setSlideIdx(0); }} style={{ ...styles.input, maxWidth: '210px', background: sortRate !== 'stock' ? '#eef2ff' : undefined }}>
          <option value="stock">{tr(`வரிசை: எண்ணிக்கை அதிகம் → குறைவு`, `Sort: Qty high → low`)}</option>
          <option value="new">{tr(`வரிசை: புதிதாகச் சேர்ந்தது முதலில்`, `Sort: newest upload first`)}</option>
          {!mrpOnly && <option value="low">{tr(`ரேட்: குறைவு → அதிகம்`, `Rate: low → high`)}</option>}
          {!mrpOnly && <option value="high">{tr(`ரேட்: அதிகம் → குறைவு`, `Rate: high → low`)}</option>}
          <option value="">{tr(`பெயர் வரிசை (A → Z)`, `Name (A → Z)`)}</option>
        </select>
        {anyFilter && <button type="button" onClick={clearAll} style={{ ...styles.secondaryBtn, padding: '6px 12px', fontSize: 12 }}>{tr(`✕ அனைத்தையும் நீக்கு`, `✕ Remove all`)}</button>}
        {view === 'slide' && <button type="button" onClick={() => setFilterOpen(false)} style={{ ...styles.secondaryBtn, padding: '6px 12px', fontSize: 12, marginLeft: 'auto' }}>{tr(`▲ மறை`, `▲ Hide`)}</button>}
      </div>
      )}
      {!hideStockQty && !loading && shown.length > 0 && (() => {
        const totalPcs = shown.reduce((a, x) => a + pcsOfCard(x.card, x.lines), 0);
        const bySize = new Map<string, number>();
        shown.forEach(x => sizeKeys(x.card).forEach(sz => bySize.set(sz, (bySize.get(sz) || 0) + sizePcs(x.card, sz))));
        const chips = Array.from(bySize.entries()).filter(([, n]) => n > 0).sort((a, b) => sortSizes(a[0], b[0]));
        return (
          <div style={{ marginBottom: 16, padding: '12px 14px', background: 'linear-gradient(90deg,#ecfdf5,#eff6ff)', border: '1px solid #bbf7d0', borderRadius: 12 }}>
            <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'baseline' }}>
              <span style={{ fontSize: 13, color: '#475569', fontWeight: 700 }}>📦 மொத்த Stock{fSize ? ` (Size ${fSize})` : ''}:</span>
              <span style={{ fontSize: 24, fontWeight: 800, color: '#047857' }}>{tr(`${totalPcs} பீஸ்`, `${totalPcs} Pcs`)}</span>
              <span style={{ fontSize: 13, color: '#334155' }}><b>{shown.length}</b> {tr(`டிசைன்(கள்)`, `Design(s)`)}</span>
            </div>
            {chips.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8, alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: '#64748b' }}>{tr(`சைஸ் வாரி:`, `By size:`)}</span>
                {chips.map(([sz, n]) => (
                  <button key={sz} type="button" onClick={() => { setFSize(fSize === sz ? '' : sz); setSlideIdx(0); }} style={{ border: '1px solid ' + (fSize === sz ? '#1e293b' : '#cbd5e1'), background: fSize === sz ? '#1e293b' : 'white', color: fSize === sz ? 'white' : '#0f172a', borderRadius: 999, padding: '3px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>{sz}: {n}</button>
                ))}
              </div>
            )}
          </div>
        );
      })()}
      {loading ? <Loading /> : shown.length === 0 ? <p style={{ color: '#64748b' }}>{tr(`ரெடி ஸ்டாக்கில் டிசைன் எதுவும் இல்லை.`, `No designs in Ready Stock.`)}</p> : (
        <>
          {view === 'grid' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '14px' }}>
              {shown.map(({ card, lines }) => renderCard(card, lines))}
            </div>
          )}
          {view === 'slide' && (() => {
            const idx = Math.min(slideIdx, shown.length - 1);
            const cur = shown[idx];
            return (
              <div onTouchStart={e => setTouchX(e.touches[0].clientX)} onTouchEnd={e => { if (touchX === null) return; const dx = e.changedTouches[0].clientX - touchX; setTouchX(null); if (Math.abs(dx) > 50) setSlideIdx(i => (dx < 0 ? Math.min(shown.length - 1, i + 1) : Math.max(0, i - 1))); }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '10px' }}>
                  <button type="button" aria-label={tr('முந்தைய டிசைன்', 'Previous design')} disabled={idx === 0} onClick={() => setSlideIdx(idx - 1)} style={{ ...styles.primaryBtn, fontSize: '18px', opacity: idx === 0 ? 0.4 : 1 }}>◀</button>
                  <b style={{ color: '#475569' }}>{tr(`${idx + 1} / ${shown.length} — இடம் / வலம் ஸ்வைப் செய்யலாம்`, `${idx + 1} / ${shown.length} — swipe left / right`)}</b>
                  <button type="button" aria-label={tr('அடுத்த டிசைன்', 'Next design')} disabled={idx >= shown.length - 1} onClick={() => setSlideIdx(idx + 1)} style={{ ...styles.primaryBtn, fontSize: '18px', opacity: idx >= shown.length - 1 ? 0.4 : 1 }}>▶</button>
                </div>
                <div style={{ maxWidth: '980px', margin: '0 auto' }}>{renderCard(cur.card, cur.lines, true)}</div>
              </div>
            );
          })()}
        </>
      )}
      {waOpen && (
        <Modal onClose={() => setWaOpen(false)} maxWidth={560}>
          <div style={{ textAlign: 'left' }}>
            <h4 style={{ margin: '0 0 6px 0' }}>{tr(`📲 ${waSel.size} டிசைன் — ஒரே வாட்ஸ்அப் செய்தி`, `📲 ${waSel.size} designs — one WhatsApp message`)}</h4>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 13, marginBottom: 8 }}>
              {!mrpOnly && <label><input type="checkbox" checked={waRate} onChange={e => { setWaRate(e.target.checked); rebuildWa(e.target.checked, waMrp, waMeta); }} /> {tr(`விலை (ரேட்)`, `Price (Rate)`)}</label>}
              {!hideMrp && <label><input type="checkbox" checked={waMrp} onChange={e => { setWaMrp(e.target.checked); rebuildWa(waRate, e.target.checked, waMeta); }} /> {tr(`எம்ஆர்பி`, `MRP`)}</label>}
              <label><input type="checkbox" checked={waMeta} onChange={e => { setWaMeta(e.target.checked); rebuildWa(waRate, waMrp, e.target.checked); }} /> {tr(`மெட்டீரியல் / ஃபிட்`, `Material / Fit`)}</label>
            </div>
            <textarea aria-label={tr('வாட்ஸ்அப் செய்தி', 'WhatsApp message')} value={waText} onChange={e => setWaText(e.target.value)} rows={14} style={{ ...styles.input, width: '100%', fontFamily: 'inherit', fontSize: 13, boxSizing: 'border-box' }} />
            {waText.length > 3500 && <div style={{ fontSize: 12, color: '#b45309', marginTop: 4 }}>{tr(`⚠️ செய்தி மிக நீளமானது (${waText.length} எழுத்து). வாட்ஸ்அப் இணைப்பு வெட்டக்கூடும் — "நகலெடு" செய்து வாட்ஸ்அப்பில் ஒட்டவும், அல்லது குறைவான டிசைன் தேர்வு செய்து பல முறை அனுப்பவும்.`, `⚠️ The message is very long (${waText.length} characters). The WhatsApp link may get cut — "Copy" it and paste in WhatsApp, or select fewer designs and send several times.`)}</div>}
            <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>{tr(`செய்தியை இங்கேயே திருத்தலாம். படத்துக்கு: அந்த டிசைனின் தனி 📲 பொத்தானை (இணைப்பு) பயன்படுத்தவும்.`, `You can edit the message here. For a photo, use that design's own 📲 button (link).`)}</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button type="button" style={styles.secondaryBtn} onClick={() => setWaOpen(false)}>{tr(`மூடு`, `Close`)}</button>
              <button type="button" style={styles.secondaryBtn} onClick={async () => { try { await navigator.clipboard.writeText(waText); notify(tr('📋 நகலெடுக்கப்பட்டது.', '📋 Copied.')); } catch { notify(tr('நகலெடுக்க முடியவில்லை — செய்தியைத் தேர்ந்து நகலெடுக்கவும்.', 'Could not copy — select the message and copy it.'), 'err'); } }}>{tr(`📋 நகலெடு`, `📋 Copy`)}</button>
              <button type="button" style={{ ...styles.primaryBtn, background: '#16a34a' }} onClick={() => { void openWhatsApp(waText); }}>{tr(`📲 வாட்ஸ்அப்`, `📲 WhatsApp`)}</button>
            </div>
          </div>
        </Modal>
      )}
      {zoom && <ZoomViewer items={zoom.items} start={zoom.start} onClose={() => setZoom(null)} />}
      {editing && <GalleryEditor model={editing.model} design={editing.design} batch={editing.batch || undefined} onClose={() => setEditing(null)} onSaved={() => setReloadKey(k => k + 1)} />}
    </div>
  );
}

export default function CatalogModule({ hideCostRate, hideStockQty, canEdit = false, cartKind, onOpenCart, mrpOnly = false, hideMrp = false }: { hideCostRate: boolean; hideStockQty: boolean; canEdit?: boolean; cartKind?: 'order' | 'indent'; onOpenCart?: () => void; mrpOnly?: boolean; hideMrp?: boolean }) {
  const [tab, setTab] = useState<'garments' | 'fabrics'>('garments');
  // Order Form page: only the garment cards (Size → Order Pcs → Add to Cart)
  if (cartKind) return <GarmentCatalog hideStockQty={hideStockQty} canEdit={false} cartKind={cartKind} onOpenCart={onOpenCart} mrpOnly={mrpOnly} hideMrp={hideMrp} />;
  const tabBtn = (active: boolean) => ({ ...(active ? styles.primaryBtn : styles.secondaryBtn), padding: '8px 16px', fontSize: '13px' });
  return (
    <div style={styles.card}>
      <h4 style={{ margin: '0 0 14px 0', color: '#0f172a' }}>{tr(`📒 பொம்மிஸ் சாம்பிள் கேட்லாக்`, `📒 Pommys Sample Catalog`)}</h4>
      <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
        <button type="button" onClick={() => setTab('garments')} style={tabBtn(tab === 'garments')}>{tr(`👕 ஆடைகள் (மாடல் / டிசைன்)`, `👕 Garments (Model / Design)`)}</button>
        <button type="button" onClick={() => setTab('fabrics')} style={tabBtn(tab === 'fabrics')}>{tr(`🧵 துணிகள்`, `🧵 Fabrics`)}</button>
      </div>
      {tab === 'garments' ? <GarmentCatalog hideStockQty={hideStockQty} canEdit={canEdit} cartKind={cartKind} onOpenCart={onOpenCart} mrpOnly={mrpOnly} hideMrp={hideMrp} /> : <FabricCatalog hideCostRate={hideCostRate} hideStockQty={hideStockQty} />}
    </div>
  );
}
