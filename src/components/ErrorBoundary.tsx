import { Component, type ReactNode } from 'react';

/** One broken page must never blank the whole app – shows a clear message and lets the user retry. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  componentDidCatch(err: Error) { try { console.error('Page error:', err); } catch { /* ignore */ } }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div role="alert" style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', padding: 18, borderRadius: 12 }}>
        <b>⚠️ இந்தப் பக்கத்தில் ஒரு பிழை ஏற்பட்டது.</b>
        <div style={{ fontSize: 13, margin: '6px 0 12px' }}>உங்கள் Data பாதுகாப்பாக உள்ளது. மீண்டும் முயற்சிக்கவும்; தொடர்ந்தால் Refresh செய்யவும்.</div>
        <div style={{ fontSize: 11, color: '#b91c1c', marginBottom: 10, wordBreak: 'break-word' }}>{String(this.state.err.message || this.state.err).slice(0, 200)}</div>
        <button type="button" onClick={() => this.setState({ err: null })} style={{ background: '#dc2626', color: 'white', border: 'none', padding: '8px 16px', borderRadius: 6, cursor: 'pointer', fontWeight: 'bold' }}>🔄 மீண்டும் முயற்சி</button>
      </div>
    );
  }
}
