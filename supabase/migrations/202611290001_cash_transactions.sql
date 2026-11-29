-- Independent Caja transaction ledger. Paid orders remain the sales record;
-- this table stores the money movements derived from each paid order's lines.

create table if not exists public.cash_transactions (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  location_id uuid not null,
  paid_order_id uuid,
  created_by uuid,
  operator_name_snapshot text not null,
  transaction_type text not null
    check (transaction_type in ('order_payment','income','expense','refund','manual','provider')),
  direction text not null check (direction in ('in','out')),
  amount numeric(12,2) not null check (amount > 0),
  payment_method_key text
    check (payment_method_key is null or payment_method_key in ('cash','yape','plin','bank_account_1','bank_account_2')),
  payment_mode text check (payment_mode is null or payment_mode in ('manual','automatic')),
  source text not null check (source in ('order_payment','manual','provider','system')),
  source_key text not null,
  note text,
  provider_key text,
  provider_transaction_id text,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  unique (restaurant_id, source_key),
  foreign key (location_id, restaurant_id)
    references public.locations(id, restaurant_id) on delete restrict,
  foreign key (paid_order_id, restaurant_id)
    references public.orders(id, restaurant_id) on delete cascade,
  -- Keep the actor UUID as an audit snapshot; account deactivation/deletion
  -- must not prevent preserving the transaction and operator name.
  constraint cash_transactions_operator_not_blank check (btrim(operator_name_snapshot) <> '')
);

-- A prior failed deployment may have created the table before recording the
-- migration. Remove the optional actor FK from that partial schema as well.
do $$
declare v_constraint record;
begin
  for v_constraint in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.cash_transactions'::regclass
      and c.contype = 'f'
      and pg_get_constraintdef(c.oid) ilike 'FOREIGN KEY (created_by, restaurant_id)%'
  loop
    execute format('alter table public.cash_transactions drop constraint %I', v_constraint.conname);
  end loop;
end;
$$;

create index if not exists cash_transactions_restaurant_time_idx
  on public.cash_transactions(restaurant_id, occurred_at desc, id desc);
create index if not exists cash_transactions_location_time_idx
  on public.cash_transactions(location_id, occurred_at desc, id desc);
create index if not exists cash_transactions_order_idx
  on public.cash_transactions(paid_order_id) where paid_order_id is not null;
create unique index if not exists cash_transactions_provider_reference_idx
  on public.cash_transactions(restaurant_id, provider_key, provider_transaction_id)
  where provider_key is not null and provider_transaction_id is not null;

alter table public.cash_transactions enable row level security;
revoke all on public.cash_transactions from public, anon, authenticated;
grant select on public.cash_transactions to service_role;

