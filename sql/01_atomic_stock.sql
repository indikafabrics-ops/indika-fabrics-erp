-- Pommys ERP — Step 1 (SAFE: only ADDS functions, changes no table, no data).
-- Run in Supabase → SQL Editor. Take a Backup first (Year Closing → Download Backup).
-- These make stock changes atomic: two people can never overwrite each other's stock update.

create or replace function public.pommys_adjust_ready(p_id bigint, p_delta numeric)
returns numeric language plpgsql security invoker as $$
declare v numeric;
begin
  update public.pommys_ready_stock
     set ready_pieces = ready_pieces + p_delta
   where id = p_id and ready_pieces + p_delta >= 0
  returning ready_pieces into v;
  if v is null then raise exception 'Godown stock போதவில்லை (அல்லது Batch இல்லை) id=%', p_id; end if;
  return v;
end $$;

create or replace function public.pommys_adjust_fabric(p_id bigint, p_delta numeric)
returns numeric language plpgsql security invoker as $$
declare v numeric;
begin
  update public.pommys_fabric_stock
     set available_meters = round((available_meters + p_delta)::numeric, 3)
   where id = p_id and available_meters + p_delta >= 0
  returning available_meters into v;
  if v is null then raise exception 'Fabric stock போதவில்லை (அல்லது Item இல்லை) id=%', p_id; end if;
  return v;
end $$;

grant execute on function public.pommys_adjust_ready(bigint, numeric) to anon, authenticated;
grant execute on function public.pommys_adjust_fabric(bigint, numeric) to anon, authenticated;
