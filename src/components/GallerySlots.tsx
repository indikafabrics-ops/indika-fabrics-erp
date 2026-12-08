import { useEffect, useMemo, useState } from 'react';
import { once } from '../lib/once';
import { styles, notify } from './ui';
import { errMsg } from '../lib/supabase';
import { PHOTO_LABELS, MAX_PHOTOS, MAX_SWATCHES, emptyPhotoSlot, emptySwatchSlot, photoSlotsFrom, swatchSlotsFrom, resolvePhotoSlots, resolveSwatchSlots, type PhotoSlot, type SwatchSlot } from '../lib/gallery';
import { loadDesignMaster, saveDesignInfo, designLookup, type Swatch } from '../lib/masterStore';
import { supabase } from '../lib/supabase';
import { batchOwner, catalogKey, uploadCatalogPhoto, listCatalogPhotos, uploadBatchPhoto, batchPhotoKey } from '../lib/image';
import { loadBatchInfo, saveBatchInfo, bkey } from '../lib/batchInfo';
import { loadModelPhotos } from '../lib/batchMeta';
import { tr } from '../lib/i18n';

const useUrl = (file: File | null) => {
  const url = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return url;
};

const PHOTO_BOX = 78;

function PhotoBox({ slot, label, onChange, onRemove }: { slot: PhotoSlot; label: string; onChange: (s: PhotoSlot) => void; onRemove?: () => void }) {
  const preview = useUrl(slot.file) || slot.url;
  return (
    <div style={{ width: PHOTO_BOX + 8, textAlign: 'center' }}>
      <label title={`${label} Photo`} style={{ display: 'block', cursor: 'pointer' }}>
        <div style={{ width: PHOTO_BOX, height: PHOTO_BOX, margin: '0 auto', borderRadius: '8px', border: '1px dashed #94a3b8', background: '#f1f5f9', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '22px' }}>
          {preview ? <img src={preview} alt={label} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : '📷'}
        </div>
        <input type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { const f = e.target.files && e.target.files[0]; if (f) onChange({ url: slot.url, file: f }); e.target.value = ''; }} />
      </label>
      <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#475569', marginTop: '3px' }}>{label}</div>
      {onRemove && (preview || true) && <button type="button" onClick={onRemove} style={{ background: 'none', border: 'none', color: '#ef4444', fontSize: '11px', cursor: 'pointer' }}>{tr(`✕ நீக்கு`, `✕ Remove`)}</button>}
    </div>
  );
}

/** product photos: starts with 1 box, "+ Add Photo" adds Back, Side, Close-up (max 4) */
export function PhotoSlots({ slots, onChange }: { slots: PhotoSlot[]; onChange: (s: PhotoSlot[]) => void }) {
  const list = slots.length ? slots : [emptyPhotoSlot()];
  return (
    <div>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
        {list.map((s, i) => (
          <PhotoBox key={i} slot={s} label={PHOTO_LABELS[i] || `Photo ${i + 1}`}
            onChange={v => onChange(list.map((x, j) => (j === i ? v : x)))}
            onRemove={list.length > 1 || s.file || s.url ? () => onChange(list.length > 1 ? list.filter((_, j) => j !== i) : [emptyPhotoSlot()]) : undefined} />
        ))}
        {list.length < MAX_PHOTOS && (
          <button type="button" onClick={() => onChange([...list, emptyPhotoSlot()])} style={{ ...styles.secondaryBtn, alignSelf: 'center', fontSize: '12px' }}>{tr(`+ படம் சேர் (${PHOTO_LABELS[list.length]})`, `+ Add Photo (${PHOTO_LABELS[list.length]})`)}</button>
        )}
      </div>
    </div>
  );
}

function SwatchBox({ slot, onChange, onRemove }: { slot: SwatchSlot; onChange: (s: SwatchSlot) => void; onRemove: () => void }) {
  const preview = useUrl(slot.file) || slot.url;
  return (
    <div style={{ width: 92, textAlign: 'center' }}>
      <label style={{ display: 'block', cursor: 'pointer' }} title={tr('துணிப் படம்', 'Fabric Photo')}>
        <div style={{ width: 64, height: 64, margin: '0 auto', borderRadius: '6px', border: '2px solid #cbd5e1', background: '#f8fafc', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: 'bold', color: '#334155', padding: '2px', wordBreak: 'break-word' }}>
          {preview ? <img src={preview} alt={slot.name || 'Colour'} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : (slot.name || '🎨')}
        </div>
        <input type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { const f = e.target.files && e.target.files[0]; if (f) onChange({ ...slot, file: f }); e.target.value = ''; }} />
      </label>
      <input type="text" placeholder={tr('நிறப் பெயர்', 'Colour name')} value={slot.name} onChange={e => onChange({ ...slot, name: e.target.value })} style={{ ...styles.tblInput, width: '90px', marginTop: '4px', fontSize: '11px' }} />
      <button type="button" onClick={onRemove} style={{ background: 'none', border: 'none', color: '#ef4444', fontSize: '11px', cursor: 'pointer' }}>{tr(`✕ நீக்கு`, `✕ Remove`)}</button>
    </div>
  );
}

