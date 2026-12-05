import { useCallback, useEffect, useMemo, useState } from 'react';
import { downloadCsv, todayStr } from '../lib/helpers';
import { once } from '../lib/once';
import { supabase, fetchAll, errMsg } from '../lib/supabase';
import { loadParties, saveParty, deleteParty, PARTY_TYPES, type Party } from '../lib/parties';
import { loadSupplierMaster, replaceSupplier, deleteSupplier, loadDesignMaster, saveDesignInfo, replaceDesignBasics, deleteDesign, type SupplierDetail, type DesignInfo } from '../lib/masterStore';
import { loadOrders } from '../lib/orders';
import { askDelete, confirmDeleteRow } from '../lib/deleteGuard';
import { safeDeleteRow } from '../lib/recycle';
import { partyImpact, supplierImpact, designImpact } from '../lib/impact';
import { loadLists, addToList, renameInList, removeFromList, type ListKey } from '../lib/lists';
import { loadBatchNames, saveBatchNames, deleteBatchName } from '../lib/batchNames';
import { useMasters, type Masters } from '../lib/useMasters';
import { logAction } from '../lib/audit';
import { isOffline, OFFLINE_MSG } from '../lib/net';
import { EmptyRow, ErrorBanner, Loading, Modal, TableWrap, notify, styles, useCap, MoreRow } from '../components/ui';
import { tr } from '../lib/i18n';

/** one field of the common master form */
export interface MField { key: string; label: string; type?: 'text' | 'select' | 'number'; options?: readonly string[]; readonlyOnEdit?: boolean; required?: boolean; wide?: boolean }

