const running = new Set<string>();
/**
 * Runs a save / delete / create action only once at a time: a second tap while the first is still working is ignored,
 * so nothing (Slip, Order, Stock entry ...) can be created twice by a double click or a slow network.
 */
export function once<A extends any[], R>(key: string, fn: (...a: A) => Promise<R>): (...a: A) => Promise<R | undefined> {
  return async (...a: A) => {
    const ev: any = a[0]; if (ev && typeof ev.preventDefault === 'function' && typeof ev.nativeEvent !== 'undefined') ev.preventDefault(); // an ignored form submit must not reload the page
    if (running.has(key)) return undefined;
    running.add(key);
    try { return await fn(...a); } finally { running.delete(key); }
  };
}
