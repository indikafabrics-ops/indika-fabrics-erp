import { loadSlips, type PackingSlip } from '../lib/packingSlip';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchAll, errMsg } from '../lib/supabase';
import { baseBatchCode, fmtDate, num, pcs, r2, r3, localDate } from '../lib/helpers';
import { loadBatchNames, nameFor } from '../lib/batchNames';
import { sortSizes } from '../lib/sizeLedger';
import { loadCostSheets, sheetFor, consFor, type CostSheet } from '../lib/costSheets';
import { loadDesignMaster, designLookup, rateFor, type DesignInfo } from '../lib/masterStore';
import { loadTailorX, dateOf, recPcsOf, BASE_WORKS, type TailorStore } from '../lib/tailorX';
import ShareBar from '../components/ShareBar';
import { supabase } from '../lib/supabase';
import { logAction } from '../lib/audit';
import { EmptyRow, ErrorBanner, Loading, StatCard, TableWrap, styles, notify } from '../components/ui';
import { tr } from '../lib/i18n';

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
  wageRows: { work: string; size: string; rate: number; pcs: number; amt: number; recAmt: number; pendAmt: number }[];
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
  if (!r.rateKnown) warns.push(tr('துணி ரேட் தெரியவில்லை (ஜாப் வொர்க்) – கீழே "ரேட் / ஸ்டாண்டர்டு போடு" மூலம் போடவும்', 'Fabric rate unknown (Job Work) – set it below via "Set Rate / Standard"'));
  if (planned <= 0) warns.push(tr('ஸ்டாண்டர்டு மீ / கார்மென்ட் இல்லை – கீழே "ரேட் / ஸ்டாண்டர்டு போடு" மூலம் போடவும்', 'No Standard M / Garment – set it below via "Set Rate / Standard"'));
  return { cutN, netM, endPct, perPc, netPerPc, planned, endValue, issuedCost, actualCost, stdM, stdCost, result, resPc, resPct, extraM, warns };
}
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

const asArr = (v: any): any[] => { if (Array.isArray(v)) return v; try { const p = JSON.parse(String(v || '[]')); return Array.isArray(p) ? p : []; } catch { return []; } };

