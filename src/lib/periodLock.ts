import { localDate } from './helpers';
import { getSettings } from './settings';
import { tr } from './i18n';

/**
 * 🔒 Period lock: Admin sets a "locked up to" date (Settings). Records dated on or before it can no longer be added, edited
 * or deleted – a closed financial year stays exactly as it was reported. Admin can move or clear the date in Settings.
 */
export const lockedUpTo = (): string => getSettings().lockedUpTo || '';
export const isLockedDate = (d?: string | null): boolean => {
  const lock = lockedUpTo(); const x = String(d || '').slice(0, 10);
  return !!lock && /^\d{4}-\d{2}-\d{2}$/.test(x) && x <= lock;
};
export const lockMessage = (d?: string | null) => tr(`🔒 ${String(d || '').slice(0, 10)} தேதிக்குரிய பதிவுகள் ${lockedUpTo()} வரை பூட்டப்பட்டுள்ளன (முடிந்த காலம்). மாற்ற வேண்டுமெனில் அட்மின் "செட்டிங்ஸ்"-ல் பூட்டுத் தேதியை மாற்றவும்.`, `🔒 Records dated ${String(d || '').slice(0, 10)} are locked up to ${lockedUpTo()} (closed period). To change this, Admin can change the lock date in "Settings".`);
/** throws when the date is inside the locked period */
export function assertNotLocked(d?: string | null): void { if (isLockedDate(d)) throw new Error(lockMessage(d)); }
/** the date of a database row (whatever its date column is called) */
export const rowDateOf = (row: any): string => String(row?.bill_date || row?.transfer_date || row?.date || '').slice(0, 10) || localDate(row?.created_at);
