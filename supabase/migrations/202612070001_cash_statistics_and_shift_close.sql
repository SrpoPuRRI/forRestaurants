-- Surface operational cash summaries in Statistics and close sessions shortly
-- before the next configured location period, even when no browser is open.

create or replace function public.list_open_cash_statistics(p_location_id uuid default null)
returns table(
  cash_session_id uuid,
  location_id uuid,
  location_name text,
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
  v_account_location_id uuid;
begin
  if v_uid is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_permission('statistics') then raise exception 'statistics_permission_denied'; end if;
  select a.location_id into v_account_location_id
  from public.accounts a
  where a.auth_user_id=v_uid and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' then
    if v_account_location_id is null then raise exception 'cash_location_required'; end if;
    if p_location_id is not null and p_location_id is distinct from v_account_location_id then raise exception 'cash_location_forbidden'; end if;
  end if;
  if p_location_id is not null and not exists(
    select 1 from public.locations l where l.id=p_location_id and l.restaurant_id=v_restaurant_id and l.is_active
  ) then raise exception 'cash_location_invalid'; end if;

  return query
  select cs.id,cs.location_id,l.name,cs.shift_date,cs.shift_number,cs.opened_at,cs.operator_name_snapshot,
    cs.opening_amount::numeric,
    coalesce((select sum(o.total) from public.orders o where o.restaurant_id=cs.restaurant_id and o.cash_session_id=cs.id and o.location_id=cs.location_id and o.status='correct'),0)::numeric,
    coalesce((select sum(case when tx.direction='out' then -tx.amount else tx.amount end) from public.cash_transactions tx where tx.restaurant_id=cs.restaurant_id and tx.cash_session_id=cs.id and tx.location_id=cs.location_id),0)::numeric,
    coalesce((select sum(tx.amount) from public.cash_transactions tx where tx.restaurant_id=cs.restaurant_id and tx.cash_session_id=cs.id and tx.direction='in' and tx.payment_mode='manual'),0)::numeric,
    coalesce((select sum(tx.amount) from public.cash_transactions tx where tx.restaurant_id=cs.restaurant_id and tx.cash_session_id=cs.id and tx.direction='in' and tx.payment_mode='automatic'),0)::numeric,
    (cs.opening_amount + coalesce((select sum(case when tx.direction='out' then -tx.amount else tx.amount end) from public.cash_transactions tx where tx.restaurant_id=cs.restaurant_id and tx.cash_session_id=cs.id and tx.location_id=cs.location_id and tx.payment_method_key='cash'),0))::numeric
  from public.cash_sessions cs
  join public.locations l on l.id=cs.location_id and l.restaurant_id=cs.restaurant_id and l.is_active
  where cs.restaurant_id=v_restaurant_id and cs.state='open'
    and (public.current_role_key()='admin' or cs.location_id=v_account_location_id)
    and (p_location_id is null or cs.location_id=p_location_id)
  order by cs.opened_at, l.name;
end;
$$;
revoke all on function public.list_open_cash_statistics(uuid) from public,anon;
grant execute on function public.list_open_cash_statistics(uuid) to authenticated;

create or replace function public.reconcile_cash_sessions_near_shift()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_now_lima timestamp := clock_timestamp() at time zone 'America/Lima';
  v_session public.cash_sessions%rowtype;
  v_location_id uuid;
  v_order_ids uuid[];
  v_closed integer := 0;
begin
  for v_location_id in
    select distinct cs.location_id
    from public.cash_sessions cs
    where cs.state='open'
      and exists(
        select 1
        from generate_series((v_now_lima::date - 1), (v_now_lima::date + 8), interval '1 day') as days(day)
        join public.location_hours h on h.location_id=cs.location_id
          and h.weekday=extract(dow from days.day)::smallint and not h.closed
        where ((days.day::date + h.opens_at) at time zone 'America/Lima') > cs.opened_at
          and ((days.day::date + h.opens_at) at time zone 'America/Lima') <= v_now + interval '5 minutes'
      )
  loop
    -- Use the same lock order as manual close: location lock, then session row.
    perform pg_advisory_xact_lock(hashtextextended(
      (select l.restaurant_id::text||':'||l.id::text from public.locations l where l.id=v_location_id),0));
    select cs.* into v_session from public.cash_sessions cs
      where cs.location_id=v_location_id and cs.state='open' for update;
    if not found then continue; end if;
    -- Recheck under lock so a concurrent close or schedule edit wins cleanly.
    if not exists(
      select 1
      from generate_series((v_now_lima::date - 1), (v_now_lima::date + 8), interval '1 day') as days(day)
      join public.location_hours h on h.location_id=v_session.location_id
        and h.weekday=extract(dow from days.day)::smallint and not h.closed
      where ((days.day::date + h.opens_at) at time zone 'America/Lima') > v_session.opened_at
        and ((days.day::date + h.opens_at) at time zone 'America/Lima') <= v_now + interval '5 minutes'
    ) then continue; end if;

    perform 1 from public.open_orders o
      where o.restaurant_id=v_session.restaurant_id and o.location_id=v_session.location_id and o.status='open'
      order by o.id for update;
    select coalesce(array_agg(o.id),'{}'::uuid[]) into v_order_ids
      from public.open_orders o
      where o.restaurant_id=v_session.restaurant_id and o.location_id=v_session.location_id and o.status='open';
    if cardinality(v_order_ids)>0 then
      update public.open_orders o set status='cancelled',revision=o.revision+1,updated_at=v_now,closed_at=v_now
        where o.restaurant_id=v_session.restaurant_id and o.location_id=v_session.location_id and o.id=any(v_order_ids) and o.status='open';
      update public.kitchen_queue_entries k set status='cancelled',updated_at=v_now
        where k.restaurant_id=v_session.restaurant_id and k.source_order_kind='open' and k.source_order_id=any(v_order_ids) and k.status='queued';
      update public.salon_service_entries s set status='cancelled'
        where s.restaurant_id=v_session.restaurant_id and s.source_order_kind='open' and s.source_order_id=any(v_order_ids) and s.status='ready';
      delete from public.salon_open_order_links l where l.restaurant_id=v_session.restaurant_id and l.open_order_id=any(v_order_ids);
      update public.salon_tables t set status='free',updated_at=v_now where t.restaurant_id=v_session.restaurant_id and t.status='occupied'
        and not exists(select 1 from public.salon_open_order_links l where l.restaurant_id=t.restaurant_id and l.table_id=t.id)
        and not exists(select 1 from public.salon_service_entries s where s.restaurant_id=t.restaurant_id and s.table_id=t.id and s.status='ready')
        and not exists(select 1 from public.kitchen_queue_entries k where k.restaurant_id=t.restaurant_id and k.table_id=t.id and k.status='queued');
    end if;
    update public.cash_sessions cs set state='auto_closed',closed_by=null,
      closed_name_snapshot='Cierre automático por cambio de turno',closed_at=v_now
      where cs.id=v_session.id and cs.state='open';
    if found then v_closed:=v_closed+1; end if;
  end loop;
  return v_closed;
end;
$$;
revoke all on function public.reconcile_cash_sessions_near_shift() from public,anon,authenticated;

-- Run independently of browser heartbeats; the database closes a session at
-- the five-minute boundary and catches up if a scheduled run was delayed.
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;
do $$
declare v_job_id bigint;
begin
  if to_regnamespace('cron') is null then raise exception 'pg_cron_schema_unavailable'; end if;
  select jobid into v_job_id from cron.job where jobname='cash-session-shift-close' order by jobid desc limit 1;
  if v_job_id is not null then perform cron.unschedule(v_job_id); end if;
  perform cron.schedule('cash-session-shift-close','* * * * *','select public.reconcile_cash_sessions_near_shift()');
end;
$$;

notify pgrst,'reload schema';
