-- Persist Caja sessions and make an open cash session a database invariant for orders.

create table if not exists public.cash_sessions (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  shift_date date not null,
  shift_number integer not null check (shift_number > 0),
  opened_by uuid,
  operator_name_snapshot text not null check (btrim(operator_name_snapshot) <> ''),
  opened_at timestamptz not null default now(),
  opening_amount numeric(12,2) not null check (opening_amount >= 0),
  closed_by uuid,
  closed_name_snapshot text,
  closed_at timestamptz,
  state text not null default 'open' check (state in ('open','closed','auto_closed')),
  created_at timestamptz not null default now(),
  unique (id, restaurant_id),
  unique (restaurant_id, shift_date, shift_number),
  check ((state = 'open' and closed_at is null) or (state <> 'open' and closed_at is not null))
);

create unique index if not exists cash_sessions_one_open_per_restaurant_idx
  on public.cash_sessions(restaurant_id) where state = 'open';
create index if not exists cash_sessions_restaurant_time_idx
  on public.cash_sessions(restaurant_id, opened_at desc);

alter table public.cash_sessions enable row level security;
revoke all on public.cash_sessions from public, anon, authenticated;
grant select on public.cash_sessions to service_role;

alter table public.orders add column if not exists cash_session_id uuid;
alter table public.orders drop constraint if exists orders_cash_session_restaurant_fk;
alter table public.orders add constraint orders_cash_session_restaurant_fk
  foreign key (cash_session_id, restaurant_id)
  references public.cash_sessions(id, restaurant_id) on delete restrict;

alter table public.cash_transactions add column if not exists cash_session_id uuid;
alter table public.cash_transactions drop constraint if exists cash_transactions_session_restaurant_fk;
alter table public.cash_transactions add constraint cash_transactions_session_restaurant_fk
  foreign key (cash_session_id, restaurant_id)
  references public.cash_sessions(id, restaurant_id) on delete restrict;
create index if not exists cash_transactions_session_time_idx
  on public.cash_transactions(cash_session_id, occurred_at desc) where cash_session_id is not null;