create or replace function public.setter_data_months(p_restaurant_id uuid)
returns table(month_start date, total_records bigint, category_counts jsonb)
language sql stable security definer set search_path = '' as $$
  with activity as (
    select date_trunc('month', o.paid_at at time zone 'America/Lima')::date as month_start, 'paid_orders'::text as category from public.orders o where o.restaurant_id = p_restaurant_id
    union all select date_trunc('month', tx.occurred_at at time zone 'America/Lima')::date, 'cash_transactions' from public.cash_transactions tx where tx.restaurant_id = p_restaurant_id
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
  v_result jsonb;
begin
  if p_restaurant_id is null or p_month_start is null or extract(day from p_month_start) <> 1 then
    raise exception 'invalid_restaurant_month';
  end if;
  if p_month_start >= v_current_month then raise exception 'current_month_cannot_be_deleted'; end if;
  if not exists (select 1 from public.restaurants r where r.id = p_restaurant_id) then
    raise exception 'restaurant_not_found';
  end if;

  delete from public.cash_transactions tx
  where tx.restaurant_id = p_restaurant_id
    and tx.occurred_at >= (p_month_start::timestamp at time zone 'America/Lima')
    and tx.occurred_at < ((p_month_start + interval '1 month')::timestamp at time zone 'America/Lima');
  get diagnostics v_deleted_transactions = row_count;

  v_result := public.setter_purge_data_month(p_restaurant_id, p_month_start);
  return jsonb_set(v_result, '{deleted,cash_transactions}', to_jsonb(v_deleted_transactions), true);
end;
$$;

revoke all on function public.setter_purge_data_month_with_cash_transactions(uuid, date) from public, anon, authenticated;
grant execute on function public.setter_purge_data_month_with_cash_transactions(uuid, date) to service_role;

create or replace function public.cash_transactions_from_paid_order(p_order_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.cash_transactions(
    restaurant_id, location_id, paid_order_id, created_by, operator_name_snapshot,
    transaction_type, direction, amount, payment_method_key, payment_mode,
    source, source_key, occurred_at, metadata
  )
  select
    o.restaurant_id,
    o.location_id,
    o.id,
    o.created_by,
    o.operator_name_snapshot,
    case i.line_kind when 'income' then 'income' when 'expense' then 'expense' else 'order_payment' end,
    case i.line_kind when 'expense' then 'out' else 'in' end,
    abs(sum(method.amount))::numeric(12,2),
    method.method_key,
    method.payment_mode,
    'order_payment',
    'paid-order:' || o.id::text || ':' ||
      case i.line_kind when 'income' then 'income' when 'expense' then 'expense' else 'order_payment' end || ':' ||
      method.method_key || ':' || method.payment_mode,
    o.paid_at,
    jsonb_build_object('paid_order_status_at_capture', o.status)
  from public.orders o
  join public.order_items i on i.order_id = o.id and i.restaurant_id = o.restaurant_id
  cross join lateral unnest(i.payment_amounts, i.payment_method_keys, i.payment_modes)
    as method(amount, method_key, payment_mode)
  where o.id = p_order_id
    and cardinality(i.payment_amounts) = cardinality(i.payment_method_keys)
    and cardinality(i.payment_modes) = cardinality(i.payment_method_keys)
  group by o.restaurant_id, o.location_id, o.id, o.created_by, o.operator_name_snapshot,
    o.paid_at, o.status, i.line_kind, method.method_key, method.payment_mode
  having abs(sum(method.amount)) > 0
  on conflict (restaurant_id, source_key) do nothing;
end;
$$;

revoke all on function public.cash_transactions_from_paid_order(uuid) from public, anon, authenticated;

create or replace function public.capture_paid_order_cash_transactions()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.cash_transactions_from_paid_order(new.id);
  return new;
end;
$$;

revoke all on function public.capture_paid_order_cash_transactions() from public, anon, authenticated;
drop trigger if exists orders_capture_cash_transactions on public.orders;
create trigger orders_capture_cash_transactions
  after insert on public.orders
  for each row execute function public.capture_paid_order_cash_transactions();

-- Backfill the ledger for paid orders already recorded before this migration.
do $$
declare v_order record;
begin
  for v_order in select o.id from public.orders o order by o.paid_at, o.id loop
    perform public.cash_transactions_from_paid_order(v_order.id);
  end loop;
end;
$$;

create or replace function public.list_cash_transactions(
  p_location_id uuid default null,
  p_limit integer default 100
)
returns table(
  id uuid,
  transaction_type text,
  direction text,
  amount numeric,
  payment_method_key text,
  payment_method_label text,
  payment_mode text,
  source text,
  paid_order_id uuid,
  location_id uuid,
  location_name text,
  operator_name_snapshot text,
  occurred_at timestamptz,
  note text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_account_location uuid;
  v_limit integer := greatest(1, least(coalesce(p_limit, 100), 500));
begin
  if v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not (public.current_has_permission('orders') or public.current_has_permission('payments')) then
    raise exception 'cash_transactions_permission_denied';
  end if;
  select a.location_id into v_account_location
  from public.accounts a
  where a.auth_user_id = auth.uid() and a.restaurant_id = v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key() <> 'admin' and p_location_id is not null
     and p_location_id is distinct from v_account_location then
    raise exception 'location_forbidden';
  end if;

  return query
  select tx.id, tx.transaction_type, tx.direction, tx.amount, tx.payment_method_key,
    case tx.payment_method_key
      when 'cash' then 'Efectivo'
      when 'yape' then 'Yape'
      when 'plin' then 'Plin'
      when 'bank_account_1' then coalesce(nullif(r.payment_configuration #>> '{bank_accounts,bank_account_1,name}', ''), 'Cuenta bancaria 1')
      when 'bank_account_2' then coalesce(nullif(r.payment_configuration #>> '{bank_accounts,bank_account_2,name}', ''), 'Cuenta bancaria 2')
      else null
    end,
    tx.payment_mode, tx.source, tx.paid_order_id, tx.location_id, l.name,
    tx.operator_name_snapshot, tx.occurred_at, tx.note
  from public.cash_transactions tx
  join public.locations l on l.id = tx.location_id and l.restaurant_id = tx.restaurant_id
  join public.restaurants r on r.id = tx.restaurant_id
  where tx.restaurant_id = v_restaurant_id
    and (public.current_role_key() = 'admin'
      and (p_location_id is null or tx.location_id = p_location_id)
      or public.current_role_key() <> 'admin' and tx.location_id = v_account_location)
  order by tx.occurred_at desc, tx.id desc
  limit v_limit;
end;
$$;

revoke all on function public.list_cash_transactions(uuid, integer) from public, anon;
grant execute on function public.list_cash_transactions(uuid, integer) to authenticated;

notify pgrst, 'reload schema';
