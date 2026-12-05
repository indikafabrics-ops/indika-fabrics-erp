import { fetchAll } from './supabase';
import { num, r3, money, baseBatchCode } from './helpers';
import { loadSlipsAll } from './packingSlip';
import { loadOrders } from './orders';
import { tr } from './i18n';

/**
 * "What happens if this is deleted?" – worked out from the real data BEFORE anything is removed.
 * Shown to Admin / Office in the confirmation, and kept with the Recycle Bin copy.
 * heavy = other live records (stock, bills, orders, wages …) depend on it → asked twice.
 */
export interface Impact { lines: string[]; heavy: boolean }

const sum = (rows: any[], f: string) => rows.reduce((a, r) => a + num(r[f]), 0);
const parseFabrics = (b: any): any[] => {
  try { const v = typeof b.selected_fabrics_json === 'string' ? JSON.parse(b.selected_fabrics_json) : b.selected_fabrics_json; return Array.isArray(v) ? v : []; } catch { return []; }
};
const short = (a: string[], n = 5) => a.slice(0, n).join(', ') + (a.length > n ? ` … (+${a.length - n})` : '');

async function batchesUsingStock(ids: Set<string>): Promise<string[]> {
  if (ids.size === 0) return [];
  const batches = await fetchAll('pommys_cutting_batches', 'batch_code,selected_fabrics_json', undefined, 'batch_code');
  return batches.filter((b: any) => parseFabrics(b).some(f => ids.has(String(f.stockId)))).map((b: any) => String(b.batch_code));
}

