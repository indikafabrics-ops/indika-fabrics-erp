import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { installDateDisplay } from './lib/dateDisplay'
import { startA11y } from './lib/a11y'
import { startTableAlign } from './lib/tableAlign'
import ErrorBoundary from './components/ErrorBoundary'
import { notify } from './components/ui'
import { tr } from './lib/i18n';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary><App /></ErrorBoundary>
  </StrictMode>,
)

installDateDisplay()
startA11y()
startTableAlign()

// after a new deploy an open page asks for old file names → reload once to get the new version (instead of "Failed to fetch dynamically imported module")
const STALE = /dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError/i;
const reloadForNewVersion = () => { try { const k = 'pommys_reload_at'; const last = Number(sessionStorage.getItem(k) || 0); if (Date.now() - last < 30000) return false; sessionStorage.setItem(k, String(Date.now())); } catch { /* ignore */ } location.reload(); return true; };
window.addEventListener('vite:preloadError', ev => { if (reloadForNewVersion()) ev.preventDefault(); });
window.addEventListener('unhandledrejection', ev => { const m = String((ev.reason as any)?.message || ev.reason || ''); if (STALE.test(m)) { ev.stopImmediatePropagation(); ev.preventDefault(); reloadForNewVersion(); } });
// a forgotten promise error must never be silent or show a raw browser error
window.addEventListener('unhandledrejection', ev => {
  ev.preventDefault();
  const m = String((ev.reason as any)?.message || ev.reason || '');
  try { console.error('Unhandled:', ev.reason); } catch { /* ignore */ }
  notify(tr('ஒரு செயல் முடியவில்லை', 'An action did not complete') + (m ? ': ' + m.slice(0, 120) : '') + tr(' — மீண்டும் முயற்சிக்கவும்.', ' — please try again.'), 'err');
});

// let the app open without Internet (production only)
if ('serviceWorker' in navigator && import.meta.env?.PROD) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
}