create or replace function public.cash_require_open_session(p_restaurant_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_session_id uuid;
begin
  if p_restaurant_id is null or p_restaurant_id is distinct from public.current_restaurant_id() then
    raise exception 'cash_restaurant_mismatch';
  end if;
  select cs.id into v_session_id
  from public.cash_sessions cs
  where cs.restaurant_id = p_restaurant_id and cs.state = 'open'
  for update;
  if v_session_id is null then raise exception 'cash_session_closed'; end if;
  return v_session_id;
end;
$$;
revoke all on function public.cash_require_open_session(uuid) from public, anon, authenticated;

create or replace function public.cash_require_salon_tables(p_restaurant_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.restaurants r
    where r.id = p_restaurant_id and 'salon' = any(coalesce(r.needs, '{}'::text[]))
  ) and not exists (
    select 1 from public.salon_tables t where t.restaurant_id = p_restaurant_id
  ) then
    raise exception 'salon_tables_required';
  end if;
end;
$$;
revoke all on function public.cash_require_salon_tables(uuid) from public, anon, authenticated;

create or replace function public.orders_attach_cash_session()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.cash_require_salon_tables(new.restaurant_id);
  new.cash_session_id := public.cash_require_open_session(new.restaurant_id);
  return new;
end;
$$;
revoke all on function public.orders_attach_cash_session() from public, anon, authenticated;
drop trigger if exists orders_attach_cash_session on public.orders;
create trigger orders_attach_cash_session
  before insert on public.orders
  for each row execute function public.orders_attach_cash_session();

create or replace function public.open_orders_require_cash()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or (new.status = 'open' and (new.items is distinct from old.items or new.note is distinct from old.note)) then
    perform public.cash_require_salon_tables(new.restaurant_id);
    perform public.cash_require_open_session(new.restaurant_id);
  end if;
  return new;
end;
$$;
revoke all on function public.open_orders_require_cash() from public, anon, authenticated;
drop trigger if exists open_orders_require_cash on public.open_orders;
drop trigger if exists open_orders_update_require_cash on public.open_orders;
create trigger open_orders_require_cash
  before insert on public.open_orders
  for each row execute function public.open_orders_require_cash();
create trigger open_orders_update_require_cash
  before update of items, note on public.open_orders
  for each row execute function public.open_orders_require_cash();

create or replace function public.open_cash_session(p_opening_amount numeric)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_uid uuid := auth.uid();
  v_name text;
  v_date date := (clock_timestamp() at time zone 'America/Lima')::date;
  v_shift integer;
  v_session public.cash_sessions%rowtype;
begin
  if v_uid is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not (public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_permission_denied'; end if;
  if p_opening_amount is null or p_opening_amount < 0 or p_opening_amount <> round(p_opening_amount,2) then raise exception 'cash_opening_amount_invalid'; end if;
  select a.display_name into v_name
  from public.accounts a
  where a.auth_user_id = v_uid and a.restaurant_id = v_restaurant_id and a.is_active;
  if v_name is null then raise exception 'active_account_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_restaurant_id::text, 0));
  if exists (select 1 from public.cash_sessions cs where cs.restaurant_id=v_restaurant_id and cs.state='open') then
    raise exception 'cash_session_already_open';
  end if;
  select coalesce(max(cs.shift_number),0)+1 into v_shift
  from public.cash_sessions cs where cs.restaurant_id=v_restaurant_id and cs.shift_date=v_date;
  insert into public.cash_sessions(restaurant_id,shift_date,shift_number,opened_by,operator_name_snapshot,opening_amount)
  values(v_restaurant_id,v_date,v_shift,v_uid,v_name,p_opening_amount)
  returning * into v_session;
  return jsonb_build_object('id',v_session.id,'is_open',true,'shift_date',v_session.shift_date,
    'shift_number',v_session.shift_number,'opened_by',v_session.operator_name_snapshot,
    'opened_at',v_session.opened_at,'opening_amount',v_session.opening_amount);
end;
$$;

create or replace function public.close_cash_session()
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_uid uuid := auth.uid();
  v_name text;
  v_session public.cash_sessions%rowtype;
begin
  if v_uid is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not (public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_permission_denied'; end if;
  select a.display_name into v_name
  from public.accounts a
  where a.auth_user_id = v_uid and a.restaurant_id = v_restaurant_id and a.is_active;
  if v_name is null then raise exception 'active_account_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_restaurant_id::text, 0));
  select cs.* into v_session from public.cash_sessions cs
  where cs.restaurant_id=v_restaurant_id and cs.state='open' for update;
  if not found then raise exception 'cash_session_closed'; end if;
  update public.cash_sessions cs set state='closed',closed_by=v_uid,closed_name_snapshot=v_name,closed_at=clock_timestamp()
  where cs.id=v_session.id and cs.restaurant_id=v_restaurant_id returning * into v_session;
  return jsonb_build_object('id',v_session.id,'is_open',false,'shift_date',v_session.shift_date,
    'shift_number',v_session.shift_number,'opened_by',v_session.operator_name_snapshot,
    'opened_at',v_session.opened_at,'opening_amount',v_session.opening_amount,
    'closed_by',v_session.closed_name_snapshot,'closed_at',v_session.closed_at);
end;
$$;

create or replace function public.get_cashier_status()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_location uuid;
  v_salon_required boolean := false;
  v_salon_tables_configured boolean := false;
  v_session public.cash_sessions%rowtype;
  v_sales numeric(12,2) := 0;
  v_net_movements numeric(12,2) := 0;
  v_cash_movements numeric(12,2) := 0;
  v_manual numeric(12,2) := 0;
  v_automatic numeric(12,2) := 0;
begin
  if v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not (public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_permission_denied'; end if;
  select a.location_id into v_location from public.accounts a
  where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  select coalesce('salon'=any(r.needs),false),exists(select 1 from public.salon_tables t where t.restaurant_id=r.id)
  into v_salon_required,v_salon_tables_configured
  from public.restaurants r where r.id=v_restaurant_id;
  select cs.* into v_session from public.cash_sessions cs
  where cs.restaurant_id=v_restaurant_id and cs.state='open';
  if not found then return jsonb_build_object('is_open',false,'salon_required',v_salon_required,'salon_tables_configured',v_salon_tables_configured); end if;
  select coalesce(sum(o.total) filter (where o.status='correct'),0)::numeric(12,2)
  into v_sales from public.orders o
  where o.restaurant_id=v_restaurant_id and o.cash_session_id=v_session.id
    and (public.current_role_key()='admin' or o.location_id=v_location);
  select coalesce(sum(case when tx.direction='out' then -tx.amount else tx.amount end),0)::numeric(12,2),
    coalesce(sum(case when tx.direction='out' then -tx.amount else tx.amount end) filter (where tx.payment_method_key='cash'),0)::numeric(12,2),
    coalesce(sum(tx.amount) filter (where tx.direction='in' and tx.payment_mode='manual'),0)::numeric(12,2),
    coalesce(sum(tx.amount) filter (where tx.direction='in' and tx.payment_mode='automatic'),0)::numeric(12,2)
  into v_net_movements,v_cash_movements,v_manual,v_automatic
  from public.cash_transactions tx
  where tx.restaurant_id=v_restaurant_id and tx.cash_session_id=v_session.id
    and (public.current_role_key()='admin' or tx.location_id=v_location);
  return jsonb_build_object('id',v_session.id,'is_open',true,'shift_date',v_session.shift_date,
    'shift_number',v_session.shift_number,'opened_by',v_session.operator_name_snapshot,
    'opened_at',v_session.opened_at,'opening_amount',v_session.opening_amount,
    'salon_required',v_salon_required,'salon_tables_configured',v_salon_tables_configured,
    'sales_total',v_sales,'net_movements',v_net_movements,
    'manual_payments',v_manual,'automatic_payments',v_automatic,
    'cash_balance',v_session.opening_amount+v_cash_movements);
end;
$$;

revoke all on function public.open_cash_session(numeric) from public, anon;
revoke all on function public.close_cash_session() from public, anon;
revoke all on function public.get_cashier_status() from public, anon;
grant execute on function public.open_cash_session(numeric) to authenticated;
grant execute on function public.close_cash_session() to authenticated;
grant execute on function public.get_cashier_status() to authenticated;

-- Rebuild order payment movements from the paid order's authoritative payment split.
-- A paid order creates one positive movement per payment method and mode; the
-- order itself remains the source of truth for sales totals.
delete from public.cash_transactions tx where tx.source='order_payment';

create or replace function public.cash_transactions_from_paid_order(p_order_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.cash_transactions(
    restaurant_id,location_id,paid_order_id,cash_session_id,created_by,operator_name_snapshot,
    transaction_type,direction,amount,payment_method_key,payment_mode,source,source_key,occurred_at,metadata
  )
  select o.restaurant_id,o.location_id,o.id,o.cash_session_id,o.created_by,o.operator_name_snapshot,
    'order_payment','in',payment.amount::numeric(12,2),payment.method_key,payment.payment_mode,
    'order_payment','paid-order:'||o.id::text||':'||payment.method_key||':'||payment.payment_mode,
    o.paid_at,jsonb_build_object('paid_order_status_at_capture',o.status)
  from public.orders o
  cross join lateral unnest(o.payment_amounts,o.payment_method_keys,o.payment_modes)
    as payment(amount,method_key,payment_mode)
  where o.id=p_order_id and payment.amount>0
  on conflict (restaurant_id,source_key) do nothing;
end;
$$;
revoke all on function public.cash_transactions_from_paid_order(uuid) from public, anon, authenticated;

do $$
declare v_order record;
begin
  for v_order in select o.id from public.orders o order by o.paid_at,o.id loop
    perform public.cash_transactions_from_paid_order(v_order.id);
  end loop;
end;
$$;

create or replace function public.setter_data_months(p_restaurant_id uuid)
returns table(month_start date, total_records bigint, category_counts jsonb)
language sql stable security definer set search_path = '' as $$
  with activity as (
    select date_trunc('month', o.paid_at at time zone 'America/Lima')::date as month_start, 'paid_orders'::text as category from public.orders o where o.restaurant_id = p_restaurant_id
    union all select date_trunc('month', tx.occurred_at at time zone 'America/Lima')::date, 'cash_transactions' from public.cash_transactions tx where tx.restaurant_id = p_restaurant_id
    union all select date_trunc('month', cs.opened_at at time zone 'America/Lima')::date, 'cash_sessions' from public.cash_sessions cs where cs.restaurant_id = p_restaurant_id
    union all select date_trunc('month', cs.closed_at at time zone 'America/Lima')::date, 'cash_sessions' from public.cash_sessions cs where cs.restaurant_id = p_restaurant_id and cs.closed_at is not null
    union all select date_trunc('month', a.occurred_at at time zone 'America/Lima')::date, 'attendance' from public.attendance_records a where a.restaurant_id = p_restaurant_id
    union all select date_trunc('month', a.recorded_at at time zone 'America/Lima')::date, 'attendance' from public.attendance_records a where a.restaurant_id = p_restaurant_id
    union all select date_trunc('month', c.corrected_at at time zone 'America/Lima')::date, 'payment_corrections' from public.order_correction_events c where c.restaurant_id = p_restaurant_id
    union all select date_trunc('month', e.occurred_at at time zone 'America/Lima')::date, case when e.entity_type = 'account' then 'account_history' else 'location_history' end from public.restaurant_data_audit_events e where e.restaurant_id = p_restaurant_id
    union all select date_trunc('month', o.created_at at time zone 'America/Lima')::date, 'open_orders' from public.open_orders o where o.restaurant_id = p_restaurant_id
    union all select date_trunc('month', o.closed_at at time zone 'America/Lima')::date, 'open_orders' from public.open_orders o where o.restaurant_id = p_restaurant_id and o.closed_at is not null
    union all select date_trunc('month', k.queued_at at time zone 'America/Lima')::date, 'kitchen' from public.kitchen_queue_entries k where k.restaurant_id = p_restaurant_id
    union all select date_trunc('month', k.happened_at at time zone 'America/Lima')::date, 'kitchen' from public.kitchen_queue_events k where k.restaurant_id = p_restaurant_id
    union all select date_trunc('month', s.queued_at at time zone 'America/Lima')::date, 'salon' from public.salon_service_entries s where s.restaurant_id = p_restaurant_id
    union all select date_trunc('month', s.delivered_at at time zone 'America/Lima')::date, 'salon' from public.salon_service_entries s where s.restaurant_id = p_restaurant_id and s.delivered_at is not null
    union all select date_trunc('month', l.created_at at time zone 'America/Lima')::date, 'salon' from public.salon_open_order_links l where l.restaurant_id = p_restaurant_id
    union all select date_trunc('month', j.created_at at time zone 'America/Lima')::date, 'printing' from public.printing_jobs j where j.restaurant_id = p_restaurant_id
    union all select date_trunc('month', r.created_at at time zone 'America/Lima')::date, 'printing' from public.printing_flow_runs r where r.restaurant_id = p_restaurant_id
  ), grouped as (
    select a.month_start, a.category, count(*)::bigint as amount from activity a where a.month_start is not null group by a.month_start, a.category
  )
  select g.month_start, sum(g.amount), jsonb_object_agg(g.category, g.amount order by g.category)
  from grouped g group by g.month_start order by g.month_start desc;
$$;

create or replace function public.setter_purge_data_month_with_cash_transactions(
  p_restaurant_id uuid,
  p_month_start date
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_current_month date := date_trunc('month', clock_timestamp() at time zone 'America/Lima')::date;
  v_deleted_transactions bigint := 0;
  v_deleted_cash_sessions bigint := 0;
  v_result jsonb;
begin
  if p_restaurant_id is null or p_month_start is null or extract(day from p_month_start) <> 1 then raise exception 'invalid_restaurant_month'; end if;
  if p_month_start >= v_current_month then raise exception 'current_month_cannot_be_deleted'; end if;
  if not exists (select 1 from public.restaurants r where r.id=p_restaurant_id) then raise exception 'restaurant_not_found'; end if;
  delete from public.cash_transactions tx
  where tx.restaurant_id=p_restaurant_id
    and tx.occurred_at >= (p_month_start::timestamp at time zone 'America/Lima')
    and tx.occurred_at < ((p_month_start+interval '1 month')::timestamp at time zone 'America/Lima');
  get diagnostics v_deleted_transactions=row_count;
  v_result := public.setter_purge_data_month(p_restaurant_id,p_month_start);
  delete from public.cash_sessions cs
  where cs.restaurant_id=p_restaurant_id
    and cs.state <> 'open'
    and cs.opened_at >= (p_month_start::timestamp at time zone 'America/Lima')
    and cs.opened_at < ((p_month_start+interval '1 month')::timestamp at time zone 'America/Lima')
    and not exists(select 1 from public.orders o where o.restaurant_id=cs.restaurant_id and o.cash_session_id=cs.id)
    and not exists(select 1 from public.cash_transactions tx where tx.restaurant_id=cs.restaurant_id and tx.cash_session_id=cs.id);
  get diagnostics v_deleted_cash_sessions=row_count;
  v_result := jsonb_set(v_result,'{deleted,cash_transactions}',to_jsonb(v_deleted_transactions),true);
  return jsonb_set(v_result,'{deleted,cash_sessions}',to_jsonb(v_deleted_cash_sessions),true);
end;
$$;

notify pgrst, 'reload schema';
