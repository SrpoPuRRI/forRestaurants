-- Delivery readiness follows the final enabled restaurant workspace handoff.
-- Kitchen-only: Kitchen completion. Salon enabled: Salon handoff after its normal
-- flow (and therefore after Kitchen when both needs are enabled).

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
  insert into public.delivery_task_events(restaurant_id, task_id, event_key, actor_id, details)
  values(v_restaurant_id, p_task_id, 'order_linked', auth.uid(), jsonb_build_object('open_order_id', p_open_order_id));
  perform public.delivery_refresh_task_readiness(p_task_id);
end;
$$;

create or replace function public.delivery_mark_ready(p_task_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid;
  v_location_id uuid;
  v_task public.delivery_tasks%rowtype;
  v_order public.open_orders%rowtype;
  v_requirement text;
begin
  select location_id into v_location_id from public.delivery_tasks
  where id = p_task_id and restaurant_id = public.current_restaurant_id();
  if not found then raise exception 'delivery_task_not_found'; end if;
  v_restaurant_id := public.delivery_assert_actor(v_location_id, true);
  select * into v_task from public.delivery_tasks
  where id = p_task_id and restaurant_id = v_restaurant_id for update;
  if v_task.status <> 'order_linked' or v_task.linked_open_order_id is null then
    raise exception 'delivery_task_not_linked';
  end if;
  if public.workspace_has_need('kitchen') or public.workspace_has_need('salon') then
    raise exception 'delivery_workspace_controls_readiness';
  end if;

  select * into v_order from public.open_orders
  where id = v_task.linked_open_order_id and restaurant_id = v_restaurant_id for update;
  if not found or not public.delivery_order_matches_expected(v_restaurant_id, v_task.expected_order, v_order.items) then
    raise exception 'delivery_order_does_not_match_expected';
  end if;
  select r.delivery_ready_payment_requirement into v_requirement
  from public.restaurants r where r.id = v_restaurant_id;
  if v_requirement = 'paid' and v_order.status <> 'paid' then raise exception 'delivery_payment_required'; end if;
  if v_order.status not in ('open','paid') then raise exception 'delivery_order_not_active'; end if;

  update public.delivery_tasks set status = 'ready_for_delivery', ready_at = clock_timestamp(),
    ready_by = auth.uid(), updated_at = clock_timestamp()
  where id = p_task_id and restaurant_id = v_restaurant_id;
  insert into public.delivery_task_events(restaurant_id, task_id, event_key, actor_id)
    values(v_restaurant_id, p_task_id, 'ready_marked', auth.uid());
end;
$$;

create or replace function public.delivery_refresh_task_readiness(p_task_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_task public.delivery_tasks%rowtype;
  v_restaurant public.restaurants%rowtype;
  v_order public.open_orders%rowtype;
  v_handoff_complete boolean := false;
begin
  select * into v_task from public.delivery_tasks where id = p_task_id for update;
  if not found or v_task.status <> 'order_linked' or v_task.linked_open_order_id is null then return; end if;
  select * into v_restaurant from public.restaurants where id = v_task.restaurant_id;
  select * into v_order from public.open_orders
  where id = v_task.linked_open_order_id and restaurant_id = v_task.restaurant_id;
  if not found then return; end if;
  if not public.delivery_order_matches_expected(v_task.restaurant_id, v_task.expected_order, v_order.items) then return; end if;
  if v_restaurant.delivery_ready_payment_requirement = 'paid' and v_order.status <> 'paid' then return; end if;
  if v_order.status not in ('open','paid') then return; end if;

  if 'salon' = any(coalesce(v_restaurant.needs, '{}'::text[])) then
    select exists(
      select 1 from public.salon_service_entries s
      where s.restaurant_id = v_task.restaurant_id and s.status = 'delivered'
        and ((s.source_order_kind = 'open' and s.source_order_id = v_order.id)
          or (s.source_order_kind = 'paid' and v_order.paid_order_id is not null and s.source_order_id = v_order.paid_order_id))
    ) into v_handoff_complete;
  elsif 'kitchen' = any(coalesce(v_restaurant.needs, '{}'::text[])) then
    select exists(
      select 1 from public.kitchen_queue_entries k
      where k.restaurant_id = v_task.restaurant_id and k.status = 'completed'
        and ((k.source_order_kind = 'open' and k.source_order_id = v_order.id)
          or (k.source_order_kind = 'paid' and v_order.paid_order_id is not null and k.source_order_id = v_order.paid_order_id))
    ) into v_handoff_complete;
  else
    return;
  end if;
  if not v_handoff_complete then return; end if;

  update public.delivery_tasks set status = 'ready_for_delivery', ready_at = clock_timestamp(),
    ready_by = null, updated_at = clock_timestamp()
  where id = v_task.id and status = 'order_linked';
  if found then
    insert into public.delivery_task_events(restaurant_id, task_id, event_key, actor_id, details)
      values(v_task.restaurant_id, v_task.id, 'ready_automatically', null,
        jsonb_build_object('reason', case when 'salon' = any(coalesce(v_restaurant.needs, '{}'::text[]))
          then 'payment_and_salon_handoff' else 'payment_and_kitchen_ready' end));
  end if;
end;
$$;

create or replace function public.delivery_refresh_for_salon_entry()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    perform public.delivery_refresh_task_readiness(t.id)
    from public.delivery_tasks t
    join public.open_orders o on o.id = t.linked_open_order_id and o.restaurant_id = t.restaurant_id
    where t.restaurant_id = new.restaurant_id and (
      (new.source_order_kind = 'open' and new.source_order_id = o.id)
      or (new.source_order_kind = 'paid' and o.paid_order_id is not null and new.source_order_id = o.paid_order_id)
    );
  end if;
  return new;
end;
$$;

drop trigger if exists delivery_skip_salon_service on public.salon_service_entries;
drop trigger if exists delivery_salon_handoff on public.salon_service_entries;
create trigger delivery_salon_handoff after update of status on public.salon_service_entries
  for each row execute function public.delivery_refresh_for_salon_entry();

revoke all on function public.delivery_refresh_for_salon_entry() from public, anon, authenticated;
revoke all on function public.delivery_link_open_order(uuid, uuid), public.delivery_mark_ready(uuid),
  public.delivery_refresh_task_readiness(uuid) from public, anon;
grant execute on function public.delivery_link_open_order(uuid, uuid), public.delivery_mark_ready(uuid)
  to authenticated;
