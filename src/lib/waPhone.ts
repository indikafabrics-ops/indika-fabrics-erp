import { tr } from './i18n';
/**
 * "Which number should this go to?" – shown before every WhatsApp send.
 * The saved number of the party is only a suggestion (it may be the owner's number, or a number without WhatsApp):
 * the user can change it, or clear it and pick the contact inside WhatsApp.
 * Resolves with the number the user typed (digits, may be empty = choose in WhatsApp), or null when cancelled.
 */
export function askWhatsAppNumber(suggested?: string, what = ''): Promise<string | null> {
  return new Promise(resolve => {
    const ov = document.createElement('div');
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.65);z-index:3000;display:flex;align-items:center;justify-content:center;padding:16px';
    const box = document.createElement('div');
    box.style.cssText = 'background:#fff;border-radius:10px;padding:18px;max-width:380px;width:100%;font-family:inherit;text-align:left';
    const title = document.createElement('div');
    title.style.cssText = 'font-weight:bold;font-size:15px;color:#0f172a;margin-bottom:4px';
    title.textContent = tr('📲 வாட்ஸ்அப் எந்த எண்ணுக்கு?', '📲 Which number for WhatsApp?');
    const sub = document.createElement('div');
    sub.style.cssText = 'font-size:12px;color:#64748b;margin-bottom:8px';
    sub.textContent = (what ? what + ' — ' : '') + tr('பதிவில் உள்ள எண் கீழே உள்ளது; வேறு எண்ணுக்கு அனுப்ப மாற்றவும். காலியாக விட்டால் வாட்ஸ்அப்பில் நீங்களே தொடர்பைத் தேர்வு செய்யலாம்.', 'The number on record is below; change it to send to another number. Leave blank to choose a contact yourself in WhatsApp.');
    const inp = document.createElement('input');
    inp.type = 'tel'; inp.inputMode = 'tel'; inp.setAttribute('aria-label', 'WhatsApp Number'); inp.placeholder = tr('10 இலக்க மொபைல் எண்', '10-digit mobile number');
    inp.value = String(suggested || '').replace(/[^\d+ ]/g, '').trim();
    inp.style.cssText = 'width:100%;box-sizing:border-box;padding:10px;font-size:16px;border:1px solid #cbd5e1;border-radius:6px;margin-bottom:6px';
    const err = document.createElement('div');
    err.style.cssText = 'font-size:12px;color:#b91c1c;min-height:16px;margin-bottom:6px';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap';
    const mk = (t: string, bg: string, fg: string) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.style.cssText = `background:${bg};color:${fg};border:none;border-radius:6px;padding:9px 14px;font-weight:bold;cursor:pointer;font-size:13px`; return b; };
    const cancel = mk('Cancel', '#e2e8f0', '#0f172a');
    const none = mk(tr('எண் இல்லாமல் (வாட்ஸ்அப்பில் தேர்வு)', 'Without a number (choose in WhatsApp)'), '#f1f5f9', '#0f172a');
    const ok = mk(tr('📲 அனுப்பு', '📲 Send'), '#16a34a', '#fff');
    const done = (v: string | null) => { document.removeEventListener('keydown', onKey, true); ov.remove(); resolve(v); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') done(null); };
    ok.onclick = () => {
      const d = inp.value.replace(/\D/g, '');
      if (d && d.length !== 10 && d.length < 11) { err.textContent = tr('சரியான 10 இலக்க எண்ணை உள்ளிடவும் (அல்லது எண் இல்லாமல் அனுப்பவும்).', 'Enter a valid 10-digit number (or send without a number).'); inp.focus(); return; }
      done(d);
    };
    cancel.onclick = () => done(null);
    none.onclick = () => done('');
    inp.onkeydown = e => { if (e.key === 'Enter') ok.click(); };
    ov.onclick = e => { if (e.target === ov) done(null); };
    document.addEventListener('keydown', onKey, true);
    row.append(cancel, none, ok);
    box.append(title, sub, inp, err, row); ov.append(box); document.body.append(ov);
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
  });
}