/** colour squares: starts with 1, "+ Add Colour" up to 50; photo OR written name (or both) */
export function SwatchSlots({ slots, onChange }: { slots: SwatchSlot[]; onChange: (s: SwatchSlot[]) => void }) {
  const list = slots.length ? slots : [emptySwatchSlot()];
  return (
    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
      {list.map((s, i) => (
        <SwatchBox key={i} slot={s} onChange={v => onChange(list.map((x, j) => (j === i ? v : x)))} onRemove={() => onChange(list.length > 1 ? list.filter((_, j) => j !== i) : [emptySwatchSlot()])} />
      ))}
      {list.length < MAX_SWATCHES && (
        <div style={{ alignSelf: 'center', display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <button type="button" onClick={() => onChange([...list, emptySwatchSlot()])} style={{ ...styles.secondaryBtn, fontSize: '12px' }}>{tr(`+ நிறம் சேர் (${list.length}/${MAX_SWATCHES})`, `+ Add Colour (${list.length}/${MAX_SWATCHES})`)}</button>
          <button type="button" onClick={() => onChange([...list.filter(x => x.name || x.url || x.file), { ...emptySwatchSlot(), name: 'Assorted' }].slice(0, MAX_SWATCHES))} style={{ ...styles.secondaryBtn, fontSize: '11px' }}>{tr(`அசார்டட்`, `Assorted`)}</button>
        </div>
      )}
    </div>
  );
}

/** read-only colour squares (Catalog / Godown) */
export function SwatchChips({ swatches, size = 30, onZoom }: { swatches?: Swatch[]; size?: number; onZoom?: (i: number) => void }) {
  if (!swatches || swatches.length === 0) return null;
  return (
    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
      {swatches.map((s, i) => (
        <div key={i} title={s.name || 'Colour'} onClick={onZoom ? () => onZoom(i) : undefined} style={{ cursor: onZoom ? 'zoom-in' : undefined, width: size, height: size, borderRadius: '4px', border: '1px solid #cbd5e1', overflow: 'hidden', background: '#f1f5f9', fontSize: Math.max(8, size / 4), fontWeight: 'bold', color: '#334155', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', lineHeight: 1.05, wordBreak: 'break-word' }}>
          {s.photo ? <img src={s.photo} alt={s.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : s.name}
        </div>
      ))}
    </div>
  );
}

/** pop-up to add / change photos and colour squares of any Model + Design (Godown, Catalog …) */
/** `batch` given → everything is kept for THAT batch (Local Name) only; without it the old Model + Design level is used */
export function GalleryEditor({ model, design, batch, onClose, onSaved }: { model: string; design: string; batch?: string; onClose: () => void; onSaved?: () => void }) {
  const [photos, setPhotos] = useState<PhotoSlot[]>([emptyPhotoSlot()]);
  const [swatches, setSwatches] = useState<SwatchSlot[]>([emptySwatchSlot()]);
  const [busy, setBusy] = useState(false);
  const [mainUrl, setMainUrl] = useState('');
  const [mainFile, setMainFile] = useState<File | null>(null);
  const [mainGone, setMainGone] = useState(false);
  const mainPreview = useUrl(mainFile) || (mainGone ? '' : mainUrl);
  useEffect(() => {
    if (batch) {
      loadBatchInfo().then(async all => {
        const bi = all[bkey(batch)];
        setPhotos(photoSlotsFrom(bi?.photos));
        setSwatches(swatchSlotsFrom(bi?.swatches));
        if (!bi?.hideMain) { if (bi?.main) setMainUrl(bi.main); else { try { setMainUrl((await loadModelPhotos()).batchPhotoOf(batch)); } catch { /* optional */ } } }
      }).catch(() => undefined);
      return;
    }
    loadDesignMaster().then(async m => {
      const info = designLookup(m)(model, design);
      setPhotos(photoSlotsFrom(info?.photos));
      setSwatches(swatchSlotsFrom(info?.swatches));
      if (!info?.hideMain) { try { setMainUrl((await loadModelPhotos()).photoOf(model, design, '-')); } catch { /* optional */ } }
    }).catch(() => undefined);
  }, [model, design, batch]);

  const save = once('GallerySlots.tsx:save:119', async () => {
    setBusy(true);
    try {
      const own = batch ? await batchOwner(batch) : { owner: `design:${catalogKey(model, design)}`, label: `${model} ${design}` };
      const p = await resolvePhotoSlots(photos, own.owner, own.label);
      const s = await resolveSwatchSlots(swatches);
      let hideMain: boolean | undefined;
      if (batch) {
        let main: string | undefined; let touchMain = false;
        if (mainFile) { main = await uploadBatchPhoto(batch, mainFile); hideMain = false; touchMain = true; }
        else if (mainGone && mainUrl) {
          hideMain = true; touchMain = true;
          try { await supabase.storage.from('assets').remove([`catalog/${batchPhotoKey(batch)}.jpg`]); } catch { /* the photo is hidden anyway */ }
        }
        await saveBatchInfo(batch, { photos: p.urls, swatches: s.swatches, ...(touchMain ? { main } : {}), ...(hideMain !== undefined ? { hideMain } : {}) });
        notify(`✅ ${batch} Photo & Colour சேமிக்கப்பட்டது.${p.failed + s.failed ? tr(` (${p.failed + s.failed} படம் ஏறவில்லை)`, ` (${p.failed + s.failed} photo(s) failed to upload)`) : ''}`, p.failed + s.failed ? 'warn' : 'ok');
        onSaved?.(); onClose(); return;
      }
      if (mainFile) { await uploadCatalogPhoto(model, design, mainFile); hideMain = false; }
      else if (mainGone && mainUrl) {
        hideMain = true;
        try { if ((await listCatalogPhotos()).has(catalogKey(model, design))) await supabase.storage.from('assets').remove([`catalog/${catalogKey(model, design)}.jpg`]); } catch { /* the photo is hidden anyway */ }
      }
      await saveDesignInfo([{ model, design, photos: p.urls, swatches: s.swatches, ...(hideMain !== undefined ? { hideMain } : {}) }], { replaceMedia: true });
      notify(`✅ ${model} / ${design} Photo & Colour சேமிக்கப்பட்டது.${p.failed + s.failed ? tr(` (${p.failed + s.failed} படம் ஏறவில்லை)`, ` (${p.failed + s.failed} photo(s) failed to upload)`) : ''}`, p.failed + s.failed ? 'warn' : 'ok');
      onSaved?.();
      onClose();
    } catch (err: any) {
      notify(tr('சேமிக்க முடியவில்லை: ', 'Could not save: ') + errMsg(err), 'err');
    } finally { setBusy(false); }
  });

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.75)', zIndex: 1000, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '14px' }}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: '12px', width: '100%', maxWidth: '640px', maxHeight: '92vh', overflow: 'auto', padding: '18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <b style={{ color: '#0f172a' }}>{batch ? tr(`🖼️ ${batch} / ${model} / ${design} — இந்த பேட்ச்சுக்கு மட்டும்`, `🖼️ ${batch} / ${model} / ${design} — this batch only`) : tr(`🖼️ ${model} / ${design} — படங்கள் & நிறங்கள்`, `🖼️ ${model} / ${design} — Photos & Colours`)}</b>
          <button type="button" onClick={onClose} style={{ background: '#fee2e2', color: '#b91c1c', border: 'none', borderRadius: '6px', padding: '6px 12px', fontWeight: 'bold', cursor: 'pointer' }}>{tr(`← பின்`, `← Back`)}</button>
        </div>
        <label style={styles.label}>{tr(`முதன்மைப் படம் (கேட்லாக் முகப்புப் படம்)`, `Main photo (Catalog cover image)`)}</label>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '14px' }}>
          <div style={{ width: 78, height: 78, borderRadius: 8, border: '1px dashed #94a3b8', background: '#f1f5f9', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{mainPreview ? <img src={mainPreview} alt={tr('முதன்மை', 'Main')} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : '📷'}</div>
          <label style={{ ...styles.secondaryBtn, cursor: 'pointer' }}>🔄 {mainPreview ? tr('மாற்று', 'Replace') : tr('சேர்', 'Add')}<input type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { const f = e.target.files && e.target.files[0]; if (f) { setMainFile(f); setMainGone(false); } e.target.value = ''; }} /></label>
          {mainPreview && <button type="button" style={styles.dangerBtn} onClick={() => { setMainFile(null); setMainGone(true); }}>{tr(`🗑️ நீக்கு`, `🗑️ Delete`)}</button>}
        </div>
        <label style={styles.label}>{tr(`தயாரிப்புப் படங்கள் (முன் / பின் / பக்கம் / க்ளோஸ்-அப் — முதலில் 1, தேவையானால் + சேர்)`, `Product photos (Front / Back / Side / Close-up — 1 first, + Add if needed)`)}</label>
        <PhotoSlots slots={photos} onChange={setPhotos} />
        <label style={{ ...styles.label, marginTop: '16px' }}>{tr(`நிறச் சதுரங்கள் (அதிகபட்சம் 50 — துணிப் படம் அல்லது நிறப் பெயர்)`, `Colour squares (max 50 — fabric photo or colour name)`)}</label>
        <SwatchSlots slots={swatches} onChange={setSwatches} />
        <button type="button" disabled={busy} onClick={save} style={{ ...styles.primaryBtn, width: '100%', marginTop: '16px' }}>{busy ? 'Saving...' : '💾 Save'}</button>
      </div>
    </div>
  );
}
