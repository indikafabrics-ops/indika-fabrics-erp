import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { isLockedDate, lockMessage } from '../lib/periodLock';
import { once } from '../lib/once';
import { supabase, errMsg, fetchAll } from '../lib/supabase';
import { useMasters, type Masters } from '../lib/useMasters';
import { saveSizeUpdates, type SizeMap } from '../lib/sizeLedger';
import PhotoPick from '../components/PhotoPick';
import { matchPhotosByName, uploadCatalogPhoto } from '../lib/image';
import { parseCsv, parseQty } from '../lib/csv';
import { readTableFile } from '../lib/xlsx';
import { logAction } from '../lib/audit';
import { saveBatchNames, uniqueNames } from '../lib/batchNames';
import { saveSupplierDetail, saveDesignInfo } from '../lib/masterStore';
import { saveBatchInfo } from '../lib/batchInfo';
import { STOCK_CATS, catLabel, saveStockCats, type StockCat } from '../lib/stockCat';
import { gstChoices } from '../lib/settings';
import { GST_REGEX, type OpeningBulkRow } from '../lib/constants';
import { downloadCsv, num, r2, r3, money, todayStr } from '../lib/helpers';
import { extractTextFromBillFile, parseBillTextToFields } from '../lib/bill';
import { tr, getLang } from '../lib/i18n';
import { ImagePreview, SelectNew, notify, styles } from '../components/ui';

type InwardType = 'OWN_FABRIC' | 'RMG' | 'JOB_WORK';

const emptyBill = () => ({
  inwardType: 'OWN_FABRIC' as InwardType,
  supplierName: '',
  supplierPlace: '',
  supplierGst: '',
  billNo: '',
  billDate: todayStr(),
  noOfBales: '',
  lrNo: '',
  lrDate: '',
  baleNo: '',
  baleList: [] as string[],
  supplierMobile: '',
  supplierAddress: '',
  supplierState: '',
  supplierEmail: '',
  supplierContact: ''
});

const emptyItem = (): any => ({
  itemDetails: '', quality: '', width: '', meterFold: '', itemRate: '', gstPercentage: '5',
  designNo: '', color: '', imageFile: null as File | null, totalMeter: '', totalPieces: '',
  sizeDetails: '', damage: '', shortage: '', returnEntry: '', returnBooking: '', discount: ''
});

export default function GRNModule() {
  const masters = useMasters();
  const [mode, setMode] = useState<'GRN' | 'OPENING'>('GRN');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <button type="button" onClick={() => setMode('GRN')} style={{ ...styles.secondaryBtn, background: mode === 'GRN' ? '#0f172a' : '#e2e8f0', color: mode === 'GRN' ? 'white' : '#334155' }}>
          {tr(`📥 கொள்முதல் & ஜிஆர்என் பதிவு`, `📥 Purchase & GRN Entry`)}
        </button>
        <button type="button" onClick={() => setMode('OPENING')} style={{ ...styles.secondaryBtn, background: mode === 'OPENING' ? '#059669' : '#e2e8f0', color: mode === 'OPENING' ? 'white' : '#334155' }}>
          {tr(`⚡ விரைவு தொடக்க & டிரேடிங் ஸ்டாக் (பல வரிசை)`, `⚡ Quick Opening & Trading Stock (Multi-Row)`)}
        </button>
      </div>
      {/* both stay mounted so half-filled data is not lost when switching tabs */}
      <div style={{ display: mode === 'GRN' ? 'block' : 'none' }}><GRNForm masters={masters} /></div>
      <div style={{ display: mode === 'OPENING' ? 'block' : 'none' }}><OpeningStockForm masters={masters} /></div>
    </div>
  );
}

