import { useEffect, useState } from 'react';
import { isOffline, isStale, onNetChange, clearStale } from '../lib/net';
import { outboxFlush, outboxList, onOutbox } from '../lib/outbox';
import { saveParty } from '../lib/parties';
import { notify } from './ui';

/** top bar: Offline notice + waiting records; sends the waiting records when the Internet is back */
export default function OfflineBanner() {
  const [off, setOff] = useState(isOffline());
  const [stale, setStale] = useState(isStale());
  const [waiting, setWaiting] = useState(0);

  const refresh = async () => setWaiting((await outboxList()).length);
  const flush = async () => {
    if (isOffline()) return;
    const n = await outboxFlush({ party: async p => { try { await saveParty(p); } catch (e: any) { if (!/ஏற்கனவே உள்ளது|தவறு|தேவை/.test(String(e?.message || ''))) throw e; } } });
    if (n > 0) notify(`✅ Offline-ல் சேமித்த ${n} பதிவு(கள்) அனுப்பப்பட்டன.`);
    await refresh();
  };

  useEffect(() => {
    const up = () => { setOff(false); clearStale(); setStale(false); flush(); };
    const down = () => setOff(true);
    window.addEventListener('online', up); window.addEventListener('offline', down);
    const u1 = onNetChange(() => setStale(isStale())); const u2 = onOutbox(refresh);
    refresh(); flush();
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); u1(); u2(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!off && !stale && waiting === 0) return null;
  return (
    <div role="note" aria-label="Offline status" style={{ background: off || stale ? '#fef3c7' : '#dbeafe', borderBottom: '1px solid #fcd34d', color: '#78350f', padding: '8px 14px', fontSize: 13, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
      {(off || stale) && <span>📴 <b>Offline</b> — கடைசியாகச் சேமித்த Data காட்டப்படுகிறது. Stock மாற்றும் பதிவுகளுக்கு Internet தேவை.</span>}
      {waiting > 0 && <span>⏳ {waiting} பதிவு(கள்) Internet வந்ததும் தானாக அனுப்பப்படும்.</span>}
    </div>
  );
}
