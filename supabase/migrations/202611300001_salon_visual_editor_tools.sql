-- Visual map editor: persisted doors and explicit, atomic floor/table removals.
alter table public.salon_floors
  add column if not exists doors jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.salon_floors'::regclass and conname='salon_floors_doors_array_check'
  ) then
    alter table public.salon_floors
      add constraint salon_floors_doors_array_check check (jsonb_typeof(doors)='array');
  end if;
end;
$$;

create or replace function public.salon_save_map_v2(
  p_floors jsonb,
  p_tables jsonb,
  p_delete_floor_ids uuid[] default '{}',
  p_delete_table_ids uuid[] default '{}'
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid;
  v_floor jsonb;
  v_door jsonb;
  v_edge text;
  v_position integer;
  v_rows integer;
  v_columns integer;
  v_deleted_tables integer := 0;
  v_deleted_floors integer := 0;
begin
  v_restaurant_id := public.workspace_assert_actor('salon');
  if not public.workspace_can_edit_salon_map() then raise exception 'salon_map_permission_denied'; end if;
  if jsonb_typeof(p_floors) is distinct from 'array'
     or jsonb_typeof(p_tables) is distinct from 'array'
     or p_delete_floor_ids is null or p_delete_table_ids is null then
    raise exception 'salon_map_payload_invalid';
  end if;
  if array_position(p_delete_floor_ids, null) is not null
     or array_position(p_delete_table_ids, null) is not null
     or cardinality(p_delete_floor_ids) <> (select count(distinct id) from unnest(p_delete_floor_ids) as u(id))
     or cardinality(p_delete_table_ids) <> (select count(distinct id) from unnest(p_delete_table_ids) as u(id)) then
    raise exception 'salon_map_conflict';
  end if;

  -- Serialize edits with each other and with table occupancy transitions.
  perform 1 from public.restaurants r where r.id=v_restaurant_id for update;
  perform 1 from public.salon_floors f where f.restaurant_id=v_restaurant_id order by f.id for update;
  perform 1 from public.salon_tables t where t.restaurant_id=v_restaurant_id order by t.id for update;

  -- Every omitted persisted row must be named explicitly for deletion.
  if exists(select 1 from public.salon_floors f where f.restaurant_id=v_restaurant_id
      and not (f.id=any(p_delete_floor_ids))
      and not exists(select 1 from jsonb_array_elements(p_floors) x where x.value->>'id'=f.id::text))
     or exists(select 1 from public.salon_tables t where t.restaurant_id=v_restaurant_id
      and not (t.id=any(p_delete_table_ids))
      and not exists(select 1 from jsonb_array_elements(p_tables) x where x.value->>'id'=t.id::text)) then
    raise exception 'salon_map_conflict';
  end if;

  if exists(select 1 from unnest(p_delete_floor_ids) x(id)
      where not exists(select 1 from public.salon_floors f where f.id=x.id and f.restaurant_id=v_restaurant_id))
     or exists(select 1 from unnest(p_delete_table_ids) x(id)
      where not exists(select 1 from public.salon_tables t where t.id=x.id and t.restaurant_id=v_restaurant_id)) then
    raise exception 'salon_map_conflict';
  end if;

  if exists(select 1 from public.salon_tables t where t.id=any(p_delete_table_ids)
      and (t.status<>'free'
        or exists(select 1 from public.salon_open_order_links l where l.restaurant_id=v_restaurant_id and l.table_id=t.id)
        or exists(select 1 from public.salon_service_entries s where s.restaurant_id=v_restaurant_id and s.table_id=t.id and s.status='ready')
        or exists(select 1 from public.kitchen_queue_entries k where k.restaurant_id=v_restaurant_id and k.table_id=t.id and k.status='queued'))) then
    raise exception 'salon_table_has_activity';
  end if;

  if exists(select 1 from public.salon_floors f where f.id=any(p_delete_floor_ids) and f.restaurant_id=v_restaurant_id
      and exists(select 1 from public.salon_tables t where t.floor_id=f.id and t.restaurant_id=v_restaurant_id and not (t.id=any(p_delete_table_ids)))) then
    raise exception 'salon_floor_has_tables';
  end if;

  -- Check each stored door against its selected floor's actual grid dimensions.
  for v_floor in select value from jsonb_array_elements(p_floors) loop
    v_rows := nullif(v_floor->>'grid_rows','')::integer;
    v_columns := nullif(v_floor->>'grid_columns','')::integer;
    if jsonb_typeof(coalesce(v_floor->'doors','[]'::jsonb)) is distinct from 'array' then
      raise exception 'salon_door_invalid';
    end if;
    for v_door in select value from jsonb_array_elements(coalesce(v_floor->'doors','[]'::jsonb)) loop
      v_edge := v_door->>'edge';
      v_position := nullif(v_door->>'index','')::integer;
      if v_edge is null or v_edge not in ('top','bottom','left','right') or v_position is null
         or v_position<0 or (v_edge in ('top','bottom') and v_position>=v_columns)
         or (v_edge in ('left','right') and v_position>=v_rows) then
        raise exception 'salon_door_invalid';
      end if;
    end loop;
    if (select count(*) from jsonb_array_elements(coalesce(v_floor->'doors','[]'::jsonb))) <>
       (select count(distinct concat(value->>'edge',':',value->>'index')) from jsonb_array_elements(coalesce(v_floor->'doors','[]'::jsonb))) then
      raise exception 'salon_door_invalid';
    end if;
  end loop;

  delete from public.salon_tables t where t.restaurant_id=v_restaurant_id and t.id=any(p_delete_table_ids);
  get diagnostics v_deleted_tables = row_count;
  delete from public.salon_floors f where f.restaurant_id=v_restaurant_id and f.id=any(p_delete_floor_ids);
  get diagnostics v_deleted_floors = row_count;

  -- Empty floor sets are allowed after the user explicitly removes all floors.
  if jsonb_array_length(p_floors)=0 then
    if jsonb_array_length(p_tables)<>0 then raise exception 'salon_map_payload_invalid'; end if;
  else
    perform public.salon_save_map(p_floors,p_tables);
    update public.salon_floors f
      set doors=coalesce(x.value->'doors','[]'::jsonb), updated_at=clock_timestamp()
      from jsonb_array_elements(p_floors) x(value)
      where f.restaurant_id=v_restaurant_id and f.id=(x.value->>'id')::uuid;
  end if;

  return jsonb_build_object('saved',true,'floors_deleted',v_deleted_floors,'tables_deleted',v_deleted_tables);
end;
$$;

revoke all on function public.salon_save_map_v2(jsonb,jsonb,uuid[],uuid[]) from public,anon;
grant execute on function public.salon_save_map_v2(jsonb,jsonb,uuid[],uuid[]) to authenticated;

notify pgrst,'reload schema';
