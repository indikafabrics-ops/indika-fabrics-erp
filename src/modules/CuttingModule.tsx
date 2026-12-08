import { useCallback, useEffect, useState } from 'react';
import { once } from '../lib/once';
import { supabase, fetchAll, errMsg, adjustFabric } from '../lib/supabase';
import { useMasters } from '../lib/useMasters';
import { num, r3, todayStr } from '../lib/helpers';
import { isLockedDate, lockMessage } from '../lib/periodLock';
import { SelectNew, notify, styles } from '../components/ui';
import PhotoPick from '../components/PhotoPick';
import { PhotoSlots, SwatchSlots } from '../components/GallerySlots';
import { emptyPhotoSlot, emptySwatchSlot, resolvePhotoSlots, resolveSwatchSlots, type PhotoSlot, type SwatchSlot } from '../lib/gallery';
import { uploadPhoto } from '../lib/image';
import { saveDesignInfo } from '../lib/masterStore';
import { saveBatchInfo } from '../lib/batchInfo';
import { logAction } from '../lib/audit';
import ShareBar from '../components/ShareBar';
import CuttingHistory from '../components/CuttingHistory';
import type { ShareDoc } from '../lib/share';
import { saveBatchNames } from '../lib/batchNames';
import { tr, getLang } from '../lib/i18n';
import { loadCostSheets, modelKey, consFor, type CostSheet } from '../lib/costSheets';

async function makeNextBatchCode(): Promise<string> {
  const yy = String(new Date().getFullYear());
  try {
    const rows = await fetchAll('pommys_cutting_batches', 'batch_code', q => q.like('batch_code', `CUT-${yy}-%`), 'batch_code');
    let max = 0;
    rows.forEach((r: any) => {
      const m = String(r.batch_code).match(/^CUT-\d{4}-(\d+)$/);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    });
    return `CUT-${yy}-${String(max + 1).padStart(3, '0')}`;
  } catch {
    return `CUT-${yy}-${Math.floor(1000 + Math.random() * 9000)}`;
  }
}

const emptyFabricRow = () => ({ stockId: '', issueMeters: '', rate: '', photoFile: null as File | null });
const emptySizeRow = () => ({ size: '', pieces: '', consumption: '', price: '', mrp: '' });

