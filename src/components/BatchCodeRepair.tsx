import { useState } from 'react';
import { supabase, fetchAll, errMsg } from '../lib/supabase';
import { num } from '../lib/helpers';
import { readJson, writeJson, withKvRetry } from '../lib/masterStore';
import { loadBatchNames, saveBatchNames, deleteBatchName } from '../lib/batchNames';
import { loadSizeLedger, saveSizeUpdates, scaleTo, fmtSizes, type SizeMap } from '../lib/sizeLedger';
import { loadStockCats, saveStockCats, catLabel, catOf } from '../lib/stockCat';
import { loadSlipsAll, saveSlipsAll } from '../lib/packingSlip';
import { logAction } from '../lib/audit';
import { isOffline, OFFLINE_MSG } from '../lib/net';
import { notify, styles } from './ui';
import { tr } from '../lib/i18n';

/** item = Model + Design (spelling differences such as "COAT FEEDING" / "COATFEEDING" count as the same item) */
const itemKey = (model: string, design: string) => `${model}|${design}`.toUpperCase().replace(/[^A-Z0-9|஀-௿]+/g, '');

interface Item { key: string; model: string; design: string; ids: number[]; pcs: number; models: Set<string>; designs: Set<string> }
interface Group { code: string; items: Item[]; name: string; sizes?: SizeMap; cat: string; owner: number }

/** the item a Local Name most likely belongs to: most words of its Design + Model found in the name ("MUM-C-002 FRILL NIGHTY" → Nighty FRILL, not Nighty PIPING); a tie keeps the first */
const guessOwner = (name: string, items: Item[]): number => {
  const words = (s: string) => String(s || '').toUpperCase().replace(/[^A-Z]+/g, ' ').split(' ').filter(w => w.length > 2);
  const n = ` ${words(name).join(' ')} `;
  const score = (it: Item) => words(it.design).filter(w => n.includes(` ${w} `)).length * 2 + words(it.model).filter(w => n.includes(` ${w} `)).length;
  let best = 0; items.forEach((it, i) => { if (score(it) > score(items[best])) best = i; });
  return best;
};

/**
 * 🔧 One batch code used by two or more DIFFERENT items (old opening-stock codes were random 4-digit numbers and repeated).
 * Lists every such code first; nothing changes until the Admin presses "Fix". Each extra item gets its own new code
 * (CODE-B, CODE-C …) in Ready Stock, Showroom transfers and Packing Slips; the Local Name stays with the item chosen.
 */
