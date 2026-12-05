import { useMemo, useState } from 'react';
import { baseBatchCode, money, num, todayStr, localDate } from '../lib/helpers';
import ShareBar from '../components/ShareBar';
import { StatCard, TableWrap, EmptyRow, styles } from '../components/ui';
import type { Cell } from '../lib/share';
import { tr } from '../lib/i18n';

/**
 * 📈 Growth Analysis – reads the data the app already holds and answers three questions:
 *   1. How do we SELL more?      (fast sellers, stock cover, sizes, showrooms, dead stock)
 *   2. How do we PRODUCE better? (what to cut more / less, fabric yield, stuck WIP, tailor delays)
 *   3. How do we EARN more?      (margin per model, profit contribution, price opportunity)
 * Everything is an estimate from the entered data; it never changes any record.
 */

interface BatchCalc { costPc: number; price: number; margin: number; total: number }
interface Props { data: any; calcBatch: (code: string) => BatchCalc }

const dateOf = (v: any) => String(v || '').slice(0, 10);
const pc = (n: number) => String(Math.round(n));
const key = (m: any, d: any) => `${String(m || '-').trim()}|${String(d || '-').trim()}`;
const sizeOf = (t: any) => { const m = String(t.size_details || '').match(/Size\s+(.+)/i); return m ? m[1].trim() : '-'; };
const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', '4XL', '5XL', '6XL'];
const sizeRank = (s: string) => { const i = SIZE_ORDER.indexOf(s.toUpperCase()); return i < 0 ? 99 : i; };

