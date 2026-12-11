import { supabase } from './supabase';
import { catalogKey } from './image';
import { cacheGet, cacheSet } from './offlineCache';
import { isNetErr, markStale } from './net';
import { tr } from './i18n';

/**
 * "Masters" kept as small JSON files in the existing Storage bucket (assets/catalog/…),
 * so no database table has to be changed:
 *  - designs.json   : Material, Fit, Sizes, Selling price per Model + Design
 *  - suppliers.json : full supplier details (entered once, filled automatically afterwards)
 */
/** paths whose last read FAILED (not "file missing") – writing them would overwrite real data with an empty copy */
const unsafe = new Set<string>();

/**
 * JSON files live in the table  pommys_kv  (one row per file + a version number) when sql/02_kv_store.sql has been run,
 * otherwise in Storage as before. A save only goes through if the row is still at the version that was read –
 * so two people saving at the same moment can never silently erase each other.
 */
let kvOff = false;
const kvVer = new Map<string, number>();
const missingTable = (e: any) => /42P01|PGRST205|PGRST202|does not exist|schema cache|Could not find/i.test(String(e?.code || '') + ' ' + String(e?.message || ''));
async function kvRead(path: string): Promise<{ data: any; version: number } | null> {
  if (kvOff) return null;
  const { data, error } = await supabase.from('pommys_kv').select('data,version').eq('path', path).maybeSingle();
  if (error) { if (missingTable(error)) { kvOff = true; return null; } throw error; }
  return data ? { data: data.data, version: Number(data.version) } : null;
}
export const KV_CONFLICT_MSG = tr('வேறொருவர் இப்போதுதான் இதே தகவலை மாற்றிவிட்டார். உங்கள் மாற்றம் சேமிக்கப்படவில்லை (அவர் மாற்றம் அழியவில்லை). பக்கத்தை ரெஃப்ரெஷ் செய்து மீண்டும் முயற்சிக்கவும்.', 'Someone else has just changed this same information. Your change was not saved (their change is intact). Refresh the page and try again.');

/** read-change-save that is repeated (on the newest data) when somebody saved the same file a moment earlier */
export async function withKvRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await fn(); }
    catch (e: any) { if (i >= tries || String(e?.message) !== KV_CONFLICT_MSG) throw e; await new Promise(r => setTimeout(r, 150 * i + Math.random() * 200)); }
  }
}

const jsonInflight = new Map<string, { p: Promise<any>; n: number }>();
/** several parts of a page reading the same file at the same moment share one network trip; when shared, every caller gets its own copy (safe to change) */
export async function readJson<T>(path: string): Promise<Record<string, T>> {
  const running = jsonInflight.get(path);
  if (running) { running.n++; return JSON.parse(JSON.stringify(await running.p)); }
  const job = { p: readJsonNow<T>(path), n: 1 };
  jsonInflight.set(path, job);
  try { const o = await job.p; return job.n > 1 ? JSON.parse(JSON.stringify(o)) : o; } finally { jsonInflight.delete(path); }
}
async function readJsonNow<T>(path: string): Promise<Record<string, T>> {
  try {
    const kv = await kvRead(path);
    if (kv) {
      kvVer.set(path, kv.version); unsafe.delete(path);
      const o = kv.data && typeof kv.data === 'object' ? kv.data : {};
      void cacheSet('j:' + path, JSON.stringify(o));
      return o;
    }
    if (!kvOff) kvVer.set(path, 0); // not moved to the table yet → the first save creates the row
  } catch (e: any) {
    unsafe.add(path);
    if (isNetErr(e)) {
      const c = await cacheGet<string>('j:' + path);
      if (c) { try { const p = JSON.parse(c.v); markStale(); return p && typeof p === 'object' ? p : {}; } catch { /* fall through */ } }
    }
    return {};
  }
  try {
    const { data, error } = await supabase.storage.from('assets').download(path);
    if (error || !data) {
      const msg = String((error as any)?.message || '');
      if (!error || /not found|404|does not exist/i.test(msg)) { unsafe.delete(path); return {}; }
      throw error;
    }
    const text = await data.text();
    const parsed = JSON.parse(text);
    unsafe.delete(path);
    void cacheSet('j:' + path, text);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e: any) {
    unsafe.add(path);
    if (isNetErr(e)) {
      const c = await cacheGet<string>('j:' + path);
      if (c) { try { const p = JSON.parse(c.v); markStale(); return p && typeof p === 'object' ? p : {}; } catch { /* fall through */ } }
    }
    return {};
  }
}

