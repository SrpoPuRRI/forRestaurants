-- Scope Salón floor maps to a restaurant location and expose a location-aware save RPC.
alter table public.salon_floors add column if not exists location_id uuid;
alter table public.salon_tables add column if not exists location_id uuid;

-- Existing maps remain intact and are assigned to the restaurant's first active location.
update public.salon_floors f
set location_id = (
  select l.id from public.locations l
  where l.restaurant_id = f.restaurant_id and l.is_active
  order by l.created_at, l.id limit 1
)
where f.location_id is null
  and exists (select 1 from public.locations l where l.restaurant_id=f.restaurant_id and l.is_active);

update public.salon_tables t
set location_id = f.location_id
from public.salon_floors f
where f.id = t.floor_id and f.restaurant_id = t.restaurant_id
  and t.location_id is distinct from f.location_id;

alter table public.salon_floors drop constraint if exists salon_floors_restaurant_id_name_key;
alter table public.salon_floors drop constraint if exists salon_floors_location_restaurant_fk;
alter table public.salon_floors drop constraint if exists salon_floors_location_name_key;
alter table public.salon_floors add constraint salon_floors_location_restaurant_fk
  foreign key (location_id, restaurant_id) references public.locations(id, restaurant_id) on delete restrict;
alter table public.salon_floors add constraint salon_floors_location_name_key unique (restaurant_id, location_id, name);

alter table public.salon_tables drop constraint if exists salon_tables_restaurant_id_table_number_key;
alter table public.salon_tables drop constraint if exists salon_tables_location_restaurant_fk;
alter table public.salon_tables add constraint salon_tables_location_restaurant_fk
  foreign key (location_id, restaurant_id) references public.locations(id, restaurant_id) on delete restrict;
alter table public.salon_tables add constraint salon_tables_restaurant_id_table_number_key
  unique (restaurant_id, location_id, table_number) deferrable initially deferred;

create index if not exists salon_floors_location_order_idx on public.salon_floors(restaurant_id, location_id, sort_order);
create index if not exists salon_tables_location_floor_idx on public.salon_tables(restaurant_id, location_id, floor_id, table_number);

create or replace function public.salon_set_map_location()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_location_id uuid;
  v_scope text;
begin
  if tg_table_name = 'salon_floors' then
    v_scope := current_setting('app.salon_location_scope', true);
    if tg_op = 'INSERT' and v_scope = 'on' then
      v_location_id := nullif(current_setting('app.salon_location_id', true), '')::uuid;
      new.location_id := v_location_id;
    end if;
    if new.location_id is not null and not exists (
      select 1 from public.locations l where l.id = new.location_id and l.restaurant_id = new.restaurant_id
    ) then raise exception 'salon_location_invalid'; end if;
    return new;
  end if;

  select f.location_id into v_location_id
  from public.salon_floors f
  where f.id = new.floor_id and f.restaurant_id = new.restaurant_id;
  if not found then raise exception 'salon_map_conflict'; end if;
  new.location_id := v_location_id;
  return new;
end;
$$;

drop trigger if exists salon_floors_set_location on public.salon_floors;
create trigger salon_floors_set_location before insert or update of location_id, restaurant_id
on public.salon_floors for each row execute function public.salon_set_map_location();
drop trigger if exists salon_tables_set_location on public.salon_tables;
create trigger salon_tables_set_location before insert or update of floor_id, restaurant_id
on public.salon_tables for each row execute function public.salon_set_map_location();

