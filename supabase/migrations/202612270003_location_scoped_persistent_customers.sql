alter table public.crm_customers
  add column if not exists location_id uuid,
  add column if not exists is_able_to_campaigns boolean;

update public.crm_customers customer
set is_able_to_campaigns = customer.marketing_consent,
    location_id = coalesce(
      (
        select (array_agg(source.location_id))[1]
        from (
          select customer_order.location_id
          from public.crm_order_links link
          join public.orders customer_order
            on customer_order.id = link.order_id
           and customer_order.restaurant_id = link.restaurant_id
          where link.customer_id = customer.id
            and link.restaurant_id = customer.restaurant_id
          union all
          select task.location_id
          from public.delivery_tasks task
          where task.crm_customer_id = customer.id
            and task.restaurant_id = customer.restaurant_id
          union all
          select ephemeral.location_id
          from public.ephemeral_customers ephemeral
          where ephemeral.crm_customer_id = customer.id
            and ephemeral.restaurant_id = customer.restaurant_id
        ) source
        where source.location_id is not null
        having count(distinct source.location_id) = 1
      ),
      (
        select (array_agg(location.id))[1]
        from public.locations location
        where location.restaurant_id = customer.restaurant_id
        having count(*) = 1
      )
    )
where customer.location_id is null;

do $$
begin
  if exists (
    select 1
    from public.crm_customers
    where location_id is null
  ) then
    raise exception 'crm_customer_location_backfill_failed';
  end if;
end;
$$;

insert into public.customer_addresses (
  restaurant_id,
  crm_customer_id,
  address_name,
  formatted_address
)
select customer.restaurant_id, customer.id,
       case when exists (
         select 1
         from public.customer_addresses current_address
         where current_address.restaurant_id = customer.restaurant_id
           and current_address.crm_customer_id = customer.id
           and lower(current_address.address_name) = lower('Dirección principal')
       ) then 'Dirección ' || customer.id::text
         else 'Dirección principal'
       end,
       btrim(customer.address)
from public.crm_customers customer
where nullif(btrim(customer.address), '') is not null
  and not exists (
    select 1
    from public.customer_addresses address
    where address.restaurant_id = customer.restaurant_id
      and address.crm_customer_id = customer.id
      and lower(address.formatted_address) = lower(btrim(customer.address))
  );

alter table public.crm_customers
  alter column location_id set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.crm_customers'::regclass
      and conname = 'crm_customers_location_restaurant_fkey'
  ) then
    alter table public.crm_customers
      add constraint crm_customers_location_restaurant_fkey
      foreign key (location_id, restaurant_id)
      references public.locations(id, restaurant_id)
      on delete restrict;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.delivery_tasks'::regclass
      and conname = 'delivery_tasks_crm_customer_restaurant_fkey'
  ) then
    alter table public.delivery_tasks
      add constraint delivery_tasks_crm_customer_restaurant_fkey
      foreign key (crm_customer_id, restaurant_id)
      references public.crm_customers(id, restaurant_id)
      on delete set null (crm_customer_id);
  end if;
end;
$$;

alter table public.crm_customers
  drop column if exists email,
  drop column if exists birthday,
  drop column if exists address,
  drop column if exists tags,
  drop column if exists notes,
  drop column if exists marketing_consent,
  drop column if exists consent_at;

alter table public.crm_segments
  add column if not exists location_id uuid;

update public.crm_segments segment
set location_id = coalesce(
  (
    select (array_agg(customer.location_id))[1]
    from public.crm_customer_segments membership
    join public.crm_customers customer
      on customer.id = membership.customer_id
     and customer.restaurant_id = membership.restaurant_id
    where membership.segment_id = segment.id
      and membership.restaurant_id = segment.restaurant_id
    having count(distinct customer.location_id) = 1
  ),
  (
    select (array_agg(location.id))[1]
    from public.locations location
    where location.restaurant_id = segment.restaurant_id
    having count(*) = 1
  )
)
where segment.location_id is null;

do $$
begin
  if exists (
    select 1 from public.crm_segments where location_id is null
  ) then
    raise exception 'crm_segment_location_backfill_failed';
  end if;
end;
$$;

alter table public.crm_segments
  alter column location_id set not null;

drop index if exists public.crm_segments_restaurant_name_uidx;
create unique index crm_segments_restaurant_location_name_uidx
  on public.crm_segments(restaurant_id, location_id, lower(name));

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.crm_segments'::regclass
      and conname = 'crm_segments_location_restaurant_fkey'
  ) then
    alter table public.crm_segments
      add constraint crm_segments_location_restaurant_fkey
      foreign key (location_id, restaurant_id)
      references public.locations(id, restaurant_id)
      on delete cascade;
  end if;
end;
$$;

alter table public.crm_campaign_drafts
  add column if not exists location_id uuid;

