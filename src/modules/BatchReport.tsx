import { loadSlips, type PackingSlip } from '../lib/packingSlip';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchAll, errMsg } from '../lib/supabase';
import { baseBatchCode, fmtDate, num, pcs, r2, r3 } from '../lib/helpers';
import { loadBatchNames, nameFor } from '../lib/batchNames';
import { sortSizes } from '../lib/sizeLedger';
import { loadCostSheets, sheetFor, consFor, type CostSheet } from '../lib/costSheets';
import { loadDesignMaster, designLookup, rateFor, type DesignInfo } from '../lib/masterStore';
import { loadTailorX, dateOf, recPcsOf, BASE_WORKS, type TailorStore } from '../lib/tailorX';
import ShareBar from '../components/ShareBar';
import { supabase } from '../lib/supabase';
import { logAction } from '../lib/audit';
import { EmptyRow, ErrorBanner, Loading, StatCard, TableWrap, styles, notify } from '../components/ui';

/**
 * Cutting Batch-wise Report – one line per cutting batch, so every batch can be checked from cut to showroom:
 *   Cut  =  still in production  +  Godown ready  +  sent to showroom  +  damage        (anything else = "வித்தியாசம்")
 * Tailor side: pieces issued per work, received, still with the tailor, and not yet issued.
 * (-P child batches are added to their parent batch.)
 */
interface Row {
  code: string; name: string; model: string; cut: number | null; hasCut: boolean; fabricM: number; endBit: number;
  stages: Record<string, number>; inProd: number; godown: number; toShow: number; billed: number; soldBack: number; damage: number;
  tIssued: Record<string, number>; tMain: number; tExtra: number; tRec: number; tPend: number; yetToIssue: number | null; diff: number | null;
  tailorRows: { date: string; tailor: string; work: string; issued: number; rec: number; status: string }[];
  transfers: { date: string; shop: string; qty: number }[];
  /** wage lines: one per Work × Size × Rate (pcs = received pcs for received rows, issued pcs for pending rows — the same basis as `wage`) */
  wageRows: { work: string; size: string; rate: number; pcs: number; amt: number }[];
  sizes: Record<string, number>;
  fabrics: { item: string; design: string; color: string; meters: number }[]; fit: string; material: string; price: number; mrp: number; created: string;
  stdSizes: number | null; rateKnown: boolean; fabRate: number; fabCost: number; wage: number; sheet: CostSheet | undefined; dInfo: DesignInfo | undefined;
}

/** Cutting-stage only: fabric used, End Bit (valued at half rate) and gain/loss against the Cost Sheet standard */
function calc(r: Row) {
  const cutN = r.cut ?? 0;
  const netM = Math.max(0, r.fabricM - r.endBit);
  const endPct = r.fabricM > 0 ? r.endBit / r.fabricM * 100 : 0;
  const perPc = cutN > 0 ? r.fabricM / cutN : 0;
  const netPerPc = cutN > 0 ? netM / cutN : 0;
  const stdFromSizes = r.stdSizes;
  const planned = stdFromSizes !== null && cutN > 0 ? stdFromSizes / cutN : num(r.sheet?.consumption);
  const endValue = r2(r.endBit * r.fabRate / 2); // End Bit = half the fabric rate
  const issuedCost = r.fabCost;
  const actualCost = r2(issuedCost - endValue); // cloth cost of the garments actually cut
  const stdM = stdFromSizes !== null ? stdFromSizes : planned > 0 ? r3(planned * cutN) : null;
  const stdCost = stdM === null ? null : r2(stdM * r.fabRate);
  const result = stdCost === null || !r.rateKnown ? null : r2(stdCost - actualCost); // + = profit (less cloth used), - = loss
  const resPc = result !== null && cutN > 0 ? result / cutN : null;
  const resPct = result !== null && stdCost ? result / stdCost * 100 : null;
  const extraM = stdM === null ? null : r3(netM - stdM); // + = more cloth than standard
  const warns: string[] = [];
  if (!r.rateKnown) warns.push('Fabric rate தெரியவில்லை (Job Work) – கீழே "Rate / Standard போடு" மூலம் போடவும்');
  if (planned <= 0) warns.push('Standard M / Garment இல்லை – கீழே "Rate / Standard போடு" மூலம் போடவும்');
  return { cutN, netM, endPct, perPc, netPerPc, planned, endValue, issuedCost, actualCost, stdM, stdCost, result, resPc, resPct, extraM, warns };
}
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

const asArr = (v: any): any[] => { if (Array.isArray(v)) return v; try { const p = JSON.parse(String(v || '[]')); return Array.isArray(p) ? p : []; } catch { return []; } };

