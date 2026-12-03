-- 03: database lock-down (Row Level Security).  DO NOT RUN until the steps in sql/README_SQL.md "Auth + RLS" are done.
-- After this, someone who only has the public key (anon) can read the public catalog and nothing else; every write needs a logged-in user.
-- It is reversible: see PART C (rollback) at the bottom.

-- ===== PART A: policies (harmless until PART B switches RLS on) =====
do $$
declare t text;
begin
  foreach t in array array['pommys_grn_bills','pommys_fabric_stock','pommys_cutting_batches','pommys_production_wip','pommys_ready_stock',
    'pommys_showrooms','pommys_showroom_transfers','pommys_exceptions_stock','pommys_store_trims','pommys_tailor_ledger','pommys_users','pommys_kv']
  loop
    if to_regclass('public.'||t) is not null then
      execute format('drop policy if exists app_all on public.%I', t);
      execute format('create policy app_all on public.%I for all to authenticated using (true) with check (true)', t);
    end if;
  end loop;
end $$;

-- public catalog link (/?m=…) needs these to be readable without login
do $$
declare t text;
begin
  foreach t in array array['pommys_ready_stock','pommys_showroom_transfers','pommys_cutting_batches'] loop
    if to_regclass('public.'||t) is not null then
      execute format('drop policy if exists public_read on public.%I', t);
      execute format('create policy public_read on public.%I for select to anon using (true)', t);
    end if;
  end loop;
end $$;
drop policy if exists public_read on public.pommys_kv;
create policy public_read on public.pommys_kv for select to anon using (path in ('catalog/designs.json'));

-- Storage bucket "assets": everyone may read (catalog photos), only logged-in users may add / change / delete
drop policy if exists assets_read on storage.objects;
create policy assets_read on storage.objects for select to anon, authenticated using (bucket_id = 'assets');
drop policy if exists assets_write on storage.objects;
create policy assets_write on storage.objects for all to authenticated using (bucket_id = 'assets') with check (bucket_id = 'assets');

-- the safe-write and stock functions must not be callable without login
revoke execute on function public.pommys_kv_write(text, jsonb, bigint) from anon;
revoke execute on function public.pommys_adjust_ready(bigint, numeric) from anon;
revoke execute on function public.pommys_adjust_fabric(bigint, numeric) from anon;

-- LOGIN still looks the mobile number up before anyone is signed in, so the users table stays readable (select only, never writable) for anon.
-- Remaining weakness: the salted password hashes can be read with the public key. Closing it needs a server-side login function (next step).
drop policy if exists login_read on public.pommys_users;
create policy login_read on public.pommys_users for select to anon using (true);

-- ===== PART B: switch RLS on (run ONLY after every user has logged in once with VITE_USE_AUTH=1) =====
-- alter table public.pommys_grn_bills enable row level security;
-- alter table public.pommys_fabric_stock enable row level security;
-- alter table public.pommys_cutting_batches enable row level security;
-- alter table public.pommys_production_wip enable row level security;
-- alter table public.pommys_ready_stock enable row level security;
-- alter table public.pommys_showrooms enable row level security;
-- alter table public.pommys_showroom_transfers enable row level security;
-- alter table public.pommys_exceptions_stock enable row level security;
-- alter table public.pommys_store_trims enable row level security;
-- alter table public.pommys_tailor_ledger enable row level security;
-- alter table public.pommys_users enable row level security;
-- alter table public.pommys_kv enable row level security;

-- ===== PART C: rollback (if anything stops working, run this — the app works as before) =====
-- alter table public.pommys_grn_bills disable row level security;   (repeat for each table above)
