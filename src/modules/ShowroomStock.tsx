import { useCallback, useEffect, useMemo, useState } from 'react';
import { errMsg, supabase } from '../lib/supabase';
import { num, downloadCsv, todayStr, money, pcs, fmtDate } from '../lib/helpers';
import { isLockedDate, lockMessage } from '../lib/periodLock';
import { loadCtx, loadAllShowrooms, saveShopMap, sumLines, erpNameFor, type Ctx, type ShopBuilt, type SLine } from '../lib/showroomStock';
import { ADJ_TABLE, type AdjOp, type AdjAdded } from '../lib/showroomAdj';
import { submitChange, isAdmin } from '../lib/approvals';
import { logAction } from '../lib/audit';
import ShareBar from '../components/ShareBar';
import { tr } from '../lib/i18n';
import { EmptyRow, ErrorBanner, Loading, TableWrap, notify, styles } from '../components/ui';

const MAX_ROWS = 300;
const SIZE_HINTS = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL', '5XL', 'Free'];
type View = 'lines' | 'items' | 'sizes' | 'alerts';

const labelOfKey = (k: string) => { const p = k.split('|'); return [p[0], p[1], p[2], p[3]].filter(x => x && x !== '-').join(' '); };
const nameOf = (b: ShopBuilt) => (b.erpOnly ? b.shop + tr(' (ERP மட்டும்)', ' (ERP only)') : b.shop);

interface FormVals { item: string; design: string; size: string; colour: string; mrp: string; price: string; qty: string; date: string; note: string }