update public.crm_campaign_drafts campaign
set location_id = coalesce(
  (
    select segment.location_id
    from public.crm_segments segment
    where segment.id = campaign.segment_id
      and segment.restaurant_id = campaign.restaurant_id
  ),
  (
    select (array_agg(location.id))[1]
    from public.locations location
    where location.restaurant_id = campaign.restaurant_id
    having count(*) = 1
  )
)
where campaign.location_id is null;

do $$
begin
  if exists (
    select 1 from public.crm_campaign_drafts where location_id is null
  ) then
    raise exception 'crm_campaign_location_backfill_failed';
  end if;
end;
$$;

alter table public.crm_campaign_drafts
  alter column location_id set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.crm_campaign_drafts'::regclass
      and conname = 'crm_campaign_drafts_location_restaurant_fkey'
  ) then
    alter table public.crm_campaign_drafts
      add constraint crm_campaign_drafts_location_restaurant_fkey
      foreign key (location_id, restaurant_id)
      references public.locations(id, restaurant_id)
      on delete cascade;
  end if;
end;
$$;

create or replace function public.crm_actor_can_access_location(p_location_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_role_key() = 'admin'
    or exists (
      select 1
      from public.accounts account
      where account.auth_user_id = auth.uid()
        and account.restaurant_id = public.current_restaurant_id()
        and account.location_id = p_location_id
        and account.is_active
    );
$$;
revoke all on function public.crm_actor_can_access_location(uuid) from public, anon, authenticated;
grant execute on function public.crm_actor_can_access_location(uuid) to authenticated;

drop policy if exists crm_customers_access on public.crm_customers;
create policy crm_customers_access on public.crm_customers
  for all to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
    and public.crm_actor_can_access_location(location_id)
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
    and public.crm_actor_can_access_location(location_id)
  );

drop policy if exists orders_crm_read on public.orders;
create policy orders_crm_read on public.orders
  for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
    and public.crm_actor_can_access_location(location_id)
  );

drop policy if exists crm_order_links_access on public.crm_order_links;
create policy crm_order_links_access on public.crm_order_links
  for all to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
    and exists (
      select 1
      from public.crm_customers customer
      where customer.id = crm_order_links.customer_id
        and customer.restaurant_id = crm_order_links.restaurant_id
        and public.crm_actor_can_access_location(customer.location_id)
    )
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
    and exists (
      select 1
      from public.crm_customers customer
      join public.orders customer_order
        on customer_order.id = crm_order_links.order_id
       and customer_order.restaurant_id = crm_order_links.restaurant_id
       and customer_order.location_id = customer.location_id
      where customer.id = crm_order_links.customer_id
        and customer.restaurant_id = crm_order_links.restaurant_id
        and public.crm_actor_can_access_location(customer.location_id)
    )
  );

drop policy if exists crm_segments_access on public.crm_segments;
create policy crm_segments_access on public.crm_segments
  for all to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
    and public.crm_actor_can_access_location(location_id)
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
    and public.crm_actor_can_access_location(location_id)
  );

drop policy if exists crm_customer_segments_access on public.crm_customer_segments;
create policy crm_customer_segments_access on public.crm_customer_segments
  for all to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
    and exists (
      select 1
      from public.crm_segments segment
      where segment.id = crm_customer_segments.segment_id
        and segment.restaurant_id = crm_customer_segments.restaurant_id
        and public.crm_actor_can_access_location(segment.location_id)
    )
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
    and exists (
      select 1
      from public.crm_segments segment
      join public.crm_customers customer
        on customer.id = crm_customer_segments.customer_id
       and customer.restaurant_id = crm_customer_segments.restaurant_id
       and customer.location_id = segment.location_id
      where segment.id = crm_customer_segments.segment_id
        and segment.restaurant_id = crm_customer_segments.restaurant_id
        and public.crm_actor_can_access_location(segment.location_id)
    )
  );

drop policy if exists customer_addresses_access on public.customer_addresses;
create policy customer_addresses_access on public.customer_addresses
  for all to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
    and (
      exists (
        select 1 from public.crm_customers customer
        where customer.id = customer_addresses.crm_customer_id
          and customer.restaurant_id = customer_addresses.restaurant_id
          and public.crm_actor_can_access_location(customer.location_id)
      )
      or exists (
        select 1 from public.ephemeral_customers customer
        where customer.id = customer_addresses.ephemeral_customer_id
          and customer.restaurant_id = customer_addresses.restaurant_id
          and public.crm_actor_can_access_location(customer.location_id)
      )
    )
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
    and (
      exists (
        select 1 from public.crm_customers customer
        where customer.id = customer_addresses.crm_customer_id
          and customer.restaurant_id = customer_addresses.restaurant_id
          and public.crm_actor_can_access_location(customer.location_id)
      )
      or exists (
        select 1 from public.ephemeral_customers customer
        where customer.id = customer_addresses.ephemeral_customer_id
          and customer.restaurant_id = customer_addresses.restaurant_id
          and public.crm_actor_can_access_location(customer.location_id)
      )
    )
  );