export async function writeJson(path: string, obj: unknown): Promise<void> {
  if (unsafe.has(path)) throw new Error(tr('இந்தக் கோப்பைப் படிக்க முடியவில்லை — பழைய தரவு அழியாமல் இருக்க சேமிப்பு நிறுத்தப்பட்டது. இன்டர்நெட்டைச் சரிபார்த்து மீண்டும் முயற்சிக்கவும்.', 'Could not read this file — saving was stopped so existing data is not lost. Check the internet and try again.'));
  if (!kvOff) {
    let expected = kvVer.get(path);
    if (expected === undefined) { const cur = await kvRead(path); expected = cur ? cur.version : 0; } // never read in this session: write on top of the latest
    if (!kvOff) {
      const { data, error } = await supabase.rpc('pommys_kv_write', { p_path: path, p_data: obj as any, p_expected: expected });
      if (error) {
        if (/KV_CONFLICT/.test(String(error.message))) { kvVer.delete(path); throw new Error(KV_CONFLICT_MSG); }
        if (!missingTable(error)) throw error;
        kvOff = true;
      } else { kvVer.set(path, Number(data)); void cacheSet('j:' + path, JSON.stringify(obj)); return; }
    }
  }
  const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
  const { error } = await supabase.storage.from('assets').upload(path, blob, { upsert: true, contentType: 'application/json', cacheControl: '0' });
  if (error) throw error;
  void cacheSet('j:' + path, JSON.stringify(obj));
}

