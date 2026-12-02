import { fetchAll } from './supabase';
import { num, r3, money, baseBatchCode } from './helpers';
import { loadSlipsAll } from './packingSlip';
import { loadOrders } from './orders';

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
        if (stock.length) add(`இந்த Bill-ல் ${stock.length} Fabric வரி(கள்) உள்ளன — மொத்தம் ${r3(sum(stock, 'total_meters'))} M (சுமார் ₹ ${money(value)}); Godown-ல் இப்போது ${r3(avail)} M மீதம்.`, avail > 0);
        const used = await batchesUsingStock(new Set(stock.map((s: any) => String(s.id))));
        if (used.length) add(`இந்த Fabric ${used.length} Cutting Batch-ல் பயன்பட்டுள்ளது (${short(used)}) — அவற்றின் Cost / Profit கணக்கு மாறும்.`, true);
        add('Supplier Account மற்றும் Purchase Reports-ல் இந்த Bill-ன் தொகை குறையும்.');
        break;
      }
      case 'pommys_fabric_stock': {
        add(`${row.item_name || 'Fabric'} ${row.design_no || ''}: மொத்தம் ${r3(num(row.total_meters))} M வாங்கியது, Godown-ல் ${r3(num(row.available_meters))} M மீதம்.`, num(row.available_meters) > 0);
        const used = await batchesUsingStock(new Set([String(row.id)]));
        if (used.length) add(`${used.length} Cutting Batch-ல் இது பயன்பட்டுள்ளது (${short(used)}) — அவற்றின் Fabric Cost கணக்கு மாறும்.`, true);
        add('Fabric Stock மதிப்பு (Net Position / Reports) குறையும்.');
        break;
      }
      case 'pommys_cutting_batches': {
        const base = baseBatchCode(String(row.batch_code || ''));
        const like = (q: any) => q.like('batch_code', `${base}%`);
        const [wip, ready, tr, tl] = await Promise.all([
          fetchAll('pommys_production_wip', 'id,current_status,total_pieces', like),
          fetchAll('pommys_ready_stock', 'id,ready_pieces', like),
          fetchAll('pommys_showroom_transfers', 'id,transferred_pieces', like),
          fetchAll('pommys_tailor_ledger', 'id,pieces,rate_per_pc', like)
        ]);
        if (wip.length) add(`Production-ல் இப்போது ${sum(wip, 'total_pieces')} Pcs உள்ளன (${short(Array.from(new Set(wip.map((w: any) => String(w.current_status)))))}).`, true);
        if (ready.length) add(`Godown-ல் இந்த Batch-ன் ${sum(ready, 'ready_pieces')} Pcs உள்ளன.`, true);
        if (tr.length) add(`இந்த Batch-ல் இருந்து Showroom-க்கு ${tr.length} Transfer / Sale பதிவுகள் உள்ளன.`, true);
        if (tl.length) add(`${tl.length} Tailor பதிவுகள் உள்ளன (சம்பளம் சுமார் ₹ ${money(tl.reduce((a: number, t: any) => a + num(t.pieces) * num(t.rate_per_pc), 0))}).`, true);
        add('Cutting-ல் எடுத்த Fabric Godown-க்குத் திரும்பாது; Batch Profit / Cost கணக்கு மாறும்.');
        break;
      }
      case 'pommys_production_wip': {
        const base = baseBatchCode(String(row.batch_code || ''));
        const tl = await fetchAll('pommys_tailor_ledger', 'id,pieces,rate_per_pc', q => q.like('batch_code', `${base}%`));
        add(`${row.batch_code}: ${num(row.total_pieces)} Pcs "${row.current_status}" நிலையில் உள்ளன — Production எண்ணிக்கையிலிருந்து குறையும்.`, true);
        if (tl.length) add(`இந்த Batch-க்கு ${tl.length} Tailor பதிவுகள் உள்ளன (அவை நீங்காது).`, false);
        break;
      }
      case 'pommys_ready_stock': {
        const code = String(row.batch_code || '');
        add(`${code} (${row.model_name || '-'} ${row.design_no || ''} ${row.color || ''}): Godown-ல் ${num(row.ready_pieces)} Pcs உள்ளன — Godown Stock குறையும்.`, num(row.ready_pieces) > 0);
        const tr = await fetchAll('pommys_showroom_transfers', 'id,transferred_pieces', q => q.eq('batch_code', code));
        if (tr.length) add(`இந்த Batch-ல் இருந்து ${tr.length} Showroom Transfer / Sale பதிவுகள் உள்ளன.`);
        try {
          const slips = (await loadSlipsAll()).filter(s => !s.void && s.lines.some(l => l.batch === code));
          if (slips.length) add(`${slips.length} Packing Slip இந்த Batch-ஐக் குறிப்பிடுகின்றன (${short(slips.map(s => s.no))}).`, true);
          const orders = (await loadOrders()).filter(o => !['BILLED', 'REJECTED', 'CANCELLED'].includes(o.status) && o.lines.some(l => l.batch === code));
          if (orders.length) add(`${orders.length} திறந்த Order இந்த Batch-ஐக் குறிப்பிடுகின்றன (${short(orders.map(o => o.no))}) — அவற்றுக்கு Slip போட முடியாமல் போகலாம்.`, true);
        } catch { /* slips / orders are optional */ }
        break;
      }
      case 'pommys_showroom_transfers': {
        add(`${row.showroom_name || ''} / ${row.model_name || '-'} ${row.design_no || ''}: ${num(row.transferred_pieces)} Pcs பதிவு — Showroom Stock கணக்கு மாறும்.`, true);
        if (row.challan_no) {
          try {
            const s = (await loadSlipsAll()).find(x => !x.void && x.no === String(row.challan_no));
            if (s) add(`Packing Slip ${s.no} (${s.party}) இந்தப் பதிவுடன் இணைந்தது; Slip-ல் இது தொடர்ந்து தெரியும் ஆனால் Showroom Stock-ல் இருக்காது.`, true);
          } catch { /* optional */ }
        }
        break;
      }
      case 'pommys_exceptions_stock':
        add(`${row.stock_type || ''} — ${row.model_or_item || ''}: ${num(row.qty)} ${row.unit || ''} பதிவு நீங்கும்; End-Bit / Damage மொத்தம் குறையும்.`);
        break;
      case 'pommys_store_trims':
        add(`Store Room: ${row.item_name || row.name || 'Trim'} இருப்பு ${num(row.qty)} பதிவு நீங்கும்.`, num(row.qty) > 0);
        break;
      case 'pommys_tailor_ledger': {
        const amt = (row.status === 'Received' ? num(row.pieces) : num(row.pieces)) * num(row.rate_per_pc);
        add(`${row.tailor_name} — ${row.batch_code}: ${num(row.pieces)} Pcs × ₹${num(row.rate_per_pc)} = ₹ ${money(amt)} (${row.status}).`, true);
        add('Tailor சம்பளக் கணக்கு, Batch Profit, Advance கழிவு கணக்கு மாறும்.');
        break;
      }
      case 'pommys_showrooms': {
        const tr = await fetchAll('pommys_showroom_transfers', 'id,transferred_pieces', q => q.eq('showroom_name', String(row.showroom_name || '').trim()));
        if (tr.length) add(`இந்த Showroom-க்கு ${tr.length} Transfer / Sale பதிவுகள் உள்ளன (நிகர ${sum(tr, 'transferred_pieces')} Pcs).`, true);
        else add('இந்த Showroom-க்கு Stock பதிவுகள் எதுவும் இல்லை.');
        break;
      }
      case 'pommys_users':
        add(`${row.full_name || ''} (${row.role || ''}) இனி Login செய்ய முடியாது. இவர் உருவாக்கிய Orders / Audit பதிவுகள் மாறாது.`, true);
        add('Password பாதுகாப்புக்காக Recycle Bin-ல் சேமிக்கப்படாது; மீண்டும் தேவையெனில் புதிய User உருவாக்க வேண்டும்.');
        break;
      default:
        add('இந்தப் பதிவு நீக்கப்படும்.');
    }
  } catch {
    add('⚠️ பாதிப்பைச் சரிபார்க்க முடியவில்லை (Internet / Server). கவனமாகத் தொடரவும்.', true);
  }
  if (L.length === 0) L.push('இதைச் சார்ந்த வேறு பதிவுகள் எதுவும் இல்லை.');
  return { lines: L, heavy };
}