// ======================================================================
// Purchase GRN
// ======================================================================
function GRNForm({ masters }: { masters: Masters }) {
  const [bill, setBill] = useState<any>(emptyBill());
  const [items, setItems] = useState<any[]>([emptyItem()]);
  const [saving, setSaving] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [preview, setPreview] = useState<string | null>(null);

  const [billFile, setBillFile] = useState<File | null>(null);
  const [billPreviewUrl, setBillPreviewUrl] = useState<string | null>(null);
  const [extractingBill, setExtractingBill] = useState(false);
  const [extractionNote, setExtractionNote] = useState('');
  const [doubtFields, setDoubtFields] = useState<Record<string, boolean>>({});

  const isRMG = bill.inwardType === 'RMG';
  const isJobWork = bill.inwardType === 'JOB_WORK';

  const doubtStyle = (key: string, base: any) =>
    doubtFields[key] ? { ...base, borderColor: '#f59e0b', background: '#fffbeb' } : base;

  const clearDoubt = (key: string) => {
    const k = key === 'totalPieces' ? 'totalMeter' : key;
    if (doubtFields[k]) setDoubtFields(prev => ({ ...prev, [k]: false }));
  };

  const calc = (it: any) => {
    const qty = num(isRMG ? it.totalPieces : it.totalMeter);
    const rate = isJobWork ? 0 : num(it.itemRate);
    const gst = isJobWork ? 0 : num(it.gstPercentage);
    const disc = Math.min(100, Math.max(0, num(it.discount)));
    const base = r2(qty * rate);
    const discAmt = r2((base * disc) / 100);
    const taxable = r2(base - discAmt);
    const total = r2(taxable + r2((taxable * gst) / 100));
    const netRate = rate * (1 - disc / 100);
    const net = Math.max(0, qty - num(it.damage) - num(it.shortage) - num(it.returnEntry));
    return { qty, rate, gst, total, net, disc, discAmt, netRate };
  };

  const grandTotal = items.reduce((sum, it) => sum + calc(it).total, 0);
  const totalDiscount = items.reduce((sum, it) => sum + calc(it).discAmt, 0);

  // ----- Supplier -----
  const handleSupplierChange = (name: string) => {
    clearDoubt('supplierName');
    const known = masters.suppliers.find(s => s.name === name);
    const det = masters.supplierDetails[name.trim().toLowerCase()];
    const cleared = name === '';
    setBill((prev: any) => ({
      ...prev,
      supplierName: name,
      supplierPlace: det?.place || (known ? known.place : cleared ? '' : prev.supplierPlace),
      supplierGst: det?.gst || (known ? known.gst : cleared ? '' : prev.supplierGst),
      supplierMobile: det ? det.mobile || '' : cleared || known ? '' : prev.supplierMobile,
      supplierAddress: det ? det.address || '' : cleared || known ? '' : prev.supplierAddress,
      supplierState: det ? det.state || '' : cleared || known ? '' : prev.supplierState,
      supplierEmail: det ? det.email || '' : cleared || known ? '' : prev.supplierEmail,
      supplierContact: det ? det.contact || '' : cleared || known ? '' : prev.supplierContact
    }));
  };

  const handleBillChange = (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    clearDoubt(name);
    setBill((prev: any) => ({ ...prev, [name]: value }));
  };

  // ----- Items -----
  const updateItem = (idx: number, patch: any) => {
    setItems(prev => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };
  const handleItemChange = (idx: number, field: string, val: any) => {
    clearDoubt(field);
    updateItem(idx, { [field]: val });
  };
  const handleItemName = (idx: number, name: string) => {
    clearDoubt('itemDetails');
    const spec = masters.itemSpecs[name];
    setItems(prev => prev.map((it, i) => {
      if (i !== idx) return it;
      const next = { ...it, itemDetails: name };
      if (spec) {
        // pre-fill only EMPTY cells from the last purchase of this item
        if (!it.quality) next.quality = String(spec.quality || '');
        if (!it.width) next.width = String(spec.fabric_width || '');
        if (!it.meterFold) next.meterFold = String(spec.meter_fold || '');
        if (!it.itemRate && spec.rate_per_meter) next.itemRate = String(spec.rate_per_meter);
        if (spec.gst_percentage !== undefined && spec.gst_percentage !== null) next.gstPercentage = String(spec.gst_percentage);
      }
      return next;
    }));
  };

  const handleAddColorVariant = () => {
    const last = items[items.length - 1] || emptyItem();
    setItems([...items, {
      ...emptyItem(),
      itemDetails: last.itemDetails, quality: last.quality, width: last.width, meterFold: last.meterFold,
      itemRate: last.itemRate, gstPercentage: last.gstPercentage, designNo: last.designNo, sizeDetails: last.sizeDetails
    }]);
  };

  const setBaleCount = (v: string) => {
    const n = Math.max(0, Math.min(200, Math.floor(num(v))));
    setBill((prev: any) => {
      const list: string[] = Array.from({ length: n }, (_, i) => prev.baleList[i] || '');
      return { ...prev, noOfBales: v, baleList: list };
    });
  };
  const setBaleAt = (i: number, v: string) => setBill((prev: any) => ({ ...prev, baleList: prev.baleList.map((b: string, j: number) => (j === i ? v : b)) }));

  const saveSupplierNow = async () => {
    const name = String(bill.supplierName).trim();
    if (!name) return notify(tr('முதலில் சப்ளையர் பெயரைத் தேர்வு செய்யவும்.', 'First select the supplier name.'), 'err');
    try {
      await saveSupplierDetail({ name, place: bill.supplierPlace, address: bill.supplierAddress, state: bill.supplierState, gst: String(bill.supplierGst).toUpperCase(), mobile: bill.supplierMobile, email: bill.supplierEmail, contact: bill.supplierContact });
      notify(tr(`✅ "${name}" விவரங்கள் சேமிக்கப்பட்டன. இனி தேர்ந்தால் தானாக நிரம்பும்.`, `✅ Details of "${name}" saved. They will auto-fill when selected next time.`));
      await masters.reload();
    } catch (err: any) {
      notify(tr('சப்ளையர் சேமிக்க முடியவில்லை: ', 'Could not save the supplier: ') + errMsg(err), 'err');
    }
  };

  // ----- Bill photo / PDF -----
  const handleBillFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files ? e.target.files[0] : null;
    if (!file) return;
    setBillFile(file);
    setBillPreviewUrl(file.type.startsWith('image/') ? URL.createObjectURL(file) : null);

    setExtractingBill(true);
    setExtractionNote('');
    try {
      const text = await extractTextFromBillFile(file);
      if (!text) {
        setExtractionNote(tr('⚠️ பில்லிலிருந்து தானாகப் படிக்க முடியவில்லை — மஞ்சள் நிற சந்தேகக் கட்டங்களைக் கைமுறையாக நிரப்பவும்.', '⚠️ Could not read the bill automatically — fill the yellow doubt boxes manually.'));
        setDoubtFields({ supplierName: true, billNo: true, billDate: true, itemDetails: true, itemRate: true, totalMeter: true });
        return;
      }
      const parsed = parseBillTextToFields(text);

      // supplier: recognised only when the GST on the bill belongs to a supplier we already know
      const knownSupplier = masters.suppliers.find(s => s.gst && parsed.gstList.includes(s.gst.toUpperCase()));
      setBill((prev: any) => {
        const next = { ...prev, billNo: parsed.billNo || prev.billNo, billDate: parsed.billDate || prev.billDate };
        if (knownSupplier && !prev.supplierName) {
          next.supplierName = knownSupplier.name;
          next.supplierPlace = knownSupplier.place;
          next.supplierGst = knownSupplier.gst;
        } else if (!prev.supplierGst && parsed.gstList[0]) {
          next.supplierGst = parsed.gstList[0];
        }
        return next;
      });

      setItems(prev => {
        const updated = [...prev];
        updated[0] = {
          ...updated[0],
          itemDetails: parsed.itemDetails || updated[0].itemDetails,
          designNo: parsed.designNo || updated[0].designNo,
          itemRate: parsed.itemRate || updated[0].itemRate,
          totalMeter: !isRMG && parsed.totalMeter ? parsed.totalMeter : updated[0].totalMeter,
          totalPieces: isRMG && parsed.totalPieces ? parsed.totalPieces : updated[0].totalPieces
        };
        return updated;
      });

      setDoubtFields({ ...parsed.doubtFields, supplierName: !knownSupplier });
      setExtractionNote(tr('✅ கிடைத்த விவரங்கள் தானாக நிரப்பப்பட்டுள்ளன. மஞ்சள் நிற (சந்தேக) கட்டங்களை மட்டும் சரிபார்த்து நிரப்பவும்.', '✅ Details found were filled in automatically. Check only the yellow (doubt) boxes.'));
    } finally {
      setExtractingBill(false);
    }
  };

  const supName = String(bill.supplierName || '').trim();
  const [supOpen, setSupOpen] = useState(false);
  // new / doubtful supplier → details must be filled, so they open by themselves
  const supDetailsOpen = !!supName && (supOpen || !masters.supplierNames.includes(supName) || !!doubtFields.supplierName);

  // ----- Save -----
  const handleSave = once('GRNModule.tsx:handleSave:250', async () => {
    if (saving) return; // a double tap must not save the bill twice
    const supplierName = String(bill.supplierName).trim();
    const billNo = String(bill.billNo).trim();
    if (!supplierName || !billNo) return notify(tr('சப்ளையர் பெயர் மற்றும் பில் எண் இரண்டும் தேவை.', 'Both Supplier Name and Bill No. are required.'), 'err');

    const gstNo = String(bill.supplierGst).trim().toUpperCase();
    if (gstNo && !GST_REGEX.test(gstNo)) return notify(tr('GST எண் தவறாக உள்ளது (15 எழுத்து வடிவம்). சரிபார்க்கவும் அல்லது காலியாக விடவும்.', 'GST number is invalid (15-character format). Check it or leave it blank.'), 'err');

    if (isLockedDate(bill.billDate)) return notify(lockMessage(bill.billDate), 'err');
    const todayIso = todayStr();
    if (bill.billDate && String(bill.billDate) > todayIso) return notify(tr('பில் தேதி எதிர்காலத் தேதியாக உள்ளது. சரிபார்க்கவும்.', 'Bill date is in the future. Please check.'), 'err');
    if (bill.lrDate && String(bill.lrDate) > todayIso) return notify(tr('LR தேதி எதிர்காலத் தேதியாக உள்ளது. சரிபார்க்கவும்.', 'LR date is in the future. Please check.'), 'err');
    const used = items.filter(it => calc(it).qty > 0);
    if (used.length === 0) return notify(tr(`குறைந்தது ஒரு வரியில் ${isRMG ? 'மொத்த பீஸ்' : 'மொத்த மீட்டர்'} உள்ளிடவும்.`, `Enter ${isRMG ? 'Total Pcs' : 'Total Mtr'} in at least one row.`), 'err');

    for (const it of used) {
      const c = calc(it);
      const label = it.itemDetails || it.designNo || 'Item';
      if ([it.damage, it.shortage, it.returnEntry, it.itemRate].some(v => num(v) < 0)) return notify(tr(`"${label}": எதிர்மறை (மைனஸ்) எண் உள்ளிட முடியாது.`, `"${label}": negative (minus) numbers are not allowed.`), 'err');
      if (num(it.damage) + num(it.shortage) + num(it.returnEntry) > c.qty) return notify(tr(`"${label}": சேதம் + குறைவு + திரும்பல் அளவு மொத்தத்தை விட அதிகமாக உள்ளது.`, `"${label}": Damage + Short + Return exceeds the Total.`), 'err');
      if (isRMG && [it.totalPieces, it.damage, it.shortage, it.returnEntry].some(v => num(v) !== Math.floor(num(v)))) return notify(tr(`"${label}": ரெடிமேட் பீஸ் முழு எண்ணாக இருக்க வேண்டும் (தசமம் கூடாது).`, `"${label}": Ready-made Pcs must be whole numbers (no decimals).`), 'err');
    }

    if (!isJobWork) {
      const noRate = used.filter(it => !(num(it.itemRate) > 0));
      if (noRate.length > 0 && !window.confirm(tr(`${noRate.length} வரியில் விலை இல்லை / 0 ஆக உள்ளது (${noRate.map(it => it.itemDetails || it.designNo || 'Item').slice(0, 3).join(', ')}).\n\nவிலை இல்லாமல் இருப்பு மதிப்பு ₹0 ஆகக் காட்டும். அப்படியே சேமிக்கவா?`, `${noRate.length} row(s) have no rate / 0 (${noRate.map(it => it.itemDetails || it.designNo || 'Item').slice(0, 3).join(', ')}).\n\nWithout a rate the stock value shows ₹0. Save anyway?`))) return;
    }
    // near-duplicate Design names (e.g. "D 101" vs "D-101") make the stock report split – ask first
    const norm = (x: string) => x.toLowerCase().replace(/[\s\-_./]/g, '');
    for (const it of used) {
      const dn = String(it.designNo || '').trim();
      if (!dn || masters.designs.includes(dn)) continue;
      const twin = masters.designs.find(x => norm(x) === norm(dn));
      if (twin && !window.confirm(tr(`டிசைன் "${dn}" ஏற்கனவே "${twin}" என்ற பெயரில் உள்ளது. அதையே பயன்படுத்தவா?\n\nOK = "${twin}" பயன்படுத்து • Cancel = "${dn}" புதிய டிசைன்`, `Design "${dn}" already exists as "${twin}". Use that one?\n\nOK = use "${twin}" • Cancel = "${dn}" as a new design`))) continue;
      if (twin) it.designNo = twin;
    }

    setSaving(true);
    let billId: any = null;
    try {
      const { data: dup } = await supabase.from('pommys_grn_bills').select('id').eq('supplier_name', supplierName).eq('bill_no', billNo).limit(1);
      if (dup && dup.length > 0) {
        const again = window.confirm(tr(`"${supplierName}" — பில் எண் ${billNo} ஏற்கனவே பதிவு செய்யப்பட்டுள்ளது.\nமீண்டும் சேர்த்தால் இருப்பு இரட்டிப்பாகும். தொடரவா?`, `"${supplierName}" — Bill No. ${billNo} is already recorded.\nAdding it again will double the stock. Continue?`));
        if (!again) return;
      }

      if (billFile) {
        const ext = billFile.name.split('.').pop();
        await supabase.storage.from('assets').upload(`bills/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`, billFile);
      }

      const { data: billData, error: billError } = await supabase.from('pommys_grn_bills').insert([{
        supplier_name: supplierName,
        supplier_place: String(bill.supplierPlace).trim(),
        gst_number: gstNo,
        bill_no: billNo,
        bill_date: bill.billDate || null,
        lr_no: bill.lrNo,
        lr_date: bill.lrDate || null,
        bale_no: [...(bill.baleList as string[]).map(x => x.trim()).filter(Boolean), bill.baleNo ? String(bill.baleNo).trim() : ''].filter(Boolean).join(', '),
        no_of_bales: bill.noOfBales ? parseInt(bill.noOfBales, 10) : null
      }]).select().single();
      if (billError) throw billError;
      billId = billData.id;

      // Ready Stock batch codes must be unique even when the same Bill No comes from two suppliers (or the bill is entered again)
      const takenCodes = new Set<string>();
      if (isRMG) { try { const ex = await fetchAll('pommys_ready_stock', 'batch_code', q => q.ilike('batch_code', `GRN-${billNo}-%`)); ex.forEach((x: any) => takenCodes.add(String(x.batch_code))); } catch { /* the suffix below still avoids our own duplicates */ } }
      const uniqueCode = (base: string) => { let c = base; let n = 2; while (takenCodes.has(c)) { c = `${base}-${n++}`; } takenCodes.add(c); return c; };
      const stockItems: any[] = [];
      const exceptionRows: any[] = [];
      const readyRows: any[] = [];
      let imageFailures = 0;

      for (let idx = 0; idx < used.length; idx++) {
        const item = used[idx];
        let imageUrl = '';
        if (item.imageFile) {
          const ext = item.imageFile.name.split('.').pop();
          const fileName = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
          const { error: upErr } = await supabase.storage.from('assets').upload(fileName, item.imageFile);
          if (upErr) imageFailures++;
          else imageUrl = supabase.storage.from('assets').getPublicUrl(fileName).data.publicUrl;
        }

        const c = calc(item);
        const dmg = num(item.damage);
        const itemName = (item.itemDetails || (isRMG ? 'Garment' : 'Fabric')).trim();
        const color = String(item.color || '').trim() || '-';
        const design = String(item.designNo || '').trim() || '-';

        if (dmg > 0) {
          exceptionRows.push({
            stock_type: 'DAMAGE',
            ref_code: billNo,
            model_or_item: itemName,
            color,
            qty: dmg,
            unit: isRMG ? 'Pcs' : 'Mtr',
            remarks: `GRN Damage (${supplierName})`
          });
        }

        // Ready-made (trading) goods are NOT fabric: they go to Ready Stock, never to the cutting list
        if (isRMG && c.net > 0) {
          readyRows.push({
            batch_code: uniqueCode(`GRN-${billNo}-${idx + 1}`),
            model_name: `Trading: ${itemName}`,
            design_no: design,
            color,
            ready_pieces: c.net
          });
        }

        stockItems.push({
          bill_id: billId,
          item_name: isJobWork ? `[Job Work] ${itemName}` : itemName,
          quality: isRMG ? item.sizeDetails : item.quality,
          fabric_width: item.width,
          meter_fold: item.meterFold,
          rate_per_meter: isJobWork ? 0 : Math.round(c.netRate * 10000) / 10000, // rate after discount
          gst_percentage: isJobWork ? 0 : c.gst,
          design_no: design,
          color,
          image_url: imageUrl,
          total_meters: c.qty,
          damage_meters: dmg,
          shortage_meters: num(item.shortage),
          return_booking_details: item.returnBooking,
          net_meters: c.net,
          available_meters: isRMG ? 0 : c.net
        });
      }

      const { error: stockError } = await supabase.from('pommys_fabric_stock').insert(stockItems);
      if (stockError) {
        await supabase.from('pommys_grn_bills').delete().eq('id', billId); // no orphan bill
        billId = null;
        throw stockError;
      }

      let warn = '';
      if (readyRows.length > 0) {
        const { error } = await supabase.from('pommys_ready_stock').insert(readyRows);
        if (error) {
          // the pieces would exist nowhere (fabric rows hold 0 available) → take the whole bill back so nothing is half-saved
          await supabase.from('pommys_fabric_stock').delete().eq('bill_id', billId);
          await supabase.from('pommys_grn_bills').delete().eq('id', billId);
          billId = null;
          throw new Error(tr('தயார் இருப்புப் பதிவு தோல்வி — பில் முழுவதும் திரும்பப் பெறப்பட்டது; மீண்டும் முயற்சிக்கவும். (', 'Ready Stock entry failed — the whole bill was rolled back; please try again. (') + errMsg(error) + ')');
        }
      }
      if (exceptionRows.length > 0) {
        const { error } = await supabase.from('pommys_exceptions_stock').insert(exceptionRows);
        if (error) warn += tr(` ⚠️ சேதப் பதிவு தோல்வி: ${errMsg(error)}`, ` ⚠️ Damage record failed: ${errMsg(error)}`);
      }
      if (imageFailures > 0) warn += tr(` ⚠️ ${imageFailures} படம் ஏறவில்லை.`, ` ⚠️ ${imageFailures} photo(s) failed to upload.`);

      try {
        await saveSupplierDetail({ name: supplierName, place: bill.supplierPlace, address: bill.supplierAddress, state: bill.supplierState, gst: gstNo, mobile: bill.supplierMobile, email: bill.supplierEmail, contact: bill.supplierContact });
      } catch { warn += tr(' ⚠️ சப்ளையர் விவரம் சேமிக்கப்படவில்லை.', ' ⚠️ Supplier details were not saved.'); }

      logAction(`Purchase GRN சேமிப்பு: ${supplierName} / Bill ${bill.billNo} (${items.length} Item)`);
      notify(tr(`🎉 GRN சேமிக்கப்பட்டது! இருப்பு புதுப்பிக்கப்பட்டது.${warn}`, `🎉 GRN saved! Stock updated.${warn}`), warn ? 'warn' : 'ok');
      setBill(emptyBill());
      setItems([emptyItem()]);
      setBillFile(null);
      setBillPreviewUrl(null);
      setExtractionNote('');
      setDoubtFields({});
      setFormKey(k => k + 1);
      await masters.reload();
    } catch (err: any) {
      notify(tr('சேமிப்பு தோல்வி: ', 'Save failed: ') + errMsg(err), 'err');
    } finally {
      setSaving(false);
    }
  });

  const radio = (value: InwardType, label: string) => (
    <label style={{ display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer', fontWeight: bill.inwardType === value ? 'bold' : 'normal' }}>
      <input type="radio" name="inwardType" value={value} checked={bill.inwardType === value} onChange={handleBillChange} /> {label}
    </label>
  );

  const th = (text: string, extra: any = {}) => <th style={{ ...styles.thSub, ...extra }}>{text}</th>;
  const tblSelect = (value: string, onChange: (v: string) => void, options: string[], placeholder: string, newLabel: string, style?: any) => (
    <SelectNew value={value} onChange={onChange} options={options} placeholder={placeholder} newLabel={newLabel} style={style || styles.tblInput} />
  );

  return (
    <div style={styles.card} key={formKey}>
      {/* Bill upload */}
      <div style={{ background: '#f0fdf4', border: '1px solid #86efac', padding: '14px 16px', borderRadius: '10px', marginBottom: '18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontWeight: 'bold', color: '#166534', fontSize: '14px' }}>{tr('📄 பில் ஏற்று (படம் / PDF) — தானாக நிரப்பு (விருப்பம்)', '📄 Upload Bill (Photo / PDF) — Auto-Fill (optional)')}</div>
            <div style={{ fontSize: '12px', color: '#15803d', marginTop: '2px' }}>
              {tr('பில்லை ஏற்றினால் விவரங்கள் தானாக நிரப்பப்படும்; மஞ்சள் நிற (⚠️ சந்தேக) கட்டங்களை மட்டும் சரிபார்க்கவும்.', 'Upload the bill and the details fill in automatically; check only the yellow (⚠️ doubt) boxes.')}
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <input type="file" accept="image/*,application/pdf" onChange={handleBillFileUpload} style={{ fontSize: '12px', maxWidth: '230px' }} />
            {billPreviewUrl && (
              <button type="button" onClick={() => setPreview(billPreviewUrl)} style={{ background: '#e0f2fe', color: '#0369a1', border: 'none', padding: '7px 12px', borderRadius: '6px', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer' }}>
                {tr(`👁️ பில் பார்`, `👁️ View Bill`)}
              </button>
            )}
          </div>
        </div>
        {(extractingBill || extractionNote) && (
          <div style={{ marginTop: '10px', fontSize: '12px', fontWeight: 'bold', color: extractingBill ? '#b45309' : '#0f172a' }}>
            {extractingBill ? tr('⏳ பில்லிலிருந்து விவரங்கள் எடுக்கப்படுகின்றன...', '⏳ Reading details from the bill...') : extractionNote}
          </div>
        )}
      </div>

      {/* Inward type */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '14px', background: '#f0f9ff', border: '1px solid #bae6fd', padding: '14px 16px', borderRadius: '8px', marginBottom: '20px', flexWrap: 'wrap' }}>
        <h4 style={{ margin: 0, color: '#0369a1', fontSize: '15px' }}>{tr('வரவு வகை:', 'Inward Type:')}</h4>
        <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
          {radio('OWN_FABRIC', tr('🏭 சொந்தத் துணி', '🏭 Own Fabric'))}
          {radio('RMG', tr('👕 RMG / டிரேடிங் (ரெடிமேட்)', '👕 RMG / Trading (Ready-made)'))}
          {radio('JOB_WORK', tr('✂️ ஜாப் வொர்க்', '✂️ Job Work'))}
        </div>
      </div>

      <h4 style={{ color: '#0f172a', marginBottom: '14px', paddingBottom: '8px', borderBottom: '2px solid #f1f5f9' }}>{tr('A) சப்ளையர் & பில் விவரம்', 'A) Supplier & Bill Details')}</h4>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', marginBottom: '24px' }}>
        <div>
          <label style={styles.label}>
            {isJobWork ? tr('வாடிக்கையாளர் / சப்ளையர் பெயர் *', 'Client / Supplier Name *') : tr('சப்ளையர் பெயர் *', 'Supplier Name *')}
            {doubtFields.supplierName && <span style={{ color: '#b45309', marginLeft: '6px' }}>{tr(`(⚠️ சந்தேகம் - சரிபார்க்கவும்)`, `(⚠️ Doubt - Verify)`)}</span>}
          </label>
          <SelectNew
            value={bill.supplierName}
            onChange={handleSupplierChange}
            options={masters.supplierNames}
            placeholder={tr('-- சப்ளையர் தேர்வு --', '-- Select Supplier --')}
            newLabel={tr('+ புதிய பார்ட்டி சேர்', '+ Add New Party')}
            style={doubtStyle('supplierName', styles.input)}
          />
        </div>
        {supName && (
          <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 12px', fontSize: 13, color: '#334155' }}>
            <span>🏢 <b>{supName}</b>{[bill.supplierPlace, bill.supplierGst, bill.supplierMobile].filter(Boolean).map(x => ` • ${x}`).join('')}</span>
            <button type="button" aria-label={tr('சப்ளையர் விவரங்களை மாற்று', 'Toggle supplier details')} onClick={() => setSupOpen(o => !o)} style={{ ...styles.secondaryBtn, padding: '4px 10px', fontSize: 12 }}>{supDetailsOpen ? tr('▲ விவரம் மூடு', '▲ Hide details') : tr('✏️ சப்ளையர் விவரம் / மாற்று', '✏️ Supplier details / edit')}</button>
          </div>
        )}
        {supDetailsOpen && (<>
        <div>
          <label style={styles.label}>{tr('சப்ளையர் ஊர்', 'Supplier Place')}</label>
          <input type="text" name="supplierPlace" value={bill.supplierPlace} onChange={handleBillChange} placeholder={tr('சூரத் / திருப்பூர்...', 'Surat / Tiruppur...')} style={styles.input}  aria-label={tr('சூரத் / திருப்பூர்...', 'Surat / Tiruppur...')}/>
        </div>
        <div>
          <label style={styles.label}>{tr('சப்ளையர் GST எண்', 'Supplier GST No.')}</label>
          <input type="text" name="supplierGst" value={bill.supplierGst} onChange={e => setBill((p: any) => ({ ...p, supplierGst: e.target.value.toUpperCase() }))} placeholder={tr('விருப்பம்', 'Optional')} maxLength={15} style={styles.input} />
        </div>
        <div><label style={styles.label}>{tr('மொபைல்', 'Mobile')}</label><input type="text" name="supplierMobile" value={bill.supplierMobile} onChange={handleBillChange} placeholder={tr('விருப்பம்', 'Optional')} style={styles.input}  aria-label={tr('விருப்பம்', 'Optional')}/></div>
        <div><label style={styles.label}>{tr('மாநிலம்', 'State')}</label><input type="text" name="supplierState" value={bill.supplierState} onChange={handleBillChange} placeholder={tr('குஜராத் / தமிழ்நாடு...', 'Gujarat / Tamil Nadu...')} style={styles.input}  aria-label={tr('குஜராத் / தமிழ்நாடு...', 'Gujarat / Tamil Nadu...')}/></div>
        <div><label style={styles.label}>{tr('மின்னஞ்சல்', 'Email')}</label><input type="text" name="supplierEmail" value={bill.supplierEmail} onChange={handleBillChange} placeholder={tr('விருப்பம்', 'Optional')} style={styles.input}  aria-label={tr('விருப்பம்', 'Optional')}/></div>
        <div><label style={styles.label}>{tr('தொடர்பு நபர்', 'Contact Person')}</label><input type="text" name="supplierContact" value={bill.supplierContact} onChange={handleBillChange} placeholder={tr('விருப்பம்', 'Optional')} style={styles.input}  aria-label={tr('விருப்பம்', 'Optional')}/></div>
        <div style={{ gridColumn: '1 / -1' }}>
          <label style={styles.label}>{tr('முகவரி', 'Address')}</label>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <input type="text" name="supplierAddress" value={bill.supplierAddress} onChange={handleBillChange} placeholder={tr('முழு முகவரி (விருப்பம்)', 'Full address (optional)')} style={{ ...styles.input, flex: '1 1 320px' }}  aria-label={tr('முழு முகவரி (விருப்பம்)', 'Full address (optional)')}/>
            <button type="button" onClick={saveSupplierNow} style={{ ...styles.secondaryBtn, whiteSpace: 'nowrap' }}>{tr('💾 சப்ளையர் விவரம் சேமி', '💾 Save supplier details')}</button>
          </div>
          <div style={{ fontSize: '11px', color: '#64748b', marginTop: '3px' }}>{tr('ஒரு முறை நிரப்பிச் சேமித்தால், அடுத்த முறை சப்ளையரைத் தேர்ந்ததும் எல்லா விவரமும் தானாக நிரம்பும் (பில்லைச் சேமிக்கும்போதும் சேமிக்கப்படும்).', 'Fill and save once; next time all details fill in automatically when you select the supplier (also saved when the bill is saved).')}</div>
        </div>
        </>)}
        <div>
          <label style={styles.label}>
            {isJobWork ? tr('சலான் எண் *', 'Challan No. *') : tr('பில் எண் *', 'Bill No. *')}
            {doubtFields.billNo && <span style={{ color: '#b45309', marginLeft: '6px' }}>{tr(`(⚠️ சந்தேகம்)`, `(⚠️ Doubt)`)}</span>}
          </label>
          <input type="text" name="billNo" value={bill.billNo} onChange={handleBillChange} style={doubtStyle('billNo', styles.input)} />
        </div>
        <div>
          <label style={styles.label}>
            {isJobWork ? tr('சலான் தேதி', 'Challan Date') : tr('பில் தேதி', 'Bill Date')}
            {doubtFields.billDate && <span style={{ color: '#b45309', marginLeft: '6px' }}>{tr(`(⚠️ சந்தேகம்)`, `(⚠️ Doubt)`)}</span>}
          </label>
          <input type="date" name="billDate" value={bill.billDate} onChange={handleBillChange} style={doubtStyle('billDate', styles.input)} />
        </div>
        <div><label style={styles.label}>{tr('பேல்களின் எண்ணிக்கை', 'No. of Bales')}</label><input type="number" min="0" name="noOfBales" value={bill.noOfBales} onChange={e => setBaleCount(e.target.value)} style={styles.input} /></div>
        <div><label style={styles.label}>{tr('LR எண்', 'LR No.')}</label><input type="text" name="lrNo" value={bill.lrNo} onChange={handleBillChange} style={styles.input} /></div>
        {(bill.baleList as string[]).length === 0 && <div><label style={styles.label}>{tr('பேல் எண்(கள்)', 'Bale No(s).')}</label><input type="text" name="baleNo" value={bill.baleNo} placeholder={tr('எ.கா. B-101', 'Ex: B-101')} onChange={handleBillChange} style={styles.input}  aria-label="Ex: B-101"/></div>}
      </div>
      {(bill.baleList as string[]).length > 0 && (
        <div style={{ marginBottom: '22px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px' }}>
          <div style={{ fontWeight: 'bold', fontSize: '13px', color: '#0f172a', marginBottom: '8px' }}>{tr('📦 பேல் எண்கள் (ஒன்றன்கீழ் ஒன்றாக நிரப்பவும்)', '📦 Bale numbers (fill one below the other)')}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxWidth: '360px' }}>
            {(bill.baleList as string[]).map((b, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ width: '64px', fontSize: '12px', color: '#475569', fontWeight: 'bold' }}>{tr(`பேல் ${i + 1}`, `Bale ${i + 1}`)}</span>
                <input type="text" value={b} onChange={e => setBaleAt(i, e.target.value)} placeholder={tr('பேல் எண்', 'Bale No.')} style={styles.input} />
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', paddingBottom: '8px', borderBottom: '2px solid #f1f5f9', flexWrap: 'wrap', gap: '10px' }}>
        <h4 style={{ color: '#0f172a', margin: 0 }}>{tr('B) இருப்பு விவரம் (சேதம் / குறைவு / திரும்பல் கழிக்கப்படும்)', 'B) Inventory Breakdown (Damage / Short / Return are deducted)')}</h4>
        <button type="button" onClick={handleAddColorVariant} style={{ background: '#eff6ff', color: '#1d4ed8', border: '1px solid #93c5fd', padding: '6px 12px', borderRadius: '6px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>
          {tr('+ அதே பொருள், மற்றொரு நிறம்', '+ Same Item, Another Color')}
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginBottom: '20px' }}>
        {items.map((item, idx) => {
          const c = calc(item);
          const first = idx === 0;
          const lastRate = num(masters.itemSpecs[String(item.itemDetails || '').trim()]?.rate_per_meter);
          const rise = !isJobWork && lastRate > 0 && c.netRate > lastRate + 0.0001;
          const fld = (label: string, node: any, extra: any = {}) => (
            <div style={extra}><label style={{ ...styles.label, fontSize: '12px' }}>{label}</label>{node}</div>
          );
          return (
            <div key={idx} style={{ border: '1px solid #cbd5e1', borderRadius: '10px', padding: '14px', background: idx % 2 === 0 ? '#f8fafc' : 'white' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <strong style={{ color: '#0f172a' }}>{tr('பொருள்', 'Item')} {idx + 1}</strong>
                {items.length > 1 && (
                  <button type="button" title={tr('நீக்கு', 'Remove')} onClick={() => setItems(items.filter((_, i) => i !== idx))} style={{ background: '#fee2e2', color: '#dc2626', border: 'none', borderRadius: '6px', padding: '4px 10px', cursor: 'pointer', fontWeight: 'bold' }}>{tr('✕ நீக்கு', '✕ Remove')}</button>
                )}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
                {fld(tr('பொருள் *', 'Item *'), <SelectNew value={item.itemDetails} onChange={v => handleItemName(idx, v)} options={masters.itemNames} placeholder={tr('-- பொருள் --', '-- Item --')} newLabel={tr('+ புதிய பொருள்', '+ New Item')} style={first ? doubtStyle('itemDetails', styles.input) : styles.input} />)}
                {!isRMG && fld(tr('தரம்', 'Quality'), tblSelect(item.quality, v => handleItemChange(idx, 'quality', v), masters.qualities, tr('-- தரம் --', '-- Quality --'), tr('+ புதிது', '+ New'), styles.input))}
                {!isRMG && fld(tr('அகலம்', 'Width'), tblSelect(item.width, v => handleItemChange(idx, 'width', v), masters.widths, tr('-- அகலம் --', '-- Width --'), tr('+ புதிது', '+ New'), styles.input))}
                {!isRMG && fld(tr('ஃபோல்ட்', 'Fold'), tblSelect(item.meterFold, v => handleItemChange(idx, 'meterFold', v), masters.folds, tr('-- ஃபோல்ட் --', '-- Fold --'), tr('+ புதிது', '+ New'), styles.input))}
                {isRMG && fld(tr('சைஸ்', 'Size'), tblSelect(item.sizeDetails, v => handleItemChange(idx, 'sizeDetails', v), masters.sizes, tr('-- சைஸ் --', '-- Size --'), tr('+ புதிது', '+ New'), styles.input))}
                {fld(tr('டிசைன் எண்', 'Design No'), <SelectNew value={item.designNo} onChange={v => handleItemChange(idx, 'designNo', v)} options={masters.designs} placeholder={tr('-- டிசைன் --', '-- Design --')} newLabel={tr('+ புதிய டிசைன்', '+ New Design')} style={first ? doubtStyle('designNo', styles.input) : styles.input} />)}
                {fld(tr('நிறம்', 'Color'), tblSelect(item.color, v => handleItemChange(idx, 'color', v), masters.colors, tr('-- நிறம் --', '-- Color --'), tr('+ புதிய நிறம்', '+ New Color'), styles.input))}
                {fld(tr('படம் (விருப்பம்)', 'Image (Opt)'), (
                  <div style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
                    <input type="file" accept="image/*" onChange={e => updateItem(idx, { imageFile: e.target.files ? e.target.files[0] : null })} style={{ width: '150px', fontSize: '11px' }} />
                    {item.imageFile && <button type="button" onClick={() => setPreview(URL.createObjectURL(item.imageFile))} style={{ background: '#e0f2fe', color: '#0369a1', border: 'none', padding: '3px 6px', borderRadius: '4px', fontSize: '11px', cursor: 'pointer' }}>{tr('முன்னோட்டம்', 'Preview')}</button>}
                  </div>
                ))}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '10px', marginTop: '10px', alignItems: 'end' }}>
                {!isJobWork && fld(tr('விலை', 'Rate'), (
                  <>
                    <input type="number" min="0" step="any" value={item.itemRate} onChange={e => handleItemChange(idx, 'itemRate', e.target.value)} style={{ ...(first ? doubtStyle('itemRate', styles.input) : styles.input), ...(rise ? { borderColor: '#f59e0b', background: '#fffbeb' } : {}) }} />
                    {rise && <div style={{ fontSize: '10px', color: '#b45309', fontWeight: 'bold', marginTop: '2px' }}>{tr('⬆ கடந்த முறை', '⬆ Last time')} ₹{lastRate}</div>}
                  </>
                ))}
                {!isJobWork && fld(tr('தள்ளுபடி %', 'Discount %'), <input type="number" min="0" max="100" step="any" placeholder="0" value={item.discount} onChange={e => handleItemChange(idx, 'discount', e.target.value)} style={styles.input} />)}
                {!isJobWork && fld(tr('GST %', 'GST %'), (
                  <select value={item.gstPercentage} onChange={e => handleItemChange(idx, 'gstPercentage', e.target.value)} style={styles.input}>
                    {gstChoices().map(g => <option key={g} value={g}>{g}%</option>)}
                  </select>
                ))}
                {fld(isRMG ? tr('மொத்த பீஸ் *', 'Total Pcs *') : tr('மொத்த மீட்டர் *', 'Total Mtr *'), (
                  <input type="number" min="0" step="any" value={isRMG ? item.totalPieces : item.totalMeter}
                    onChange={e => handleItemChange(idx, isRMG ? 'totalPieces' : 'totalMeter', e.target.value)}
                    style={first && doubtFields.totalMeter ? doubtStyle('totalMeter', { ...styles.input, border: '1px solid #f59e0b' }) : { ...styles.input, border: '1px solid #3b82f6', background: '#eff6ff' }} />
                ))}
                {fld(tr('சேதம்', 'Damage'), <input type="number" min="0" step="any" value={item.damage} onChange={e => handleItemChange(idx, 'damage', e.target.value)} style={styles.input} />)}
                {fld(tr('குறைவு', 'Short'), <input type="number" min="0" step="any" value={item.shortage} onChange={e => handleItemChange(idx, 'shortage', e.target.value)} style={styles.input} />)}
                {fld(tr('திரும்பல்', 'Return'), <input type="number" min="0" step="any" placeholder={tr('எண்ணிக்கை', 'Qty')} value={item.returnEntry} onChange={e => handleItemChange(idx, 'returnEntry', e.target.value)} style={styles.input} />)}
              </div>
              <div style={{ display: 'flex', gap: '18px', flexWrap: 'wrap', marginTop: '10px', fontSize: '13px', alignItems: 'center' }}>
                {!isJobWork && c.discAmt > 0 && <span style={{ color: '#b45309' }}>{tr(`தள்ளுபடி:`, `Discount:`)} <b>− ₹ {money(c.discAmt)}</b> {tr(`(நிகர ரேட் ₹${r3(c.netRate)})`, `(Net Rate ₹${r3(c.netRate)})`)}</span>}
                {!isJobWork && <span>{tr('மொத்த மதிப்பு', 'Total Value')}: <b style={{ color: '#334155' }}>₹ {money(c.total)}</b></span>}
                <span style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '6px', padding: '3px 10px' }}>{tr(`நிகர ஸ்டாக்:`, `Net Stock:`)} <b style={{ color: c.net > 0 ? '#059669' : '#ef4444' }}>{r3(c.net)}</b></span>
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', padding: '14px', borderRadius: '8px', border: '1px solid #e2e8f0', flexWrap: 'wrap', gap: '12px' }}>
        <button type="button" onClick={() => setItems([...items, emptyItem()])} style={styles.secondaryBtn}>{tr('+ வரி சேர்', '+ Add Row')}</button>
        {!isJobWork && <div style={{ fontSize: '16px', color: '#0f172a' }}>{totalDiscount > 0 && <span style={{ fontSize: '13px', color: '#b45309', marginRight: '12px' }}>{tr('தள்ளுபடி', 'Discount')} − ₹ {money(totalDiscount)}</span>}{tr('மொத்தத் தொகை (GST உடன்):', 'Grand Total (with GST):')} <strong style={{ color: '#dc2626' }}>₹ {money(grandTotal)}</strong></div>}
        <button type="button" onClick={handleSave} disabled={saving} style={styles.successBtn}>{saving ? tr('சேமிக்கிறது...', 'Saving...') : tr('💾 சேமி & இருப்பைப் புதுப்பி', '💾 Save & Update Stock')}</button>
      </div>

      {preview && <ImagePreview src={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}

// ======================================================================
// Quick Opening / Trading stock (multi-row)
// ======================================================================
const GARMENT_STAGES = ['CUTPARTS', 'WIP', 'QC', 'PACKING', 'READY_GODOWN', 'READY_SHOWROOM', 'TRADING', 'DAMAGE'];
function OpeningStockForm({ masters }: { masters: Masters }) {
  const makeEmptyRow = (stage: OpeningBulkRow['stage'] = 'FABRIC'): OpeningBulkRow => ({
    stage, model: '', designNo: '', color: '', qty: '', rate: '', showroom: '', batchCode: '', localName: '', size: '', fit: '', material: '', color2: ''
  });
  const [rows, setRows] = useState<OpeningBulkRow[]>([makeEmptyRow()]);
  const [saving, setSaving] = useState(false);
  const [formKey, setFormKey] = useState(0);

  const change = (idx: number, field: keyof OpeningBulkRow, val: string) =>
    setRows(prev => prev.map((r, i) => (i === idx ? { ...r, [field]: val } : r)));

  const duplicate = (idx: number) =>
    setRows(prev => {
      const next = [...prev];
      next.splice(idx + 1, 0, { ...prev[idx], color: '', color2: '', qty: '', batchCode: '', localName: '', photo: null });
      return next;
    });

  const sameItemNewSize = (idx: number) =>
    setRows(prev => { const next = [...prev]; next.splice(idx + 1, 0, { ...prev[idx], size: '', qty: '', batchCode: '', photo: null }); return next; });

  const remove = (idx: number) => setRows(prev => (prev.length === 1 ? prev : prev.filter((_, i) => i !== idx)));

  const rnd = () => Math.floor(1000 + Math.random() * 9000);
  /** batch code → item (model|design) of every code already used, so an opening row never gets a code that another item has */
  const codeItem = useRef<Map<string, string>>(new Map());
  const itemKeyOf = (model: string, design: string) => `${model}|${design}`.toUpperCase().replace(/[^A-Z0-9|\u0b80-\u0bff]+/g, '');
  const loadUsedCodes = async () => {
    const m = new Map<string, string>();
    const [rs, wip, trf] = await Promise.all([
      fetchAll('pommys_ready_stock', 'batch_code,model_name,design_no').catch(() => [] as any[]),
      fetchAll('pommys_production_wip', 'batch_code,model_name').catch(() => [] as any[]),
      fetchAll('pommys_showroom_transfers', 'batch_code,model_name,design_no').catch(() => [] as any[])
    ]);
    rs.forEach((r: any) => r.batch_code && !m.has(r.batch_code) && m.set(r.batch_code, itemKeyOf(r.model_name || '', r.design_no || '-')));
    trf.forEach((r: any) => r.batch_code && !m.has(r.batch_code) && m.set(r.batch_code, itemKeyOf(r.model_name || '', r.design_no || '-')));
    wip.forEach((r: any) => r.batch_code && !m.has(r.batch_code) && m.set(r.batch_code, '*'));
    codeItem.current = m;
  };
  /** a code for this item that no OTHER item uses (a typed code that belongs to another item gets -B, -C …) */
  const uniqueCode = (typed: string, stage: string, item: string): string => {
    const m = codeItem.current;
    if (typed) {
      if (!m.has(typed) || m.get(typed) === item) { m.set(typed, item); return typed; }
      for (let i = 1; i < 26; i++) { const c = `${typed}-${String.fromCharCode(65 + i)}`; if (!m.has(c) || m.get(c) === item) { m.set(c, item); return c; } }
    }
    for (let t = 0; t < 200; t++) { const c = `OPN-${stage}-${t < 100 ? rnd() : Math.floor(100000 + Math.random() * 900000)}`; if (!m.has(c)) { m.set(c, item); return c; } }
    const c = `OPN-${stage}-${Date.now().toString(36).toUpperCase()}`; m.set(c, item); return c;
  };

  const stageFromText = (t: string): OpeningBulkRow['stage'] | '' => {
    const x = t.toLowerCase().replace(/[^a-z\u0b80-\u0bff]+/g, '');
    if (!x) return '';
    if (x.includes('trading')) return 'TRADING';
    if (x.includes('endbit')) return 'END_BIT';
    if (x.includes('damage') || x.includes('second')) return 'DAMAGE';
    if (x.includes('fabric') || x.includes(tr('துணி', 'Fabric'))) return 'FABRIC';
    if (x.includes('cutpart')) return 'CUTPARTS';
    if (x.includes('qc') || x.includes('check')) return 'QC';
    if (x.includes('pack')) return 'PACKING';
    if (x.includes('wip') || x.includes('process') || x.includes('stitch')) return 'WIP';
    if (x.includes('showroom')) return 'READY_SHOWROOM';
    if (x.includes('godown') || x.includes('ready')) return 'READY_GODOWN';
    return '';
  };

  const bulkPhotos = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const isReady = (r: OpeningBulkRow) => GARMENT_STAGES.includes(r.stage);
    const targets = rows.map((r, i) => ({ i, model: r.model.trim(), design: r.designNo.trim() })).filter(t => isReady(rows[t.i]) && t.model);
    const { matched, unmatched } = matchPhotosByName(Array.from(list), targets);
    const photoFor = new Map<number, File>();
    matched.forEach(m => m.targets.forEach(t => photoFor.set(t.i, m.file)));
    setRows(prev => prev.map((r, i) => (photoFor.has(i) ? { ...r, photo: photoFor.get(i)! } : r)));
    notify(tr(`📷 ${matched.length} படம் பொருந்தின (${photoFor.size} வரிகளுக்கு).${unmatched.length ? ` பொருந்தாதவை: ${unmatched.slice(0, 5).join(', ')}` : ''} டிசைன் எண் இல்லாத வரிகளுக்குப் படம் சேர்க்க முடியாது.`, `📷 ${matched.length} photo(s) matched (for ${photoFor.size} rows).${unmatched.length ? ` Unmatched: ${unmatched.slice(0, 5).join(', ')}` : ''} Photos cannot be added to rows without a Design no.`), unmatched.length ? 'warn' : 'ok');
  };

  const downloadTemplate = () => {
    downloadCsv('pommys-opening-stock-template.csv', [
      ['Stage', tr('ஸ்டாக் பிரிவு', 'Stock section'), 'Model', 'Design', 'Color', 'Color 2', 'Material', 'Fit', 'Size', 'Showroom', 'Qty', 'Rate/Price', 'MRP', 'Batch', 'Local Name'],
      ['Ready Godown', 'Stock Godown-2', 'Nighty', 'D-101', 'Red', 'White', 'Cotton', 'Regular', 'M', '', 120, 450, 599, '', ''],
      ['Ready Godown', 'Stock Godown-1', 'Nighty', 'D-102', 'Assorted', '', 'Cotton', 'Loose', 'L', '', 80, 450, 599, '', ''],
      ['Fabric', '', 'Cotton Print', 'D-55', 'Green', '', '', '', '', '', 250.5, 95, '', '', ''],
      ['WIP', '', 'Kurti', 'K-9', 'Black', '', '', '', '', '', 60, '', '', '', ''],
      ['End Bit', '', 'Cotton Print', 'D-55', 'Green', '', '', '', '', '', 3.5, '', '', '', ''],
      ['Damage', '', 'Nighty', 'D-101', 'Red', '', '', '', '', '', 4, '', '', '', '']
    ]);
    notify(tr('வார்ப்புரு பதிவிறக்கமானது. Stage: Fabric / Cutparts / WIP / QC / Packing / Ready Godown / End Bit / Damage. இருப்புப் பிரிவு (Ready Godown-க்கு மட்டும்): Godown-1 / Online / Godown-2 / Godown-3.', 'Template downloaded. Stage: Fabric / Cutparts / WIP / QC / Packing / Ready Godown / End Bit / Damage. Stock category (Ready Godown only): Godown-1 / Online / Godown-2 / Godown-3.'), 'ok');
  };

  /** 'Main' / 'online stock' / 'existing' / 'others' (any spelling) → one of the four Stock பிரிவு names */
  const catFromText = (t: string): StockCat | undefined => {
    const x = t.toLowerCase();
    if (!x) return undefined;
    return x.includes('main') || /godown\s*-?\s*1/.test(x) ? 'Main Stock' : x.includes('online') ? 'Online Stock' : x.includes('exist') || /godown\s*-?\s*2/.test(x) ? 'Existing Stock' : x.includes('other') || /godown\s*-?\s*3/.test(x) ? 'Others' : undefined;
  };

  const importFile = async (f: File | null) => {
    if (!f) return;
    try {
      const t = await readTableFile(f, parseCsv);
      if (t.length < 2) return notify(tr('கோப்பில் தரவு இல்லை.', 'The file has no data.'), 'err');
      const hi = t.findIndex(r => r.some(c => /qty|quantity|pcs|meter/i.test(c)) && r.some(c => /model|item|variety|design|stage|type/i.test(c)));
      const header = t[hi >= 0 ? hi : 0].map(c => c.toLowerCase());
      const find = (re: RegExp) => header.findIndex(c => re.test(c));
      const ci = {
        stage: (() => { const a = find(/^stage|^type/); return a >= 0 ? a : header.findIndex(c => /stock/.test(c) && !/பிரிவு|categ|division/.test(c)); })(), cat: find(/பிரிவு|categ|division/), model: find(/model|item|variety|name/), design: find(/design/), color: find(/^colou?r$|^colou?r\s*1/), color2: find(/colou?r\s*2|second/), material: find(/material|fabric type|quality/), fit: find(/^fit/), size: find(/^size/),
        showroom: find(/showroom|shop|branch/), qty: find(/qty|quantity|pcs|piece|meter|mtr/), localName: find(/local|nick|short name/), rate: find(/rate|selling|^price/), mrp: find(/mrp/), batch: find(/batch|code|ref/)
      };
      if (ci.model < 0 || ci.qty < 0) return notify(tr('கோப்பில் Model மற்றும் Qty நெடுவரிசை தேவை. வார்ப்புருவைப் பாருங்கள்.', 'The file needs Model and Qty columns. See the template.'), 'err');
      const get = (r: string[], i: number) => (i >= 0 ? (r[i] || '').trim() : '');
      const known = masters.showroomNames;
      const imported: OpeningBulkRow[] = [];
      let skipped = 0, noShowroom = 0, showroomRows = 0;
      t.slice((hi >= 0 ? hi : 0) + 1).forEach(r => {
        const qty = parseQty(get(r, ci.qty));
        const model = get(r, ci.model);
        if (!model || !Number.isFinite(qty) || qty <= 0 || /^(grand\s*)?total/i.test(model)) return;
        const stage = ci.stage >= 0 ? stageFromText(get(r, ci.stage)) : 'READY_GODOWN';
        if (!stage) { skipped++; return; }
        if (stage === 'READY_SHOWROOM' || stage === 'TRADING') { showroomRows++; return; }
        let showroom = get(r, ci.showroom);
        if (showroom) {
          const n = showroom.toLowerCase().replace(/[^a-z0-9]+/g, '');
          const hit = known.find(k => k.toLowerCase().replace(/[^a-z0-9]+/g, '') === n);
          if (hit) showroom = hit; else { showroom = ''; noShowroom++; }
        }
        imported.push({ stage, model, designNo: get(r, ci.design), color: get(r, ci.color), color2: get(r, ci.color2), material: get(r, ci.material), fit: get(r, ci.fit), size: get(r, ci.size), qty: String(qty), rate: get(r, ci.rate), mrp: get(r, ci.mrp), showroom, batchCode: get(r, ci.batch), localName: get(r, ci.localName), cat: catFromText(get(r, ci.cat)) });
      });
      if (imported.length === 0) return notify(tr('இறக்குமதி செய்யக்கூடிய வரிகள் இல்லை (Stage பெயர்கள் சரியா?).', 'No importable rows (are the Stage names correct?).'), 'err');
      setRows(prev => [...prev.filter(r => num(r.qty) > 0 || r.model.trim()), ...imported]);
      setFormKey(k => k + 1);
      notify(tr(`✅ ${imported.length} வரிகள் ஏற்றப்பட்டன. கீழே சரிபார்த்து (படம் சேர்த்து) சேமிக்கவும்.${skipped ? ` ${skipped} வரி Stage புரியாததால் தவிர்க்கப்பட்டன.` : ''}${showroomRows ? ` 🏬 ${showroomRows} ஷோரூம் / டிரேடிங் வரிகள் தவிர்க்கப்பட்டன — அவற்றை Busy Upload-ல் ஏற்றவும்.` : ''}${noShowroom ? ` ${noShowroom} வரியில் ஷோரூம் பொருந்தவில்லை; தேர்வு செய்யவும்.` : ''}`, `✅ ${imported.length} rows loaded. Check below (add photos) and save.${skipped ? ` ${skipped} row(s) skipped — Stage not recognised.` : ''}${showroomRows ? ` 🏬 ${showroomRows} Showroom / Trading row(s) skipped — load them in Busy Upload.` : ''}${noShowroom ? ` ${noShowroom} row(s) had no matching showroom; please select one.` : ''}`), skipped || noShowroom || showroomRows ? 'warn' : 'ok');
    } catch (err: any) {
      notify(errMsg(err), 'err');
    }
  };

  const sizeUpdates: Record<string, SizeMap> = {};
  const batchOfRow = new Map<any, string>(); // opening row → the batch code it was saved under
  const insertRow = async (row: OpeningBulkRow): Promise<string> => {
    const numQty = num(row.qty);
    const rateVal = num(row.rate);
    const modelText = row.model.trim() || 'Item';
    const designText = row.designNo.trim() || '-';
    const colorText = [row.color.trim(), (row.color2 || '').trim()].filter(Boolean).filter((c, i, a) => a.indexOf(c) === i).join(', ') || '-';
    const batchText = uniqueCode(row.batchCode.trim(), row.stage, itemKeyOf(modelText, designText)); // never the same code for two different items
    batchOfRow.set(row, batchText);
    const today = todayStr();

    if (row.stage === 'FABRIC') {
      const { error } = await supabase.from('pommys_fabric_stock').insert([{
        item_name: modelText, design_no: designText, color: colorText,
        total_meters: numQty, net_meters: numQty, available_meters: numQty,
        rate_per_meter: rateVal, gst_percentage: 5
      }]);
      if (error) throw error;
    } else if (['CUTPARTS', 'WIP', 'QC', 'PACKING'].includes(row.stage)) {
      const { error } = await supabase.from('pommys_production_wip').insert([{
        batch_code: batchText,
        model_name: `${modelText}${designText !== '-' ? ` - ${designText}` : ''}${colorText !== '-' ? ` (${colorText})` : ''}`,
        total_pieces: numQty,
        current_status: row.stage === 'CUTPARTS' ? 'Cutting' : row.stage === 'QC' ? 'QC Check' : row.stage === 'PACKING' ? 'Packing' : 'Stitching'
      }]);
      if (error) throw error;
      if (row.size?.trim()) sizeUpdates[batchText] = { ...(sizeUpdates[batchText] || {}), [row.size.trim()]: (sizeUpdates[batchText]?.[row.size.trim()] || 0) + numQty };
    } else if (row.stage === 'READY_GODOWN') {
      const { error } = await supabase.from('pommys_ready_stock').insert([{
        batch_code: batchText, model_name: modelText, design_no: designText, color: colorText, ready_pieces: numQty
      }]);
      if (error) throw error;
      if (row.size?.trim()) sizeUpdates[batchText] = { ...(sizeUpdates[batchText] || {}), [row.size.trim()]: (sizeUpdates[batchText]?.[row.size.trim()] || 0) + numQty };
    } else if (row.stage === 'READY_SHOWROOM') {
      const chosen = row.showroom.trim();
      if (!chosen) throw new Error(tr('ஷோரூம் தொடக்க இருப்புக்கு ஷோரூமைத் தேர்வு செய்யவும் (முதலில் "Ready Stock"-ல் ஷோரூம் சேர்க்கவும்).', 'Select a showroom for Showroom Opening Stock (first add the showroom under "Ready Stock").'));
      const { error } = await supabase.from('pommys_showroom_transfers').insert([{
        challan_no: `OPN-${rnd()}`, transfer_date: today, showroom_name: chosen, batch_code: batchText,
        design_no: designText, color: colorText, model_name: modelText, size_details: row.size?.trim() || 'Opening Stock',
        transferred_pieces: numQty, status: 'Showroom Opening Stock'
      }]);
      if (error) throw error;
    } else if (row.stage === 'TRADING') {
      const target = row.showroom.trim();
      if (target) {
        const { error } = await supabase.from('pommys_showroom_transfers').insert([{
          challan_no: `TRD-${rnd()}`, transfer_date: today, showroom_name: target, batch_code: batchText,
          design_no: designText, color: colorText, model_name: `Trading: ${modelText}`,
          size_details: rateVal > 0 ? `Rate ₹${rateVal}` : 'Trading Variety',
          transferred_pieces: numQty, status: 'Trading Showroom Stock'
        }]);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('pommys_ready_stock').insert([{
          batch_code: batchText, model_name: `Trading: ${modelText}`, design_no: designText, color: colorText, ready_pieces: numQty
        }]);
        if (error) throw error;
      }
    } else {
      const isEndBit = row.stage === 'END_BIT';
      const { error } = await supabase.from('pommys_exceptions_stock').insert([{
        stock_type: isEndBit ? 'END_BIT' : 'DAMAGE',
        ref_code: batchText,
        model_or_item: `${modelText}${designText !== '-' ? ` (${designText})` : ''}`,
        color: colorText, qty: numQty, unit: isEndBit ? 'Mtr' : 'Pcs',
        remarks: [rateVal > 0 ? `Rate ₹${rateVal}` : 'Opening Entry', row.size?.trim() && `Size ${row.size.trim()}`, row.material?.trim() && `Material ${row.material.trim()}`, row.fit?.trim() && `Fit ${row.fit.trim()}`, num(row.mrp) > 0 && `MRP ₹${num(row.mrp)}`].filter(Boolean).join(' | ')
      }]);
      if (error) throw error;
    }
    return batchText;
  };

  /** Opening entries that look like ones already saved (same stage + model + design + colour [+ showroom]) */
  const findDuplicates = async (valid: OpeningBulkRow[]): Promise<string[]> => {
    const norm = (x: any) => String(x ?? '').trim().toLowerCase();
    const out: string[] = [];
    const seen = new Map<string, number>();
    valid.forEach(r => {
      const k = [r.stage, norm(r.model), norm(r.designNo), norm(r.color), norm(r.color2), norm(r.size), norm(r.showroom)].join('|');
      seen.set(k, (seen.get(k) || 0) + 1);
    });
    seen.forEach((n, k) => { if (n > 1) { const [st, m, d, c, , sz] = k.split('|'); out.push(tr(`இந்தப் படிவத்திலேயே ${n} முறை: ${st} • ${m} ${d} ${c} ${sz}`, `${n} times in this form itself: ${st} • ${m} ${d} ${c} ${sz}`).trim()); } });
    try {
      const need = (st: string) => valid.some(r => r.stage === st);
      const [rs, wip, trf] = await Promise.all([
        need('READY_GODOWN') ? fetchAll('pommys_ready_stock', '*', q => q.ilike('batch_code', 'OPN%')) : Promise.resolve([] as any[]),
        ['CUTPARTS', 'WIP', 'QC', 'PACKING'].some(need) ? fetchAll('pommys_production_wip', '*', q => q.ilike('batch_code', 'OPN%')) : Promise.resolve([] as any[]),
        need('READY_SHOWROOM') ? fetchAll('pommys_showroom_transfers', '*', q => q.ilike('challan_no', 'OPN%')) : Promise.resolve([] as any[])
      ]);
      const colourOf = (r: OpeningBulkRow) => [r.color.trim(), (r.color2 || '').trim()].filter(Boolean).filter((c, i, a) => a.indexOf(c) === i).join(', ') || '-';
      valid.forEach(r => {
        const model = norm(r.model), design = norm(r.designNo || '-'), color = norm(colourOf(r));
        if (r.stage === 'READY_GODOWN' && rs.some((x: any) => norm(x.model_name) === model && norm(x.design_no) === design && norm(x.color) === color))
          out.push(tr(`கிடங்கில் ஏற்கனவே தொடக்க இருப்பு உள்ளது: ${r.model} ${r.designNo} ${colourOf(r)}`, `Opening already exists in the Godown: ${r.model} ${r.designNo} ${colourOf(r)}`));
        if (r.stage === 'READY_SHOWROOM' && trf.some((x: any) => norm(x.model_name) === model && norm(x.design_no) === design && norm(x.color) === color && (!r.showroom || norm(x.showroom_name) === norm(r.showroom))))
          out.push(tr(`${r.showroom || 'ஷோரூம்'}-ல் ஏற்கனவே தொடக்க இருப்பு உள்ளது: ${r.model} ${r.designNo} ${colourOf(r)}`, `Opening already exists in ${r.showroom || 'Showroom'}: ${r.model} ${r.designNo} ${colourOf(r)}`));
        if (['CUTPARTS', 'WIP', 'QC', 'PACKING'].includes(r.stage)) {
          const status = r.stage === 'CUTPARTS' ? 'Cutting' : r.stage === 'QC' ? 'QC Check' : r.stage === 'PACKING' ? 'Packing' : 'Stitching';
          const label = norm(`${r.model.trim()}${r.designNo.trim() ? ` - ${r.designNo.trim()}` : ''}${colourOf(r) !== '-' ? ` (${colourOf(r)})` : ''}`);
          if (wip.some((x: any) => x.current_status === status && norm(x.model_name) === label)) out.push(tr(`${status}-ல் ஏற்கனவே தொடக்க இருப்பு உள்ளது: ${r.model} ${r.designNo} ${colourOf(r)}`, `Opening already exists in ${status}: ${r.model} ${r.designNo} ${colourOf(r)}`));
        }
      });
    } catch { /* the check is only a help */ }
    return Array.from(new Set(out));
  };

  const handleSave = once('GRNModule.tsx:handleSave:839', async (e: FormEvent) => {
    e.preventDefault();
    const valid = rows.filter(r => num(r.qty) > 0);
    if (valid.length === 0) return notify(tr('குறைந்தது ஒரு வரியில் எண்ணிக்கை (> 0) உள்ளிடவும்.', 'Enter a quantity (> 0) in at least one row.'), 'err');
    const noModel = valid.find(r => !r.model.trim());
    if (noModel) return notify(tr('எல்லா வரிகளிலும் மாடல் / வகையைத் தேர்வு செய்யவும்.', 'Select a Model / Variety in every row.'), 'err');
    { const frac = valid.find(r => r.stage !== 'FABRIC' && r.stage !== 'END_BIT' && num(r.qty) !== Math.floor(num(r.qty))); if (frac) return notify(tr(`${frac.model}: பீஸ் முழு எண்ணாக இருக்க வேண்டும் (துணி / எண்ட் பிட் மட்டும் தசமம் அனுமதி).`, `${frac.model}: Pcs must be whole numbers (only Fabric / End Bit may have decimals).`), 'err'); }

    setSaving(true);
    await loadUsedCodes();
    const dups = await findDuplicates(valid);
    if (dups.length && !window.confirm(tr(`⚠️ இரட்டிப்பு தொடக்க இருப்புப் பதிவு இருக்கலாம்:\n\n${dups.slice(0, 8).join('\n')}${dups.length > 8 ? `\n… +${dups.length - 8}` : ''}\n\nஆனாலும் சேமிக்கவா?`, `⚠️ Possible duplicate Opening entries:\n\n${dups.slice(0, 8).join('\n')}${dups.length > 8 ? `\n… +${dups.length - 8}` : ''}\n\nSave anyway?`))) { setSaving(false); return; }
    const failed: OpeningBulkRow[] = [];
    let saved = 0, photos = 0, photoFail = 0;
    const localNames: Record<string, string> = {};
    const catMap: Record<string, StockCat> = {};
    let firstError = '';
    for (const row of valid) {
      try {
        const usedBatch = await insertRow(row);
        if (row.localName?.trim()) localNames[usedBatch] = row.localName.trim();
        if (row.stage === 'READY_GODOWN' && row.cat) catMap[usedBatch] = row.cat as StockCat;
        saved++;
        if (row.photo && GARMENT_STAGES.includes(row.stage)) {
          try { await uploadCatalogPhoto(row.stage === 'TRADING' ? `Trading: ${row.model.trim()}` : row.model.trim(), row.designNo.trim() || '-', row.photo); photos++; } catch { photoFail++; }
        }
      } catch (err: any) {
        failed.push(row);
        if (!firstError) firstError = errMsg(err);
      }
    }
    try {
      const readyOnes = valid.filter(r => !failed.includes(r) && GARMENT_STAGES.includes(r.stage) && (r.size || r.fit || r.material || num(r.rate) > 0 || num(r.mrp) > 0));
      if (readyOnes.length) await saveDesignInfo(readyOnes.map(r => ({ model: r.stage === 'TRADING' ? `Trading: ${r.model.trim()}` : r.model.trim(), design: r.designNo.trim() || '-', material: r.material, fit: r.fit, sizes: r.size, price: num(r.rate), mrp: num(r.mrp), rates: r.size.trim() && (num(r.rate) > 0 || num(r.mrp) > 0) ? { [r.size.trim()]: { price: num(r.rate) || undefined, mrp: num(r.mrp) || undefined } } : undefined })));
      // the same details kept for each batch (Local Name) itself – the Catalog / Ready Stock read these, never a shared design-wide price
      for (const r of readyOnes) {
        const code = batchOfRow.get(r); if (!code) continue;
        const sz = r.size.trim();
        await saveBatchInfo(code, { material: String(r.material || '').trim(), fit: String(r.fit || '').trim(), rates: sz && (num(r.rate) > 0 || num(r.mrp) > 0) ? { [sz]: { price: num(r.rate) || undefined, mrp: num(r.mrp) || undefined } } : undefined });
      }
    } catch { /* details are optional */ }
    try { await saveBatchNames(localNames); } catch { /* optional */ }
    try { await saveStockCats(catMap); } catch { notify(tr('இருப்புப் பிரிவு சேமிக்க முடியவில்லை (Ready Stock பக்கத்தில் மாற்றலாம்).', 'Could not save the stock category (you can change it on the Ready Stock page).'), 'warn'); }
    try { if (Object.keys(sizeUpdates).length) await saveSizeUpdates(sizeUpdates); } catch { notify(tr('சைஸ் விவரம் சேமிக்க முடியவில்லை (பீஸ் சேமிக்கப்பட்டுள்ளது).', 'Could not save size details (the pieces are saved).'), 'warn'); }
    Object.keys(sizeUpdates).forEach(k => delete sizeUpdates[k]);
    batchOfRow.clear();
    if (saved > 0) logAction(`Opening Stock சேமிப்பு: ${saved} வரி`);
    setSaving(false);

    if (failed.length === 0) {
      notify(tr(`✅ ${saved} இருப்பு வரி(கள்) சேமிக்கப்பட்டன!${photos ? ` 📷 ${photos} படம்.` : ''}${photoFail ? ` ⚠️ ${photoFail} படம் ஏறவில்லை (Ready Stock பக்கத்தில் மீண்டும் சேர்க்கலாம்).` : ''}`, `✅ ${saved} stock row(s) saved!${photos ? ` 📷 ${photos} photo(s).` : ''}${photoFail ? ` ⚠️ ${photoFail} photo(s) failed (add again on the Ready Stock page).` : ''}`));
      setRows([makeEmptyRow()]);
      setFormKey(k => k + 1);
    } else {
      // keep ONLY the failed rows so a second click never saves the good rows twice
      notify(tr(`${saved} வரி சேமிக்கப்பட்டன; ${failed.length} வரி தோல்வி: ${firstError}`, `${saved} row(s) saved; ${failed.length} failed: ${firstError}`), 'err');
      setRows(failed);
      setFormKey(k => k + 1);
    }
    if (saved > 0) masters.reload();
  });

  return (
    <div style={styles.card} key={formKey}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
        <div>
          <h4 style={{ margin: 0, color: '#0f172a' }}>{tr(`⚡ விரைவு தொடக்க ஸ்டாக்`, `⚡ Quick Opening Stock`)}</h4>
          <div style={{ fontSize: '12px', color: '#475569', marginTop: '3px' }}>
            {tr('Fabric, Cutparts, WIP, QC, Packing, Godown Ready, End Bits, Damage — பல வரிகளை ஒரே நேரத்தில் சேர்த்துச் சேமிக்கலாம். (ஒரு இருப்பை ஒரு முறை மட்டும் உள்ளிடவும்.)', 'Fabric, Cutparts, WIP, QC, Packing, Godown Ready, End Bits, Damage — add many rows and save together. (Enter each stock only once.)')}
          </div>
          <div style={{ fontSize: '12px', color: '#1e40af', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 6, padding: '6px 10px', marginTop: 6 }}>
            {getLang() === 'ta' ? <>🏬 <b>{tr(`ஷோரூம் இருப்பை`, `Showroom stock`)}</b> {tr(`இங்கே உள்ளிட வேண்டாம் — பிசி இருப்பு அறிக்கையை "பிசி ஸ்டாக் அப்லோடு" பட்டியலில் ஏற்றுங்கள். இஆர்பியில் தயாரான புதிய பொருளை "ரெடி ஸ்டாக்" → டிரான்ஸ்ஃபர் மூலம் அனுப்புங்கள். ஷோரூம் இருப்பைப் பார்க்க / பதிய / திருத்த / நீக்க: "பிசி ஸ்டாக் அப்லோடு" → "🏬 ஷோரூம் ஸ்டாக்" தாவல்.`, `Do not enter here — upload the Busy stock report in the "Busy Stock Upload" list. Send new items made in the ERP via "Ready Stock" → Transfer. To view / add / edit / delete showroom stock: "Busy Stock Upload" → "🏬 Showroom Stock" tab.`)}</> : <>🏬 Do <b>not</b> enter Showroom Stock here — upload the Busy Stock Report under "Busy Stock Upload". Send new items made in the ERP via "Ready Stock" → Transfer. To view / enter / edit / delete Showroom Stock: "Busy Stock Upload" → "🏬 Showroom Stock" tab.</>}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <label style={{ background: '#ecfdf5', color: '#047857', border: '1px solid #6ee7b7', padding: '7px 12px', borderRadius: '6px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>
            {tr(`📊 எக்செல் / CSV அப்லோடு`, `📊 Excel / CSV Upload`)}
            <input type="file" accept=".xlsx,.csv,.txt,.tsv,text/csv" style={{ display: 'none' }} onChange={e => { importFile(e.target.files && e.target.files[0] ? e.target.files[0] : null); e.target.value = ''; }} />
          </label>
          <label style={{ background: '#fdf4ff', color: '#a21caf', border: '1px solid #e9a8f5', padding: '7px 12px', borderRadius: '6px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>
            {tr('📷 பல படங்கள் ஒரே நேரத்தில்', '📷 Many photos at once')}
            <input type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={e => { bulkPhotos(e.target.files); e.target.value = ''; }} />
          </label>
          <button type="button" onClick={downloadTemplate} style={{ background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', padding: '7px 12px', borderRadius: '6px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>{tr(`⬇️ டெம்ப்ளேட்`, `⬇️ Template`)}</button>
        <button type="button" onClick={() => setRows(prev => [...prev, makeEmptyRow()])} style={{ background: '#eff6ff', color: '#1d4ed8', border: '1px solid #93c5fd', padding: '7px 12px', borderRadius: '6px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>
          {tr('+ வரி சேர்', '+ Add Row')}
        </button>
        </div>
      </div>

      <form onSubmit={handleSave}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '14px' }}>
          {rows.map((row, idx) => {
            const isTrading = row.stage === 'TRADING';
            const needsShowroom = row.stage === 'READY_SHOWROOM' || isTrading;
            const isReady = GARMENT_STAGES.includes(row.stage);
            const isFab = row.stage === 'FABRIC' || row.stage === 'END_BIT';
            const f = (label: string, node: any) => <div><label style={{ ...styles.label, fontSize: '12px' }}>{label}</label>{node}</div>;
            return (
              <div key={idx} style={{ border: '1px solid #cbd5e1', borderRadius: '10px', padding: '12px', background: idx % 2 === 0 ? '#f8fafc' : 'white' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '8px', flexWrap: 'wrap' }}>
                  <strong style={{ color: '#0f172a' }}>{tr('வரி', 'Row')} {idx + 1}</strong>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button type="button" onClick={() => sameItemNewSize(idx)} title={tr('அதே பொருள், அடுத்த சைஸ்', 'Same item, next size')} style={{ background: '#dcfce7', color: '#15803d', border: 'none', borderRadius: '4px', padding: '4px 9px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' }}>{tr('+ அடுத்த சைஸ்', '+ Next size')}</button>
                    <button type="button" onClick={() => duplicate(idx)} title={tr('வரியை நகலெடு', 'Duplicate row')} style={{ background: '#e0f2fe', color: '#0369a1', border: 'none', borderRadius: '4px', padding: '4px 9px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' }}>{tr(`+நகல்`, `+Copy`)}</button>
                    {rows.length > 1 && <button type="button" onClick={() => remove(idx)} style={{ background: '#fee2e2', color: '#dc2626', border: 'none', borderRadius: '4px', padding: '4px 9px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' }}>{tr('✕ நீக்கு', '✕ Remove')}</button>}
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
                  {f(tr('இருப்பு வகை / நிலை *', 'Stock Type / Stage *'), (
                    <select value={row.stage} onChange={e => change(idx, 'stage', e.target.value)} style={styles.tblInput}>
                      <option value="FABRIC">{tr('துணி (மீட்டர் - கிடங்கு)', 'Fabric (Meters - Godown)')}</option>
                      <option value="CUTPARTS">{tr('கட்பார்ட்ஸ் (பீஸ்)', 'Cutparts (Pieces)')}</option>
                      <option value="WIP">{tr('செயல்பாட்டில் WIP / தையல் (பீஸ்)', 'On-Process WIP / Stitching (Pieces)')}</option>
                      <option value="QC">{tr('QC சோதனை (பீஸ்)', 'QC Check (Pieces)')}</option>
                      <option value="PACKING">{tr('பேக்கிங் (பீஸ்)', 'Packing (Pieces)')}</option>
                      <option value="READY_GODOWN">{tr('தயார் பொருட்கள் (மைய கிடங்கு)', 'Ready Goods (Central Godown)')}</option>
                      <option value="END_BIT">{tr('எண்ட் பிட்ஸ் (மீட்டர்)', 'End Bits (Meters)')}</option>
                      <option value="DAMAGE">{tr('சேதம் / செகண்ட்ஸ் (பீஸ்)', 'Damage / Seconds (Pieces)')}</option>
                    </select>
                  ))}
                  {row.stage === 'READY_GODOWN' && f(tr('இருப்புப் பிரிவு', 'Stock Category'), <select aria-label={tr('தொடக்க ஸ்டாக் பிரிவு', 'Opening Stock Category')} value={row.cat || ''} onChange={e => change(idx, 'cat', e.target.value)} style={styles.tblInput}><option value="">{tr('-- தானாக (Opening = Existing) --', '-- Auto (Opening = Existing) --')}</option>{STOCK_CATS.map(c => <option key={c} value={c}>{catLabel(c)}</option>)}</select>)}
                  {f(tr('உள்ளூர் பெயர் (விருப்பம்)', 'Local Name (Opt)'), <SelectNew value={row.localName || ''} onChange={v => change(idx, 'localName', v)} options={masters.localNames} placeholder={tr('-- உள்ளூர் பெயர் --', '-- Local Name --')} newLabel={tr('+ புதிய பெயர்', '+ New Name')} style={styles.tblInput} />)}
                  {f(tr('மாடல் / வகை *', 'Model / Variety *'), <SelectNew value={row.model} onChange={v => change(idx, 'model', v)} options={isFab ? masters.itemNames : masters.models} placeholder={tr('-- தேர்வு --', '-- Select --')} newLabel={tr('+ புதிது', '+ New')} style={styles.tblInput} />)}
                  {f(tr('டிசைன் (விருப்பம்)', 'Design (Opt)'), <SelectNew value={row.designNo} onChange={v => change(idx, 'designNo', v)} options={row.model.trim() ? masters.designsFor(row.model) : masters.designs} placeholder={row.model.trim() ? tr('-- இந்த மாடலின் டிசைன் --', '-- Design of this model --') : tr('-- டிசைன் --', '-- Design --')} newLabel={tr('+ புதிய டிசைன்', '+ New Design')} style={styles.tblInput} />)}
                  {f(tr('நிறம் (Assorted தேர்வு உண்டு)', 'Color (Assorted available)'), <SelectNew value={row.color} onChange={v => change(idx, 'color', v)} options={masters.colors} placeholder={tr('-- நிறம் --', '-- Color --')} newLabel={tr('+ புதிய நிறம்', '+ New Color')} style={styles.tblInput} />)}
                  {f(tr('நிறம் 2 (விருப்பம்)', 'Color 2 (Opt)'), <SelectNew value={row.color2 || ''} onChange={v => change(idx, 'color2', v)} options={masters.colors} placeholder={tr('-- 2-ஆம் நிறம் --', '-- 2nd Color --')} newLabel={tr('+ புதிய நிறம்', '+ New Color')} style={styles.tblInput} />)}
                  {f(tr('மெட்டீரியல்', 'Material'), <SelectNew value={row.material || ''} onChange={v => change(idx, 'material', v)} options={masters.materials} placeholder={tr('-- மெட்டீரியல் --', '-- Material --')} newLabel={tr('+ புதிது', '+ New')} style={styles.tblInput} />)}
                  {f(tr('ஃபிட்', 'Fit'), <SelectNew value={row.fit || ''} onChange={v => change(idx, 'fit', v)} options={masters.fits} placeholder={tr('-- ஃபிட் --', '-- Fit --')} newLabel={tr('+ புதிது', '+ New')} style={styles.tblInput} />)}
                  {f(tr('சைஸ்', 'Size'), <SelectNew value={row.size || ''} onChange={v => change(idx, 'size', v)} options={masters.sizes} placeholder={tr('-- சைஸ் --', '-- Size --')} newLabel={tr('+ புதிய சைஸ்', '+ New Size')} style={styles.tblInput} />)}
                  {needsShowroom && f(tr('ஷோரூம்', 'Showroom'), (
                    <select value={row.showroom} onChange={e => change(idx, 'showroom', e.target.value)} style={styles.tblInput}>
                      <option value="">{isTrading ? tr('மைய கிடங்கு', 'Central Godown') : tr('-- ஷோரூம் தேர்வு --', '-- Select Showroom --')}</option>
                      {masters.showroomNames.map(sr => <option key={sr} value={sr}>{sr}</option>)}
                    </select>
                  ))}
                  {f(isReady ? tr('விற்பனை விலை ₹ (விருப்பம்)', 'Selling Price ₹ (Opt)') : tr('ரேட் ₹ (விருப்பம்)', 'Rate ₹ (Opt)'), <input type="number" min="0" step="any" placeholder={tr('விருப்பம்', 'Optional')} value={row.rate} onChange={e => change(idx, 'rate', e.target.value)} style={styles.tblInput} />)}
                  {f(tr('MRP ₹ (விருப்பம்)', 'MRP ₹ (Opt)'), <input type="number" min="0" step="any" placeholder={tr('விருப்பம்', 'Optional')} value={row.mrp || ''} onChange={e => change(idx, 'mrp', e.target.value)} style={styles.tblInput} />)}
                  {f(tr('படம்', 'Photo'), <PhotoPick file={row.photo || null} onChange={ph => setRows(prev => prev.map((r, i) => (i === idx ? { ...r, photo: ph } : r)))} label="📷" size={34} />)}
                  {f(tr('எண்ணிக்கை (மீ / பீஸ்) *', 'Qty (Mtr / Pcs) *'), <input type="number" min="0" step="any" placeholder={tr('எண்ணிக்கை *', 'Qty *')} value={row.qty} onChange={e => change(idx, 'qty', e.target.value)} style={{ ...styles.tblInput, borderColor: '#059669', background: '#f0fdf4' }} />)}
                </div>
                {row.stage === 'FABRIC' && (row.size || row.material || row.fit || row.mrp || row.localName || row.photo) && <div style={{ fontSize: 11, color: '#b45309', marginTop: 6 }}>{tr('ℹ️ துணி (மீட்டர்) வரிக்கு பொருள், டிசைன், நிறம், நிறம் 2, விலை, எண்ணிக்கை மட்டுமே சேமிக்கப்படும். சைஸ் / மெட்டீரியல் / ஃபிட் / MRP / படம் / உள்ளூர் பெயர் இந்த நிலையில் பதிவாகாது.', 'ℹ️ For a Fabric (Meters) row only Item, Design, Color, Color 2, Rate and Qty are saved. Size / Material / Fit / MRP / Photo / Local Name are not recorded at this stage.')}</div>}
              </div>
            );
          })}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
          <button type="button" onClick={() => setRows(prev => [...prev, makeEmptyRow()])} style={styles.secondaryBtn}>{tr('+ மற்றொரு வகை / வரி சேர்', '+ Add Another Variety / Row')}</button>
          <button type="submit" disabled={saving} style={styles.successBtn}>{saving ? tr('சேமிக்கிறது...', 'Saving...') : tr(`💾 அனைத்தும் சேமி (${rows.length} வரி)`, `💾 Save All (${rows.length} Row(s))`)}</button>
        </div>
      </form>
    </div>
  );
}