export default function CuttingModule({ user }: { user?: any }) {
  const masters = useMasters();
  const [stockList, setStockList] = useState<any[]>([]);
  const [fabricRows, setFabricRows] = useState<any[]>([emptyFabricRow()]);
  const [batchCode, setBatchCode] = useState('');
  const [model, setModel] = useState('');
  const [sizes, setSizes] = useState<any[]>([emptySizeRow()]);
  const [sheets, setSheets] = useState<Record<string, CostSheet>>({});
  useEffect(() => { loadCostSheets().then(setSheets).catch(() => undefined); }, []);
  // Standard Mtr/Pc comes from the model's Cost Sheet (size-wise) when the field is still empty
  const sizeSig = sizes.map(z => z.size).join('|');
  useEffect(() => {
    const sh = sheets[modelKey(model)]; if (!sh) return;
    setSizes(prev => { let ch = false; const nx = prev.map(r => { if (r.size && !r.consumption) { const c = consFor(sh, String(r.size)); if (c > 0) { ch = true; return { ...r, consumption: String(c) }; } } return r; }); return ch ? nx : prev; });
  }, [model, sheets, sizeSig]);
  const [endBits, setEndBits] = useState('');
  const [photoSlots, setPhotoSlots] = useState<PhotoSlot[]>([emptyPhotoSlot()]);
  const [swatchSlots, setSwatchSlots] = useState<SwatchSlot[]>([emptySwatchSlot()]);
  const [numColors, setNumColors] = useState('');
  const [localName, setLocalName] = useState('');
  const [lastSlip, setLastSlip] = useState<ShareDoc | null>(null);
  const [fit, setFit] = useState('');
  const [material, setMaterial] = useState('');
  const [price, setPrice] = useState('');
  const [mrpAll, setMrpAll] = useState('');
  const [yieldInfo, setYieldInfo] = useState<{ batches: number; pcsPer100: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [formKey, setFormKey] = useState(0);

  const fetchLiveStock = useCallback(async () => {
    try {
      const rows = await fetchAll('pommys_fabric_stock', '*', q => q.gt('available_meters', 0.01));
      setStockList(rows);
    } catch (err: any) {
      notify(tr('துணி இருப்பு ஏற்ற முடியவில்லை: ', 'Could not load fabric stock: ') + errMsg(err), 'err');
    }
  }, []);

  useEffect(() => {
    fetchLiveStock();
    makeNextBatchCode().then(setBatchCode).catch(() => notify(tr('அடுத்த பேட்ச் எண்ணை எடுக்க முடியவில்லை. பக்கத்தைப் புதுப்பிக்கவும்.', 'Could not get the next batch number. Please refresh the page.'), 'err'));
  }, [fetchLiveStock]);

  useEffect(() => {
    const m = model.trim();
    if (!m) { setYieldInfo(null); return; }
    let live = true;
    (async () => {
      try {
        const rows = await fetchAll('pommys_cutting_batches', 'batch_code,selected_fabrics_json,total_pieces', q => q.eq('product_model', m), 'batch_code');
        let meters = 0, pcs = 0, n = 0;
        rows.forEach((c: any) => {
          const mt = (Array.isArray(c.selected_fabrics_json) ? c.selected_fabrics_json : []).reduce((a: number, f: any) => a + num(f && f.issueMeters), 0);
          if (mt > 0 && num(c.total_pieces) > 0) { meters += mt; pcs += num(c.total_pieces); n++; }
        });
        if (live) setYieldInfo(n > 0 ? { batches: n, pcsPer100: (pcs / meters) * 100 } : null);
      } catch { if (live) setYieldInfo(null); }
    })();
    return () => { live = false; };
  }, [model]);

  const stockById = (id: string) => stockList.find(s => String(s.id) === String(id));

  const updateFabric = (idx: number, patch: any) =>
    setFabricRows(prev => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  const updateSize = (idx: number, patch: any) =>
    setSizes(prev => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));

  const totalIssued = fabricRows.reduce((s, r) => s + (r.stockId ? num(r.issueMeters) : 0), 0);
  const totalPieces = sizes.reduce((s, r) => s + num(r.pieces), 0);
  const allHaveConsumption = sizes.filter(s => num(s.pieces) > 0).length > 0 && sizes.filter(s => num(s.pieces) > 0).every(s => num(s.consumption) > 0);
  const usedMeters = sizes.reduce((s, r) => s + num(r.pieces) * num(r.consumption), 0);
  const suggestedEndBit = allHaveConsumption ? Math.max(0, r3(totalIssued - usedMeters)) : 0;
  const isFabricSelected = fabricRows.some(f => f.stockId && num(f.issueMeters) > 0);

  const expectedPcs = yieldInfo && totalIssued > 0 ? Math.round((yieldInfo.pcsPer100 * totalIssued) / 100) : 0;

  const handleSave = once('CuttingModule.tsx:handleSave:103', async () => {
    if (isLockedDate(todayStr())) return notify(lockMessage(todayStr()), 'err');
    const validFabrics = fabricRows.filter(f => f.stockId && num(f.issueMeters) > 0);
    if (new Set(validFabrics.map(f => String(f.stockId))).size !== validFabrics.length) return notify(tr('ஒரே துணி இருப்பு இரண்டு வரிகளில் உள்ளது — ஒரே வரியில் மொத்த மீட்டரை உள்ளிடவும்.', 'The same fabric stock is on two rows — enter the total metres on one row.'), 'err');
    if (validFabrics.length === 0) return notify(tr('குறைந்தது ஒரு துணியைத் தேர்வு செய்து வழங்கும் மீட்டரை உள்ளிடவும்!', 'Select at least one fabric and enter the metres to issue!'), 'err');
    const finalModel = model.trim();
    if (!finalModel) return notify(tr('மாடல் பெயரைத் தேர்வு செய்யவும்!', 'Select a Model Name!'), 'err');
    if (totalPieces <= 0) return notify(tr('குறைந்தது ஒரு சைஸில் பீஸ் உள்ளிடவும்!', 'Enter pieces for at least one size!'), 'err');
    const endBitVal = num(endBits);
    if (endBitVal < 0) return notify(tr('எண்ட் பிட்ஸ் எதிர்மறையாக இருக்க முடியாது.', 'End Bits cannot be negative.'), 'err');
    if (endBitVal > totalIssued) return notify(tr('எண்ட் பிட்ஸ் அளவு வழங்கிய மீட்டரை விட அதிகம்.', 'End Bits exceed the metres issued.'), 'err');
    if (sizes.some(s => num(s.pieces) < 0 || num(s.consumption) < 0)) return notify(tr('பீஸ் / நுகர்வு எதிர்மறையாக இருக்க முடியாது.', 'Pieces / Consumption cannot be negative.'), 'err');
    if (sizes.some(s => num(s.pieces) > 0 && !Number.isInteger(num(s.pieces)))) return notify(tr('பீஸ் முழு எண்ணாக இருக்க வேண்டும் (தசமம் கூடாது).', 'Pieces must be a whole number (no decimals).'), 'err');
    { // the same Size on two lines would be counted twice in every later report
      const seenSz = new Set<string>();
      for (const z of sizes.filter(z => num(z.pieces) > 0)) { const k = String(z.size || 'Free').trim().toUpperCase(); if (seenSz.has(k)) return notify(tr(`சைஸ் "${z.size || 'Free'}" இரண்டு வரிகளில் உள்ளது — ஒரே வரியில் மொத்த பீஸை உள்ளிடவும்.`, `Size "${z.size || 'Free'}" is on two rows — enter the total pieces on one row.`), 'err'); seenSz.add(k); }
    }
    const usableSizes = sizes.filter(s => num(s.pieces) > 0).map(s => ({ size: s.size || 'Free', pieces: num(s.pieces), consumption: num(s.consumption), price: num(s.price), mrp: num(s.mrp) }));

    // fabric that is neither used (standard) nor recorded as End Bit would vanish from every stock report — ask before saving
    if (allHaveConsumption && String(endBits).trim() === '' && suggestedEndBit > 0.5 && !window.confirm(tr(`வழங்கியது ${r3(totalIssued)} M; நிலையான நுகர்வுப்படி ${r3(usedMeters)} M மட்டுமே பயன்படும் — சுமார் ${r3(suggestedEndBit)} M மீதம் இருக்க வேண்டும்.\n\nஎண்ட் பிட்ஸ் காலியாக உள்ளது. அந்த மீதம் எந்தக் கணக்கிலும் வராது.\n\nOK = அப்படியே சேமி   |   Cancel = எண்ட் பிட்ஸ் உள்ளிடத் திரும்பு`, `Issued ${r3(totalIssued)} M; by standard consumption only ${r3(usedMeters)} M is used — about ${r3(suggestedEndBit)} M should be left over.\n\nEnd Bits is blank, so that leftover will not appear in any account.\n\nOK = save as is   |   Cancel = go back and enter End Bits`))) return;
    if (expectedPcs > 0 && totalPieces > expectedPcs * 1.3 && !window.confirm(tr(`இந்த மாடலின் முந்தைய கட்டிங்படி ${totalIssued} M துணிக்கு சுமார் ${expectedPcs} பீஸ் தான் வரும்; நீங்கள் ${totalPieces} பீஸ் உள்ளிட்டுள்ளீர்கள். சரியா? தொடரவா?`, `By this model's earlier cuttings, ${totalIssued} M of fabric gives about ${expectedPcs} Pcs; you entered ${totalPieces} Pcs. Is that right? Continue?`))) return;

    setSaving(true);
    let createdBatch = false;
    let createdWip = false;
    const deducted: { id: any; prev: number; issue: number }[] = [];
    let code = batchCode;
    try {
      // 1) Re-read fabric stock now (another user may have used it since this page opened)
      const ids = validFabrics.map(f => f.stockId);
      const { data: fresh, error: freshErr } = await supabase.from('pommys_fabric_stock').select('id,item_name,design_no,color,available_meters,rate_per_meter').in('id', ids);
      if (freshErr || !fresh) throw freshErr || new Error(tr('இருப்பு படிக்க முடியவில்லை', 'Stock read failed'));

      // photos first (nothing is written to the database yet, so a failure here is harmless)
      let photoWarn = '';
      let modelImageUrl = '';
      let photoUrls: string[] = [];
      let swatchList: any[] = [];
      try {
        const p = await resolvePhotoSlots(photoSlots, localName.trim() ? `local:${localName.trim().toUpperCase()}` : undefined, localName.trim() || undefined);
        photoUrls = p.urls; modelImageUrl = p.urls.find(u => u) || '';
        if (p.failed) photoWarn = tr(` (${p.failed} மாடல் படம் ஏறவில்லை)`, ` (${p.failed} model photo(s) failed to upload)`);
        const sw = await resolveSwatchSlots(swatchSlots);
        swatchList = sw.swatches;
        if (sw.failed) photoWarn += tr(` (${sw.failed} நிறப் படம் ஏறவில்லை)`, ` (${sw.failed} colour photo(s) failed to upload)`);
      } catch { photoWarn = tr(' (படம் ஏறவில்லை)', ' (photo failed to upload)'); }

      const colorsCount = Math.max(0, Math.floor(num(numColors))) || chosenColors.length;
      const fabricsJson: any[] = [];
      for (const f of validFabrics) {
        const s = fresh.find((x: any) => String(x.id) === String(f.stockId));
        if (!s) throw new Error(tr('தேர்வு செய்த துணி இருப்பு கிடைக்கவில்லை. பக்கத்தைப் புதுப்பிக்கவும்.', 'The selected fabric stock was not found. Please refresh the page.'));
        const issue = num(f.issueMeters);
        if (issue > num(s.available_meters) + 0.0001) {
          throw new Error(tr(`${s.item_name} | ${s.design_no}: ${num(s.available_meters)} M மட்டுமே உள்ளது (நீங்கள் ${issue} M கேட்டீர்கள்).`, `${s.item_name} | ${s.design_no}: only ${num(s.available_meters)} M available (you asked for ${issue} M).`));
        }
        let colorImageUrl = '';
        if (f.photoFile) {
          try { colorImageUrl = await uploadPhoto(f.photoFile, 'models', localName.trim() ? `local:${localName.trim().toUpperCase()}` : undefined, localName.trim() || undefined); } catch { if (!photoWarn) photoWarn = tr(' (நிறப் படம் ஏறவில்லை)', ' (colour photo failed to upload)'); }
        }
        fabricsJson.push({
          stockId: s.id, issueMeters: issue, item_name: s.item_name, design_no: s.design_no || '-', color: s.color || '-',
          model_image: modelImageUrl, color_image: colorImageUrl, colors_count: colorsCount,
          fit: fit.trim(), material: (material.trim() || s.item_name || ''), price: num(price), mrp: num(mrpAll), rate: num(f.rate) > 0 ? num(f.rate) : num(s.rate_per_meter)
        });
      }

      // 2) Make sure batch code is still unique
      const { data: existing } = await supabase.from('pommys_cutting_batches').select('batch_code').eq('batch_code', code).limit(1);
      if (!code || (existing && existing.length > 0)) code = await makeNextBatchCode();

      // 3) Save batch + WIP first, deduct stock last (so a failure never loses fabric)
      const { error: batchErr } = await supabase.from('pommys_cutting_batches').insert([{
        batch_code: code, selected_fabrics_json: fabricsJson, product_model: finalModel,
        size_pieces_json: usableSizes, total_pieces: totalPieces, end_bit_meters: endBitVal
      }]);
      if (batchErr) throw batchErr;
      createdBatch = true;

      const { error: wipErr } = await supabase.from('pommys_production_wip').insert([{
        batch_code: code, model_name: finalModel, total_pieces: totalPieces, current_status: 'Cutting'
      }]);
      if (wipErr) throw wipErr;
      createdWip = true;

      for (const f of fabricsJson) {
        const s = fresh.find((x: any) => String(x.id) === String(f.stockId));
        const prev = num(s.available_meters);
        await adjustFabric(f.stockId, -f.issueMeters);
        deducted.push({ id: f.stockId, prev, issue: f.issueMeters });
      }

      let warn = photoWarn;
      logAction(`Cutting Batch ${code}: ${finalModel}, ${totalPieces} Pcs`);
      setLastSlip({ title: `${tr('கட்டிங் சீட்டு', 'Cutting Slip')} — ${code}`, subtitle: `${finalModel}${localName.trim() ? ' • ' + localName.trim() : ''}`, headers: [tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pieces')], rows: usableSizes.map(u => [u.size, u.pieces]), footer: [`${tr('மொத்தம்', 'Total')}: ${totalPieces} ${tr('பீஸ்', 'Pcs')}`, ...fabricsJson.map(f => `${f.item_name} ${f.design_no || ''} ${f.color || ''}: ${f.issueMeters} M`)] });
      try { if (localName.trim()) await saveBatchNames({ [code]: localName.trim() }); } catch { warn += tr(' (உள்ளூர் பெயர் சேமிக்கப்படவில்லை)', ' (local name not saved)'); }
      // remember Material / Fit / Size / Price per design so every later screen can show them
      try {
        const sizeText = usableSizes.map(u => u.size).join(', ');
        const rates: Record<string, { price?: number; mrp?: number }> = {};
        usableSizes.forEach(u => { if (u.price > 0 || u.mrp > 0) rates[u.size] = { price: u.price || undefined, mrp: u.mrp || undefined }; });
        const seen = new Set<string>();
        const entries: any[] = [];
        fabricsJson.forEach(f => {
          const k = `${f.design_no}`;
          if (seen.has(k)) return; seen.add(k);
          entries.push({ model: finalModel, design: f.design_no, material: f.material, fit: f.fit, sizes: sizeText, price: f.price, mrp: f.mrp, rates, photos: photoUrls, swatches: swatchList });
        });
        await saveDesignInfo(entries);
        // the same details kept for THIS batch (Local Name) – this is what the Catalog / Ready Stock read
        await saveBatchInfo(code, { material: String(fabricsJson[0]?.material || '').trim(), fit: String(fabricsJson[0]?.fit || '').trim(), rates: Object.keys(rates).length ? rates : undefined, photos: photoUrls, swatches: swatchList });
      } catch { warn += tr(' (ஃபிட் / மெட்டீரியல் / விலை விவரம் சேமிக்கப்படவில்லை)', ' (fit / material / price details not saved)'); }
      if (endBitVal > 0) {
        const { error: exErr } = await supabase.from('pommys_exceptions_stock').insert([{
          stock_type: 'END_BIT', ref_code: code, model_or_item: finalModel, color: '-', qty: endBitVal, unit: 'Mtr', remarks: 'Cutting End Bit'
        }]);
        // the cutting batch row also holds the end bit, so reports still count it
        if (exErr) warn = tr(' (எண்ட் பிட் பதிவு ஆகவில்லை — ஆனால் பேட்ச்சில் சேமிக்கப்பட்டது)', ' (End Bit log not recorded — but saved in the batch)');
      }

      notify(tr(`🎉 பேட்ச் ${code} சேமிக்கப்பட்டு உற்பத்திக்கு (WIP) அனுப்பப்பட்டது!${warn}`, `🎉 Batch ${code} saved and sent to WIP!${warn}`), warn ? 'warn' : 'ok');
      setFabricRows([emptyFabricRow()]);
      setModel('');
      setSizes([emptySizeRow()]);
      setEndBits('');
      setPhotoSlots([emptyPhotoSlot()]); setSwatchSlots([emptySwatchSlot()]);
      setNumColors('');
      setFit(''); setMaterial(''); setPrice(''); setMrpAll(''); setLocalName('');
      setFormKey(k => k + 1);
      setBatchCode(await makeNextBatchCode());
      await fetchLiveStock();
      masters.reload();
    } catch (err: any) {
      // roll back anything that was already written
      for (const d of deducted) { try { await adjustFabric(d.id, d.issue); } catch { logAction('⚠️ Rollback incomplete — please check Stock / Slip'); } }
      if (createdWip) await supabase.from('pommys_production_wip').delete().eq('batch_code', code);
      if (createdBatch) await supabase.from('pommys_cutting_batches').delete().eq('batch_code', code);
      notify(tr('பேட்ச் சேமிப்பு தோல்வி (எதுவும் மாற்றப்படவில்லை): ', 'Batch save failed (nothing was changed): ') + errMsg(err), 'err');
      await fetchLiveStock();
    } finally {
      setSaving(false);
    }
  });

  const chosenColors = Array.from(new Set(fabricRows.map(f => stockById(f.stockId)).filter(Boolean).map((st: any) => String(st.color || '').trim()).filter(c => c && c !== '-')));
  const chosenIds = fabricRows.map(f => String(f.stockId)).filter(Boolean);

  return (
    <div style={styles.card} key={formKey}>
      {lastSlip && (
        <div style={{ background: '#f0fdf4', border: '1px solid #86efac', borderRadius: '8px', padding: '10px 14px', marginBottom: '14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '13px', color: '#166534', fontWeight: 'bold' }}>✅ {lastSlip.title} — {tr('சீட்டு தயார்', 'Slip ready')}</span>
          <div style={{ display: 'flex', gap: '8px' }}><ShareBar doc={lastSlip} /><button type="button" onClick={() => setLastSlip(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '16px' }}>✕</button></div>
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '2px solid #f1f5f9', paddingBottom: '10px', marginBottom: '18px', flexWrap: 'wrap', gap: '10px' }}>
        <h3 style={{ margin: 0, color: '#0f172a', fontSize: '17px' }}>{tr('✂️ துணி வழங்கல் & கட்டிங்', '✂️ Fabric Issue & Cutting')}</h3>
        <div style={{ background: '#eff6ff', border: '1px solid #93c5fd', color: '#1d4ed8', padding: '7px 14px', borderRadius: '6px', fontWeight: 'bold', fontSize: '13px' }}>
          Batch Code: {batchCode || '...'}
        </div>
      </div>

      <div style={{ background: '#f8fafc', padding: '16px', borderRadius: '8px', border: '1px solid #e2e8f0', marginBottom: '24px' }}>
        <label style={styles.label}>{tr('1. கிடங்கு துணியைத் தேர்வு செய்யவும்:', '1. Select Godown Fabric:')}</label>
        {stockList.length === 0 && (
          <div style={{ background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', padding: '10px', borderRadius: '8px', fontSize: '13px', marginBottom: '10px' }}>
            {tr('கிடங்கில் துணி இருப்பு இல்லை. முதலில் "Purchase & Opening Stock"-ல் துணியைச் சேர்க்கவும்.', 'No fabric stock in the Godown. First add fabric under "Purchase & Opening Stock".')}
          </div>
        )}
        {fabricRows.map((fab, idx) => {
          const s = stockById(fab.stockId);
          const over = s && num(fab.issueMeters) > num(s.available_meters) + 0.0001;
          return (
            <div key={idx} style={{ display: 'flex', gap: '10px', marginBottom: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
              <select value={fab.stockId} onChange={e => { const st = stockById(e.target.value); updateFabric(idx, { stockId: e.target.value, issueMeters: '', rate: st && num(st.rate_per_meter) > 0 ? String(num(st.rate_per_meter)) : '' }); }} style={{ ...styles.input, flex: '2 1 240px' }}>
                <option value="">{tr('-- துணி / டிசைன் தேர்வு --', '-- Select Fabric / Design --')}</option>
                {stockList.filter(st => String(st.id) === String(fab.stockId) || !chosenIds.includes(String(st.id))).map(stock => (
                  <option key={stock.id} value={stock.id}>
                    {stock.item_name || tr('துணி', 'Fabric')} | {tr('டிசைன்', 'Design')}: {stock.design_no || '-'}{stock.color && stock.color !== '-' ? ` (${stock.color})` : ''} — {tr('இருப்பு', 'Avail')}: {r3(num(stock.available_meters))} M
                  </option>
                ))}
              </select>
              <input
                type="number" min="0" step="any" placeholder={s ? `Max ${r3(num(s.available_meters))} M` : 'Issue Meters'}
                value={fab.issueMeters} onChange={e => updateFabric(idx, { issueMeters: e.target.value })}
                style={{ ...styles.input, flex: '1 1 130px', borderColor: over ? '#ef4444' : '#cbd5e1', background: over ? '#fef2f2' : 'white' }}
                disabled={!fab.stockId}
              />
              {s && (
                <input type="number" min="0" step="any" aria-label={tr('மீட்டருக்கான துணி ரேட்', 'Fabric Rate per meter')} title={tr('துணி விலை ₹ / மீட்டர் (ஜாப் வொர்க்குக்கு நீங்களே போடலாம்) — லாப / நஷ்டக் கணக்குக்கு', 'Fabric rate ₹ / metre (you can enter it for Job Work) — for profit / loss')} placeholder={tr('விலை ₹/M', 'Rate ₹/M')} value={fab.rate} onChange={e => updateFabric(idx, { rate: e.target.value })} style={{ ...styles.input, flex: '1 1 100px' }} />
              )}
              {s && (
                <button type="button" onClick={() => updateFabric(idx, { issueMeters: String(r3(num(s.available_meters))) })} style={{ ...styles.secondaryBtn, padding: '8px 10px', fontSize: '12px' }}>{tr('முழுவதும்', 'All')}</button>
              )}
              {s && (
                <PhotoPick file={fab.photoFile} onChange={f => updateFabric(idx, { photoFile: f })} label={tr('📷 நிறப் படம்', '📷 Color Photo')} size={40} />
              )}
              {idx > 0 && (
                <button type="button" onClick={() => setFabricRows(fabricRows.filter((_, i) => i !== idx))} style={{ background: '#fee2e2', color: '#ef4444', border: 'none', borderRadius: '6px', padding: '8px 14px', cursor: 'pointer', fontWeight: 'bold' }}>X</button>
              )}
            </div>
          );
        })}
        <button type="button" onClick={() => setFabricRows([...fabricRows, emptyFabricRow()])} style={{ ...styles.secondaryBtn, marginTop: '8px' }}>{tr('+ மற்றொரு துணி சேர்', '+ Add Another Fabric')}</button>
        {totalIssued > 0 && <div style={{ marginTop: '10px', fontSize: '13px', fontWeight: 'bold', color: '#0f172a' }}>{tr('மொத்தம் வழங்கியது', 'Total issued')}: {r3(totalIssued)} M</div>}
      </div>

      <div style={{ opacity: isFabricSelected ? 1 : 0.5, pointerEvents: isFabricSelected ? 'auto' : 'none' }}>
        <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', alignItems: 'flex-start', marginBottom: '18px' }}>
          <div style={{ flex: '1 1 280px', maxWidth: '420px' }}>
            <label style={styles.label}>{tr('2. மாடல் பெயர் *', '2. Model Name *')}</label>
            <SelectNew value={model} onChange={setModel} options={masters.models} placeholder={tr('-- மாடல் தேர்வு --', '-- Select Model --')} newLabel={tr('+ புதிய மாடல் சேர்', '+ Add New Model')} />
            <label style={{ ...styles.label, marginTop: '12px' }}>{tr('நிறங்களின் எண்ணிக்கை (விருப்பம்)', 'No. of Colours (Optional)')}</label>
            <input type="number" min="0" step="1" placeholder={chosenColors.length ? tr(`தானாக: ${chosenColors.length}`, `Auto: ${chosenColors.length}`) : tr('எ.கா. 3', 'e.g. 3')} value={numColors} onChange={e => setNumColors(e.target.value)} style={{ ...styles.input, maxWidth: '160px' }} />
            {yieldInfo && totalIssued > 0 && (
              <div style={{ marginTop: '8px', fontSize: '12px', color: '#1d4ed8', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '6px', padding: '6px 8px' }}>
                💡 {getLang() === 'ta' ? <>{tr(`முந்தைய ${yieldInfo.batches} பேட்ச்படி 100 மீட்டருக்கு சுமார்`, `Based on the previous ${yieldInfo.batches} batches, about`)} <b>{Math.round(yieldInfo.pcsPer100)}</b> {tr(`பீஸ். ${r3(totalIssued)} மீட்டருக்கு சுமார்`, `Pcs per 100 M. For ${r3(totalIssued)} M about`)} <b>{expectedPcs}</b> {tr(`பீஸ் எதிர்பார்க்கலாம்.`, `Pcs can be expected.`)}</> : <>{tr(`முந்தைய ${yieldInfo.batches} பேட்ச்படி 100 மீட்டருக்கு சுமார்`, `By the previous ${yieldInfo.batches} batches, about`)} <b>{Math.round(yieldInfo.pcsPer100)}</b> {tr(`பீஸ். ${r3(totalIssued)} மீட்டருக்கு சுமார்`, `Pcs per 100 M. For ${r3(totalIssued)} M expect about`)} <b>{expectedPcs}</b> {tr(`பீஸ்.`, `Pcs.`)}</>}
              </div>
            )}
            {chosenColors.length > 0 && (
              <div style={{ marginTop: '6px', fontSize: '12px', color: '#475569' }}>🎨 {tr('துணி நிறங்கள்', 'Fabric Colors')}: <b>{chosenColors.join(', ')}</b> {tr('(நிறப் பெயர் தேவையில்லை; எண்ணிக்கை மட்டும் போதும்)', '(colour names not needed; the count is enough)')}</div>
            )}
          </div>
          <div>
            <label style={styles.label}>{tr('உள்ளூர் பெயர் (இந்த பேட்ச்சுக்கு உங்கள் பெயர் — விருப்பம்)', 'Local Name (your own name for this batch — optional)')}</label>
            <SelectNew value={localName} onChange={setLocalName} options={masters.localNames} placeholder={tr('-- உள்ளூர் பெயர் தேர்வு --', '-- Select Local Name --')} newLabel={tr('+ புதிய உள்ளூர் பெயர்', '+ New Local Name')} />
          </div>
          <div>
            <label style={styles.label}>{tr('மெட்டீரியல் / ஃபிட் / விற்பனை விலை (இறுதி வரை தொடரும்)', 'Material / Fit / Selling Price (carried through to the end)')}</label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px' }}>
              <SelectNew value={material} onChange={setMaterial} options={masters.materials} placeholder={tr('-- மெட்டீரியல் (தானாக: துணி) --', '-- Material (Auto: Fabric) --')} newLabel={tr('+ புதிய மெட்டீரியல்', '+ New Material')} />
              <SelectNew value={fit} onChange={setFit} options={masters.fits} placeholder={tr('-- ஃபிட் --', '-- Fit --')} newLabel={tr('+ புதிய ஃபிட்', '+ New Fit')} />
              <input type="number" min="0" step="any" placeholder={tr('விற்பனை விலை ₹ (எல்லா சைஸுக்கும்)', 'Selling Price ₹ (all sizes)')} value={price} onChange={e => setPrice(e.target.value)} style={styles.input} />
              <input type="number" min="0" step="any" placeholder={tr('MRP ₹ (எல்லா சைஸுக்கும்)', 'MRP ₹ (all sizes)')} value={mrpAll} onChange={e => setMrpAll(e.target.value)} style={styles.input} />
            </div>
            <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>{tr('இங்கு ஒரு முறை உள்ளிட்டால் கிடங்கு, கேட்லாக், ஷோரூம் வரை எல்லா இடத்திலும் தானாக வரும்.', 'Enter once here and it flows automatically to Godown, Catalog and Showroom.')}</div>
          </div>
          <div>
            <label style={styles.label}>{tr('பொருள் படங்கள் (முன் / பின் / பக்கம் / அருகில்)', 'Product Photos (Front / Back / Side / Close-up)')}</label>
            <PhotoSlots slots={photoSlots} onChange={setPhotoSlots} />
            <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>{tr('முதலில் 1 படம்; தேவையானால் + படம் சேர் (அதிகபட்சம் 4). படம் இல்லாவிட்டாலும் சேமிக்கலாம்.', 'First 1 photo; add more with + Add Photo (max 4). It saves even without a photo.')}</div>
            <label style={{ ...styles.label, marginTop: '12px' }}>{tr('நிறச் சதுரங்கள் (அதிகபட்சம் 50 — துணிப் படம் அல்லது நிறப் பெயர்; Assorted-உம் உண்டு)', 'Colour Squares (max 50 — fabric photo or colour name; Assorted is also available)')}</label>
            <SwatchSlots slots={swatchSlots} onChange={setSwatchSlots} />
            </div>
        </div>

        <div style={{ background: '#f8fafc', padding: '14px', borderRadius: '8px', marginBottom: '18px' }}>
          <label style={styles.label}>{tr('3. சைஸ் & பீஸ் * (ஒவ்வொரு சைஸுக்கும் தனி விலை / MRP கொடுக்கலாம்; காலியாக விட்டால் மேலே உள்ள பொது விலை வரும்)', '3. Size & Pieces * (each size can have its own Rate / MRP; if left blank the common rate above is used)')}</label>
          {sizes.map((s, idx) => (
            <div key={idx} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '10px', marginBottom: '10px', alignItems: 'center' }}>
              <SelectNew value={s.size} onChange={v => updateSize(idx, { size: v })} options={masters.sizes} placeholder={tr('-- சைஸ் --', '-- Size --')} newLabel={tr('+ வேறு சைஸ்', '+ Other Size')} />
              <input type="number" min="0" step="1" placeholder={tr('பீஸ் *', 'Pieces *')} value={s.pieces} onChange={e => updateSize(idx, { pieces: e.target.value })} style={styles.input} />
              <input type="number" min="0" step="any" placeholder={tr('சைஸ் விலை ₹ (விருப்பம்)', 'Size Rate ₹ (Opt)')} value={s.price} onChange={e => updateSize(idx, { price: e.target.value })} style={styles.input} />
              <input type="number" min="0" step="any" placeholder={tr('சைஸ் MRP ₹ (விருப்பம்)', 'Size MRP ₹ (Opt)')} value={s.mrp} onChange={e => updateSize(idx, { mrp: e.target.value })} style={styles.input} />
              <div style={{ display: 'flex', gap: '6px' }}>
                <input type="number" min="0" step="any" placeholder={tr('நிலையான மீ/பீஸ் (விருப்பம்)', 'Standard Mtr/Pc (opt.)')} title={tr('ஒரு ஆடைக்கு நிலையான துணி (M) — கட்டிங் லாப / நஷ்டக் கணக்குக்கு', 'Standard fabric (M) per garment — for cutting profit / loss')} value={s.consumption} onChange={e => updateSize(idx, { consumption: e.target.value })} style={styles.input} />
                {sizes.length > 1 && (
                  <button type="button" onClick={() => setSizes(sizes.filter((_, i) => i !== idx))} style={{ background: '#fee2e2', color: '#ef4444', border: 'none', borderRadius: '6px', padding: '0 10px', cursor: 'pointer', fontWeight: 'bold' }}>✕</button>
                )}
              </div>
            </div>
          ))}
          <button type="button" onClick={() => setSizes([...sizes, emptySizeRow()])} style={styles.secondaryBtn}>{tr('+ சைஸ் சேர்', '+ Add Size')}</button>
          <div style={{ marginTop: '10px', fontSize: '13px', fontWeight: 'bold', color: '#0f172a' }}>{tr('மொத்த பீஸ்', 'Total Pieces')}: {totalPieces}</div>
        </div>

        <div style={{ borderTop: '2px solid #f1f5f9', paddingTop: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ fontWeight: 'bold', color: '#475569', fontSize: '13px' }}>{tr('எண்ட் பிட்ஸ் (மீட்டர் - விருப்பம்):', 'End Bits (Meters - Opt):')}</label>
            <input type="number" min="0" step="any" placeholder={tr('மீட்டர்', 'Meters')} value={endBits} onChange={e => setEndBits(e.target.value)} style={{ ...styles.input, width: '120px' }} />
            {suggestedEndBit > 0 && String(r3(suggestedEndBit)) !== endBits && (
              <button type="button" onClick={() => setEndBits(String(r3(suggestedEndBit)))} style={{ ...styles.secondaryBtn, fontSize: '12px' }}>
                {tr('தானாக', 'Auto')}: {r3(suggestedEndBit)} M
              </button>
            )}
          </div>
          <button type="button" onClick={handleSave} disabled={saving} style={styles.successBtn}>{saving ? tr('சேமிக்கிறது...', 'Saving...') : tr('💾 பேட்ச்சைச் சேமி & WIP-க்கு அனுப்பு', '💾 Save Batch & Send to WIP')}</button>
        </div>
      </div>
      <CuttingHistory refreshKey={formKey} user={user} />
    </div>
  );
}
