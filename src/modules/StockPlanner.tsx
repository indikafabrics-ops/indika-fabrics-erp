import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { buildPlan, saveStatus, sizeList, sizeTotal, godownTotal, shopTotal, lotPrice, markdownFor, dmy, OLD_DAYS, LOT_PCT, type PlanData, type PlanItem, type Status, type Kind } from '../lib/stockPlan';
import { NO_SIZE } from '../lib/sizeLedger';
import { money, pcs } from '../lib/helpers';
import { errMsg } from '../lib/supabase';
import { logAction } from '../lib/audit';
import ShareBar from '../components/ShareBar';
import { TableWrap, EmptyRow, Loading, notify, styles } from '../components/ui';
import type { Cell } from '../lib/share';
import { tr } from '../lib/i18n';

type Tab = 'status' | 'lot' | 'sizes' | 'age' | 'refill' | 'new';
const ST: Record<Status, { t: () => string; c: string; bg: string }> = {
  run: { t: () => tr('🟢 தொடர்வது', '🟢 Running'), c: '#166534', bg: '#dcfce7' },
  new: { t: () => tr('🆕 புதியது', '🆕 New'), c: '#1e40af', bg: '#dbeafe' },
  close: { t: () => tr('🔴 மூடுவது', '🔴 Closing'), c: '#991b1b', bg: '#fee2e2' }
};
const KIND: Record<Kind, () => string> = { prod: () => tr('🏭 உற்பத்தி', '🏭 Own'), trade: () => tr('🛒 வாங்கியது', '🛒 Trading') };
const sz = (s: string) => (s === NO_SIZE ? '—' : s);
const badge = (st: Status) => <span style={{ background: ST[st].bg, color: ST[st].c, borderRadius: 6, padding: '2px 8px', fontWeight: 700, fontSize: 12, whiteSpace: 'nowrap' }}>{ST[st].t()}</span>;

/**
 * 🧭 Stock Plan – phase 1 (works on today's data, no sales history needed):
 *  Item status • Lot maker for closing stock • Size gaps • Stock age & markdown • Showroom refill • New items.
 * Every suggestion shows WHY; nothing in the stock is changed (only the status the Admin chooses is saved).
 */
export default function StockPlanner() {
  const [d, setD] = useState<PlanData | null>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<Tab>('status');
  const [q, setQ] = useState('');
  const [fKind, setFKind] = useState<'' | Kind>('');
  const [fSt, setFSt] = useState<'' | Status>('');
  const [lotSel, setLotSel] = useState<Set<string>>(new Set());
  const [lotShops, setLotShops] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setErr(''); setD(null);
    try { setD(await buildPlan()); } catch (e: any) { setErr(errMsg(e)); }
  };
  useEffect(() => { void load(); }, []);

  const shown = useMemo(() => {
    if (!d) return [] as PlanItem[];
    const t = q.trim().toLowerCase();
    return d.items.filter(it => (!fKind || it.kind === fKind) && (!fSt || it.status === fSt) && (!t || `${it.name} ${it.model} ${it.design}`.toLowerCase().includes(t)));
  }, [d, q, fKind, fSt]);

  const setStatus = async (keys: string[], st: Status) => {
    if (!d || !keys.length) return;
    setBusy(true);
    try {
      await saveStatus(Object.fromEntries(keys.map(k => [k, st])));
      setD({ ...d, items: d.items.map(it => (keys.includes(it.key) ? { ...it, status: st, chosen: true } : it)) });
      logAction(`Stock Plan: ${keys.length} item(s) → ${st}`);
    } catch (e: any) { notify(errMsg(e), 'err'); } finally { setBusy(false); }
  };

  if (err) return <div style={{ ...styles.card, color: '#b91c1c' }}>⚠️ {err} <button type="button" onClick={() => void load()} style={styles.secondaryBtn}>{tr('மீண்டும்', 'Retry')}</button></div>;
  if (!d) return <div style={styles.card}><Loading /></div>;

  const counts = (k: Status) => d.items.filter(it => it.status === k).length;
  const tabBtn = (k: Tab, label: string) => <button key={k} type="button" onClick={() => setTab(k)} style={{ ...styles.secondaryBtn, background: tab === k ? '#0f766e' : '#e2e8f0', color: tab === k ? 'white' : '#334155' }}>{label}</button>;
  const filters = (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
      <input aria-label={tr('தேடல்', 'Search')} placeholder={tr('🔍 பெயர் / மாடல் / டிசைன்', '🔍 Name / Model / Design')} value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, maxWidth: 240 }} />
      <select aria-label={tr('வகை', 'Kind')} value={fKind} onChange={e => setFKind(e.target.value as '' | Kind)} style={{ ...styles.input, maxWidth: 170 }}><option value="">{tr('உற்பத்தி + வாங்கியது', 'Own + Trading')}</option><option value="prod">{KIND.prod()}</option><option value="trade">{KIND.trade()}</option></select>
      <select aria-label={tr('நிலை', 'Status')} value={fSt} onChange={e => setFSt(e.target.value as '' | Status)} style={{ ...styles.input, maxWidth: 170 }}><option value="">{tr('எல்லா நிலையும்', 'Every status')}</option>{(['run', 'new', 'close'] as Status[]).map(s => <option key={s} value={s}>{ST[s].t()} ({counts(s)})</option>)}</select>
    </div>
  );

  return (
    <div style={styles.card}>
      <div style={{ background: '#f0fdfa', border: '1px solid #99f6e4', borderRadius: 10, padding: '10px 12px', marginBottom: 12, fontSize: 13, color: '#134e4a' }}>
        <b>{tr('🧭 ஸ்டாக் திட்டம் — கட்டம் 1', '🧭 Stock Plan — phase 1')}</b> • {tr(`${pcs(d.items.length)} item • கோடவுன் + ${d.shops.length} ஷோரூம்`, `${pcs(d.items.length)} items • Godown + ${d.shops.length} showrooms`)} • {tr(`பழையது: உற்பத்தி ${OLD_DAYS.prod} நாள், வாங்கியது ${OLD_DAYS.trade} நாள் • Lot விலை = விற்பனை விலையின் ${LOT_PCT}%`, `Old: own ${OLD_DAYS.prod} days, trading ${OLD_DAYS.trade} days • Lot price = ${LOT_PCT}% of selling price`)}
        <div style={{ fontSize: 12, color: '#0f766e', marginTop: 4 }}>{tr('விற்பனை வரலாறு இப்போது குறைவு — இந்தக் கட்டம் இன்றைய ஸ்டாக்கை மட்டுமே வைத்துப் பரிந்துரைக்கும். ஒவ்வொரு பரிந்துரைக்கும் காரணம் காட்டப்படும்; ஸ்டாக்கில் எதுவும் மாறாது.', 'Sales history is short for now — this phase suggests from today’s stock only. Every suggestion shows its reason; no stock is changed.')}</div>
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {tabBtn('status', tr(`📋 நிலை (${d.items.length})`, `📋 Status (${d.items.length})`))}
        {tabBtn('lot', tr(`📦 Lot (மூடுவது ${counts('close')})`, `📦 Lot (closing ${counts('close')})`))}
        {tabBtn('sizes', tr('🧩 இல்லாத சைஸ்', '🧩 Size gaps'))}
        {tabBtn('age', tr('⏳ ஸ்டாக் வயது', '⏳ Stock age'))}
        {tabBtn('refill', tr('🏪 ஷோரூம் நிரப்புதல்', '🏪 Showroom refill'))}
        {tabBtn('new', tr(`🆕 புதிய item (${counts('new')})`, `🆕 New items (${counts('new')})`))}
        <button type="button" onClick={() => void load()} style={{ ...styles.secondaryBtn, marginLeft: 'auto' }}>{tr('↻ புதுப்பி', '↻ Refresh')}</button>
      </div>
      {tab === 'status' && <StatusTab items={shown} shops={d.shops} godowns={d.godowns} asOn={d.asOn} filters={filters} busy={busy} setStatus={setStatus} />}
      {tab === 'lot' && <LotTab items={d.items} sel={lotSel} setSel={setLotSel} withShops={lotShops} setWithShops={setLotShops} />}
      {tab === 'sizes' && <SizesTab items={shown} filters={filters} />}
      {tab === 'age' && <AgeTab items={shown} filters={filters} />}
      {tab === 'refill' && <RefillTab items={d.items} shops={d.shops} asOn={d.asOn} />}
      {tab === 'new' && <NewTab items={d.items} />}
    </div>
  );
}

