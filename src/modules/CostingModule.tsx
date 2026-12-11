import { useEffect, useState } from 'react';
import { fetchAll } from '../lib/supabase';
import { money, num, r3 } from '../lib/helpers';
import { loadDesignMaster, saveDesignInfo, type DesignInfo } from '../lib/masterStore';
import { logAction } from '../lib/audit';
import { errMsg } from '../lib/supabase';
import { Field, notify, styles } from '../components/ui';
import CostSheetEditor from '../components/CostSheetEditor';
import FabricCostTab from '../components/FabricCostTab';
import { tr } from '../lib/i18n';

export default function CostingModule({ admin = false }: { admin?: boolean }) {
  const [ctab, setCtab] = useState<'sheet' | 'fixer' | 'fabric'>('sheet');
  const [stock, setStock] = useState<any[]>([]);
  const [stockId, setStockId] = useState('');
  const [fabricRate, setFabricRate] = useState('');
  const [consumption, setConsumption] = useState('');
  const [stitching, setStitching] = useState('55');
  const [trims, setTrims] = useState('15');
  const [packing, setPacking] = useState('0');
  const [wholesaleMargin, setWholesaleMargin] = useState('25');
  const [retailMargin, setRetailMargin] = useState('50');
  // save the fixed rate straight into the Design Master (Price = Wholesale, MRP = Retail) so Bills / Orders / Catalog use it
  const [designs, setDesigns] = useState<DesignInfo[]>([]);
  const [dKey, setDKey] = useState('');
  const [dSize, setDSize] = useState('');
  const [pPrice, setPPrice] = useState('');
  const [pMrp, setPMrp] = useState('');
  const [savingRate, setSavingRate] = useState(false);
  useEffect(() => { loadDesignMaster().then(m => setDesigns(Object.values(m).sort((a, b) => (a.model + a.design).localeCompare(b.model + b.design)))).catch(() => setDesigns([])); }, []);
  const curDesign = designs.find(d => `${d.model}|${d.design}` === dKey);

  useEffect(() => {
    fetchAll('pommys_fabric_stock', 'id,item_name,design_no,color,rate_per_meter,gst_percentage')
      .then(rows => setStock(rows.filter(r => num(r.rate_per_meter) > 0).reverse()))
      .catch(() => setStock([]));
  }, []);

  const pick = (id: string) => {
    setStockId(id);
    const s = stock.find(x => String(x.id) === String(id));
    if (s) setFabricRate(String(s.rate_per_meter));
  };

  const fabricCost = num(fabricRate) * num(consumption);
  const totalCost = fabricCost + num(stitching) + num(trims) + num(packing);
  const wholesale = totalCost + (totalCost * num(wholesaleMargin)) / 100;
  const retail = totalCost + (totalCost * num(retailMargin)) / 100;

  const useCalc = () => { setPPrice(String(Math.round(wholesale))); setPMrp(String(Math.round(retail))); };
  const saveRate = async () => {
    if (!curDesign) return notify(tr('முதலில் மாடல் / டிசைன் தேர்வு செய்யவும்.', 'Select a Model / Design first.'), 'err');
    const price = num(pPrice), mrp = num(pMrp);
    if (!(price > 0) && !(mrp > 0)) return notify(tr('விலை அல்லது எம்ஆர்பி உள்ளிடவும்.', 'Enter Price or MRP.'), 'err');
    if (price > 0 && mrp > 0 && mrp < price) return notify(tr('எம்ஆர்பி, விலையை விடக் குறைவாக இருக்க முடியாது.', 'MRP cannot be lower than Price.'), 'err');
    const sz = dSize.trim();
    const was = sz ? curDesign.rates?.[sz] : { price: curDesign.price, mrp: curDesign.mrp };
    if (!window.confirm(tr(`${curDesign.model} ${curDesign.design !== '-' ? curDesign.design : ''}${sz ? ' — சைஸ் ' + sz : tr(' (எல்லா சைஸ்)', ' (all sizes)')}

இப்போது: விலை ${was?.price || '-'} • எம்ஆர்பி ${was?.mrp || '-'}
புதியது: விலை ${price || '-'} • எம்ஆர்பி ${mrp || '-'}

டிசைன் மாஸ்டரில் சேமிக்கவா?`, `${curDesign.model} ${curDesign.design !== '-' ? curDesign.design : ''}${sz ? ' — Size ' + sz : tr(' (எல்லா சைஸ்)', ' (all sizes)')}

Now: Price ${was?.price || '-'} • MRP ${was?.mrp || '-'}
New: Price ${price || '-'} • MRP ${mrp || '-'}

Save in Design Master?`))) return;
    setSavingRate(true);
    try {
      await saveDesignInfo([{ model: curDesign.model, design: curDesign.design, ...(sz ? { rates: { [sz]: { price: price || undefined, mrp: mrp || undefined } } } : { price, mrp }) }]);
      logAction(`Rate Fixer → Design Master: ${curDesign.model} ${curDesign.design}${sz ? ' ' + sz : ''} Price ${price} MRP ${mrp}`);
      notify(tr('✅ டிசைன் மாஸ்டரில் விலை / எம்ஆர்பி சேமிக்கப்பட்டது.', '✅ Price / MRP saved in Design Master.'));
      setDesigns(Object.values(await loadDesignMaster()).sort((a, b) => (a.model + a.design).localeCompare(b.model + b.design)));
    } catch (e: any) { notify(tr('சேமிக்க முடியவில்லை: ', 'Could not save: ') + errMsg(e), 'err'); } finally { setSavingRate(false); }
  };

  const num_ = (value: string, set: (v: string) => void, extra: any = {}) => (
    <input type="number" min="0" step="any" value={value} onChange={e => set(e.target.value)} style={styles.input} {...extra} />
  );

  const tabs = (
    <div style={{ display: 'flex', gap: '6px', marginBottom: '14px', flexWrap: 'wrap' }}>
      {([['sheet', tr('📋 காஸ்ட் ஷீட் (மாடல் வாரியாக)', '📋 Cost Sheet (by model)')], ['fixer', tr('🧮 ரேட் ஃபிக்ஸர்', '🧮 Rate Fixer')], ...(admin ? [['fabric', tr('🧵 துணி செலவு (பஞ்சு → ஆடை)', '🧵 Fabric cost (cotton → garment)')]] as const : [])] as const).map(([k, l]) => (
        <button key={k} type="button" onClick={() => setCtab(k)} style={{ ...styles.secondaryBtn, background: ctab === k ? '#1e293b' : 'transparent', color: ctab === k ? 'white' : '#475569' }}>{l}</button>
      ))}
    </div>
  );
  if (ctab === 'sheet') return <div style={styles.card}>{tabs}<CostSheetEditor /></div>;
  if (ctab === 'fabric' && admin) return <div style={styles.card}>{tabs}<FabricCostTab /></div>;
  return (
    <div style={styles.card}>
      {tabs}
      <h4 style={{ margin: '0 0 16px 0', color: '#0f172a' }}>{tr(`🧮 ஆடைக் காஸ்டிங் & ரேட் ஃபிக்ஸர்`, `🧮 Garment Costing & Rate Fixer`)}</h4>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '14px', marginBottom: '20px' }}>
        <div style={{ gridColumn: 'span 2' }}>
          <Field label={tr('துணி (ஸ்டாக்கில் இருந்து விலை எடுக்க)', 'Fabric (to take the rate from stock)')}>
            <select value={stockId} onChange={e => pick(e.target.value)} style={styles.input}>
              <option value="">{tr(`-- துணி தேர்வு (விருப்பம்) --`, `-- Select Fabric (Optional) --`)}</option>
              {stock.map(s => <option key={s.id} value={s.id}>{s.item_name} | {s.design_no}{s.color && s.color !== '-' ? ` (${s.color})` : ''} — ₹{s.rate_per_meter}/M</option>)}
            </select>
          </Field>
        </div>
        <Field label={tr('துணி ரேட் / மீட்டர் (₹)', 'Fabric Rate / Meter (₹)')}>{num_(fabricRate, setFabricRate)}</Field>
        <Field label={tr('பயன்பாடு (மீட்டர் / பீஸ்)', 'Consumption (Meter / Pc)')}>{num_(consumption, setConsumption)}</Field>
        <Field label={tr('தையல் / ஜாப்வொர்க் (₹)', 'Stitching / Jobwork (₹)')}>{num_(stitching, setStitching)}</Field>
        <Field label={tr('டிரிம்ஸ் (₹)', 'Trims (₹)')}>{num_(trims, setTrims)}</Field>
        <Field label={tr('பேக்கிங் / மற்றவை (₹)', 'Packing / Other (₹)')}>{num_(packing, setPacking)}</Field>
        <Field label={tr('மொத்த விற்பனை மார்ஜின் (%)', 'Wholesale Margin (%)')}>{num_(wholesaleMargin, setWholesaleMargin)}</Field>
        <Field label={tr('சில்லறை மார்ஜின் (%)', 'Retail Margin (%)')}>{num_(retailMargin, setRetailMargin)}</Field>
      </div>
      <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', padding: '16px', borderRadius: '8px', display: 'flex', gap: '24px', flexWrap: 'wrap', fontSize: '14px' }}>
        <div><strong>{tr(`பீஸுக்கு துணிச் செலவு:`, `Fabric Cost / Pc:`)}</strong> ₹ {money(fabricCost)}{num(consumption) > 0 ? ` (${r3(num(consumption))} M)` : ''}</div>
        <div><strong>{tr(`நிகர காஸ்ட் / பீஸ்:`, `Net Cost / Pc:`)}</strong> ₹ {money(totalCost)}</div>
        <div><strong style={{ color: '#059669' }}>{tr(`மொத்த விலை: ₹ ${money(wholesale)}`, `Wholesale Rate: ₹ ${money(wholesale)}`)}</strong></div>
        <div><strong style={{ color: '#2563eb' }}>{tr(`சில்லறை விலை: ₹ ${money(retail)}`, `Retail Rate: ₹ ${money(retail)}`)}</strong></div>
      </div>
      {num(consumption) <= 0 && <div style={{ fontSize: 12, color: '#b45309', marginTop: 8 }}>{tr(`⚠️ பயன்பாடு (மீட்டர் / பீஸ்) உள்ளிடவில்லை — துணிச் செலவு ₹0 ஆகக் கணக்கிடப்படுகிறது.`, `⚠️ Consumption (Meter / Pc) not entered — fabric cost is being calculated as ₹0.`)}</div>}

      <div style={{ marginTop: 18, border: '2px solid #bfdbfe', background: '#f8fbff', borderRadius: 10, padding: 14 }}>
        <h4 style={{ margin: '0 0 4px 0' }}>{tr(`💾 இந்த விலையை டிசைன் மாஸ்டரில் சேமி (விலை / எம்ஆர்பி)`, `💾 Save this rate in Design Master (Price / MRP)`)}</h4>
        <div style={{ fontSize: 12, color: '#64748b', marginBottom: 10 }}>{tr(`விலை = மொத்த விலை, எம்ஆர்பி = சில்லறை விலை என்று கீழே தானாக நிரப்பலாம்; தேவைப்பட்டால் மாற்றி, மாடல் / டிசைன் தேர்ந்து சேமிக்கவும். சேமித்த விலை பேக்கிங் ஸ்லிப் பில், ஆர்டர், கேட்லாக்கில் வரும்.`, `Price = Wholesale, MRP = Retail can be filled in below automatically; change if needed, pick Model / Design and save. The saved rate appears in Packing Slip Bill, Order and Catalog.`)}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, alignItems: 'end' }}>
          <div style={{ gridColumn: 'span 2' }}>
            <label style={styles.label}>{tr(`மாடல் / டிசைன் *`, `Model / Design *`)}</label>
            <select aria-label={tr('ரேட் டிசைன்', 'Rate Design')} value={dKey} onChange={e => setDKey(e.target.value)} style={styles.input}>
              <option value="">{tr(`-- தேர்வு --`, `-- Select --`)}</option>
              {designs.map(d => <option key={`${d.model}|${d.design}`} value={`${d.model}|${d.design}`}>{d.model}{d.design !== '-' ? ` | ${d.design}` : ''}{d.price ? ` — ₹${d.price}` : ''}{d.mrp ? ` / MRP ₹${d.mrp}` : ''}</option>)}
            </select>
          </div>
          <div><label style={styles.label}>{tr(`சைஸ் (காலி = எல்லா சைஸ்)`, `Size (blank = all sizes)`)}</label><input aria-label={tr('ரேட் சைஸ்', 'Rate Size')} value={dSize} onChange={e => setDSize(e.target.value)} placeholder={tr('உதா: XL', 'e.g. XL')} style={styles.input} /></div>
          <div><label style={styles.label}>{tr(`விலை ₹ (மொத்தம்)`, `Price ₹ (Wholesale)`)}</label><input aria-label={tr('ரேட் விலை', 'Rate Price')} type="number" min="0" step="any" value={pPrice} onChange={e => setPPrice(e.target.value)} style={styles.input} /></div>
          <div><label style={styles.label}>{tr(`எம்ஆர்பி ₹ (சில்லறை)`, `MRP ₹ (Retail)`)}</label><input aria-label={tr('ரேட் எம்ஆர்பி', 'Rate MRP')} type="number" min="0" step="any" value={pMrp} onChange={e => setPMrp(e.target.value)} style={styles.input} /></div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" onClick={useCalc} style={styles.secondaryBtn}>{tr(`⬆️ மேலே கணக்கிட்டதை எடு`, `⬆️ Take the figures calculated above`)}</button>
            <button type="button" disabled={savingRate} onClick={saveRate} style={styles.successBtn}>{savingRate ? 'Saving...' : tr('💾 சேமி', '💾 Save')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
