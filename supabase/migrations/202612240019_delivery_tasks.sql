-- Delivery Tasks are independent records from POS orders.
-- First local slice: manual employee Tasks, explicit POS-order link, and readiness.

alter table public.restaurants
  add column if not exists delivery_ready_payment_requirement text not null default 'paid'
    check (delivery_ready_payment_requirement in ('open','paid'));

create table if not exists public.ephemeral_customers (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  location_id uuid not null,
  full_name text not null check (btrim(full_name) <> ''),
  phone text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (id, restaurant_id),
  foreign key (location_id, restaurant_id) references public.locations(id, restaurant_id) on delete restrict
);

-- Generic references let Delivery and future Salon reservations share an ephemeral
-- customer without making either module own the customer record.
create table if not exists public.ephemeral_customer_links (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  customer_id uuid not null,
  owner_type text not null check (owner_type in ('delivery_task','salon_reservation')),
  owner_id uuid not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (restaurant_id, owner_type, owner_id),
  foreign key (customer_id, restaurant_id) references public.ephemeral_customers(id, restaurant_id) on delete cascade
);

create table if not exists public.delivery_tasks (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  location_id uuid not null,
  customer_id uuid,
  customer_name_snapshot text not null,
  customer_phone_snapshot text not null default '',
  delivery_address text not null check (btrim(delivery_address) <> ''),
  address_reference text not null default '',
  expected_order jsonb not null check (jsonb_typeof(expected_order) = 'array' and jsonb_array_length(expected_order) > 0),
  order_note text not null default '',
  source_mode text not null default 'employee_manual_no_crm'
    check (source_mode in ('provider_auto','employee_manual_no_crm','employee_manual_crm','ai_manual_crm')),
  status text not null default 'waiting_order'
    check (status in ('waiting_order','order_linked','ready_for_delivery','in_delivery','completed','cancelled')),
  linked_open_order_id uuid,
  created_by uuid,
  created_by_name_snapshot text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ready_at timestamptz,
  ready_by uuid,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  unique (id, restaurant_id),
  unique (linked_open_order_id),
  foreign key (location_id, restaurant_id) references public.locations(id, restaurant_id) on delete restrict,
  foreign key (customer_id, restaurant_id) references public.ephemeral_customers(id, restaurant_id) on delete set null (customer_id),
  foreign key (linked_open_order_id, restaurant_id) references public.open_orders(id, restaurant_id) on delete restrict
);

create table if not exists public.delivery_task_events (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  task_id uuid not null,
  event_key text not null check (event_key in ('task_created','order_linked','order_unlinked','ready_marked','ready_automatically','task_completed','task_cancelled')),
  actor_id uuid,
  occurred_at timestamptz not null default now(),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  foreign key (task_id, restaurant_id) references public.delivery_tasks(id, restaurant_id) on delete cascade
);

create index if not exists delivery_tasks_active_idx
  on public.delivery_tasks(restaurant_id, location_id, created_at desc)
  where status not in ('completed','cancelled');
create index if not exists delivery_task_events_task_idx
  on public.delivery_task_events(task_id, occurred_at desc);
create index if not exists ephemeral_customer_links_active_idx
  on public.ephemeral_customer_links(customer_id) where is_active;

alter table public.ephemeral_customers enable row level security;
alter table public.ephemeral_customer_links enable row level security;
alter table public.delivery_tasks enable row level security;
alter table public.delivery_task_events enable row level security;

