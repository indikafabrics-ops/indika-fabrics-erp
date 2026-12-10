import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { once } from '../lib/once';
import { supabase, fetchAll, errMsg } from '../lib/supabase';
import type { ShowroomRecord } from '../lib/constants';
import { computeShowroomLines, computeShowroomSizeLines, sizeOfRow, num, todayStr, downloadCsv, pcs, fmtDate } from '../lib/helpers';
import { loadSizeLedger, loadCutSizes, saveSizeUpdates, sizesFor, sumSizes, fmtSizes, sortSizes, NO_SIZE, type SizeMap } from '../lib/sizeLedger';
import SizeQty from '../components/SizeQty';
import { GalleryEditor, SwatchChips } from '../components/GallerySlots';
import BusyImport from './BusyImport';
import { matchPhotosByName, uploadCatalogPhoto } from '../lib/image';
import { loadBatchMeta, loadModelPhotos } from '../lib/batchMeta';
import { loadDesignMaster, designLookup, rateFor, type DesignInfo } from '../lib/masterStore';
import { loadBatchInfo, infoForBatch, bkey, unifyItemRates, type BatchInfo } from '../lib/batchInfo';
import { uniqueNames, loadBatchNames, saveBatchNames , nameFor } from '../lib/batchNames';
import { logAction } from '../lib/audit';
import ShareBar, { whatsAppPdf } from '../components/ShareBar';
import { printDoc } from '../lib/share';
import RowActions from '../components/RowActions';
import ReadyEdit from '../components/ReadyEdit';
import PackingSlipPanel from './PackingSlipPanel';
import { submitChange, isAdmin } from '../lib/approvals';
import BatchCodeRepair from '../components/BatchCodeRepair';
import { confirmDeleteRow } from '../lib/deleteGuard';
import { STOCK_CATS, catLabel, catOf, loadStockCats, saveStockCats, type StockCat } from '../lib/stockCat';
import LocalNameEdit from '../components/LocalNameEdit';
import { tr } from '../lib/i18n';
import { Collapsible, EmptyRow, ErrorBanner, Loading, StatCard, TableWrap, notify, styles } from '../components/ui';

const rnd = () => Math.floor(1000 + Math.random() * 9000);

