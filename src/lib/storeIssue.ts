import { readJson, writeJson, withKvRetry } from './masterStore';

/**
 * Store Room → Tailor / outside Jobwork issues (no database change – Storage JSON  store/issues.json).
 *  issues : every trim given out (who, which work, which batch, how much) – the stock itself is reduced in pommys_store_trims
 *  setup  : the Work types and the outside Jobwork parties the owner keeps (1st Work, 2nd Work, Full Work, Kaja Button, Ironing, Extra …)
 */
export type IssueKind = 'Tailor' | 'Jobwork';
export interface TrimIssue { id: string; date: string; kind: IssueKind; party: string; work: string; batch: string; item: string; unit: string; qty: number; note: string; by: string; at: string; reversed?: boolean }
export interface IssueSetup { works: string[]; parties: string[] }
export interface IssueStore { issues: TrimIssue[]; setup: IssueSetup }

export const DEFAULT_ISSUE_WORKS = ['1st Work', '2nd Work', 'Full Work', 'Kaja Button', 'Ironing', 'Extra'];
const PATH = 'store/issues.json';

export async function loadIssues(): Promise<IssueStore> {
  const j: any = await readJson<any>(PATH);
  const works = Array.isArray(j.setup?.works) && j.setup.works.length ? j.setup.works.map(String) : DEFAULT_ISSUE_WORKS;
  return { issues: Array.isArray(j.issues) ? j.issues : [], setup: { works, parties: Array.isArray(j.setup?.parties) ? j.setup.parties.map(String) : [] } };
}

/** re-reads the latest file, applies `fn`, writes (two people never overwrite each other's entries) */
export const updateIssues = (fn: (s: IssueStore) => IssueStore): Promise<IssueStore> => withKvRetry(async () => {
  const cur = await loadIssues();
  const next = fn(cur);
  await writeJson(PATH, next);
  return next;
});

export const newIssueId = () => `ti-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

/** pure: who holds how much of each item (reversed entries ignored) */
export function holdings(issues: TrimIssue[]): { party: string; kind: IssueKind; item: string; unit: string; qty: number }[] {
  const m = new Map<string, { party: string; kind: IssueKind; item: string; unit: string; qty: number }>();
  issues.filter(i => !i.reversed).forEach(i => {
    const k = [i.kind, i.party, i.item].join('|').toLowerCase();
    const c = m.get(k) || { party: i.party, kind: i.kind, item: i.item, unit: i.unit, qty: 0 };
    c.qty += i.qty; m.set(k, c);
  });
  return Array.from(m.values()).sort((a, b) => a.kind.localeCompare(b.kind) || a.party.localeCompare(b.party) || a.item.localeCompare(b.item));
}
