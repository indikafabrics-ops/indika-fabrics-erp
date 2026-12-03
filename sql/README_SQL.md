# SQL steps (run in order, only when told)
- 01_atomic_stock.sql : safe, additive. Already run.
- 02_kv_store.sql     : safe, additive. Makes the JSON stores (Orders, Slips, Sizes ...) conflict-safe. The app works
  with or without it (without it the old Storage files are used); run it, then reload the app on every device.
- 03 (Auth + RLS)     : NOT written yet on purpose. Running RLS before the app logs in through
  Supabase Auth would lock everybody out. It comes after the app's Login is migrated.
Column types (id bigint?) are assumed from the code – if Supabase shows a type error, tell me the error text.

## Restore (backup-லிருந்து மீட்க)
1. App → Year Closing → "Backup file சரிபார்க்க" மூலம் file-ல் rows உள்ளனவா என்று பாருங்கள்.
2. Table rows: Supabase → Table Editor → table → Insert → Import data from CSV/JSON. (backup JSON-ல் உள்ள அந்த table-ன் array-ஐத் தனி file-ஆகச் சேமித்து import செய்யவும்.) இருக்கும் rows-ஐ முதலில் export செய்து வைக்கவும்.
3. `storageJson` பகுதி (orders, slips, audit …): Supabase → SQL Editor-ல் `pommys_kv` table-ல் `path`, `data` columns-க்கு insert செய்யவும் (`sql/02_kv_store.sql` run செய்திருக்க வேண்டும்).
4. Restore செய்த பின் எல்லா devices-லும் refresh செய்யவும்.
Users / passwords backup-ல் சேராது (பாதுகாப்புக்காக).

## Auth + RLS (database lock-down) — படிப்படியாக
முக்கியம்: `sql/02_kv_store.sql` முதலில் run செய்திருக்க வேண்டும் (இந்தப் பதிப்பில் function பிழை சரிசெய்யப்பட்டது — முன்பே run செய்திருந்தால் மீண்டும் run செய்யவும், பாதுகாப்பானது).
1. Supabase → Authentication → Providers → Email → **Confirm email = OFF**.
2. Netlify → Environment variables → `VITE_USE_AUTH` = `1` → Redeploy.
3. எல்லா users-ம் (Admin, Office, Salesman, Showroom, Customer) ஒரு முறை Login செய்ய வேண்டும் (அப்போது அவர்களுக்கான secure account தானாக உருவாகும்). Supabase → Authentication → Users-ல் எண்ணிக்கை சரிபார்க்கவும்.
4. `sql/03_auth_rls.sql` PART A run செய்யவும். பிறகு Admin ஆக Login செய்து எல்லா module-ம் வேலை செய்கிறதா பார்க்கவும்.
5. அதன் பிறகே PART B-ல் உள்ள `alter table … enable row level security` வரிகளை (comment நீக்கி) run செய்யவும்.
6. ஏதேனும் நின்றால் PART C (rollback) — உடனே முன்பு போல் ஆகும்.
புதிய user-ஐ Admin சேர்த்த பிறகு அவர் முதல் Login செய்யும்போது account உருவாகும் (RLS ON-ல் இது வேலை செய்ய signUp அனுமதி தேவை — Supabase default-ஆக அனுமதிக்கும்).
இன்னும் மீதம்: password hash-ஐ public key மூலம் படிக்க முடியும் (login lookup காரணமாக) — server-side login function அடுத்த கட்டம்.
