import { useCallback, useEffect, useState } from 'react';
import { fetchAll, errMsg } from '../lib/supabase';
import { num } from '../lib/helpers';
import { loadBatchMeta, loadModelPhotos } from '../lib/batchMeta';
import { loadBatchNames, nameFor } from '../lib/batchNames';
import { loadDesignMaster, designLookup, readJson, writeJson, withKvRetry, type Swatch } from '../lib/masterStore';
import { loadBatchInfo, saveBatchInfo, bkey, type BatchInfo } from '../lib/batchInfo';
import { uploadLocalPhoto, catalogKey } from '../lib/image';
import { photoHash, hashDistance, SAME_PHOTO, PHOTO_HASH_PATH, type PhotoHash } from '../lib/photoGuard';
import { SwatchChips } from './GallerySlots';
import { logAction } from '../lib/audit';
import { notify, styles } from './ui';
import { tr } from '../lib/i18n';

/** a design photo / colour set saved at Design level while 2+ Local Names of that design are in stock: nobody knows whose it is */
interface Orphan { key: string; model: string; design: string; main: string; photos: string[]; swatches: Swatch[]; names: { name: string; batches: string[]; hasOwn: boolean }[] }
/** one picture found under 2+ different Local Names */
interface DupGroup { names: string[]; items: { src: string; label: string }[] }

const ASSIGN_PATH = 'catalog/photo_assign.json';
const clean = (u: string) => String(u || '').split('?')[0];

/**
 * 📷 Photo checks (Catalog Photos page):
 *  1) Design-level photos / colours of designs that have 2+ Local Names in stock → the user says ONCE whose they are.
 *  2) The same picture saved for two different Local Names → listed so the wrong one can be replaced.
 * A catalogue photo must always be the photo of the real stock item.
 */