export async function deleteImpact(table: string, row: any): Promise<Impact> {
  const L: string[] = [];
  let heavy = false;
  const add = (s: string, h = false) => { L.push(s); if (h) heavy = true; };
  try {
    switch (table) {
      case 'pommys_grn_bills': {
        const stock = await fetchAll('pommys_fabric_stock', 'id,available_meters,total_meters,rate_per_meter,gst_percentage', q => q.eq('bill_id', row.id));
        const avail = sum(stock, 'available_meters');
        const value = stock.reduce((a: number, s: any) => a + num(s.total_meters) * num(s.rate_per_meter) * (1 + num(s.gst_percentage) / 100), 0);
        if (stock.length) add(tr(`இந்த பில்லில் ${stock.length} துணி வரி(கள்) உள்ளன — மொத்தம் ${r3(sum(stock, 'total_meters'))} மீ (சுமார் ₹ ${money(value)}); கோடவுனில் இப்போது ${r3(avail)} மீ மீதம்.`, `This bill has ${stock.length} fabric line(s) — total ${r3(sum(stock, 'total_meters'))} M (about ₹ ${money(value)}); ${r3(avail)} M left in Godown now.`), avail > 0);
        const used = await batchesUsingStock(new Set(stock.map((s: any) => String(s.id))));
        if (used.length) add(tr(`இந்தத் துணி ${used.length} கட்டிங் பேட்ச்சில் பயன்பட்டுள்ளது (${short(used)}) — அவற்றின் காஸ்ட் / லாபக் கணக்கு மாறும்.`, `This fabric was used in ${used.length} cutting batch(es) (${short(used)}) — their cost / profit figures will change.`), true);
        add(tr('சப்ளையர் கணக்கு மற்றும் கொள்முதல் அறிக்கைகளில் இந்த பில்லின் தொகை குறையும்.', 'This bill\'s amount will drop from the Supplier Account and Purchase Reports.'));
        break;
      }
      case 'pommys_fabric_stock': {
        add(tr(`${row.item_name || 'துணி'} ${row.design_no || ''}: மொத்தம் ${r3(num(row.total_meters))} மீ வாங்கியது, கோடவுனில் ${r3(num(row.available_meters))} மீ மீதம்.`, `${row.item_name || 'Fabric'} ${row.design_no || ''}: ${r3(num(row.total_meters))} M purchased, ${r3(num(row.available_meters))} M left in Godown.`), num(row.available_meters) > 0);
        const used = await batchesUsingStock(new Set([String(row.id)]));
        if (used.length) add(tr(`${used.length} கட்டிங் பேட்ச்சில் இது பயன்பட்டுள்ளது (${short(used)}) — அவற்றின் துணிச் செலவுக் கணக்கு மாறும்.`, `Used in ${used.length} cutting batch(es) (${short(used)}) — their fabric cost figures will change.`), true);
        add(tr('துணி ஸ்டாக் மதிப்பு (நெட் பொசிஷன் / அறிக்கைகள்) குறையும்.', 'Fabric stock value (Net Position / Reports) will drop.'));
        break;
      }
      case 'pommys_cutting_batches': {
        const base = baseBatchCode(String(row.batch_code || ''));
        const like = (q: any) => q.like('batch_code', `${base}%`);
        const [wip, ready, trs, tl] = await Promise.all([
          fetchAll('pommys_production_wip', 'id,current_status,total_pieces', like),
          fetchAll('pommys_ready_stock', 'id,ready_pieces', like),
          fetchAll('pommys_showroom_transfers', 'id,transferred_pieces', like),
          fetchAll('pommys_tailor_ledger', 'id,pieces,rate_per_pc', like)
        ]);
        if (wip.length) add(tr(`புரொடக்ஷனில் இப்போது ${sum(wip, 'total_pieces')} பீஸ் உள்ளன (${short(Array.from(new Set(wip.map((w: any) => String(w.current_status)))))}).`, `${sum(wip, 'total_pieces')} Pcs are in Production now (${short(Array.from(new Set(wip.map((w: any) => String(w.current_status)))))}).`), true);
        if (ready.length) add(tr(`கோடவுனில் இந்த பேட்ச்சின் ${sum(ready, 'ready_pieces')} பீஸ் உள்ளன.`, `${sum(ready, 'ready_pieces')} Pcs of this batch are in Godown.`), true);
        if (trs.length) add(tr(`இந்த பேட்ச்சில் இருந்து ஷோரூமுக்கு ${trs.length} டிரான்ஸ்ஃபர் / விற்பனைப் பதிவுகள் உள்ளன.`, `${trs.length} transfer / sale records from this batch to Showroom exist.`), true);
        if (tl.length) add(tr(`${tl.length} தையல்காரர் பதிவுகள் உள்ளன (சம்பளம் சுமார் ₹ ${money(tl.reduce((a: number, t: any) => a + num(t.pieces) * num(t.rate_per_pc), 0))}).`, `${tl.length} tailor record(s) exist (wages about ₹ ${money(tl.reduce((a: number, t: any) => a + num(t.pieces) * num(t.rate_per_pc), 0))}).`), true);
        add(tr('கட்டிங்கில் எடுத்த துணி கோடவுனுக்குத் திரும்பாது; பேட்ச் லாபம் / செலவுக் கணக்கு மாறும்.', 'Fabric taken in Cutting will not return to Godown; batch profit / cost figures will change.'));
        break;
      }
      case 'pommys_production_wip': {
        const base = baseBatchCode(String(row.batch_code || ''));
        const tl = await fetchAll('pommys_tailor_ledger', 'id,pieces,rate_per_pc', q => q.like('batch_code', `${base}%`));
        add(tr(`${row.batch_code}: ${num(row.total_pieces)} பீஸ் "${row.current_status}" நிலையில் உள்ளன — புரொடக்ஷன் எண்ணிக்கையிலிருந்து குறையும்.`, `${row.batch_code}: ${num(row.total_pieces)} Pcs are in "${row.current_status}" — they will drop from the Production count.`), true);
        if (tl.length) add(tr(`இந்த பேட்ச்சுக்கு ${tl.length} தையல்காரர் பதிவுகள் உள்ளன (அவை நீங்காது).`, `This batch has ${tl.length} tailor record(s) (they will remain).`), false);
        break;
      }
      case 'pommys_ready_stock': {
        const code = String(row.batch_code || '');
        add(tr(`${code} (${row.model_name || '-'} ${row.design_no || ''} ${row.color || ''}): கோடவுனில் ${num(row.ready_pieces)} பீஸ் உள்ளன — கோடவுன் ஸ்டாக் குறையும்.`, `${code} (${row.model_name || '-'} ${row.design_no || ''} ${row.color || ''}): ${num(row.ready_pieces)} Pcs in Godown — Godown stock will drop.`), num(row.ready_pieces) > 0);
        const trs = await fetchAll('pommys_showroom_transfers', 'id,transferred_pieces', q => q.eq('batch_code', code));
        if (trs.length) add(tr(`இந்த பேட்ச்சில் இருந்து ${trs.length} ஷோரூம் டிரான்ஸ்ஃபர் / விற்பனைப் பதிவுகள் உள்ளன.`, `${trs.length} showroom transfer / sale records exist from this batch.`));
        try {
          const slips = (await loadSlipsAll()).filter(s => !s.void && s.lines.some(l => l.batch === code));
          if (slips.length) add(tr(`${slips.length} பேக்கிங் ஸ்லிப் இந்த பேட்ச்சைக் குறிப்பிடுகின்றன (${short(slips.map(s => s.no))}).`, `${slips.length} Packing Slip(s) refer to this batch (${short(slips.map(s => s.no))}).`), true);
          const orders = (await loadOrders()).filter(o => !['BILLED', 'REJECTED', 'CANCELLED'].includes(o.status) && o.lines.some(l => l.batch === code));
          if (orders.length) add(tr(`${orders.length} திறந்த ஆர்டர் இந்த பேட்ச்சைக் குறிப்பிடுகின்றன (${short(orders.map(o => o.no))}) — அவற்றுக்கு ஸ்லிப் போட முடியாமல் போகலாம்.`, `${orders.length} open order(s) refer to this batch (${short(orders.map(o => o.no))}) — slips may no longer be possible for them.`), true);
        } catch { /* slips / orders are optional */ }
        break;
      }
      case 'pommys_showroom_transfers': {
        add(tr(`${row.showroom_name || ''} / ${row.model_name || '-'} ${row.design_no || ''}: ${num(row.transferred_pieces)} பீஸ் பதிவு — ஷோரூம் ஸ்டாக் கணக்கு மாறும்.`, `${row.showroom_name || ''} / ${row.model_name || '-'} ${row.design_no || ''}: ${num(row.transferred_pieces)} Pcs record — Showroom stock figures will change.`), true);
        if (row.challan_no) {
          try {
            const s = (await loadSlipsAll()).find(x => !x.void && x.no === String(row.challan_no));
            if (s) add(tr(`பேக்கிங் ஸ்லிப் ${s.no} (${s.party}) இந்தப் பதிவுடன் இணைந்தது; ஸ்லிப்பில் இது தொடர்ந்து தெரியும் ஆனால் ஷோரூம் ஸ்டாக்கில் இருக்காது.`, `Packing Slip ${s.no} (${s.party}) is linked to this record; it will still show on the slip but not in Showroom stock.`), true);
          } catch { /* optional */ }
        }
        break;
      }
      case 'pommys_exceptions_stock':
        add(tr(`${row.stock_type || ''} — ${row.model_or_item || ''}: ${num(row.qty)} ${row.unit || ''} பதிவு நீங்கும்; எண்ட் பிட் / டேமேஜ் மொத்தம் குறையும்.`, `${row.stock_type || ''} — ${row.model_or_item || ''}: ${num(row.qty)} ${row.unit || ''} record will be removed; End-Bit / Damage totals will drop.`));
        break;
      case 'pommys_store_trims':
        add(tr(`ஸ்டோர் ரூம்: ${row.item_name || row.name || 'டிரிம்'} இருப்பு ${num(row.qty)} பதிவு நீங்கும்.`, `Store Room: ${row.item_name || row.name || 'Trim'} stock record of ${num(row.qty)} will be removed.`), num(row.qty) > 0);
        break;
      case 'pommys_tailor_ledger': {
        const amt = (row.status === 'Received' ? num(row.pieces) : num(row.pieces)) * num(row.rate_per_pc);
        add(`${row.tailor_name} — ${row.batch_code}: ${num(row.pieces)} Pcs × ₹${num(row.rate_per_pc)} = ₹ ${money(amt)} (${row.status}).`, true);
        add(tr('தையல்காரர் சம்பளக் கணக்கு, பேட்ச் லாபம், அட்வான்ஸ் கழிவுக் கணக்கு மாறும்.', 'Tailor wage ledger, batch profit and advance deduction figures will change.'));
        break;
      }
      case 'pommys_showrooms': {
        const trs = await fetchAll('pommys_showroom_transfers', 'id,transferred_pieces', q => q.eq('showroom_name', String(row.showroom_name || '').trim()));
        if (trs.length) add(tr(`இந்த ஷோரூமுக்கு ${trs.length} டிரான்ஸ்ஃபர் / விற்பனைப் பதிவுகள் உள்ளன (நிகர ${sum(trs, 'transferred_pieces')} பீஸ்).`, `This showroom has ${trs.length} transfer / sale records (net ${sum(trs, 'transferred_pieces')} Pcs).`), true);
        else add(tr('இந்த ஷோரூமுக்கு ஸ்டாக் பதிவுகள் எதுவும் இல்லை.', 'This showroom has no stock records.'));
        break;
      }
      case 'pommys_users':
        add(tr(`${row.full_name || ''} (${row.role || ''}) இனி உள்நுழைய முடியாது. இவர் உருவாக்கிய ஆர்டர்கள் / தணிக்கைப் பதிவுகள் மாறாது.`, `${row.full_name || ''} (${row.role || ''}) will no longer be able to log in. Orders / audit records they created will not change.`), true);
        add(tr('பாஸ்வேர்டு பாதுகாப்புக்காக ரீசைக்கிள் பின்னில் சேமிக்கப்படாது; மீண்டும் தேவையெனில் புதிய பயனரை உருவாக்க வேண்டும்.', 'The password is not kept in the Recycle Bin for security; create a new user if needed again.'));
        break;
      default:
        add(tr('இந்தப் பதிவு நீக்கப்படும்.', 'This record will be deleted.'));
    }
  } catch {
    add(tr('⚠️ பாதிப்பைச் சரிபார்க்க முடியவில்லை (இன்டர்நெட் / சர்வர்). கவனமாகத் தொடரவும்.', '⚠️ Could not check the impact (Internet / Server). Proceed carefully.'), true);
  }
  if (L.length === 0) L.push(tr('இதைச் சார்ந்த வேறு பதிவுகள் எதுவும் இல்லை.', 'No other records depend on this.'));
  return { lines: L, heavy };
}