/** One page for every showroom: Busy stock + ERP transfers + hand entries, stock and value, no double counting */
export default function ShowroomStock({ user, onTotals }: { user?: any; onTotals?: (pcs: number) => void }) {
  const admin = isAdmin(user);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [data, setData] = useState<ShopBuilt[] | null>(null);
  const [error, setError] = useState('');
  const [sel, setSel] = useState('');
  const [q, setQ] = useState('');
  const [view, setView] = useState<View>('lines');
  const [showMap, setShowMap] = useState(false);
  const [form, setForm] = useState<{ mode: 'add' | 'edit'; line?: SLine } | null>(null);

  const load = useCallback(async () => {
    setError('');
    try { const c = await loadCtx(); setCtx(c); const d = await loadAllShowrooms(c); setData(d); onTotals?.(sumLines(d.flatMap(b => b.lines)).pcs); } catch (e: any) { setError(tr('ஏற்ற முடியவில்லை: ', 'Load failed: ') + errMsg(e)); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => (data || []).map(b => ({
    key: b.adjKey, name: nameOf(b), asOn: b.asOn || '-', erpOnly: !!b.erpOnly, shop: b.shop, nLines: b.lines.length, nAdj: b.adj.added.length,
    busy: sumLines(b.lines.filter(l => l.source === 'Busy')), erp: sumLines(b.lines.filter(l => l.source === 'ERP')), man: sumLines(b.lines.filter(l => l.source === 'Manual'))
  })), [data]);
  const tot = (r: { busy: any; erp: any; man: any }) => ({ pcs: r.busy.pcs + r.erp.pcs + r.man.pcs, cost: r.busy.cost + r.erp.cost + r.man.cost, mrp: r.busy.mrp + r.erp.mrp + r.man.mrp, noCost: r.busy.noCost + r.erp.noCost + r.man.noCost });
  const grand = rows.reduce((a, r) => { const t = tot(r); return { pcs: a.pcs + t.pcs, cost: a.cost + t.cost, mrp: a.mrp + t.mrp, noCost: a.noCost + t.noCost }; }, { pcs: 0, cost: 0, mrp: 0, noCost: 0 });

  const cur = data?.find(b => b.adjKey === sel);
  const lines: SLine[] = cur?.lines || [];
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return lines.filter(l => !t || `${l.item} ${l.design} ${l.colour} ${l.size} ${l.source}`.toLowerCase().includes(t)).sort((a, b) => (a.item + a.design).localeCompare(b.item + b.design) || a.size.localeCompare(b.size, undefined, { numeric: true }));
  }, [lines, q]);
  const shownSum = sumLines(shown);

  // ---- summaries for the report views (selected showroom)
  const byItems = useMemo(() => {
    const m = new Map<string, { item: string; design: string; pcs: number; cost: number; mrp: number; sizes: Set<string> }>();
    lines.forEach(l => { const k = (l.item + '|' + l.design).toUpperCase(); const c = m.get(k) || { item: l.item, design: l.design, pcs: 0, cost: 0, mrp: 0, sizes: new Set<string>() }; c.pcs += l.qty; c.cost += l.qty * l.unit; c.mrp += l.qty * l.mrp; c.sizes.add(l.size); m.set(k, c); });
    return Array.from(m.values()).sort((a, b) => b.cost - a.cost || b.pcs - a.pcs);
  }, [lines]);
  const bySizes = useMemo(() => {
    const m = new Map<string, { size: string; pcs: number; cost: number; mrp: number; items: number }>();
    lines.forEach(l => { const k = l.size.toUpperCase(); const c = m.get(k) || { size: l.size, pcs: 0, cost: 0, mrp: 0, items: 0 }; c.pcs += l.qty; c.cost += l.qty * l.unit; c.mrp += l.qty * l.mrp; c.items += 1; m.set(k, c); });
    return Array.from(m.values()).sort((a, b) => b.pcs - a.pcs);
  }, [lines]);
  const alerts = useMemo(() => {
    const out: { kind: string; l: SLine }[] = [];
    lines.forEach(l => {
      if (l.qty < 0) out.push({ kind: tr('🔴 மைனஸ் இருப்பு', '🔴 Negative stock'), l });
      else if (l.qty > 100) out.push({ kind: tr('🟠 பெரிய எண்ணிக்கை (>100)', '🟠 Large qty (>100)'), l });
      if (l.missing) out.push({ kind: tr('⚠️ விலை (Cost) இல்லை', '⚠️ No cost'), l });
      if (l.qty > 0 && l.qty <= 2) out.push({ kind: tr('🟡 குறைந்த இருப்பு (≤2)', '🟡 Low stock (≤2)'), l });
    });
    return out;
  }, [lines]);

  // ---- changes (Admin: at once, others: Admin approval)
  const run = async (b: ShopBuilt, op: AdjOp, label: string): Promise<boolean> => {
    try {
      const res = await submitChange(user, { action: 'update', table: ADJ_TABLE, rowId: b.adjKey, label: `Showroom ${b.shop}: ${label}`, changes: { 'மாற்றம்': label, _op: op } });
      logAction(`Showroom ${b.shop}: ${label}${res === 'queued' ? ' (ஒப்புதலுக்கு)' : ''}`);
      if (res === 'done') { notify(tr('✅ சேமிக்கப்பட்டது.', '✅ Saved.'), 'ok'); await load(); } else notify(tr('📨 நிர்வாகி ஒப்புதலுக்கு அனுப்பப்பட்டது — அவர் ஏற்றபின் பொருந்தும்.', '📨 Sent for Admin approval — it applies after the Admin approves.'), 'info');
      return true;
    } catch (e: any) { notify(tr('சேமிக்க முடியவில்லை: ', 'Could not save: ') + errMsg(e), 'err'); return false; }
  };
  const who = String(user?.full_name || user?.username || 'staff');

  const saveMap = async (shop: string, erp: string) => {
    if (!ctx) return;
    try { const sm = { ...ctx.sm, map: { ...ctx.sm.map, [shop]: erp } }; await saveShopMap(sm); logAction(`Showroom இணைப்பு: ${shop} → ${erp || 'இல்லை'}`); notify(tr('✅ இணைப்பு சேமிக்கப்பட்டது.', '✅ Link saved.'), 'ok'); await load(); } catch (e: any) { notify(errMsg(e), 'err'); }
  };
  const toggleForce = async (id: string, on: boolean) => {
    if (!ctx) return;
    try { const force = { ...ctx.sm.force }; if (on) force[id] = true; else delete force[id]; await saveShopMap({ ...ctx.sm, force }); await load(); } catch (e: any) { notify(errMsg(e), 'err'); }
  };

  const delLine = async (b: ShopBuilt, l: SLine) => {
    const desc = `${l.item} ${l.design} ${l.size} ${l.colour} (${l.qty} Pcs)`;
    if (!window.confirm(tr(`${desc}\n\nஇந்த வரியை ஷோரூம் இருப்பிலிருந்து நீக்கவா?${l.source === 'Busy' ? '\n(Busy file மாறாது — எப்போது வேண்டுமானாலும் மீட்டெடுக்கலாம்.)' : ''}`, `${desc}\n\nRemove this row from Showroom Stock?${l.source === 'Busy' ? '\n(The Busy file is unchanged — you can restore it any time.)' : ''}`))) return;
    if (l.source === 'Manual') await run(b, { t: 'delAdd', id: l.key }, tr(`🗑️ கை என்ட்ரி நீக்கம்: ${desc}`, `🗑️ Manual entry removed: ${desc}`));
    else await run(b, { t: 'del', k: l.key, label: desc, by: who }, tr(`🗑️ நீக்கம்: ${desc}`, `🗑️ Removed: ${desc}`));
  };

  /** remove an empty ERP-only showroom (its row in the showroom master). Never when it still has transfers / sales / hand lines. */
  const delShowroom = async (r: { shop: string; nLines: number; nAdj: number }) => {
    const name = r.shop;
    const trs = (ctx?.transfers || []).filter(t => String(t.showroom_name || '').trim() === name).length;
    if (trs > 0) return notify(tr(`"${name}"-ல் ${trs} மாற்றம் / விற்பனைப் பதிவுகள் உள்ளன. முதலில் Ready Stock பக்கத்தின் "Showroom Transfer, Sale & Opening Log"-ல் அவற்றை நீக்கவும்.`, `"${name}" has ${trs} transfer / sale records. First delete them in "Showroom Transfer, Sale & Opening Log" on the Ready Stock page.`), 'err');
    if (r.nLines > 0 || r.nAdj > 0) return notify(tr(`"${name}"-ல் இருப்பு / கைப் பதிவு வரிகள் உள்ளன. முதலில் அவற்றை 🗑️ நீக்கவும்.`, `"${name}" has stock / manual rows. First 🗑️ delete them.`), 'err');
    if (!window.confirm(tr(`ஷோரூம் "${name}" பட்டியலில் இருந்து நீக்கவா?\n(இருப்பு 0; மாற்றப் பதிவுகள் எதுவும் இல்லை.)`, `Remove showroom "${name}" from the list?\n(Stock is 0; no transfer records.)`))) return;
    try {
      const { data: found, error: fe } = await supabase.from('pommys_showrooms').select('id,showroom_name');
      if (fe) throw fe;
      const ids = (found || []).filter((x: any) => String(x.showroom_name || '').trim() === name).map((x: any) => x.id);
      if (!ids.length) return notify(tr(`"${name}" ஷோரூம் மாஸ்டரில் கிடைக்கவில்லை.`, `"${name}" was not found in the Showroom master.`), 'err');
      let queued = false;
      for (const id of ids) {
        const res = await submitChange(user, { action: 'delete', table: 'pommys_showrooms', rowId: id, label: `Showroom நீக்கம்: ${name}` });
        if (res === 'queued') queued = true;
      }
      logAction(`Showroom நீக்கம்: ${name}${queued ? ' (ஒப்புதலுக்கு)' : ''}`);
      if (queued) notify(tr('📨 நிர்வாகி ஒப்புதலுக்கு அனுப்பப்பட்டது.', '📨 Sent for Admin approval.'), 'info'); else { notify(tr(`✅ "${name}" நீக்கப்பட்டது.`, `✅ "${name}" removed.`), 'ok'); if (sel === r.shop || sel === 'erp-' + r.shop) setSel(''); await load(); }
    } catch (e: any) { notify(tr('நீக்க முடியவில்லை: ', 'Could not remove: ') + errMsg(e), 'err'); }
  };

  const submitForm = async (b: ShopBuilt, v: FormVals, mode: 'add' | 'edit', line?: SLine): Promise<boolean> => {
    const item = v.item.trim(); if (!item) { notify(tr('பொருள் பெயர் தேவை.', 'Item name is required.'), 'err'); return false; }
    if (v.qty.trim() !== '' && num(v.qty) !== Math.floor(num(v.qty))) { notify(tr('எண்ணிக்கை முழு எண்ணாக (பீஸ்) இருக்க வேண்டும்.', 'Qty must be a whole number (Pcs).'), 'err'); return false; }
    const qty = Math.round(num(v.qty)); const mrp = Math.max(0, num(v.mrp)); const price = Math.max(0, num(v.price));
    if (v.qty.trim() === '' || !Number.isFinite(qty)) { notify(tr('எண்ணிக்கையை உள்ளிடவும்.', 'Enter the quantity.'), 'err'); return false; }
    if (qty <= 0) { notify(tr('எண்ணிக்கை 0-க்கு மேல் இருக்க வேண்டும் (நீக்க 🗑️ பயன்படுத்தவும்).', 'Qty must be above 0 (use 🗑️ to remove).'), 'err'); return false; }
    if (v.date && v.date > todayStr()) { notify(tr('தேதி எதிர்காலமாக உள்ளது. சரிபார்க்கவும்.', 'The date is in the future. Please check.'), 'err'); return false; }
    if (isLockedDate(v.date || todayStr())) { notify(lockMessage(v.date || todayStr()), 'err'); return false; }
    if (qty > 100 && !window.confirm(tr(`எண்ணிக்கை ${qty} மிகப் பெரியது. சரியா?`, `Qty ${qty} is very large. Is it correct?`))) return false;
    if (!(mrp > 0) && !(price > 0)) { if (!window.confirm(tr('MRP, விலை இரண்டுமே இல்லை — Cost கணக்கிட முடியாது (⚠️ எனக் காட்டும்). தொடரவா?', 'Both MRP and Price are missing — cost cannot be calculated (shown as ⚠️). Continue?'))) return false; }
    const design = v.design.trim() || '-', size = v.size.trim() || '-', colour = v.colour.trim() || '-';
    if (mode === 'add') {
      const date = v.date || todayStr();
      return run(b, { t: 'add', row: { item, design, size, colour, mrp, price, qty, date, note: v.note.trim() }, by: who }, tr(`➕ புதிய வரி: ${item} ${design} ${size} ${colour} × ${qty}`, `➕ New line: ${item} ${design} ${size} ${colour} × ${qty}`));
    }
    if (!line) return false;
    if (line.source === 'Manual') {
      return run(b, { t: 'editAdd', id: line.key, f: { item, design, size, colour, mrp, price, qty, note: v.note.trim(), date: v.date || line.date || todayStr() } }, tr(`✏️ கை என்ட்ரி திருத்தம்: ${item} ${design} ${size} × ${qty}`, `✏️ Manual entry edited: ${item} ${design} ${size} × ${qty}`));
    }
    const f: any = {};
    if (item !== line.item) f.item = item;
    if (design !== line.design) f.design = design;
    if (size !== line.size) f.size = size;
    if (colour !== line.colour) f.colour = colour;
    if (mrp !== line.mrp) f.mrp = mrp;
    if (price !== line.price) f.price = price;
    if (qty !== line.qty) { f.qty = qty + (line.sold || 0); f.qAsOn = b.asOn; }
    if (!Object.keys(f).length) { notify(tr('மாற்றம் எதுவும் இல்லை.', 'No changes.'), 'info'); return false; }
    return run(b, { t: 'edit', k: line.key, f, by: who }, tr(`✏️ திருத்தம்: ${labelOfKey(line.key) || line.item}${f.qty !== undefined ? ` எண்ணிக்கை ${line.qty}→${qty}` : ''}`, `✏️ Edited: ${labelOfKey(line.key) || line.item}${f.qty !== undefined ? ` Qty ${line.qty}→${qty}` : ''}`));
  };

  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!data || !ctx) return <Loading />;

  const early = cur && !cur.erpOnly && cur.erp ? ctx.transfers.filter(t => String(t.showroom_name || '').trim() === cur.erp && num(t.transferred_pieces) > 0 && String(t.transfer_date || '').slice(0, 10) <= cur.asOn).sort((a, b) => String(b.transfer_date).localeCompare(String(a.transfer_date))).slice(0, 25) : [];
  const forced = cur && !cur.erpOnly && cur.erp ? ctx.transfers.filter(t => ctx.sm.force[String(t.id)] && String(t.showroom_name || '').trim() === cur.erp) : [];
  const adjEdits = cur ? Object.entries(cur.adj.edits) : [];
  const adjDel = cur ? Object.entries(cur.adj.deleted) : [];
  const adjTotal = adjEdits.length + adjDel.length;
  const sizeLbl = (t: any) => { const s = String(t.size_details || ''); return s && s !== 'Opening Stock' ? s : ''; };

  const viewBtn = (k: View, label: string) => <button type="button" onClick={() => setView(k)} style={{ ...styles.secondaryBtn, background: view === k ? '#1e293b' : '#e2e8f0', color: view === k ? 'white' : '#475569', padding: '6px 12px', fontSize: 12 }}>{label}</button>;
  const smallBtn = { ...styles.secondaryBtn, padding: '4px 8px', fontSize: '12px' } as const;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={styles.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
          <h4 style={{ margin: 0 }}>{tr('🏬 ஷோரூம் இருப்பு — Busy + ERP + கைப் பதிவு (இருப்பு & மதிப்பு)', '🏬 Showroom Stock — Busy + ERP + Manual entry (Stock & Value)')}</h4>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setShowMap(v => !v)} style={styles.secondaryBtn}>{tr('🔗 Busy கடை ↔ ERP ஷோரூம்', '🔗 Busy shop ↔ ERP Showroom')}</button>
            <ShareBar compact doc={{ title: tr('ஷோரூம் இருப்பு — கடை வாரி', 'Showroom Stock — shop-wise'), subtitle: tr('Busy இருப்பு + ERP மாற்றம் (Busy தேதிக்குப் பிறகு) + கைப் பதிவு', 'Busy Stock + ERP Transfer (after the Busy date) + Manual entry'), headers: [tr('கடை', 'Shop'), tr('தேதி வரை', 'As On'), tr('Busy பீஸ்', 'Busy Pcs'), tr('Busy Cost ₹', 'Busy Cost ₹'), tr('ERP பீஸ்', 'ERP Pcs'), 'ERP Cost ₹', tr('கை பீஸ்', 'Manual Pcs'), tr('கை Cost ₹', 'Manual Cost ₹'), tr('மொத்த பீஸ்', 'Total Pcs'), tr('மொத்த Cost ₹', 'Total Cost ₹'), tr('MRP மதிப்பு ₹', 'MRP value ₹'), tr('Cost இல்லாத பீஸ்', 'Pcs without cost')], rows: rows.map(r => { const t = tot(r); return [r.name, r.asOn, pcs(r.busy.pcs), money(r.busy.cost), pcs(r.erp.pcs), money(r.erp.cost), pcs(r.man.pcs), money(r.man.cost), pcs(t.pcs), money(t.cost), money(t.mrp), pcs(t.noCost)]; }), footer: [`${tr('மொத்தம்', 'Total')} ${pcs(grand.pcs)} ${tr('பீஸ்', 'Pcs')} • Cost ₹${money(grand.cost)} • MRP ₹${money(grand.mrp)}`] }} />
          </div>
        </div>
        <p style={{ fontSize: '12px', color: '#64748b', margin: '0 0 8px 0' }}>{tr('Busy Cost = விற்பனை விலை −20% (இல்லையெனில் MRP × 50%). ERP மாற்றம், Busy "As On" தேதிக்குப் பிறகு (அல்லது "Busy-ல் இல்லை" என்று குறித்தவை) மட்டும் சேரும் — இரட்டிப்பாகாது. Busy வரிகளை ✏️ திருத்தலாம் / 🗑️ நீக்கலாம் — Busy file மாறாது, மாற்றங்களை எப்போதும் திரும்பப் பெறலாம்.', 'Busy Cost = Sales Price −20% (otherwise MRP × 50%). ERP transfers count only after the Busy "As On" date (or those marked "not in Busy") — so nothing is doubled. You can ✏️ edit / 🗑️ remove Busy rows — the Busy file is unchanged and changes can always be undone.')}{admin ? '' : tr(' (உங்கள் மாற்றங்கள் நிர்வாகி ஒப்புதலுக்குப் போகும்.)', ' (your changes go for Admin approval.)')}</p>
        {showMap && (
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 10, marginBottom: 10 }}>
            <div style={{ fontSize: '12px', color: '#475569', marginBottom: 6 }}>{tr('ஒவ்வொரு Busy கடைக்கும் அதற்குரிய ERP ஷோரூமைத் தேர்வு செய்யவும் (பெயர் ஒன்றாக இருந்தால் தானாகப் பொருந்தும்):', 'Select the matching ERP showroom for each Busy shop (it matches automatically when the names are the same):')}</div>
            {data.filter(b => !b.erpOnly).map(b => (
              <div key={b.shop} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4, flexWrap: 'wrap' }}>
                <b style={{ minWidth: 150 }}>{b.shop}</b> →
                <select aria-label={tr(`இஆர்பி ஷோரூம் ${b.shop}`, `ERP Showroom for ${b.shop}`)} value={erpNameFor(b.shop, ctx.sm.map, ctx.erpNames)} onChange={e => saveMap(b.shop, e.target.value)} style={{ ...styles.input, maxWidth: 240 }}>
                  <option value="">{tr('(இணைப்பு இல்லை)', '(no link)')}</option>
                  {ctx.erpNames.map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
            ))}
          </div>
        )}
        <TableWrap minWidth={1100}>
          <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('கடை', 'Shop'), tr('Busy தேதி வரை', 'Busy As On'), tr('Busy பீஸ்', 'Busy Pcs'), 'Busy Cost ₹', tr('ERP பீஸ்', 'ERP Pcs'), 'ERP Cost ₹', tr('கை பீஸ்', 'Manual Pcs'), tr('கை Cost ₹', 'Manual Cost ₹'), tr('மொத்த பீஸ்', 'Total Pcs'), tr('மொத்த Cost ₹', 'Total Cost ₹'), tr('MRP மதிப்பு ₹', 'MRP value ₹'), tr('Cost இல்லை', 'No cost'), ''].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.length === 0 ? <EmptyRow cols={13} text={tr('Busy இருப்பு இன்னும் ஏற்றப்படவில்லை; ERP ஷோரூமும் இல்லை.', 'Busy stock has not been uploaded yet, and there is no ERP showroom.')} /> : rows.map(r => { const t = tot(r); return (
              <tr key={r.key} style={{ borderBottom: '1px solid #e2e8f0', background: sel === r.key ? '#eff6ff' : undefined }}>
                <td style={styles.td}><b>{r.name}</b></td><td style={styles.td}>{r.asOn}</td>
                <td style={styles.td}>{pcs(r.busy.pcs)}</td><td style={styles.td}>₹{money(r.busy.cost)}</td>
                <td style={styles.td}>{pcs(r.erp.pcs)}</td><td style={styles.td}>₹{money(r.erp.cost)}</td>
                <td style={styles.td}>{pcs(r.man.pcs)}</td><td style={styles.td}>₹{money(r.man.cost)}</td>
                <td style={{ ...styles.td, fontWeight: 'bold', color: '#059669' }}>{pcs(t.pcs)}</td>
                <td style={{ ...styles.td, fontWeight: 'bold' }}>₹{money(t.cost)}</td>
                <td style={styles.td}>₹{money(t.mrp)}</td>
                <td style={{ ...styles.td, color: t.noCost ? '#b45309' : '#64748b' }}>{t.noCost ? `⚠️ ${t.noCost} Pcs` : '-'}</td>
                <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                  <button type="button" onClick={() => { setSel(r.key); setQ(''); setView('lines'); }} style={smallBtn}>{tr('விவரம் →', 'Details →')}</button>{' '}
                  <button type="button" aria-label={tr(`பதிவு ${r.name}`, `Entry ${r.name}`)} onClick={() => { setSel(r.key); setQ(''); setView('lines'); setForm({ mode: 'add' }); }} style={{ ...smallBtn, background: '#dcfce7', color: '#166534' }}>{tr('➕ பதி', '➕ Entry')}</button>
                  {r.erpOnly && t.pcs === 0 && <>{' '}<button type="button" aria-label={tr(`ஷோரூமை நீக்கு ${r.shop}`, `Delete showroom ${r.shop}`)} onClick={() => delShowroom(r)} style={{ ...smallBtn, background: '#fee2e2', color: '#991b1b' }}>{tr('🗑️ நீக்கு', '🗑️ Remove')}</button></>}
                </td>
              </tr>
            ); })}
            {rows.length > 0 && (
              <tr style={{ background: '#f1f5f9', fontWeight: 'bold' }}>
                <td style={styles.td}>{tr('மொத்தம் (எல்லா ஷோரூம்)', 'Total (all showrooms)')}</td><td style={styles.td}></td><td style={styles.td} colSpan={6}></td>
                <td style={styles.td}>{pcs(grand.pcs)}</td><td style={styles.td}>₹{money(grand.cost)}</td><td style={styles.td}>₹{money(grand.mrp)}</td>
                <td style={styles.td}>{grand.noCost ? `⚠️ ${grand.noCost} Pcs` : '-'}</td><td style={styles.td}></td>
              </tr>
            )}
          </tbody>
        </TableWrap>
        {grand.noCost > 0 && <div style={{ fontSize: '12px', color: '#92400e', marginTop: 6 }}>{tr('⚠️ Cost இல்லாத பீஸ் (MRP, விற்பனை விலை இல்லை அல்லது ERP Costing இல்லை) மொத்தத்தில் சேரவில்லை. வரியை ✏️ திருத்தி MRP / விலை போடலாம்.', '⚠️ Pcs without cost (no MRP / sales price, or no ERP costing) are not in the total. Edit the row with ✏️ to add MRP / price.')}</div>}
      </div>

      {cur && (
        <div style={styles.card}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
            <h4 style={{ margin: 0 }}>📦 {nameOf(cur)}</h4>
            <span style={{ fontSize: 12, color: '#64748b' }}>{lines.length} {tr('வரிகள்', 'rows')} • {pcs(sumLines(lines).pcs)} {tr('பீஸ்', 'Pcs')} • Cost ₹{money(sumLines(lines).cost)} • MRP ₹{money(sumLines(lines).mrp)}</span>
            <button type="button" onClick={() => setForm({ mode: 'add' })} style={{ ...styles.primaryBtn, background: '#059669', marginLeft: 'auto' }}>{tr('➕ புதிய வரி (பதிவு)', '➕ New row (Entry)')}</button>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
            {viewBtn('lines', tr('📋 வரிகள் (திருத்து / நீக்கு)', '📋 Rows (Edit / Delete)'))}{viewBtn('items', tr('🧾 பொருள் வாரி', '🧾 By Item'))}{viewBtn('sizes', tr('📏 சைஸ் வாரி', '📏 By Size'))}{viewBtn('alerts', tr(`⚠️ கவனிக்க (${alerts.length})`, `⚠️ Alerts (${alerts.length})`))}
          </div>

          {cur.unmatchedSales > 0 && <div style={{ fontSize: 12, color: '#92400e', marginBottom: 6 }}>{tr(`ℹ️ ${cur.unmatchedSales} Busy விற்பனை வரிகள் எந்த இருப்பு வரியுடனும் பொருந்தவில்லை (புதிதாக ERP-யிலிருந்து வந்த பொருளின் விற்பனையாக இருக்கலாம்).`, `ℹ️ ${cur.unmatchedSales} Busy sales rows match no stock row (they may be sales of items newly sent from the ERP).`)}</div>}
          {cur.staleQty.length > 0 && (
            <div style={{ fontSize: 12, color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 6, padding: 8, marginBottom: 8 }}>
              {tr(`⚠️ ${cur.staleQty.length} எண்ணிக்கைத் திருத்தங்கள் பழைய Busy ஏற்றத்துக்கு உரியவை — புதிய ஏற்றத்தின் எண்ணிக்கையே பயன்படுத்தப்படுகிறது. (பொருள் / டிசைன் / MRP / விலை திருத்தங்கள் தொடர்கின்றன.) கீழே "கை மாற்றங்கள்" பட்டியலில் அவற்றை நீக்கலாம்.`, `⚠️ ${cur.staleQty.length} qty edit(s) belong to an older Busy upload — the new upload's qty is used. (Item / Design / MRP / Price edits continue.) You can remove them in the "Manual changes" list below.`)}
            </div>
          )}

          {view === 'lines' && (
            <>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
                <input placeholder={tr('🔍 பொருள் / டிசைன் / நிறம் / சைஸ் / பிசி / இஆர்பி...', '🔍 Item / Design / Colour / Size / Busy / ERP...')} value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, maxWidth: 280 }} />
                <span style={{ fontSize: 12, color: '#64748b' }}>{shown.length} {tr('வரிகள்', 'rows')} • {pcs(shownSum.pcs)} {tr('பீஸ்', 'Pcs')} • Cost ₹{money(shownSum.cost)} • MRP ₹{money(shownSum.mrp)}</span>
                <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                  <button type="button" onClick={() => downloadCsv(`showroom-stock-${cur.adjKey.replace(/[^a-z0-9]+/gi, '-')}.csv`, [['Source', 'Item', 'Design', 'Size', 'Colour', 'MRP', 'Price', 'Qty', 'Cost/Pc', 'Cost Value', 'MRP Value', 'Basis'], ...shown.map(l => [l.source, l.item, l.design, l.size, l.colour, l.mrp, l.price, l.qty, Math.round(l.unit * 100) / 100, Math.round(l.qty * l.unit), Math.round(l.qty * l.mrp), l.basis])])} style={styles.secondaryBtn}>{tr(`⬇️ CSV`, `⬇️ CSV`)}</button>
                  <ShareBar compact doc={{ title: `${tr('ஷோரூம் இருப்பு', 'Showroom Stock')} — ${nameOf(cur)}`, headers: [tr('மூலம்', 'Source'), tr('பொருள்', 'Item'), tr('டிசைன்', 'Design'), tr('சைஸ்', 'Size'), tr('நிறம்', 'Colour'), 'MRP', tr('விலை', 'Price'), tr('எண்ணிக்கை', 'Qty'), 'Cost ₹', tr('MRP மதிப்பு ₹', 'MRP value ₹')], rows: shown.slice(0, 1500).map(l => [l.source, l.item, l.design, l.size, l.colour, l.mrp, l.price, pcs(l.qty), money(l.qty * l.unit), money(l.qty * l.mrp)]), footer: [`${pcs(shownSum.pcs)} ${tr('பீஸ்', 'Pcs')} • Cost ₹${money(shownSum.cost)} • MRP ₹${money(shownSum.mrp)}${shown.length > 1500 ? tr(' • (முதல் 1500 வரிகள்)', ' • (first 1500 rows)') : ''}`] }} />
                </div>
              </div>
              <TableWrap minWidth={1060}>
                <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('மூலம்', 'Source'), tr('பொருள்', 'Item'), tr('டிசைன்', 'Design'), tr('சைஸ்', 'Size'), tr('நிறம்', 'Colour'), 'MRP', tr('விலை', 'Price'), tr('எண்ணிக்கை', 'Qty'), 'Cost/Pc', tr('Cost மதிப்பு', 'Cost value'), tr('MRP மதிப்பு', 'MRP value'), tr('அடிப்படை', 'Basis'), tr('திருத்து / நீக்கு', 'Edit / Delete')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
                <tbody>
                  {shown.length === 0 ? <EmptyRow cols={13} text={tr('வரிகள் இல்லை — ➕ புதிய வரி மூலம் சேர்க்கலாம்.', 'No rows — add one with ➕ New row.')} /> : shown.slice(0, MAX_ROWS).map(l => (
                    <tr key={l.source + l.key} data-line={l.key} style={{ borderBottom: '1px solid #e2e8f0', background: l.source === 'ERP' ? '#faf5ff' : l.source === 'Manual' ? '#f0fdf4' : l.edited ? '#fffbeb' : undefined }}>
                      <td style={styles.td}><b style={{ color: l.source === 'ERP' ? '#6d28d9' : l.source === 'Manual' ? '#166534' : '#0369a1' }}>{l.source === 'Manual' ? tr('கை', 'Manual') : l.source}</b></td>
                      <td style={styles.td}><b>{l.item}</b></td><td style={styles.td}>{l.design}</td><td style={styles.td}>{l.size}</td><td style={styles.td}>{l.colour}</td>
                      <td style={styles.td}>{l.mrp ? `₹${l.mrp}` : '-'}</td><td style={styles.td}>{l.price ? `₹${l.price}` : '-'}</td>
                      <td style={{ ...styles.td, fontWeight: 'bold', color: l.qty < 0 ? '#dc2626' : undefined }}>{pcs(l.qty)}</td>
                      <td style={styles.td}>{l.missing ? '⚠️' : `₹${money(l.unit)}`}</td>
                      <td style={styles.td}>{l.missing ? '⚠️' : `₹${money(l.qty * l.unit)}`}</td><td style={styles.td}>₹{money(l.qty * l.mrp)}</td>
                      <td style={{ ...styles.td, fontSize: 11, color: '#64748b' }}>{l.basis}{l.date ? ` • ${fmtDate(l.date)}` : ''}</td>
                      <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                        {l.source === 'ERP' ? <span style={{ fontSize: 11, color: '#6d28d9' }} title={tr("ERP மாற்ற வரிகளை Ready Stock பக்கத்தின் கீழுள்ள 'Showroom Transfer, Sale & Opening Log'-ல் திருத்தவும் / நீக்கவும்", "Edit / delete ERP transfer rows in 'Showroom Transfer, Sale & Opening Log' at the bottom of the Ready Stock page")}>{tr('Log-ல்', 'In Log')}</span> : (
                          <>
                            <button type="button" aria-label={tr(`திருத்து ${l.item} ${l.size}`, `Edit ${l.item} ${l.size}`)} onClick={() => setForm({ mode: 'edit', line: l })} style={smallBtn}>✏️</button>{' '}
                            <button type="button" aria-label={tr(`நீக்கு ${l.item} ${l.size}`, `Delete ${l.item} ${l.size}`)} onClick={() => delLine(cur, l)} style={styles.dangerBtn}>🗑️</button>
                            {l.source === 'Busy' && l.edited && <>{' '}<button type="button" aria-label={tr(`செயல்தவிர் ${l.item} ${l.size}`, `Undo ${l.item} ${l.size}`)} title={tr('Busy மூலத்துக்குத் திரும்பு', 'Revert to Busy original')} onClick={() => run(cur, { t: 'undo', k: l.key }, tr(`↩ மீட்பு: ${labelOfKey(l.key)}`, `↩ Restored: ${labelOfKey(l.key)}`))} style={smallBtn}>↩</button></>}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
              {shown.length > MAX_ROWS && <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>{tr(`முதல் ${MAX_ROWS} வரிகள் மட்டும் காட்டப்படுகின்றன — தேடுங்கள் அல்லது ⬇️ CSV-ல் முழுவதும் பெறுங்கள்.`, `Only the first ${MAX_ROWS} rows are shown — search, or get everything with ⬇️ CSV.`)}</div>}
            </>
          )}

          {view === 'items' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: '#64748b' }}>{byItems.length} {tr('பொருள் / டிசைன் • Cost மதிப்பு அதிகமானவை முதலில்', 'Item/Design • highest cost value first')}</span>
                <button type="button" style={styles.secondaryBtn} onClick={() => downloadCsv('showroom-items.csv', [['Item', 'Design', 'Sizes', 'Pcs', 'Cost', 'MRP Value'], ...byItems.map(x => [x.item, x.design, x.sizes.size, x.pcs, Math.round(x.cost), Math.round(x.mrp)])])}>{tr(`⬇️ CSV`, `⬇️ CSV`)}</button>
              </div>
              <TableWrap minWidth={700}>
                <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('பொருள்', 'Item'), tr('டிசைன்', 'Design'), tr('சைஸ் எண்ணிக்கை', 'No. of sizes'), tr('பீஸ்', 'Pcs'), tr('Cost மதிப்பு ₹', 'Cost value ₹'), tr('MRP மதிப்பு ₹', 'MRP value ₹')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
                <tbody>{byItems.length === 0 ? <EmptyRow cols={6} text={tr('வரிகள் இல்லை.', 'No rows.')} /> : byItems.slice(0, 200).map((x, i) => <tr key={i}><td style={styles.td}><b>{x.item}</b></td><td style={styles.td}>{x.design}</td><td style={styles.td}>{x.sizes.size}</td><td style={styles.td}>{pcs(x.pcs)}</td><td style={styles.td}>₹{money(x.cost)}</td><td style={styles.td}>₹{money(x.mrp)}</td></tr>)}</tbody>
              </TableWrap>
              {byItems.length > 200 && <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>{tr('முதல் 200 மட்டும் — முழுவதும் ⬇️ CSV.', 'First 200 only — everything via ⬇️ CSV.')}</div>}
            </>
          )}

          {view === 'sizes' && (
            <TableWrap minWidth={600}>
              <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('சைஸ்', 'Size'), tr('வரிகள்', 'Rows'), tr('பீஸ்', 'Pcs'), tr('Cost மதிப்பு ₹', 'Cost value ₹'), tr('MRP மதிப்பு ₹', 'MRP value ₹')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
              <tbody>{bySizes.length === 0 ? <EmptyRow cols={5} text={tr('வரிகள் இல்லை.', 'No rows.')} /> : bySizes.map(x => <tr key={x.size}><td style={styles.td}><b>{x.size}</b></td><td style={styles.td}>{x.items}</td><td style={styles.td}>{pcs(x.pcs)}</td><td style={styles.td}>₹{money(x.cost)}</td><td style={styles.td}>₹{money(x.mrp)}</td></tr>)}</tbody>
            </TableWrap>
          )}

          {view === 'alerts' && (
            <>
              <div style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>{tr('சரிபார்க்க வேண்டிய வரிகள். 🗑️/✏️ "வரிகள்" தாவலில் திருத்தலாம்.', 'Rows that need checking. Edit them with 🗑️/✏️ in the Rows tab.')}</div>
              <TableWrap minWidth={760}>
                <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('வகை', 'Type'), tr('மூலம்', 'Source'), tr('பொருள்', 'Item'), tr('டிசைன்', 'Design'), tr('சைஸ்', 'Size'), tr('நிறம்', 'Colour'), tr('எண்ணிக்கை', 'Qty'), 'MRP', tr('விலை', 'Price')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
                <tbody>{alerts.length === 0 ? <EmptyRow cols={9} text={tr('✅ கவனிக்க வேண்டியவை எதுவும் இல்லை.', '✅ Nothing needs attention.')} /> : alerts.slice(0, 200).map((a, i) => <tr key={i}><td style={styles.td}>{a.kind}</td><td style={styles.td}>{a.l.source}</td><td style={styles.td}><b>{a.l.item}</b></td><td style={styles.td}>{a.l.design}</td><td style={styles.td}>{a.l.size}</td><td style={styles.td}>{a.l.colour}</td><td style={styles.td}>{pcs(a.l.qty)}</td><td style={styles.td}>{a.l.mrp || '-'}</td><td style={styles.td}>{a.l.price || '-'}</td></tr>)}</tbody>
              </TableWrap>
              {alerts.length > 200 && <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>{tr('முதல் 200 மட்டும் காட்டப்படுகின்றன.', 'Only the first 200 are shown.')}</div>}
            </>
          )}

          {(adjTotal > 0 || cur.orphans.length > 0 || cur.notCounted.length > 0) && (
            <div style={{ marginTop: 14, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 10 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
                <b>{tr(`🛠️ கை மாற்றங்கள் (${adjEdits.length} திருத்தம் • ${adjDel.length} நீக்கம்)`, `🛠️ Manual changes (${adjEdits.length} edits • ${adjDel.length} removals)`)}</b>
                {adjTotal > 0 && <button type="button" style={{ ...styles.dangerBtn, marginLeft: 'auto' }} onClick={() => { if (window.confirm(tr('இந்தக் கடையின் எல்லாத் திருத்தங்கள் / நீக்கங்களையும் அழித்து Busy மூலத்துக்குத் திரும்பவா? (கைப் பதிவு வரிகள் அழியாது)', 'Clear all edits / removals of this shop and go back to the Busy original? (Manual entry rows are kept)'))) run(cur, { t: 'clear' }, tr('↩ எல்லா மாற்றங்களும் அழிப்பு', '↩ Clear all changes')); }}>{tr('↩ எல்லாவற்றையும் Busy மூலத்துக்குத் திருப்பு', '↩ Revert everything to the Busy original')}</button>}
              </div>
              {adjEdits.map(([k, e]) => (
                <div key={k} style={{ fontSize: 12, display: 'flex', gap: 8, alignItems: 'center', padding: '2px 0' }}>
                  ✏️ {labelOfKey(k)} — {[e.item && `Item→${e.item}`, e.design && `Design→${e.design}`, e.size && `Size→${e.size}`, e.colour && `Colour→${e.colour}`, e.mrp !== undefined && `MRP→${e.mrp}`, e.price !== undefined && `Price→${e.price}`, e.qty !== undefined && `Qty→${e.qty}${e.qAsOn === cur.asOn ? '' : tr(' (பழைய ஏற்றம்)', ' (old upload)')}`].filter(Boolean).join(', ')}
                  <button type="button" style={smallBtn} onClick={() => run(cur, { t: 'undo', k }, tr(`↩ மீட்பு: ${labelOfKey(k)}`, `↩ Restored: ${labelOfKey(k)}`))}>{tr('↩ மீட்டெடு', '↩ Restore')}</button>
                </div>
              ))}
              {adjDel.map(([k, d]) => (
                <div key={k} style={{ fontSize: 12, display: 'flex', gap: 8, alignItems: 'center', padding: '2px 0' }}>
                  🗑️ {d.label || labelOfKey(k)} <span style={{ color: '#64748b' }}>({d.by})</span>
                  <button type="button" style={smallBtn} aria-label={tr(`மீட்டெடு ${labelOfKey(k)}`, `Restore ${labelOfKey(k)}`)} onClick={() => run(cur, { t: 'undo', k }, tr(`↩ மீட்பு: ${labelOfKey(k)}`, `↩ Restored: ${labelOfKey(k)}`))}>{tr('↩ மீட்டெடு', '↩ Restore')}</button>
                </div>
              ))}
              {cur.orphans.length > 0 && (
                <div style={{ fontSize: 12, color: '#92400e', marginTop: 6 }}>
                  {tr(`ℹ️ ${cur.orphans.length} மாற்றங்கள் இப்போதைய Busy file-ல் இல்லாத வரிகளுக்கு உரியவை (பயன்படவில்லை).`, `ℹ️ ${cur.orphans.length} changes belong to rows not in the current Busy file (unused).`)}{' '}
                  <button type="button" style={smallBtn} onClick={() => run(cur, { t: 'drop', keys: cur.orphans }, tr('🧹 பயன்படாத மாற்றங்கள் அழிப்பு', '🧹 Clear unused changes'))}>{tr('🧹 அழி', '🧹 Clear')}</button>
                </div>
              )}
              {cur.notCounted.length > 0 && (
                <div style={{ marginTop: 6 }}>
                  <div style={{ fontSize: 12, color: '#92400e' }}>{tr(`⚠️ கைப் பதிவு (Busy தேதி ${cur.asOn}-க்கு முன் / அன்று) — Busy-ல் ஏற்கனவே இருக்கலாம் என்பதால் கூட்டப்படவில்லை. Busy-ல் இல்லை என்றால் குறியிடவும்:`, `⚠️ Manual entry (on or before the Busy date ${cur.asOn}) — not added, since it may already be in Busy. Tick it if it is not in Busy:`)}</div>
                  {cur.notCounted.map((r: AdjAdded) => (
                    <label key={r.id} style={{ display: 'flex', gap: 8, fontSize: 12, padding: '2px 0', alignItems: 'center' }}>
                      <input type="checkbox" aria-label={`${tr('கூட்டவும்', 'Include')} ${r.item}`} checked={!!r.force} onChange={e => run(cur, { t: 'force', id: r.id, on: e.target.checked }, tr(`கை என்ட்ரி கூட்டு: ${r.item}`, `Manual entry added: ${r.item}`))} />
                      {fmtDate(r.date)} • {r.item} {r.design} {r.size} {r.colour} • <b>{tr(`${pcs(r.qty)} பீஸ்`, `${pcs(r.qty)} Pcs`)}</b>
                      <button type="button" style={smallBtn} onClick={() => run(cur, { t: 'delAdd', id: r.id }, tr(`🗑️ கை என்ட்ரி நீக்கம்: ${r.item}`, `🗑️ Manual entry removed: ${r.item}`))}>🗑️</button>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          {cur.erp && !cur.erpOnly && (
            <div style={{ marginTop: 14, background: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: 8, padding: 10 }}>
              <b>{tr(`🔗 ERP மாற்றம் (Busy தேதி ${cur.asOn}-க்கு முன் / அன்று):`, `🔗 ERP Transfer (on or before the Busy date ${cur.asOn}):`)}</b>
              <div style={{ fontSize: 12, color: '#64748b', margin: '4px 0 6px' }}>{tr('இவை Busy-ல் ஏற்கனவே ஏறியதாகக் கருதப்பட்டுள்ளன. கடை Busy-ல் இன்னும் ஏற்றாத மாற்றம் இருந்தால் குறியிடவும் — அது கூடுதலாகச் சேரும்.', 'These are assumed to be already in Busy. Tick any transfer the shop has not yet entered in Busy — it will be added on top.')}</div>
              {early.length === 0 && forced.length === 0 && <div style={{ fontSize: 12 }}>{tr('அத்தகைய மாற்றம் இல்லை.', 'No such transfers.')}</div>}
              {[...forced, ...early.filter(t => !ctx.sm.force[String(t.id)])].map(t => (
                <label key={t.id} style={{ display: 'flex', gap: 8, fontSize: 12, padding: '2px 0', cursor: 'pointer' }}>
                  <input type="checkbox" aria-label={`${tr('Busy-ல் இல்லை', 'Not in Busy')} ${t.challan_no}`} checked={!!ctx.sm.force[String(t.id)]} onChange={e => toggleForce(String(t.id), e.target.checked)} />
                  {fmtDate(String(t.transfer_date || '').slice(0, 10))} • {t.challan_no} • {t.model_name} {t.design_no} {t.color} {sizeLbl(t)} • <b>{t.transferred_pieces} {tr('பீஸ்', 'Pcs')}</b> — {tr('Busy-ல் இல்லை → கூட்டவும்', 'not in Busy → include')}
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      {form && cur && <LineForm key={form.mode + (form.line?.key || '')} b={cur} mode={form.mode} line={form.line} onClose={() => setForm(null)} onSubmit={async v => { if (await submitForm(cur, v, form.mode, form.line)) setForm(null); }} />}
    </div>
  );
}

function LineForm({ b, mode, line, onClose, onSubmit }: { b: ShopBuilt; mode: 'add' | 'edit'; line?: SLine; onClose: () => void; onSubmit: (v: FormVals) => Promise<void> }) {
  const [v, setV] = useState<FormVals>({
    item: line?.item || '', design: line && line.design !== '-' ? line.design : '', size: line && line.size !== '-' ? line.size : '', colour: line && line.colour !== '-' ? line.colour : '',
    mrp: line?.mrp ? String(line.mrp) : '', price: line?.price ? String(line.price) : '', qty: line ? String(line.qty) : '', date: line?.date || todayStr(), note: line?.note || ''
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof FormVals, val: string) => setV(p => ({ ...p, [k]: val }));
  const isManual = mode === 'add' || line?.source === 'Manual';
  const inp = (label: string, k: keyof FormVals, extra?: { type?: string; list?: string; hint?: string }) => (
    <div>
      <label style={styles.label}>{label}</label>
      <input aria-label={label} type={extra?.type || 'text'} list={extra?.list} value={v[k]} onChange={e => set(k, e.target.value)} style={styles.input} />
      {extra?.hint && <div style={{ fontSize: 11, color: '#64748b', marginTop: 3 }}>{extra.hint}</div>}
    </div>
  );
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000, padding: 16 }}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'white', padding: 20, borderRadius: 10, maxWidth: 560, width: '100%', maxHeight: '90vh', overflowY: 'auto' }}>
        <h4 style={{ margin: '0 0 4px 0' }}>{mode === 'add' ? tr('➕ புதிய ஷோரூம் வரி', '➕ New Showroom row') : tr('✏️ வரியைத் திருத்து', '✏️ Edit row')} — {nameOf(b)}</h4>
        <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
          {mode === 'add' ? tr('Busy-ல் இல்லாத புதிய பொருளை இங்கே சேர்க்கவும். (ERP-யிலிருந்து அனுப்பிய பொருளை "Ready Stock → Transfer" மூலம் அனுப்பவும்.)', 'Add here a new item that is not in Busy. (Send items made in the ERP via "Ready Stock → Transfer".)') : line?.source === 'Busy' ? tr('Busy file மாறாது; உங்கள் திருத்தம் தனியாகச் சேமிக்கப்படும் — ↩ மூலம் திரும்பப் பெறலாம்.', 'The Busy file is unchanged; your edit is saved separately — undo it with ↩.') : tr('கைப் பதிவு வரி.', 'Manual entry row.')}
        </div>
        <datalist id="sz-hints">{SIZE_HINTS.map(s => <option key={s} value={s} />)}</datalist>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
          {inp(tr('பொருள் பெயர் *', 'Item name *'), 'item')}{inp(tr('டிசைன்', 'Design'), 'design')}{inp(tr('சைஸ்', 'Size'), 'size', { list: 'sz-hints' })}{inp(tr('நிறம்', 'Colour'), 'colour')}
          {inp('MRP ₹', 'mrp', { type: 'number' })}{inp(tr('விற்பனை விலை ₹', 'Sales Price ₹'), 'price', { type: 'number', hint: tr('இல்லையெனில் Cost = MRP × 50%', 'otherwise Cost = MRP × 50%') })}
          {inp(tr('எண்ணிக்கை (பீஸ்) *', 'Qty (Pcs) *'), 'qty', { type: 'number' })}
          {isManual && inp(tr('தேதி', 'Date'), 'date', { type: 'date', hint: b.asOn ? tr(`Busy தேதி ${b.asOn}-க்குப் பிறகு இருந்தால் மட்டும் கூட்டப்படும்`, `Added only if after the Busy date ${b.asOn}`) : undefined })}
        </div>
        {isManual && <div style={{ marginTop: 10 }}>{inp(tr('குறிப்பு', 'Note'), 'note')}</div>}
        <div style={{ display: 'flex', gap: 8, marginTop: 14, justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose} style={styles.secondaryBtn}>{tr('ரத்து', 'Cancel')}</button>
          <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await onSubmit(v); } finally { setBusy(false); } }} style={styles.successBtn}>{busy ? tr('சேமிக்கிறது...', 'Saving...') : mode === 'add' ? tr('💾 சேர்', '💾 Add') : tr('💾 சேமி', '💾 Save')}</button>
        </div>
      </div>
    </div>
  );
}