-- Keep existing atomic validators, but make their completeness/name/identity checks
-- operate inside the transaction's selected location scope. Calls without that
-- scope retain the old restaurant-wide behavior for compatibility.
do $$
declare
  v_def text;
  v_old text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.salon_save_map(jsonb,jsonb)'::regprocedure);
  v_old := 'v_new_tables integer := 0;';
  v_new := v_old || E'\n  v_scope_enabled boolean := coalesce(current_setting(''app.salon_location_scope'', true), '''') = ''on'';\n  v_location_id uuid := nullif(current_setting(''app.salon_location_id'', true), '''')::uuid;';
  if position(v_old in v_def) = 0 then raise exception 'salon_map_migration_source_changed'; end if;
  v_def := replace(v_def, v_old, v_new);
  v_old := 'where f.restaurant_id=v_restaurant_id and not exists(';
  v_new := 'where f.restaurant_id=v_restaurant_id and (not v_scope_enabled or f.location_id is not distinct from v_location_id) and not exists(';
  if position(v_old in v_def) = 0 then raise exception 'salon_map_migration_source_changed'; end if;
  v_def := replace(v_def, v_old, v_new);
  v_old := 'where t.restaurant_id=v_restaurant_id and not exists(';
  v_new := 'where t.restaurant_id=v_restaurant_id and (not v_scope_enabled or t.location_id is not distinct from v_location_id) and not exists(';
  if position(v_old in v_def) = 0 then raise exception 'salon_map_migration_source_changed'; end if;
  v_def := replace(v_def, v_old, v_new);
  v_old := 'where f.restaurant_id=v_restaurant_id and exists(';
  v_new := 'where f.restaurant_id=v_restaurant_id and (not v_scope_enabled or f.location_id is not distinct from v_location_id) and exists(';
  if position(v_old in v_def) = 0 then raise exception 'salon_map_migration_source_changed'; end if;
  v_def := replace(v_def, v_old, v_new);
  v_old := 'where f.id=v_id and f.restaurant_id<>v_restaurant_id';
  v_new := 'where f.id=v_id and (f.restaurant_id<>v_restaurant_id or (v_scope_enabled and f.location_id is distinct from v_location_id))';
  if position(v_old in v_def) = 0 then raise exception 'salon_map_migration_source_changed'; end if;
  v_def := replace(v_def, v_old, v_new);
  v_old := 'where t.id=v_id and t.restaurant_id<>v_restaurant_id';
  v_new := 'where t.id=v_id and (t.restaurant_id<>v_restaurant_id or (v_scope_enabled and t.location_id is distinct from v_location_id))';
  if position(v_old in v_def) = 0 then raise exception 'salon_map_migration_source_changed'; end if;
  v_def := replace(v_def, v_old, v_new);
  v_old := 'where t.id=v_id and t.restaurant_id=v_restaurant_id;';
  v_new := 'where t.id=v_id and t.restaurant_id=v_restaurant_id and (not v_scope_enabled or t.location_id is not distinct from v_location_id);';
  if position(v_old in v_def) = 0 then raise exception 'salon_map_migration_source_changed'; end if;
  v_def := replace(v_def, v_old, v_new);
  execute v_def;

  v_def := pg_get_functiondef('public.salon_save_map_v2(jsonb,jsonb,uuid[],uuid[])'::regprocedure);
  v_old := 'v_deleted_floors integer := 0;';
  v_new := v_old || E'\n  v_scope_enabled boolean := coalesce(current_setting(''app.salon_location_scope'', true), '''') = ''on'';\n  v_location_id uuid := nullif(current_setting(''app.salon_location_id'', true), '''')::uuid;';
  if position(v_old in v_def) = 0 then raise exception 'salon_map_migration_source_changed'; end if;
  v_def := replace(v_def, v_old, v_new);
  v_old := 'where f.restaurant_id=v_restaurant_id' || E'\n      and not (f.id=any(p_delete_floor_ids))';
  v_new := 'where f.restaurant_id=v_restaurant_id and (not v_scope_enabled or f.location_id is not distinct from v_location_id)' || E'\n      and not (f.id=any(p_delete_floor_ids))';
  if position(v_old in v_def) = 0 then raise exception 'salon_map_migration_source_changed'; end if;
  v_def := replace(v_def, v_old, v_new);
  v_old := 'where t.restaurant_id=v_restaurant_id' || E'\n      and not (t.id=any(p_delete_table_ids))';
  v_new := 'where t.restaurant_id=v_restaurant_id and (not v_scope_enabled or t.location_id is not distinct from v_location_id)' || E'\n      and not (t.id=any(p_delete_table_ids))';
  if position(v_old in v_def) = 0 then raise exception 'salon_map_migration_source_changed'; end if;
  v_def := replace(v_def, v_old, v_new);
  v_old := 'where not exists(select 1 from public.salon_floors f where f.id=x.id and f.restaurant_id=v_restaurant_id)';
  v_new := 'where not exists(select 1 from public.salon_floors f where f.id=x.id and f.restaurant_id=v_restaurant_id and (not v_scope_enabled or f.location_id is not distinct from v_location_id))';
  if position(v_old in v_def) = 0 then raise exception 'salon_map_migration_source_changed'; end if;
  v_def := replace(v_def, v_old, v_new);
  v_old := 'where not exists(select 1 from public.salon_tables t where t.id=x.id and t.restaurant_id=v_restaurant_id)';
  v_new := 'where not exists(select 1 from public.salon_tables t where t.id=x.id and t.restaurant_id=v_restaurant_id and (not v_scope_enabled or t.location_id is not distinct from v_location_id))';
  if position(v_old in v_def) = 0 then raise exception 'salon_map_migration_source_changed'; end if;
  v_def := replace(v_def, v_old, v_new);
  v_old := 'where f.restaurant_id=v_restaurant_id and f.id=(x.value->>''id'')::uuid;';
  v_new := 'where f.restaurant_id=v_restaurant_id and (not v_scope_enabled or f.location_id is not distinct from v_location_id) and f.id=(x.value->>''id'')::uuid;';
  if position(v_old in v_def) = 0 then raise exception 'salon_map_migration_source_changed'; end if;
  v_def := replace(v_def, v_old, v_new);
  execute v_def;

  v_def := pg_get_functiondef('public.salon_save_map_v3(jsonb,jsonb,uuid[],uuid[])'::regprocedure);
  v_old := 'where f.restaurant_id=v_restaurant_id and f.id=(x.value->>''id'')::uuid;';
  v_new := 'where f.restaurant_id=v_restaurant_id and f.location_id is not distinct from nullif(current_setting(''app.salon_location_id'', true), '''')::uuid and f.id=(x.value->>''id'')::uuid;';
  if position(v_old in v_def) = 0 then raise exception 'salon_map_migration_source_changed'; end if;
  v_def := replace(v_def, v_old, v_new);
  execute v_def;
end;
$$;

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
  if p_location_id is not null and not exists (
    select 1 from public.locations l where l.id=p_location_id and l.restaurant_id=v_restaurant_id and l.is_active
  ) then raise exception 'salon_location_invalid'; end if;
  if exists (select 1 from public.locations l where l.restaurant_id=v_restaurant_id and l.is_active)
     and p_location_id is null then raise exception 'salon_location_required'; end if;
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
  perform set_config('app.salon_location_id',coalesce(p_location_id::text,''),true);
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
