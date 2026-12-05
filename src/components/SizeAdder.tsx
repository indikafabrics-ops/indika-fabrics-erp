import { useState } from 'react';
import { sortSizes, type SizeMap } from '../lib/sizeLedger';
import { notify, styles } from './ui';
import { tr } from '../lib/i18n';

/**
 * Size entry as "pick a size → type Pcs → + Add" (instead of a grid of empty boxes).
 *  - added sizes are listed as lines (Pcs editable, ✕ removes)
 *  - "Size இல்லை (மொத்த Pcs)" adds one plain total line (only when allowNoSize)
 *  - `avail` (optional) limits each size to what is left
 */
export default function SizeAdder({ options, avail, value, onChange, pcs, onPcs, allowNoSize }: {
  options: string[]; avail?: SizeMap; value: Record<string, string>; onChange: (v: Record<string, string>) => void;
  pcs: string; onPcs: (v: string) => void; allowNoSize: boolean;
}) {
  const [size, setSize] = useState('');
  const [qty, setQty] = useState('');
  const keys = Object.keys(value).filter(k => Number(value[k]) > 0 || value[k] === '').sort(sortSizes);
  const usedTotal = keys.reduce((a, k) => a + Math.floor(Number(value[k]) || 0), 0);
  const noSizeMode = allowNoSize && keys.length === 0 && Number(pcs) > 0;
  const total = noSizeMode ? Math.floor(Number(pcs)) : usedTotal;
  const NONE = '__none__';
  const choices = options.filter(o => avail === undefined || (avail[o] ?? 0) > 0 || value[o] !== undefined);

  const add = () => {
    const q = Math.floor(Number(qty));
    if (!size) return notify(tr('சைஸ் தேர்வு செய்யவும்.', 'Select a size.'), 'err');
    if (!(q > 0)) return notify(tr('பீஸ் உள்ளிடவும்.', 'Enter Pcs.'), 'err');
    if (size === NONE) { onChange({}); onPcs(String(q)); setQty(''); setSize(''); return; }
    const cur = Math.floor(Number(value[size]) || 0);
    if (avail && avail[size] !== undefined && cur + q > avail[size]) return notify(tr(`சைஸ் ${size}: மீதம் ${avail[size] - cur} பீஸ் மட்டுமே.`, `Size ${size}: only ${avail[size] - cur} Pcs left.`), 'err');
    onPcs('');
    onChange({ ...value, [size]: String(cur + q) });
    setQty(''); setSize('');
  };
  const del = (k: string) => { const n = { ...value }; delete n[k]; onChange(n); };

  return (
    <div>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 'bold', color: '#475569' }}>{tr(`சைஸ்`, `Size`)}</div>
          <select aria-label={tr('சைஸ் சேர்', 'Add Size')} value={size} onChange={e => setSize(e.target.value)} style={{ ...styles.tblInput, minWidth: 150 }}>
            <option value="">{tr(`-- சைஸ் தேர்வு --`, `-- Select size --`)}</option>
            {choices.map(o => <option key={o} value={o}>{o}{avail && avail[o] !== undefined ? tr(` (மீதம் ${avail[o] - Math.floor(Number(value[o]) || 0)})`, ` (${avail[o] - Math.floor(Number(value[o]) || 0)} left)`) : ''}</option>)}
            {allowNoSize && <option value={NONE}>{tr(`சைஸ் இல்லை (மொத்த பீஸ்)`, `No size (total Pcs)`)}</option>}
          </select>
        </div>
        <div>
          <div style={{ fontSize: 11, fontWeight: 'bold', color: '#475569' }}>{tr(`பீஸ்`, `Pcs`)}</div>
          <input aria-label={tr('சைஸ் பீஸ் சேர்', 'Add Size Pcs')} type="number" min="1" step="1" placeholder={tr('பீஸ்', 'Pcs')} value={qty} onChange={e => setQty(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} style={{ ...styles.tblInput, width: 90 }} />
        </div>
        <button type="button" aria-label={tr('சைஸ் வரி சேர்', 'Add Size Line')} onClick={add} style={{ background: '#dcfce7', color: '#15803d', border: '1px solid #86efac', borderRadius: 6, padding: '8px 14px', fontWeight: 'bold', cursor: 'pointer' }}>{tr(`+ சேர்`, `+ Add`)}</button>
      </div>
      {(keys.length > 0 || noSizeMode) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: 8 }}>
          {keys.map(k => (
            <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: 6, padding: '3px 6px', fontSize: 12 }}>
              <b>{k}</b>
              <input aria-label={tr(`சைஸ் ${k} பீஸ்`, `Size ${k} Pcs`)} type="number" min="1" step="1" max={avail && avail[k] !== undefined ? avail[k] : undefined} value={value[k]} onChange={e => onChange({ ...value, [k]: e.target.value })} style={{ ...styles.tblInput, width: 64, padding: '3px 4px' }} />
              <button type="button" aria-label={tr(`சைஸை நீக்கு ${k}`, `Remove size ${k}`)} onClick={() => del(k)} style={{ border: 'none', background: 'transparent', color: '#dc2626', cursor: 'pointer', fontWeight: 'bold' }}>✕</button>
            </span>
          ))}
          {noSizeMode && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#fff7ed', border: '1px solid #fdba74', borderRadius: 6, padding: '3px 6px', fontSize: 12 }}>
              <b>{tr(`சைஸ் இல்லை`, `No size`)}</b>
              <input aria-label={tr('சைஸ் இல்லாத மொத்த பீஸ்', 'Total Pcs without size')} type="number" min="1" step="1" value={pcs} onChange={e => onPcs(e.target.value)} style={{ ...styles.tblInput, width: 72, padding: '3px 4px' }} />
              <button type="button" aria-label={tr('சைஸ் இல்லா வரியை நீக்கு', 'Remove no-size line')} onClick={() => onPcs('')} style={{ border: 'none', background: 'transparent', color: '#dc2626', cursor: 'pointer', fontWeight: 'bold' }}>✕</button>
            </span>
          )}
        </div>
      )}
      <div style={{ fontSize: '12px', color: '#0369a1', marginTop: '4px' }}>{tr(`மொத்தம்:`, `Total:`)} <b>{total}</b> {tr(`பீஸ்`, `Pcs`)}</div>
    </div>
  );
}