/** The one form every master uses: Add / Edit (and Delete from the list) – same look everywhere */
export function RecordModal({ title, fields, initial, isEdit, busy, onSave, onClose }: { title: string; fields: MField[]; initial: Record<string, any>; isEdit: boolean; busy: boolean; onSave: (v: Record<string, string>) => void; onClose: () => void }) {
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(fields.map(f => [f.key, String(initial[f.key] ?? '')])));
  return (
    <Modal onClose={onClose} maxWidth={640}>
      <div style={{ textAlign: 'left', maxHeight: '80vh', overflowY: 'auto' }}>
        <h4 style={{ margin: '0 0 10px 0' }}>{isEdit ? '✏️' : '➕'} {title}</h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
          {fields.map(f => (
            <div key={f.key} style={f.wide ? { gridColumn: '1 / -1' } : undefined}>
              <label style={styles.label}>{f.label}{f.required ? ' *' : ''}</label>
              {f.type === 'select'
                ? <select aria-label={f.label} value={v[f.key]} onChange={e => setV({ ...v, [f.key]: e.target.value })} style={styles.input}>{(f.options || []).map(o => <option key={o} value={o}>{o}</option>)}</select>
                : <input aria-label={f.label} type={f.type === 'number' ? 'number' : 'text'} value={v[f.key]} disabled={isEdit && f.readonlyOnEdit} onChange={e => setV({ ...v, [f.key]: e.target.value })} style={styles.input} />}
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button type="button" aria-label={tr('மாஸ்டர் சேமி', 'Save Master')} disabled={busy} onClick={() => onSave(v)} style={styles.successBtn}>{busy ? 'Saving...' : tr('💾 சேமி', '💾 Save')}</button>
          <button type="button" onClick={onClose} style={styles.secondaryBtn}>{tr(`ரத்து`, `Cancel`)}</button>
        </div>
      </div>
    </Modal>
  );
}

export const PARTY_FIELDS: MField[] = [
  { key: 'name', label: tr('பார்ட்டி பெயர்', 'Party name'), required: true, wide: true },
  { key: 'type', label: tr('வகை', 'Type'), type: 'select', options: PARTY_TYPES },
  { key: 'phone', label: 'Mobile' }, { key: 'phone2', label: 'Mobile 2' }, { key: 'contact', label: tr('தொடர்பு நபர்', 'Contact person') }, { key: 'gst', label: tr('ஜிஎஸ்டி எண்', 'GST number') },
  { key: 'address', label: tr('முகவரி', 'Address'), wide: true }, { key: 'city', label: tr('ஊர்', 'Town') }, { key: 'district', label: tr('மாவட்டம்', 'District') }, { key: 'state', label: tr('மாநிலம்', 'State') }, { key: 'pincode', label: 'Pincode' }
];

/** Party edit pop-up – used here and on the Order Form (address / GST / Mobile corrections) */
export function PartyEditModal({ party, onSaved, onClose }: { party: Party; onSaved: (p: Party) => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return <RecordModal title={tr(`பார்ட்டி திருத்து — ${party.name}`, `Edit party — ${party.name}`)} fields={PARTY_FIELDS} initial={party} isEdit busy={busy} onClose={onClose}
    onSave={async v => { if (v.name.trim() !== party.name && !window.confirm(tr(`பெயர் மாற்றம்: "${party.name}" → "${v.name.trim()}"

பழைய ஆர்டர் / பில்களில் பழைய பெயரே இருக்கும்; இந்த பார்ட்டிக்கு வாடிக்கையாளர் உள்நுழைவு இணைத்திருந்தால் செக்யூரிட்டியில் பார்ட்டி பெயரையும் மாற்றவும். தொடரவா?`, `Name change: "${party.name}" → "${v.name.trim()}"

Old orders / bills will keep the old name; if a Customer Login is linked to this party, also change the party name in Security. Continue?`))) return; setBusy(true); try { const p = await saveParty({ ...(v as any), id: party.id }); logAction(`Party திருத்தம்: ${p.name}`); notify(tr('✅ பார்ட்டி மாற்றம் மாஸ்டரில் சேமிக்கப்பட்டது.', '✅ Party change saved in Master.')); onSaved(p); } catch (e: any) { notify(errMsg(e), 'err'); } finally { setBusy(false); } }} />;
}

/** Party ➕ pop-up (same full form as the Masters page) – used wherever a new party is added: Order Form etc. Saves into the Party master. */
export function PartyAddModal({ initialName, onSaved, onClose }: { initialName?: string; onSaved: (p: Party) => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return <RecordModal title={tr('புதிய பார்ட்டி (மாஸ்டர்)', 'New party (Master)')} fields={PARTY_FIELDS} initial={{ name: initialName || '', type: PARTY_TYPES[0], state: 'Tamil Nadu' }} isEdit={false} busy={busy} onClose={onClose}
    onSave={async v => { setBusy(true); try { const p = await saveParty({ ...(v as any), id: undefined }); logAction(`Party சேர்ப்பு: ${p.name}`); notify(tr('✅ பார்ட்டி மாஸ்டரில் சேர்க்கப்பட்டது.', '✅ Added to Party Master.')); onSaved(p); } catch (e: any) { notify(errMsg(e), 'err'); } finally { setBusy(false); } }} />;
}

/** simple pick-list masters: names typed once, then SELECTED everywhere */
const LIST_TABS: { tab: string; key: ListKey; label: string; title: string; pick: (m: Masters) => string[] }[] = [
  { tab: 'TAILOR', key: 'tailor', label: '🧵 Tailor', title: 'Tailor', pick: m => m.tailors },
  { tab: 'ITEM', key: 'item', label: '🧶 Fabric Item', title: 'Fabric Item', pick: m => m.itemNames },
  { tab: 'TRIM', key: 'trim', label: '🏷️ Trim', title: 'Trim', pick: m => m.trimNames },
  { tab: 'TRANSPORT', key: 'transport', label: '🚚 Transport', title: 'Transport', pick: m => m.transports },
  { tab: 'COLOUR', key: 'colour', label: '🎨 Colour', title: 'Colour', pick: m => m.colors },
  { tab: 'FIT', key: 'fit', label: '📐 Fit', title: 'Fit', pick: m => m.fits },
  { tab: 'MATERIAL', key: 'material', label: '🧪 Material', title: 'Material', pick: m => m.materials },
  { tab: 'SIZE', key: 'size', label: '📏 Size', title: 'Size', pick: m => m.sizes },
  { tab: 'MODEL', key: 'model', label: '👗 Model', title: 'Model', pick: m => m.models }
];
type Tab = string;
interface Row { id: string; cells: (string | number)[]; raw: Record<string, any>; search: string }

/** 🗂️ Masters – Party, Supplier, Showroom, Product / Design: one format, Add / Edit / Delete, saved straight into the master (no Admin approval) */
export default function MastersModule({ user }: { user: any }) {
  const [tab, setTab] = useState<Tab>('PARTY');
  const [parties, setParties] = useState<Party[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierDetail[]>([]);
  const [shops, setShops] = useState<any[]>([]);
  const [designs, setDesigns] = useState<DesignInfo[]>([]);
  const masters = useMasters();
  const [stored, setStored] = useState<Record<string, string[]>>({});
  const [lnames, setLnames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [form, setForm] = useState<{ row: Row | null } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setError('');
      const [p, s, sh, d, st, ln] = await Promise.all([loadParties(), loadSupplierMaster(), fetchAll('pommys_showrooms', '*').catch(() => [] as any[]), loadDesignMaster(), loadLists().catch(() => ({})), loadBatchNames().catch(() => ({} as Record<string, string>))]);
      setStored(st as Record<string, string[]>); setLnames(ln);
      setParties(p); setSuppliers(Object.values(s).sort((a, b) => a.name.localeCompare(b.name))); setShops(sh); setDesigns(Object.values(d).sort((a, b) => (a.model + a.design).localeCompare(b.model + b.design)));
    } catch (e: any) { setError(tr('மாஸ்டரை ஏற்ற முடியவில்லை: ', 'Could not load Master: ') + errMsg(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setQ(''); setForm(null); }, [tab]);

  const cfg = useMemo(() => {
    if (tab === 'PARTY') return {
      title: 'Party', heads: ['Party', tr('வகை', 'Type'), 'Mobile', tr('ஊர்', 'Town'), 'GST'], fields: PARTY_FIELDS,
      rows: parties.map<Row>(p => ({ id: p.id, raw: p, cells: [p.name, p.type, [p.phone, p.phone2].filter(Boolean).join(' / '), [p.city, p.district].filter(Boolean).join(', '), p.gst], search: `${p.name} ${p.city} ${p.district || ''} ${p.phone} ${p.gst}` }))
    };
    if (tab === 'SUPPLIER') return {
      title: 'Supplier', heads: ['Supplier', tr('ஊர்', 'Town'), 'Mobile', 'GST'],
      fields: [{ key: 'name', label: tr('சப்ளையர் பெயர்', 'Supplier name'), required: true, wide: true }, { key: 'place', label: tr('ஊர்', 'Town') }, { key: 'mobile', label: 'Mobile' }, { key: 'gst', label: 'GST' }, { key: 'email', label: 'Email' }, { key: 'contact', label: tr('தொடர்பு நபர்', 'Contact person') }, { key: 'state', label: tr('மாநிலம்', 'State') }, { key: 'address', label: tr('முகவரி', 'Address'), wide: true }] as MField[],
      rows: suppliers.map<Row>(s => ({ id: s.name, raw: s, cells: [s.name, s.place || '', s.mobile || '', s.gst || ''], search: `${s.name} ${s.place || ''} ${s.mobile || ''} ${s.gst || ''}` }))
    };
    if (tab === 'SHOWROOM') return {
      title: 'Showroom', heads: ['Showroom', tr('முகவரி', 'Address'), 'Phone'],
      fields: [{ key: 'showroom_name', label: tr('ஷோரூம் பெயர்', 'Showroom name'), required: true, readonlyOnEdit: true, wide: true }, { key: 'address', label: tr('முகவரி', 'Address'), wide: true }, { key: 'phone', label: 'Phone' }] as MField[],
      rows: shops.map<Row>(s => ({ id: String(s.id), raw: s, cells: [s.showroom_name, s.address || '', s.phone || ''], search: `${s.showroom_name} ${s.address || ''} ${s.phone || ''}` }))
    };
    const lt = LIST_TABS.find(x => x.tab === tab);
    if (lt) {
      const mine = new Set((stored[lt.key] || []).map(x => x.toLowerCase()));
      return {
        title: lt.title, heads: [tr('பெயர்', 'Name'), tr('மூலம்', 'Source')], fields: [{ key: 'name', label: tr(`${lt.title} பெயர்`, `${lt.title} name`), required: true, wide: true }] as MField[],
        rows: lt.pick(masters).map<Row>(n => ({ id: n, raw: { name: n, stored: mine.has(n.toLowerCase()) }, cells: [n, mine.has(n.toLowerCase()) ? '🗂️ Master' : tr('பழைய பதிவுகளில் இருந்து', 'From old records')], search: n }))
      };
    }
    if (tab === 'LOCAL') return {
      title: 'Local Name', heads: ['Batch Code', 'Local Name'],
      fields: [{ key: 'code', label: 'Batch Code', required: true, readonlyOnEdit: true }, { key: 'name', label: 'Local Name', required: true }] as MField[],
      rows: (Object.entries(lnames) as [string, string][]).sort((a, b) => a[0].localeCompare(b[0])).map<Row>(([c, n]) => ({ id: c, raw: { code: c, name: n }, cells: [c, n], search: `${c} ${n}` }))
    };
    return {
      title: 'Product / Design', heads: ['Model', 'Design', 'Material', 'Fit', 'Sizes', 'Price', 'MRP'],
      fields: [{ key: 'model', label: 'Model / Product', required: true, readonlyOnEdit: true }, { key: 'design', label: 'Design', readonlyOnEdit: true }, { key: 'material', label: 'Material' }, { key: 'fit', label: 'Fit' }, { key: 'sizes', label: 'Sizes (M, L, XL)', wide: true }, { key: 'price', label: 'Price ₹', type: 'number' }, { key: 'mrp', label: 'MRP ₹', type: 'number' }] as MField[],
      rows: designs.map<Row>(d => ({ id: `${d.model}|${d.design}`, raw: d, cells: [d.model, d.design, d.material || '', d.fit || '', d.sizes || '', d.price || '', d.mrp || ''], search: `${d.model} ${d.design} ${d.material || ''} ${d.fit || ''}` }))
    };
  }, [tab, parties, suppliers, shops, designs, stored, lnames, masters]);

  const t = q.trim().toLowerCase();
  const [cap, moreRows] = useCap();
  const shown = cfg.rows.filter(r => !t || r.search.toLowerCase().includes(t));

  const save = once('MastersModule.tsx:save:146', async (v: Record<string, string>) => {
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    const edit = form?.row || null;
    setBusy(true);
    try {
      if (tab === 'PARTY') { if (edit && v.name.trim() !== String(edit.raw.name) && !window.confirm(tr(`பெயர் மாற்றம்: "${edit.raw.name}" → "${v.name.trim()}"

பழைய ஆர்டர் / பில்களில் பழைய பெயரே இருக்கும்; வாடிக்கையாளர் உள்நுழைவு இணைத்திருந்தால் செக்யூரிட்டியில் பார்ட்டி பெயரையும் மாற்றவும். தொடரவா?`, `Name change: "${edit.raw.name}" → "${v.name.trim()}"

Old orders / bills will keep the old name; if a Customer Login is linked, also change the party name in Security. Continue?`))) return; const p = await saveParty({ ...(v as any), id: edit?.id }); logAction(`Party ${edit ? 'திருத்தம்' : 'சேர்ப்பு'}: ${p.name}`); }
      else if (LIST_TABS.some(x => x.tab === tab)) {
        const lt = LIST_TABS.find(x => x.tab === tab)!;
        if (edit && edit.raw.stored) await renameInList(lt.key, String(edit.raw.name), v.name); else await addToList(lt.key, v.name);
        logAction(`${lt.title} Master: ${v.name}`); masters.reload();
      }
      else if (tab === 'LOCAL') {
        if (!v.code.trim() || !v.name.trim()) throw new Error(tr('பேட்ச் கோடு, லோக்கல் பெயர் இரண்டும் தேவை.', 'Both Batch Code and Local Name are required.'));
        await saveBatchNames({ [v.code.trim()]: v.name.trim() }); logAction(`Local Name: ${v.code} = ${v.name}`);
      }
      else if (tab === 'SUPPLIER') { await replaceSupplier(edit ? String(edit.raw.name) : null, v as any); logAction(`Supplier ${edit ? 'திருத்தம்' : 'சேர்ப்பு'}: ${v.name}`); }
      else if (tab === 'SHOWROOM') {
        if (edit) { const { error: e } = await supabase.from('pommys_showrooms').update({ address: v.address.trim(), phone: v.phone.trim() }).eq('id', edit.raw.id); if (e) throw e; }
        else {
          const name = v.showroom_name.trim(); if (!name) throw new Error(tr('ஷோரூம் பெயர் தேவை.', 'Showroom name is required.'));
          if (shops.some(s => String(s.showroom_name).trim().toLowerCase() === name.toLowerCase())) throw new Error(tr(`"${name}" ஏற்கனவே உள்ளது.`, `"${name}" already exists.`));
          const { error: e } = await supabase.from('pommys_showrooms').insert([{ showroom_name: name, address: v.address.trim(), phone: v.phone.trim() }]); if (e) throw e;
        }
        logAction(`Showroom ${edit ? 'திருத்தம்' : 'சேர்ப்பு'}: ${v.showroom_name}`);
      } else {
        if (!v.model.trim()) throw new Error(tr('மாடல் தேவை.', 'Model is required.'));
        const nums = { price: Number(v.price) || 0, mrp: Number(v.mrp) || 0 };
        if (edit) await replaceDesignBasics(String(edit.raw.model), String(edit.raw.design), { material: v.material, fit: v.fit, sizes: v.sizes, ...nums });
        else await saveDesignInfo([{ model: v.model.trim(), design: v.design.trim() || '-', material: v.material, fit: v.fit, sizes: v.sizes, price: nums.price, mrp: nums.mrp }]);
        logAction(`Product/Design ${edit ? 'திருத்தம்' : 'சேர்ப்பு'}: ${v.model} ${v.design}`);
      }
      notify(tr('✅ மாஸ்டரில் சேமிக்கப்பட்டது.', '✅ Saved in Master.')); setForm(null); await load();
    } catch (e: any) { notify(errMsg(e), 'err'); } finally { setBusy(false); }
  });

  const remove = once('MastersModule.tsx:remove:181', async (r: Row) => {
    if (isOffline()) return notify(OFFLINE_MSG, 'err');
    setBusy(true);
    try {
      if (tab === 'PARTY') {
        const imp = await partyImpact(String(r.raw.name));
        if (!askDelete(`Party "${r.raw.name}"`, imp, tr('உறுதியாக நீக்கவா?', 'Delete for sure?'))) return;
        await deleteParty(r.id, imp.lines);
      } else if (LIST_TABS.some(x => x.tab === tab)) {
        const lt = LIST_TABS.find(x => x.tab === tab)!;
        if (!r.raw.stored) return notify(tr('இது பழைய பதிவுகளில் இருந்து வருகிறது; மாஸ்டரில் இல்லை. "📌 மாஸ்டரில் சேர்" மூலம் மாஸ்டர் ஆக்கலாம்.', 'This comes from old records; it is not in Master. Use "📌 Add to Master" to make it a Master entry.'), 'err');
        if (!window.confirm(tr(`"${r.raw.name}" பட்டியலில் இருந்து நீக்கவா?

• பழைய பதிவுகளில் இந்தப் பெயர் இருந்தால் பட்டியலில் தொடர்ந்து தெரியும்.
• தேவைப்பட்டால் "📌 மாஸ்டரில் சேர்" மூலம் மீண்டும் சேர்க்கலாம்.`, `Remove "${r.raw.name}" from the list?

• If this name is in old records it will keep showing in the list.
• If needed you can add it back with "📌 Add to Master".`))) return;
        await removeFromList(lt.key, String(r.raw.name)); masters.reload();
      } else if (tab === 'LOCAL') {
        const imp = { lines: [tr('இந்த பேட்ச்சின் லோக்கல் பெயர் மட்டும் நீங்கும்; பேட்ச் / ஸ்டாக் மாறாது.', 'Only this batch\'s Local Name is removed; the batch / stock does not change.')], heavy: false };
        if (!askDelete(`Local Name "${r.raw.name}" (Batch ${r.raw.code})`, imp, tr('உறுதியாக நீக்கவா?', 'Delete for sure?'))) return;
        await deleteBatchName(String(r.raw.code), imp.lines);
      } else if (tab === 'SUPPLIER') {
        const imp = await supplierImpact(String(r.raw.name));
        if (!askDelete(`Supplier "${r.raw.name}"`, imp, tr('உறுதியாக நீக்கவா?', 'Delete for sure?'))) return;
        await deleteSupplier(String(r.raw.name), imp.lines);
      } else if (tab === 'SHOWROOM') {
        const name = String(r.raw.showroom_name).trim();
        const { data: trRows } = await supabase.from('pommys_showroom_transfers').select('id').eq('showroom_name', name).limit(1);
        if (trRows && trRows.length > 0) return notify(tr(`"${name}" ஷோரூமுக்கு ஸ்டாக் டிரான்ஸ்ஃபர் பதிவுகள் உள்ளன — நீக்க முடியாது.`, `"${name}" showroom has stock transfer records — cannot be deleted.`), 'err');
        const lines = await confirmDeleteRow('pommys_showrooms', r.raw, `Showroom "${name}"`, true);
        if (!lines) return;
        await safeDeleteRow('pommys_showrooms', r.raw, `Showroom: ${name}`, lines);
      } else {
        const imp = await designImpact(String(r.raw.model), String(r.raw.design));
        if (!askDelete(`"${r.raw.model} ${r.raw.design}" Master`, imp, tr('உறுதியாக நீக்கவா?', 'Delete for sure?'))) return;
        await deleteDesign(String(r.raw.model), String(r.raw.design), imp.lines);
      }
      logAction(`${cfg.title} நீக்கம்: ${r.cells[0]} (${user?.full_name || ''})`);
      notify(tr('நீக்கப்பட்டது.', 'Deleted.')); await load();
    } catch (e: any) { notify(tr('நீக்க முடியவில்லை: ', 'Could not delete: ') + errMsg(e), 'err'); } finally { setBusy(false); }
  });

  if (loading) return <Loading />;
  const tabBtn = (k: Tab, label: string) => <button type="button" onClick={() => setTab(k)} style={{ ...styles.secondaryBtn, ...(tab === k ? { background: '#0f172a', color: 'white' } : {}), padding: '6px 14px' }}>{label}</button>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {error && <ErrorBanner message={error} onRetry={load} />}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{tabBtn('PARTY', '👤 Party')}{tabBtn('SUPPLIER', '🏭 Supplier')}{tabBtn('SHOWROOM', '🏬 Showroom')}{tabBtn('DESIGN', '👕 Product / Design')}{tabBtn('LOCAL', '🔤 Local Name')}{LIST_TABS.map(x => <span key={x.tab}>{tabBtn(x.tab, x.label)}</span>)}</div>
      <div style={styles.card}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          <h4 style={{ margin: 0, color: '#0f172a' }}>{tr(`🗂️ ${cfg.title} மாஸ்டர்`, `🗂️ ${cfg.title} Master`)}</h4>
          <span style={{ fontSize: 12, color: '#64748b' }}>{shown.length} / {cfg.rows.length}</span>
          <input type="text" aria-label={tr('மாஸ்டர் தேடல்', 'Master Search')} placeholder={tr('🔍 தேடுக...', '🔍 Search...')} value={q} onChange={e => setQ(e.target.value)} style={{ ...styles.input, maxWidth: 260 }} />
          <button type="button" onClick={() => downloadCsv(`master-${cfg.title}-${todayStr()}.csv`, [cfg.heads, ...shown.map(r => r.cells.map(c => String(c ?? '')))])} style={{ ...styles.secondaryBtn, marginLeft: 'auto' }} disabled={shown.length === 0}>{tr(`⬇️ CSV`, `⬇️ CSV`)}</button>
          <button type="button" onClick={() => setForm({ row: null })} style={styles.primaryBtn}>{tr(`➕ புதிய ${cfg.title}`, `➕ New ${cfg.title}`)}</button>
        </div>
        <div style={{ fontSize: 11, color: '#64748b', marginBottom: 8 }}>{tr(`இங்கு சேர்ப்பது / திருத்துவது / நீக்குவது நேரடியாக மாஸ்டரில் பதிவாகும் (அட்மின் ஒப்புதல் தேவையில்லை). மற்ற பக்கங்களில் ➕ கொடுத்தாலும் இதே மாஸ்டரில்தான் சேமிக்கப்படும்.`, `Adding / editing / deleting here is recorded directly in Master (no Admin approval needed). Using ➕ on other pages also saves to this same Master.`)}</div>
        <TableWrap minWidth={720}>
          <thead><tr style={{ background: '#0f172a', color: 'white' }}>{[...cfg.heads, 'Action'].map(h => <th key={h} style={styles.thSub}>{h}</th>)}</tr></thead>
          <tbody>
            {shown.length === 0 && <EmptyRow cols={cfg.heads.length + 1} text={tr('பதிவுகள் இல்லை.', 'No records.')} />}
            {shown.slice(0, cap).map(r => (
              <tr key={r.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                {r.cells.map((c, i) => <td key={i} style={{ ...styles.td, ...(i === 0 ? { fontWeight: 'bold' } : {}) }}>{c}</td>)}
                <td style={styles.td}><div style={{ display: 'flex', gap: 5 }}>
                  <button type="button" aria-label={tr(`திருத்து ${r.cells[0]}`, `Edit ${r.cells[0]}`)} onClick={() => { if (LIST_TABS.some(x => x.tab === tab) && !r.raw.stored) { setBusy(true); addToList(LIST_TABS.find(x => x.tab === tab)!.key, String(r.raw.name)).then(() => { masters.reload(); return load(); }).then(() => notify(tr('✅ மாஸ்டரில் சேர்க்கப்பட்டது.', '✅ Added to Master.'))).catch((e: any) => notify(errMsg(e), 'err')).finally(() => setBusy(false)); } else setForm({ row: r }); }} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 11 }}>{LIST_TABS.some(x => x.tab === tab) && !r.raw.stored ? tr('📌 மாஸ்டரில் சேர்', '📌 Add to Master') : tr('✏️ திருத்து', '✏️ Edit')}</button>
                  <button type="button" aria-label={tr(`நீக்கு ${r.cells[0]}`, `Delete ${r.cells[0]}`)} disabled={busy} onClick={() => remove(r)} style={styles.dangerBtn}>{tr(`🗑 நீக்கு`, `🗑 Delete`)}</button>
                </div></td>
              </tr>))}
            <MoreRow cols={cfg.heads.length + 1} total={shown.length} cap={cap} onMore={moreRows} />
          </tbody>
        </TableWrap>
      </div>
      {form && <RecordModal key={`${tab}-${form.row?.id || 'new'}`} title={`${cfg.title} ${form.row ? tr('திருத்து', 'Edit') : tr('சேர்', 'Add')}`} fields={cfg.fields as MField[]} initial={form.row ? form.row.raw : (tab === 'PARTY' ? { type: PARTY_TYPES[0], state: 'Tamil Nadu' } : {})} isEdit={!!form.row} busy={!!busy} onSave={v => { void save(v); }} onClose={() => { setForm(null); }} />}
    </div>
  );
}
