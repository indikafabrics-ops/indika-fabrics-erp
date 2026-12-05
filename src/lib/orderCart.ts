import { useEffect, useState } from 'react';
import { tr } from './i18n';

/**
 * Order Cart – items are added from the Catalog cards (Size → Pcs → Add to Cart) and finished
 * on the Order form (Colour, Remarks, edit / delete, Party) before the order is saved.
 * Kept in sessionStorage so it survives page changes inside the app.
 */
export interface CartLine {
  id: string;
  model: string; design: string; size: string; qty: number;
  /** Catalog stock tab the Pcs were taken from ('' = every godown category) */
  cat: string;
  /** 'WIP' = booked against pieces still in production (the On Process page) */
  src?: 'WIP';
  /** Assorted / Light / Dark / Medium or a particular colour */
  pref: string;
  remark: string;
  /** Local Name of the Catalog card the Pcs were picked from (display only; stock is still counted per Item + Size) */
  nm?: string;
}
const KEY = 'pommys_order_cart';
const EVT = 'pommys-cart-changed';
/** set by the Catalog's cart bar so the Orders page opens the cart straight away */
export const OPEN_CART_KEY = 'pommys_open_cart';

export function loadCart(): CartLine[] {
  try { const j = JSON.parse(sessionStorage.getItem(KEY) || '[]'); return Array.isArray(j) ? j.filter((l: any) => l && l.model && l.qty > 0) : []; } catch { return []; }
}
export function saveCart(lines: CartLine[]): void {
  try { sessionStorage.setItem(KEY, JSON.stringify(lines)); } catch { /* ignore */ }
  try { window.dispatchEvent(new Event(EVT)); } catch { /* ignore */ }
}
export const clearCart = () => saveCart([]);
const uid = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** adds Pcs; the same Item + Size from the same stock tab is merged into one line */
export function addToCart(items: { model: string; design: string; size: string; qty: number; cat: string; src?: 'WIP'; nm?: string }[]): void {
  const cart = loadCart();
  items.forEach(it => {
    const hit = cart.find(l => l.model === it.model && l.design === it.design && l.size === it.size && l.cat === it.cat && l.src === it.src && (l.nm || '') === (it.nm || '') && l.pref === 'Assorted' && !l.remark);
    if (hit) hit.qty += it.qty; else cart.push({ id: uid(), ...it, pref: tr('அசார்டட்', 'Assorted'), remark: '' });
  });
  saveCart(cart);
}
/** Pcs of this Item + Size (+ stock tab) already in the cart – the Order column may only offer what is still free */
export const inCartQty = (cart: CartLine[], model: string, design: string, size: string, cat: string, src?: 'WIP', nm?: string) =>
  cart.filter(l => l.model === model && l.design === design && l.size === size && l.cat === cat && l.src === src && (nm === undefined || (l.nm || '') === nm)).reduce((a, l) => a + l.qty, 0);
export const newCartId = uid;

export function useCart(): CartLine[] {
  const [c, setC] = useState<CartLine[]>(loadCart);
  useEffect(() => { const f = () => setC(loadCart()); window.addEventListener(EVT, f); return () => window.removeEventListener(EVT, f); }, []);
  return c;
}