create or replace function public.delivery_actor_can_access_location(p_location_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.current_role_key()='admin' or exists(
    select 1 from public.accounts a
    where a.auth_user_id=auth.uid() and a.restaurant_id=public.current_restaurant_id()
      and a.location_id=p_location_id and a.is_active
  );
$$;

drop policy if exists ephemeral_customers_read on public.ephemeral_customers;
create policy ephemeral_customers_read on public.ephemeral_customers for select to authenticated
  using (restaurant_id = (select public.current_restaurant_id())
    and public.delivery_actor_can_access_location(location_id)
    and ((select public.current_has_permission('orders')) or (select public.current_has_permission('delivery'))));
drop policy if exists ephemeral_customer_links_read on public.ephemeral_customer_links;
create policy ephemeral_customer_links_read on public.ephemeral_customer_links for select to authenticated
  using (restaurant_id = (select public.current_restaurant_id())
    and exists(select 1 from public.ephemeral_customers c where c.id=ephemeral_customer_links.customer_id and c.restaurant_id=ephemeral_customer_links.restaurant_id and public.delivery_actor_can_access_location(c.location_id))
    and ((select public.current_has_permission('orders')) or (select public.current_has_permission('delivery'))));
drop policy if exists delivery_tasks_read on public.delivery_tasks;
create policy delivery_tasks_read on public.delivery_tasks for select to authenticated
  using (restaurant_id = (select public.current_restaurant_id())
    and public.delivery_actor_can_access_location(location_id)
    and ((select public.current_has_permission('orders')) or (select public.current_has_permission('delivery'))));
drop policy if exists delivery_task_events_read on public.delivery_task_events;
create policy delivery_task_events_read on public.delivery_task_events for select to authenticated
  using (restaurant_id = (select public.current_restaurant_id())
    and exists(select 1 from public.delivery_tasks t where t.id=delivery_task_events.task_id and t.restaurant_id=delivery_task_events.restaurant_id and public.delivery_actor_can_access_location(t.location_id))
    and ((select public.current_has_permission('orders')) or (select public.current_has_permission('delivery'))));

revoke all on public.ephemeral_customers, public.ephemeral_customer_links, public.delivery_tasks, public.delivery_task_events from public, anon, authenticated;
grant select on public.ephemeral_customers, public.ephemeral_customer_links, public.delivery_tasks, public.delivery_task_events to authenticated;

create or replace function public.delivery_assert_actor(p_location_id uuid, p_needs_orders boolean default true)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_restaurant_id uuid := public.current_restaurant_id(); v_account_location_id uuid;
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.workspace_has_need('delivery') then raise exception 'workspace_not_enabled'; end if;
  if p_needs_orders and not public.current_has_permission('orders') then raise exception 'delivery_orders_permission_denied'; end if;
  if not p_needs_orders and not (public.current_has_permission('orders') or public.current_has_permission('delivery')) then raise exception 'delivery_permission_denied'; end if;
  if not exists(select 1 from public.locations l where l.id=p_location_id and l.restaurant_id=v_restaurant_id and l.is_active) then raise exception 'delivery_location_invalid'; end if;
  if public.current_role_key() <> 'admin' then
    select a.location_id into v_account_location_id from public.accounts a
      where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
    if not found or v_account_location_id is distinct from p_location_id then raise exception 'delivery_location_forbidden'; end if;
  end if;
  return v_restaurant_id;
end;
$$;

create or replace function public.delivery_order_matches_expected(p_restaurant_id uuid, p_expected jsonb, p_actual jsonb)
returns boolean language sql stable security definer set search_path = '' as $$
  with expected_lines as (
    select coalesce(nullif(line->>'product_id',''),lower(btrim(line->>'name'))) as item_name, sum((line->>'quantity')::integer)::integer as quantity
    from jsonb_array_elements(coalesce(p_expected,'[]'::jsonb)) as x(line)
    group by coalesce(nullif(line->>'product_id',''),lower(btrim(line->>'name')))
  ), actual_lines as (
    select coalesce(nullif(line->>'product_id',''),lower(btrim(coalesce(line->>'product_name',line->>'product_name_snapshot',line->>'name',p.name)))) as item_name,
      sum(coalesce((line->>'quantity')::integer,1))::integer as quantity
    from jsonb_array_elements(coalesce(p_actual,'[]'::jsonb)) as x(line)
    left join public.products p on p.id=nullif(line->>'product_id','')::uuid and p.restaurant_id=p_restaurant_id
    where coalesce(line->>'product_kind',line->>'line_kind',p.product_kind,'') <> 'expense'
      and coalesce(line->>'promotion_part','') <> 'discount'
    group by coalesce(nullif(line->>'product_id',''),lower(btrim(coalesce(line->>'product_name',line->>'product_name_snapshot',line->>'name',p.name))))
  )
  select exists(select 1 from expected_lines)
    and not exists(
      (select item_name,quantity from expected_lines except select item_name,quantity from actual_lines)
      union all
      (select item_name,quantity from actual_lines except select item_name,quantity from expected_lines)
    );
$$;

create or replace function public.delivery_create_manual_task(
  p_location_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_address text,
  p_address_reference text,
  p_expected_order jsonb,
  p_order_note text default ''
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_restaurant_id uuid; v_task_id uuid; v_customer_id uuid; v_actor_name text;
begin
  v_restaurant_id := public.delivery_assert_actor(p_location_id, true);
  if nullif(btrim(p_customer_name),'') is null then raise exception 'delivery_customer_name_required'; end if;
  if nullif(btrim(p_delivery_address),'') is null then raise exception 'delivery_address_required'; end if;
  if jsonb_typeof(p_expected_order) is distinct from 'array' then raise exception 'delivery_expected_order_required'; end if;
  if jsonb_array_length(p_expected_order)=0 then raise exception 'delivery_expected_order_required'; end if;
  if exists(select 1 from jsonb_array_elements(p_expected_order) as x(line)
    where jsonb_typeof(line) <> 'object' or nullif(btrim(line->>'name'),'') is null
      or coalesce(line->>'quantity','') !~ '^[0-9]+$'
      or case when coalesce(line->>'quantity','') ~ '^[0-9]+$' then (line->>'quantity')::integer else 0 end not between 1 and 15) then raise exception 'delivery_expected_order_invalid'; end if;
  if (select coalesce(sum((line->>'quantity')::integer),0) from jsonb_array_elements(p_expected_order) as x(line))>35 then raise exception 'delivery_order_item_limit'; end if;
  if exists(select 1 from jsonb_array_elements(p_expected_order) as x(line)
    where nullif(line->>'product_id','') is not null and not exists(
      select 1 from public.products p where p.id::text=line->>'product_id' and p.restaurant_id=v_restaurant_id
        and p.product_kind='standard' and p.is_active
    )) then raise exception 'delivery_expected_order_invalid'; end if;

  select coalesce(a.display_name,a.username,'Equipo') into v_actor_name from public.accounts a
    where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if v_actor_name is null then raise exception 'active_account_required'; end if;

  insert into public.ephemeral_customers(restaurant_id,location_id,full_name,phone,created_by)
  values(v_restaurant_id,p_location_id,btrim(p_customer_name),coalesce(btrim(p_customer_phone),''),auth.uid())
  returning id into v_customer_id;

  insert into public.delivery_tasks(restaurant_id,location_id,customer_id,customer_name_snapshot,customer_phone_snapshot,
    delivery_address,address_reference,expected_order,order_note,source_mode,created_by,created_by_name_snapshot)
  values(v_restaurant_id,p_location_id,v_customer_id,btrim(p_customer_name),coalesce(btrim(p_customer_phone),''),
    btrim(p_delivery_address),coalesce(btrim(p_address_reference),''),p_expected_order,coalesce(btrim(p_order_note),''),
    'employee_manual_no_crm',auth.uid(),v_actor_name)
  returning id into v_task_id;

  insert into public.ephemeral_customer_links(restaurant_id,customer_id,owner_type,owner_id)
  values(v_restaurant_id,v_customer_id,'delivery_task',v_task_id);
  insert into public.delivery_task_events(restaurant_id,task_id,event_key,actor_id)
  values(v_restaurant_id,v_task_id,'task_created',auth.uid());
  return v_task_id;
end;
$$;

create or replace function public.delivery_link_open_order(p_task_id uuid, p_open_order_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_restaurant_id uuid; v_location_id uuid; v_task public.delivery_tasks%rowtype; v_order public.open_orders%rowtype;
begin
  select location_id into v_location_id from public.delivery_tasks
    where id=p_task_id and restaurant_id=public.current_restaurant_id();
  if not found then raise exception 'delivery_task_not_found'; end if;
  v_restaurant_id := public.delivery_assert_actor(v_location_id,true);
  select * into v_task from public.delivery_tasks where id=p_task_id and restaurant_id=v_restaurant_id for update;
  if v_task.status <> 'waiting_order' then raise exception 'delivery_task_already_linked'; end if;
  select * into v_order from public.open_orders where id=p_open_order_id and restaurant_id=v_restaurant_id for update;
  if not found or v_order.location_id is distinct from v_task.location_id or v_order.status not in ('open','paid') then raise exception 'delivery_order_not_linkable'; end if;
  if exists(select 1 from public.salon_open_order_links l where l.restaurant_id=v_restaurant_id and l.open_order_id=p_open_order_id)
    then raise exception 'delivery_order_has_table'; end if;
  if not public.delivery_order_matches_expected(v_restaurant_id,v_task.expected_order,v_order.items) then raise exception 'delivery_order_does_not_match_expected'; end if;
  if exists(select 1 from public.delivery_tasks t where t.linked_open_order_id=p_open_order_id and t.id<>p_task_id) then raise exception 'delivery_order_already_linked'; end if;

  update public.delivery_tasks set linked_open_order_id=p_open_order_id,status='order_linked',updated_at=clock_timestamp()
    where id=p_task_id and restaurant_id=v_restaurant_id;
  update public.salon_service_entries set status='cancelled'
    where restaurant_id=v_restaurant_id and status='ready' and table_id is null
      and ((source_order_kind='open' and source_order_id=v_order.id)
        or (source_order_kind='paid' and source_order_id=v_order.paid_order_id));
  insert into public.delivery_task_events(restaurant_id,task_id,event_key,actor_id,details)
  values(v_restaurant_id,p_task_id,'order_linked',auth.uid(),jsonb_build_object('open_order_id',p_open_order_id));
  perform public.delivery_refresh_task_readiness(p_task_id);
end;
$$;

create or replace function public.delivery_mark_ready(p_task_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_restaurant_id uuid; v_location_id uuid; v_task public.delivery_tasks%rowtype; v_order public.open_orders%rowtype; v_requirement text;
begin
  select location_id into v_location_id from public.delivery_tasks where id=p_task_id and restaurant_id=public.current_restaurant_id();
  if not found then raise exception 'delivery_task_not_found'; end if;
  v_restaurant_id := public.delivery_assert_actor(v_location_id,true);
  select * into v_task from public.delivery_tasks where id=p_task_id and restaurant_id=v_restaurant_id for update;
  if v_task.status <> 'order_linked' or v_task.linked_open_order_id is null then raise exception 'delivery_task_not_linked'; end if;
  if public.workspace_has_need('kitchen') then raise exception 'delivery_kitchen_controls_readiness'; end if;
  select * into v_order from public.open_orders where id=v_task.linked_open_order_id and restaurant_id=v_restaurant_id for update;
  if not public.delivery_order_matches_expected(v_restaurant_id,v_task.expected_order,v_order.items) then raise exception 'delivery_order_does_not_match_expected'; end if;
  select r.delivery_ready_payment_requirement into v_requirement from public.restaurants r where r.id=v_restaurant_id;
  if v_requirement='paid' and v_order.status<>'paid' then raise exception 'delivery_payment_required'; end if;
  if v_order.status not in ('open','paid') then raise exception 'delivery_order_not_active'; end if;
  update public.delivery_tasks set status='ready_for_delivery',ready_at=clock_timestamp(),ready_by=auth.uid(),updated_at=clock_timestamp()
    where id=p_task_id and restaurant_id=v_restaurant_id;
  insert into public.delivery_task_events(restaurant_id,task_id,event_key,actor_id)
    values(v_restaurant_id,p_task_id,'ready_marked',auth.uid());
end;
$$;

create or replace function public.delivery_refresh_task_readiness(p_task_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_task public.delivery_tasks%rowtype; v_restaurant public.restaurants%rowtype; v_order public.open_orders%rowtype; v_prepared boolean;
begin
  select * into v_task from public.delivery_tasks where id=p_task_id for update;
  if not found or v_task.status <> 'order_linked' or v_task.linked_open_order_id is null then return; end if;
  select * into v_restaurant from public.restaurants where id=v_task.restaurant_id;
  select * into v_order from public.open_orders where id=v_task.linked_open_order_id and restaurant_id=v_task.restaurant_id;
  if not found then return; end if;
  if not public.delivery_order_matches_expected(v_task.restaurant_id,v_task.expected_order,v_order.items) then return; end if;
  if v_restaurant.delivery_ready_payment_requirement='paid' and v_order.status<>'paid' then return; end if;
  if v_order.status not in ('open','paid') then return; end if;
  if 'kitchen'=any(coalesce(v_restaurant.needs,'{}'::text[])) then
    select exists(
      select 1 from public.kitchen_queue_entries q
      where q.restaurant_id=v_task.restaurant_id and q.status='completed'
        and ((q.source_order_kind='open' and q.source_order_id=v_order.id)
          or (q.source_order_kind='paid' and v_order.paid_order_id is not null and q.source_order_id=v_order.paid_order_id))
    ) into v_prepared;
    if not v_prepared then return; end if;
  else
    return;
  end if;
  update public.delivery_tasks set status='ready_for_delivery',ready_at=clock_timestamp(),ready_by=null,updated_at=clock_timestamp()
    where id=v_task.id and status='order_linked';
  if found then
    insert into public.delivery_task_events(restaurant_id,task_id,event_key,actor_id,details)
      values(v_task.restaurant_id,v_task.id,'ready_automatically',null,jsonb_build_object('reason','payment_and_kitchen_ready'));
  end if;
end;
$$;

create or replace function public.delivery_refresh_for_open_order()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status='cancelled' or new.items is distinct from old.items then
    with unlinked as (
      update public.delivery_tasks t set status='waiting_order',linked_open_order_id=null,ready_at=null,ready_by=null,updated_at=clock_timestamp()
      where t.restaurant_id=new.restaurant_id and t.linked_open_order_id=new.id
        and t.status in ('order_linked','ready_for_delivery')
        and (new.status='cancelled' or not public.delivery_order_matches_expected(t.restaurant_id,t.expected_order,new.items))
      returning t.id,t.restaurant_id
    )
    insert into public.delivery_task_events(restaurant_id,task_id,event_key,actor_id,details)
      select restaurant_id,id,'order_unlinked',null,jsonb_build_object('open_order_id',new.id,
        'reason',case when new.status='cancelled' then 'order_cancelled' else 'order_changed' end) from unlinked;
  end if;
  if new.status is distinct from old.status or new.items is distinct from old.items then
    perform public.delivery_refresh_task_readiness(t.id)
      from public.delivery_tasks t where t.restaurant_id=new.restaurant_id and t.linked_open_order_id=new.id;
  end if;
  return new;
end;
$$;
drop trigger if exists delivery_open_order_readiness on public.open_orders;
create trigger delivery_open_order_readiness after update of status,items on public.open_orders
  for each row execute function public.delivery_refresh_for_open_order();

create or replace function public.delivery_refresh_for_kitchen_entry()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    perform public.delivery_refresh_task_readiness(t.id)
      from public.delivery_tasks t join public.open_orders o on o.id=t.linked_open_order_id and o.restaurant_id=t.restaurant_id
      where t.restaurant_id=new.restaurant_id and (
        (new.source_order_kind='open' and new.source_order_id=o.id)
        or (new.source_order_kind='paid' and o.paid_order_id is not null and new.source_order_id=o.paid_order_id)
      );
  end if;
  return new;
end;
$$;
drop trigger if exists delivery_kitchen_readiness on public.kitchen_queue_entries;
create trigger delivery_kitchen_readiness after update of status on public.kitchen_queue_entries
  for each row execute function public.delivery_refresh_for_kitchen_entry();

-- A linked delivery has its own handoff and should not enter the Salon service queue.
create or replace function public.delivery_skip_salon_service()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(
    select 1 from public.delivery_tasks t join public.open_orders o
      on o.id=t.linked_open_order_id and o.restaurant_id=t.restaurant_id
    where t.restaurant_id=new.restaurant_id and t.status <> 'cancelled'
      and ((new.source_order_kind='open' and new.source_order_id=o.id)
        or (new.source_order_kind='paid' and new.source_order_id=o.paid_order_id))
  ) then return null; end if;
  return new;
end;
$$;
drop trigger if exists delivery_skip_salon_service on public.salon_service_entries;
create trigger delivery_skip_salon_service before insert on public.salon_service_entries
  for each row execute function public.delivery_skip_salon_service();

create or replace function public.delivery_refresh_for_restaurant_setting()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.delivery_ready_payment_requirement is distinct from old.delivery_ready_payment_requirement then
    perform public.delivery_refresh_task_readiness(t.id)
      from public.delivery_tasks t where t.restaurant_id=new.id and t.status='order_linked';
  end if;
  return new;
end;
$$;
drop trigger if exists delivery_setting_readiness on public.restaurants;
create trigger delivery_setting_readiness after update of delivery_ready_payment_requirement on public.restaurants
  for each row execute function public.delivery_refresh_for_restaurant_setting();

create or replace function public.delivery_finish_task(p_task_id uuid, p_cancel boolean default false, p_reason text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare v_restaurant_id uuid; v_location_id uuid; v_task public.delivery_tasks%rowtype; v_event text;
begin
  select location_id into v_location_id from public.delivery_tasks where id=p_task_id and restaurant_id=public.current_restaurant_id();
  if not found then raise exception 'delivery_task_not_found'; end if;
  v_restaurant_id := public.delivery_assert_actor(v_location_id,false);
  select * into v_task from public.delivery_tasks where id=p_task_id and restaurant_id=v_restaurant_id for update;
  if p_cancel then
    if v_task.status in ('completed','cancelled') then raise exception 'delivery_task_already_closed'; end if;
    if nullif(btrim(p_reason),'') is null then raise exception 'delivery_cancel_reason_required'; end if;
    update public.delivery_tasks set status='cancelled',cancelled_at=clock_timestamp(),cancel_reason=nullif(btrim(p_reason),''),updated_at=clock_timestamp() where id=p_task_id;
    v_event := 'task_cancelled';
  else
    if v_task.status <> 'in_delivery' and v_task.status <> 'ready_for_delivery' then raise exception 'delivery_task_not_ready_to_finish'; end if;
    update public.delivery_tasks set status='completed',completed_at=clock_timestamp(),updated_at=clock_timestamp() where id=p_task_id;
    v_event := 'task_completed';
  end if;
  insert into public.delivery_task_events(restaurant_id,task_id,event_key,actor_id,details)
    values(v_restaurant_id,p_task_id,v_event,auth.uid(),jsonb_build_object('reason',nullif(btrim(p_reason),'')));
  update public.ephemeral_customer_links set is_active=false where restaurant_id=v_restaurant_id and owner_type='delivery_task' and owner_id=p_task_id;
  delete from public.ephemeral_customers c where c.restaurant_id=v_restaurant_id and c.id=v_task.customer_id
    and not exists(select 1 from public.ephemeral_customer_links l where l.restaurant_id=c.restaurant_id and l.customer_id=c.id and l.is_active);
end;
$$;

revoke all on function public.delivery_actor_can_access_location(uuid), public.delivery_assert_actor(uuid,boolean), public.delivery_order_matches_expected(uuid,jsonb,jsonb), public.delivery_create_manual_task(uuid,text,text,text,text,jsonb,text),
  public.delivery_link_open_order(uuid,uuid), public.delivery_mark_ready(uuid), public.delivery_refresh_task_readiness(uuid),
  public.delivery_refresh_for_open_order(), public.delivery_refresh_for_kitchen_entry(), public.delivery_skip_salon_service(), public.delivery_refresh_for_restaurant_setting(), public.delivery_finish_task(uuid,boolean,text)
  from public, anon;
grant execute on function public.delivery_create_manual_task(uuid,text,text,text,text,jsonb,text),
  public.delivery_link_open_order(uuid,uuid), public.delivery_mark_ready(uuid), public.delivery_finish_task(uuid,boolean,text) to authenticated;
grant execute on function public.delivery_actor_can_access_location(uuid) to authenticated;

