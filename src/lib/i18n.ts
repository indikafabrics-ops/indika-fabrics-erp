import { useSyncExternalStore } from 'react';

/**
 * Two display languages, never mixed on one screen:
 *   ta = தமிழ் (English words that have no Tamil word are written in Tamil letters: "பேட்ச்", "ஸ்டாக்")
 *   en = English
 * Use  tr('தமிழ் உரை', 'English text')  anywhere a label is shown. Changing the language re-draws the whole app (see App.tsx).
 */
export type Lang = 'ta' | 'en';
const KEY = 'pommys_lang';
let cur: Lang = (() => { try { return localStorage.getItem(KEY) === 'en' ? 'en' : 'ta'; } catch { return 'ta'; } })();
const subs = new Set<() => void>();

// The app already has its own Tamil / English switch. Chrome's automatic page translation turns Tamil words into wrong English ("கேட்டலாக்" became "Listen"), so it is switched off for this page.
try {
  document.documentElement.lang = cur === 'en' ? 'en' : 'ta';
  document.documentElement.setAttribute('translate', 'no');
  if (!document.querySelector('meta[name="google"][content="notranslate"]')) { const m = document.createElement('meta'); m.name = 'google'; m.content = 'notranslate'; document.head.appendChild(m); }
} catch { /* not in a browser */ }

export const getLang = (): Lang => cur;
export function setLang(l: Lang) {
  if (l === cur) return;
  cur = l;
  let saved = false;
  try { localStorage.setItem(KEY, l); saved = localStorage.getItem(KEY) === l; } catch { /* private mode: lasts for this visit only */ }
  try { document.documentElement.lang = l === 'en' ? 'en' : 'ta'; } catch { /* ignore */ }
  // a full reload also refreshes texts that were built once at start-up (menus, constant lists); without storage we can only re-draw
  if (saved) { try { window.location.reload(); return; } catch { /* fall through */ } }
  subs.forEach(f => f());
}
export const useLang = (): Lang => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => cur);

/** the text for the chosen language */
export const tr = (ta: string, en: string): string => (cur === 'en' ? en : ta);
