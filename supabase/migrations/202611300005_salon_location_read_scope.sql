-- Salon maps are scoped to a location for both reads and writes.
-- Admins may inspect every active location in their restaurant; every other
-- restaurant account is restricted to its assigned location.
create or replace function public.salon_actor_location_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select a.location_id
  from public.accounts a
  where a.auth_user_id = auth.uid()
    and a.restaurant_id = public.current_restaurant_id()
    and a.is_active
  limit 1;
$$;

revoke all on function public.salon_actor_location_id() from public, anon;
grant execute on function public.salon_actor_location_id() to authenticated;

-- Preserve historical rows if any, while prohibiting new location-less maps.
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.salon_floors'::regclass and conname = 'salon_floors_location_required') then
    alter table public.salon_floors add constraint salon_floors_location_required check (location_id is not null) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.salon_tables'::regclass and conname = 'salon_tables_location_required') then
    alter table public.salon_tables add constraint salon_tables_location_required check (location_id is not null) not valid;
  end if;
end;
$$;

drop policy if exists salon_floors_read on public.salon_floors;
create policy salon_floors_read on public.salon_floors
for select to authenticated
using (
  restaurant_id = (select public.current_restaurant_id())
  and (select public.workspace_has_need('salon'))
  and (
    (select public.current_role_key()) = 'admin'
    or location_id = (select public.salon_actor_location_id())
  )
);

drop policy if exists salon_tables_read on public.salon_tables;
create policy salon_tables_read on public.salon_tables
for select to authenticated
using (
  restaurant_id = (select public.current_restaurant_id())
  and (select public.workspace_has_need('salon'))
  and (
    (select public.current_role_key()) = 'admin'
    or location_id = (select public.salon_actor_location_id())
  )
);

drop policy if exists salon_queue_read on public.salon_service_entries;
drop policy if exists salon_service_entries_read on public.salon_service_entries;
create policy salon_queue_read on public.salon_service_entries
for select to authenticated
using (
  restaurant_id = (select public.current_restaurant_id())
  and (select public.workspace_has_need('salon'))
  and (
    (select public.current_role_key()) = 'admin'
    or location_id = (select public.salon_actor_location_id())
  )
);

-- The RPC must never fall back to a restaurant-wide/null location scope.
create or replace function public.salon_save_map_for_location(
  p_location_id uuid,
  p_floors jsonb,
  p_tables jsonb,
  p_delete_floor_ids uuid[] default '{}',
  p_delete_table_ids uuid[] default '{}'
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid;
  v_account_location uuid;
  v_has_extended boolean;
begin
  v_restaurant_id := public.workspace_assert_actor('salon');
  if not public.workspace_can_edit_salon_map() then raise exception 'salon_map_permission_denied'; end if;
  if p_location_id is null then raise exception 'salon_location_required'; end if;
  if not exists (
    select 1 from public.locations l where l.id=p_location_id and l.restaurant_id=v_restaurant_id and l.is_active
  ) then raise exception 'salon_location_invalid'; end if;
  if public.current_role_key() <> 'admin' then
    select a.location_id into v_account_location from public.accounts a
      where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
    if v_account_location is distinct from p_location_id then raise exception 'salon_location_forbidden'; end if;
  end if;
  if jsonb_typeof(p_floors) is distinct from 'array' or jsonb_typeof(p_tables) is distinct from 'array'
     or p_delete_floor_ids is null or p_delete_table_ids is null then raise exception 'salon_map_payload_invalid'; end if;
  if exists(select 1 from public.salon_floors f where f.id=any(p_delete_floor_ids) and f.restaurant_id=v_restaurant_id and f.location_id is distinct from p_location_id)
     or exists(select 1 from public.salon_tables t where t.id=any(p_delete_table_ids) and t.restaurant_id=v_restaurant_id and t.location_id is distinct from p_location_id) then
    raise exception 'salon_map_conflict';
  end if;
  if exists(select 1 from jsonb_array_elements(p_floors) x
     join public.salon_floors f on f.id=(x.value->>'id')::uuid
     where f.restaurant_id=v_restaurant_id and f.location_id is distinct from p_location_id)
     or exists(select 1 from jsonb_array_elements(p_tables) x
     join public.salon_tables t on t.id=(x.value->>'id')::uuid
     where t.restaurant_id=v_restaurant_id and t.location_id is distinct from p_location_id) then
    raise exception 'salon_map_conflict';
  end if;

  perform set_config('app.salon_location_scope','on',true);
  perform set_config('app.salon_location_id',p_location_id::text,true);
  v_has_extended := exists(select 1 from jsonb_array_elements(p_floors) x
    where jsonb_array_length(coalesce(x.value->'inset_cells','[]'::jsonb))>0
       or jsonb_array_length(coalesce(x.value->'doors','[]'::jsonb))>0);
  if v_has_extended then
    return public.salon_save_map_v3(p_floors,p_tables,p_delete_floor_ids,p_delete_table_ids);
  elsif cardinality(p_delete_floor_ids)>0 or cardinality(p_delete_table_ids)>0 then
    return public.salon_save_map_v2(p_floors,p_tables,p_delete_floor_ids,p_delete_table_ids);
  end if;
  return public.salon_save_map(p_floors,p_tables);
end;
$$;

revoke all on function public.salon_save_map_for_location(uuid,jsonb,jsonb,uuid[],uuid[]) from public,anon;
grant execute on function public.salon_save_map_for_location(uuid,jsonb,jsonb,uuid[],uuid[]) to authenticated;

notify pgrst, 'reload schema';