// ---------------------------------------------------------------- masters kept as JSON (no database row)
const bills = (name: string) => fetchAll('pommys_grn_bills', 'id,bill_no,supplier_name', q => q.ilike('supplier_name', name.trim()));

export async function supplierImpact(name: string): Promise<Impact> {
  try {
    const b = await bills(name);
    return { lines: [b.length ? `இந்தப் பெயரில் ${b.length} Purchase Bill உள்ளன (அவை மாறாது; ஆனால் GST / முகவரி இனி தானாக நிரப்பப்படாது).` : 'இந்தப் பெயரில் Purchase Bill எதுவும் இல்லை.'], heavy: b.length > 0 };
  } catch { return { lines: ['⚠️ பாதிப்பைச் சரிபார்க்க முடியவில்லை.'], heavy: true }; }
}

export async function designImpact(model: string, design: string): Promise<Impact> {
  const L: string[] = ['Catalog-ல் இந்த Design-இன் Rate, MRP, Size, Photos நீங்கும்.']; let heavy = false;
  try {
    const rs = await fetchAll('pommys_ready_stock', 'id,ready_pieces', q => q.eq('model_name', model).eq('design_no', design));
    const p = sum(rs, 'ready_pieces');
    if (p > 0) { L.push(`Godown-ல் இப்போது ${p} Pcs உள்ளன — அவை Rate இல்லாமல் தெரியும்; Orders-ல் விலை வராது.`); heavy = true; }
  } catch { L.push('⚠️ Stock சரிபார்க்க முடியவில்லை.'); heavy = true; }
  return { lines: L, heavy };
}

