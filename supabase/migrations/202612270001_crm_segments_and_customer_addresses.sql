create table if not exists public.crm_segments (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  description text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, restaurant_id)
);
create unique index if not exists crm_segments_restaurant_name_uidx
  on public.crm_segments(restaurant_id, lower(name));

create table if not exists public.crm_customer_segments (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  segment_id uuid not null,
  customer_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (restaurant_id, segment_id, customer_id),
  foreign key (segment_id, restaurant_id)
    references public.crm_segments(id, restaurant_id) on delete cascade,
  foreign key (customer_id, restaurant_id)
    references public.crm_customers(id, restaurant_id) on delete cascade
);
create index if not exists crm_customer_segments_customer_idx
  on public.crm_customer_segments(restaurant_id, customer_id);

create table if not exists public.customer_addresses (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  crm_customer_id uuid,
  ephemeral_customer_id uuid,
  address_name text not null check (btrim(address_name) <> ''),
  formatted_address text not null check (btrim(formatted_address) <> ''),
  reference text not null default '',
  latitude double precision,
  longitude double precision,
  geoapify_place_id text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, restaurant_id),
  foreign key (crm_customer_id, restaurant_id)
    references public.crm_customers(id, restaurant_id) on delete cascade,
  foreign key (ephemeral_customer_id, restaurant_id)
    references public.ephemeral_customers(id, restaurant_id) on delete cascade,
  check ((crm_customer_id is not null) <> (ephemeral_customer_id is not null)),
  check (
    (latitude is null and longitude is null)
    or (
      latitude between -90 and 90
      and longitude between -180 and 180
    )
  )
);
create index if not exists customer_addresses_crm_customer_idx
  on public.customer_addresses(restaurant_id, crm_customer_id)
  where crm_customer_id is not null;
create index if not exists customer_addresses_ephemeral_customer_idx
  on public.customer_addresses(restaurant_id, ephemeral_customer_id)
  where ephemeral_customer_id is not null;
create unique index if not exists customer_addresses_crm_name_uidx
  on public.customer_addresses(restaurant_id, crm_customer_id, lower(address_name))
  where crm_customer_id is not null;
create unique index if not exists customer_addresses_ephemeral_name_uidx
  on public.customer_addresses(restaurant_id, ephemeral_customer_id, lower(address_name))
  where ephemeral_customer_id is not null;
alter table public.delivery_tasks
  add column if not exists address_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.delivery_tasks'::regclass
      and conname = 'delivery_tasks_address_id_restaurant_id_fkey'
  ) then
    alter table public.delivery_tasks
      add constraint delivery_tasks_address_id_restaurant_id_fkey
      foreign key (address_id, restaurant_id)
      references public.customer_addresses(id, restaurant_id)
      on delete set null (address_id);
  end if;
end;
$$;
create index if not exists delivery_tasks_address_idx
  on public.delivery_tasks(restaurant_id, address_id)
  where address_id is not null;

alter table public.crm_campaign_drafts
  add column if not exists segment_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.crm_campaign_drafts'::regclass
      and conname = 'crm_campaign_drafts_segment_id_restaurant_id_fkey'
  ) then
    alter table public.crm_campaign_drafts
      add constraint crm_campaign_drafts_segment_id_restaurant_id_fkey
      foreign key (segment_id, restaurant_id)
      references public.crm_segments(id, restaurant_id)
      on delete set null (segment_id);
  end if;
end;
$$;

alter table public.crm_segments enable row level security;
alter table public.crm_customer_segments enable row level security;
alter table public.customer_addresses enable row level security;

revoke all on table
  public.crm_segments,
  public.crm_customer_segments,
  public.customer_addresses
from public, anon, authenticated;
grant select, insert, update, delete on table
  public.crm_segments
to authenticated;
grant select on table
  public.crm_customer_segments,
  public.customer_addresses
to authenticated;
grant all on table
  public.crm_segments,
  public.crm_customer_segments,
  public.customer_addresses
to service_role;

drop policy if exists crm_segments_access on public.crm_segments;
create policy crm_segments_access on public.crm_segments
  for all to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
  );

drop policy if exists crm_customer_segments_access on public.crm_customer_segments;
create policy crm_customer_segments_access on public.crm_customer_segments
  for all to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
  );

drop policy if exists customer_addresses_access on public.customer_addresses;
create policy customer_addresses_access on public.customer_addresses
  for all to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
  );

