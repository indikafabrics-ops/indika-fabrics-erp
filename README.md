# Pommys Garment ERP

React 19 + TypeScript + Vite, Supabase (tables + Storage), deployed on Netlify from GitHub.

## Run / build
```
npm install
npm run dev      # local
npm run build    # production build (Netlify runs this)
```
Configuration (optional – defaults are built in): `VITE_SUPABASE_URL`, `VITE_SUPABASE_KEY` (see `.env.example`).

## Data
- Tables: `pommys_users`, `pommys_grn_bills`, `pommys_fabric_stock`, `pommys_cutting_batches`, `pommys_production_wip`,
  `pommys_ready_stock`, `pommys_showrooms`, `pommys_showroom_transfers`, `pommys_exceptions_stock`, `pommys_store_trims`, `pommys_tailor_ledger`.
- JSON stores (Orders, Slips, Sizes, Designs, Parties, Settings, Audit, Recycle Bin …): table `pommys_kv` when `sql/02_kv_store.sql` is run
  (versioned, two people can never overwrite each other), otherwise files in the Storage bucket `assets`.
- Stock changes go through the atomic SQL functions in `sql/01_atomic_stock.sql`.

## Safety features
- Passwords are stored as salted hashes (old plain passwords are converted at the next login).
- Nothing is deleted without showing what depends on it; every delete keeps a full copy in the Recycle Bin (Admin can restore).
- Audit log is kept per month and never trimmed. Backup (Year Closing) includes the JSON stores.
- Double-click protection on save / delete / create actions; Admin Settings page for limits and thresholds.

## Known limits (honest list)
- The database is still reachable with the public key: Supabase Auth + Row Level Security have NOT been enabled yet
  (login is checked in the app only). Do not enable RLS before the login is migrated to Supabase Auth.
- No automated tests; TypeScript is not in strict mode.
- PDF import / OCR loads pdf.js from cdn.jsdelivr.net.