export async function partyImpact(name: string): Promise<Impact> {
  const L: string[] = []; let heavy = false;
  try {
    const o = (await loadOrders()).filter(x => x.party === name);
    const open = o.filter(x => !['BILLED', 'REJECTED', 'CANCELLED'].includes(x.status));
    const s = (await loadSlipsAll()).filter(x => !x.void && x.party === name);
    if (o.length) L.push(`${o.length} Order உள்ளன${open.length ? `, அவற்றில் ${open.length} இன்னும் முடியவில்லை (${short(open.map(x => x.no))})` : ''}; அவை பெயருடன் அப்படியே இருக்கும்.`);
    if (s.length) L.push(`${s.length} Packing Slip / Bill உள்ளன; அவை பெயருடன் அப்படியே இருக்கும்.`);
    heavy = open.length > 0;
  } catch { L.push('⚠️ Orders சரிபார்க்க முடியவில்லை.'); heavy = true; }
  if (!L.length) L.push('இந்தப் Party-க்கு Order / Bill எதுவும் இல்லை.');
  L.push('Outstanding பட்டியலில் இந்தப் பெயர் இருந்தால் தொடர்ந்து தெரியும்.');
  return { lines: L, heavy };
}

export const costSheetImpact = async (model: string): Promise<Impact> => ({
  lines: [`"${model}" Model-க்கு Cost Sheet இல்லாமல் போனால் Stock Value-ல் "Costing இல்லை" என்று குறிக்கப்படும்; Dashboard எச்சரிக்கை வரும்; Profit கணக்கு மாறும்.`], heavy: true
});
