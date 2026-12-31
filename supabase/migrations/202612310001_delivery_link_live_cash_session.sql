-- Replace prototype order linking with a server-authoritative, live-session flow.
-- Paid orders from a closed shift are intentionally not eligible.

alter table public.ephemeral_customers
  add constraint ephemeral_customers_peru_phone_check
  check (phone = '' or phone ~ '^9[0-9]{8}$') not valid;
alter table public.crm_customers
  add constraint crm_customers_peru_phone_check
  check (phone = '' or phone ~ '^9[0-9]{8}$') not valid;
alter table public.delivery_tasks
  add constraint delivery_tasks_peru_phone_snapshot_check
  check (customer_phone_snapshot = '' or customer_phone_snapshot ~ '^9[0-9]{8}$') not valid;

create or replace function public.delivery_list_linkable_orders(p_task_id uuid)
returns table(id uuid, location_id uuid, status text, items jsonb, note text,
  operator_name_snapshot text, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_location_id uuid;
begin
  select t.location_id into v_location_id
  from public.delivery_tasks t
  where t.id = p_task_id and t.restaurant_id = v_restaurant_id and t.status = 'waiting_order';
  if not found then raise exception 'delivery_task_not_linkable'; end if;
  perform public.delivery_assert_actor(v_location_id, true);

  return query
  select o.id, o.location_id, o.status, o.items, o.note, o.operator_name_snapshot, o.updated_at
  from public.open_orders o
  where o.restaurant_id = v_restaurant_id
    and o.location_id = v_location_id
    and o.status in ('open','paid')
    and exists (
      select 1 from public.cash_sessions cs
      where cs.restaurant_id = o.restaurant_id
        and cs.location_id = o.location_id
        and cs.state = 'open'
        and (o.status = 'open' or exists (
          select 1 from public.orders paid
          where paid.id = o.paid_order_id
            and paid.restaurant_id = o.restaurant_id
            and paid.location_id = o.location_id
            and paid.cash_session_id = cs.id
            and paid.status = 'correct'
        ))
    )
    and not exists (
      select 1 from public.delivery_tasks t
      where t.linked_open_order_id = o.id and t.id <> p_task_id
    )
    and not exists (
      select 1 from public.salon_open_order_links l
      where l.restaurant_id = o.restaurant_id and l.open_order_id = o.id
    )
    and exists (
      select 1 from public.delivery_tasks task
      where task.id = p_task_id and task.restaurant_id = o.restaurant_id
        and public.delivery_order_matches_expected(o.restaurant_id, task.expected_order, o.items)
    )
  order by o.updated_at desc
  limit 100;
end;
$$;

create or replace function public.delivery_link_open_order(p_task_id uuid, p_open_order_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid;
  v_location_id uuid;
  v_task public.delivery_tasks%rowtype;
  v_order public.open_orders%rowtype;
begin
  select location_id into v_location_id from public.delivery_tasks
  where id = p_task_id and restaurant_id = public.current_restaurant_id();
  if not found then raise exception 'delivery_task_not_found'; end if;
  v_restaurant_id := public.delivery_assert_actor(v_location_id, true);

  select * into v_task from public.delivery_tasks
  where id = p_task_id and restaurant_id = v_restaurant_id for update;
  if v_task.status <> 'waiting_order' then raise exception 'delivery_task_already_linked'; end if;

  select * into v_order from public.open_orders
  where id = p_open_order_id and restaurant_id = v_restaurant_id for update;
  if not found or v_order.location_id is distinct from v_task.location_id
     or v_order.status not in ('open','paid') then
    raise exception 'delivery_order_not_linkable';
  end if;

  if not exists (
    select 1 from public.cash_sessions cs
    where cs.restaurant_id = v_restaurant_id and cs.location_id = v_task.location_id and cs.state = 'open'
      and (v_order.status = 'open' or exists (
        select 1 from public.orders paid
        where paid.id = v_order.paid_order_id and paid.restaurant_id = v_restaurant_id
          and paid.location_id = v_task.location_id and paid.cash_session_id = cs.id
          and paid.status = 'correct'
      ))
  ) then raise exception 'delivery_order_shift_not_open'; end if;

  if exists(select 1 from public.salon_open_order_links l
    where l.restaurant_id = v_restaurant_id and l.open_order_id = p_open_order_id) then
    raise exception 'delivery_order_has_table';
  end if;
  if not public.delivery_order_matches_expected(v_restaurant_id, v_task.expected_order, v_order.items) then
    raise exception 'delivery_order_does_not_match_expected';
  end if;
  if exists(select 1 from public.delivery_tasks t
    where t.linked_open_order_id = p_open_order_id and t.id <> p_task_id) then
    raise exception 'delivery_order_already_linked';
  end if;

  update public.delivery_tasks set linked_open_order_id = p_open_order_id,
    status = 'order_linked', updated_at = clock_timestamp()
  where id = p_task_id and restaurant_id = v_restaurant_id;
  update public.salon_service_entries set status = 'cancelled'
  where restaurant_id = v_restaurant_id and status = 'ready' and table_id is null
    and ((source_order_kind = 'open' and source_order_id = v_order.id)
      or (source_order_kind = 'paid' and source_order_id = v_order.paid_order_id));
  insert into public.delivery_task_events(restaurant_id, task_id, event_key, actor_id, details)
  values(v_restaurant_id, p_task_id, 'order_linked', auth.uid(), jsonb_build_object('open_order_id', p_open_order_id));
  perform public.delivery_refresh_task_readiness(p_task_id);
end;
$$;

revoke all on function public.delivery_list_linkable_orders(uuid) from public, anon;
grant execute on function public.delivery_list_linkable_orders(uuid) to authenticated;