/* ───────────── 📋 Status — Godown and every showroom separately ───────────── */
/** a place: '' = everywhere • 'GALL' = every godown section • 'G:<Stock Godown-1 …>' = one godown section • 'S:<showroom>' */
const GODOWN = 'GALL';
const isShop = (loc: string) => loc.startsWith('S:');
const qtyAt = (c: PlanItem['sizes'][string], loc: string) => (loc === '' ? sizeTotal(c) : loc === GODOWN ? godownTotal(c) : loc.startsWith('G:') ? c.godown[loc.slice(2)] || 0 : c.shops[loc.slice(2)] || 0);
const itemAt = (it: PlanItem, loc: string) => Object.values(it.sizes).reduce((a, c) => a + qtyAt(c, loc), 0);

/** what to do, in plain words */
function actionOf(it: PlanItem, loc: string): string {
  // a godown section is not short of a size that another godown / showroom holds: only a size missing everywhere needs cutting / buying
  const miss = sizeList(it).filter(s => s !== NO_SIZE && qtyAt(it.sizes[s], isShop(loc) ? loc : '') === 0).map(sz);
  if (it.status === 'close') {
    const v = Object.values(it.sizes).reduce((a, c) => a + qtyAt(c, loc) * (c.price ? lotPrice(c.price) : 0), 0);
    return tr(`📦 Lot-ஆக விற்கவும்${v ? ` (Lot மதிப்பு ₹${money(v)})` : ''} — சைஸ் நிரப்ப வேண்டாம்`, `📦 Sell as a lot${v ? ` (lot value ₹${money(v)})` : ''} — no refill`);
  }
  if (it.status === 'new') return tr('👀 விற்பனையைக் கவனிக்கவும் (🆕 புதிய item டேப்)', '👀 Watch the sales (🆕 New items tab)');
  if (miss.length && isShop(loc)) {
    const send = sizeList(it).filter(x => x !== NO_SIZE && qtyAt(it.sizes[x], loc) === 0 && godownTotal(it.sizes[x]) > 0);
    const none = miss.filter(m => !send.map(sz).includes(m));
    const parts: string[] = [];
    if (send.length) parts.push(tr(`🚚 கோடவுனிலிருந்து அனுப்பவும்: ${send.map(x => `${sz(x)} (கோடவுனில் ${godownTotal(it.sizes[x])})`).join(', ')}`, `🚚 Send from godown: ${send.map(x => `${sz(x)} (godown ${godownTotal(it.sizes[x])})`).join(', ')}`));
    if (none.length) parts.push(it.kind === 'prod' ? tr(`✂️ ${none.join(', ')} வெட்டவும்`, `✂️ Cut ${none.join(', ')}`) : tr(`🛒 ${none.join(', ')} வாங்கவும்`, `🛒 Buy ${none.join(', ')}`));
    return parts.join(' • ');
  }
  if (miss.length) return it.kind === 'prod' ? tr(`✂️ ${miss.join(', ')} சைஸ் வெட்டவும்`, `✂️ Cut sizes ${miss.join(', ')}`) : tr(`🛒 ${miss.join(', ')} சைஸ் மீண்டும் வாங்கவும்`, `🛒 Buy sizes ${miss.join(', ')} again`);
  return tr('✅ சரி — எதுவும் தேவையில்லை', '✅ Fine — nothing needed');
}

