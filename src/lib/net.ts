/** Network status shared by the data layer and the Offline banner. */
export const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
export const isNetErr = (e: any) => isOffline() || /failed to fetch|network|load failed|offline|இணையம்/i.test(String(e?.message || e || ''));
export const OFFLINE_MSG = 'இணையம் இல்லை (Offline) — இந்தப் பதிவுக்கு Internet தேவை.';

let staleAt = 0;
const subs = new Set<() => void>();
/** a page was served from the saved copy */
export const markStale = () => { staleAt = Date.now(); subs.forEach(f => f()); };
export const clearStale = () => { if (staleAt) { staleAt = 0; subs.forEach(f => f()); } };
export const isStale = () => staleAt > 0;
export const onNetChange = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