drop policy if exists ephemeral_customers_read on public.ephemeral_customers;
create policy ephemeral_customers_read on public.ephemeral_customers
  for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (
        (select public.workspace_has_need('crm'))
        and (select public.current_has_permission('crm'))
        and public.crm_actor_can_access_location(location_id)
      )
      or (
        public.delivery_actor_can_access_location(location_id)
        and (
          (select public.current_has_permission('orders'))
          or (select public.current_has_permission('delivery'))
        )
      )
    )
  );

drop policy if exists crm_campaign_drafts_access on public.crm_campaign_drafts;
create policy crm_campaign_drafts_access on public.crm_campaign_drafts
  for all to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
    and public.crm_actor_can_access_location(location_id)
    and (
      segment_id is null
      or exists (
        select 1 from public.crm_segments segment
        where segment.id = crm_campaign_drafts.segment_id
          and segment.restaurant_id = crm_campaign_drafts.restaurant_id
          and segment.location_id = crm_campaign_drafts.location_id
      )
    )
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
    and public.crm_actor_can_access_location(location_id)
    and (
      segment_id is null
      or exists (
        select 1 from public.crm_segments segment
        where segment.id = crm_campaign_drafts.segment_id
          and segment.restaurant_id = crm_campaign_drafts.restaurant_id
          and segment.location_id = crm_campaign_drafts.location_id
      )
    )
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
  v_location_id uuid;
  v_customer_ids uuid[] := coalesce(p_customer_ids, '{}'::uuid[]);
begin
  if auth.uid() is null
     or v_restaurant_id is null
     or not coalesce(public.workspace_has_need('crm'), false)
     or not coalesce(public.current_has_permission('crm'), false) then
    raise exception 'crm_permission_denied';
  end if;

  select segment.location_id into v_location_id
  from public.crm_segments segment
  where segment.id = p_segment_id
    and segment.restaurant_id = v_restaurant_id;
  if not found or not public.crm_actor_can_access_location(v_location_id) then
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
      select 1 from public.crm_customers customer
      where customer.id = selected.customer_id
        and customer.restaurant_id = v_restaurant_id
        and customer.location_id = v_location_id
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

  select * into v_ephemeral
  from public.ephemeral_customers
  where id = p_ephemeral_id
    and restaurant_id = v_restaurant_id
  for update;
  if not found or not public.crm_actor_can_access_location(v_ephemeral.location_id) then
    raise exception 'crm_ephemeral_customer_not_found';
  end if;
  if v_ephemeral.crm_customer_id is not null then
    return v_ephemeral.crm_customer_id;
  end if;

  insert into public.crm_customers(restaurant_id, location_id, full_name, phone, is_able_to_campaigns)
  values (v_restaurant_id, v_ephemeral.location_id, v_ephemeral.full_name, v_ephemeral.phone, null)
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

