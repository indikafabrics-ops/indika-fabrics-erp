import { localDate } from './helpers';
import { readJson, writeJson, withKvRetry } from './masterStore';
import { modelKey } from './costSheets';
import type { SizeMap } from './sizeLedger';

/**
 * Extra Tailor-Ledger details kept in Storage JSON (the table itself is not changed):
 *  per ledger row id: work (Full / 1st Work / 2nd Work), size-wise pieces, issue date, received date and pieces
 *  rates: last rate used for "<model>|<work>"
 */
export interface TailorX { work?: string; sizes?: SizeMap; date?: string; recDate?: string; recPcs?: number; recSizes?: SizeMap; unit?: string }
/** the default production unit (older entries belong here) */
export const DEFAULT_UNIT = 'Unit 1';
/** the three normal stitching works (each one is limited to the batch's cut pieces) */
export const BASE_WORKS = ['Full', '1st Work', '2nd Work'];
/** extra works outside the batch quantity: sample pieces and damaged pieces given again for stitching */
export const EXTRA_WORKS = ['Sample', 'Damage Work'];
export const WORKS = [...BASE_WORKS, ...EXTRA_WORKS];
/** normal works + extra works + the ones the owner added with "+ New Work" */
export const workList = (st: { works?: string[] }): string[] => Array.from(new Set([...WORKS, ...(st.works || [])]));
/** Sample / Damage / own works are not limited by the batch's cut pieces */
export const isExtraWork = (w: string): boolean => !BASE_WORKS.includes(w);
const PATH = 'catalog/tailorx.json';

/** place / note kept for a named production unit */
export interface UnitInfo { place?: string; contact?: string; address?: string; phone?: string; gst?: string }
export interface TailorStore { rows: Record<string, TailorX>; rates: Record<string, number>; units: string[]; works?: string[]; defaultUnit?: string; unitInfo?: Record<string, UnitInfo> }

export async function loadTailorX(): Promise<TailorStore> {
  const j = await readJson<any>(PATH);
  return { rows: (j.rows || {}) as Record<string, TailorX>, rates: (j.rates || {}) as Record<string, number>, units: Array.isArray(j.units) ? j.units.map(String) : [], works: Array.isArray(j.works) ? j.works.map(String).filter(Boolean) : [], defaultUnit: typeof j.defaultUnit === 'string' && j.defaultUnit.trim() ? j.defaultUnit : undefined, unitInfo: (j.unitInfo || {}) as Record<string, UnitInfo> };
}
/** re-reads first so two people never overwrite each other */
export const saveTailorX = (patch: { rows?: Record<string, TailorX | null>; rates?: Record<string, number>; units?: string[]; works?: string[] }): Promise<void> => withKvRetry(async () => {
  const cur = await loadTailorX();
  Object.entries(patch.rows || {}).forEach(([id, v]) => { if (v === null) delete cur.rows[id]; else cur.rows[id] = { ...(cur.rows[id] || {}), ...v }; });
  Object.assign(cur.rates, patch.rates || {});
  if (patch.units && patch.units.length) cur.units = Array.from(new Set([...(cur.units || []), ...patch.units.map(u => u.trim()).filter(Boolean)]));
  if (patch.works && patch.works.length) cur.works = Array.from(new Set([...(cur.works || []), ...patch.works.map(w => w.trim()).filter(w => w && !WORKS.includes(w))]));
  await writeJson(PATH, cur);
});
export const rateKey = (model: string, work: string) => `${modelKey(model)}|${work}`;
export const dateOf = (en: any, x?: TailorX): string => x?.date || localDate(en.created_at) || '';
/** pieces actually received (falls back to the issued pieces for old entries) */
export const recPcsOf = (en: any, x?: TailorX): number => (x?.recPcs !== undefined ? x.recPcs : Number(en.pieces) || 0);

/** the unit a ledger row belongs to (older rows without a unit belong to the default unit) */
export const unitOf = (x: TailorX | undefined, store: { defaultUnit?: string }): string => x?.unit || store.defaultUnit || DEFAULT_UNIT;

/** give a production unit a new name (every row using it follows; the default unit's name changes too) */
export const renameUnit = (oldName: string, newName: string): Promise<void> => withKvRetry(async () => {
  const nn = newName.trim();
  if (!nn || nn === oldName) return;
  const cur = await loadTailorX();
  if ((cur.defaultUnit || DEFAULT_UNIT) === oldName) cur.defaultUnit = nn;
  Object.values(cur.rows).forEach(r => { if (r.unit === oldName) r.unit = nn; });
  cur.units = Array.from(new Set((cur.units || []).map(u => (u === oldName ? nn : u))));
  if (!cur.units.includes(nn)) cur.units.push(nn);
  cur.unitInfo = cur.unitInfo || {};
  if (cur.unitInfo[oldName]) { cur.unitInfo[nn] = { ...cur.unitInfo[oldName], ...(cur.unitInfo[nn] || {}) }; delete cur.unitInfo[oldName]; }
  await writeJson(PATH, cur);
});
export const saveUnitInfo = (name: string, info: UnitInfo): Promise<void> => withKvRetry(async () => {
  const cur = await loadTailorX();
  cur.unitInfo = { ...(cur.unitInfo || {}), [name]: { ...((cur.unitInfo || {})[name] || {}), ...info } };
  if (!(cur.units || []).includes(name)) cur.units = [...(cur.units || []), name];
  await writeJson(PATH, cur);
});
/** only for a unit nobody uses */
export const removeUnit = (name: string): Promise<void> => withKvRetry(async () => {
  const cur = await loadTailorX();
  cur.units = (cur.units || []).filter(u => u !== name);
  if (cur.unitInfo) delete cur.unitInfo[name];
  await writeJson(PATH, cur);
});