export default function GrowthAnalysis({ data, calcBatch }: Props) {
  const [days, setDays] = useState('30');
  const [lowMargin, setLowMargin] = useState('25');
  const [stuckDays, setStuckDays] = useState('7');

  const R = useMemo(() => {
    const D = Math.max(7, Math.floor(num(days)) || 30);
    const today = todayStr();
    const ago = (n: number) => { const t = new Date(today + 'T00:00:00'); t.setDate(t.getDate() - n); const p = (x: number) => String(x).padStart(2, '0'); return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`; };
    const from = ago(D - 1), prevFrom = ago(2 * D - 1), prevTo = ago(D);
    const ageOf = (d: string) => (d ? Math.max(0, Math.round((new Date(today + 'T00:00:00').getTime() - new Date(d + 'T00:00:00').getTime()) / 86400000)) : 0);

    const cache = new Map<string, BatchCalc>();
    const calc = (code: string): BatchCalc => { const b = baseBatchCode(code); let v = cache.get(b); if (!v) { try { v = calcBatch(b); } catch { v = { costPc: 0, price: 0, margin: 0, total: 0 }; } cache.set(b, v); } return v; };

    // ---------- sales ----------
    const trf: any[] = data.trf || [];
    const sales = trf.filter(t => String(t.status || '') === 'Showroom Sale').map(t => ({ date: dateOf(t.transfer_date), pcs: Math.abs(num(t.transferred_pieces)), k: key(t.model_name, t.design_no), model: String(t.model_name || '-'), design: String(t.design_no || '-'), shop: String(t.showroom_name || '-'), size: sizeOf(t), batch: String(t.batch_code || '') }));
    const inWin = sales.filter(s => s.date >= from && s.date <= today);
    const inPrev = sales.filter(s => s.date >= prevFrom && s.date <= prevTo);
    const soldNow = inWin.reduce((a, s) => a + s.pcs, 0);
    const soldPrev = inPrev.reduce((a, s) => a + s.pcs, 0);

    // weekly trend (last 8 weeks)
    const weeks: { label: string; pcs: number }[] = [];
    for (let w = 7; w >= 0; w--) {
      const a = ago(w * 7 + 6), b = ago(w * 7);
      weeks.push({ label: a.slice(5) + ' → ' + b.slice(5), pcs: sales.filter(s => s.date >= a && s.date <= b).reduce((x, s) => x + s.pcs, 0) });
    }

    // ---------- per model|design ----------
    interface Item { k: string; model: string; design: string; sold: number; soldPrev: number; godown: number; shop: number; last: string; costs: number[]; prices: number[]; batches: Set<string> }
    const items = new Map<string, Item>();
    const itemOf = (model: any, design: any): Item => {
      const k = key(model, design); let it = items.get(k);
      if (!it) { it = { k, model: String(model || '-'), design: String(design || '-'), sold: 0, soldPrev: 0, godown: 0, shop: 0, last: '', costs: [], prices: [], batches: new Set() }; items.set(k, it); }
      return it;
    };
    inWin.forEach(s => { const it = itemOf(s.model, s.design); it.sold += s.pcs; });
    inPrev.forEach(s => { const it = itemOf(s.model, s.design); it.soldPrev += s.pcs; });
    sales.forEach(s => { const it = itemOf(s.model, s.design); if (s.date > it.last) it.last = s.date; if (s.batch) it.batches.add(baseBatchCode(s.batch)); });
    (data.ready || []).forEach((r: any) => { const q = num(r.ready_pieces); if (q > 0) { const it = itemOf(r.model_name, r.design_no); it.godown += q; if (r.batch_code) it.batches.add(baseBatchCode(r.batch_code)); } });
    const shopNet = new Map<string, number>();
    trf.forEach((t: any) => { const k = key(t.model_name, t.design_no); shopNet.set(k, (shopNet.get(k) || 0) + num(t.transferred_pieces)); if (t.batch_code) itemOf(t.model_name, t.design_no).batches.add(baseBatchCode(t.batch_code)); });
    items.forEach(it => { it.shop = Math.max(0, shopNet.get(it.k) || 0); it.batches.forEach(b => { const c = calc(b); if (c.price > 0 && c.total > 0) { it.prices.push(c.price); it.costs.push(c.costPc); } }); });
    const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
    const list = Array.from(items.values()).map(it => {
      const stock = it.godown + it.shop; const perDay = it.sold / D;
      const cover = perDay > 0 ? stock / perDay : Infinity;
      const price = avg(it.prices), cost = avg(it.costs);
      return { ...it, stock, perDay, cover, price, cost, margin: price > 0 ? price - cost : 0, marginPct: price > 0 ? ((price - cost) / price) * 100 : 0 };
    });
    const top = list.filter(x => x.sold > 0).sort((a, b) => b.sold - a.sold);
    const makeMore = top.filter(x => x.cover < 20).slice(0, 8);
    // no sale record at all (sales are made in Busy, not entered here) → every item would look "dead"; say nothing instead of something false
    const noSales = sales.length === 0;
    const dead = noSales ? [] : list.filter(x => x.stock > 0 && (!x.last || x.last < ago(60))).sort((a, b) => b.stock - a.stock);
    const deadPcs = dead.reduce((a, x) => a + x.stock, 0);
    const deadValue = dead.reduce((a, x) => a + x.stock * x.cost, 0);

    // sizes (showroom based)
    const sizeSold = new Map<string, number>(); const sizeStock = new Map<string, number>();
    inWin.forEach(s => { if (s.size !== '-') sizeSold.set(s.size, (sizeSold.get(s.size) || 0) + s.pcs); });
    trf.forEach((t: any) => { const s = sizeOf(t); if (s !== '-') sizeStock.set(s, (sizeStock.get(s) || 0) + num(t.transferred_pieces)); });
    const sizeKeys = Array.from(new Set([...sizeSold.keys(), ...sizeStock.keys()])).sort((a, b) => sizeRank(a) - sizeRank(b) || a.localeCompare(b));
    const totSS = Array.from(sizeSold.values()).reduce((a, b) => a + b, 0);
    const totST = sizeKeys.reduce((a, s) => a + Math.max(0, sizeStock.get(s) || 0), 0);
    const sizeRows = sizeKeys.map(s => {
      const sold = sizeSold.get(s) || 0, stock = Math.max(0, sizeStock.get(s) || 0);
      const sp = totSS ? (sold / totSS) * 100 : 0, tp = totST ? (stock / totST) * 100 : 0;
      return { s, sold, stock, sp, tp, gap: tp - sp };
    });

    // showrooms
    const shopMap = new Map<string, { now: number; prev: number }>();
    inWin.forEach(s => { const c = shopMap.get(s.shop) || { now: 0, prev: 0 }; c.now += s.pcs; shopMap.set(s.shop, c); });
    inPrev.forEach(s => { const c = shopMap.get(s.shop) || { now: 0, prev: 0 }; c.prev += s.pcs; shopMap.set(s.shop, c); });
    const shops = Array.from(shopMap.entries()).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.now - a.now);
    const shopAvg = shops.length ? soldNow / shops.length : 0;

    // ---------- production ----------
    const cut: any[] = data.cut || [];
    const cutWin = cut.filter(c => { const d = localDate(c.created_at); return d >= from && d <= today; });
    const cutPrev = cut.filter(c => { const d = localDate(c.created_at); return d >= prevFrom && d <= prevTo; });
    const cutNow = cutWin.reduce((a, c) => a + num(c.total_pieces), 0);
    const cutBefore = cutPrev.reduce((a, c) => a + num(c.total_pieces), 0);
    const wipRows = (data.wip || []).filter((w: any) => w.current_status !== 'Ready Stock');
    const wipPcs = wipRows.reduce((a: number, w: any) => a + num(w.total_pieces), 0);

    // model level plan
    const modelMap = new Map<string, { model: string; cut: number; sold: number; stock: number; wip: number }>();
    const mOf = (m: any) => { const k = String(m || '-').trim().replace(/\s*-\s*[A-Z0-9 ]*\sSIZE$/i, '').trim() || '-'; let v = modelMap.get(k); if (!v) { v = { model: k, cut: 0, sold: 0, stock: 0, wip: 0 }; modelMap.set(k, v); } return v; };
    cutWin.forEach(c => { mOf(c.product_model).cut += num(c.total_pieces); });
    list.forEach(x => { const m = mOf(x.model); m.sold += x.sold; m.stock += x.stock; });
    wipRows.forEach((w: any) => { mOf(w.model_name).wip += num(w.total_pieces); });
    const plan = Array.from(modelMap.values()).filter(m => m.cut + m.sold + m.stock + m.wip > 0).map(m => {
      const perDay = m.sold / D; const supply = m.stock + m.wip; const cover = perDay > 0 ? supply / perDay : Infinity;
      const need30 = Math.max(0, Math.ceil(perDay * 30 - supply));
      return { ...m, perDay, cover, need30 };
    }).sort((a, b) => b.sold - a.sold);

    // fabric yield per model (all cuts)
    const yMap = new Map<string, { model: string; meters: number; pcs: number; end: number; batches: number }>();
    cut.forEach(c => {
      const fabs: any[] = Array.isArray(c.selected_fabrics_json) ? c.selected_fabrics_json : [];
      const meters = fabs.reduce((a, f) => a + num(f.issueMeters), 0); const pcs = num(c.total_pieces);
      if (meters <= 0 || pcs <= 0) return;
      const k = String(c.product_model || '-').trim(); const v = yMap.get(k) || { model: k, meters: 0, pcs: 0, end: 0, batches: 0 };
      v.meters += meters; v.pcs += pcs; v.end += num(c.end_bit_meters); v.batches += 1; yMap.set(k, v);
    });
    const yields = Array.from(yMap.values()).filter(v => v.meters >= 50).map(v => ({ ...v, y100: (v.pcs / v.meters) * 100, endPct: (v.end / v.meters) * 100 })).sort((a, b) => b.y100 - a.y100);
    const bestY = yields.length ? yields[0].y100 : 0;

    // stuck production
    const sd = Math.max(1, Math.floor(num(stuckDays)) || 7);
    const stages = new Map<string, { stage: string; pcs: number; n: number; ageSum: number; maxAge: number; stuck: number }>();
    wipRows.forEach((w: any) => {
      const st = String(w.current_status || '-'); const age = ageOf(localDate(w.created_at));
      const v = stages.get(st) || { stage: st, pcs: 0, n: 0, ageSum: 0, maxAge: 0, stuck: 0 };
      // opening-balance records (OPN-…) carry the import date, not a real start date → counted in pieces, never as "stuck"
      if (String(w.batch_code || '').startsWith('OPN-')) { v.pcs += num(w.total_pieces); stages.set(st, v); return; }
      v.pcs += num(w.total_pieces); v.n += 1; v.ageSum += age; v.maxAge = Math.max(v.maxAge, age); if (age > sd) v.stuck += num(w.total_pieces); stages.set(st, v);
    });
    const stageRows = Array.from(stages.values()).sort((a, b) => b.pcs - a.pcs);
    const stuckPcs = stageRows.reduce((a, s) => a + s.stuck, 0);

    // tailor pending
    const tMap = new Map<string, { name: string; pcs: number; oldest: number; stuck: number }>();
    (data.tailor || []).filter((t: any) => t.status === 'Issued').forEach((t: any) => {
      const name = String(t.tailor_name || '-'); const age = ageOf(localDate(t.created_at));
      const v = tMap.get(name) || { name, pcs: 0, oldest: 0, stuck: 0 };
      v.pcs += num(t.pieces); v.oldest = Math.max(v.oldest, age); if (age > sd) v.stuck += num(t.pieces); tMap.set(name, v);
    });
    const tailors = Array.from(tMap.values()).sort((a, b) => b.oldest - a.oldest);
    const lateTailors = tailors.filter(t => t.stuck > 0);

    // ---------- profit ----------
    const pm = new Map<string, { model: string; pcs: number; cost: number; price: number; priced: number }>();
    cut.forEach(c => {
      const b = calc(String(c.batch_code)); if (b.total <= 0) return;
      const k = String(c.product_model || '-').trim(); const v = pm.get(k) || { model: k, pcs: 0, cost: 0, price: 0, priced: 0 };
      v.pcs += b.total; v.cost += b.costPc * b.total; if (b.price > 0) { v.price += b.price * b.total; v.priced += b.total; } pm.set(k, v);
    });
    const margins = Array.from(pm.values()).filter(v => v.priced > 0).map(v => {
      const cost = v.cost / v.pcs, price = v.price / v.priced; return { model: v.model, pcs: v.pcs, cost, price, margin: price - cost, pct: ((price - cost) / price) * 100 };
    }).sort((a, b) => a.pct - b.pct);
    const lm = Math.max(1, num(lowMargin) || 25);
    const lowList = margins.filter(m => m.pct < lm);
    const contrib = list.filter(x => x.sold > 0 && x.price > 0).map(x => ({ ...x, profit: x.sold * x.margin })).sort((a, b) => b.profit - a.profit);
    const estProfit = contrib.reduce((a, x) => a + x.profit, 0);
    const coveredPcs = contrib.reduce((a, x) => a + x.sold, 0);
    const avgPct = margins.length ? margins.reduce((a, m) => a + m.pct, 0) / margins.length : 0;
    const raise = top.filter(x => x.price > 0 && x.marginPct < avgPct).slice(0, 6);
    const raiseGain = raise.reduce((a, x) => a + x.sold * 10, 0);

    // ---------- action plan ----------
    const names = (a: { model: string; design?: string }[], n = 4) => a.slice(0, n).map(x => `${x.model}${x.design && x.design !== '-' ? ' ' + x.design : ''}`).join(', ');
    const plan2: { area: string; text: string }[] = [];
    if (soldPrev > 0 || soldNow > 0) {
      const ch = soldPrev > 0 ? ((soldNow - soldPrev) / soldPrev) * 100 : 0;
      plan2.push({ area: tr('விற்பனை', 'Sales'), text: tr(`கடந்த ${D} நாள் விற்பனை ${pc(soldNow)} பீஸ் (முந்தைய ${D} நாளை விட ${soldPrev > 0 ? (ch >= 0 ? '+' : '') + ch.toFixed(0) + '%' : 'ஒப்பிட முடியவில்லை'}).`, `Sales in the last ${D} days: ${pc(soldNow)} pcs (${soldPrev > 0 ? (ch >= 0 ? '+' : '') + ch.toFixed(0) + '% vs the previous ' + D + ' days' : 'no earlier period to compare'}).`) });
    }
    if (makeMore.length) plan2.push({ area: tr('விற்பனை', 'Sales'), text: tr(`🔥 நன்றாக விற்கும், ஸ்டாக் 20 நாளுக்குள் தீரும்: ${names(makeMore)} — இவற்றை உடனே அதிகம் வெட்டுங்கள்.`, `🔥 Selling well and stock lasts under 20 days: ${names(makeMore)} — cut more of these now.`) });
    if (noSales) plan2.push({ area: tr('விற்பனை', 'Sales'), text: tr('ℹ️ ERP-ல் விற்பனைப் பதிவு எதுவும் இல்லை (விற்பனை Busy-யில் நடக்கிறது). அதனால் விற்பனை, முடங்கிய ஸ்டாக், ஷோரூம், லாப அட்டவணைகள் காலியாகத் தெரியும் — Busy விற்பனை அறிக்கையை ஏற்றினால் இவை இயங்கும்.', 'ℹ️ No sales are recorded in the ERP (sales happen in Busy), so the sales, dead-stock, showroom and profit tables stay empty until a Busy sales report is imported.') });
    if (dead.length) plan2.push({ area: tr('விற்பனை', 'Sales'), text: tr(`🐌 60 நாளாக விற்காத ஸ்டாக் ${pc(deadPcs)} பீஸ் (காஸ்ட் ≈ ₹${money(deadValue)}) முடங்கியுள்ளது — தள்ளுபடி / வேறு கடைக்கு மாற்றம் / காம்போ செய்யுங்கள்.`, `🐌 ${pc(deadPcs)} pcs (cost ≈ ₹${money(deadValue)}) have not sold for 60 days — discount, move to a better shop, or bundle.`) });
    const lowSize = sizeRows.filter(s => s.sp >= 8 && s.gap < -8);
    const overSize = sizeRows.filter(s => s.tp >= 8 && s.gap > 8);
    if (lowSize.length) plan2.push({ area: tr('விற்பனை', 'Sales'), text: tr(`📏 சைஸ் ${lowSize.map(s => s.s).join(', ')} விற்பனை அதிகம், ஷோரூம் ஸ்டாக் குறைவு — இந்த சைஸ்களை அதிகம் அனுப்பவும் / வெட்டவும்.`, `📏 Sizes ${lowSize.map(s => s.s).join(', ')} sell more than the stock held — send / cut more of these.`) });
    if (overSize.length) plan2.push({ area: tr('விற்பனை', 'Sales'), text: tr(`📏 சைஸ் ${overSize.map(s => s.s).join(', ')} தேவைக்கு மேல் குவிந்துள்ளது — புதிதாக வெட்டுவதைக் குறையுங்கள்.`, `📏 Sizes ${overSize.map(s => s.s).join(', ')} are piling up beyond demand — cut fewer of these.`) });
    const weak = shops.filter(s => shopAvg > 0 && s.now < shopAvg * 0.5);
    if (weak.length) plan2.push({ area: tr('விற்பனை', 'Sales'), text: tr(`🏬 சராசரியில் பாதிக்கும் குறைவாக விற்கும் கடைகள்: ${weak.slice(0, 4).map(s => s.name).join(', ')} — அங்கே விற்கும் மாடல்களை மாற்றிப் பாருங்கள்.`, `🏬 Shops selling under half of the average: ${weak.slice(0, 4).map(s => s.name).join(', ')} — rotate in the fast-selling models.`) });
    const over = plan.filter(p => p.cover > 120 && p.sold > 0 && p.cut > 0);
    if (over.length) plan2.push({ area: tr('புரொடக்ஷன்', 'Production'), text: tr(`⏸️ ஸ்டாக் 120 நாளுக்கு மேல் உள்ள மாடல்கள் (இன்னும் வெட்டப்படுகின்றன): ${over.slice(0, 4).map(p => p.model).join(', ')} — வெட்டுவதை நிறுத்தவும்.`, `⏸️ Models with over 120 days of stock still being cut: ${over.slice(0, 4).map(p => p.model).join(', ')} — pause cutting.`) });
    const need = plan.filter(p => p.need30 > 0).slice(0, 4);
    if (need.length) plan2.push({ area: tr('புரொடக்ஷன்', 'Production'), text: tr(`🧵 அடுத்த 30 நாள் தேவைக்கு: ${need.map(p => `${p.model} +${p.need30}`).join(', ')} பீஸ் வெட்ட வேண்டும்.`, `🧵 To cover the next 30 days cut about: ${need.map(p => `${p.model} +${p.need30}`).join(', ')} pcs.`) });
    if (yields.length > 1) { const w = yields[yields.length - 1]; plan2.push({ area: tr('புரொடக்ஷன்', 'Production'), text: tr(`✂️ துணிப் பயன்பாடு: "${w.model}" 100 மீட்டருக்கு ${w.y100.toFixed(0)} பீஸ் மட்டுமே (சிறந்தது "${yields[0].model}" ${bestY.toFixed(0)}). மார்க்கர் / அளவை சீராக்குங்கள்.`, `✂️ Fabric yield: "${w.model}" gives only ${w.y100.toFixed(0)} pcs per 100 m (best: "${yields[0].model}" ${bestY.toFixed(0)}). Tighten the marker / measurements.`) }); }
    if (stuckPcs > 0) plan2.push({ area: tr('புரொடக்ஷன்', 'Production'), text: tr(`⏱️ ${sd} நாளுக்கு மேல் தேங்கிய புரொடக்ஷன் ${pc(stuckPcs)} பீஸ் — அதை முதலில் முடியுங்கள்.`, `⏱️ ${pc(stuckPcs)} pcs have been stuck in production for over ${sd} days — clear these first.`) });
    if (lateTailors.length) plan2.push({ area: tr('புரொடக்ஷன்', 'Production'), text: tr(`🧑‍🏭 ${sd} நாளுக்கு மேல் திரும்பாத வேலை: ${lateTailors.slice(0, 4).map(t => `${t.name} (${pc(t.stuck)})`).join(', ')}.`, `🧑‍🏭 Work out with tailors for over ${sd} days: ${lateTailors.slice(0, 4).map(t => `${t.name} (${pc(t.stuck)})`).join(', ')}.`) });
    if (lowList.length) plan2.push({ area: tr('லாபம்', 'Profit'), text: tr(`💰 லாபம் ${lm}%-க்கும் குறைவு: ${lowList.slice(0, 4).map(m => `${m.model} (${m.pct.toFixed(0)}%)`).join(', ')} — விலை உயர்த்துங்கள் அல்லது செலவைக் குறையுங்கள்.`, `💰 Margin below ${lm}%: ${lowList.slice(0, 4).map(m => `${m.model} (${m.pct.toFixed(0)}%)`).join(', ')} — raise the price or cut cost.`) });
    if (raise.length) plan2.push({ area: tr('லாபம்', 'Profit'), text: tr(`💡 அதிகம் விற்கும் ஆனால் சராசரிக்குக் குறைந்த லாபம்: ${names(raise)} — பீஸுக்கு ₹10 உயர்த்தினால் இதே விற்பனையில் ${D} நாளுக்கு சுமார் ₹${money(raiseGain)} கூடுதல்.`, `💡 Fast sellers with below-average margin: ${names(raise)} — ₹10 more per piece adds about ₹${money(raiseGain)} per ${D} days at the same sales.`) });
    if (estProfit > 0) plan2.push({ area: tr('லாபம்', 'Profit'), text: tr(`📊 கடந்த ${D} நாள் மதிப்பிட்ட லாபம் ≈ ₹${money(estProfit)} (${pc(coveredPcs)} / ${pc(soldNow)} பீஸுக்கு விலை & காஸ்ட் தெரியும்).`, `📊 Estimated profit in the last ${D} days ≈ ₹${money(estProfit)} (price & cost known for ${pc(coveredPcs)} of ${pc(soldNow)} pcs sold).`) });

    return { noSales, D, from, soldNow, soldPrev, weeks, top, makeMore, dead, deadPcs, deadValue, sizeRows, shops, shopAvg, cutNow, cutBefore, wipPcs, plan, yields, bestY, stageRows, stuckPcs, sd, tailors, margins, lowList, lm, contrib, estProfit, coveredPcs, avgPct, raise, plan2, list };
  }, [data, calcBatch, days, lowMargin, stuckDays]);

  const chg = (a: number, b: number) => (b > 0 ? `${a >= b ? '▲' : '▼'} ${Math.abs(((a - b) / b) * 100).toFixed(0)}%` : tr('ஒப்பீடு இல்லை', 'no earlier data'));
  const th = (h: string, i: number) => <th key={i} style={styles.thSub}>{h}</th>;
  const head = (c: string) => ({ background: c, color: 'white' });
  const secTitle = (txt: string, color: string) => <h4 style={{ margin: '22px 0 8px', color, borderBottom: `2px solid ${color}`, paddingBottom: 4 }}>{txt}</h4>;
  const cov = (c: number) => (Number.isFinite(c) ? `${Math.round(c)} ${tr('நாள்', 'd')}` : '—');
  const covColor = (c: number) => (c < 20 ? '#b91c1c' : c > 120 ? '#b45309' : '#166534');
  const maxWeek = Math.max(1, ...R.weeks.map(w => w.pcs));

  const doc = {
    title: tr('வளர்ச்சிப் பகுப்பாய்வு — விற்பனை / புரொடக்ஷன் / லாபம்', 'Growth Analysis — Sales / Production / Profit'),
    subtitle: `${R.from} → ${todayStr()} (${R.D} ${tr('நாள்', 'days')})`,
    headers: [tr('பிரிவு', 'Area'), tr('பரிந்துரை', 'Recommendation')],
    rows: R.plan2.map(p => [p.area, p.text]) as Cell[][],
    footer: [tr('மதிப்பீடு: உள்ளிட்ட தரவிலிருந்து கணக்கிடப்பட்டது.', 'Estimates calculated from the entered data.')]
  };

  return (
    <div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
        <div><label style={styles.label}>{tr('ஆய்வு காலம் (நாள்)', 'Period (days)')}</label>
          <select aria-label={tr('ஆய்வு காலம்', 'Analysis period')} value={days} onChange={e => setDays(e.target.value)} style={{ ...styles.input, width: 120 }}>{['15', '30', '60', '90'].map(d => <option key={d} value={d}>{d}</option>)}</select></div>
        <div><label style={styles.label}>{tr('குறைந்த லாப % எல்லை', 'Low-margin limit %')}</label>
          <input aria-label={tr('குறைந்த லாப எல்லை', 'Low margin limit')} type="number" min="1" value={lowMargin} onChange={e => setLowMargin(e.target.value)} style={{ ...styles.input, width: 110 }} /></div>
        <div><label style={styles.label}>{tr('தேங்கிய நாள் எல்லை', 'Stuck after (days)')}</label>
          <input aria-label={tr('தேங்கிய நாள் எல்லை', 'Stuck days limit')} type="number" min="1" value={stuckDays} onChange={e => setStuckDays(e.target.value)} style={{ ...styles.input, width: 110 }} /></div>
        <div style={{ marginLeft: 'auto' }}><ShareBar doc={doc} /></div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginBottom: 14 }}>
        <StatCard label={tr(`விற்பனை (${R.D} நாள்)`, `Sales (${R.D} days)`)} value={`${pc(R.soldNow)} ${tr('பீஸ்', 'pcs')}`} color="#2563eb" sub={chg(R.soldNow, R.soldPrev)} />
        <StatCard label={tr(`கட்டிங் (${R.D} நாள்)`, `Cutting (${R.D} days)`)} value={`${pc(R.cutNow)} ${tr('பீஸ்', 'pcs')}`} color="#7c3aed" sub={chg(R.cutNow, R.cutBefore)} />
        <StatCard label={tr('மதிப்பிட்ட லாபம்', 'Estimated profit')} value={`₹ ${money(R.estProfit)}`} color="#059669" sub={tr(`சராசரி லாபம் ${R.avgPct.toFixed(0)}%`, `average margin ${R.avgPct.toFixed(0)}%`)} />
        <StatCard label={tr('முடங்கிய ஸ்டாக் (60 நாள்)', 'Dead stock (60 days)')} value={R.noSales ? '—' : `${pc(R.deadPcs)} ${tr('பீஸ்', 'pcs')}`} color="#dc2626" sub={R.noSales ? tr('விற்பனைத் தரவு இல்லை', 'no sales data') : `₹ ${money(R.deadValue)}`} />
        <StatCard label={tr('புரொடக்ஷனில் உள்ளவை', 'In production')} value={`${pc(R.wipPcs)} ${tr('பீஸ்', 'pcs')}`} color="#d97706" sub={tr(`${pc(R.stuckPcs)} தேங்கியவை`, `${pc(R.stuckPcs)} stuck`)} />
      </div>

      {secTitle(tr('✅ செய்ய வேண்டியவை (தானாகக் கணக்கிடப்பட்டவை)', '✅ What to do (auto-generated)'), '#0f172a')}
      {R.plan2.length === 0 ? <div style={{ color: '#64748b', fontSize: 13 }}>{tr('பரிந்துரைக்கத் தேவையான தரவு இன்னும் இல்லை (விற்பனை / கட்டிங் பதிவுகள் வேண்டும்).', 'Not enough data yet to recommend anything (sales / cutting records are needed).')}</div> :
        <div style={{ display: 'grid', gap: 6 }}>{R.plan2.map((p, i) => (
          <div key={i} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderLeft: `4px solid ${p.area === tr('லாபம்', 'Profit') ? '#059669' : p.area === tr('புரொடக்ஷன்', 'Production') ? '#7c3aed' : '#2563eb'}`, borderRadius: 8, padding: '8px 10px', fontSize: 13 }}><b>{p.area}</b> — {p.text}</div>
        ))}</div>}

      {secTitle(tr('📈 1. விற்பனையை அதிகரிக்க', '📈 1. Grow SALES'), '#2563eb')}
      <div style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>{tr('வாரம் வாரியான விற்பனை (கடைசி 8 வாரம்)', 'Weekly sales (last 8 weeks)')}</div>
      <div style={{ display: 'grid', gap: 3, marginBottom: 12 }}>{R.weeks.map(w => (
        <div key={w.label} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
          <div style={{ width: 110, color: '#475569' }}>{w.label}</div>
          <div style={{ flex: 1, background: '#e2e8f0', borderRadius: 6, height: 12, overflow: 'hidden' }}><div style={{ width: `${(w.pcs / maxWeek) * 100}%`, background: '#2563eb', height: '100%' }} /></div>
          <div style={{ width: 52, textAlign: 'right', fontWeight: 700 }}>{pc(w.pcs)}</div>
        </div>))}</div>

      <div style={{ fontWeight: 700, margin: '10px 0 6px' }}>{tr('🏆 அதிகம் விற்பவை — ஸ்டாக் எத்தனை நாளுக்கு போதும்', '🏆 Top sellers — how many days the stock lasts')}</div>
      <TableWrap minWidth={720}>
        <thead><tr style={head('#1e40af')}>{[tr('மாடல்', 'Model'), tr('டிசைன்', 'Design'), tr('விற்றது', 'Sold'), tr('நாளுக்கு', 'Per day'), tr('ஸ்டாக்', 'Stock'), tr('போதும்', 'Cover'), tr('லாபம் / பீஸ்', 'Margin / pc'), tr('செய்ய வேண்டியது', 'Action')].map(th)}</tr></thead>
        <tbody>{R.top.length === 0 ? <EmptyRow cols={8} text={tr('இந்தக் காலத்தில் விற்பனை பதிவு இல்லை.', 'No sales recorded in this period.')} /> : R.top.slice(0, 12).map(x => (
          <tr key={x.k} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{x.model}</td><td style={styles.td}>{x.design}</td><td style={styles.td}>{pc(x.sold)}</td><td style={styles.td}>{x.perDay.toFixed(1)}</td><td style={styles.td}>{pc(x.stock)}</td>
            <td style={{ ...styles.td, color: covColor(x.cover), fontWeight: 'bold' }}>{cov(x.cover)}</td><td style={styles.td}>{x.price > 0 ? `₹ ${money(x.margin)}` : '-'}</td>
            <td style={styles.td}>{x.cover < 20 ? tr('🔥 அதிகம் வெட்டு', '🔥 Cut more') : x.cover > 120 ? tr('⏸️ நிறுத்து', '⏸️ Pause') : tr('✅ சரி', '✅ OK')}</td></tr>))}</tbody>
      </TableWrap>

      <div style={{ fontWeight: 700, margin: '14px 0 6px' }}>{tr('🐌 60 நாளாக விற்காதவை (முடங்கிய ஸ்டாக்)', '🐌 Not sold for 60 days (dead stock)')}</div>
      <TableWrap minWidth={560}>
        <thead><tr style={head('#991b1b')}>{[tr('மாடல்', 'Model'), tr('டிசைன்', 'Design'), tr('ஸ்டாக்', 'Stock'), tr('கடைசி விற்பனை', 'Last sale'), tr('காஸ்ட் மதிப்பு ₹', 'Cost value ₹')].map(th)}</tr></thead>
        <tbody>{R.dead.length === 0 ? <EmptyRow cols={5} text={R.noSales ? tr('விற்பனைத் தரவு இல்லாததால் கணக்கிட முடியாது.', 'Cannot be worked out without sales data.') : tr('முடங்கிய ஸ்டாக் இல்லை 👍', 'No dead stock 👍')} /> : R.dead.slice(0, 12).map(x => (
          <tr key={x.k} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{x.model}</td><td style={styles.td}>{x.design}</td><td style={styles.td}>{pc(x.stock)}</td><td style={styles.td}>{x.last || tr('விற்றதே இல்லை', 'never')}</td><td style={styles.td}>{x.cost > 0 ? money(x.stock * x.cost) : '-'}</td></tr>))}</tbody>
      </TableWrap>

      <div style={{ fontWeight: 700, margin: '14px 0 6px' }}>{tr('📏 சைஸ் வாரி: விற்பனை vs ஷோரூம் ஸ்டாக்', '📏 Size-wise: sales vs showroom stock')}</div>
      <TableWrap minWidth={560}>
        <thead><tr style={head('#334155')}>{[tr('சைஸ்', 'Size'), tr('விற்றது', 'Sold'), tr('விற்பனை %', 'Sales %'), tr('ஸ்டாக்', 'Stock'), tr('ஸ்டாக் %', 'Stock %'), tr('நிலை', 'Status')].map(th)}</tr></thead>
        <tbody>{R.sizeRows.length === 0 ? <EmptyRow cols={6} text={tr('சைஸ் தரவு இல்லை.', 'No size data.')} /> : R.sizeRows.map(s => (
          <tr key={s.s} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{s.s}</td><td style={styles.td}>{pc(s.sold)}</td><td style={styles.td}>{s.sp.toFixed(0)}%</td><td style={styles.td}>{pc(s.stock)}</td><td style={styles.td}>{s.tp.toFixed(0)}%</td>
            <td style={styles.td}>{s.sp >= 8 && s.gap < -8 ? tr('⬆️ அதிகம் தேவை', '⬆️ need more') : s.tp >= 8 && s.gap > 8 ? tr('⬇️ தேவைக்கு மேல்', '⬇️ too much') : '✅'}</td></tr>))}</tbody>
      </TableWrap>

      <div style={{ fontWeight: 700, margin: '14px 0 6px' }}>{tr('🏬 ஷோரூம் வாரி விற்பனை', '🏬 Showroom-wise sales')}</div>
      <TableWrap minWidth={480}>
        <thead><tr style={head('#334155')}>{[tr('ஷோரூம்', 'Showroom'), tr('இந்தக் காலம்', 'This period'), tr('முந்தைய காலம்', 'Previous'), tr('மாற்றம்', 'Change'), tr('பங்கு %', 'Share %')].map(th)}</tr></thead>
        <tbody>{R.shops.length === 0 ? <EmptyRow cols={5} text={tr('ஷோரூம் விற்பனை இல்லை.', 'No showroom sales.')} /> : R.shops.map(s => (
          <tr key={s.name} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{s.name}</td><td style={styles.td}>{pc(s.now)}</td><td style={styles.td}>{pc(s.prev)}</td><td style={styles.td}>{chg(s.now, s.prev)}</td><td style={styles.td}>{R.soldNow ? ((s.now / R.soldNow) * 100).toFixed(0) : 0}%</td></tr>))}</tbody>
      </TableWrap>

      {secTitle(tr('🏭 2. புரொடக்ஷனை மேம்படுத்த', '🏭 2. Improve PRODUCTION'), '#7c3aed')}
      <div style={{ fontWeight: 700, margin: '4px 0 6px' }}>{tr('🧵 மாடல் வாரி: எவ்வளவு வெட்ட வேண்டும்', '🧵 Model-wise: how much to cut')}</div>
      <TableWrap minWidth={700}>
        <thead><tr style={head('#6d28d9')}>{[tr('மாடல்', 'Model'), tr('வெட்டியது', 'Cut'), tr('விற்றது', 'Sold'), tr('ஸ்டாக் + புரொடக்ஷன்', 'Stock + WIP'), tr('போதும்', 'Cover'), tr('அடுத்த 30 நாள் வெட்ட', 'Cut for next 30 days')].map(th)}</tr></thead>
        <tbody>{R.plan.length === 0 ? <EmptyRow cols={6} text={tr('தரவு இல்லை.', 'No data.')} /> : R.plan.slice(0, 15).map(p => (
          <tr key={p.model} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{p.model}</td><td style={styles.td}>{pc(p.cut)}</td><td style={styles.td}>{pc(p.sold)}</td><td style={styles.td}>{pc(p.stock + p.wip)}</td><td style={{ ...styles.td, color: covColor(p.cover), fontWeight: 'bold' }}>{cov(p.cover)}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{p.need30 > 0 ? `+${p.need30}` : '0'}</td></tr>))}</tbody>
      </TableWrap>

      <div style={{ fontWeight: 700, margin: '14px 0 6px' }}>{tr('✂️ துணிப் பயன்பாடு: 100 மீட்டருக்கு எத்தனை பீஸ்', '✂️ Fabric yield: pieces per 100 m')}</div>
      <TableWrap minWidth={560}>
        <thead><tr style={head('#6d28d9')}>{[tr('மாடல்', 'Model'), tr('துணி மீ', 'Fabric M'), tr('பீஸ்', 'Pcs'), tr('பீஸ் / 100 மீ', 'Pcs / 100 m'), tr('எண்ட் பிட் %', 'End bit %'), tr('சிறந்ததுடன் வேறுபாடு', 'Gap vs best')].map(th)}</tr></thead>
        <tbody>{R.yields.length === 0 ? <EmptyRow cols={6} text={tr('துணி / பீஸ் தரவு போதாது.', 'Not enough fabric / piece data.')} /> : R.yields.map(y => (
          <tr key={y.model} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{y.model}</td><td style={styles.td}>{y.meters.toFixed(0)}</td><td style={styles.td}>{pc(y.pcs)}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>{y.y100.toFixed(1)}</td><td style={styles.td}>{y.endPct.toFixed(1)}%</td><td style={styles.td}>{y.y100 >= R.bestY - 0.01 ? '🏅' : `−${(R.bestY - y.y100).toFixed(1)}`}</td></tr>))}</tbody>
      </TableWrap>
      <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>{tr('குறிப்பு: வெவ்வேறு மாடல்களின் அளவு வேறுபடும், எனவே இது ஒரு குறிப்பு மட்டுமே; ஒரே மாடலின் பேட்ச்களை ஒப்பிடுவது மிகத் துல்லியம்.', 'Note: models differ in size, so this is a guide only; comparing batches of the same model is the most accurate.')}</div>

      <div style={{ fontWeight: 700, margin: '14px 0 6px' }}>{tr(`⏱️ புரொடக்ஷன் நிலை வாரி (${R.sd} நாளுக்கு மேல் = தேக்கம்)`, `⏱️ By production stage (over ${R.sd} days = stuck)`)}</div>
      <TableWrap minWidth={520}>
        <thead><tr style={head('#6d28d9')}>{[tr('ஸ்டேஜ்', 'Stage'), tr('பீஸ்', 'Pcs'), tr('சராசரி நாள்', 'Avg days'), tr('அதிகபட்ச நாள்', 'Max days'), tr('தேங்கிய பீஸ்', 'Stuck pcs')].map(th)}</tr></thead>
        <tbody>{R.stageRows.length === 0 ? <EmptyRow cols={5} text={tr('புரொடக்ஷனில் எதுவும் இல்லை.', 'Nothing in production.')} /> : R.stageRows.map(s => (
          <tr key={s.stage} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{s.stage}</td><td style={styles.td}>{pc(s.pcs)}</td><td style={styles.td}>{s.n ? (s.ageSum / s.n).toFixed(0) : '-'}</td><td style={styles.td}>{s.maxAge}</td><td style={{ ...styles.td, color: s.stuck > 0 ? '#b91c1c' : '#166534', fontWeight: 'bold' }}>{pc(s.stuck)}</td></tr>))}</tbody>
      </TableWrap>

      <div style={{ fontWeight: 700, margin: '14px 0 6px' }}>{tr('🧑‍🏭 தையல்காரரிடம் திரும்பாத வேலை', '🧑‍🏭 Work still with tailors')}</div>
      <TableWrap minWidth={480}>
        <thead><tr style={head('#6d28d9')}>{[tr('தையல்காரர்', 'Tailor'), tr('நிலுவை பீஸ்', 'Pending pcs'), tr('பழமையான (நாள்)', 'Oldest (days)'), tr('தாமதம் (பீஸ்)', 'Late (pcs)')].map(th)}</tr></thead>
        <tbody>{R.tailors.length === 0 ? <EmptyRow cols={4} text={tr('நிலுவை இல்லை 👍', 'Nothing pending 👍')} /> : R.tailors.slice(0, 15).map(t => (
          <tr key={t.name} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{t.name}</td><td style={styles.td}>{pc(t.pcs)}</td><td style={styles.td}>{t.oldest}</td><td style={{ ...styles.td, color: t.stuck > 0 ? '#b91c1c' : '#166534', fontWeight: 'bold' }}>{pc(t.stuck)}</td></tr>))}</tbody>
      </TableWrap>

      {secTitle(tr('💰 3. லாபத்தை அதிகரிக்க', '💰 3. Grow PROFIT'), '#059669')}
      <div style={{ fontWeight: 700, margin: '4px 0 6px' }}>{tr(`📉 மாடல் வாரி லாபம் (குறைவானது முதலில்; ${R.lm}%-க்கு கீழே சிவப்பு)`, `📉 Margin by model (lowest first; red under ${R.lm}%)`)}</div>
      <TableWrap minWidth={600}>
        <thead><tr style={head('#047857')}>{[tr('மாடல்', 'Model'), tr('பீஸ்', 'Pcs'), tr('காஸ்ட் / பீஸ்', 'Cost / pc'), tr('விலை', 'Price'), tr('லாபம் / பீஸ்', 'Margin / pc'), tr('லாபம் %', 'Margin %')].map(th)}</tr></thead>
        <tbody>{R.margins.length === 0 ? <EmptyRow cols={6} text={tr('விலை (டிசைன் மாஸ்டர்) உள்ளிட்ட பேட்ச்கள் இல்லை.', 'No batches with a price (Design Master) yet.')} /> : R.margins.map(m => (
          <tr key={m.model} style={{ borderBottom: '1px solid #e2e8f0', background: m.pct < R.lm ? '#fef2f2' : undefined }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{m.model}</td><td style={styles.td}>{pc(m.pcs)}</td><td style={styles.td}>₹ {money(m.cost)}</td><td style={styles.td}>₹ {money(m.price)}</td><td style={styles.td}>₹ {money(m.margin)}</td><td style={{ ...styles.td, color: m.pct < R.lm ? '#b91c1c' : '#166534', fontWeight: 'bold' }}>{m.pct.toFixed(0)}%</td></tr>))}</tbody>
      </TableWrap>

      <div style={{ fontWeight: 700, margin: '14px 0 6px' }}>{tr('🏅 அதிக லாபம் தந்தவை (விற்ற பீஸ் × லாபம்)', '🏅 Biggest profit contributors (sold pcs × margin)')}</div>
      <TableWrap minWidth={560}>
        <thead><tr style={head('#047857')}>{[tr('மாடல்', 'Model'), tr('டிசைன்', 'Design'), tr('விற்றது', 'Sold'), tr('லாபம் / பீஸ்', 'Margin / pc'), tr('மொத்த லாபம் ₹', 'Total profit ₹')].map(th)}</tr></thead>
        <tbody>{R.contrib.length === 0 ? <EmptyRow cols={5} text={tr('விலை & காஸ்ட் தெரிந்த விற்பனை இல்லை.', 'No sales with a known price & cost.')} /> : R.contrib.slice(0, 10).map(x => (
          <tr key={x.k} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={{ ...styles.td, fontWeight: 'bold' }}>{x.model}</td><td style={styles.td}>{x.design}</td><td style={styles.td}>{pc(x.sold)}</td><td style={styles.td}>₹ {money(x.margin)}</td><td style={{ ...styles.td, fontWeight: 'bold' }}>₹ {money(x.profit)}</td></tr>))}</tbody>
      </TableWrap>

      <div style={{ fontSize: 11, color: '#64748b', marginTop: 12 }}>{tr('இந்த அறிக்கை தரவிலிருந்து தானாகக் கணக்கிடப்பட்ட மதிப்பீடு மட்டுமே. காஸ்ட் = துணி + தையல் கூலி. விலை = டிசைன் மாஸ்டரில் உள்ளது. பரிந்துரைகளை உங்கள் அனுபவத்துடன் சேர்த்து முடிவு செய்யுங்கள்.', 'This report is an automatic estimate from the entered data. Cost = fabric + stitching wages. Price comes from the Design Master. Use the recommendations together with your own judgement.')}</div>
    </div>
  );
}