function StatusTab({ items, shops, godowns, asOn, filters, busy, setStatus }: { items: PlanItem[]; shops: string[]; godowns: string[]; asOn: Record<string, string>; filters: ReactNode; busy: boolean; setStatus: (k: string[], s: Status) => Promise<void> }) {
  const [loc, setLoc] = useState(godowns.length ? 'G:' + godowns[0] : GODOWN);
  const [sortBy, setSortBy] = useState<'qty' | 'action' | 'close' | 'value'>('qty');
  const [onlyAction, setOnlyAction] = useState(false);
  const locName = (l: string) => (l === '' ? tr('எல்லா இடமும்', 'Everywhere') : l === GODOWN ? tr('எல்லாக் கோடவுனும்', 'All godowns') : l.slice(2));
  const valueAt = (it: PlanItem) => Object.values(it.sizes).reduce((a, c) => a + qtyAt(c, loc) * (c.price || 0), 0);
  const needs = (it: PlanItem) => it.status === 'close' || sizeList(it).some(x => x !== NO_SIZE && qtyAt(it.sizes[x], isShop(loc) ? loc : '') === 0);
  const here = items.filter(it => itemAt(it, loc) > 0 && (!onlyAction || needs(it))).sort((a, b) =>
    sortBy === 'value' ? valueAt(b) - valueAt(a) : sortBy === 'close' ? (a.status === 'close' ? 0 : 1) - (b.status === 'close' ? 0 : 1) || itemAt(b, loc) - itemAt(a, loc)
      : sortBy === 'action' ? (needs(a) ? 0 : 1) - (needs(b) ? 0 : 1) || itemAt(b, loc) - itemAt(a, loc) : itemAt(b, loc) - itemAt(a, loc));
  const notChosen = here.filter(it => !it.chosen);
  const places = [...godowns.map(g => 'G:' + g), ...shops.map(x => 'S:' + x)];
  const locTotal = (l: string) => items.reduce((a, it) => a + itemAt(it, l), 0);
  const sizeTxt = (it: PlanItem) => sizeList(it).map(s => `${sz(s)}:${qtyAt(it.sizes[s], loc)}`).join('  ');
  const headers = loc === '' ? [tr('Item', 'Item'), tr('வகை', 'Kind'), ...places.map(locName), tr('மொத்தம்', 'Total'), tr('நிலை', 'Status'), tr('காரணம்', 'Reason')]
    : [tr('Item', 'Item'), tr('வகை', 'Kind'), tr(`சைஸ் வாரி இருப்பு (${locName(loc)})`, `Size-wise stock (${locName(loc)})`), tr('இங்கே மொத்தம்', 'Total here'), tr('மற்ற இடங்களில்', 'Elsewhere'), tr('நிலை', 'Status'), tr('செய்ய வேண்டியது', 'What to do'), tr('காரணம்', 'Reason')];
  const rows: Cell[][] = here.map(it => loc === '' ? [it.name, KIND[it.kind](), ...places.map(p => itemAt(it, p) || ''), it.total, ST[it.status].t(), it.why]
    : [it.name, KIND[it.kind](), sizeTxt(it), itemAt(it, loc), it.total - itemAt(it, loc), ST[it.status].t(), actionOf(it, loc), it.why]);
  const btn = (l: string) => <button key={l || 'all'} type="button" onClick={() => setLoc(l)} style={{ ...styles.secondaryBtn, padding: '5px 10px', fontSize: 12, background: loc === l ? '#0f172a' : '#e2e8f0', color: loc === l ? 'white' : '#334155' }}>{locName(l)} ({pcs(locTotal(l))}){isShop(l) && asOn[l.slice(2)] ? <span style={{ fontSize: 10, opacity: 0.8 }}> • {dmy(asOn[l.slice(2)])}</span> : null}</button>;
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}><b style={{ fontSize: 12, color: '#475569', minWidth: 70 }}>{tr('🏬 கோடவுன்', '🏬 Godown')}</b>{godowns.map(g => btn('G:' + g))}{btn(GODOWN)}</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}><b style={{ fontSize: 12, color: '#475569', minWidth: 70 }}>{tr('🏪 ஷோரூம்', '🏪 Showroom')}</b>{shops.map(x => btn('S:' + x))}</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}><b style={{ fontSize: 12, color: '#475569', minWidth: 70 }}>{tr('🌐 மொத்தம்', '🌐 All')}</b>{btn('')}</div>
      {(() => { // one-glance summary of the chosen place
        const sum = (f: (it: PlanItem) => boolean) => here.filter(f).reduce((a, it) => a + itemAt(it, loc), 0);
        const gap = here.filter(it => it.status !== 'close' && sizeList(it).some(x => x !== NO_SIZE && qtyAt(it.sizes[x], isShop(loc) ? loc : '') === 0)).length;
        const card = (t: string, v: string, c: string, bg: string) => <div style={{ background: bg, borderRadius: 10, padding: '10px 14px', minWidth: 150 }}><div style={{ fontSize: 12, color: c }}>{t}</div><div style={{ fontSize: 22, fontWeight: 800, color: c }}>{v}</div></div>;
        return <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
          {card(tr(`${locName(loc)} — மொத்தம்`, `${locName(loc)} — total`), `${pcs(sum(() => true))} ${tr('பீஸ்', 'pcs')}`, '#0f172a', '#f1f5f9')}
          {card(ST.run.t(), `${pcs(sum(it => it.status === 'run'))} ${tr('பீஸ்', 'pcs')}`, ST.run.c, ST.run.bg)}
          {card(ST.new.t(), `${pcs(sum(it => it.status === 'new'))} ${tr('பீஸ்', 'pcs')}`, ST.new.c, ST.new.bg)}
          {card(ST.close.t(), `${pcs(sum(it => it.status === 'close'))} ${tr('பீஸ்', 'pcs')}`, ST.close.c, ST.close.bg)}
          {card(tr('சைஸ் இல்லாத item', 'Items with a size missing'), pcs(gap), '#b45309', '#fef3c7')}
          {card(tr('விற்பனை விலையில் மதிப்பு', 'Value at selling price'), `₹${money(here.reduce((a, it) => a + valueAt(it), 0))}`, '#334155', '#e2e8f0')}
        </div>;
      })()}
      {filters}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
        <select aria-label={tr('வரிசை', 'Sort')} value={sortBy} onChange={e => setSortBy(e.target.value as 'qty' | 'action' | 'close' | 'value')} style={{ ...styles.input, maxWidth: 240 }}>
          <option value="qty">{tr('வரிசை: இங்கே அதிக பீஸ் முதலில்', 'Sort: most pieces here first')}</option>
          <option value="action">{tr('வரிசை: செய்ய வேண்டியவை முதலில்', 'Sort: action needed first')}</option>
          <option value="close">{tr('வரிசை: மூடுவது முதலில்', 'Sort: closing first')}</option>
          <option value="value">{tr('வரிசை: அதிக மதிப்பு முதலில்', 'Sort: highest value first')}</option>
        </select>
        <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={onlyAction} onChange={e => setOnlyAction(e.target.checked)} />{tr('செய்ய வேண்டியவை மட்டும்', 'Only items needing action')}</label>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
        <ShareBar doc={{ title: tr(`ஸ்டாக் திட்டம் — ${locName(loc)}`, `Stock Plan — ${locName(loc)}`), headers, rows }} />
        {notChosen.length > 0 && <button type="button" disabled={busy} onClick={() => { const by: Record<Status, string[]> = { run: [], new: [], close: [] }; notChosen.forEach(it => by[it.suggest].push(it.key)); void (async () => { for (const st of ['run', 'new', 'close'] as Status[]) await setStatus(by[st], st); })(); }} style={{ ...styles.secondaryBtn, background: '#ccfbf1', color: '#115e59' }}>{tr(`✅ பரிந்துரையை ஏற்று (${notChosen.length})`, `✅ Accept suggestions (${notChosen.length})`)}</button>}
        <span style={{ fontSize: 12, color: '#64748b' }}>{tr('நிலை ஒரு item-க்கு எல்லா இடத்திலும் ஒன்றே. நீங்கள் தேர்வு செய்யாதவற்றுக்கு ERP பரிந்துரை மங்கலாகக் காட்டப்படும்.', 'An item has one status everywhere. Items you have not set show the ERP suggestion (faded).')}</span>
      </div>
      <TableWrap minWidth={loc === '' ? 1100 : 900}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{headers.map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>{here.length === 0 ? <EmptyRow cols={headers.length} text={tr('இந்த இடத்தில் பொருந்தும் item இல்லை.', 'No matching items at this place.')} /> : here.slice(0, 400).map(it => (
          <tr key={it.key} style={{ borderBottom: '1px solid #e2e8f0', verticalAlign: 'top' }}>
            <td style={styles.td}><b>{it.name}</b>{it.kind === 'prod' && it.model !== it.name && <div style={{ fontSize: 11, color: '#64748b' }}>{it.model} · {it.design}</div>}</td>
            <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{KIND[it.kind]()}</td>
            {loc === '' ? <>
              {places.map(p => { const n = itemAt(it, p); return <td key={p} style={{ ...styles.td, textAlign: 'right', color: n ? '#0f172a' : '#cbd5e1' }}>{n ? pcs(n) : '·'}</td>; })}
              <td style={{ ...styles.td, textAlign: 'right', fontWeight: 800 }}>{pcs(it.total)}</td>
            </> : <>
              <td style={{ ...styles.td, fontSize: 12 }}>{sizeList(it).map(s => { const n = qtyAt(it.sizes[s], loc), all = sizeTotal(it.sizes[s]); return <span key={s} title={tr(`எல்லா இடத்திலும் ${all}`, `${all} everywhere`)} style={{ display: 'inline-block', marginRight: 8, color: n ? '#0f172a' : '#dc2626', fontWeight: n ? 400 : 700 }}>{sz(s)}:{n}</span>; })}</td>
              <td style={{ ...styles.td, textAlign: 'right', fontWeight: 800 }}>{pcs(itemAt(it, loc))}</td>
              <td style={{ ...styles.td, textAlign: 'right', color: '#64748b' }}>{pcs(it.total - itemAt(it, loc))}</td>
            </>}
            <td style={styles.td}><select aria-label={tr(`நிலை ${it.name}`, `Status ${it.name}`)} disabled={busy} value={it.status} onChange={e => void setStatus([it.key], e.target.value as Status)} style={{ ...styles.input, padding: '3px 6px', fontSize: 12, opacity: it.chosen ? 1 : 0.6, background: ST[it.status].bg, color: ST[it.status].c, fontWeight: 700 }}>{(['run', 'new', 'close'] as Status[]).map(x => <option key={x} value={x}>{ST[x].t()}</option>)}</select></td>
            {loc !== '' && <td style={{ ...styles.td, fontSize: 13, fontWeight: 700, color: it.status === 'close' ? '#991b1b' : '#166534' }}>{actionOf(it, loc)}</td>}
            <td style={{ ...styles.td, fontSize: 12, color: '#475569' }}>{it.why}</td>
          </tr>))}</tbody>
      </TableWrap>
      {here.length > 400 && <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>{tr('முதல் 400 காட்டப்படுகிறது — தேடல் / வடிகட்டி பயன்படுத்தவும்.', 'First 400 shown — use search / filters.')}</div>}
    </div>
  );
}

