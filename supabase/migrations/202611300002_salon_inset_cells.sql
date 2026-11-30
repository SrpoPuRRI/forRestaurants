-- Persist boundary cells that are hidden from the dining-room map.
-- Doors are stored as cell-side segments so they follow the visible perimeter.
alter table public.salon_floors
  add column if not exists inset_cells jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.salon_floors'::regclass and conname='salon_floors_inset_cells_array_check'
  ) then
    alter table public.salon_floors
      add constraint salon_floors_inset_cells_array_check check (jsonb_typeof(inset_cells)='array');
  end if;
end;
$$;

create or replace function public.salon_save_map_v3(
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
  v_cell jsonb;
  v_door jsonb;
  v_row integer;
  v_column integer;
  v_rows integer;
  v_columns integer;
  v_span integer;
  v_side text;
  v_offset integer;
  v_neighbor_row integer;
  v_neighbor_column integer;
  v_segment_row integer;
  v_segment_column integer;
  v_clean_floors jsonb;
begin
  v_restaurant_id := public.workspace_assert_actor('salon');
  if not public.workspace_can_edit_salon_map() then raise exception 'salon_map_permission_denied'; end if;
  if jsonb_typeof(p_floors) is distinct from 'array' or jsonb_typeof(p_tables) is distinct from 'array'
     or p_delete_floor_ids is null or p_delete_table_ids is null then raise exception 'salon_map_payload_invalid'; end if;

  for v_floor in select value from jsonb_array_elements(p_floors) loop
    v_rows := nullif(v_floor->>'grid_rows','')::integer;
    v_columns := nullif(v_floor->>'grid_columns','')::integer;
    if jsonb_typeof(coalesce(v_floor->'inset_cells','[]'::jsonb)) is distinct from 'array'
       or jsonb_typeof(coalesce(v_floor->'doors','[]'::jsonb)) is distinct from 'array' then
      raise exception 'salon_boundary_invalid';
    end if;
    for v_cell in select value from jsonb_array_elements(coalesce(v_floor->'inset_cells','[]'::jsonb)) loop
      v_row := nullif(v_cell->>'row','')::integer;
      v_column := nullif(v_cell->>'column','')::integer;
      if v_row is null or v_column is null or v_row not between 0 and v_rows-1 or v_column not between 0 and v_columns-1 then
        raise exception 'salon_boundary_invalid';
      end if;
      if not (
        v_row=0 or v_row=v_rows-1 or v_column=0 or v_column=v_columns-1
        or exists(select 1 from jsonb_array_elements(coalesce(v_floor->'inset_cells','[]'::jsonb)) n
          where ((n.value->>'row')::integer=v_row-1 and (n.value->>'column')::integer=v_column)
             or ((n.value->>'row')::integer=v_row+1 and (n.value->>'column')::integer=v_column)
             or ((n.value->>'row')::integer=v_row and (n.value->>'column')::integer=v_column-1)
             or ((n.value->>'row')::integer=v_row and (n.value->>'column')::integer=v_column+1))
      ) then raise exception 'salon_boundary_invalid'; end if;
    end loop;
    if (select count(*) from jsonb_array_elements(coalesce(v_floor->'inset_cells','[]'::jsonb))) <>
       (select count(distinct concat(value->>'row',':',value->>'column')) from jsonb_array_elements(coalesce(v_floor->'inset_cells','[]'::jsonb))) then
      raise exception 'salon_boundary_invalid';
    end if;
    if exists(select 1 from generate_series(0,v_rows-1) as gr(value)
      where (select count(*) from jsonb_array_elements(coalesce(v_floor->'inset_cells','[]'::jsonb)) as cells(value) where (cells.value->>'row')::integer=gr.value)=v_columns)
       or exists(select 1 from generate_series(0,v_columns-1) as gc(value)
      where (select count(*) from jsonb_array_elements(coalesce(v_floor->'inset_cells','[]'::jsonb)) as cells(value) where (cells.value->>'column')::integer=gc.value)=v_rows) then
      raise exception 'salon_boundary_invalid';
    end if;
    for v_door in select value from jsonb_array_elements(coalesce(v_floor->'doors','[]'::jsonb)) loop
      v_row := nullif(v_door->>'row','')::integer;
      v_column := nullif(v_door->>'column','')::integer;
      v_side := v_door->>'side';
      v_span := coalesce(nullif(v_door->>'span','')::integer,1);
      if v_row is null or v_column is null or v_side is null or v_side not in ('top','right','bottom','left') or v_span not between 1 and 30 then
        raise exception 'salon_door_invalid';
      end if;
      for v_offset in 0..v_span-1 loop
        v_segment_row := v_row + case when v_side in ('left','right') then v_offset else 0 end;
        v_segment_column := v_column + case when v_side in ('top','bottom') then v_offset else 0 end;
        if v_side in ('top','bottom') then v_neighbor_row:=v_segment_row+case when v_side='top' then -1 else 1 end; v_neighbor_column:=v_segment_column;
        else v_neighbor_row:=v_segment_row; v_neighbor_column:=v_segment_column+case when v_side='left' then -1 else 1 end; end if;
        if v_segment_row not between 0 and v_rows-1 or v_segment_column not between 0 and v_columns-1
           or v_neighbor_row between 0 and v_rows-1 and v_neighbor_column between 0 and v_columns-1
             and not exists(select 1 from jsonb_array_elements(coalesce(v_floor->'inset_cells','[]'::jsonb)) i
               where (i.value->>'row')::integer=v_neighbor_row and (i.value->>'column')::integer=v_neighbor_column) then
          raise exception 'salon_door_invalid';
        end if;
        if exists(select 1 from jsonb_array_elements(p_tables) t
          where t.value->>'floor_id'=v_floor->>'id'
            and v_segment_row >= (t.value->>'grid_row')::integer
            and v_segment_row < (t.value->>'grid_row')::integer+(t.value->>'row_span')::integer
            and v_segment_column >= (t.value->>'grid_column')::integer
            and v_segment_column < (t.value->>'grid_column')::integer+(t.value->>'column_span')::integer) then
          raise exception 'salon_door_invalid';
        end if;
      end loop;
    end loop;
    if exists(select 1 from jsonb_array_elements(p_tables) t
      cross join jsonb_array_elements(coalesce(v_floor->'inset_cells','[]'::jsonb)) i
      where t.value->>'floor_id'=v_floor->>'id'
        and (i.value->>'row')::integer >= (t.value->>'grid_row')::integer
        and (i.value->>'row')::integer < (t.value->>'grid_row')::integer+(t.value->>'row_span')::integer
        and (i.value->>'column')::integer >= (t.value->>'grid_column')::integer
        and (i.value->>'column')::integer < (t.value->>'grid_column')::integer+(t.value->>'column_span')::integer) then
      raise exception 'salon_boundary_invalid';
    end if;
  end loop;

  if exists(
    select 1
    from jsonb_array_elements(p_floors) f(value)
    cross join lateral jsonb_array_elements(coalesce(f.value->'doors','[]'::jsonb)) d(value)
    cross join lateral generate_series(0,coalesce(nullif(d.value->>'span','')::integer,1)-1) s(n)
    group by f.value->>'id',
      (d.value->>'row')::integer + case when d.value->>'side' in ('left','right') then s.n else 0 end,
      (d.value->>'column')::integer + case when d.value->>'side' in ('top','bottom') then s.n else 0 end,
      d.value->>'side'
    having count(*)>1
  ) then raise exception 'salon_door_invalid'; end if;

  -- Let the existing atomic map saver handle tables, permissions and deletions;
  -- then store the new perimeter data in the same transaction.
  select coalesce(jsonb_agg((value - 'inset_cells' - 'doors') || jsonb_build_object('doors','[]'::jsonb)), '[]'::jsonb)
    into v_clean_floors from jsonb_array_elements(p_floors);
  perform public.salon_save_map_v2(v_clean_floors,p_tables,p_delete_floor_ids,p_delete_table_ids);
  update public.salon_floors f
    set doors=coalesce(x.value->'doors','[]'::jsonb), inset_cells=coalesce(x.value->'inset_cells','[]'::jsonb), updated_at=clock_timestamp()
    from jsonb_array_elements(p_floors) x(value)
    where f.restaurant_id=v_restaurant_id and f.id=(x.value->>'id')::uuid;
  return jsonb_build_object('saved',true);
end;
$$;

revoke all on function public.salon_save_map_v3(jsonb,jsonb,uuid[],uuid[]) from public,anon;
grant execute on function public.salon_save_map_v3(jsonb,jsonb,uuid[],uuid[]) to authenticated;

notify pgrst,'reload schema';