export default function BatchReport() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<{ cut: any[]; wip: any[]; tl: any[]; ready: any[]; tr: any[]; ex: any[]; tx: TailorStore | null; names: Record<string, string>; slips: PackingSlip[]; stock: any[]; sheets: Record<string, CostSheet>; dm: Record<string, DesignInfo> } | null>(null);
  const [q, setQ] = useState('');
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [open, setOpen] = useState('');
  const [edRate, setEdRate] = useState('');
  const [edStd, setEdStd] = useState('');
  const [edBusy, setEdBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const safe = <T,>(p: Promise<T>, d: T) => p.catch(() => d);
      const [cut, wip, tl, ready, tr, ex, tx, names, slips, stock, sheets, dm] = await Promise.all([
        fetchAll('pommys_cutting_batches', '*', undefined, 'batch_code'),
        fetchAll('pommys_production_wip', '*'),
        safe(fetchAll('pommys_tailor_ledger', '*'), [] as any[]),
        fetchAll('pommys_ready_stock', '*'),
        fetchAll('pommys_showroom_transfers', '*'),
        safe(fetchAll('pommys_exceptions_stock', '*'), [] as any[]),
        safe(loadTailorX(), null as TailorStore | null),
        safe(loadBatchNames(), {} as Record<string, string>),
        safe(loadSlips(), [] as PackingSlip[]),
        safe(fetchAll('pommys_fabric_stock', 'id,rate_per_meter'), [] as any[]),
        safe(loadCostSheets(), {} as Record<string, CostSheet>),
        safe(loadDesignMaster(), {} as Record<string, DesignInfo>)
      ]);
      setData({ cut, wip, tl, ready, tr, ex, tx, names, slips, stock, sheets, dm });
    } catch (e: any) { setError('Batch Report load தோல்வி: ' + errMsg(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const rows: Row[] = useMemo(() => {
    if (!data) return [];
    const { cut, wip, tl, ready, tr, ex, tx, names, slips, stock, sheets, dm } = data;
    const rateOfStock = new Map<string, number>(stock.map((x: any) => [String(x.id), num(x.rate_per_meter)]));
    const lookup = designLookup(dm);
    const codes = new Set<string>();
    cut.forEach(c => codes.add(baseBatchCode(c.batch_code)));
    const map = new Map<string, Row>();
    const get = (code: string): Row | null => {
      const b = baseBatchCode(code); if (!b || !codes.has(b)) return null;
      let r = map.get(b);
      if (!r) {
        const c = cut.find(x => baseBatchCode(x.batch_code) === b);
        const fabrics = asArr(c?.selected_fabrics_json);
        r = { code: b, name: nameFor(names, b), model: String(c?.product_model || '-'), cut: num(c?.total_pieces), hasCut: true, fabricM: r3(fabrics.reduce((a, f) => a + num(f.issueMeters), 0)), endBit: num(c?.end_bit_meters),
          stages: {}, inProd: 0, godown: 0, toShow: 0, billed: 0, soldBack: 0, damage: 0, tIssued: {}, tMain: 0, tExtra: 0, tRec: 0, tPend: 0, yetToIssue: null, diff: null, tailorRows: [], transfers: [], wageRows: [], sizes: {},
          fabrics: fabrics.map((f: any) => ({ item: String(f.item_name || '-'), design: String(f.design_no || '-'), color: String(f.color || '-'), meters: num(f.issueMeters) })),
          fit: String(fabrics[0]?.fit || ''), material: String(fabrics[0]?.material || ''), price: num(fabrics[0]?.price), mrp: num(fabrics[0]?.mrp), created: String(c?.created_at || '').slice(0, 10),
          stdSizes: null, rateKnown: false, fabRate: 0, fabCost: 0, wage: 0, sheet: sheetFor(sheets, String(c?.product_model || '')), dInfo: undefined };
        const sheetRate = num(r.sheet?.clothRate);
        let cost = 0, known = true;
        fabrics.forEach((f: any) => { const m = num(f.issueMeters); let rt = num(f.rate) || rateOfStock.get(String(f.stockId)) || 0; if (!(rt > 0)) rt = sheetRate; if (!(rt > 0) && m > 0) known = false; cost += m * rt; });
        r.fabCost = r2(cost); r.rateKnown = known && r.fabricM > 0; r.fabRate = r.fabricM > 0 ? r3(cost / r.fabricM) : 0;
        r.dInfo = lookup(r.model, String(fabrics[0]?.design_no || '-')) || lookup(r.model, '-');
        if (!(r.price > 0)) { const rt = rateFor(r.dInfo, ''); r.price = rt.price; if (!(r.mrp > 0)) r.mrp = rt.mrp; }
        // size_pieces_json is an array of { size, pieces }
        asArr(c?.size_pieces_json).forEach(sz => { const k = String(sz.size || '-'); r!.sizes[k] = (r!.sizes[k] || 0) + num(sz.pieces); });
        { // Standard M/Pc entered per size at Cutting (falls back to the Cost Sheet value)
          const szs = asArr(c?.size_pieces_json); const sheetC = num(r.sheet?.consumption); let tot = 0, miss = szs.length === 0;
          szs.forEach(sz => { const cs = num(sz.consumption) || (r.sheet ? consFor(r.sheet, String(sz.size || '')) : sheetC); if (!(cs > 0)) miss = true; tot += num(sz.pieces) * cs; });
          r.stdSizes = miss ? null : r3(tot);
        }
        map.set(b, r);
      }
      return r;
    };
    cut.forEach(c => get(c.batch_code));
    wip.filter(w => w.current_status !== 'Ready Stock').forEach(w => { const r = get(w.batch_code); if (!r) return; const p = num(w.total_pieces); r.inProd += p; r.stages[w.current_status] = (r.stages[w.current_status] || 0) + p; });
    (slips || []).filter(sp => sp.kind === 'Bill' || sp.kind === 'Return').forEach(sp => sp.lines.forEach(l => { const r = get(l.batch); if (r) r.billed += sp.kind === 'Return' ? -num(l.qty) : num(l.qty); }));
    ready.forEach(x => { const r = get(x.batch_code); if (r) r.godown += num(x.ready_pieces); });
    tr.forEach(t => { const r = get(t.batch_code); if (!r) return; const p = num(t.transferred_pieces); if (p > 0) { r.toShow += p; r.transfers.push({ date: String(t.transfer_date || '').slice(0, 10), shop: String(t.showroom_name || '-'), qty: p }); } else if (p < 0) r.soldBack += -p; });
    ex.filter(e => e.stock_type === 'DAMAGE' && String(e.unit || 'Pcs') !== 'Mtr').forEach(e => { const r = get(String(e.ref_code || '')); if (r) r.damage += num(e.qty); });
    tl.forEach(e => {
      const r = get(e.batch_code); if (!r) return;
      const x = tx?.rows[String(e.id)]; const w = x?.work || 'Full';
      const issued = num(e.pieces), rec = e.status === 'Received' ? recPcsOf(e, x) : 0;
      r.tIssued[w] = (r.tIssued[w] || 0) + issued;
      if (BASE_WORKS.includes(w)) r.tMain += issued; else r.tExtra += issued;
      if (BASE_WORKS.includes(w)) { r.tRec += rec; if (e.status !== 'Received') r.tPend += issued; }
      const basis = e.status === 'Received' ? rec : issued, rate = num(e.rate_per_pc);
      r.wage = r2(r.wage + basis * rate);
      { // split the same wage over sizes: received rows use the received sizes, pending rows the issued sizes; if the size split does not add up to the pieces, the whole line goes under "Size இல்லை" so the totals always agree
        const sm = (e.status === 'Received' ? (x?.recSizes && Object.keys(x.recSizes).length ? x.recSizes : x?.sizes) : x?.sizes) || {};
        const ent = Object.entries(sm).map(([k, q]) => [k, num(q)] as [string, number]).filter(([, q]) => q > 0);
        const ok = ent.length > 0 && Math.abs(ent.reduce((a, [, q]) => a + q, 0) - basis) < 0.001;
        (ok ? ent : [['Size இல்லை', basis] as [string, number]]).forEach(([k, q]) => {
          if (!(q > 0)) return;
          const ex = r.wageRows.find(y => y.work === w && y.size === k && y.rate === rate);
          if (ex) { ex.pcs += q; ex.amt = r2(ex.amt + q * rate); } else r.wageRows.push({ work: w, size: k, rate, pcs: q, amt: r2(q * rate) });
        });
      }
      r.tailorRows.push({ date: dateOf(e, x), tailor: String(e.tailor_name), work: w, issued, rec, status: String(e.status) });
    });
    map.forEach(r => {
      const full = r.tIssued['Full'] || 0, f1 = r.tIssued['1st Work'] || 0, f2 = r.tIssued['2nd Work'] || 0;
      r.yetToIssue = r.cut === null ? null : Math.max(0, r.cut - full - Math.min(f1, f2));
      r.diff = r.cut === null ? null : r3(r.cut - (r.inProd + r.godown + r.toShow + r.billed + r.damage));
      r.tailorRows.sort((a, b) => a.date.localeCompare(b.date));
      r.transfers.sort((a, b) => a.date.localeCompare(b.date));
    });
    return Array.from(map.values()).sort((a, b) => b.code.localeCompare(a.code));
  }, [data]);

  const t = q.trim().toLowerCase();
  const shown = rows.filter(r => (!t || `${r.code} ${r.name} ${r.model}`.toLowerCase().includes(t)) && (!onlyDiff || (r.diff !== null && Math.abs(r.diff) > 0.001)));
  const sum = (f: (r: Row) => number) => shown.reduce((a, r) => a + f(r), 0);
  const diffCount = rows.filter(r => r.diff !== null && Math.abs(r.diff) > 0.001).length;
  const cur = rows.find(r => r.code === open);
  /** writes the fabric rate and the standard M/Pc into the cutting batch itself (no table change) */
  const saveRateStd = async (code: string) => {
    const rate = num(edRate), std = num(edStd);
    if (!(rate > 0) && !(std > 0)) return notify('Rate அல்லது Standard M / Garment ஒன்றையாவது போடவும்.', 'err');
    setEdBusy(true);
    try {
      const c = data?.cut.find(x => baseBatchCode(x.batch_code) === code);
      if (!c) throw new Error('Cutting batch கிடைக்கவில்லை.');
      const fabs = asArr(c.selected_fabrics_json).map((f: any) => (rate > 0 ? { ...f, rate } : f));
      const szs = asArr(c.size_pieces_json).map((z: any) => (std > 0 ? { ...z, consumption: std } : z));
      const { error: e } = await supabase.from('pommys_cutting_batches').update({ selected_fabrics_json: fabs, size_pieces_json: szs }).eq('batch_code', c.batch_code);
      if (e) throw e;
      logAction(`Cutting ${code}: Fabric Rate ₹${rate || '-'} / Standard ${std || '-'} M per Pc`);
      notify('சேமிக்கப்பட்டது.', 'ok'); setEdRate(''); setEdStd(''); await load();
    } catch (e: any) { notify('சேமிக்க முடியவில்லை: ' + errMsg(e), 'err'); } finally { setEdBusy(false); }
  };

  const doc = {
    title: 'Cutting Batch-wise Report', subtitle: 'Cut → Tailor → Production → Godown → Showroom',
    headers: ['Batch', 'Local Name', 'Model', 'Cut Pcs', 'Fabric M', 'Tailor Issued', 'Received', 'Pending', 'Issue ஆகவில்லை', 'Production', 'Godown', 'Showroom', 'Damage', 'வித்தியாசம்'],
    rows: shown.map(r => [r.code, r.name || '-', r.model, pcs(r.cut ?? 0), r3(r.fabricM), pcs(r.tMain), pcs(r.tRec), pcs(r.tPend), pcs(r.yetToIssue ?? 0), pcs(r.inProd), pcs(r.godown), pcs(r.toShow), pcs(r.damage), r.diff === null ? '-' : pcs(r.diff)]),
    footer: [`${shown.length} Batch • Cut ${pcs(sum(r => r.cut ?? 0))} • Production ${pcs(sum(r => r.inProd))} • Godown ${pcs(sum(r => r.godown))} • Showroom ${pcs(sum(r => r.toShow))} • Damage ${pcs(sum(r => r.damage))}`]
  };

  if (loading) return <Loading />;
  if (error) return <ErrorBanner message={error} onRetry={load} />;
  const th = (h: string) => <th key={h} style={styles.thSub}>{h}</th>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        <StatCard label="Cutting Batches" value={shown.length} color="#2563eb" sub={`Cut ${pcs(sum(r => r.cut ?? 0))} Pcs`} />
        <StatCard label="Tailor-ல் Pending" value={pcs(sum(r => r.tPend))} color="#d97706" sub="Pcs (கையில்)" />
        <StatCard label="Godown Ready" value={pcs(sum(r => r.godown))} color="#059669" sub="Pcs" />
        <StatCard label="Showroom-க்கு" value={pcs(sum(r => r.toShow))} color="#7c3aed" sub="Pcs Transfer" />
        <StatCard label="வித்தியாசம் உள்ள Batch" value={diffCount} color={diffCount ? '#dc2626' : '#059669'} sub={diffCount ? 'சரிபார்க்கவும்' : 'எல்லாம் சரி'} />
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}>
          <div><label style={styles.label}>தேடு (Batch / Local Name / Model)</label><input aria-label="Batch Report Search" value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, minWidth: 230 }} placeholder="Batch / Local Name" /></div>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, paddingBottom: 8, cursor: 'pointer' }}>
            <input type="checkbox" aria-label="Only batches with difference" checked={onlyDiff} onChange={e => setOnlyDiff(e.target.checked)} /> வித்தியாசம் உள்ளவை மட்டும்
          </label>
        </div>
        <ShareBar compact doc={doc} />
      </div>
      <div style={{ fontSize: 12, color: '#64748b' }}>வித்தியாசம் = Cut − (Production + Godown + Showroom-க்கு Transfer + நேரடி Bill + Damage). 0 என்றால் எல்லா Pcs-உம் கணக்கில் உள்ளன. Batch வரியை Click செய்தால் அதன் முழு விவரம் (Tailor, Size, Showroom) தெரியும். (-P Child Batch-கள் Parent-உடன் சேரும்.)</div>

      <TableWrap minWidth={1180}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{['Batch', 'Model', 'Cut Pcs', 'Fabric (M)', 'Tailor Issued', 'Received', 'Pending', 'Issue ஆகவில்லை', 'Production', 'Godown', 'Showroom', 'Damage', 'வித்தியாசம்', ''].map(th)}</tr></thead>
        <tbody>
          {shown.length === 0 ? <EmptyRow cols={14} text="Cutting Batch எதுவும் இல்லை." /> : shown.slice(0, 400).map(r => {
            const bad = r.diff !== null && Math.abs(r.diff) > 0.001;
            return (
              <tr key={r.code} onClick={() => setOpen(open === r.code ? '' : r.code)} style={{ borderBottom: '1px solid #e2e8f0', cursor: 'pointer', background: open === r.code ? '#eff6ff' : bad ? '#fff7ed' : undefined }}>
                <td style={styles.td}><b>{r.code}</b>{r.name && <div style={{ fontSize: 11, color: '#6d28d9', fontWeight: 'bold' }}>{r.name}</div>}</td>
                <td style={styles.td}>{r.model}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{pcs(r.cut ?? 0)}</td><td style={styles.td}>{r3(r.fabricM)}</td>
                <td style={styles.td}>{pcs(r.tMain)}{r.tExtra > 0 && <div style={{ fontSize: 11, color: '#7c3aed' }}>+{pcs(r.tExtra)} Sample/Damage</div>}</td>
                <td style={styles.td}>{pcs(r.tRec)}</td><td style={{ ...styles.td, color: r.tPend ? '#b45309' : undefined }}>{pcs(r.tPend)}</td>
                <td style={styles.td}>{pcs(r.yetToIssue ?? 0)}</td>
                <td style={styles.td}>{pcs(r.inProd)}{Object.keys(r.stages).length > 0 && <div style={{ fontSize: 11, color: '#64748b' }}>{Object.entries(r.stages).map(([k, v]) => `${k} ${pcs(v)}`).join(', ')}</div>}</td>
                <td style={styles.td}>{pcs(r.godown)}</td><td style={styles.td}>{pcs(r.toShow)}{r.billed > 0 && <div style={{ fontSize: 11, color: '#0369a1' }}>+{pcs(r.billed)} Bill</div>}</td><td style={{ ...styles.td, color: r.damage ? '#dc2626' : undefined }}>{pcs(r.damage)}</td>
                <td style={{ ...styles.td, fontWeight: 'bold', color: bad ? '#dc2626' : '#059669' }}>{r.diff === null ? '-' : bad ? `⚠️ ${pcs(r.diff)}` : '✅ 0'}</td>
                <td style={styles.td}>{open === r.code ? '▲' : '▼'}</td>
              </tr>
            );
          })}
          {shown.length > 0 && (
            <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}>
              <td style={styles.td} colSpan={2}>மொத்தம்</td><td style={styles.td}>{pcs(sum(r => r.cut ?? 0))}</td><td style={styles.td}>{r3(sum(r => r.fabricM))}</td>
              <td style={styles.td}>{pcs(sum(r => r.tMain))}</td><td style={styles.td}>{pcs(sum(r => r.tRec))}</td><td style={styles.td}>{pcs(sum(r => r.tPend))}</td><td style={styles.td}>{pcs(sum(r => r.yetToIssue ?? 0))}</td>
              <td style={styles.td}>{pcs(sum(r => r.inProd))}</td><td style={styles.td}>{pcs(sum(r => r.godown))}</td><td style={styles.td}>{pcs(sum(r => r.toShow))}</td><td style={styles.td}>{pcs(sum(r => r.damage))}</td><td style={styles.td} colSpan={2} />
            </tr>
          )}
        </tbody>
      </TableWrap>
      {shown.length > 400 && <div style={{ fontSize: 12, color: '#b45309', marginTop: 4 }}>⚠️ Batch பட்டியல் — முதல் 400 மட்டும் காட்டப்படுகின்றன. மற்றவற்றைக் காண தேடல் / Filter பயன்படுத்தவும்.</div>}
      {shown.length > 400 && <div style={{ fontSize: 12, color: '#64748b' }}>முதல் 400 Batch மட்டும் — தேடுங்கள் அல்லது Print / PDF / Excel-ல் முழுவதும் பெறுங்கள்.</div>}

      {cur && (() => {
        const bad = cur.diff !== null && Math.abs(cur.diff) > 0.001;
        const cutN = cur.cut ?? 0;
        const pl = calc(cur);
        const sizeRows = Object.entries(cur.sizes).sort((a, b) => sortSizes(a[0], b[0]));
        const tIs = cur.tMain + cur.tExtra;
        const tilesCfg: [string, string, string, string][] = [
          ['Cut Pcs', pcs(cutN), '#2563eb', cur.fabricM > 0 && cutN > 0 ? `${r3(cur.fabricM / cutN)} M / Pc` : ''],
          ['Fabric', `${r3(cur.fabricM)} M`, '#0f766e', cur.endBit > 0 ? `End Bit ${r3(cur.endBit)} M` : ''],
          ['Tailor-க்கு Issue', pcs(cur.tMain), '#d97706', cur.yetToIssue ? `${pcs(cur.yetToIssue)} இன்னும் Issue ஆகவில்லை` : 'எல்லாம் Issue'],
          ['Tailor Received', pcs(cur.tRec), '#16a34a', cur.tPend ? `${pcs(cur.tPend)} Tailor கையில்` : 'Pending இல்லை'],
          ['Production', pcs(cur.inProd), '#7c3aed', Object.entries(cur.stages).map(([k, v]) => `${k} ${pcs(v)}`).join(', ')],
          ['Godown Ready', pcs(cur.godown), '#059669', ''],
          ['Showroom-க்கு', pcs(cur.toShow), '#0369a1', cur.billed > 0 ? `+${pcs(cur.billed)} நேரடி Bill` : ''],
          ['Damage', pcs(cur.damage), cur.damage ? '#dc2626' : '#64748b', ''],
          ['வித்தியாசம்', cur.diff === null ? '-' : bad ? `⚠️ ${pcs(cur.diff)}` : '✅ 0', bad ? '#dc2626' : '#059669', bad ? 'சரிபார்க்கவும்' : 'எல்லா Pcs-உம் கணக்கில்']
        ];
        // one document for Print / PDF / WhatsApp / Excel
        const sec = (name: string): (string | number)[] => [`■ ${name}`, '', '', ''];
        const detailDoc = {
          title: `Batch Report — ${cur.code}${cur.name ? ` (${cur.name})` : ''}`,
          subtitle: `${cur.model}${cur.created ? ' • Cut: ' + fmtDate(cur.created) : ''}`,
          headers: ['விவரம்', 'தகவல்', 'Pcs / M', 'குறிப்பு'],
          rows: [
            sec('சுருக்கம்'),
            ['Cut', cur.model, pcs(cutN), cur.fabricM > 0 && cutN > 0 ? `${r3(cur.fabricM / cutN)} M / Pc` : ''],
            ['Production', Object.entries(cur.stages).map(([k, v]) => `${k} ${pcs(v)}`).join(', ') || '-', pcs(cur.inProd), ''],
            ['Godown Ready', '', pcs(cur.godown), ''], ['Showroom-க்கு', '', pcs(cur.toShow), ''],
            ...(cur.billed > 0 ? [['நேரடி Bill', '', pcs(cur.billed), '']] : []), ['Damage', '', pcs(cur.damage), ''],
            ['வித்தியாசம்', '', cur.diff === null ? '-' : pcs(cur.diff), bad ? '⚠️ சரிபார்க்கவும்' : '✅ சரி'],
            sec('Cutting — துணி பயன்பாடு & லாபம்/நஷ்டம்'),
            ['Fabric எடுத்தது', `Rate ₹${r3(cur.fabRate)} / M`, `${r3(cur.fabricM)} M`, inr(pl.issuedCost)],
            ['End Bit (மீதம்)', `${pl.endPct.toFixed(1)}%  × ½ Rate`, `${r3(cur.endBit)} M`, `−${inr(pl.endValue)}`],
            ['உண்மையாகப் பயன்பட்டது', `${r3(pl.netPerPc)} M / Pc`, `${r3(pl.netM)} M`, inr(pl.actualCost)],
            ['Standard', pl.planned > 0 ? `${r3(pl.planned)} M / Pc` : '-', pl.stdM === null ? '-' : `${r3(pl.stdM)} M`, pl.stdCost === null ? '' : inr(pl.stdCost)],
            [pl.result === null ? 'லாபம் / நஷ்டம்' : pl.result >= 0 ? '✅ லாபம்' : '⚠️ நஷ்டம்', pl.extraM === null ? '' : pl.extraM > 0 ? `${r3(pl.extraM)} M கூடுதல்` : `${r3(-pl.extraM)} M குறைவு`, pl.result === null ? 'கணக்கிட இயலவில்லை' : inr(Math.abs(pl.result)), pl.resPct === null ? '' : `${pl.resPct.toFixed(1)}%`],
            ...pl.warns.map(w => ['⚠️ ' + w, '', '', '']),
            sec('Fabric'),
            ...cur.fabrics.map(f => [f.item, `${f.design} • ${f.color}`, `${r3(f.meters)} M`, '']),
            ...(cur.endBit > 0 ? [['End Bit', '', `${r3(cur.endBit)} M`, '']] : []),
            ...(sizeRows.length ? [sec('Size வாரி Cut'), ...sizeRows.map(([k, v]) => [k, '', pcs(v), cutN ? `${Math.round(v / cutN * 100)}%` : ''])] : []),
            sec('Tailor பதிவுகள்'),
            ...(cur.tailorRows.length ? cur.tailorRows.map(e => [e.tailor, `${e.work} • ${fmtDate(e.date) || '-'}`, `${pcs(e.issued)} / ${pcs(e.rec)}`, e.status === 'Received' ? 'Received' : 'Pending']) : [['Tailor-க்கு இன்னும் கொடுக்கவில்லை', '', '', '']]),
            sec('Tailor சம்பளம் — Work வாரி'),
            ...(cur.wageRows.length ? Array.from(new Set(cur.wageRows.map(y => y.work))).map(wk => { const a = cur.wageRows.filter(y => y.work === wk); return [wk, '', pcs(a.reduce((t, y) => t + y.pcs, 0)), '₹ ' + r2(a.reduce((t, y) => t + y.amt, 0)).toFixed(2)]; }) : [['-', '', '', '']]),
            sec('Tailor சம்பளம் — Size வாரி'),
            ...(cur.wageRows.length ? cur.wageRows.map(y => [y.size, y.work, `${pcs(y.pcs)} × ₹${y.rate}`, '₹ ' + y.amt.toFixed(2)]) : [['-', '', '', '']]),
            sec('Showroom Transfer'),
            ...(cur.transfers.length ? cur.transfers.map(e => [e.shop, fmtDate(e.date) || '-', pcs(e.qty), '']) : [['இன்னும் அனுப்பவில்லை', '', '', '']])
          ] as (string | number)[][],
          footer: [`Issued ${pcs(tIs)} • Received ${pcs(cur.tRec)} • Godown ${pcs(cur.godown)} • Showroom ${pcs(cur.toShow)}`]
        };
        const stageBar = (label: string, v: number, color: string) => (
          <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginBottom: 4 }}>
            <div style={{ width: 92, color: '#475569' }}>{label}</div>
            <div style={{ flex: 1, background: '#e2e8f0', borderRadius: 6, height: 12, overflow: 'hidden' }}><div style={{ width: `${cutN > 0 ? Math.min(100, Math.max(0, v / cutN * 100)) : 0}%`, background: color, height: '100%' }} /></div>
            <div style={{ width: 52, textAlign: 'right', fontWeight: 700 }}>{pcs(v)}</div>
          </div>
        );
        const totRow = (cells: (string | number)[]) => <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}>{cells.map((c, i) => <td key={i} style={styles.td}>{c}</td>)}</tr>;
        return (
          <div style={{ ...styles.card, borderTop: '4px solid #2563eb', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <div>
                <h3 style={{ margin: 0 }}>🔎 {cur.code}{cur.name ? <span style={{ color: '#6d28d9' }}> — {cur.name}</span> : null}</h3>
                <div style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>{cur.model}{cur.material ? ` • ${cur.material}` : ''}{cur.fit ? ` • ${cur.fit}` : ''}{cur.created ? ` • Cut: ${fmtDate(cur.created)}` : ''}{cur.price > 0 ? ` • Rate ₹${cur.price}${cur.mrp > 0 ? ` / MRP ₹${cur.mrp}` : ''}` : ''}</div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <ShareBar compact doc={detailDoc} onClose={() => setOpen('')} />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
              {tilesCfg.map(([l, v, c, sub]) => (
                <div key={l} style={{ border: '1px solid #e2e8f0', borderTop: `3px solid ${c}`, borderRadius: 8, padding: '8px 10px', background: 'white' }}>
                  <div style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>{l}</div>
                  <div style={{ fontSize: 20, fontWeight: 800, color: c }}>{v}</div>
                  {sub && <div style={{ fontSize: 11, color: '#64748b' }}>{sub}</div>}
                </div>
              ))}
            </div>

            <div style={{ border: '1px solid #e2e8f0', borderTop: `4px solid ${pl.result === null ? '#64748b' : pl.result >= 0 ? '#059669' : '#dc2626'}`, borderRadius: 8, padding: 12, background: pl.result === null ? '#f8fafc' : pl.result >= 0 ? '#f0fdf4' : '#fef2f2' }}>
              <b style={{ fontSize: 14 }}>✂️ Cutting-ல் துணி — லாபம் / நஷ்டம்</b>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', margin: '6px 0 10px' }}>
                <span style={{ fontSize: 26, fontWeight: 800, color: pl.result === null ? '#64748b' : pl.result >= 0 ? '#059669' : '#dc2626' }}>{pl.result === null ? 'கணக்கிட இயலவில்லை' : `${pl.result >= 0 ? '✅ லாபம்' : '⚠️ நஷ்டம்'} ${inr(Math.abs(pl.result))}`}</span>
                {pl.resPct !== null && <span style={{ fontWeight: 700 }}>{pl.resPct >= 0 ? '+' : ''}{pl.resPct.toFixed(1)}%{pl.resPc !== null ? ` • ${inr(Math.abs(pl.resPc))} / Pc` : ''}{pl.extraM !== null ? ` • ${pl.extraM > 0 ? `${r3(pl.extraM)} M கூடுதல்` : `${r3(-pl.extraM)} M குறைவு`}` : ''}</span>}
              </div>
              <TableWrap minWidth={460}>
                <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['விவரம்', 'Meters', 'M / Garment', '₹'].map(th)}</tr></thead>
                <tbody>
                  {[
                    [`Fabric எடுத்தது (Rate ₹${r3(cur.fabRate)} / M)`, `${r3(cur.fabricM)} M`, pl.perPc ? `${r3(pl.perPc)}` : '-', inr(pl.issuedCost)],
                    [`End Bit — ${pl.endPct.toFixed(1)}% (½ Rate மதிப்பு கழிவு)`, `${r3(cur.endBit)} M`, '', `− ${inr(pl.endValue)}`],
                    ['உண்மையாகப் பயன்பட்ட துணி', `${r3(pl.netM)} M`, pl.cutN ? `${r3(pl.netPerPc)}` : '-', inr(pl.actualCost)],
                    [`Standard (Cost Sheet × ${pcs(pl.cutN)} Pcs)`, pl.stdM === null ? '-' : `${r3(pl.stdM)} M`, pl.planned > 0 ? `${r3(pl.planned)}` : '-', pl.stdCost === null ? '-' : inr(pl.stdCost)]
                  ].map(([k, m, g, v]) => <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{k}</td><td style={styles.td}>{m}</td><td style={styles.td}>{g}</td><td style={{ ...styles.td, fontWeight: 700 }}>{v}</td></tr>)}
                </tbody>
              </TableWrap>
              <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', padding: 8, background: 'white', border: '1px dashed #cbd5e1', borderRadius: 8 }}>
                <div><label style={styles.label}>Fabric Rate ₹ / Meter</label><input type="number" min="0" step="any" aria-label="Fabric rate per meter" value={edRate} onChange={e => setEdRate(e.target.value)} placeholder={cur.fabRate ? String(cur.fabRate) : 'Rate'} style={{ ...styles.input, width: 130 }} /></div>
                <div><label style={styles.label}>Standard M / Garment</label><input type="number" min="0" step="any" aria-label="Standard meters per garment" value={edStd} onChange={e => setEdStd(e.target.value)} placeholder={pl.planned ? String(r3(pl.planned)) : 'M / Pc'} style={{ ...styles.input, width: 150 }} /></div>
                <button type="button" disabled={edBusy} onClick={() => saveRateStd(cur.code)} style={styles.primaryBtn}>{edBusy ? '...' : '💾 Rate / Standard போடு'}</button>
              </div>
              {pl.warns.length > 0 && <div style={{ marginTop: 8, fontSize: 12, color: '#b45309' }}>{pl.warns.map(w => <div key={w}>⚠️ {w}</div>)}</div>}
              <div style={{ marginTop: 6, fontSize: 11, color: '#64748b' }}>கணக்கு: லாபம்/நஷ்டம் = Standard Cost − (Fabric Cost − End Bit ½ Rate மதிப்பு). Standard = Cost Sheet-ல் உள்ள M / Garment × Cut Pcs. Tailor / Sales கணக்கு இதில் இல்லை — Cutting மட்டும்.</div>
            </div>

            <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 10 }}>
              <b style={{ fontSize: 13 }}>📊 Cut-லிருந்து எங்கே போனது</b>
              <div style={{ marginTop: 6 }}>
                {stageBar('Tailor Issue', cur.tMain, '#d97706')}{stageBar('Tailor Received', cur.tRec, '#16a34a')}{stageBar('Production', cur.inProd, '#7c3aed')}
                {stageBar('Godown', cur.godown, '#059669')}{stageBar('Showroom', cur.toShow, '#0369a1')}{cur.billed > 0 && stageBar('நேரடி Bill', cur.billed, '#0ea5e9')}{stageBar('Damage', cur.damage, '#dc2626')}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14 }}>
              <div>
                <b style={{ fontSize: 13 }}>🧵 Fabric விவரம்</b>
                <TableWrap minWidth={340}>
                  <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Fabric', 'Design', 'Color', 'Meters'].map(th)}</tr></thead>
                  <tbody>
                    {cur.fabrics.length === 0 ? <EmptyRow cols={4} text="Fabric விவரம் இல்லை." /> : cur.fabrics.map((f, i) => (
                      <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{f.item}</b></td><td style={styles.td}>{f.design}</td><td style={styles.td}>{f.color}</td><td style={styles.td}>{r3(f.meters)}</td></tr>
                    ))}
                    {cur.fabrics.length > 0 && totRow(['மொத்தம்', '', '', r3(cur.fabricM)])}
                  </tbody>
                </TableWrap>
              </div>
              <div>
                <b style={{ fontSize: 13 }}>📏 Size வாரி Cut</b>
                <TableWrap minWidth={300}>
                  <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Size', 'Pcs', '%'].map(th)}</tr></thead>
                  <tbody>
                    {sizeRows.length === 0 ? <EmptyRow cols={3} text="Size விவரம் இல்லை." /> : sizeRows.map(([k, v]) => (
                      <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{k}</b></td><td style={styles.td}>{pcs(v)}</td><td style={styles.td}>{cutN ? `${Math.round(v / cutN * 100)}%` : '-'}</td></tr>
                    ))}
                    {sizeRows.length > 0 && totRow(['மொத்தம்', pcs(sizeRows.reduce((a, [, v]) => a + v, 0)), ''])}
                  </tbody>
                </TableWrap>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14 }}>
              <div>
                <b style={{ fontSize: 13 }}>🧵 Tailor பதிவுகள்</b>
                <TableWrap minWidth={420}>
                  <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['தேதி', 'Tailor', 'Work', 'Issued', 'Received', 'Status'].map(th)}</tr></thead>
                  <tbody>
                    {cur.tailorRows.length === 0 ? <EmptyRow cols={6} text="Tailor-க்கு இன்னும் கொடுக்கவில்லை." /> : cur.tailorRows.map((e, i) => (
                      <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{fmtDate(e.date) || '-'}</td><td style={styles.td}><b>{e.tailor}</b></td><td style={styles.td}>{e.work}</td><td style={styles.td}>{pcs(e.issued)}</td><td style={styles.td}>{e.status === 'Received' ? pcs(e.rec) : '-'}</td><td style={{ ...styles.td, color: e.status === 'Received' ? '#16a34a' : '#b45309', fontWeight: 600 }}>{e.status === 'Received' ? '✅ Received' : '⏳ Pending'}</td></tr>
                    ))}
                    {cur.tailorRows.length > 0 && totRow(['மொத்தம்', '', '', pcs(tIs), pcs(cur.tRec), ''])}
                  </tbody>
                </TableWrap>
              </div>
              <div>
                <b style={{ fontSize: 13 }}>🏬 Showroom Transfer</b>
                <TableWrap minWidth={320}>
                  <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['தேதி', 'Showroom', 'Pcs'].map(th)}</tr></thead>
                  <tbody>
                    {cur.transfers.length === 0 ? <EmptyRow cols={3} text="Showroom-க்கு இன்னும் அனுப்பவில்லை." /> : cur.transfers.map((e, i) => (
                      <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{fmtDate(e.date) || '-'}</td><td style={styles.td}><b>{e.shop}</b></td><td style={styles.td}>{pcs(e.qty)}</td></tr>
                    ))}
                    {cur.transfers.length > 0 && totRow(['மொத்தம்', '', pcs(cur.toShow)])}
                  </tbody>
                </TableWrap>
              </div>
            </div>
            {(() => {
              const wr = cur.wageRows, sumP = (a: typeof wr) => a.reduce((t, y) => t + y.pcs, 0), sumA = (a: typeof wr) => r2(a.reduce((t, y) => t + y.amt, 0));
              const works = Array.from(new Set(wr.map(y => y.work))).sort((a, b) => { const ia = BASE_WORKS.indexOf(a), ib = BASE_WORKS.indexOf(b); return (ia < 0 ? 9 : ia) - (ib < 0 ? 9 : ib) || a.localeCompare(b); });
              const sizesL = Array.from(new Set(wr.map(y => y.size))).sort((a, b) => (a === 'Size இல்லை' ? 1 : b === 'Size இல்லை' ? -1 : sortSizes(a, b)));
              const byWork = works.map(wk => { const a = wr.filter(y => y.work === wk); return { wk, pcs: sumP(a), amt: sumA(a) }; });
              const tot = sumA(wr), totPcs = sumP(wr), sizeTot = r2(sizesL.reduce((t, sz) => t + sumA(wr.filter(y => y.size === sz)), 0)), same = Math.abs(tot - cur.wage) < 0.01 && Math.abs(sizeTot - tot) < 0.01;
              const inr2 = (n: number) => '₹ ' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
              return (
                <div>
                  <b style={{ fontSize: 13 }}>💰 Tailor சம்பளச் சரிபார்ப்பு</b>
                  {wr.length === 0 ? <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>சம்பளம் கணக்கிட Tailor பதிவு / Rate இல்லை.</div> : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14, marginTop: 6 }}>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 700, color: '#475569', marginBottom: 2 }}>① Work வாரி</div>
                        <TableWrap minWidth={320}>
                          <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Work', 'Pcs', 'சராசரி Rate', 'தொகை'].map(th)}</tr></thead>
                          <tbody>
                            {byWork.map(b => <tr key={b.wk} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{b.wk}</b></td><td style={styles.td}>{pcs(b.pcs)}</td><td style={styles.td}>{b.pcs ? inr2(b.amt / b.pcs) : '-'}</td><td style={styles.td}>{inr2(b.amt)}</td></tr>)}
                            {totRow(['மொத்தம்', pcs(totPcs), '', inr2(tot)])}
                          </tbody>
                        </TableWrap>
                      </div>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 700, color: '#475569', marginBottom: 2 }}>② Size வாரி (Size × Work)</div>
                        <TableWrap minWidth={380}>
                          <thead><tr style={{ background: '#1e293b', color: 'white' }}>{['Size', 'Work', 'Pcs', 'Rate', 'தொகை'].map(th)}</tr></thead>
                          <tbody>
                            {sizesL.map(sz => {
                              const a = wr.filter(y => y.size === sz).sort((x, y) => BASE_WORKS.indexOf(x.work) - BASE_WORKS.indexOf(y.work) || x.work.localeCompare(y.work) || x.rate - y.rate);
                              return (
                                <React.Fragment key={sz}>
                                  {a.map((y, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{i === 0 ? sz : ''}</b></td><td style={styles.td}>{y.work}</td><td style={styles.td}>{pcs(y.pcs)}</td><td style={styles.td}>{inr2(y.rate)}</td><td style={styles.td}>{inr2(y.amt)}</td></tr>)}
                                  <tr style={{ background: '#f8fafc', fontWeight: 600 }}><td style={styles.td} colSpan={2}>{sz} மொத்தம்</td><td style={styles.td}>{pcs(sumP(a))}</td><td style={styles.td}></td><td style={styles.td}>{inr2(sumA(a))}</td></tr>
                                </React.Fragment>
                              );
                            })}
                            {totRow(['மொத்தம்', '', pcs(totPcs), '', inr2(sizeTot)])}
                          </tbody>
                        </TableWrap>
                      </div>
                    </div>
                  )}
                  {wr.length > 0 && <div style={{ fontSize: 12, marginTop: 6, color: same ? '#15803d' : '#b91c1c', fontWeight: 700 }}>{same ? `✅ Work வாரி மொத்தம் = Size வாரி மொத்தம் = ${inr2(tot)}` : `⚠️ மொத்தம் பொருந்தவில்லை: Work ${inr2(tot)} • Size ${inr2(sizeTot)} • Batch சம்பளம் ${inr2(cur.wage)}`}</div>}
                  <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>Received ஆனவை Received Pcs × Rate; இன்னும் வராதவை Issued Pcs × Rate. விரிவு — Tailor Ledger → "Batch" tab.</div>
                </div>
              );
            })()}
          </div>
        );
      })()}
    </div>
  );
}
