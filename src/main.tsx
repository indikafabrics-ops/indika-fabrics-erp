import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { installDateDisplay } from './lib/dateDisplay'
import { startA11y } from './lib/a11y'
import ErrorBoundary from './components/ErrorBoundary'
import { notify } from './components/ui'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary><App /></ErrorBoundary>
  </StrictMode>,
)

installDateDisplay()
startA11y()

// a forgotten promise error must never be silent or show a raw browser error
window.addEventListener('unhandledrejection', ev => {
  ev.preventDefault();
  const m = String((ev.reason as any)?.message || ev.reason || '');
  try { console.error('Unhandled:', ev.reason); } catch { /* ignore */ }
  notify('ஒரு செயல் முடியவில்லை' + (m ? ': ' + m.slice(0, 120) : '') + ' — மீண்டும் முயற்சிக்கவும்.', 'err');
});

// let the app open without Internet (production only)
if ('serviceWorker' in navigator && import.meta.env?.PROD) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
}