/* ───────────── 📦 Lot maker ───────────── */
function LotTab({ items, sel, setSel, withShops, setWithShops }: { items: PlanItem[]; sel: Set<string>; setSel: (s: Set<string>) => void; withShops: boolean; setWithShops: (b: boolean) => void }) {
  const closing = items.filter(it => it.status === 'close');
  const [q, setQ] = useState('');
  const pick = items.filter(it => (sel.has(it.key) || it.status === 'close') && (!q.trim() || it.name.toLowerCase().includes(q.trim().toLowerCase())));
  const chosen = items.filter(it => sel.has(it.key));
  const lines: { it: PlanItem; size: string; qty: number; price: number; lot: number }[] = [];
  chosen.forEach(it => sizeList(it).forEach(s => { const c = it.sizes[s]; const qty = godownTotal(c) + (withShops ? shopTotal(c) : 0); if (qty > 0) lines.push({ it, size: s, qty, price: c.price, lot: c.price ? lotPrice(c.price) : 0 }); }));
  const totQ = lines.reduce((a, l) => a + l.qty, 0), totV = lines.reduce((a, l) => a + l.qty * l.lot, 0), noPrice = lines.filter(l => !l.price).reduce((a, l) => a + l.qty, 0);
  const rows: Cell[][] = []; const bold: number[] = [];
  chosen.forEach(it => {
    const ls = lines.filter(l => l.it === it); if (!ls.length) return;
    ls.forEach(l => rows.push([it.name, sz(l.size), l.qty, l.price ? money(l.price) : '-', l.lot ? money(l.lot) : '-', l.lot ? money(l.qty * l.lot) : '-']));
    bold.push(rows.length); rows.push([`${it.name} — ${tr('மொத்தம்', 'Total')}`, '', ls.reduce((a, l) => a + l.qty, 0), '', '', money(ls.reduce((a, l) => a + l.qty * l.lot, 0))]);
  });
  const toggle = (k: string) => { const n = new Set(sel); if (n.has(k)) n.delete(k); else n.add(k); setSel(n); };
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 1fr) 2fr', gap: 14, alignItems: 'start' }}>
      <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 10 }}>
        <b>{tr(`மூடும் item-கள் (${closing.length})`, `Closing items (${closing.length})`)}</b>
        <div style={{ fontSize: 11, color: '#64748b', margin: '2px 0 6px' }}>{tr('📋 நிலை டேபில் "🔴 மூடுவது" என்று குறித்தவை இங்கே வரும்.', 'Items marked "🔴 Closing" in the 📋 Status tab appear here.')}</div>
        <input aria-label={tr('Lot தேடல்', 'Lot search')} placeholder={tr('🔍 தேடு', '🔍 Search')} value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, marginBottom: 6 }} />
        <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
          <button type="button" onClick={() => setSel(new Set([...sel, ...pick.map(it => it.key)]))} style={{ ...styles.secondaryBtn, padding: '3px 8px', fontSize: 12 }}>{tr('எல்லாம் தேர்வு', 'Select all')}</button>
          <button type="button" onClick={() => setSel(new Set())} style={{ ...styles.secondaryBtn, padding: '3px 8px', fontSize: 12 }}>{tr('அழி', 'Clear')}</button>
        </div>
        <div style={{ maxHeight: 460, overflow: 'auto' }}>{pick.map(it => (
          <label key={it.key} style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '4px 2px', borderBottom: '1px solid #f1f5f9', fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={sel.has(it.key)} onChange={() => toggle(it.key)} />
            <span style={{ flex: 1 }}>{it.name} <span style={{ fontSize: 11, color: '#64748b' }}>{KIND[it.kind]()}</span></span>
            <b>{pcs(it.godownPcs + (withShops ? it.shopPcs : 0))}</b>
          </label>))}
          {pick.length === 0 && <div style={{ fontSize: 12, color: '#64748b' }}>{tr('மூடும் item இல்லை.', 'No closing items.')}</div>}
        </div>
      </div>
      <div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
          <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={withShops} onChange={e => setWithShops(e.target.checked)} />{tr('ஷோரூம் ஸ்டாக்கையும் சேர்', 'Include showroom stock')}</label>
          {rows.length > 0 && <ShareBar doc={{ title: tr('Lot விற்பனைப் பட்டியல்', 'Lot sale list'), headers: [tr('Item', 'Item'), tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs'), tr('விற்பனை விலை', 'Selling price'), tr(`Lot விலை (${LOT_PCT}%)`, `Lot price (${LOT_PCT}%)`), tr('தொகை', 'Amount')], rows, boldRows: bold, summary: tr(`மொத்தம் ${pcs(totQ)} பீஸ் • Lot மதிப்பு ₹${money(totV)}`, `Total ${pcs(totQ)} pcs • Lot value ₹${money(totV)}`), footer: [tr(`மொத்தம் ${pcs(totQ)} பீஸ் • Lot மதிப்பு ₹${money(totV)}`, `Total ${pcs(totQ)} pcs • Lot value ₹${money(totV)}`)] }} />}
        </div>
        {chosen.length === 0 ? <div style={{ padding: 20, border: '1px dashed #cbd5e1', borderRadius: 10, color: '#64748b', fontSize: 13 }}>{tr('இடப்பக்கம் item-களைத் தேர்வு செய்யுங்கள் — சைஸ் வாரி Lot பட்டியல், Lot விலையுடன் இங்கே வரும்.', 'Choose items on the left — the size-wise lot list with lot prices appears here.')}</div> : (
          <>
            <div style={{ background: '#fef3c7', borderRadius: 8, padding: '8px 12px', marginBottom: 8, fontSize: 14 }}><b>{tr(`${chosen.length} item • ${pcs(totQ)} பீஸ் • Lot மதிப்பு ₹${money(totV)}`, `${chosen.length} items • ${pcs(totQ)} pcs • Lot value ₹${money(totV)}`)}</b>{noPrice > 0 && <span style={{ color: '#b91c1c', marginLeft: 10, fontSize: 12 }}>{tr(`⚠ ${noPrice} பீஸுக்கு விற்பனை விலை இல்லை`, `⚠ ${noPrice} pcs have no selling price`)}</span>}</div>
            <TableWrap minWidth={620}>
              <thead><tr style={{ background: '#78350f', color: 'white' }}>{[tr('Item', 'Item'), tr('சைஸ்', 'Size'), tr('பீஸ்', 'Pcs'), tr('விற்பனை விலை', 'Selling price'), tr(`Lot விலை (${LOT_PCT}%)`, `Lot price (${LOT_PCT}%)`), tr('தொகை', 'Amount')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
              <tbody>{rows.map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0', fontWeight: bold.includes(i) ? 800 : 400, background: bold.includes(i) ? '#fef3c7' : undefined }}>{r.map((c, j) => <td key={j} style={{ ...styles.td, textAlign: j >= 2 ? 'right' : 'left' }}>{c}</td>)}</tr>)}</tbody>
            </TableWrap>
          </>)}
      </div>
    </div>
  );
}

/* ───────────── 🧩 Size gaps ───────────── */
function SizesTab({ items, filters }: { items: PlanItem[]; filters: ReactNode }) {
  const gaps = items.map(it => ({ it, miss: sizeList(it).filter(s => s !== NO_SIZE && sizeTotal(it.sizes[s]) === 0), have: sizeList(it).filter(s => s !== NO_SIZE && sizeTotal(it.sizes[s]) > 0) }))
    .map(g => ({ ...g, low: g.have.filter(s => sizeTotal(g.it.sizes[s]) <= 2) }))
    .filter(g => g.miss.length > 0 || g.low.length > 0);
  const action = (it: PlanItem) => it.status === 'close' ? tr('நிரப்ப வேண்டாம் — Lot-ல் சேர்க்கவும்', 'Do not refill — add to a Lot') : it.kind === 'prod' ? tr('இந்தச் சைஸ்களை வெட்டவும்', 'Cut these sizes') : tr('இந்தச் சைஸ்களை மீண்டும் வாங்கவும்', 'Buy these sizes again');
  const rows: Cell[][] = gaps.map(g => [g.it.name, KIND[g.it.kind](), ST[g.it.status].t(), g.miss.map(sz).join(', ') || '-', g.low.map(s => `${sz(s)}:${sizeTotal(g.it.sizes[s])}`).join(', ') || '-', action(g.it)]);
  return (
    <div>
      {filters}
      <div style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>{tr('"இல்லை" = அந்த item-க்குத் தெரிந்த சைஸ், ஆனால் கோடவுனிலும் ஷோரூமிலும் 0. "குறைவு" = 2 அல்லது குறைவு.', '"Missing" = a size known for the item, but 0 in godown and showrooms. "Low" = 2 or fewer.')}</div>
      <ShareBar doc={{ title: tr('இல்லாத / குறைவான சைஸ்', 'Missing / low sizes'), headers: [tr('Item', 'Item'), tr('வகை', 'Kind'), tr('நிலை', 'Status'), tr('இல்லை', 'Missing'), tr('குறைவு', 'Low'), tr('செய்ய வேண்டியது', 'Action')], rows }} />
      <TableWrap minWidth={820}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('Item', 'Item'), tr('வகை', 'Kind'), tr('நிலை', 'Status'), tr('இல்லை', 'Missing'), tr('குறைவு', 'Low'), tr('செய்ய வேண்டியது', 'Action')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>{gaps.length === 0 ? <EmptyRow cols={6} text={tr('✅ சைஸ் இடைவெளி இல்லை.', '✅ No size gaps.')} /> : gaps.slice(0, 400).map(g => (
          <tr key={g.it.key} style={{ borderBottom: '1px solid #e2e8f0' }}>
            <td style={styles.td}><b>{g.it.name}</b></td><td style={styles.td}>{KIND[g.it.kind]()}</td><td style={styles.td}>{badge(g.it.status)}</td>
            <td style={{ ...styles.td, color: '#dc2626', fontWeight: 700 }}>{g.miss.map(sz).join(', ') || '-'}</td>
            <td style={{ ...styles.td, color: '#b45309' }}>{g.low.map(s => `${sz(s)}:${sizeTotal(g.it.sizes[s])}`).join(', ') || '-'}</td>
            <td style={{ ...styles.td, fontSize: 12, fontWeight: 600, color: g.it.status === 'close' ? '#991b1b' : '#166534' }}>{action(g.it)}</td>
          </tr>))}</tbody>
      </TableWrap>
    </div>
  );
}

/* ───────────── ⏳ Stock age ───────────── */
const BUCKETS: { k: string; t: () => string; lo: number; hi: number }[] = [
  { k: 'a', t: () => tr('0–30 நாள்', '0–30 days'), lo: 0, hi: 30 }, { k: 'b', t: () => tr('31–90 நாள்', '31–90 days'), lo: 31, hi: 90 },
  { k: 'c', t: () => tr('91–150 நாள்', '91–150 days'), lo: 91, hi: 150 }, { k: 'd', t: () => tr('151–240 நாள்', '151–240 days'), lo: 151, hi: 240 },
  { k: 'e', t: () => tr('240+ நாள்', '240+ days'), lo: 241, hi: 1e9 }
];
function AgeTab({ items, filters }: { items: PlanItem[]; filters: ReactNode }) {
  const tot = (kind: Kind, f: (age: number | null, it: PlanItem) => boolean) => items.filter(it => it.kind === kind).reduce((a, it) => a + it.parts.filter(p => f(p.age, it)).reduce((x, p) => x + p.pcs, 0), 0);
  const unknown = (kind: Kind) => tot(kind, a => a === null);
  // old list: production → opening stock (age unknown) or older than 90 days; trading → older than 150 days
  const old = items.map(it => {
    const known = it.parts.filter(p => p.age !== null);
    const maxAge = known.length ? Math.max(...known.map(p => p.age!)) : null;
    const oldPcs = it.parts.filter(p => (p.age !== null && p.age > OLD_DAYS[it.kind]) || (p.age === null && it.kind === 'prod' && it.opening)).reduce((a, p) => a + p.pcs, 0);
    return { it, maxAge, oldPcs };
  }).filter(o => o.oldPcs > 0).sort((a, b) => b.oldPcs - a.oldPcs);
  const avgPrice = (it: PlanItem) => { const c = Object.values(it.sizes).filter(c => c.price > 0); return c.length ? c.reduce((a, x) => a + x.price, 0) / c.length : 0; };
  const md = (o: { it: PlanItem; maxAge: number | null }) => (o.maxAge === null ? (o.it.status === 'close' ? LOT_PCT : 15) : markdownFor(o.maxAge, o.it.kind));
  const rows: Cell[][] = old.map(o => [o.it.name, KIND[o.it.kind](), ST[o.it.status].t(), o.oldPcs, o.maxAge === null ? tr('தொடக்க ஸ்டாக்', 'Opening stock') : `${o.maxAge}`, `${md(o)}%`]);
  return (
    <div>
      {filters}
      <TableWrap minWidth={720}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('வகை', 'Kind'), ...BUCKETS.map(b => b.t()), tr('வயது தெரியாது', 'Age unknown')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>{(['prod', 'trade'] as Kind[]).map(k => (
          <tr key={k} style={{ borderBottom: '1px solid #e2e8f0' }}>
            <td style={styles.td}><b>{KIND[k]()}</b></td>
            {BUCKETS.map(b => { const n = tot(k, a => a !== null && a >= b.lo && a <= b.hi); return <td key={b.k} style={{ ...styles.td, textAlign: 'right', color: b.lo > OLD_DAYS[k] && n ? '#b91c1c' : undefined, fontWeight: b.lo > OLD_DAYS[k] && n ? 700 : 400 }}>{pcs(n)}</td>; })}
            <td style={{ ...styles.td, textAlign: 'right', color: '#64748b' }}>{pcs(unknown(k))}</td>
          </tr>))}</tbody>
      </TableWrap>
      <div style={{ fontSize: 12, color: '#64748b', margin: '6px 0 12px' }}>{tr('"வயது தெரியாது" = ERP-க்கு முன்பிருந்து உள்ள ஸ்டாக் (தொடக்க இருப்பு / ஷோரூம்). ஷோரூம் item-களின் வயது இன்றிலிருந்து கணக்கிடப்படும்.', '"Age unknown" = stock from before the ERP (opening / showroom). Showroom items are aged from today on.')}</div>
      <b style={{ color: '#991b1b' }}>{tr(`பழைய ஸ்டாக் — தள்ளுபடிப் பரிந்துரை (${old.length})`, `Old stock — markdown suggestion (${old.length})`)}</b>
      <div style={{ fontSize: 12, color: '#64748b', margin: '2px 0 6px' }}>{tr(`எல்லை தாண்டியதும் 15%, +60 நாள் 30%, அதற்கு மேல் ${LOT_PCT}% (Lot). ${LOT_PCT}%-க்குக் கீழே எப்போதும் இல்லை.`, `Past the limit 15%, +60 days 30%, beyond that ${LOT_PCT}% (Lot). Never below ${LOT_PCT}%.`)}</div>
      <ShareBar doc={{ title: tr('பழைய ஸ்டாக் — தள்ளுபடிப் பரிந்துரை', 'Old stock — markdown suggestion'), headers: [tr('Item', 'Item'), tr('வகை', 'Kind'), tr('நிலை', 'Status'), tr('பழைய பீஸ்', 'Old pcs'), tr('வயது (நாள்)', 'Age (days)'), tr('தள்ளுபடி', 'Markdown')], rows }} />
      <TableWrap minWidth={760}>
        <thead><tr style={{ background: '#7f1d1d', color: 'white' }}>{[tr('Item', 'Item'), tr('வகை', 'Kind'), tr('நிலை', 'Status'), tr('பழைய பீஸ்', 'Old pcs'), tr('வயது (நாள்)', 'Age (days)'), tr('தள்ளுபடி', 'Markdown'), tr('சராசரி விலை → புதிய விலை', 'Avg price → new price')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>{old.length === 0 ? <EmptyRow cols={7} text={tr('பழைய ஸ்டாக் இல்லை.', 'No old stock.')} /> : old.slice(0, 300).map(o => { const p = avgPrice(o.it), m = md(o); return (
          <tr key={o.it.key} style={{ borderBottom: '1px solid #e2e8f0' }}>
            <td style={styles.td}><b>{o.it.name}</b></td><td style={styles.td}>{KIND[o.it.kind]()}</td><td style={styles.td}>{badge(o.it.status)}</td>
            <td style={{ ...styles.td, textAlign: 'right', fontWeight: 700 }}>{pcs(o.oldPcs)}</td>
            <td style={{ ...styles.td, textAlign: 'right' }}>{o.maxAge === null ? tr('தொடக்க ஸ்டாக்', 'Opening stock') : o.maxAge}</td>
            <td style={{ ...styles.td, textAlign: 'right', color: '#b91c1c', fontWeight: 700 }}>{m}%</td>
            <td style={{ ...styles.td, textAlign: 'right' }}>{p ? `₹${money(p)} → ₹${money(p * (100 - m) / 100)}` : '-'}</td>
          </tr>); })}</tbody>
      </TableWrap>
    </div>
  );
}

/* ───────────── 🏪 Showroom refill ───────────── */
function RefillTab({ items, shops, asOn }: { items: PlanItem[]; shops: string[]; asOn: Record<string, string> }) {
  const [shop, setShop] = useState('');
  // a showroom that carries the item but has 0 of a size that the godown holds
  const lines: { shop: string; it: PlanItem; size: string; gd: number; others: string }[] = [];
  items.filter(it => it.status !== 'close').forEach(it => {
    const carried = new Set<string>(); Object.values(it.sizes).forEach(c => Object.keys(c.shops).forEach(s => carried.add(s)));
    carried.forEach(s => {
      if (shop && s !== shop) return;
      sizeList(it).forEach(z => {
        const c = it.sizes[z]; const gd = godownTotal(c);
        if (gd > 0 && !(c.shops[s] > 0)) lines.push({ shop: s, it, size: z, gd, others: Object.entries(c.godown).filter(([, n]) => n > 0).map(([w, n]) => `${w}:${n}`).join(', ') });
      });
    });
  });
  lines.sort((a, b) => a.shop.localeCompare(b.shop) || a.it.name.localeCompare(b.it.name));
  const rows: Cell[][] = lines.map(l => [l.shop, l.it.name, sz(l.size), l.gd, l.others]);
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
        <select aria-label={tr('ஷோரூம்', 'Showroom')} value={shop} onChange={e => setShop(e.target.value)} style={{ ...styles.input, maxWidth: 220 }}><option value="">{tr('எல்லா ஷோரூமும்', 'Every showroom')}</option>{shops.map(s => <option key={s} value={s}>{s}{asOn[s] ? ` (${dmy(asOn[s])})` : ''}</option>)}</select>
        <ShareBar doc={{ title: tr('ஷோரூம் நிரப்புதல் — கோடவுனில் உள்ளது, ஷோரூமில் இல்லை', 'Showroom refill — in godown, not in showroom'), headers: [tr('ஷோரூம்', 'Showroom'), tr('Item', 'Item'), tr('சைஸ்', 'Size'), tr('கோடவுனில்', 'In godown'), tr('எந்தக் கோடவுன்', 'Which godown')], rows }} />
      </div>
      <div style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>{tr('அந்த ஷோரூம் விற்கும் item, ஆனால் அந்தச் சைஸ் அங்கே 0 — கோடவுனில் இருக்கிறது. புதிதாக வெட்டுவதற்கு / வாங்குவதற்கு முன் இதை அனுப்பலாம். (மூடும் item-களும் சேர்க்கப்படவில்லை.)', 'An item the showroom carries, but that size is 0 there — and the godown has it. Send this before cutting / buying more. (Closing items left out.)')}</div>
      <TableWrap minWidth={700}>
        <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[tr('ஷோரூம்', 'Showroom'), tr('Item', 'Item'), tr('சைஸ்', 'Size'), tr('கோடவுனில்', 'In godown'), tr('எந்தக் கோடவுன்', 'Which godown')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>{lines.length === 0 ? <EmptyRow cols={5} text={tr('அனுப்ப வேண்டியது இல்லை.', 'Nothing to send.')} /> : lines.slice(0, 500).map((l, i) => (
          <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={styles.td}>{l.shop}</td><td style={styles.td}><b>{l.it.name}</b></td><td style={{ ...styles.td, fontWeight: 700 }}>{sz(l.size)}</td><td style={{ ...styles.td, textAlign: 'right', color: '#059669', fontWeight: 700 }}>{l.gd}</td><td style={{ ...styles.td, fontSize: 12 }}>{l.others}</td></tr>))}</tbody>
      </TableWrap>
    </div>
  );
}

/* ───────────── 🆕 New items ───────────── */
function NewTab({ items }: { items: PlanItem[] }) {
  const list = items.filter(it => it.status === 'new').map(it => {
    const base = it.kind === 'prod' ? it.cutPcs : 0;
    const out = it.kind === 'prod' ? it.billed : 0;
    return { it, base, out, pct: base > 0 ? Math.round((out / base) * 100) : null, since: it.kind === 'prod' && it.firstCut ? it.firstCut : it.firstSeen };
  }).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
  const verdict = (pct: number | null) => pct === null ? tr('தரவு போதவில்லை', 'Not enough data') : pct >= 60 ? tr('✅ நன்றாகப் போகிறது — மீண்டும் வெட்டலாம்', '✅ Selling well — cut again') : pct >= 30 ? tr('🟡 சராசரி — கவனிக்கவும்', '🟡 Average — watch') : tr('🔴 மெதுவாக — நிறுத்தலாமா?', '🔴 Slow — stop?');
  const rows: Cell[][] = list.map(l => [l.it.name, KIND[l.it.kind](), dmy(l.since), l.base || '-', l.out || '-', l.pct === null ? '-' : `${l.pct}%`, l.it.total, verdict(l.pct)]);
  return (
    <div>
      <div style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>{tr('உற்பத்தி: கட்டிங் பீஸில் எத்தனை % Packing Slip மூலம் (பில் / ஷோரூம்) வெளியே போனது. வாங்கியது: ஷோரூம் விற்பனைத் தரவு வந்த பிறகே % வரும்.', 'Own: what % of the cut pieces left on Packing Slips (bill / showroom). Trading: the % comes once showroom sales data exists.')}</div>
      <ShareBar doc={{ title: tr('புதிய item — விற்பனைச் சோதனை', 'New items — sell-through'), headers: [tr('Item', 'Item'), tr('வகை', 'Kind'), tr('முதல்', 'Since'), tr('கட்டிங் பீஸ்', 'Cut pcs'), tr('வெளியே போனது', 'Went out'), '%', tr('இப்போது ஸ்டாக்', 'Stock now'), tr('முடிவு', 'Verdict')], rows }} />
      <TableWrap minWidth={820}>
        <thead><tr style={{ background: '#1e3a8a', color: 'white' }}>{[tr('Item', 'Item'), tr('வகை', 'Kind'), tr('முதல்', 'Since'), tr('கட்டிங் பீஸ்', 'Cut pcs'), tr('வெளியே போனது', 'Went out'), '%', tr('இப்போது ஸ்டாக்', 'Stock now'), tr('முடிவு', 'Verdict')].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
        <tbody>{list.length === 0 ? <EmptyRow cols={8} text={tr('புதிய item இல்லை (📋 நிலை டேபில் "🆕 புதியது").', 'No new items ("🆕 New" in the 📋 Status tab).')} /> : list.map(l => (
          <tr key={l.it.key} style={{ borderBottom: '1px solid #e2e8f0' }}>
            <td style={styles.td}><b>{l.it.name}</b></td><td style={styles.td}>{KIND[l.it.kind]()}</td><td style={styles.td}>{dmy(l.since)}</td>
            <td style={{ ...styles.td, textAlign: 'right' }}>{l.base ? pcs(l.base) : '-'}</td><td style={{ ...styles.td, textAlign: 'right' }}>{l.out ? pcs(l.out) : '-'}</td>
            <td style={{ ...styles.td, textAlign: 'right', fontWeight: 700 }}>{l.pct === null ? '-' : `${l.pct}%`}</td><td style={{ ...styles.td, textAlign: 'right' }}>{pcs(l.it.total)}</td>
            <td style={{ ...styles.td, fontSize: 12, fontWeight: 600 }}>{verdict(l.pct)}</td>
          </tr>))}</tbody>
      </TableWrap>
    </div>
  );
}