export default function ReadyStockModule({ canDelete, user }: { canDelete: boolean; user?: any }) {
  const [readyList, setReadyList] = useState<any[]>([]);
  const [transfers, setTransfers] = useState<any[]>([]);
  const [showrooms, setShowrooms] = useState<ShowroomRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // add showroom
  const [newName, setNewName] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [addingShowroom, setAddingShowroom] = useState(false);

  // transfer
  const [ledger, setLedger] = useState<Record<string, SizeMap>>({});
  const [cutSizes, setCutSizes] = useState<Record<string, SizeMap>>({});

  // showroom sale / return / damage
  const [adjLine, setAdjLine] = useState('');
  const [adjType, setAdjType] = useState<'SALE' | 'RETURN' | 'DAMAGE'>('SALE');
  const [adjBy, setAdjBy] = useState<Record<string, string>>({});
  const [lastSale, setLastSale] = useState<any>(null);
  const [gallery, setGallery] = useState<{ model: string; design: string; batch: string } | null>(null);
  const [adjusting, setAdjusting] = useState(false);

  const [meta, setMeta] = useState<Record<string, { design: string; color: string }>>({});
  const [photoOf, setPhotoOf] = useState<(m: string, d: string, c: string) => string>(() => () => '');
  const [uploadingKey, setUploadingKey] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const [cats, setCats] = useState<Record<string, StockCat>>({});
  const [catTab, setCatTab] = useState<'ALL' | StockCat>('ALL');
  const [dm, setDm] = useState<(m: string, d: string) => DesignInfo | undefined>(() => () => undefined);
  const [binfoRaw, setBinfoRaw] = useState<Record<string, BatchInfo>>({});

  const loadAll = useCallback(async () => {
    setError('');
    try {
      const [ready, trf, srData] = await Promise.all([
        fetchAll('pommys_ready_stock', '*'),
        fetchAll('pommys_showroom_transfers', '*'),
        fetchAll('pommys_showrooms', '*').catch(() => [] as any[])
      ]);
      ready.sort((a, b) => num(b.id) - num(a.id));
      trf.sort((a, b) => num(b.id) - num(a.id));
      const readyNow = ready.filter(r => num(r.ready_pieces) > 0);
      setReadyList(readyNow);
      try {
        setMeta(await loadBatchMeta(readyNow.map((r: any) => ({ batch_code: r.batch_code || '', model_name: r.model_name }))));
        try { setNames(await loadBatchNames()); } catch { /* optional */ }
        try { setCats(await loadStockCats()); } catch { /* optional */ }
        try { setLedger(await loadSizeLedger()); setCutSizes(await loadCutSizes()); } catch { /* optional */ }
        try { const lk = designLookup(await loadDesignMaster()); setDm(() => lk); } catch { /* optional */ }
        try { setBinfoRaw(await loadBatchInfo()); } catch { /* optional */ }
        const ph = await loadModelPhotos();
        setPhotoOf(() => ph.photoOf);
      } catch { /* photos / labels are optional */ }
      setTransfers(trf);

      // showrooms that exist only inside old transfers are also shown
      let combined: ShowroomRecord[] = [...srData];
      const seen = new Set(combined.map(s => String(s.showroom_name || '').trim().toLowerCase()));
      trf.forEach((t: any) => {
        const name = String(t.showroom_name || '').trim();
        if (name && !seen.has(name.toLowerCase())) {
          seen.add(name.toLowerCase());
          combined.push({ showroom_name: name, address: '' });
        }
      });
      setShowrooms(combined);
    } catch (err: any) {
      setError(tr('தரவு ஏற்ற முடியவில்லை: ', 'Could not load data: ') + errMsg(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  const designOf = (r: any) => (r.design_no && r.design_no !== '-' ? r.design_no : meta[r.batch_code || '']?.design || '-');
  // one item (Model + Design + Local Name) = one rate per size: the last edited one
  const binfo = useMemo(() => unifyItemRates(binfoRaw, readyList, (r: any) => { const nm = nameFor(names, String(r.batch_code || '')); return nm ? `${r.model_name}|${r.design_no && r.design_no !== '-' ? r.design_no : meta[r.batch_code || '']?.design || '-'}|${nm}`.toLowerCase() : ''; }), [binfoRaw, readyList, names, meta]);
  // rate / MRP / material / fit / photos / colours of THIS batch only – no general price, nothing shared with another Local Name
  const infoOf = (r: any) => infoForBatch(binfo[bkey(r.batch_code)], dm(r.model_name, designOf(r)), r.model_name, designOf(r));
  const colorOf = (r: any) => (r.color && r.color !== '-' ? r.color : meta[r.batch_code || '']?.color || '-');
  const handlePhoto = async (r: any, file: File | null) => {
    if (!file) return;
    const key = `${r.model_name}|${designOf(r)}`;
    setUploadingKey(key);
    try {
      await uploadCatalogPhoto(r.model_name, designOf(r), file);
      notify(tr(`📷 ${r.model_name} / ${designOf(r)} படம் சேமிக்கப்பட்டது.`, `📷 Photo saved for ${r.model_name} / ${designOf(r)}.`), 'ok');
      await loadAll();
    } catch (err: any) {
      notify(tr('படம் ஏறவில்லை: ', 'Photo upload failed: ') + errMsg(err), 'err');
    } finally {
      setUploadingKey('');
    }
  };

  const handleBulkPhotos = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const seen = new Set<string>();
    const targets = readyList.map(r => ({ model: String(r.model_name || '').trim(), design: designOf(r) }))
      .filter(t => { const k = `${t.model}|${t.design}`.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
    const { matched, unmatched } = matchPhotosByName(Array.from(list), targets);
    setUploadingKey('__bulk__');
    let ok = 0, fail = 0;
    for (const m of matched) {
      for (const t of m.targets) {
        try { await uploadCatalogPhoto(t.model, t.design, m.file); ok++; } catch { fail++; }
      }
    }
    setUploadingKey('');
    notify(tr(`📷 ${ok} டிசைனுக்குப் படம் சேமிக்கப்பட்டது.${fail ? ` ❌ ${fail} தோல்வி.` : ''}${unmatched.length ? ` பொருந்தாதவை: ${unmatched.slice(0, 5).join(', ')}` : ''}`, `📷 Photos saved for ${ok} design(s).${fail ? ` ❌ ${fail} failed.` : ''}${unmatched.length ? ` Unmatched: ${unmatched.slice(0, 5).join(', ')}` : ''}`), fail || unmatched.length ? 'warn' : 'ok');
    await loadAll();
  };

  /** ERP Godown stock in the SAME column order as the Busy "BCN wise Stock Status" report (for entering new items in Busy) */
  const busyExport = () => {
    const out: (string | number)[][] = [['Item Details', 'Material Centre', 'Total Qty.', 'BCN', 'P1( DESIGN )', 'P2( SIZE )', 'P3( COLOUR )', 'MRP', 'Sales Price', 'Qty.', 'Unit']];
    const byItem = new Map<string, any[]>();
    readyList.forEach(r => { const k = String(r.model_name || '-'); byItem.set(k, [...(byItem.get(k) || []), r]); });
    byItem.forEach((rs, item) => {
      const lines: (string | number)[][] = [];
      rs.forEach(r => {
        const m = godownSizes(r); const ks = Object.keys(m).length ? Object.keys(m).sort(sortSizes) : [NO_SIZE];
        ks.forEach(k => { const rt = rateFor(infoOf(r), k); lines.push(['', 'GODOWN', 0, '', designOf(r), k === NO_SIZE ? '' : k, colorOf(r), rt.mrp || '', rt.price || '', Object.keys(m).length ? m[k] : r.ready_pieces, 'PCS']); });
      });
      const tot = lines.reduce((a, l) => a + num(l[9]), 0);
      lines[0][0] = item; lines[0][2] = tot;
      out.push(...lines);
    });
    downloadCsv('erp-godown-busy-format.csv', out);
    notify(tr('Busy இருப்பு அறிக்கை வரிசையில் பதிவிறக்கமானது. BCN (பார்கோடு) காலியாக உள்ளது — Busy தானே உருவாக்கும்.', 'Downloaded in the Busy Stock Report layout. BCN (barcode) is blank — Busy will generate it.'), 'ok');
  };

  /** 🗑️ on one size line: only that size goes; the last size removes the whole batch row */
  const delSize = async (r: any, sk: string, szMap: SizeMap) => {
    const keys = Object.keys(szMap);
    const whole = keys.length <= 1 || sk === NO_SIZE;
    const q = whole ? Math.floor(num(r.ready_pieces)) : szMap[sk];
    if (!whole && !isAdmin(user)) return notify(tr('ஒரு சைஸ் வரியை மட்டும் நீக்க நிர்வாகி வேண்டும். (✏️ திருத்து-ல் எண்ணிக்கையை மாற்றலாம்; முழு பேட்ச் நீக்கக் கோரிக்கை அனுப்பலாம்.)', 'Only an Admin can delete a single size row. (You can change the quantity with ✏️ Edit; or send a request to delete the whole batch.)'), 'err');
    const label = `Ready Stock ${r.batch_code} (${r.model_name})${whole ? '' : ' Size ' + sk}`;
    let impact: string[] | null = null;
    if (whole) impact = await confirmDeleteRow('pommys_ready_stock', r, tr(`"${r.batch_code}" (${r.model_name}) முழுவதும்`, `"${r.batch_code}" (${r.model_name}) — whole batch`), isAdmin(user));
    else if (!window.confirm(tr(`${r.batch_code} — சைஸ் ${sk} (${q} பீஸ்) மட்டும் நீக்கவா?\n\nகிடங்கில் இந்த சைஸின் ${q} பீஸ் குறையும்.`, `${r.batch_code} — delete only size ${sk} (${q} Pcs)?\n\nThe Godown will lose ${q} Pcs of this size.`))) return;
    if (whole && !impact) return;
    try {
      if (whole) {
        const res = await submitChange(user, { action: 'delete', table: 'pommys_ready_stock', rowId: r.id, label, before: r, changes: { 'பாதிப்பு': (impact || []).join(' • '), 'பாதிப்பு_list': impact || [] } });
        // the Size split is kept on purpose: if this delete is restored from the Recycle Bin the sizes come back with it
        notify(res === 'done' ? tr('✅ நீக்கம் முடிந்தது.', '✅ Delete done.') : tr('📨 நீக்கக் கோரிக்கை நிர்வாகி ஒப்புதலுக்கு அனுப்பப்பட்டது.', '📨 Delete request sent for Admin approval.'), res === 'done' ? 'ok' : 'info');
      } else {
        const rest = { ...szMap }; delete rest[sk];
        await submitChange(user, { action: 'update', table: 'pommys_ready_stock', rowId: r.id, label, changes: { ready_pieces: sumSizes(rest) }, before: { ready_pieces: r.ready_pieces } });
        try { await saveSizeUpdates({ [r.batch_code]: rest }); } catch { notify(tr('சைஸ் விவரம் சேமிக்க முடியவில்லை.', 'Could not save size details.'), 'warn'); }
        notify(tr(`✅ சைஸ் ${sk} நீக்கப்பட்டது.`, `✅ Size ${sk} deleted.`), 'ok');
      }
      logAction(`Ready Stock Delete: ${label}`);
      await loadAll();
    } catch (err: any) { notify(tr('நீக்கம் தோல்வி: ', 'Delete failed: ') + errMsg(err), 'err'); }
  };

  const lines = computeShowroomLines(transfers).filter(l => l.pcs !== 0);
  const sizeLines = computeShowroomSizeLines(transfers);
  const [rq, setRq] = useState('');
  const [rsort, setRsort] = useState<'qty' | 'new'>('qty'); // default: most pieces first
  const [editRow, setEditRow] = useState<{ r: any; size: string } | null>(null);
  const readyShown = [...readyList].sort((a, b) => (rsort === 'new' ? num(b.id) - num(a.id) : num(b.ready_pieces) - num(a.ready_pieces) || num(b.id) - num(a.id))).filter(r => { const q = rq.trim().toLowerCase(); if (catTab !== 'ALL' && catOf(cats, r.batch_code) !== catTab) return false; return !q || `${r.batch_code} ${nameFor(names, r.batch_code)} ${r.model_name} ${designOf(r)} ${colorOf(r)}`.toLowerCase().includes(q); });
  const catPcs = (c: StockCat) => readyList.filter((r: any) => catOf(cats, r.batch_code) === c).reduce((a: number, r: any) => a + num(r.ready_pieces), 0);
  const changeCat = async (code: string, c: StockCat) => {
    const prev = cats;
    setCats(p => ({ ...p, [code]: c }));
    try { await saveStockCats({ [code]: c }); logAction(`Stock பிரிவு: ${code} → ${catLabel(c)}`); } catch (err: any) { setCats(prev); notify(tr('பிரிவு மாற்ற முடியவில்லை: ', 'Could not change the category: ') + errMsg(err), 'err'); }
  };
  const totalGodownPcs = readyList.reduce((s, r) => s + num(r.ready_pieces), 0);
  const totalShowroomPcs = transfers.reduce((s, t) => s + num(t.transferred_pieces), 0);

  // ---------- add showroom ----------
  const handleAddShowroom = async (e: FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return notify(tr('ஷோரூம் பெயரை உள்ளிடவும்.', 'Enter the showroom name.'), 'err');
    if (showrooms.some(s => String(s.showroom_name).trim().toLowerCase() === name.toLowerCase())) {
      return notify(tr(`"${name}" ஷோரூம் ஏற்கனவே உள்ளது.`, `Showroom "${name}" already exists.`), 'err');
    }
    setAddingShowroom(true);
    try {
      const { error: insErr } = await supabase.from('pommys_showrooms').insert([{ showroom_name: name, address: newAddress.trim(), phone: newPhone.trim() }]);
      if (insErr) throw insErr;
      notify(tr(`✅ ஷோரூம் "${name}" சேர்க்கப்பட்டது.`, `✅ Showroom "${name}" added.`));
      setNewName(''); setNewAddress(''); setNewPhone('');
      await loadAll();
    } catch (err: any) {
      notify(tr('ஷோரூம் சேர்க்க முடியவில்லை: ', 'Could not add the showroom: ') + errMsg(err), 'err');
    } finally {
      setAddingShowroom(false);
    }
  };

  // ---------- transfer godown -> showroom ----------
  const godownSizes = (r: any, pcs?: number): SizeMap => sizesFor(r.batch_code, Math.floor(num(pcs ?? r.ready_pieces)), ledger, cutSizes);

  // ---------- showroom sale / return / damage ----------
  // the chosen Showroom line is remembered by WHAT it is (showroom + item), not by its position in the list — the list changes whenever stock moves
  const lineKey = (l: { showroom: string; model: string; design: string; color: string }) => [l.showroom, l.model, l.design, l.color].join('␟');
  const adjSizes: SizeMap = (() => {
    const line = lines.find(l => lineKey(l) === adjLine);
    if (adjLine === '' || !line) return {};
    const out: SizeMap = {};
    sizeLines.filter(x => x.showroom === line.showroom && x.model === line.model && x.design === line.design && x.color === line.color && x.pcs > 0)
      .forEach(x => { out[x.size === '-' ? NO_SIZE : x.size] = x.pcs; });
    return out;
  })();
  const adjLineInfo = (() => { const l = lines.find(x => lineKey(x) === adjLine); return l ? dm(l.model, l.design) : undefined; })();

  const handleAdjust = once('ReadyStockModule.tsx:handleAdjust', async (e: FormEvent) => {
    e.preventDefault();
    const line = lines.find(l => lineKey(l) === adjLine);
    if (adjLine === '' || !line) return notify(tr('ஷோரூம் இருப்பு வரியைத் தேர்வு செய்யவும் (இருப்பு மாறியிருந்தால் மீண்டும் தேர்வு செய்யவும்).', 'Select a Showroom Stock row (select again if the stock has changed).'), 'err');
    const by: SizeMap = {};
    for (const sz of Object.keys(adjSizes)) {
      by[sz] = Math.max(0, Math.floor(num(adjBy[sz])));
      if (by[sz] > adjSizes[sz]) return notify(tr(`சைஸ் ${sz}: ${line.showroom}-ல் ${adjSizes[sz]} பீஸ் மட்டுமே உள்ளது.`, `Size ${sz}: only ${adjSizes[sz]} Pcs in ${line.showroom}.`), 'err');
    }
    const pcs = sumSizes(by);
    if (pcs <= 0) return notify(tr('குறைந்தது ஒரு சைஸில் பீஸ் உள்ளிடவும்.', 'Enter pieces for at least one size.'), 'err');
    if (pcs > line.pcs) return notify(tr(`${line.showroom}-ல் இந்த பொருள் ${line.pcs} பீஸ் மட்டுமே உள்ளது.`, `Only ${line.pcs} Pcs of this item in ${line.showroom}.`), 'err');

    setAdjusting(true);
    let insertedRef = '';
    try {
      const status = adjType === 'SALE' ? 'Showroom Sale' : adjType === 'RETURN' ? 'Returned to Godown' : 'Showroom Damage';
      const ref = `${adjType === 'SALE' ? 'SAL' : adjType === 'RETURN' ? 'RTN' : 'DMG'}-${rnd()}`;
      const used = Object.keys(by).filter(sz => by[sz] > 0);
      const rows = used.map(sz => ({
        challan_no: ref, transfer_date: todayStr(), showroom_name: line.showroom, batch_code: ref,
        design_no: line.design, color: line.color, model_name: line.model,
        size_details: sz === NO_SIZE ? status : `${status} | Size ${sz}`,
        transferred_pieces: -by[sz], status
      }));
      const { error: insErr } = await supabase.from('pommys_showroom_transfers').insert(rows);
      if (insErr) throw insErr;
      insertedRef = ref; // from here on a failure removes these rows again, so the pieces never vanish from the Showroom

      if (adjType === 'RETURN') {
        const { error } = await supabase.from('pommys_ready_stock').insert([{ batch_code: ref, model_name: line.model, design_no: line.design, color: line.color, ready_pieces: pcs }]);
        if (error) throw error;
        const back: SizeMap = {}; used.forEach(sz => { back[sz] = by[sz]; });
        try { await saveSizeUpdates({ [ref]: back }); } catch { /* optional */ }
      }
      if (adjType === 'DAMAGE') {
        const { error } = await supabase.from('pommys_exceptions_stock').insert([{
          stock_type: 'DAMAGE', ref_code: ref, model_or_item: line.model, color: line.color, qty: pcs, unit: 'Pcs', remarks: `Showroom Damage (${line.showroom}) ${fmtSizes(by)}`.trim()
        }]);
        if (error) throw error;
      }
      if (adjType === 'SALE') {
        let total = 0;
        const slipRows = used.map(sz => {
          const r = rateFor(adjLineInfo, sz);
          total += r.price * by[sz];
          return [sz, by[sz], r.price || '-', r.mrp || '-', r.price ? r.price * by[sz] : '-'];
        });
        setLastSale({ title: `${tr('விற்பனை', 'Sale')} ${ref}`, subtitle: `${line.showroom} • ${line.model} ${line.design !== '-' ? line.design : ''} ${line.color !== '-' ? '(' + line.color + ')' : ''}`, headers: [tr('சைஸ்', 'Size'), tr('எண்ணிக்கை', 'Qty'), tr('விலை ₹', 'Rate ₹'), 'MRP ₹', tr('தொகை ₹', 'Amount ₹')], rows: slipRows, footer: [`${tr('மொத்தம்', 'Total')}: ${pcs} ${tr('பீஸ்', 'Pcs')} • ₹${total}`] });
      }
      logAction(`${status} ${ref}: ${line.showroom} ${pcs} pcs (${fmtSizes(by)})`);
      notify(`✅ ${line.showroom}: ${pcs} pcs ${status}`);
      setAdjBy({}); setAdjLine('');
      await loadAll();
    } catch (err: any) {
      if (insertedRef) { try { await supabase.from('pommys_showroom_transfers').delete().eq('challan_no', insertedRef); } catch { /* the message below tells the user to check */ } await loadAll(); }
      notify(tr('சேமிப்பு தோல்வி (எதுவும் மாற்றப்படவில்லை): ', 'Save failed (nothing was changed): ') + errMsg(err), 'err');
    } finally {
      setAdjusting(false);
    }
  });

  if (loading) return <Loading />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {error && <ErrorBanner message={error} onRetry={loadAll} />}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
        <StatCard label={tr('சென்ட்ரல் கோடவுன் ரெடி ஸ்டாக்', 'CENTRAL GODOWN READY STOCK')} value={`${pcs(totalGodownPcs)} Pcs`} color="#059669" />
        <StatCard label={tr('பதிவு செய்த ஷோரூம்கள்', 'REGISTERED SHOWROOMS')} value={showrooms.length} color="#7c3aed" />
      </div>

      {isAdmin(user) && <BatchCodeRepair onDone={loadAll} />}
      {canDelete && <PackingSlipPanel readyList={readyList} showrooms={showrooms} user={user} designOf={designOf} colorOf={colorOf} infoOf={infoOf} godownSizes={godownSizes} onDone={loadAll} names={names} cats={cats} />}

      <div style={styles.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '14px' }}>
          <h4 style={{ margin: 0, color: '#0f172a' }}>{tr('👕 மைய கிடங்கு தயார் இருப்பு', '👕 Central Godown Ready Stock')}</h4>
          <input type="text" placeholder={tr('🔍 உள்ளூர் பெயர் / பேட்ச் / மாடல் / டிசைன்...', '🔍 Local Name / Batch / Model / Design...')} value={rq} onChange={e => setRq(e.target.value)} style={{ ...styles.input, maxWidth: '260px' }} />
          <select aria-label={tr('வரிசை', 'Sort')} value={rsort} onChange={e => setRsort(e.target.value as 'qty' | 'new')} style={{ ...styles.input, maxWidth: '230px' }}><option value="qty">{tr('வரிசை: எண்ணிக்கை அதிகம் → குறைவு', 'Sort: Qty high → low')}</option><option value="new">{tr('வரிசை: புதிதாகச் சேர்ந்தது முதலில்', 'Sort: newest upload first')}</option></select>
          <ShareBar doc={{ title: tr('கிடங்கு தயார் இருப்பு', 'Godown Ready Stock'), headers: [tr('பேட்ச்', 'Batch'), tr('இருப்புப் பிரிவு', 'Stock Category'), tr('உள்ளூர் பெயர்', 'Local Name'), tr('டிசைன்', 'Design'), tr('மாடல்', 'Model'), tr('சைஸ்', 'Size'), tr('நிறம்', 'Color'), tr('விலை', 'Price'), 'MRP', tr('பீஸ்', 'Pcs')], rows: readyShown.flatMap((r: any) => { const m = godownSizes(r); const ks = Object.keys(m).length ? Object.keys(m).sort(sortSizes) : [NO_SIZE]; return ks.map(k => { const rt = rateFor(infoOf(r), k); return [r.batch_code, catLabel(catOf(cats, r.batch_code)), nameFor(names, r.batch_code) || '-', designOf(r), r.model_name, k, colorOf(r), rt.price ? `₹${rt.price}` : '-', rt.mrp ? `₹${rt.mrp}` : '-', Object.keys(m).length ? m[k] : r.ready_pieces]; }); }), footer: [tr(`மொத்தம்: ${readyShown.reduce((a: number, r: any) => a + num(r.ready_pieces), 0)} பீஸ்`, `Total: ${readyShown.reduce((a: number, r: any) => a + num(r.ready_pieces), 0)} Pcs`), STOCK_CATS.map(c => `${catLabel(c)}: ${catPcs(c)}`).join(' | ')] }} />
          <button type="button" onClick={busyExport} style={{ ...styles.secondaryBtn, fontSize: '12px' }}>{tr(`⬇️ பிசி வடிவ எக்செல்`, `⬇️ Busy Format Excel`)}</button>
          <label style={{ background: '#fdf4ff', color: '#a21caf', border: '1px solid #e9a8f5', padding: '7px 12px', borderRadius: '6px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>
            {uploadingKey === '__bulk__' ? tr('ஏற்றுகிறது...', 'Uploading...') : tr('📷 பல படங்கள் ஒரே நேரத்தில் (கோப்புப் பெயர் = டிசைன் எண்)', '📷 Many photos at once (file name = Design no.)')}
            <input type="file" accept="image/*" multiple disabled={uploadingKey === '__bulk__'} style={{ display: 'none' }} onChange={e => { handleBulkPhotos(e.target.files); e.target.value = ''; }} />
          </label>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          {STOCK_CATS.map(c => <button key={c} type="button" aria-label={tr(`ஸ்டாக் டேப் ${c}`, `Stock tab ${c}`)} onClick={() => setCatTab(c)} style={{ ...styles.secondaryBtn, background: catTab === c ? '#059669' : '#e2e8f0', color: catTab === c ? 'white' : '#475569' }}>{catLabel(c)} ({pcs(catPcs(c))})</button>)}
          <button type="button" aria-label={tr('ஸ்டாக் டேப் எல்லாம்', 'Stock tab All')} onClick={() => setCatTab('ALL')} style={{ ...styles.secondaryBtn, background: catTab === 'ALL' ? '#1e293b' : '#e2e8f0', color: catTab === 'ALL' ? 'white' : '#475569' }}>{tr('அனைத்தும்', 'All')} ({pcs(totalGodownPcs)})</button>
        </div>
        <TableWrap minWidth={1000}>
          <thead>
            <tr style={{ background: '#0f172a', color: 'white' }}>
              <th style={styles.thSub}>{tr('படம்', 'Photo')}</th>
              <th style={styles.thSub}>{tr('பேட்ச் குறியீடு', 'Batch Code')}</th>
              <th style={styles.thSub}>{tr('இருப்புப் பிரிவு', 'Stock Category')}</th>
              <th style={styles.thSub}>{tr('உள்ளூர் பெயர்', 'Local Name')}</th>
              <th style={styles.thSub}>{tr('டிசைன் எண்', 'Design No')}</th>
              <th style={styles.thSub}>{tr('மாடல்', 'Model')}</th>
              <th style={styles.thSub}>{tr('சைஸ்', 'Size')}</th>
              <th style={styles.thSub}>{tr('நிறம்', 'Color')}</th>
              <th style={styles.thSub}>{tr('விலை', 'Price')}</th>
              <th style={styles.thSub}>{tr(`எம்ஆர்பி`, `MRP`)}</th>
              <th style={styles.thSub}>{tr('கிடங்கு பீஸ்', 'Godown Pcs')}</th>
              {canDelete && user && <th style={{ ...styles.thSub, width: '170px', textAlign: 'center' }}>{tr('செயல்', 'Action')}</th>}
            </tr>
          </thead>
          <tbody>
            {readyShown.length === 0 ? <EmptyRow cols={canDelete && user ? 12 : 11} text={readyList.length ? tr('தேடலுக்குப் பொருந்தும் வரி இல்லை.', 'No rows match the search.') : tr('மைய கிடங்கில் தயார் இருப்பு இல்லை.', 'No Ready Stock in the Central Godown.')} /> : readyShown.flatMap((r, idx) => { const szMap = godownSizes(r); const szKeys = Object.keys(szMap).length ? Object.keys(szMap).sort(sortSizes) : [NO_SIZE]; return szKeys.map(sk => { const rt = rateFor(infoOf(r), sk); const qtyHere = Object.keys(szMap).length ? szMap[sk] : r.ready_pieces; return (
              <tr key={`${r.id ?? idx}-${sk}`} data-size={sk} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={styles.td}>
                  {(() => {
                    const bInfo = binfo[bkey(r.batch_code)]; const img = (bInfo?.hideMain ? '' : bInfo?.main || photoOf(r.model_name, designOf(r), colorOf(r))) || infoOf(r)?.photos?.find(Boolean) || '';
                    const busy = uploadingKey === `${r.model_name}|${designOf(r)}`;
                    return (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {img ? <img src={img} alt="" loading="lazy" style={{ width: 38, height: 38, objectFit: 'cover', borderRadius: 6, border: '1px solid #cbd5e1' }} /> : null}
                        <label style={{ ...styles.secondaryBtn, padding: '5px 8px', fontSize: '11px', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                          {busy ? '...' : img ? '🔄' : tr('📷 படம்', '📷 Photo')}
                          <input type="file" accept="image/*" disabled={busy} onChange={e => { handlePhoto(r, e.target.files && e.target.files[0] ? e.target.files[0] : null); e.target.value = ''; }} style={{ display: 'none' }} />
                        </label>
                        <button type="button" title={tr('4 படங்கள் + நிறச் சதுரங்கள்', '4 photos + colour squares')} onClick={() => setGallery({ model: r.model_name, design: designOf(r), batch: String(r.batch_code || '') })} style={{ ...styles.secondaryBtn, padding: '5px 8px', fontSize: '11px' }}>🖼️</button>
                      </div>
                    );
                  })()}
                </td>
                <td style={styles.td}><strong>{r.batch_code}</strong></td>
                <td style={styles.td}>
                  {canDelete && user
                    ? <select aria-label={tr(`ஸ்டாக் பிரிவு ${r.batch_code}`, `Stock category ${r.batch_code}`)} value={catOf(cats, r.batch_code)} onChange={e => changeCat(r.batch_code, e.target.value as StockCat)} style={{ ...styles.tblInput, padding: '4px', fontSize: 12 }}>{STOCK_CATS.map(c => <option key={c} value={c}>{catLabel(c)}</option>)}</select>
                    : catLabel(catOf(cats, r.batch_code))}
                </td>
                <td style={styles.td}>
                  <LocalNameEdit code={r.batch_code} name={nameFor(names, r.batch_code)} options={uniqueNames(names)} onSaved={n => setNames(p => ({ ...p, [r.batch_code]: n }))} />
                </td>
                <td style={styles.td}>{designOf(r)}</td>
                <td style={styles.td}>{r.model_name}</td>
                <td style={{ ...styles.td, fontWeight: 'bold' }}>{sk === NO_SIZE ? '—' : sk}</td>
                <td style={styles.td}>{colorOf(r)}<SwatchChips swatches={infoOf(r)?.swatches} /></td>
                <td style={styles.td}>{rt.price ? `₹${rt.price}` : '-'}</td>
                <td style={styles.td}>{rt.mrp ? `₹${rt.mrp}` : '-'}</td>
                <td style={{ ...styles.td, color: '#059669', fontWeight: 'bold' }}>{qtyHere}</td>
                {canDelete && user && (
                  <td style={{ ...styles.td, textAlign: 'center' }}>
                    <div style={{ display: 'flex', gap: '4px', justifyContent: 'center' }}>
                      <button type="button" onClick={() => setEditRow({ r, size: sk })} style={{ background: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc', padding: '5px 9px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' }}>{tr('✏️ திருத்து', '✏️ Edit')}</button>
                      <button type="button" onClick={() => delSize(r, sk, szMap)} style={styles.dangerBtn}>{tr('🗑️ நீக்கு', '🗑️ Delete')}</button>
                    </div>
                  </td>
                )}
              </tr>
            ); }); })}
          </tbody>
        </TableWrap>
      </div>

      {editRow && user && <ReadyEdit user={user} row={editRow.r} name={nameFor(names, editRow.r.batch_code)} info={infoOf(editRow.r)} sizes={(() => { const m = godownSizes(editRow.r); return Object.keys(m).length ? m : {}; })()} focusSize={editRow.size} nameOptions={uniqueNames(names)} onClose={() => setEditRow(null)} onDone={loadAll} />}

      <div style={styles.card}>
        <h4 style={{ margin: '0 0 6px 0', color: '#0f172a' }}>{tr('🛒 ஷோரூம் விற்பனை / திரும்பல் / சேதம்', '🛒 Showroom Sale / Return / Damage')}</h4>
        <p style={{ fontSize: '12px', color: '#64748b', marginBottom: '12px' }}>{tr('ஷோரூமில் விற்றது, கிடங்குக்குத் திரும்பியது அல்லது சேதமானதைப் பதிவு செய்தால் ஷோரூம் இருப்பு சரியாகக் குறையும்.', 'Record what was sold, returned to the Godown, or damaged, and the Showroom Stock reduces correctly.')}</p>
        {lines.length === 0 ? (
          <p style={{ color: '#64748b', fontSize: '13px' }}>{tr('ஷோரூமில் இருப்பு எதுவும் இல்லை.', 'No stock in any showroom.')}</p>
        ) : (
          <form onSubmit={handleAdjust} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '12px', alignItems: 'end' }}>
            <div style={{ gridColumn: 'span 2' }}>
              <label style={styles.label}>{tr('ஷோரூம் இருப்பு *', 'Showroom Stock *')}</label>
              <select value={adjLine} onChange={e => { setAdjLine(e.target.value); setAdjBy({}); }} style={styles.input}>
                <option value="">{tr('-- ஷோரூம் / பொருள் தேர்வு --', '-- Select Showroom / Item --')}</option>
                {lines.map((l, i) => (
                  <option key={i} value={lineKey(l)}>{l.showroom} | {l.model}{l.design !== '-' ? ` | ${l.design}` : ''}{l.color !== '-' ? ` (${l.color})` : ''} — {l.pcs} {tr('பீஸ்', 'Pcs')}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={styles.label}>{tr('வகை', 'Type')}</label>
              <select value={adjType} onChange={e => setAdjType(e.target.value as any)} style={styles.input}>
                <option value="SALE">{tr('🛒 விற்றது (விற்பனை)', '🛒 Sold')}</option>
                <option value="RETURN">{tr('↩️ கிடங்குக்குத் திரும்பியது', '↩️ Return to Godown')}</option>
                <option value="DAMAGE">{tr('⚠️ சேதம்', '⚠️ Damage')}</option>
              </select>
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={styles.label}>{tr('பீஸ் * (சைஸ் வாரியாக)', 'Pieces * (size-wise)')}</label>
              {Object.keys(adjSizes).length === 0 ? <div style={{ fontSize: '12px', color: '#64748b' }}>{tr('முதலில் ஷோரூம் இருப்பு வரியைத் தேர்வு செய்யவும்.', 'First select a Showroom Stock row.')}</div> : (
                <div>
                  <SizeQty avail={adjSizes} value={adjBy} onChange={setAdjBy} placeholder="0" />
                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '6px', fontSize: '12px', color: '#475569' }}>
                    {Object.keys(adjSizes).map(sz => { const r = rateFor(adjLineInfo, sz); return <span key={sz}>{sz}: Rate {r.price ? `₹${r.price}` : '-'} • MRP {r.mrp ? `₹${r.mrp}` : '-'}</span>; })}
                  </div>
                </div>
              )}
            </div>
            <button type="submit" disabled={adjusting} style={{ ...styles.primaryBtn, background: '#7c3aed' }}>{adjusting ? tr('சேமிக்கிறது...', 'Saving...') : tr('சேமி', 'Save')}</button>
          </form>
        )}
      </div>

      {lastSale && (
        <div style={{ ...styles.card, borderLeft: '4px solid #7c3aed' }}>
          <b>🧾 {lastSale.title}</b> <span style={{ color: '#64748b', fontSize: '12px' }}>{lastSale.subtitle}</span>
          <div style={{ margin: '6px 0' }}>{lastSale.footer[0]}</div>
          <ShareBar doc={lastSale} />
        </div>
      )}

      <div style={styles.card}>
        <h4 style={{ margin: '0 0 14px 0', color: '#0f172a' }}>{tr('📄 ஷோரூம் மாற்றம், விற்பனை & தொடக்க இருப்புப் பதிவு', '📄 Showroom Transfer, Sale & Opening Log')}</h4>
        <TableWrap minWidth={720}>
          <thead>
            <tr style={{ background: '#1e293b', color: 'white' }}>
              <th style={styles.thSub}>{tr('சலான் / குறிப்பு எண்', 'Challan / Ref')}</th>
              <th style={styles.thSub}>{tr('தேதி', 'Date')}</th>
              <th style={styles.thSub}>{tr('ஷோரூம்', 'Showroom')}</th>
              <th style={styles.thSub}>{tr('மாடல்', 'Model')}</th>
              <th style={styles.thSub}>{tr('டிசைன் / நிறம்', 'Design / Color')}</th>
              <th style={styles.thSub}>{tr('வகை', 'Type')}</th>
              <th style={styles.thSub}>{tr('பீஸ்', 'Pcs')}</th>
              <th style={styles.thSub}>{tr('சலான்', 'Challan')}</th>
              {user && <th style={styles.thSub}>{tr('செயல்', 'Action')}</th>}
            </tr>
          </thead>
          <tbody>
            {transfers.length === 0 ? <EmptyRow cols={user ? 9 : 8} text={tr('ஷோரூம் இருப்புப் பதிவுகள் இல்லை.', 'No showroom stock records.')} /> : transfers.slice(0, 300).map((t, idx) => (
              <tr key={t.id ?? idx} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={styles.td}><strong>{t.challan_no}</strong></td>
                <td style={styles.td}>{fmtDate(t.transfer_date) || '-'}</td>
                <td style={{ ...styles.td, fontWeight: 'bold', color: '#0369a1' }}>{t.showroom_name}</td>
                <td style={styles.td}>{t.model_name}</td>
                <td style={styles.td}>{t.design_no || '-'}{t.color && t.color !== '-' ? ` (${t.color})` : ''}</td>
                <td style={styles.td}>{t.status || '-'}{sizeOfRow(t) !== '-' ? ` • ${sizeOfRow(t)}` : ''}</td>
                <td style={{ ...styles.td, fontWeight: 'bold', color: num(t.transferred_pieces) < 0 ? '#dc2626' : '#059669' }}>{t.transferred_pieces}</td>
                <td style={styles.td}>
                  {(() => {
                    const same = transfers.filter(x => x.challan_no === t.challan_no);
                    const doc = { title: `${tr('சலான்', 'Challan')} ${t.challan_no}`, subtitle: `${t.showroom_name} • ${t.transfer_date || ''}`, headers: [tr('பேட்ச்', 'Batch'), tr('மாடல்', 'Model'), tr('டிசைன்', 'Design'), tr('நிறம்', 'Color'), tr('பீஸ்', 'Pcs')], rows: same.map(x => [x.batch_code || '-', x.model_name, x.design_no || '-', x.color || '-', x.transferred_pieces]), footer: [`${tr('மொத்தம்', 'Total')}: ${same.reduce((a, x) => a + num(x.transferred_pieces), 0)} ${tr('பீஸ்', 'Pcs')}`] };
                    const ph = (showrooms.find(sr => String(sr.showroom_name).trim().toLowerCase() === String(t.showroom_name).trim().toLowerCase()) || {}).phone;
                    return (<div style={{ display: 'flex', gap: '4px' }}>
                      <button type="button" title={tr('சலான் அச்சிடு', 'Print challan')} onClick={() => printDoc(doc)} style={{ background: '#e2e8f0', border: 'none', borderRadius: '4px', cursor: 'pointer', padding: '3px 7px' }}>🖨️</button>
                      <button type="button" title={tr('சலான் வாட்ஸ்அப்', 'Challan on WhatsApp')} onClick={() => whatsAppPdf(doc, ph)} style={{ background: '#dcfce7', border: 'none', borderRadius: '4px', cursor: 'pointer', padding: '3px 7px' }}>📲</button>
                    </div>);
                  })()}
                </td>
                {user && <td style={styles.td}><RowActions user={user} table="pommys_showroom_transfers" row={t} label={`Showroom ${t.challan_no} ${t.model_name}`} fields={['showroom_name', 'design_no', 'color', 'model_name', 'size_details', 'transferred_pieces']} onDone={loadAll} /></td>}
              </tr>
            ))}
          </tbody>
        </TableWrap>
      {transfers.length > 300 && <div style={{ fontSize: 12, color: '#b45309', marginTop: 4 }}>{tr('⚠️ ஷோரூம் இருப்புப் பதிவுகள் — முதல் 300 மட்டும் காட்டப்படுகின்றன. மற்றவற்றைக் காண தேடல் / வடிகட்டி பயன்படுத்தவும்.', '⚠️ Showroom stock records — only the first 300 are shown. Use search / filters to see the rest.')}</div>}
        {transfers.length > 300 && <p style={{ fontSize: '12px', color: '#64748b', marginTop: '8px' }}>{tr('சமீபத்திய 300 பதிவுகள் மட்டும் காட்டப்படுகின்றன. முழு விவரம்: அறிக்கைகள் → கிடங்கு & ஷோரூம் → Export.', 'Only the latest 300 records are shown. Full details: Reports → Godown & Showroom → Export.')}</p>}
      </div>
      <Collapsible title={tr('🏪 சில்லறை ஷோரூம் சேர்க்க (அமைப்பு)', '🏪 Add Retail Showroom (Setup)')} defaultOpen={showrooms.length === 0}>
      <div style={{ padding: '0 18px 14px' }}>
        <h4 style={{ display: 'none' }}>{tr(`சில்லறை ஷோரூம் சேர்`, `Add Retail Showroom`)}</h4>
        <form onSubmit={handleAddShowroom} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
          <div><label style={styles.label}>{tr('ஷோரூம் பெயர் *', 'Showroom Name *')}</label><input type="text" placeholder={tr('ஷோரூம் பெயர்', 'Showroom Name')} value={newName} onChange={e => setNewName(e.target.value)} style={styles.input} /></div>
          <div><label style={styles.label}>{tr('முழு முகவரி', 'Full Address')}</label><input type="text" placeholder={tr('கதவு எண், தெரு, பகுதி, நகரம், பின்கோடு', 'Door No, Street, Area, City, Pincode')} value={newAddress} onChange={e => setNewAddress(e.target.value)} style={styles.input} /></div>
          <div><label style={styles.label}>{tr('தொலைபேசி (விருப்பம்)', 'Phone (Optional)')}</label><input type="text" placeholder={tr('மொபைல் / landline', 'Mobile / Landline')} value={newPhone} onChange={e => setNewPhone(e.target.value)} style={styles.input} /></div>
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button type="submit" disabled={addingShowroom} style={{ ...styles.successBtn, width: '100%' }}>{addingShowroom ? tr('சேமிக்கிறது...', 'Saving...') : tr('+ ஷோரூம் சேர்', '+ Add Showroom')}</button>
          </div>
        </form>
      </div>

      </Collapsible>
      <BusyImport showrooms={showrooms.map(s => String(s.showroom_name).trim()).filter(Boolean)} onDone={loadAll} />

      {gallery && <GalleryEditor model={gallery.model} design={gallery.design} batch={gallery.batch} onClose={() => setGallery(null)} onSaved={loadAll} />}
    </div>
  );
}
