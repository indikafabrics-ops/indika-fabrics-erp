-- 02: safe JSON store with a "someone else changed it" check  (run in Supabase → SQL Editor, additive, nothing is deleted)
-- Why: Orders, Slips, Sizes, Designs, Parties, Settings ... were files in Storage. When two people saved at the same moment the
-- later save silently erased the earlier one. Now every file is a row with a version number; a save only succeeds if nobody
-- changed the row since it was read, otherwise the app asks the user to refresh and repeat (nothing is lost silently).
-- Old data needs NO copy step: the app reads the old Storage file the first time and writes it into this table on its first save.

create table if not exists public.pommys_kv (
  path       text primary key,
  data       jsonb       not null default '{}'::jsonb,
  version    bigint      not null default 1,
  updated_at timestamptz not null default now()
);

create or replace function public.pommys_kv_write(p_path text, p_data jsonb, p_expected bigint)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare v bigint;
begin
  if p_expected is null or p_expected <= 0 then
    insert into public.pommys_kv(path, data, version) values (p_path, p_data, 1) on conflict (path) do nothing;
    if not found then raise exception 'KV_CONFLICT'; end if;
    return 1;
  end if;
  update public.pommys_kv set data = p_data, version = version + 1, updated_at = now()
   where path = p_path and version = p_expected
  returning version into v;
  if v is null then raise exception 'KV_CONFLICT'; end if;
  return v;
end;
$$;

grant select on public.pommys_kv to anon, authenticated;
grant execute on function public.pommys_kv_write(text, jsonb, bigint) to anon, authenticated;
-- the table is written only through the function above
revoke insert, update, delete on public.pommys_kv from anon, authenticated;
