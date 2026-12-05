import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { once } from '../lib/once';
import { supabase, fetchAll, errMsg } from '../lib/supabase';
import { TRIM_UNITS } from '../lib/constants';
import { num, uniqueSorted } from '../lib/helpers';
import { getSettings } from '../lib/settings';
import { logAction } from '../lib/audit';
import { adjustTrimQty } from '../lib/storeIssue';
import RowActions from '../components/RowActions';
import ShareBar from '../components/ShareBar';
import TrimIssuePanel from './TrimIssuePanel';
import { EmptyRow, ErrorBanner, Loading, SelectNew, TableWrap, notify, styles } from '../components/ui';
import { tr } from '../lib/i18n';

export default function StoreRoomModule({ user }: { user?: any }) {
  const [trims, setTrims] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [itemName, setItemName] = useState('');
  const [unit, setUnit] = useState('Mtr');
  const [qty, setQty] = useState('');
  const [direction, setDirection] = useState<'IN' | 'OUT'>('IN');
  const [minLevel, setMinLevel] = useState(String(getSettings().lowStockDefault));
  const [saving, setSaving] = useState(false);
  const [formKey, setFormKey] = useState(0);

  const load = useCallback(async () => {
    setError('');
    try {
      const rows = await fetchAll('pommys_store_trims', '*');
      rows.sort((a, b) => String(a.item_name).localeCompare(String(b.item_name)));
      setTrims(rows);
    } catch (err: any) {
      setError(tr('டிரிம்களை ஏற்ற முடியவில்லை (pommys_store_trims டேபிள் இருக்கிறதா?): ', 'Could not load trims (does the pommys_store_trims table exist?): ') + errMsg(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const existing = trims.find(t => String(t.item_name).trim().toLowerCase() === itemName.trim().toLowerCase());

  const handleItemChange = (v: string) => {
    setItemName(v);
    const found = trims.find(t => t.item_name === v);
    if (found) setUnit(found.unit || 'Mtr');
  };

  const handleSubmit = once('StoreRoomModule.tsx:handleSubmit:47', async (e: FormEvent) => {
    e.preventDefault();
    const name = itemName.trim();
    const q = num(qty);
    if (!name) return notify(tr('டிரிம் / அக்சசரி தேர்வு செய்யவும்.', 'Select a Trim / Accessory.'), 'err');
    if (q <= 0) return notify(tr('அளவு 0-ஐ விடப் பெரிதாக இருக்க வேண்டும்.', 'Quantity must be greater than 0.'), 'err');

    setSaving(true);
    try {
      if (existing) {
        const { after: newQty } = await adjustTrimQty(existing.id, direction === 'IN' ? q : -q, existing.unit);
        logAction(`Store Room ${direction}: ${name} ${direction === 'IN' ? '+' : '-'}${q} ${existing.unit} (மீதம் ${newQty})`);
        notify(tr(`✅ ${name}: ${direction === 'IN' ? '+' : '-'}${q} ${existing.unit} → மீதம் ${newQty}`, `✅ ${name}: ${direction === 'IN' ? '+' : '-'}${q} ${existing.unit} → balance ${newQty}`));
      } else {
        if (direction === 'OUT') throw new Error(tr('இந்தப் பொருள் ஸ்டாக்கில் இல்லை. முதலில் "IN" ஆகச் சேர்க்கவும்.', 'This item is not in stock. Add it as "IN" first.'));
        const { error: insErr } = await supabase.from('pommys_store_trims').insert([{ item_name: name, unit, qty: q, reorder_level: num(minLevel) || getSettings().lowStockDefault }]);
        if (insErr) throw insErr;
        logAction(`Store Room புதிய Item: ${name} ${q} ${unit}`);
        notify(tr(`✅ புதிய பொருள் "${name}" சேர்க்கப்பட்டது.`, `✅ New item "${name}" added.`));
      }
      setItemName('');
      setQty('');
      setFormKey(k => k + 1);
      await load();
    } catch (err: any) {
      notify(errMsg(err), 'err');
    } finally {
      setSaving(false);
    }
  });

  const saveMin = async (row: any, value: string) => {
    const v = Math.max(0, num(value));
    if (v === num(row.reorder_level)) return;
    const { error: updErr } = await supabase.from('pommys_store_trims').update({ reorder_level: v }).eq('id', row.id);
    if (updErr) notify(tr('குறைந்தபட்ச அளவைச் சேமிக்க முடியவில்லை: ', 'Could not save min level: ') + errMsg(updErr), 'err');
    else { notify(tr('குறைந்தபட்ச அளவு புதுப்பிக்கப்பட்டது.', 'Min level updated.'), 'info'); load(); }
  };

  const lowCount = trims.filter(t => num(t.qty) <= num(t.reorder_level ?? getSettings().lowStockDefault)).length;

  return (
    <>
    <div style={styles.card}>
      <h4 style={{ margin: '0 0 16px 0', color: '#0f172a' }}>{tr(`🏪 ஸ்டோர் ரூம், டிரிம்ஸ் & அக்சசரிஸ்`, `🏪 Store Room, Trims & Accessories`)}</h4>
      {error && <div style={{ marginBottom: '14px' }}><ErrorBanner message={error} onRetry={load} /></div>}

      <form key={formKey} onSubmit={handleSubmit} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', marginBottom: '20px', alignItems: 'end' }}>
        <div>
          <label style={styles.label}>{tr(`டிரிம் / அக்சசரி`, `Trim / Accessory`)}</label>
          <SelectNew value={itemName} onChange={handleItemChange} options={uniqueSorted(trims.map(t => t.item_name))} placeholder={tr('-- பொருள் தேர்வு --', '-- Select Item --')} newLabel={tr('+ புதிய பொருள்', '+ New Item')} />
        </div>
        <div>
          <label style={styles.label}>{tr(`IN / OUT`, `IN / OUT`)}</label>
          <select value={direction} onChange={e => setDirection(e.target.value as 'IN' | 'OUT')} style={styles.input}>
            <option value="IN">{tr(`➕ IN (வாங்கியது)`, `➕ IN (purchased)`)}</option>
            <option value="OUT">{tr(`➖ OUT (பொதுப் பயன்பாடு)`, `➖ OUT (general use)`)}</option>
          </select>
        </div>
        <div>
          <label style={styles.label}>{tr(`அலகு`, `Unit`)}</label>
          <select value={existing ? existing.unit : unit} onChange={e => setUnit(e.target.value)} disabled={!!existing} style={styles.input}>
            {TRIM_UNITS.map(u => <option key={u} value={u}>{u}</option>)}
          </select>
        </div>
        <div>
          <label style={styles.label}>{tr(`அளவு`, `Quantity`)}</label>
          <input type="number" min="0" step="any" placeholder={tr('அளவு', 'Quantity')} value={qty} onChange={e => setQty(e.target.value)} style={styles.input} />
        </div>
        {!existing && itemName.trim() && (
          <div>
            <label style={styles.label}>{tr(`குறைந்தபட்ச அளவு (குறைவு எச்சரிக்கை)`, `Min Level (Low alert)`)}</label>
            <input type="number" min="0" value={minLevel} onChange={e => setMinLevel(e.target.value)} style={styles.input} />
          </div>
        )}
        <button type="submit" disabled={saving} style={{ ...styles.primaryBtn, background: direction === 'IN' ? '#059669' : '#d97706' }}>
          {saving ? tr('சேமிக்கிறது...', 'Saving...') : direction === 'IN' ? tr('+ ஸ்டாக் சேர்', '+ Add Stock') : tr('− ஸ்டாக் இஷ்யூ', '− Issue Stock')}
        </button>
      </form>

      {lowCount > 0 && (
        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', padding: '10px 12px', borderRadius: '8px', fontSize: '13px', fontWeight: 'bold', marginBottom: '14px' }}>
          {tr(`⚠️ ${lowCount} பொருள்(கள்) குறைந்த ஸ்டாக்கில் உள்ளன`, `⚠️ ${lowCount} item(s) are low in stock`)}
        </div>
      )}

      {!loading && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '8px' }}>
          <ShareBar doc={{ title: tr('ஸ்டோர் ரூம் டிரிம்ஸ்', 'Store Room Trims'), headers: [tr('டிரிம்', 'Trim'), tr('அலகு', 'Unit'), tr('கிடைப்பது', 'Available'), tr('குறைந்தபட்ச அளவு', 'Min Level'), tr('நிலை', 'Status')], rows: trims.map(t => [t.item_name, t.unit, num(t.qty), num(t.reorder_level ?? getSettings().lowStockDefault), num(t.qty) <= num(t.reorder_level ?? getSettings().lowStockDefault) ? 'LOW' : 'OK']), footer: [tr(`குறைவான ஸ்டாக்: ${trims.filter(t => num(t.qty) <= num(t.reorder_level ?? getSettings().lowStockDefault)).length}`, `Low stock: ${trims.filter(t => num(t.qty) <= num(t.reorder_level ?? getSettings().lowStockDefault)).length}`)] }} />
        </div>
      )}
      {loading ? <Loading /> : (
        <TableWrap minWidth={560}>
          <thead>
            <tr style={{ background: '#0f172a', color: 'white' }}>
              <th style={styles.thSub}>{tr(`டிரிம் / அக்சசரி`, `Trim / Accessory`)}</th>
              <th style={styles.thSub}>{tr(`அலகு`, `Unit`)}</th>
              <th style={styles.thSub}>{tr(`கிடைக்கும் அளவு`, `Available Qty`)}</th>
              <th style={styles.thSub}>{tr(`குறைந்தபட்ச அளவு`, `Min Level`)}</th>
              <th style={styles.thSub}>{tr(`நிலை`, `Status`)}</th>
              {user && <th style={styles.thSub}>{tr(`செயல்`, `Action`)}</th>}
            </tr>
          </thead>
          <tbody>
            {trims.length === 0 ? <EmptyRow cols={user ? 6 : 5} text={tr('டிரிம்ஸ் ஸ்டாக் எதுவும் இல்லை', 'No Trims stock')} /> : trims.map(t => {
              const low = num(t.qty) <= num(t.reorder_level ?? getSettings().lowStockDefault);
              return (
                <tr key={t.id} style={{ borderBottom: '1px solid #e2e8f0', background: low ? '#fffbeb' : 'white' }}>
                  <td style={styles.td}><strong>{t.item_name}</strong></td>
                  <td style={styles.td}>{t.unit}</td>
                  <td style={{ ...styles.td, fontWeight: 'bold' }}>{t.qty}</td>
                  <td style={styles.td}>
                    <input type="number" min="0" defaultValue={t.reorder_level ?? getSettings().lowStockDefault} onBlur={e => saveMin(t, e.target.value)} style={{ ...styles.tblInput, width: '80px' }} />
                  </td>
                  <td style={styles.td}>{low ? tr('⚠️ ஸ்டாக் குறைவு', '⚠️ Low Stock') : tr('✅ போதுமானது', '✅ Sufficient')}</td>
                  {user && <td style={styles.td}><RowActions user={user} table="pommys_store_trims" row={t} label={`Trim ${t.item_name}`} fields={['item_name', 'unit', 'qty', 'reorder_level']} onDone={load} /></td>}
                </tr>
              );
            })}
          </tbody>
        </TableWrap>
      )}
    </div>
    {!loading && <TrimIssuePanel trims={trims} user={user} onStockChanged={load} />}
    </>
  );
}
