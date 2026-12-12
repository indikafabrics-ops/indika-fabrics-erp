import { Component, type ReactNode } from 'react';
import { tr } from '../lib/i18n';

/** One broken page must never blank the whole app – shows a clear message and lets the user retry. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  componentDidCatch(err: Error) { try { console.error('Page error:', err); } catch { /* ignore */ } if (/dynamically imported module|Importing a module script failed|ChunkLoadError/i.test(String(err?.message || ''))) { try { const k = 'pommys_reload_at'; if (Date.now() - Number(sessionStorage.getItem(k) || 0) > 30000) { sessionStorage.setItem(k, String(Date.now())); location.reload(); } } catch { /* ignore */ } } }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div role="alert" style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', padding: 18, borderRadius: 12 }}>
        <b>⚠️ {tr('இந்தப் பக்கத்தில் ஒரு பிழை ஏற்பட்டது.', 'Something went wrong on this page.')}</b>
        <div style={{ fontSize: 13, margin: '6px 0 12px' }}>{tr('உங்கள் தரவு பாதுகாப்பாக உள்ளது. மீண்டும் முயற்சிக்கவும்; தொடர்ந்தால் பக்கத்தைப் புதுப்பிக்கவும்.', 'Your data is safe. Try again; if it continues, refresh the page.')}</div>
        <div style={{ fontSize: 11, color: '#b91c1c', marginBottom: 10, wordBreak: 'break-word' }}>{String(this.state.err.message || this.state.err).slice(0, 200)}</div>
        <button type="button" onClick={() => this.setState({ err: null })} style={{ background: '#dc2626', color: 'white', border: 'none', padding: '8px 16px', borderRadius: 6, cursor: 'pointer', fontWeight: 'bold' }}>🔄 {tr('மீண்டும் முயற்சி', 'Try again')}</button>
      </div>
    );
  }
}
