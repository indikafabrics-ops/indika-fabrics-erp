import { supabase } from './supabase';

/**
 * Optional Supabase Auth bridge (Step 1 of the RLS migration).
 * OFF by default. Turn on with the Netlify variable  VITE_USE_AUTH=1  (see sql/03_auth_rls.sql).
 * After the normal ERP login succeeds, the same mobile + password also signs in to Supabase Auth
 * (account  <mobile>@pommys.app , created on the first login). The database can then tell
 * "logged-in app user" from "anyone who only has the public key" once RLS is switched on.
 */
const on = () => String(((import.meta as any).env || {}).VITE_USE_AUTH || '') === '1';
const emailOf = (mobile: string) => `${mobile.replace(/\D/g, '') || 'user'}@pommys.app`;

export const authEnabled = on;

export async function authSignIn(mobile: string, password: string): Promise<void> {
  if (!on()) return;
  const email = emailOf(mobile);
  const pw = password.length >= 6 ? password : password + '#pommys'; // Supabase needs 6+ characters
  const first = await supabase.auth.signInWithPassword({ email, password: pw });
  if (!first.error) return;
  const up = await supabase.auth.signUp({ email, password: pw });
  if (up.error) throw up.error;
  if (!up.data.session) { // "Confirm email" is still ON in Supabase → turn it OFF (Authentication → Providers → Email)
    const again = await supabase.auth.signInWithPassword({ email, password: pw });
    if (again.error) throw again.error;
  }
}

export async function authSignOut(): Promise<void> {
  if (!on()) return;
  try { await supabase.auth.signOut(); } catch { /* ignore */ }
}