export default function BatchReport() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<{ cut: any[]; wip: any[]; tl: any[]; ready: any[]; trf: any[]; ex: any[]; tx: TailorStore | null; names: Record<string, string>; slips: PackingSlip[]; stock: any[]; sheets: Record<string, CostSheet>; dm: Record<string, DesignInfo> } | null>(null);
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
      const [cut, wip, tl, ready, trf, ex, tx, names, slips, stock, sheets, dm] = await Promise.all([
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
      setData({ cut, wip, tl, ready, trf, ex, tx, names, slips, stock, sheets, dm });
    } catch (e: any) { setError(tr('பேட்ச் அறிக்கையை ஏற்ற முடியவில்லை: ', 'Could not load Batch Report: ') + errMsg(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const rows: Row[] = useMemo(() => {
    if (!data) return [];
    const { cut, wip, tl, ready, trf, ex, tx, names, slips, stock, sheets, dm } = data;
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
          fit: String(fabrics[0]?.fit || ''), material: String(fabrics[0]?.material || ''), price: num(fabrics[0]?.price), mrp: num(fabrics[0]?.mrp), created: localDate(c?.created_at),
          stdSizes: null, rateKnown: false, fabRate: 0, fabCost: 0, wage: 0, sheet: sheetFor(sheets, String(c?.product_model || '')), dInfo: undefined };
        const sheetRate = num(r.sheet?.clothRate);
        let cost = 0, known = true;
        fabrics.forEach((f: any) => { const m = num(f.issueMeters); let rt = num(f.rate) || rateOfStock.get(String(f.stockId)) || 0; if (!(rt > 0)) rt = sheetRate; if (!(rt > 0) && m > 0) known = false; cost += m * rt; });
        r.fabCost = r2(cost); r.rateKnown = known && r.fabricM > 0; r.fabRate = r.fabricM > 0 ? r3(cost / r.fabricM) : 0;
        r.dInfo = lookup(r.model, String(fabrics[0]?.design_no || '-')) || lookup(r.model, '-');
        // no general / design-wide price is borrowed: the price here is the one entered at Cutting (size-wise rates are in Ready Stock)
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
    trf.forEach(t => { const r = get(t.batch_code); if (!r) return; const p = num(t.transferred_pieces); if (p > 0) { r.toShow += p; r.transfers.push({ date: String(t.transfer_date || '').slice(0, 10), shop: String(t.showroom_name || '-'), qty: p }); } else if (p < 0) r.soldBack += -p; });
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
        (ok ? ent : [[tr('சைஸ் இல்லை', 'No size'), basis] as [string, number]]).forEach(([k, q]) => {
          if (!(q > 0)) return;
          const isRec = e.status === 'Received', add = r2(q * rate);
          const ex = r.wageRows.find(y => y.work === w && y.size === k && y.rate === rate);
          if (ex) { ex.pcs += q; ex.amt = r2(ex.amt + add); if (isRec) ex.recAmt = r2(ex.recAmt + add); else ex.pendAmt = r2(ex.pendAmt + add); }
          else r.wageRows.push({ work: w, size: k, rate, pcs: q, amt: add, recAmt: isRec ? add : 0, pendAmt: isRec ? 0 : add });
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
    if (!(rate > 0) && !(std > 0)) return notify(tr('ரேட் அல்லது ஸ்டாண்டர்டு மீ / கார்மென்ட் ஒன்றையாவது போடவும்.', 'Enter at least one of Rate or Standard M / Garment.'), 'err');
    setEdBusy(true);
    try {
      const c = data?.cut.find(x => baseBatchCode(x.batch_code) === code);
      if (!c) throw new Error(tr('கட்டிங் பேட்ச் கிடைக்கவில்லை.', 'Cutting batch not found.'));
      const fabs = asArr(c.selected_fabrics_json).map((f: any) => (rate > 0 ? { ...f, rate } : f));
      const szs = asArr(c.size_pieces_json).map((z: any) => (std > 0 ? { ...z, consumption: std } : z));
      const { error: e } = await supabase.from('pommys_cutting_batches').update({ selected_fabrics_json: fabs, size_pieces_json: szs }).eq('batch_code', c.batch_code);
      if (e) throw e;
      logAction(`Cutting ${code}: Fabric Rate ₹${rate || '-'} / Standard ${std || '-'} M per Pc`);
      notify(tr('சேமிக்கப்பட்டது.', 'Saved.'), 'ok'); setEdRate(''); setEdStd(''); await load();
    } catch (e: any) { notify(tr('சேமிக்க முடியவில்லை: ', 'Could not save: ') + errMsg(e), 'err'); } finally { setEdBusy(false); }
  };

  const doc = {
    title: tr('கட்டிங் பேட்ச் வாரி அறிக்கை', 'Cutting Batch-wise Report'), subtitle: tr('கட்டிங் → தையல் → புரொடக்ஷன் → கோடவுன் → ஷோரூம்', 'Cut → Tailor → Production → Godown → Showroom'),
    headers: [tr('பேட்ச்', 'Batch'), tr('லோக்கல் பெயர்', 'Local Name'), tr('மாடல்', 'Model'), tr('வெட்டிய பீஸ்', 'Cut Pcs'), tr('துணி மீ', 'Fabric M'), tr('தையல்காரர் இஷ்யூ', 'Tailor Issued'), tr('பெற்றது', 'Received'), tr('நிலுவை', 'Pending'), tr('இஷ்யூ ஆகவில்லை', 'Not issued'), tr('புரொடக்ஷன்', 'Production'), tr('கோடவுன்', 'Godown'), tr('ஷோரூம்', 'Showroom'), tr('டேமேஜ்', 'Damage'), tr('வித்தியாசம்', 'Difference')],
    rows: shown.map(r => [r.code, r.name || '-', r.model, pcs(r.cut ?? 0), r3(r.fabricM), pcs(r.tMain), pcs(r.tRec), pcs(r.tPend), pcs(r.yetToIssue ?? 0), pcs(r.inProd), pcs(r.godown), pcs(r.toShow), pcs(r.damage), r.diff === null ? '-' : pcs(r.diff)]),
    footer: [`${shown.length} Batch • Cut ${pcs(sum(r => r.cut ?? 0))} • Production ${pcs(sum(r => r.inProd))} • Godown ${pcs(sum(r => r.godown))} • Showroom ${pcs(sum(r => r.toShow))} • Damage ${pcs(sum(r => r.damage))}`]
  };

  if (loading) return <Loading />;
  if (error) return <ErrorBanner message={error} onRetry={load} />;
  const th = (h: string) => <th key={h} style={styles.thSub}>{h}</th>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        <StatCard label={tr('கட்டிங் பேட்ச்கள்', 'Cutting Batches')} value={shown.length} color="#2563eb" sub={`Cut ${pcs(sum(r => r.cut ?? 0))} Pcs`} />
        <StatCard label={tr('தையல்காரரிடம் நிலுவை', 'Pending with tailor')} value={pcs(sum(r => r.tPend))} color="#d97706" sub={tr('பீஸ் (கையில்)', 'Pcs (in hand)')} />
        <StatCard label={tr('கோடவுன் ரெடி', 'Godown Ready')} value={pcs(sum(r => r.godown))} color="#059669" sub={tr('பீஸ்', 'Pcs')} />
        <StatCard label={tr('ஷோரூமுக்கு', 'To showroom')} value={pcs(sum(r => r.toShow))} color="#7c3aed" sub={tr('பீஸ் டிரான்ஸ்ஃபர்', 'Pcs Transfer')} />
        <StatCard label={tr('வித்தியாசம் உள்ள பேட்ச்', 'Batches with a difference')} value={diffCount} color={diffCount ? '#dc2626' : '#059669'} sub={diffCount ? tr('சரிபார்க்கவும்', 'Check') : tr('எல்லாம் சரி', 'All OK')} />
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}>
          <div><label style={styles.label}>{tr(`தேடு (பேட்ச் / லோக்கல் பெயர் / மாடல்)`, `Search (Batch / Local Name / Model)`)}</label><input aria-label={tr('பேட்ச் அறிக்கைத் தேடல்', 'Batch Report Search')} value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, minWidth: 230 }} placeholder={tr('பேட்ச் / லோக்கல் பெயர்', 'Batch / Local Name')} /></div>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, paddingBottom: 8, cursor: 'pointer' }}>
            <input type="checkbox" aria-label={tr('வித்தியாசம் உள்ள பேட்ச்கள் மட்டும்', 'Only batches with difference')} checked={onlyDiff} onChange={e => setOnlyDiff(e.target.checked)} /> {tr(`வித்தியாசம் உள்ளவை மட்டும்`, `Only those with a difference`)}
          </label>
        </div>
        <ShareBar compact doc={doc} />
      </div>
      <div style={{ fontSize: 12, color: '#64748b' }}>{tr(`வித்தியாசம் = கட் − (புரொடக்ஷன் + கோடவுன் + ஷோரூமுக்கு டிரான்ஸ்ஃபர் + நேரடி பில் + டேமேஜ்). 0 என்றால் எல்லா பீஸும் கணக்கில் உள்ளன. பேட்ச் வரியை கிளிக் செய்தால் அதன் முழு விவரம் (தையல்காரர், சைஸ், ஷோரூம்) தெரியும். (-P சைல்டு பேட்ச்கள் பேரன்ட்டுடன் சேரும்.)`, `Difference = Cut − (Production + Godown + Transfer to Showroom + direct Bill + Damage). 0 means every Pc is accounted for. Click a batch row for its full details (Tailor, Size, Showroom). (-P child batches are merged with the parent.)`)}</div>

      <TableWrap minWidth={1180}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('பேட்ச்', 'Batch'), tr('மாடல்', 'Model'), tr('வெட்டிய பீஸ்', 'Cut Pcs'), tr('துணி (மீ)', 'Fabric (M)'), tr('தையல்காரர் இஷ்யூ', 'Tailor Issued'), tr('பெற்றது', 'Received'), tr('நிலுவை', 'Pending'), tr('இஷ்யூ ஆகவில்லை', 'Not issued'), tr('புரொடக்ஷன்', 'Production'), tr('கோடவுன்', 'Godown'), tr('ஷோரூம்', 'Showroom'), tr('டேமேஜ்', 'Damage'), tr('வித்தியாசம்', 'Difference'), ''].map(th)}</tr></thead>
        <tbody>
          {shown.length === 0 ? <EmptyRow cols={14} text={tr('கட்டிங் பேட்ச் எதுவும் இல்லை.', 'No Cutting batches.')} /> : shown.slice(0, 400).map(r => {
            const bad = r.diff !== null && Math.abs(r.diff) > 0.001;
            return (
              <tr key={r.code} onClick={() => setOpen(open === r.code ? '' : r.code)} style={{ borderBottom: '1px solid #e2e8f0', cursor: 'pointer', background: open === r.code ? '#eff6ff' : bad ? '#fff7ed' : undefined }}>
                <td style={styles.td}><b>{r.code}</b>{r.name && <div style={{ fontSize: 11, color: '#6d28d9', fontWeight: 'bold' }}>{r.name}</div>}</td>
                <td style={styles.td}>{r.model}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{pcs(r.cut ?? 0)}</td><td style={styles.td}>{r3(r.fabricM)}</td>
                <td style={styles.td}>{pcs(r.tMain)}{r.tExtra > 0 && <div style={{ fontSize: 11, color: '#7c3aed' }}>{tr(`+${pcs(r.tExtra)} சாம்பிள்/டேமேஜ்`, `+${pcs(r.tExtra)} Sample/Damage`)}</div>}</td>
                <td style={styles.td}>{pcs(r.tRec)}</td><td style={{ ...styles.td, color: r.tPend ? '#b45309' : undefined }}>{pcs(r.tPend)}</td>
                <td style={styles.td}>{pcs(r.yetToIssue ?? 0)}</td>
                <td style={styles.td}>{pcs(r.inProd)}{Object.keys(r.stages).length > 0 && <div style={{ fontSize: 11, color: '#64748b' }}>{Object.entries(r.stages).map(([k, v]) => `${k} ${pcs(v)}`).join(', ')}</div>}</td>
                <td style={styles.td}>{pcs(r.godown)}</td><td style={styles.td}>{pcs(r.toShow)}{r.billed > 0 && <div style={{ fontSize: 11, color: '#0369a1' }}>{tr(`+${pcs(r.billed)} பில்`, `+${pcs(r.billed)} Bill`)}</div>}</td><td style={{ ...styles.td, color: r.damage ? '#dc2626' : undefined }}>{pcs(r.damage)}</td>
                <td style={{ ...styles.td, fontWeight: 'bold', color: bad ? '#dc2626' : '#059669' }}>{r.diff === null ? '-' : bad ? `⚠️ ${pcs(r.diff)}` : '✅ 0'}</td>
                <td style={styles.td}>{open === r.code ? '▲' : '▼'}</td>
              </tr>
            );
          })}
          {shown.length > 0 && (
            <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}>
              <td style={styles.td} colSpan={2}>{tr(`மொத்தம்`, `Total`)}</td><td style={styles.td}>{pcs(sum(r => r.cut ?? 0))}</td><td style={styles.td}>{r3(sum(r => r.fabricM))}</td>
              <td style={styles.td}>{pcs(sum(r => r.tMain))}</td><td style={styles.td}>{pcs(sum(r => r.tRec))}</td><td style={styles.td}>{pcs(sum(r => r.tPend))}</td><td style={styles.td}>{pcs(sum(r => r.yetToIssue ?? 0))}</td>
              <td style={styles.td}>{pcs(sum(r => r.inProd))}</td><td style={styles.td}>{pcs(sum(r => r.godown))}</td><td style={styles.td}>{pcs(sum(r => r.toShow))}</td><td style={styles.td}>{pcs(sum(r => r.damage))}</td><td style={styles.td} colSpan={2} />
            </tr>
          )}
        </tbody>
      </TableWrap>
      {shown.length > 400 && <div style={{ fontSize: 12, color: '#b45309', marginTop: 4 }}>{tr(`⚠️ பேட்ச் பட்டியல் — முதல் 400 மட்டும் காட்டப்படுகின்றன. மற்றவற்றைக் காண தேடல் / வடிகட்டி பயன்படுத்தவும்.`, `⚠️ Batch list — only the first 400 are shown. Use search / filter to see the rest.`)}</div>}
      {shown.length > 400 && <div style={{ fontSize: 12, color: '#64748b' }}>{tr(`முதல் 400 பேட்ச் மட்டும் — தேடுங்கள் அல்லது பிரிண்ட் / PDF / எக்செல்லில் முழுவதும் பெறுங்கள்.`, `First 400 batches only — search, or get everything via Print / PDF / Excel.`)}</div>}

      {cur && (() => {
        const bad = cur.diff !== null && Math.abs(cur.diff) > 0.001;
        const cutN = cur.cut ?? 0;
        const pl = calc(cur);
        const sizeRows = Object.entries(cur.sizes).sort((a, b) => sortSizes(a[0], b[0]));
        const tIs = cur.tMain + cur.tExtra;
        const tilesCfg: [string, string, string, string][] = [
          [tr('வெட்டிய பீஸ்', 'Cut Pcs'), pcs(cutN), '#2563eb', cur.fabricM > 0 && cutN > 0 ? `${r3(cur.fabricM / cutN)} ${tr('மீ / பீஸ்', 'M / Pc')}` : ''],
          [tr('துணி', 'Fabric'), `${r3(cur.fabricM)} M`, '#0f766e', cur.endBit > 0 ? `${tr('எண்ட் பிட்', 'End Bit')} ${r3(cur.endBit)} ${tr('மீ', 'M')}` : ''],
          [tr('தையல்காரருக்கு இஷ்யூ', 'Issued to tailor'), pcs(cur.tMain), '#d97706', cur.yetToIssue ? tr(`${pcs(cur.yetToIssue)} இன்னும் இஷ்யூ ஆகவில்லை`, `${pcs(cur.yetToIssue)} not yet issued`) : tr('எல்லாம் இஷ்யூ', 'All issued')],
          [tr('தையல்காரர் பெற்றது', 'Tailor Received'), pcs(cur.tRec), '#16a34a', cur.tPend ? tr(`${pcs(cur.tPend)} தையல்காரர் கையில்`, `${pcs(cur.tPend)} with tailor`) : tr('நிலுவை இல்லை', 'Nothing pending')],
          [tr('புரொடக்ஷன்', 'Production'), pcs(cur.inProd), '#7c3aed', Object.entries(cur.stages).map(([k, v]) => `${k} ${pcs(v)}`).join(', ')],
          [tr('கோடவுன் ரெடி', 'Godown Ready'), pcs(cur.godown), '#059669', ''],
          [tr('ஷோரூமுக்கு', 'To showroom'), pcs(cur.toShow), '#0369a1', cur.billed > 0 ? tr(`+${pcs(cur.billed)} நேரடி பில்`, `+${pcs(cur.billed)} direct Bill`) : ''],
          [tr('டேமேஜ்', 'Damage'), pcs(cur.damage), cur.damage ? '#dc2626' : '#64748b', ''],
          [tr('வித்தியாசம்', 'Difference'), cur.diff === null ? '-' : bad ? `⚠️ ${pcs(cur.diff)}` : '✅ 0', bad ? '#dc2626' : '#059669', bad ? tr('சரிபார்க்கவும்', 'Check') : tr('எல்லா பீஸும் கணக்கில்', 'All Pcs accounted for')]
        ];
        // one document for Print / PDF / WhatsApp / Excel
        const sec = (name: string): (string | number)[] => [`■ ${name}`, '', '', ''];
        const detailDoc = {
          title: `${tr('பேட்ச் அறிக்கை', 'Batch Report')} — ${cur.code}${cur.name ? ` (${cur.name})` : ''}`,
          subtitle: `${cur.model}${cur.created ? ` • ${tr('கட்டிங்', 'Cut')}: ` + fmtDate(cur.created) : ''}`,
          headers: [tr('விவரம்', 'Details'), tr('தகவல்', 'Info'), tr('பீஸ் / மீ', 'Pcs / M'), tr('குறிப்பு', 'Note')],
          rows: [
            sec(tr('சுருக்கம்', 'Summary')),
            [tr('கட்டிங்', 'Cut'), cur.model, pcs(cutN), cur.fabricM > 0 && cutN > 0 ? `${r3(cur.fabricM / cutN)} ${tr('மீ / பீஸ்', 'M / Pc')}` : ''],
            [tr('புரொடக்ஷன்', 'Production'), Object.entries(cur.stages).map(([k, v]) => `${k} ${pcs(v)}`).join(', ') || '-', pcs(cur.inProd), ''],
            [tr('கோடவுன் ரெடி', 'Godown Ready'), '', pcs(cur.godown), ''], [tr('ஷோரூமுக்கு', 'To showroom'), '', pcs(cur.toShow), ''],
            ...(cur.billed > 0 ? [[tr('நேரடி பில்', 'Direct Bill'), '', pcs(cur.billed), '']] : []), [tr('டேமேஜ்', 'Damage'), '', pcs(cur.damage), ''],
            [tr('வித்தியாசம்', 'Difference'), '', cur.diff === null ? '-' : pcs(cur.diff), bad ? tr('⚠️ சரிபார்க்கவும்', '⚠️ Check') : tr('✅ சரி', '✅ OK')],
            sec(tr('கட்டிங் — துணி பயன்பாடு & லாபம்/நஷ்டம்', 'Cutting — fabric usage & profit/loss')),
            [tr('துணி எடுத்தது', 'Fabric taken'), `${tr('ரேட்', 'Rate')} ₹${r3(cur.fabRate)} / ${tr('மீ', 'M')}`, `${r3(cur.fabricM)} M`, inr(pl.issuedCost)],
            [tr('எண்ட் பிட் (மீதம்)', 'End Bit (leftover)'), `${pl.endPct.toFixed(1)}%  × ½ ${tr('ரேட்', 'Rate')}`, `${r3(cur.endBit)} M`, `−${inr(pl.endValue)}`],
            [tr('உண்மையாகப் பயன்பட்டது', 'Actually used'), `${r3(pl.netPerPc)} ${tr('மீ / பீஸ்', 'M / Pc')}`, `${r3(pl.netM)} M`, inr(pl.actualCost)],
            [tr('ஸ்டாண்டர்டு', 'Standard'), pl.planned > 0 ? `${r3(pl.planned)} ${tr('மீ / பீஸ்', 'M / Pc')}` : '-', pl.stdM === null ? '-' : `${r3(pl.stdM)} M`, pl.stdCost === null ? '' : inr(pl.stdCost)],
            [pl.result === null ? tr('லாபம் / நஷ்டம்', 'Profit / loss') : pl.result >= 0 ? tr('✅ லாபம்', '✅ Profit') : tr('⚠️ நஷ்டம்', '⚠️ Loss'), pl.extraM === null ? '' : pl.extraM > 0 ? tr(`${r3(pl.extraM)} மீ கூடுதல்`, `${r3(pl.extraM)} M extra`) : tr(`${r3(-pl.extraM)} மீ குறைவு`, `${r3(-pl.extraM)} M less`), pl.result === null ? tr('கணக்கிட இயலவில்லை', 'Cannot be calculated') : inr(Math.abs(pl.result)), pl.resPct === null ? '' : `${pl.resPct.toFixed(1)}%`],
            ...pl.warns.map(w => ['⚠️ ' + w, '', '', '']),
            sec(tr('துணி', 'Fabric')),
            ...cur.fabrics.map(f => [f.item, `${f.design} • ${f.color}`, `${r3(f.meters)} M`, '']),
            ...(cur.endBit > 0 ? [[tr('எண்ட் பிட்', 'End Bit'), '', `${r3(cur.endBit)} M`, '']] : []),
            ...(sizeRows.length ? [sec(tr('சைஸ் வாரி கட்', 'Size-wise cut')), ...sizeRows.map(([k, v]) => [k, '', pcs(v), cutN ? `${Math.round(v / cutN * 100)}%` : ''])] : []),
            sec(tr('தையல்காரர் பதிவுகள்', 'Tailor records')),
            ...(cur.tailorRows.length ? cur.tailorRows.map(e => [e.tailor, `${e.work} • ${fmtDate(e.date) || '-'}`, `${pcs(e.issued)} / ${pcs(e.rec)}`, e.status === 'Received' ? tr('பெற்றது', 'Received') : tr('நிலுவை', 'Pending')]) : [[tr('தையல்காரருக்கு இன்னும் கொடுக்கவில்லை', 'Not yet given to a tailor'), '', '', '']]),
            sec(tr('தையல்காரர் சம்பளம் — வேலை வாரி', 'Tailor wages — by work')),
            ...(cur.wageRows.length ? Array.from(new Set(cur.wageRows.map(y => y.work))).map(wk => { const a = cur.wageRows.filter(y => y.work === wk); return [wk, `${tr('பெற்றது', 'Received')} ₹${r2(a.reduce((t, y) => t + y.recAmt, 0)).toFixed(2)}`, pcs(a.reduce((t, y) => t + y.pcs, 0)), '₹ ' + r2(a.reduce((t, y) => t + y.amt, 0)).toFixed(2)]; }) : [['-', '', '', '']]),
            sec(tr('தையல்காரர் சம்பளம் — சைஸ் வாரி', 'Tailor wages — by size')),
            ...(cur.wageRows.length ? cur.wageRows.map(y => [y.size, y.work, `${pcs(y.pcs)} × ₹${y.rate}`, '₹ ' + y.amt.toFixed(2)]) : [['-', '', '', '']]),
            sec(tr('ஷோரூம் டிரான்ஸ்ஃபர்', 'Showroom Transfer')),
            ...(cur.transfers.length ? cur.transfers.map(e => [e.shop, fmtDate(e.date) || '-', pcs(e.qty), '']) : [[tr('இன்னும் அனுப்பவில்லை', 'Not sent yet'), '', '', '']])
          ] as (string | number)[][],
          footer: [`${tr('இஷ்யூ', 'Issued')} ${pcs(tIs)} • ${tr('பெற்றது', 'Received')} ${pcs(cur.tRec)} • ${tr('கோடவுன்', 'Godown')} ${pcs(cur.godown)} • ${tr('ஷோரூம்', 'Showroom')} ${pcs(cur.toShow)}`]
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
                <div style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>{cur.model}{cur.material ? ` • ${cur.material}` : ''}{cur.fit ? ` • ${cur.fit}` : ''}{cur.created ? ` • ${tr('கட்டிங்', 'Cut')}: ${fmtDate(cur.created)}` : ''}{cur.price > 0 ? ` • Rate ₹${cur.price}${cur.mrp > 0 ? ` / MRP ₹${cur.mrp}` : ''}` : ''}</div>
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
              <b style={{ fontSize: 14 }}>{tr(`✂️ கட்டிங்கில் துணி — லாபம் / நஷ்டம்`, `✂️ Fabric in Cutting — profit / loss`)}</b>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', margin: '6px 0 10px' }}>
                <span style={{ fontSize: 26, fontWeight: 800, color: pl.result === null ? '#64748b' : pl.result >= 0 ? '#059669' : '#dc2626' }}>{pl.result === null ? tr('கணக்கிட இயலவில்லை', 'Cannot be calculated') : `${pl.result >= 0 ? tr('✅ லாபம்', '✅ Profit') : tr('⚠️ நஷ்டம்', '⚠️ Loss')} ${inr(Math.abs(pl.result))}`}</span>
                {pl.resPct !== null && <span style={{ fontWeight: 700 }}>{pl.resPct >= 0 ? '+' : ''}{pl.resPct.toFixed(1)}%{pl.resPc !== null ? ` • ${inr(Math.abs(pl.resPc))} / Pc` : ''}{pl.extraM !== null ? ` • ${pl.extraM > 0 ? tr(`${r3(pl.extraM)} மீ கூடுதல்`, `${r3(pl.extraM)} M extra`) : tr(`${r3(-pl.extraM)} மீ குறைவு`, `${r3(-pl.extraM)} M less`)}` : ''}</span>}
              </div>
              <TableWrap minWidth={460}>
                <thead><tr style={{ background: '#1e293b', color: 'white' }}>{[tr('விவரம்', 'Details'), tr('மீட்டர்', 'Meters'), tr('மீ / கார்மென்ட்', 'M / Garment'), '₹'].map(th)}</tr></thead>
                <tbody>
                  {[
                    [tr(`துணி எடுத்தது (ரேட் ₹${r3(cur.fabRate)} / மீ)`, `Fabric taken (rate ₹${r3(cur.fabRate)} / M)`), `${r3(cur.fabricM)} M`, pl.perPc ? `${r3(pl.perPc)}` : '-', inr(pl.issuedCost)],
                    [tr(`எண்ட் பிட் — ${pl.endPct.toFixed(1)}% (½ ரேட் மதிப்பு கழிவு)`, `End Bit — ${pl.endPct.toFixed(1)}% (½ rate value deducted)`), `${r3(cur.endBit)} M`, '', `− ${inr(pl.endValue)}`],
                    [tr('உண்மையாகப் பயன்பட்ட துணி', 'Fabric actually used'), `${r3(pl.netM)} M`, pl.cutN ? `${r3(pl.netPerPc)}` : '-', inr(pl.actualCost)],
                    [tr(`ஸ்டாண்டர்டு (காஸ்ட் ஷீட் × ${pcs(pl.cutN)} பீஸ்)`, `Standard (Cost Sheet × ${pcs(pl.cutN)} Pcs)`), pl.stdM === null ? '-' : `${r3(pl.stdM)} M`, pl.planned > 0 ? `${r3(pl.planned)}` : '-', pl.stdCost === null ? '-' : inr(pl.stdCost)]
                  ].map(([k, m, g, v]) => <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{k}</td><td style={styles.td}>{m}</td><td style={styles.td}>{g}</td><td style={{ ...styles.td, fontWeight: 700 }}>{v}</td></tr>)}
                </tbody>
              </TableWrap>
              <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', padding: 8, background: 'white', border: '1px dashed #cbd5e1', borderRadius: 8 }}>
                <div><label style={styles.label}>{tr(`துணி ரேட் ₹ / மீட்டர்`, `Fabric Rate ₹ / Meter`)}</label><input type="number" min="0" step="any" aria-label={tr('மீட்டருக்கான துணி ரேட்', 'Fabric rate per meter')} value={edRate} onChange={e => setEdRate(e.target.value)} placeholder={cur.fabRate ? String(cur.fabRate) : 'Rate'} style={{ ...styles.input, width: 130 }} /></div>
                <div><label style={styles.label}>{tr(`ஸ்டாண்டர்டு மீ / கார்மென்ட்`, `Standard M / Garment`)}</label><input type="number" min="0" step="any" aria-label={tr('கார்மென்ட்டுக்கான ஸ்டாண்டர்டு மீட்டர்', 'Standard meters per garment')} value={edStd} onChange={e => setEdStd(e.target.value)} placeholder={pl.planned ? String(r3(pl.planned)) : 'M / Pc'} style={{ ...styles.input, width: 150 }} /></div>
                <button type="button" disabled={edBusy} onClick={() => saveRateStd(cur.code)} style={styles.primaryBtn}>{edBusy ? '...' : tr('💾 ரேட் / ஸ்டாண்டர்டு போடு', '💾 Set Rate / Standard')}</button>
              </div>
              {pl.warns.length > 0 && <div style={{ marginTop: 8, fontSize: 12, color: '#b45309' }}>{pl.warns.map(w => <div key={w}>⚠️ {w}</div>)}</div>}
              <div style={{ marginTop: 6, fontSize: 11, color: '#64748b' }}>{tr(`கணக்கு: லாபம்/நஷ்டம் = ஸ்டாண்டர்டு காஸ்ட் − (துணிச் செலவு − எண்ட் பிட் ½ ரேட் மதிப்பு). ஸ்டாண்டர்டு = காஸ்ட் ஷீட்டில் உள்ள மீ / கார்மென்ட் × கட் பீஸ். தையல்காரர் / விற்பனைக் கணக்கு இதில் இல்லை — கட்டிங் மட்டும்.`, `Calculation: profit/loss = Standard Cost − (Fabric Cost − End Bit ½-rate value). Standard = M / Garment in the Cost Sheet × Cut Pcs. Tailor / Sales are not included — Cutting only.`)}</div>
            </div>

            <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 10 }}>
              <b style={{ fontSize: 13 }}>{tr(`📊 கட்டிலிருந்து எங்கே போனது`, `📊 Where the cut went`)}</b>
              <div style={{ marginTop: 6 }}>
                {stageBar(tr('தையல் இஷ்யூ', 'Tailor Issue'), cur.tMain, '#d97706')}{stageBar(tr('தையல்காரர் பெற்றது', 'Tailor Received'), cur.tRec, '#16a34a')}{stageBar(tr('புரொடக்ஷன்', 'Production'), cur.inProd, '#7c3aed')}
                {stageBar('Godown', cur.godown, '#059669')}{stageBar('Showroom', cur.toShow, '#0369a1')}{cur.billed > 0 && stageBar(tr('நேரடி பில்', 'Direct Bill'), cur.billed, '#0ea5e9')}{stageBar('Damage', cur.damage, '#dc2626')}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14 }}>
              <div>
                <b style={{ fontSize: 13 }}>{tr(`🧵 துணி விவரம்`, `🧵 Fabric details`)}</b>
                <TableWrap minWidth={340}>
                  <thead><tr style={{ background: '#1e293b', color: 'white' }}>{[tr('துணி', 'Fabric'), 'Design', 'Color', tr('மீட்டர்', 'Meters')].map(th)}</tr></thead>
                  <tbody>
                    {cur.fabrics.length === 0 ? <EmptyRow cols={4} text={tr('துணி விவரம் இல்லை.', 'No fabric details.')} /> : cur.fabrics.map((f, i) => (
                      <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{f.item}</b></td><td style={styles.td}>{f.design}</td><td style={styles.td}>{f.color}</td><td style={styles.td}>{r3(f.meters)}</td></tr>
                    ))}
                    {cur.fabrics.length > 0 && totRow([tr('மொத்தம்', 'Total'), '', '', r3(cur.fabricM)])}
                  </tbody>
                </TableWrap>
              </div>
              <div>
                <b style={{ fontSize: 13 }}>{tr(`📏 சைஸ் வாரி கட்`, `📏 Size-wise cut`)}</b>
                <TableWrap minWidth={300}>
                  <thead><tr style={{ background: '#1e293b', color: 'white' }}>{[tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs'), '%'].map(th)}</tr></thead>
                  <tbody>
                    {sizeRows.length === 0 ? <EmptyRow cols={3} text={tr('சைஸ் விவரம் இல்லை.', 'No size details.')} /> : sizeRows.map(([k, v]) => (
                      <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{k}</b></td><td style={styles.td}>{pcs(v)}</td><td style={styles.td}>{cutN ? `${Math.round(v / cutN * 100)}%` : '-'}</td></tr>
                    ))}
                    {sizeRows.length > 0 && totRow([tr('மொத்தம்', 'Total'), pcs(sizeRows.reduce((a, [, v]) => a + v, 0)), ''])}
                  </tbody>
                </TableWrap>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14 }}>
              <div>
                <b style={{ fontSize: 13 }}>{tr(`🧵 தையல்காரர் பதிவுகள்`, `🧵 Tailor records`)}</b>
                <TableWrap minWidth={420}>
                  <thead><tr style={{ background: '#1e293b', color: 'white' }}>{[tr('தேதி', 'Date'), 'Tailor', tr('வேலை', 'Work'), 'Issued', tr('பெற்றது', 'Received'), 'Status'].map(th)}</tr></thead>
                  <tbody>
                    {cur.tailorRows.length === 0 ? <EmptyRow cols={6} text={tr('தையல்காரருக்கு இன்னும் கொடுக்கவில்லை.', 'Not yet given to a tailor.')} /> : cur.tailorRows.map((e, i) => (
                      <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{fmtDate(e.date) || '-'}</td><td style={styles.td}><b>{e.tailor}</b></td><td style={styles.td}>{e.work}</td><td style={styles.td}>{pcs(e.issued)}</td><td style={styles.td}>{e.status === 'Received' ? pcs(e.rec) : '-'}</td><td style={{ ...styles.td, color: e.status === 'Received' ? '#16a34a' : '#b45309', fontWeight: 600 }}>{e.status === 'Received' ? tr('✅ பெற்றது', '✅ Received') : tr('⏳ நிலுவை', '⏳ Pending')}</td></tr>
                    ))}
                    {cur.tailorRows.length > 0 && totRow([tr('மொத்தம்', 'Total'), '', '', pcs(tIs), pcs(cur.tRec), ''])}
                  </tbody>
                </TableWrap>
              </div>
              <div>
                <b style={{ fontSize: 13 }}>{tr(`🏬 ஷோரூம் டிரான்ஸ்ஃபர்`, `🏬 Showroom Transfer`)}</b>
                <TableWrap minWidth={320}>
                  <thead><tr style={{ background: '#1e293b', color: 'white' }}>{[tr('தேதி', 'Date'), tr('ஷோரூம்', 'Showroom'), tr('பீஸ்', 'Pcs')].map(th)}</tr></thead>
                  <tbody>
                    {cur.transfers.length === 0 ? <EmptyRow cols={3} text={tr('ஷோரூமுக்கு இன்னும் அனுப்பவில்லை.', 'Not yet sent to a showroom.')} /> : cur.transfers.map((e, i) => (
                      <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{fmtDate(e.date) || '-'}</td><td style={styles.td}><b>{e.shop}</b></td><td style={styles.td}>{pcs(e.qty)}</td></tr>
                    ))}
                    {cur.transfers.length > 0 && totRow([tr('மொத்தம்', 'Total'), '', pcs(cur.toShow)])}
                  </tbody>
                </TableWrap>
              </div>
            </div>
            {(() => {
              const wr = cur.wageRows, sumP = (a: typeof wr) => a.reduce((t, y) => t + y.pcs, 0), sumA = (a: typeof wr) => r2(a.reduce((t, y) => t + y.amt, 0)), sumR = (a: typeof wr) => r2(a.reduce((t, y) => t + y.recAmt, 0)), sumD = (a: typeof wr) => r2(a.reduce((t, y) => t + y.pendAmt, 0));
              const works = Array.from(new Set(wr.map(y => y.work))).sort((a, b) => { const ia = BASE_WORKS.indexOf(a), ib = BASE_WORKS.indexOf(b); return (ia < 0 ? 9 : ia) - (ib < 0 ? 9 : ib) || a.localeCompare(b); });
              const sizesL = Array.from(new Set(wr.map(y => y.size))).sort((a, b) => (a === 'Size இல்லை' ? 1 : b === 'Size இல்லை' ? -1 : sortSizes(a, b)));
              const byWork = works.map(wk => { const a = wr.filter(y => y.work === wk); return { wk, pcs: sumP(a), amt: sumA(a), rec: sumR(a), pend: sumD(a) }; });
              const tot = sumA(wr), totPcs = sumP(wr), sizeTot = r2(sizesL.reduce((t, sz) => t + sumA(wr.filter(y => y.size === sz)), 0)), same = Math.abs(tot - cur.wage) <= Math.max(0.01, 0.006 * wr.length) && Math.abs(sizeTot - tot) <= Math.max(0.01, 0.006 * wr.length);
              const inr2 = (n: number) => '₹ ' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
              return (
                <div>
                  <b style={{ fontSize: 13 }}>{tr(`💰 தையல்காரர் சம்பளச் சரிபார்ப்பு`, `💰 Tailor wage check`)}</b>
                  {wr.length === 0 ? <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>{tr(`சம்பளம் கணக்கிட தையல்காரர் பதிவு / ரேட் இல்லை.`, `No tailor records / rates to calculate wages.`)}</div> : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14, marginTop: 6 }}>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 700, color: '#475569', marginBottom: 2 }}>{tr(`① வேலை வாரி`, `① By work`)}</div>
                        <TableWrap minWidth={460}>
                          <thead><tr style={{ background: '#1e293b', color: 'white' }}>{[tr('வேலை', 'Work'), tr('பீஸ்', 'Pcs'), tr('கொடுத்த சம்பளம் (பெற்றவை)', 'Wages paid (Received)'), tr('பாக்கி (இஷ்யூ)', 'Pending (Issued)'), tr('மொத்தம் ₹', 'Total ₹')].map(th)}</tr></thead>
                          <tbody>
                            {byWork.map(b => <tr key={b.wk} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{b.wk}</b></td><td style={styles.td}>{pcs(b.pcs)}</td><td style={styles.td}>{inr2(b.rec)}</td><td style={styles.td}>{inr2(b.pend)}</td><td style={{ ...styles.td, fontWeight: 700 }}>{inr2(b.amt)}</td></tr>)}
                            {totRow([tr('மொத்தம்', 'Total'), pcs(totPcs), inr2(sumR(wr)), inr2(sumD(wr)), inr2(tot)])}
                          </tbody>
                        </TableWrap>
                      </div>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 700, color: '#475569', marginBottom: 2 }}>{tr(`② சைஸ் வாரி (சைஸ் × வேலை)`, `② By size (Size × Work)`)}</div>
                        <TableWrap minWidth={560}>
                          <thead><tr style={{ background: '#1e293b', color: 'white' }}>{[tr('சைஸ்', 'Size'), tr('வேலை', 'Work'), tr('பீஸ்', 'Pcs'), tr('ரேட்', 'Rate'), tr('பெற்றது ₹', 'Received ₹'), tr('பாக்கி ₹', 'Pending ₹'), tr('தொகை', 'Amount')].map(th)}</tr></thead>
                          <tbody>
                            {sizesL.map(sz => {
                              const a = wr.filter(y => y.size === sz).sort((x, y) => BASE_WORKS.indexOf(x.work) - BASE_WORKS.indexOf(y.work) || x.work.localeCompare(y.work) || x.rate - y.rate);
                              return (
                                <React.Fragment key={sz}>
                                  {a.map((y, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}><b>{i === 0 ? sz : ''}</b></td><td style={styles.td}>{y.work}</td><td style={styles.td}>{pcs(y.pcs)}</td><td style={styles.td}>{inr2(y.rate)}</td><td style={styles.td}>{inr2(y.recAmt)}</td><td style={styles.td}>{inr2(y.pendAmt)}</td><td style={{ ...styles.td, fontWeight: 700 }}>{inr2(y.amt)}</td></tr>)}
                                  <tr style={{ background: '#f8fafc', fontWeight: 600 }}><td style={styles.td} colSpan={2}>{tr(`${sz} மொத்தம்`, `${sz} total`)}</td><td style={styles.td}>{pcs(sumP(a))}</td><td style={styles.td}></td><td style={styles.td}>{inr2(sumR(a))}</td><td style={styles.td}>{inr2(sumD(a))}</td><td style={styles.td}>{inr2(sumA(a))}</td></tr>
                                </React.Fragment>
                              );
                            })}
                            {totRow([tr('மொத்தம்', 'Total'), '', pcs(totPcs), '', inr2(sumR(wr)), inr2(sumD(wr)), inr2(sizeTot)])}
                          </tbody>
                        </TableWrap>
                      </div>
                    </div>
                  )}
                  {wr.length > 0 && <div style={{ fontSize: 12, marginTop: 6, color: same ? '#15803d' : '#b91c1c', fontWeight: 700 }}>{same ? tr(`✅ வேலை வாரி மொத்தம் = சைஸ் வாரி மொத்தம் = ${inr2(tot)}`, `✅ Work-wise total = Size-wise total = ${inr2(tot)}`) : tr(`⚠️ மொத்தம் பொருந்தவில்லை: வேலை ${inr2(tot)} • சைஸ் ${inr2(sizeTot)} • பேட்ச் சம்பளம் ${inr2(cur.wage)}`, `⚠️ Totals do not match: Work ${inr2(tot)} • Size ${inr2(sizeTot)} • Batch wages ${inr2(cur.wage)}`)}</div>}
                  <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>{tr(`கொடுத்த சம்பளம் = பெற்ற பீஸ் × ரேட்; பாக்கி = இன்னும் வராத இஷ்யூ பீஸ் × ரேட். இது தையல்காரர் லெட்ஜர் → "பேட்ச்" டேபின் கணக்கோடு ஒத்துப்போகும்.`, `Wages paid = Received Pcs × Rate; pending = Issued Pcs not yet received × Rate. This matches the Tailor Ledger → "Batch" tab.`)}</div>
                </div>
              );
            })()}
          </div>
        );
      })()}
    </div>
  );
}
