import { tr } from './i18n';
/**
 * Accessibility safety net: every form control that still has no accessible name gets one
 * (from its placeholder, title, a <label> next to it, or the first option of a select) so screen readers and
 * voice control can find it. Runs lightly after the screen changes; never overrides a name that exists.
 */
function nameFor(el: HTMLElement): string {
  const ph = el.getAttribute('placeholder'); if (ph) return ph;
  const title = el.getAttribute('title'); if (title) return title;
  let p: HTMLElement | null = el.parentElement;
  for (let up = 0; p && up < 3; up++, p = p.parentElement) {
    const lab = p.querySelector(':scope > label');
    if (lab && lab.textContent && !lab.contains(el)) return lab.textContent.trim();
  }
  let prev = el.previousElementSibling;
  for (let i = 0; prev && i < 2; i++, prev = prev.previousElementSibling) {
    const t = (prev.textContent || '').trim(); if (t && t.length < 60) return t;
  }
  if (el instanceof HTMLSelectElement && el.options.length) return (el.options[0].text || '').trim();
  return '';
}

/** click-to-zoom photos can be opened from the keyboard too (Tab to the photo, Enter / Space) */
function zoomable(root: ParentNode) {
  root.querySelectorAll<HTMLElement>('img[style*="zoom-in"]:not([tabindex])').forEach(el => {
    el.setAttribute('tabindex', '0'); el.setAttribute('role', 'button');
    if (!el.getAttribute('alt')) el.setAttribute('alt', 'Photo');
    el.setAttribute('aria-label', (el.getAttribute('alt') || 'Photo') + tr(' — பெரிதாகப் பார்க்க', ' — view larger'));
  });
}

function label(root: ParentNode) {
  zoomable(root);
  root.querySelectorAll<HTMLElement>('input:not([type=hidden]):not([aria-label]):not([aria-labelledby]):not([id]), select:not([aria-label]):not([aria-labelledby]):not([id]), textarea:not([aria-label]):not([aria-labelledby]):not([id])')
    .forEach(el => {
      if (el.closest('label')) return;
      const n = nameFor(el).replace(/\s+/g, ' ').slice(0, 80);
      if (n) el.setAttribute('aria-label', n);
    });
}

export function startA11y() {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
  let t: ReturnType<typeof setTimeout> | undefined;
  const run = () => { try { label(document); } catch { /* cosmetic only */ } };
  new MutationObserver(() => { if (t) clearTimeout(t); t = setTimeout(run, 400); }).observe(document.body, { childList: true, subtree: true });
  run();
  document.addEventListener('keydown', e => {
    const el = e.target as HTMLElement | null;
    if ((e.key === 'Enter' || e.key === ' ') && el && el.tagName === 'IMG' && el.getAttribute('role') === 'button') { e.preventDefault(); el.click(); }
  });
}
