-- Save a complete Salon map as one transaction. The browser edits a local draft;
-- this RPC validates and persists it atomically only after the user presses Save.

alter table public.salon_tables drop constraint if exists salon_tables_restaurant_id_table_number_key;
alter table public.salon_tables add constraint salon_tables_restaurant_id_table_number_key
  unique(restaurant_id,table_number) deferrable initially deferred;

create or replace function public.salon_save_map(p_floors jsonb,p_tables jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid;
  v_floor jsonb;
  v_table jsonb;
  v_id uuid;
  v_floor_id uuid;
  v_name text;
  v_rows integer;
  v_columns integer;
  v_table_number integer;
  v_row integer;
  v_column integer;
  v_row_span integer;
  v_column_span integer;
  v_existing public.salon_tables%rowtype;
  v_new_floors integer := 0;
  v_new_tables integer := 0;
begin
  v_restaurant_id := public.workspace_assert_actor('salon');
  if not public.workspace_can_edit_salon_map() then raise exception 'salon_map_permission_denied'; end if;
  if jsonb_typeof(p_floors) is distinct from 'array' or jsonb_typeof(p_tables) is distinct from 'array'
     or jsonb_array_length(p_floors)=0 then raise exception 'salon_map_payload_invalid'; end if;
  set constraints salon_tables_restaurant_id_table_number_key deferred;

  -- Serialize map edits against one another and against table occupancy changes.
  perform 1 from public.restaurants r where r.id=v_restaurant_id for update;
  perform 1 from public.salon_floors f where f.restaurant_id=v_restaurant_id order by f.id for update;
  perform 1 from public.salon_tables t where t.restaurant_id=v_restaurant_id order by t.id for update;

  if (select count(*) from jsonb_array_elements(p_floors)) <>
     (select count(distinct value->>'id') from jsonb_array_elements(p_floors))
     or (select count(*) from jsonb_array_elements(p_tables)) <>
     (select count(distinct value->>'id') from jsonb_array_elements(p_tables)) then
    raise exception 'salon_map_conflict';
  end if;

  -- Never interpret an omitted existing row as a deletion.
  if exists(select 1 from public.salon_floors f where f.restaurant_id=v_restaurant_id and not exists(
      select 1 from jsonb_array_elements(p_floors) x where x.value->>'id'=f.id::text))
     or exists(select 1 from public.salon_tables t where t.restaurant_id=v_restaurant_id and not exists(
      select 1 from jsonb_array_elements(p_tables) x where x.value->>'id'=t.id::text)) then
    raise exception 'salon_map_conflict';
  end if;

  if (select count(*) from jsonb_array_elements(p_floors)) <>
     (select count(distinct lower(btrim(value->>'name'))) from jsonb_array_elements(p_floors)) then
    raise exception 'salon_floor_name_taken';
  end if;

  for v_floor in select value from jsonb_array_elements(p_floors) loop
    v_id := (v_floor->>'id')::uuid;
    v_name := btrim(coalesce(v_floor->>'name',''));
    v_rows := nullif(v_floor->>'grid_rows','')::integer;
    v_columns := nullif(v_floor->>'grid_columns','')::integer;
    if v_name='' or length(v_name)>40 or v_rows is null or v_rows not between 3 and 30
       or v_columns is null or v_columns not between 3 and 30
       or nullif(v_floor->>'sort_order','') is null
       or (v_floor->>'seat_count') is not null and (v_floor->>'seat_count')::integer not between 0 and 500
       or jsonb_typeof(v_floor->'row_sizes') is distinct from 'array'
       or jsonb_typeof(v_floor->'column_sizes') is distinct from 'array'
       or jsonb_array_length(v_floor->'row_sizes')<>v_rows
       or jsonb_array_length(v_floor->'column_sizes')<>v_columns
       or exists(select 1 from jsonb_array_elements(v_floor->'row_sizes') s(value)
          where jsonb_typeof(s.value)<>'number' or (s.value #>> '{}')::numeric not between 0.5 and 4)
       or exists(select 1 from jsonb_array_elements(v_floor->'column_sizes') s(value)
          where jsonb_typeof(s.value)<>'number' or (s.value #>> '{}')::numeric not between 0.5 and 4) then
      raise exception 'salon_floor_dimensions_invalid';
    end if;
    if exists(select 1 from public.salon_floors f where f.id=v_id and f.restaurant_id<>v_restaurant_id) then
      raise exception 'salon_map_conflict';
    end if;
  end loop;

  if exists(select 1 from public.salon_floors f where f.restaurant_id=v_restaurant_id and exists(
      select 1 from jsonb_array_elements(p_floors) x where lower(btrim(x.value->>'name'))=lower(btrim(f.name)) and x.value->>'id'<>f.id::text)) then
    raise exception 'salon_floor_name_taken';
  end if;

  if (select count(*) from jsonb_array_elements(p_tables)) <>
     (select count(distinct (value->>'table_number')::integer) from jsonb_array_elements(p_tables)) then
    raise exception 'salon_table_number_taken';
  end if;

  for v_table in select value from jsonb_array_elements(p_tables) loop
    v_id := (v_table->>'id')::uuid;
    v_floor_id := (v_table->>'floor_id')::uuid;
    v_table_number := nullif(v_table->>'table_number','')::integer;
    v_row := nullif(v_table->>'grid_row','')::integer;
    v_column := nullif(v_table->>'grid_column','')::integer;
    v_row_span := nullif(v_table->>'row_span','')::integer;
    v_column_span := nullif(v_table->>'column_span','')::integer;
    select (x.value->>'grid_rows')::integer,(x.value->>'grid_columns')::integer
      into v_rows,v_columns from jsonb_array_elements(p_floors) x where x.value->>'id'=v_floor_id::text;
    if not found or v_table_number is null or v_table_number not between 1 and 100
       or v_row is null or v_row<0 or v_column is null or v_column<0
       or v_row_span is null or v_row_span not between 1 and 10
       or v_column_span is null or v_column_span not between 1 and 10
       or v_row+v_row_span>v_rows or v_column+v_column_span>v_columns then
      raise exception 'salon_table_dimensions_invalid';
    end if;
    if exists(select 1 from public.salon_tables t where t.id=v_id and t.restaurant_id<>v_restaurant_id) then
      raise exception 'salon_map_conflict';
    end if;
    select * into v_existing from public.salon_tables t where t.id=v_id and t.restaurant_id=v_restaurant_id;
    if found and v_existing.status='occupied' and (
      v_existing.floor_id is distinct from v_floor_id or v_existing.table_number is distinct from v_table_number
      or v_existing.grid_row is distinct from v_row or v_existing.grid_column is distinct from v_column
      or v_existing.row_span is distinct from v_row_span or v_existing.column_span is distinct from v_column_span
      or v_existing.fusion_group_id is distinct from nullif(v_table->>'fusion_group_id','')::uuid
    ) then raise exception 'salon_table_in_use'; end if;
  end loop;

  if exists(
    with draft as (
      select (value->>'id')::uuid as id,(value->>'floor_id')::uuid as floor_id,
        (value->>'table_number')::integer as table_number,(value->>'grid_row')::integer as grid_row,
        (value->>'grid_column')::integer as grid_column,(value->>'row_span')::integer as row_span,
        (value->>'column_span')::integer as column_span
      from jsonb_array_elements(p_tables)
    )
    select 1 from draft a join draft b on a.id<b.id and a.floor_id=b.floor_id
      and a.grid_row<b.grid_row+b.row_span and a.grid_row+a.row_span>b.grid_row
      and a.grid_column<b.grid_column+b.column_span and a.grid_column+a.column_span>b.grid_column
  ) then raise exception 'salon_map_conflict'; end if;

  for v_floor in select value from jsonb_array_elements(p_floors) loop
    v_id := (v_floor->>'id')::uuid;
    if exists(select 1 from public.salon_floors f where f.id=v_id and f.restaurant_id=v_restaurant_id) then
      update public.salon_floors f set name=btrim(v_floor->>'name'),sort_order=(v_floor->>'sort_order')::integer,
        grid_rows=(v_floor->>'grid_rows')::smallint,grid_columns=(v_floor->>'grid_columns')::smallint,
        seat_count=nullif(v_floor->>'seat_count','')::smallint,row_sizes=v_floor->'row_sizes',
        column_sizes=v_floor->'column_sizes',updated_at=clock_timestamp()
      where f.id=v_id and f.restaurant_id=v_restaurant_id;
    else
      insert into public.salon_floors(id,restaurant_id,name,sort_order,grid_rows,grid_columns,seat_count,row_sizes,column_sizes)
      values(v_id,v_restaurant_id,btrim(v_floor->>'name'),(v_floor->>'sort_order')::integer,
        (v_floor->>'grid_rows')::smallint,(v_floor->>'grid_columns')::smallint,
        nullif(v_floor->>'seat_count','')::smallint,v_floor->'row_sizes',v_floor->'column_sizes');
      v_new_floors:=v_new_floors+1;
    end if;
  end loop;

  for v_table in select value from jsonb_array_elements(p_tables) loop
    v_id := (v_table->>'id')::uuid;
    v_floor_id := (v_table->>'floor_id')::uuid;
    if exists(select 1 from public.salon_tables t where t.id=v_id and t.restaurant_id=v_restaurant_id) then
      update public.salon_tables t set floor_id=v_floor_id,table_number=(v_table->>'table_number')::smallint,
        grid_row=(v_table->>'grid_row')::smallint,grid_column=(v_table->>'grid_column')::smallint,
        row_span=(v_table->>'row_span')::smallint,column_span=(v_table->>'column_span')::smallint,
        fusion_group_id=nullif(v_table->>'fusion_group_id','')::uuid,updated_at=clock_timestamp()
      where t.id=v_id and t.restaurant_id=v_restaurant_id and t.status='free';
    else
      insert into public.salon_tables(id,restaurant_id,floor_id,table_number,grid_row,grid_column,row_span,column_span,fusion_group_id)
      values(v_id,v_restaurant_id,v_floor_id,(v_table->>'table_number')::smallint,(v_table->>'grid_row')::smallint,
        (v_table->>'grid_column')::smallint,(v_table->>'row_span')::smallint,(v_table->>'column_span')::smallint,
        nullif(v_table->>'fusion_group_id','')::uuid);
      v_new_tables:=v_new_tables+1;
    end if;
  end loop;

  return jsonb_build_object('saved',true,'floors_created',v_new_floors,'tables_created',v_new_tables);
end;
$$;

revoke all on function public.salon_save_map(jsonb,jsonb) from public,anon;
grant execute on function public.salon_save_map(jsonb,jsonb) to authenticated;

notify pgrst,'reload schema';
