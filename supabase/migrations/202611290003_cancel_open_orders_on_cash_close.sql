-- Closing Caja cancels any order still open in that shift and releases its
-- kitchen/salon work. Orders remain as cancelled history, but disappear from
-- the active open-orders list.

create or replace function public.close_cash_session()
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_uid uuid := auth.uid();
  v_name text;
  v_session public.cash_sessions%rowtype;
  v_closed_at timestamptz := clock_timestamp();
  v_order_ids uuid[] := '{}'::uuid[];
begin
  if v_uid is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not (public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_permission_denied'; end if;
  select a.display_name into v_name
  from public.accounts a
  where a.auth_user_id = v_uid and a.restaurant_id = v_restaurant_id and a.is_active;
  if v_name is null then raise exception 'active_account_required'; end if;

  -- Serialize closing against order creation/payment, which locks this session
  -- through cash_require_open_session().
  perform pg_advisory_xact_lock(hashtextextended(v_restaurant_id::text, 0));
  select cs.* into v_session from public.cash_sessions cs
  where cs.restaurant_id = v_restaurant_id and cs.state = 'open' for update;
  if not found then raise exception 'cash_session_closed'; end if;

  perform 1 from public.open_orders o
  where o.restaurant_id = v_restaurant_id and o.status = 'open'
  order by o.id for update;
  select coalesce(array_agg(o.id), '{}'::uuid[]) into v_order_ids
  from public.open_orders o
  where o.restaurant_id = v_restaurant_id and o.status = 'open';

  if cardinality(v_order_ids) > 0 then
    update public.open_orders o
    set status = 'cancelled', revision = o.revision + 1,
        updated_at = v_closed_at, closed_at = v_closed_at
    where o.restaurant_id = v_restaurant_id and o.id = any(v_order_ids) and o.status = 'open';

    update public.kitchen_queue_entries k
    set status = 'cancelled', updated_at = v_closed_at
    where k.restaurant_id = v_restaurant_id and k.source_order_kind = 'open'
      and k.source_order_id = any(v_order_ids) and k.status = 'queued';

    update public.salon_service_entries s
    set status = 'cancelled'
    where s.restaurant_id = v_restaurant_id and s.source_order_kind = 'open'
      and s.source_order_id = any(v_order_ids) and s.status = 'ready';

    delete from public.salon_open_order_links l
    where l.restaurant_id = v_restaurant_id and l.open_order_id = any(v_order_ids);

    update public.salon_tables t set status = 'free', updated_at = v_closed_at
    where t.restaurant_id = v_restaurant_id and t.status = 'occupied'
      and not exists (select 1 from public.salon_open_order_links l where l.restaurant_id = t.restaurant_id and l.table_id = t.id)
      and not exists (select 1 from public.salon_service_entries s where s.restaurant_id = t.restaurant_id and s.table_id = t.id and s.status = 'ready')
      and not exists (select 1 from public.kitchen_queue_entries k where k.restaurant_id = t.restaurant_id and k.table_id = t.id and k.status = 'queued');
  end if;

  update public.cash_sessions cs
  set state = 'closed', closed_by = v_uid, closed_name_snapshot = v_name, closed_at = v_closed_at
  where cs.id = v_session.id and cs.restaurant_id = v_restaurant_id
  returning * into v_session;

  return jsonb_build_object('id', v_session.id, 'is_open', false,
    'shift_date', v_session.shift_date, 'shift_number', v_session.shift_number,
    'opened_by', v_session.operator_name_snapshot, 'opened_at', v_session.opened_at,
    'opening_amount', v_session.opening_amount, 'closed_by', v_session.closed_name_snapshot,
    'closed_at', v_session.closed_at, 'cancelled_open_orders', cardinality(v_order_ids));
end;
$$;

revoke all on function public.close_cash_session() from public, anon;
grant execute on function public.close_cash_session() to authenticated;

-- Repair leftovers created before this behavior existed: restaurants with no
-- currently open shift cannot keep orders on the active open-orders screen.
do $$
declare
  v_restaurant_id uuid;
  v_closed_at timestamptz := clock_timestamp();
  v_order_ids uuid[];
begin
  for v_restaurant_id in
    select distinct o.restaurant_id
    from public.open_orders o
    where o.status = 'open'
      and not exists (select 1 from public.cash_sessions cs where cs.restaurant_id = o.restaurant_id and cs.state = 'open')
  loop
    select coalesce(array_agg(o.id), '{}'::uuid[]) into v_order_ids
    from public.open_orders o where o.restaurant_id = v_restaurant_id and o.status = 'open';
    if cardinality(v_order_ids) = 0 then continue; end if;

    update public.open_orders o
    set status = 'cancelled', revision = o.revision + 1,
        updated_at = v_closed_at, closed_at = v_closed_at
    where o.restaurant_id = v_restaurant_id and o.id = any(v_order_ids) and o.status = 'open';
    update public.kitchen_queue_entries k
    set status = 'cancelled', updated_at = v_closed_at
    where k.restaurant_id = v_restaurant_id and k.source_order_kind = 'open'
      and k.source_order_id = any(v_order_ids) and k.status = 'queued';
    update public.salon_service_entries s
    set status = 'cancelled'
    where s.restaurant_id = v_restaurant_id and s.source_order_kind = 'open'
      and s.source_order_id = any(v_order_ids) and s.status = 'ready';
    delete from public.salon_open_order_links l
    where l.restaurant_id = v_restaurant_id and l.open_order_id = any(v_order_ids);
    update public.salon_tables t set status = 'free', updated_at = v_closed_at
    where t.restaurant_id = v_restaurant_id and t.status = 'occupied'
      and not exists (select 1 from public.salon_open_order_links l where l.restaurant_id = t.restaurant_id and l.table_id = t.id)
      and not exists (select 1 from public.salon_service_entries s where s.restaurant_id = t.restaurant_id and s.table_id = t.id and s.status = 'ready')
      and not exists (select 1 from public.kitchen_queue_entries k where k.restaurant_id = t.restaurant_id and k.table_id = t.id and k.status = 'queued');
  end loop;
end;
$$;

notify pgrst, 'reload schema';