// ---------------------------------------------------------------- masters kept as JSON (no database row)
const bills = (name: string) => fetchAll('pommys_grn_bills', 'id,bill_no,supplier_name', q => q.ilike('supplier_name', name.trim()));

export async function supplierImpact(name: string): Promise<Impact> {
  try {
    const b = await bills(name);
    return { lines: [b.length ? tr(`இந்தப் பெயரில் ${b.length} கொள்முதல் பில் உள்ளன (அவை மாறாது; ஆனால் ஜிஎஸ்டி / முகவரி இனி தானாக நிரப்பப்படாது).`, `${b.length} purchase bill(s) exist under this name (they will not change, but GST / address will no longer auto-fill).`) : tr('இந்தப் பெயரில் கொள்முதல் பில் எதுவும் இல்லை.', 'No purchase bills under this name.')], heavy: b.length > 0 };
  } catch { return { lines: [tr('⚠️ பாதிப்பைச் சரிபார்க்க முடியவில்லை.', '⚠️ Could not check the impact.')], heavy: true }; }
}

export async function designImpact(model: string, design: string): Promise<Impact> {
  const L: string[] = [tr('கேட்டலாக்கில் இந்த டிசைனின் விலை, எம்ஆர்பி, சைஸ், படங்கள் நீங்கும்.', 'This design\'s rate, MRP, sizes and photos will be removed from the Catalog.')]; let heavy = false;
  try {
    const rs = await fetchAll('pommys_ready_stock', 'id,ready_pieces', q => q.eq('model_name', model).eq('design_no', design));
    const p = sum(rs, 'ready_pieces');
    if (p > 0) { L.push(tr(`கோடவுனில் இப்போது ${p} பீஸ் உள்ளன — அவை விலை இல்லாமல் தெரியும்; ஆர்டர்களில் விலை வராது.`, `${p} Pcs are in Godown now — they will show without a rate; orders will not pick up a price.`)); heavy = true; }
  } catch { L.push(tr('⚠️ ஸ்டாக்கைச் சரிபார்க்க முடியவில்லை.', '⚠️ Could not check stock.')); heavy = true; }
  return { lines: L, heavy };
}

