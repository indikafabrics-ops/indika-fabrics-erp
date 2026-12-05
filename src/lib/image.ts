import { supabase } from './supabase';

/** Shrinks a phone photo (often 3-5 MB) to ~1000px JPEG so uploads are fast and the catalog loads quickly. */
export async function compressImage(file: File, maxSide = 1000, quality = 0.8): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bmp, 0, 0, w, h);
    const blob: Blob | null = await new Promise(res => canvas.toBlob(res, 'image/jpeg', quality));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

/** Uploads a photo to the existing "assets" bucket and returns its public URL (throws on failure). */
export async function uploadPhoto(file: File, folder: string): Promise<string> {
  const blob = await compressImage(file);
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`;
  const { error } = await supabase.storage.from('assets').upload(path, blob, { contentType: blob.type || 'image/jpeg' });
  if (error) throw error;
  return supabase.storage.from('assets').getPublicUrl(path).data.publicUrl;
}

// ---- Manual catalog photos (any Model + Design: opening stock, trading goods, or replacing a cutting photo) ----
const slug = (x: string) => String(x || '-').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || '-';
export const catalogKey = (model: string, design: string) => `${slug(model)}__${slug(design)}`;

export async function uploadCatalogPhoto(model: string, design: string, file: File): Promise<string> {
  const blob = await compressImage(file);
  const path = `catalog/${catalogKey(model, design)}.jpg`;
  const { error } = await supabase.storage.from('assets').upload(path, blob, { contentType: 'image/jpeg', upsert: true });
  if (error) throw error;
  return supabase.storage.from('assets').getPublicUrl(path).data.publicUrl + '?t=' + Date.now();
}

/** ✅ each batch has its OWN photo (opening stock and cutting batches alike): catalog/batch__<code>.jpg */
export const batchPhotoKey = (code: string) => `batch__${slug(code)}`;
export async function uploadBatchPhoto(code: string, file: File): Promise<string> {
  const blob = await compressImage(file);
  const path = `catalog/${batchPhotoKey(code)}.jpg`;
  const { error } = await supabase.storage.from('assets').upload(path, blob, { contentType: 'image/jpeg', upsert: true });
  if (error) throw error;
  return supabase.storage.from('assets').getPublicUrl(path).data.publicUrl + '?t=' + Date.now();
}

/** ✅ each LOCAL NAME has its own photo (all batches cut under that name share it): catalog/local__<name>.jpg */
export const localPhotoKey = (name: string) => `local__${slug(String(name || '').trim().toUpperCase())}`;
export async function uploadLocalPhoto(name: string, file: File): Promise<string> {
  const blob = await compressImage(file);
  const path = `catalog/${localPhotoKey(name)}.jpg`;
  const { error } = await supabase.storage.from('assets').upload(path, blob, { contentType: 'image/jpeg', upsert: true });
  if (error) throw error;
  return supabase.storage.from('assets').getPublicUrl(path).data.publicUrl + '?t=' + Date.now();
}

/** key (see catalogKey) -> public URL of the manually uploaded photo */
export async function listCatalogPhotos(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    // page through the folder: a single list() call returns at most 1000 files, so later files (e.g. local__…) were silently missed
    for (let off = 0; off < 20000; off += 1000) {
      const { data } = await supabase.storage.from('assets').list('catalog', { limit: 1000, offset: off, sortBy: { column: 'name', order: 'asc' } });
      const rows = data || [];
      rows.forEach((f: any) => {
        if (!f || !/\.jpg$/i.test(f.name || '')) return;
        const url = supabase.storage.from('assets').getPublicUrl('catalog/' + f.name).data.publicUrl;
        out.set(f.name.replace(/\.jpg$/i, ''), url + '?t=' + encodeURIComponent(String(f.updated_at || f.created_at || '')));
      });
      if (rows.length < 1000) break;
    }
  } catch { /* optional */ }
  return out;
}

const nk = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9஀-௿]+/g, '');

/**
 * Matches photo files to (model, design) targets by file name.
 * "D-101.jpg" -> every target whose design is D-101;  "Nighty D-101.jpg" -> only the Nighty ones.
 */
export function matchPhotosByName<T extends { model: string; design: string }>(files: File[], targets: T[]): { matched: { file: File; targets: T[] }[]; unmatched: string[] } {
  const matched: { file: File; targets: T[] }[] = [];
  const unmatched: string[] = [];
  files.forEach(file => {
    const base = nk(file.name.replace(/\.[^.]+$/, ''));
    let hits = targets.filter(t => t.design && t.design !== '-' && base.includes(nk(t.design)));
    if (hits.length > 1) {
      const byModel = hits.filter(t => base.includes(nk(t.model.replace(/^trading:\s*/i, ''))));
      if (byModel.length > 0) hits = byModel;
    }
    if (hits.length) matched.push({ file, targets: hits }); else unmatched.push(file.name);
  });
  return { matched, unmatched };
}
