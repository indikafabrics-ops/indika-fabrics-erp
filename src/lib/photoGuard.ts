import { readJson, writeJson, withKvRetry } from './masterStore';
import { tr } from './i18n';

/**
 * Same-photo guard: a catalog photo must always be the photo of the REAL stock item.
 * Every garment photo upload is fingerprinted (64-bit difference hash, survives re-compression / resizing).
 * When the same picture is already saved for a DIFFERENT Local Name / Batch / Design, the user is asked before it is saved.
 */
export const PHOTO_HASH_PATH = 'catalog/photo_hashes.json';
export interface PhotoHash { h: string; owner: string; label: string; at: string }

/** 64-bit dHash of an image (hex). '' when the image cannot be read. */
export async function photoHash(src: Blob | string): Promise<string> {
  try {
    let bmp: ImageBitmap;
    if (typeof src === 'string') {
      const res = await fetch(src, { cache: 'no-store' });
      if (!res.ok) return '';
      bmp = await createImageBitmap(await res.blob());
    } else bmp = await createImageBitmap(src);
    const c = document.createElement('canvas'); c.width = 9; c.height = 8;
    const ctx = c.getContext('2d'); if (!ctx) return '';
    ctx.drawImage(bmp, 0, 0, 9, 8);
    const d = ctx.getImageData(0, 0, 9, 8).data;
    const g = (x: number, y: number) => { const i = (y * 9 + x) * 4; return d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114; };
    let bits = '';
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += g(x, y) > g(x + 1, y) ? '1' : '0';
    let hex = ''; for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    return hex;
  } catch { return ''; }
}

/** number of different bits between two hashes (0 = same picture) */
export function hashDistance(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return 64;
  let n = 0;
  for (let i = 0; i < a.length; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { n += x & 1; x >>= 1; } }
  return n;
}
/** at most this many bits apart = the same photo */
export const SAME_PHOTO = 5;

export const loadPhotoHashes = (): Promise<Record<string, PhotoHash>> => readJson<PhotoHash>(PHOTO_HASH_PATH);

/** owners that already have (almost) this same picture – the owner itself is never reported */
export async function sameElsewhere(h: string, owner: string): Promise<PhotoHash[]> {
  if (!h) return [];
  const all = await loadPhotoHashes().catch(() => ({} as Record<string, PhotoHash>));
  const seen = new Set<string>();
  return Object.values(all).filter(x => x && x.owner !== owner && hashDistance(x.h, h) <= SAME_PHOTO && !seen.has(x.owner) && (seen.add(x.owner), true));
}

/** asks the user before the same picture is saved for a second item; true = go ahead */
export async function confirmUnique(blob: Blob, owner: string): Promise<{ ok: boolean; h: string }> {
  const h = await photoHash(blob);
  const dup = await sameElsewhere(h, owner);
  if (dup.length === 0) return { ok: true, h };
  const names = dup.map(d => d.label).slice(0, 4).join(', ');
  const ok = window.confirm(tr(
    `⚠ இதே படம் ஏற்கனவே ${names}-க்கு உள்ளது.\n\nகேட்லாக்கில் ஸ்டாக்கின் உண்மையான படம் மட்டுமே இருக்க வேண்டும்.\nஇது உண்மையில் இந்த ஸ்டாக்கின் படம்தானா?\n\nசரி = சேமி   •   ரத்து = சேமிக்க வேண்டாம்`,
    `⚠ This same photo is already saved for ${names}.\n\nThe catalogue must show only the real photo of the stock.\nIs this really the photo of this stock?\n\nOK = save   •   Cancel = do not save`));
  return { ok, h };
}

/** remembers the fingerprint of a saved photo (best-effort: a failure never stops the upload) */
export async function recordHash(path: string, h: string, owner: string, label: string): Promise<void> {
  if (!h) return;
  try {
    await withKvRetry(async () => {
      const all = await loadPhotoHashes();
      all[path] = { h, owner, label, at: new Date().toISOString() };
      await writeJson(PHOTO_HASH_PATH, all);
    });
  } catch { /* fingerprints are optional */ }
}

/** thrown when the user chose not to save a duplicate photo */
export const DUP_CANCELLED = tr('படம் சேமிக்கப்படவில்லை (அதே படம் வேறொன்றுக்கு ஏற்கனவே உள்ளது).', 'Photo not saved (the same photo already belongs to another item).');
