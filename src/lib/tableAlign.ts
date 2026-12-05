// Page-view standard: columns that hold only numbers / amounts are right-aligned (header + cells),
// digits use equal-width figures. Works on every table without touching each screen.
const NUM = /^[−\-+]?\s*(₹|Rs\.?)?\s*[−\-+]?\d[\d,]*(\.\d+)?\s*(%|₹|pcs|Pcs|m|M|mtr)?$/;

function alignTable(t: HTMLTableElement) {
  if (t.closest('.no-align') || t.dataset.noAlign) return;
  const rows = Array.from(t.tBodies).flatMap(b => Array.from(b.rows));
  if (!rows.length || rows.length > 600) return;
  const cols = Math.max(...rows.map(r => r.cells.length));
  for (let c = 0; c < cols; c++) {
    let seen = 0, numeric = 0, blocked = false;
    for (const r of rows) {
      if (r.cells.length !== cols) continue;
      const cell = r.cells[c];
      if (cell.colSpan > 1) { blocked = true; break; }
      const txt = (cell.textContent || '').trim();
      if (!txt || txt === '-' || txt === '—') continue;
      if (cell.querySelector('input,select,textarea,button')) { blocked = true; break; }
      seen++;
      if (NUM.test(txt)) numeric++;
    }
    if (blocked || seen < 2 || numeric !== seen) continue;
    const head = t.tHead?.rows.length === 1 ? t.tHead.rows[0].cells[c] : undefined;
    const cells: HTMLElement[] = rows.filter(r => r.cells.length === cols).map(r => r.cells[c] as HTMLElement);
    if (head && head.colSpan === 1) cells.push(head as HTMLElement);
    for (const el of cells) if (!el.style.textAlign) { el.style.textAlign = 'right'; el.style.fontVariantNumeric = 'tabular-nums'; }
  }
}

export function startTableAlign() {
  let timer: number | undefined;
  const run = () => { timer = undefined; document.querySelectorAll('table').forEach(t => { try { alignTable(t as HTMLTableElement); } catch { /* ignore */ } }); };
  const schedule = () => { if (timer === undefined) timer = window.setTimeout(run, 250); };
  try { new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, characterData: true }); } catch { /* ignore */ }
  schedule();
}
