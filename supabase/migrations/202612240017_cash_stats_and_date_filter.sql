begin;

-- Shared live status used by Caja and by the operational cards in Estadísticas.
-- The schedule predicate matches cash_assert_location_schedule, including
-- overnight hours. Non-admin accounts can only see their assigned location.
create or replace function public.list_cash_location_states(p_location_id uuid default null)
returns table(
  location_id uuid,
  location_name text,
  shift_running boolean,
  cash_is_open boolean,
  cash_session_id uuid,
  shift_date date,
  shift_number integer,
  opened_at timestamptz,
  opened_by text,
  opening_amount numeric,
  sales_total numeric,
  net_movements numeric,
  manual_payments numeric,
  automatic_payments numeric,
  cash_balance numeric
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_uid uuid := auth.uid();
  v_account_location uuid;
  v_admin boolean := public.current_role_key() = 'admin';
  v_local timestamp := clock_timestamp() at time zone 'America/Lima';
  v_weekday integer := extract(dow from (clock_timestamp() at time zone 'America/Lima'))::integer;
  v_clock time := (clock_timestamp() at time zone 'America/Lima')::time;
begin
  if v_uid is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_permission('orders') then raise exception 'cash_transactions_permission_denied'; end if;
  select a.location_id into v_account_location from public.accounts a
    where a.auth_user_id=v_uid and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if not v_admin and (v_account_location is null or (p_location_id is not null and p_location_id is distinct from v_account_location)) then
    raise exception 'cash_location_forbidden';
  end if;
  if p_location_id is not null and not exists(
    select 1 from public.locations l where l.id=p_location_id and l.restaurant_id=v_restaurant_id and l.is_active
  ) then raise exception 'cash_location_invalid'; end if;

  return query
  select l.id,l.name,
    (
      exists(select 1 from public.location_hours h where h.location_id=l.id and h.weekday=v_weekday and not h.closed
        and ((h.ends_next_day and v_clock>=h.opens_at) or (not h.ends_next_day and v_clock>=h.opens_at and v_clock<h.closes_at)))
      or exists(select 1 from public.location_hours h where h.location_id=l.id and h.weekday=((v_weekday+6)%7) and not h.closed
        and h.ends_next_day and v_clock<h.closes_at)
    ) as shift_running,
    (cs.id is not null) as cash_is_open,
    cs.id,cs.shift_date,cs.shift_number,cs.opened_at,cs.operator_name_snapshot,cs.opening_amount::numeric,
    coalesce((select sum(o.total) from public.orders o where o.restaurant_id=v_restaurant_id and o.location_id=l.id and o.cash_session_id=cs.id and o.status='correct'),0)::numeric,
    coalesce((select sum(case when tx.direction='out' then -tx.amount else tx.amount end) from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.location_id=l.id and tx.cash_session_id=cs.id),0)::numeric,
    coalesce((select sum(tx.amount) from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.location_id=l.id and tx.cash_session_id=cs.id and tx.direction='in' and tx.payment_mode='manual'),0)::numeric,
    coalesce((select sum(tx.amount) from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.location_id=l.id and tx.cash_session_id=cs.id and tx.direction='in' and tx.payment_mode='automatic'),0)::numeric,
    (coalesce(cs.opening_amount,0)+coalesce((select sum(case when tx.direction='out' then -tx.amount else tx.amount end) from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.location_id=l.id and tx.cash_session_id=cs.id and tx.payment_method_key='cash'),0))::numeric
  from public.locations l
  left join public.cash_sessions cs on cs.restaurant_id=l.restaurant_id and cs.location_id=l.id and cs.state='open'
  where l.restaurant_id=v_restaurant_id and l.is_active
    and (v_admin or l.id=v_account_location)
    and (p_location_id is null or l.id=p_location_id)
  order by l.name;
end;
$$;
revoke all on function public.list_cash_location_states(uuid) from public,anon;
grant execute on function public.list_cash_location_states(uuid) to authenticated;

-- Date-scoped transaction list avoids truncating older daily history at the
-- existing 500-row live ledger limit. The transaction table remains private.
create or replace function public.list_cash_transactions_for_date(
  p_location_id uuid,
  p_activity_date date,
  p_limit integer default 500
)
returns table(id uuid,transaction_type text,direction text,amount numeric,payment_method_key text,
  payment_method_label text,payment_mode text,source text,paid_order_id uuid,location_id uuid,
  location_name text,operator_name_snapshot text,occurred_at timestamptz,note text,
  provider_transaction_id text,link_status text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid:=public.current_restaurant_id();
  v_account_location uuid;
  v_limit integer:=greatest(1,least(coalesce(p_limit,500),2000));
  v_from timestamptz;
  v_until timestamptz;
begin
  if v_restaurant_id is null or auth.uid() is null then raise exception 'authentication_required'; end if;
  if not(public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_transactions_permission_denied'; end if;
  if p_activity_date is null then raise exception 'cash_activity_date_required'; end if;
  select a.location_id into v_account_location from public.accounts a where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' and p_location_id is distinct from v_account_location then raise exception 'location_forbidden'; end if;
  if p_location_id is not null and not exists(select 1 from public.locations l where l.id=p_location_id and l.restaurant_id=v_restaurant_id and l.is_active) then raise exception 'cash_location_invalid'; end if;
  v_from := (p_activity_date::timestamp at time zone 'America/Lima');
  v_until := ((p_activity_date+1)::timestamp at time zone 'America/Lima');
  return query
  select tx.id,tx.transaction_type,tx.direction,tx.amount,tx.payment_method_key,
    coalesce(tx.payment_method_label_snapshot,public.payment_method_label(tx.restaurant_id,tx.payment_method_key)),
    tx.payment_mode,tx.source,tx.paid_order_id,tx.location_id,
    case when tx.location_id is null then 'Pendiente de vincular'
      when tx.source='provider' and tx.paid_order_id is not null and p_location_id is not null and tx.location_id<>p_location_id
        then 'Vinculado en '||coalesce(l.name,'otra sede') else coalesce(l.name,'—') end,
    tx.operator_name_snapshot,tx.occurred_at,tx.note,tx.provider_transaction_id,
    case when tx.location_id is null then 'pending' when tx.paid_order_id is not null then 'linked' else 'assigned' end
  from public.cash_transactions tx
  left join public.locations l on l.id=tx.location_id and l.restaurant_id=tx.restaurant_id
  where tx.restaurant_id=v_restaurant_id and tx.occurred_at>=v_from and tx.occurred_at<v_until
    and not(tx.source='provider' and tx.provider_key='culqi' and tx.location_id is null)
    and ((public.current_role_key()='admin' and (p_location_id is null or tx.location_id=p_location_id or tx.metadata->'shared_location_ids'?p_location_id::text))
      or (public.current_role_key()<>'admin' and (tx.location_id=v_account_location or tx.metadata->'shared_location_ids'?v_account_location::text)))
  order by tx.occurred_at desc,tx.id desc limit v_limit;
end;
$$;
revoke all on function public.list_cash_transactions_for_date(uuid,date,integer) from public,anon;
grant execute on function public.list_cash_transactions_for_date(uuid,date,integer) to authenticated;

create or replace function public.list_cash_transaction_dates(p_location_id uuid default null)
returns table(activity_date date)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid:=public.current_restaurant_id();
  v_account_location uuid;
begin
  if v_restaurant_id is null or auth.uid() is null then raise exception 'authentication_required'; end if;
  if not(public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_transactions_permission_denied'; end if;
  select a.location_id into v_account_location from public.accounts a where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' and p_location_id is distinct from v_account_location then raise exception 'location_forbidden'; end if;
  if p_location_id is not null and not exists(select 1 from public.locations l where l.id=p_location_id and l.restaurant_id=v_restaurant_id and l.is_active) then raise exception 'cash_location_invalid'; end if;
  return query select distinct (tx.occurred_at at time zone 'America/Lima')::date
    from public.cash_transactions tx
    where tx.restaurant_id=v_restaurant_id
      and not(tx.source='provider' and tx.provider_key='culqi' and tx.location_id is null)
      and ((public.current_role_key()='admin' and (p_location_id is null or tx.location_id=p_location_id or tx.metadata->'shared_location_ids'?p_location_id::text))
        or (public.current_role_key()<>'admin' and (tx.location_id=v_account_location or tx.metadata->'shared_location_ids'?v_account_location::text)))
    order by 1;
end;
$$;
revoke all on function public.list_cash_transaction_dates(uuid) from public,anon;
grant execute on function public.list_cash_transaction_dates(uuid) to authenticated;

notify pgrst,'reload schema';
commit;