export default function BatchCodeRepair({ onDone }: { onDone: () => void }) {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState(false);

  const scan = async () => {
    setBusy(tr('சோதிக்கிறது...', 'Checking...'));
    try {
      const [rows, names, ledger, cats] = await Promise.all([
        fetchAll('pommys_ready_stock', 'id,batch_code,model_name,design_no,ready_pieces'), loadBatchNames().catch(() => ({} as Record<string, string>)),
        loadSizeLedger().catch(() => ({} as Record<string, SizeMap>)), loadStockCats().catch(() => ({}))
      ]);
      const by = new Map<string, Map<string, Item>>();
      rows.forEach((r: any) => {
        const code = String(r.batch_code || ''); if (!code) return;
        const k = itemKey(r.model_name || '', r.design_no || '-');
        const m = by.get(code) || new Map<string, Item>();
        const it = m.get(k) || { key: k, model: String(r.model_name || ''), design: String(r.design_no || '-'), ids: [], pcs: 0, models: new Set<string>(), designs: new Set<string>() };
        it.ids.push(num(r.id)); it.pcs += Math.max(0, Math.floor(num(r.ready_pieces))); it.models.add(String(r.model_name || '')); it.designs.add(String(r.design_no ?? '-'));
        m.set(k, it); by.set(code, m);
      });
      const out: Group[] = [];
      by.forEach((m, code) => {
        if (m.size < 2) return;
        const items = Array.from(m.values()).sort((a, b) => Math.min(...a.ids) - Math.min(...b.ids)); // the first-entered item keeps the code
        const name = names[code] || '';
        out.push({ code, items, name, sizes: ledger[code], cat: catOf(cats as any, code), owner: name ? guessOwner(name, items) : 0 });
      });
      setGroups(out.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })));
      setOpen(true);
    } catch (e: any) { notify(tr('சோதிக்க முடியவில்லை: ', 'Could not check: ') + errMsg(e), 'err'); }
    finally { setBusy(''); }
  };

  const fixAll = async () => {
    if (!groups?.length) return;
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    if (!window.confirm(tr(`${groups.length} பேட்ச் கோடுகளில் கூடுதல் item-களுக்குப் புதிய கோடு கொடுக்கப்படும் (Ready Stock, ஷோரூம் அனுப்பீடு, Packing Slip). தொடரவா?`, `Extra items of ${groups.length} batch codes get their own new code (Ready Stock, Showroom transfers, Packing Slips). Continue?`))) return;
    let done = 0; const log: string[] = [];
    try {
      const [rows, trf] = await Promise.all([fetchAll('pommys_ready_stock', 'batch_code'), fetchAll('pommys_showroom_transfers', 'id,batch_code,model_name,design_no').catch(() => [] as any[])]);
      const used = new Set<string>([...rows.map((r: any) => String(r.batch_code || '')), ...trf.map((r: any) => String(r.batch_code || ''))]);
      const sizeUp: Record<string, SizeMap | null> = {}; const nameUp: Record<string, string> = {}; const nameDel: string[] = []; const catUp: Record<string, any> = {};
      const recode = new Map<string, string>(); // `${code}|${itemKey}` → new code
      for (const g of groups) {
        setBusy(`${g.code} (${done + 1} / ${groups.length})`);
        const total = g.items.reduce((a, it) => a + it.pcs, 0);
        const codes: string[] = [];
        for (let i = 0; i < g.items.length; i++) {
          const it = g.items[i];
          if (i === 0) { codes.push(g.code); continue; }
          let c = ''; for (let k = 1; k < 26 && !c; k++) { const t = `${g.code}-${String.fromCharCode(65 + k)}`; if (!used.has(t)) c = t; }
          if (!c) c = `${g.code}-${Date.now().toString(36).toUpperCase()}`;
          used.add(c); codes.push(c); recode.set(`${g.code}|${it.key}`, c);
          const { error } = await supabase.from('pommys_ready_stock').update({ batch_code: c }).in('id', it.ids);
          if (error) throw error;
          const tids = trf.filter((t: any) => t.batch_code === g.code && itemKey(t.model_name || '', t.design_no || '-') === it.key).map((t: any) => t.id);
          if (tids.length) { const { error: te } = await supabase.from('pommys_showroom_transfers').update({ batch_code: c }).in('id', tids); if (te) throw te; }
          if (g.cat) catUp[c] = g.cat;
        }
        // sizes: the code's one size list was shared by all its items – every item keeps that same size spread for its own pieces
        if (g.sizes && Object.keys(g.sizes).length && total > 0) g.items.forEach((it, i) => { sizeUp[codes[i]] = it.pcs > 0 ? scaleTo(g.sizes!, it.pcs) : null; });
        // Local Name: stays only with the chosen item
        if (g.name && g.owner > 0) { nameUp[codes[g.owner]] = g.name; nameDel.push(g.code); }
        log.push(`${g.code}: ${g.items.map((it, i) => `${it.model} ${it.design} → ${codes[i]}`).join(', ')}`);
        done++;
      }
      await saveSizeUpdates(sizeUp);
      if (Object.keys(catUp).length) await saveStockCats(catUp);
      if (Object.keys(nameUp).length) await saveBatchNames(nameUp);
      for (const c of nameDel) await deleteBatchName(c, [tr('பேட்ச் கோடு பிரிப்பு', 'Batch code split')]).catch(() => undefined);
      // Packing Slips: lines of a moved item point to its new code (so Edit / Return touch the right stock)
      await withKvRetry(async () => {
        const all = await loadSlipsAll(); let n = 0;
        all.forEach(s => s.lines.forEach(l => { const c = recode.get(`${l.batch}|${itemKey(l.model, l.design)}`); if (c) { l.batch = c; n++; } }));
        if (n) await saveSlipsAll(all);
      });
      await withKvRetry(async () => { const a = await readJson<any>('catalog/audit/batch-split.json'); a[new Date().toISOString()] = log; await writeJson('catalog/audit/batch-split.json', a); });
      logAction(`Batch code split: ${done} codes`);
      notify(tr(`✅ ${done} பேட்ச் கோடுகள் பிரிக்கப்பட்டன. ஒவ்வொரு item-க்கும் இப்போது தனிக் கோடு.`, `✅ ${done} batch codes split. Every item now has its own code.`));
      setGroups([]); onDone();
    } catch (e: any) {
      notify(tr(`${done} கோடுகள் முடிந்த பிறகு நின்றது: `, `Stopped after ${done} codes: `) + errMsg(e) + tr(' — மீண்டும் "சோதி" அழுத்தி மீதியைச் சரிசெய்யவும்.', ' — press "Check" again to fix the rest.'), 'err');
      onDone();
    } finally { setBusy(''); }
  };

  const setOwner = (code: string, owner: number) => setGroups(g => (g || []).map(x => (x.code === code ? { ...x, owner } : x)));

  return (
    <div style={{ border: '1px solid #fca5a5', background: '#fef2f2', borderRadius: 10, padding: 12, marginBottom: 12 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <b style={{ color: '#991b1b' }}>{tr('🔧 ஒரே பேட்ச் கோடு — பல item', '🔧 One batch code — many items')}{groups ? ` (${groups.length})` : ''}</b>
        <button type="button" disabled={!!busy} onClick={() => void scan()} style={{ ...styles.secondaryBtn, padding: '5px 12px', fontSize: 12 }}>{busy && !open ? busy : tr('சோதி', 'Check')}</button>
        {open && groups && groups.length > 0 && <button type="button" disabled={!!busy} onClick={() => void fixAll()} style={{ ...styles.primaryBtn, padding: '6px 14px', fontSize: 13, background: '#b91c1c' }}>{busy || tr(`✅ ${groups.length} கோடுகளையும் சரிசெய்`, `✅ Fix all ${groups.length} codes`)}</button>}
        {open && <button type="button" onClick={() => setOpen(false)} style={{ ...styles.secondaryBtn, padding: '5px 10px', fontSize: 12 }}>{tr('மூடு', 'Close')}</button>}
      </div>
      {open && groups && (groups.length === 0 ? <div style={{ fontSize: 13, color: '#166534', fontWeight: 700, marginTop: 8 }}>{tr('✅ ஒவ்வொரு பேட்ச் கோடும் ஒரே item-க்கு மட்டும்.', '✅ Every batch code belongs to one item only.')}</div> : (
        <div style={{ marginTop: 8, maxHeight: 420, overflow: 'auto', background: 'white', borderRadius: 8, border: '1px solid #fecaca' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead><tr style={{ background: '#7f1d1d', color: 'white', position: 'sticky', top: 0 }}>
              <th style={styles.thSub}>{tr('பேட்ச் கோடு', 'Batch Code')}</th><th style={styles.thSub}>{tr('Item-கள் → புதிய கோடு', 'Items → new code')}</th><th style={styles.thSub}>{tr('லோக்கல் பெயர் யாருக்கு?', 'Local Name goes to')}</th><th style={styles.thSub}>{tr('சைஸ்', 'Sizes')}</th>
            </tr></thead>
            <tbody>{groups.map(g => (
              <tr key={g.code} style={{ borderBottom: '1px solid #fee2e2', verticalAlign: 'top' }}>
                <td style={{ ...styles.td, fontWeight: 700 }}>{g.code}<div style={{ fontSize: 10, color: '#64748b' }}>{catLabel(g.cat)}</div></td>
                <td style={styles.td}>{g.items.map((it, i) => <div key={it.key}>{i === 0 ? '• ' : '➜ '}<b>{it.model}</b> · {it.design} · {it.pcs} {tr('பீஸ்', 'Pcs')} <span style={{ color: '#64748b' }}>{i === 0 ? tr('(இதே கோடு)', '(keeps code)') : tr('(புதிய கோடு -B / -C)', '(new code -B / -C)')}</span></div>)}</td>
                <td style={styles.td}>{g.name ? <select aria-label={tr(`லோக்கல் பெயர் ${g.code}`, `Local Name ${g.code}`)} value={g.owner} onChange={e => setOwner(g.code, Number(e.target.value))} style={{ ...styles.input, padding: '3px 6px', fontSize: 12 }}>
                  {g.items.map((it, i) => <option key={it.key} value={i}>{g.name} → {it.model} {it.design}</option>)}
                </select> : <span style={{ color: '#94a3b8' }}>—</span>}</td>
                <td style={styles.td}>{g.sizes && Object.keys(g.sizes).length ? <>{fmtSizes(g.sizes)}<div style={{ fontSize: 10, color: '#b45309' }}>{tr('⚠ பிரித்த பிறகு Ready Stock → ✏️ Edit-ல் சரிபார்க்கவும்', '⚠ check in Ready Stock → ✏️ Edit after the split')}</div></> : '—'}</td>
              </tr>))}</tbody>
          </table>
        </div>))}
    </div>
  );
}