export async function partyImpact(name: string): Promise<Impact> {
  const L: string[] = []; let heavy = false;
  try {
    const o = (await loadOrders()).filter(x => x.party === name);
    const open = o.filter(x => !['BILLED', 'REJECTED', 'CANCELLED'].includes(x.status));
    const s = (await loadSlipsAll()).filter(x => !x.void && x.party === name);
    if (o.length) L.push(`${o.length} Order உள்ளன${open.length ? tr(`, அவற்றில் ${open.length} இன்னும் முடியவில்லை (${short(open.map(x => x.no))})`, `, of which ${open.length} are still open (${short(open.map(x => x.no))})`) : ''}; அவை பெயருடன் அப்படியே இருக்கும்.`);
    if (s.length) L.push(tr(`${s.length} பேக்கிங் ஸ்லிப் / பில் உள்ளன; அவை பெயருடன் அப்படியே இருக்கும்.`, `${s.length} Packing Slip(s) / Bill(s) exist; they will stay with the name as it is.`));
    heavy = open.length > 0;
  } catch { L.push(tr('⚠️ ஆர்டர்களைச் சரிபார்க்க முடியவில்லை.', '⚠️ Could not check orders.')); heavy = true; }
  if (!L.length) L.push(tr('இந்தப் பார்ட்டிக்கு ஆர்டர் / பில் எதுவும் இல்லை.', 'This party has no orders / bills.'));
  L.push(tr('அவுட்ஸ்டாண்டிங் பட்டியலில் இந்தப் பெயர் இருந்தால் தொடர்ந்து தெரியும்.', 'If this name is in the Outstanding list, it will continue to show.'));
  return { lines: L, heavy };
}

export const costSheetImpact = async (model: string): Promise<Impact> => ({
  lines: [tr(`"${model}" மாடலுக்கு காஸ்ட் ஷீட் இல்லாமல் போனால் ஸ்டாக் மதிப்பில் "காஸ்டிங் இல்லை" என்று குறிக்கப்படும்; டாஷ்போர்டு எச்சரிக்கை வரும்; லாபக் கணக்கு மாறும்.`, `Without a Cost Sheet for model "${model}", stock value will be marked "No costing"; a Dashboard warning will appear; profit figures will change.`)], heavy: true
});