// ---------------------------------------------------------------- ♻️ Recycle Bin storage (used by every delete)
export const RECYCLE_PATH = 'catalog/recycle.json';
export interface RecycleEntry {
  id: string; ts: string; by: string; label: string; impact: string[];
  kind: 'db' | 'json';
  /** db: table + the full row */
  table?: string; row?: any; restorable?: boolean;
  /** json: the file, the key (or list name + id) and the removed value */
  path?: string; key?: string; arrayKey?: string; value?: any;
  restored?: { at: string; by: string };
}
let actorName: () => string = () => 'unknown';
export const setActorNameFn = (f: () => string) => { actorName = f; };
export const newRecycleId = () => `rb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
export const putRecycleEntry = (e: RecycleEntry): Promise<void> => withKvRetry(async () => {
  const all = await readJson<RecycleEntry>(RECYCLE_PATH); // latest file first, so two people never overwrite each other
  all[e.id] = e;
  await writeJson(RECYCLE_PATH, all);
});
/** keeps a copy of a removed JSON master item. If the copy cannot be saved this throws and the caller must NOT delete. */
export async function archiveJsonItem(p: { path: string; key?: string; arrayKey?: string; value: any; label: string; impact?: string[] }): Promise<void> {
  if (p.value === undefined) return; // nothing to keep
  await putRecycleEntry({ id: newRecycleId(), ts: new Date().toISOString(), by: actorName(), label: p.label, impact: p.impact || [], kind: 'json', path: p.path, key: p.key, arrayKey: p.arrayKey, value: p.value, restorable: true });
}

// ---------------------------------------------------------------- designs
export interface Swatch { name: string; photo?: string }

export interface DesignInfo {
  model: string;
  design: string;
  material?: string;
  fit?: string;
  sizes?: string; // "M, L, XL"
  price?: number;
  mrp?: number;
  /** size-wise selling rate / MRP: { M: {price: 450, mrp: 599} } */
  rates?: Record<string, { price?: number; mrp?: number }>;
  /** up to 4 product photos: Front, Back, Side, Close-up */
  photos?: string[];
  /** up to 6 colour squares: fabric photo and/or colour name */
  swatches?: Swatch[];
  /** the Cutting / manual main photo was deleted on purpose – do not show it again */
  hideMain?: boolean;
}

const DESIGN_PATH = 'catalog/designs.json';
const designKey = (model: string, design: string) => catalogKey(model, design);

export const splitSizes = (s: string | undefined) => String(s || '').split(/[,/]+/).map(x => x.trim()).filter(Boolean);

export async function loadDesignMaster(): Promise<Record<string, DesignInfo>> {
  return readJson<DesignInfo>(DESIGN_PATH);
}

/** returns a lookup(model, design) over a loaded master; "-" designs fall back to nothing */
export function designLookup(master: Record<string, DesignInfo>) {
  return (model: string, design: string): DesignInfo | undefined => master[designKey(model, design)];
}

/** merge details for one or more Model+Design pairs (empty values never erase existing ones) */
export const saveDesignInfo = (entries: DesignInfo[], opts?: { replaceSizes?: boolean; replaceMedia?: boolean }): Promise<void> => withKvRetry(async () => {
  const master = await loadDesignMaster();
  entries.forEach(e => {
    if (!e.model) return;
    const k = designKey(e.model, e.design || '-');
    const old = master[k] || { model: e.model, design: e.design || '-' };
    const sizes = opts?.replaceSizes
      ? (e.sizes ?? old.sizes)
      : Array.from(new Set([...splitSizes(old.sizes), ...splitSizes(e.sizes)])).join(', ') || old.sizes;
    master[k] = {
      ...old,
      model: e.model,
      design: e.design || '-',
      material: e.material?.trim() || old.material,
      fit: e.fit?.trim() || old.fit,
      sizes,
      price: e.price && e.price > 0 ? e.price : old.price,
      mrp: e.mrp && e.mrp > 0 ? e.mrp : old.mrp,
      rates: e.rates ? { ...(old.rates || {}), ...e.rates } : old.rates,
      photos: opts?.replaceMedia ? (e.photos || []) : (e.photos && e.photos.length ? e.photos : old.photos),
      swatches: opts?.replaceMedia ? (e.swatches || []) : (e.swatches && e.swatches.length ? e.swatches : old.swatches),
      hideMain: e.hideMain !== undefined ? e.hideMain : old.hideMain
    };
  });
  await writeJson(DESIGN_PATH, master);
});

// -------------------------------------------------------------- suppliers
export interface SupplierDetail {
  name: string;
  place?: string;
  address?: string;
  state?: string;
  gst?: string;
  mobile?: string;
  email?: string;
  contact?: string;
}

const SUPPLIER_PATH = 'catalog/suppliers.json';

export async function loadSupplierMaster(): Promise<Record<string, SupplierDetail>> {
  return readJson<SupplierDetail>(SUPPLIER_PATH);
}

export const saveSupplierDetail = (d: SupplierDetail): Promise<void> => withKvRetry(async () => {
  const name = d.name.trim();
  if (!name) return;
  const master = await loadSupplierMaster();
  const k = name.toLowerCase();
  const old = master[k] || { name };
  const merged: SupplierDetail = { ...old, name };
  (['place', 'address', 'state', 'gst', 'mobile', 'email', 'contact'] as const).forEach(f => {
    const v = (d[f] || '').trim();
    if (v) merged[f] = v;
  });
  master[k] = merged;
  await writeJson(SUPPLIER_PATH, master);
});

/** selling rate & MRP for one size of a design (size-wise value first, then the design's general value) */
export function rateFor(info: DesignInfo | undefined, size: string): { price: number; mrp: number } {
  const r = info?.rates?.[size];
  return { price: Number(r?.price || info?.price || 0), mrp: Number(r?.mrp || info?.mrp || 0) };
}

// ------------------------------------------------ master edit / delete (Masters page)
/** replaces a supplier completely (the normal save never erases a value); oldName = the name before a rename */
export const replaceSupplier = (oldName: string | null, d: SupplierDetail): Promise<void> => withKvRetry(async () => {
  const name = d.name.trim();
  if (!name) throw new Error(tr('பெயர் தேவை.', 'Name is required.'));
  const master = await loadSupplierMaster();
  if (oldName) delete master[oldName.trim().toLowerCase()];
  const clean: SupplierDetail = { name };
  (['place', 'address', 'state', 'gst', 'mobile', 'email', 'contact'] as const).forEach(f => { const v = (d[f] || '').trim(); if (v) clean[f] = v; });
  master[name.toLowerCase()] = clean;
  await writeJson(SUPPLIER_PATH, master);
});
export const deleteSupplier = (name: string, impact?: string[]): Promise<void> => withKvRetry(async () => {
  const master = await loadSupplierMaster();
  const k = name.trim().toLowerCase();
  await archiveJsonItem({ path: SUPPLIER_PATH, key: k, value: master[k], label: `Supplier: ${name}`, impact });
  delete master[k];
  await writeJson(SUPPLIER_PATH, master);
});
/** edits the basic details of a Model + Design (photos / swatches are kept) */
export const replaceDesignBasics = (model: string, design: string, p: { material: string; fit: string; sizes: string; price: number; mrp: number }): Promise<void> => withKvRetry(async () => {
  const master = await loadDesignMaster();
  const k = designKey(model, design || '-');
  const old = master[k] || { model, design: design || '-' };
  master[k] = { ...old, material: p.material.trim() || undefined, fit: p.fit.trim() || undefined, sizes: p.sizes.trim() || undefined, price: p.price > 0 ? p.price : undefined, mrp: p.mrp > 0 ? p.mrp : undefined };
  await writeJson(DESIGN_PATH, master);
});
export const deleteDesign = (model: string, design: string, impact?: string[]): Promise<void> => withKvRetry(async () => {
  const master = await loadDesignMaster();
  const k = designKey(model, design || '-');
  await archiveJsonItem({ path: DESIGN_PATH, key: k, value: master[k], label: `Product / Design: ${model} ${design}`, impact });
  delete master[k];
  await writeJson(DESIGN_PATH, master);
});
