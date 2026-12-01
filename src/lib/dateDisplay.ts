import { fmtDatesIn } from './helpers';

/**
 * Safety net: whatever screen text still contains an ISO date (2026-11-27) is shown as 27-11-2026.
 * Only TEXT is changed – input values and stored data stay in ISO, so saving / filtering is not affected.
 */
const ISO = /\d{4}-\d{2}-\d{2}/;
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT']);

function fixText(n: Node) {
  const v = n.nodeValue || '';
  if (!ISO.test(v)) return;
  const nv = fmtDatesIn(v);
  if (nv !== v) n.nodeValue = nv;
}

function walk(root: Node) {
  if (root.nodeType === 3) { fixText(root); return; }
  if (root.nodeType !== 1 || SKIP.has((root as Element).tagName)) return;
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let cur = tw.nextNode();
  while (cur) {
    const p = cur.parentElement;
    if (!p || !SKIP.has(p.tagName)) fixText(cur);
    cur = tw.nextNode();
  }
}

export function installDateDisplay() {
  if (typeof document === 'undefined') return;
  walk(document.body);
  new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'characterData') fixText(m.target);
      else m.addedNodes.forEach(walk);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
}