create or replace function public.delivery_list_saved_customers(p_location_id uuid)
returns table(id uuid, full_name text, phone text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid;
begin
  v_restaurant_id := public.delivery_assert_actor(p_location_id, true);
  if not coalesce(public.workspace_has_need('crm'), false) then
    raise exception 'crm_workspace_not_enabled';
  end if;

  return query
  select customer.id, customer.full_name, customer.phone
  from public.crm_customers customer
  where customer.restaurant_id = v_restaurant_id
    and customer.location_id = p_location_id
  order by customer.full_name, customer.id;
end;
$$;

create or replace function public.delivery_list_saved_customer_addresses(
  p_location_id uuid,
  p_customer_id uuid
)
returns table(
  id uuid,
  address_name text,
  formatted_address text,
  reference text,
  latitude double precision,
  longitude double precision,
  geoapify_place_id text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid;
begin
  v_restaurant_id := public.delivery_assert_actor(p_location_id, true);
  if not coalesce(public.workspace_has_need('crm'), false) then
    raise exception 'crm_workspace_not_enabled';
  end if;
  if not exists (
    select 1 from public.crm_customers customer
    where customer.id = p_customer_id
      and customer.restaurant_id = v_restaurant_id
      and customer.location_id = p_location_id
  ) then
    raise exception 'crm_customer_not_found';
  end if;

  return query
  select address.id, address.address_name, address.formatted_address,
         address.reference, address.latitude, address.longitude, address.geoapify_place_id
  from public.customer_addresses address
  where address.restaurant_id = v_restaurant_id
    and address.crm_customer_id = p_customer_id
  order by address.address_name, address.id;
end;
$$;

create or replace function public.delivery_create_manual_task_with_customer(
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
  p_geoapify_place_id text,
  p_crm_customer_id uuid,
  p_customer_address_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid;
  v_customer public.crm_customers%rowtype;
  v_address public.customer_addresses%rowtype;
  v_task_id uuid;
  v_temporary_address_id uuid;
  v_temporary_customer_id uuid;
begin
  v_restaurant_id := public.delivery_assert_actor(p_location_id, true);
  if p_crm_customer_id is null then
    if p_customer_address_id is not null then
      raise exception 'crm_customer_not_found';
    end if;
    return public.delivery_create_manual_task_with_address(
      p_location_id, p_customer_name, p_customer_phone, p_delivery_address,
      p_address_reference, p_expected_order, p_order_note, p_address_name,
      p_latitude, p_longitude, p_geoapify_place_id
    );
  end if;
  if not coalesce(public.workspace_has_need('crm'), false) then
    raise exception 'crm_workspace_not_enabled';
  end if;

  select * into v_customer
  from public.crm_customers customer
  where customer.id = p_crm_customer_id
    and customer.restaurant_id = v_restaurant_id
    and customer.location_id = p_location_id;
  if not found then
    raise exception 'crm_customer_not_found';
  end if;

  if p_customer_address_id is not null then
    select * into v_address
    from public.customer_addresses address
    where address.id = p_customer_address_id
      and address.restaurant_id = v_restaurant_id
      and address.crm_customer_id = v_customer.id;
    if not found then
      raise exception 'crm_customer_address_not_found';
    end if;
  end if;

  v_task_id := public.delivery_create_manual_task_with_address(
    p_location_id,
    v_customer.full_name,
    v_customer.phone,
    coalesce(v_address.formatted_address, p_delivery_address),
    coalesce(v_address.reference, p_address_reference),
    p_expected_order,
    p_order_note,
    coalesce(v_address.address_name, p_address_name),
    coalesce(v_address.latitude, p_latitude),
    coalesce(v_address.longitude, p_longitude),
    coalesce(v_address.geoapify_place_id, p_geoapify_place_id)
  );

  select task.customer_id, task.address_id into v_temporary_customer_id, v_temporary_address_id
  from public.delivery_tasks task
  where task.id = v_task_id
    and task.restaurant_id = v_restaurant_id
  for update;

  if p_customer_address_id is not null then
    delete from public.customer_addresses
    where id = v_temporary_address_id
      and restaurant_id = v_restaurant_id;
    update public.delivery_tasks
    set customer_id = null,
        crm_customer_id = v_customer.id,
        address_id = v_address.id,
        customer_name_snapshot = v_customer.full_name,
        customer_phone_snapshot = v_customer.phone,
        delivery_address = v_address.formatted_address,
        address_reference = case
          when v_address.latitude is null then v_address.reference
          else 'bnw-location-v1:' || pg_catalog.jsonb_build_object(
            'reference', v_address.reference,
            'location', pg_catalog.jsonb_build_object(
              'lat', v_address.latitude,
              'lng', v_address.longitude,
              'placeId', v_address.geoapify_place_id
            )
          )::text
        end,
        updated_at = now()
    where id = v_task_id
      and restaurant_id = v_restaurant_id;
  else
    update public.customer_addresses
    set ephemeral_customer_id = null,
        crm_customer_id = v_customer.id,
        updated_at = now()
    where id = v_temporary_address_id
      and restaurant_id = v_restaurant_id;
    update public.delivery_tasks
    set customer_id = null,
        crm_customer_id = v_customer.id,
        customer_name_snapshot = v_customer.full_name,
        customer_phone_snapshot = v_customer.phone,
        updated_at = now()
    where id = v_task_id
      and restaurant_id = v_restaurant_id;
  end if;

  delete from public.ephemeral_customer_links
  where restaurant_id = v_restaurant_id
    and customer_id = v_temporary_customer_id;
  delete from public.ephemeral_customers
  where id = v_temporary_customer_id
    and restaurant_id = v_restaurant_id;

  return v_task_id;
end;
$$;

revoke all on function public.delivery_list_saved_customers(uuid),
  public.delivery_list_saved_customer_addresses(uuid, uuid),
  public.delivery_create_manual_task_with_customer(
    uuid, text, text, text, text, jsonb, text, text, double precision, double precision, text, uuid, uuid
  )
from public, anon, authenticated;
grant execute on function public.delivery_list_saved_customers(uuid),
  public.delivery_list_saved_customer_addresses(uuid, uuid),
  public.delivery_create_manual_task_with_customer(
    uuid, text, text, text, text, jsonb, text, text, double precision, double precision, text, uuid, uuid
  )
to authenticated;

notify pgrst, 'reload schema';