export default function PhotoCheck({ onChanged }: { onChanged?: () => void }) {
  const [orphans, setOrphans] = useState<Orphan[] | null>(null);
  const [dups, setDups] = useState<DupGroup[] | null>(null);
  const [scan, setScan] = useState('');
  const [busy, setBusy] = useState('');

  const loadOrphans = useCallback(async () => {
    try {
      const ready = (await fetchAll('pommys_ready_stock', 'batch_code,model_name,design_no,ready_pieces')).filter((r: any) => num(r.ready_pieces) > 0 && r.batch_code);
      const [meta, bn, ph, dmRaw, binfo, assigned] = await Promise.all([
        loadBatchMeta(ready.map((r: any) => ({ batch_code: r.batch_code, model_name: r.model_name }))),
        loadBatchNames().catch(() => ({} as Record<string, string>)), loadModelPhotos(), loadDesignMaster(),
        loadBatchInfo().catch(() => ({})), readJson<string>(ASSIGN_PATH).catch(() => ({} as Record<string, string>))
      ]);
      const dm = designLookup(dmRaw);
      const by = new Map<string, { model: string; design: string; names: Map<string, Set<string>> }>();
      ready.forEach((r: any) => {
        const m = String(r.model_name || '-').trim() || '-';
        const d = (r.design_no && r.design_no !== '-' ? r.design_no : meta[r.batch_code]?.design) || '-';
        const nm = nameFor(bn, r.batch_code); if (!nm) return;
        const k = `${m}|${String(d).trim()}`.toLowerCase();
        const g = by.get(k) || { model: m, design: String(d).trim(), names: new Map() };
        const set = g.names.get(nm) || new Set<string>(); set.add(bkey(r.batch_code)); g.names.set(nm, set); by.set(k, g);
      });
      const out: Orphan[] = [];
      by.forEach(g => {
        if (g.names.size < 2) return; // one Local Name: the design photo is clearly its own and already shows on its card
        const key = catalogKey(g.model, g.design);
        if ((assigned as Record<string, string>)[key]) return;
        const info = dm(g.model, g.design);
        const main = info?.hideMain ? '' : ph.photoOf(g.model, g.design, '-');
        const photos = (info?.photos || []).filter(Boolean);
        const swatches = info?.swatches || [];
        if (!main && photos.length === 0 && swatches.length === 0) return;
        out.push({ key, model: g.model, design: g.design, main, photos, swatches, names: Array.from(g.names.entries()).map(([name, b]) => ({ name, batches: Array.from(b), hasOwn: !!ph.localPhotoOf(name) || Array.from(b).some(c => !!(binfo as any)[c]?.main || !!ph.batchPhotoOf(c)) })) });
      });
      setOrphans(out.sort((a, b) => (a.model + a.design).localeCompare(b.model + b.design)));
    } catch (e: any) { notify(tr('படச் சோதனை ஏற்ற முடியவில்லை: ', 'Could not load the photo check: ') + errMsg(e), 'err'); setOrphans([]); }
  }, []);
  useEffect(() => { void loadOrphans(); }, [loadOrphans]);

  /** the design's photo / colours belong to this Local Name: copied to that Local Name (and its batches) only */
  const assign = async (o: Orphan, name: string) => {
    const who = o.names.find(n => n.name === name); if (!who) return;
    setBusy(o.key);
    try {
      if (o.main && !who.hasOwn) {
        const res = await fetch(o.main, { cache: 'no-store' });
        if (!res.ok) throw new Error(tr('படத்தைப் படிக்க முடியவில்லை', 'Could not read the photo'));
        const blob = await res.blob();
        await uploadLocalPhoto(name, new File([blob], 'photo.jpg', { type: blob.type || 'image/jpeg' }));
      }
      const all = await loadBatchInfo();
      for (const c of who.batches) {
        const bi: BatchInfo = all[c] || {};
        await saveBatchInfo(c, { ...(bi.photos && bi.photos.length ? {} : { photos: o.photos }), ...(bi.swatches && bi.swatches.length ? {} : { swatches: o.swatches }) });
      }
      await withKvRetry(async () => { const m = await readJson<string>(ASSIGN_PATH); m[o.key] = name; await writeJson(ASSIGN_PATH, m); });
      logAction(`Catalog Photo: ${o.model} ${o.design} → ${name}`);
      notify(tr(`✅ ${o.model} ${o.design} படம் / நிறம் → ${name}-க்கு மட்டும் சேர்க்கப்பட்டது.`, `✅ ${o.model} ${o.design} photo / colours → saved for ${name} only.`));
      await loadOrphans(); onChanged?.();
    } catch (e: any) { notify(tr('சேமிக்க முடியவில்லை: ', 'Could not save: ') + errMsg(e), 'err'); } finally { setBusy(''); }
  };
  /** nobody's: the design photo stays hidden from every Local Name card */
  const skip = async (o: Orphan) => {
    setBusy(o.key);
    try { await withKvRetry(async () => { const m = await readJson<string>(ASSIGN_PATH); m[o.key] = '-'; await writeJson(ASSIGN_PATH, m); }); await loadOrphans(); }
    catch (e: any) { notify(errMsg(e), 'err'); } finally { setBusy(''); }
  };

  /** finds the same picture saved for 2+ different Local Names (also stores every fingerprint for the upload check) */
  const runScan = async () => {
    setScan(tr('தொடங்குகிறது...', 'Starting...')); setDups(null);
    try {
      const ready = (await fetchAll('pommys_ready_stock', 'batch_code,ready_pieces')).filter((r: any) => num(r.ready_pieces) > 0 && r.batch_code);
      const [bn, ph, binfo] = await Promise.all([loadBatchNames().catch(() => ({} as Record<string, string>)), loadModelPhotos(), loadBatchInfo().catch(() => ({}))]);
      const items: { src: string; owner: string; label: string }[] = [];
      const add = (src: string, name: string, label: string) => { if (src && name) items.push({ src, owner: name.trim().toUpperCase(), label }); };
      new Set(Object.values(bn)).forEach(n => add(ph.localPhotoOf(n), n, `${n} (${tr('லோக்கல் படம்', 'Local photo')})`));
      Array.from(new Set(ready.map((r: any) => bkey(r.batch_code)))).forEach(c => {
        const n = nameFor(bn, c); if (!n) return;
        const bi: any = (binfo as any)[c] || {};
        add(bi.main || ph.batchPhotoOf(c), n, `${n} • ${c}`);
        (bi.photos || []).filter(Boolean).forEach((u: string, i: number) => add(u, n, `${n} • ${c} • ${tr('படம்', 'Photo')} ${i + 1}`));
      });
      const uniq = new Map<string, { src: string; owner: string; label: string }>();
      items.forEach(x => { const k = clean(x.src) + '|' + x.owner; if (!uniq.has(k)) uniq.set(k, x); });
      const list = Array.from(uniq.values());
      const hashes: { h: string; it: typeof list[number] }[] = [];
      const seed: Record<string, PhotoHash> = {};
      for (let i = 0; i < list.length; i++) {
        setScan(tr(`படம் ${i + 1} / ${list.length} சோதிக்கிறது...`, `Checking photo ${i + 1} / ${list.length}...`));
        const h = await photoHash(list[i].src);
        if (!h) continue;
        hashes.push({ h, it: list[i] });
        seed[clean(list[i].src).replace(/^.*\/object\/public\/assets\//, '')] = { h, owner: `local:${list[i].owner}`, label: list[i].label.split(' • ')[0].replace(/ \(.+\)$/, ''), at: new Date().toISOString() };
      }
      const groups: DupGroup[] = []; const used = new Set<number>();
      hashes.forEach((a, i) => {
        if (used.has(i)) return;
        const mem = [i]; hashes.forEach((b, j) => { if (j > i && !used.has(j) && hashDistance(a.h, b.h) <= SAME_PHOTO) mem.push(j); });
        const owners = new Set(mem.map(j => hashes[j].it.owner));
        if (owners.size < 2) return; // same Local Name (its batches) = the same stock: fine
        mem.forEach(j => used.add(j));
        groups.push({ names: Array.from(owners), items: mem.map(j => ({ src: hashes[j].it.src, label: hashes[j].it.label })) });
      });
      try { await withKvRetry(async () => { const all = await readJson<PhotoHash>(PHOTO_HASH_PATH); Object.entries(seed).forEach(([k, v]) => { if (!all[k]) all[k] = v; }); await writeJson(PHOTO_HASH_PATH, all); }); } catch { /* optional */ }
      setDups(groups); setScan('');
    } catch (e: any) { setScan(''); notify(tr('சோதனை முடியவில்லை: ', 'Check failed: ') + errMsg(e), 'err'); }
  };

  const thumb = (u: string, label: string) => <a href={u} target="_blank" rel="noreferrer" title={label}><img src={u} alt={label} loading="lazy" style={{ width: 64, height: 80, objectFit: 'cover', objectPosition: 'center top', borderRadius: 6, border: '1px solid #cbd5e1' }} /></a>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 14 }}>
      <div style={{ border: '1px solid #fcd34d', background: '#fffbeb', borderRadius: 10, padding: 12 }}>
        <b style={{ color: '#92400e' }}>{tr('🧩 உரிமை சொல்லப்படாத டிசைன் படம் / நிறம்', '🧩 Design photo / colours with no owner')} {orphans ? `(${orphans.length})` : ''}</b>
        <div style={{ fontSize: 12, color: '#78350f', margin: '4px 0 8px' }}>{tr('இந்த டிசைன்களில் ஸ்டாக்கில் 2 அல்லது அதற்கு மேல் லோக்கல் பெயர் உள்ளது. பழைய டிசைன் படம் யாருடையது என்று தெரியாததால் எந்த அட்டையிலும் காட்டப்படவில்லை. அது உண்மையில் எந்த லோக்கல் பெயரின் ஸ்டாக்கோ அதை ஒருமுறை தேர்வு செய்யவும் — அந்த அட்டையில் மட்டுமே வரும்.', 'These designs have 2 or more Local Names in stock. Whose the old design photo is is unknown, so it is shown on no card. Choose once the Local Name whose stock it really is — it will show only on that card.')}</div>
        {orphans === null ? <span style={{ fontSize: 12 }}>⏳</span> : orphans.length === 0 ? <span style={{ fontSize: 12, color: '#166534', fontWeight: 700 }}>{tr('✅ எதுவும் இல்லை.', '✅ None.')}</span> : orphans.map(o => (
          <div key={o.key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', borderTop: '1px dashed #fcd34d', paddingTop: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 4 }}>{[o.main, ...o.photos].filter(Boolean).slice(0, 4).map((u, i) => <span key={i}>{thumb(u, `${o.model} ${o.design}`)}</span>)}</div>
            <div style={{ flex: 1, minWidth: 220, fontSize: 13 }}>
              <b>{o.model}</b> • {tr('டிசைன்', 'Design')}: <b>{o.design}</b>
              {o.swatches.length > 0 && <div style={{ margin: '4px 0' }}><SwatchChips swatches={o.swatches} size={26} /></div>}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                {o.names.map(n => <button key={n.name} type="button" disabled={!!busy} onClick={() => void assign(o, n.name)} style={{ ...styles.secondaryBtn, padding: '5px 10px', fontSize: 12, background: '#ede9fe', color: '#5b21b6' }}>{tr(`இது ${n.name}-உடையது`, `This is ${n.name}`)}{n.hasOwn ? tr(' (சொந்தப் படம் உள்ளது — நிறம் மட்டும்)', ' (has own photo — colours only)') : ''}</button>)}
                <button type="button" disabled={!!busy} onClick={() => void skip(o)} style={{ ...styles.secondaryBtn, padding: '5px 10px', fontSize: 12 }}>{tr('யாருடையதும் இல்லை — மறை', 'Nobody’s — hide')}</button>
              </div>
            </div>
          </div>))}
      </div>
      <div style={{ border: '1px solid #fecaca', background: '#fef2f2', borderRadius: 10, padding: 12 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <b style={{ color: '#991b1b' }}>{tr('🔍 ஒரே படம் இரண்டு லோக்கல் பெயருக்கு', '🔍 Same photo under two Local Names')} {dups ? `(${dups.length})` : ''}</b>
          <button type="button" disabled={!!scan} onClick={() => void runScan()} style={{ ...styles.secondaryBtn, padding: '5px 12px', fontSize: 12 }}>{scan || tr('சோதி', 'Check')}</button>
        </div>
        <div style={{ fontSize: 12, color: '#7f1d1d', margin: '4px 0 0' }}>{tr('ஸ்டாக்கில் உள்ள எல்லா லோக்கல் பெயர் / பேட்ச் படங்களையும் ஒப்பிடும். ஒரே படம் இரண்டு பெயருக்கு இருந்தால், தவறான பெயருக்குக் கீழே உள்ள பட்டியலில் "📷 லோக்கல் படம் மாற்று" மூலம் உண்மையான படத்தைப் போடவும்.', 'Compares every Local Name / batch photo in stock. If the same photo is under two names, put the real photo for the wrong name with "📷 Change local photo" in the list below.')}</div>
        {dups && (dups.length === 0 ? <div style={{ fontSize: 12, color: '#166534', fontWeight: 700, marginTop: 6 }}>{tr('✅ ஒரே படம் இரண்டு பெயருக்கு எங்கும் இல்லை.', '✅ No photo is shared by two names.')}</div> : dups.map((g, i) => (
          <div key={i} style={{ borderTop: '1px dashed #fecaca', paddingTop: 8, marginTop: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#991b1b', marginBottom: 4 }}>⚠ {g.names.join('  ↔  ')}</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{g.items.map((it, j) => <div key={j} style={{ fontSize: 11, textAlign: 'center', maxWidth: 120 }}>{thumb(it.src, it.label)}<div>{it.label}</div></div>)}</div>
          </div>)))}
      </div>
    </div>
  );
}