create or replace function public.crm_set_segment_members(
  p_segment_id uuid,
  p_customer_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_customer_ids uuid[] := coalesce(p_customer_ids, '{}'::uuid[]);
begin
  if auth.uid() is null
     or v_restaurant_id is null
     or not coalesce(public.workspace_has_need('crm'), false)
     or not coalesce(public.current_has_permission('crm'), false) then
    raise exception 'crm_permission_denied';
  end if;
  if not exists (
    select 1 from public.crm_segments
    where id = p_segment_id and restaurant_id = v_restaurant_id
  ) then
    raise exception 'crm_segment_not_found';
  end if;
  if cardinality(v_customer_ids) <> (
    select count(distinct selected.customer_id)
    from unnest(v_customer_ids) as selected(customer_id)
  ) then
    raise exception 'crm_segment_duplicate_customer';
  end if;
  if exists (
    select 1
    from unnest(v_customer_ids) as selected(customer_id)
    where not exists (
      select 1 from public.crm_customers
      where id = selected.customer_id
        and restaurant_id = v_restaurant_id
    )
  ) then
    raise exception 'crm_customer_not_found';
  end if;

  delete from public.crm_customer_segments
  where restaurant_id = v_restaurant_id
    and segment_id = p_segment_id;

  insert into public.crm_customer_segments(restaurant_id, segment_id, customer_id)
  select v_restaurant_id, p_segment_id, selected.customer_id
  from unnest(v_customer_ids) as selected(customer_id);
end;
$$;
revoke all on function public.crm_set_segment_members(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.crm_set_segment_members(uuid, uuid[]) to authenticated;

create or replace function public.crm_convert_customer(p_ephemeral_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_ephemeral public.ephemeral_customers%rowtype;
  v_customer_id uuid;
begin
  if auth.uid() is null
     or v_restaurant_id is null
     or not coalesce(public.workspace_has_need('crm'), false)
     or not coalesce(public.current_has_permission('crm'), false) then
    raise exception 'crm_permission_denied';
  end if;

  select *
  into v_ephemeral
  from public.ephemeral_customers
  where id = p_ephemeral_id
    and restaurant_id = v_restaurant_id
  for update;

  if not found then
    raise exception 'crm_ephemeral_customer_not_found';
  end if;
  if v_ephemeral.crm_customer_id is not null then
    return v_ephemeral.crm_customer_id;
  end if;

  insert into public.crm_customers(restaurant_id, full_name, phone)
  values (v_restaurant_id, v_ephemeral.full_name, v_ephemeral.phone)
  returning id into v_customer_id;

  update public.ephemeral_customers
  set crm_customer_id = v_customer_id
  where id = v_ephemeral.id
    and restaurant_id = v_restaurant_id
    and crm_customer_id is null;

  update public.delivery_tasks
  set crm_customer_id = v_customer_id
  where restaurant_id = v_restaurant_id
    and customer_id = v_ephemeral.id;

  update public.customer_addresses
  set crm_customer_id = v_customer_id,
      ephemeral_customer_id = null,
      updated_at = now()
  where restaurant_id = v_restaurant_id
    and ephemeral_customer_id = v_ephemeral.id;

  return v_customer_id;
end;
$$;
revoke all on function public.crm_convert_customer(uuid) from public, anon, authenticated;
grant execute on function public.crm_convert_customer(uuid) to authenticated;

create or replace function public.delivery_create_manual_task_with_address(
  p_location_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_address text,
  p_address_reference text,
  p_expected_order jsonb,
  p_order_note text,
  p_address_name text,
  p_latitude double precision,
  p_longitude double precision,
  p_geoapify_place_id text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task_id uuid;
  v_task public.delivery_tasks%rowtype;
  v_reference text := coalesce(btrim(p_address_reference), '');
  v_task_reference text;
  v_address_id uuid;
begin
  if nullif(btrim(p_address_name), '') is null
     or length(btrim(p_address_name)) > 80 then
    raise exception 'delivery_address_name_required';
  end if;
  if (p_latitude is null) <> (p_longitude is null)
     or (p_latitude is not null and (p_latitude not between -90 and 90
       or p_longitude not between -180 and 180)) then
    raise exception 'delivery_address_location_invalid';
  end if;

  v_task_reference := v_reference;
  if p_latitude is not null then
    v_task_reference := 'bnw-location-v1:' || jsonb_build_object(
      'reference', v_reference,
      'location', jsonb_build_object(
        'lat', p_latitude,
        'lng', p_longitude,
        'placeId', coalesce(p_geoapify_place_id, '')
      )
    )::text;
  end if;

  v_task_id := public.delivery_create_manual_task(
    p_location_id,
    p_customer_name,
    p_customer_phone,
    p_delivery_address,
    v_task_reference,
    p_expected_order,
    p_order_note
  );

  select * into strict v_task
  from public.delivery_tasks
  where id = v_task_id
    and restaurant_id = public.current_restaurant_id();

  insert into public.customer_addresses(
    restaurant_id,
    ephemeral_customer_id,
    address_name,
    formatted_address,
    reference,
    latitude,
    longitude,
    geoapify_place_id
  )
  values (
    v_task.restaurant_id,
    v_task.customer_id,
    btrim(p_address_name),
    btrim(p_delivery_address),
    v_reference,
    p_latitude,
    p_longitude,
    coalesce(p_geoapify_place_id, '')
  )
  returning id into v_address_id;

  update public.delivery_tasks
  set address_id = v_address_id
  where id = v_task_id
    and restaurant_id = v_task.restaurant_id;

  return v_task_id;
end;
$$;
revoke all on function public.delivery_create_manual_task_with_address(
  uuid, text, text, text, text, jsonb, text, text, double precision, double precision, text
) from public, anon, authenticated;
grant execute on function public.delivery_create_manual_task_with_address(
  uuid, text, text, text, text, jsonb, text, text, double precision, double precision, text
) to authenticated;
