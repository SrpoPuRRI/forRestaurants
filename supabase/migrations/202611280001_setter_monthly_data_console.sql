-- Monthly activity inventory, auditable account/site history and safe historical purge for Setter.

create table if not exists public.restaurant_data_audit_events (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  entity_type text not null check (entity_type in ('account','location')),
  entity_id text not null,
  event_type text not null check (event_type in ('created','updated','deactivated','reactivated')),
  occurred_at timestamptz not null default clock_timestamp(),
  snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(snapshot) = 'object')
);
create index if not exists restaurant_data_audit_events_month_idx
  on public.restaurant_data_audit_events(restaurant_id, occurred_at desc);
alter table public.restaurant_data_audit_events enable row level security;
revoke all on public.restaurant_data_audit_events from anon, authenticated;
grant all on public.restaurant_data_audit_events to service_role;

create or replace function public.capture_restaurant_data_audit_event()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  row_data jsonb;
  prior_data jsonb;
  rid uuid;
  entity_key text;
  kind text;
  event_name text;
begin
  row_data := to_jsonb(new) - 'password' - 'passwords' - 'password_hash' - 'auth_user_id';
  rid := (row_data ->> 'restaurant_id')::uuid;
  entity_key := coalesce(to_jsonb(new) ->> 'id', to_jsonb(new) ->> 'auth_user_id');
  kind := case when tg_table_name = 'accounts' then 'account' else 'location' end;
  if tg_op = 'INSERT' then
    event_name := 'created';
  else
    prior_data := to_jsonb(old) - 'password' - 'passwords' - 'password_hash' - 'auth_user_id';
    if row_data is not distinct from prior_data then return new; end if;
    if coalesce(row_data ->> 'is_active', 'true') = 'false'
       and coalesce(prior_data ->> 'is_active', 'true') <> 'false' then
      event_name := 'deactivated';
    elsif coalesce(row_data ->> 'is_active', 'true') <> 'false'
       and coalesce(prior_data ->> 'is_active', 'true') = 'false' then
      event_name := 'reactivated';
    else
      event_name := 'updated';
    end if;
  end if;
  insert into public.restaurant_data_audit_events(restaurant_id, entity_type, entity_id, event_type, snapshot)
  values(rid, kind, entity_key, event_name, row_data);
  return new;
end;
$$;

drop trigger if exists accounts_data_audit on public.accounts;
create trigger accounts_data_audit
after insert or update of username, display_name, role_ids, schedule_ids, location_id, is_active on public.accounts
for each row execute function public.capture_restaurant_data_audit_event();
drop trigger if exists locations_data_audit on public.locations;
create trigger locations_data_audit
after insert or update of name, address, is_active on public.locations
for each row execute function public.capture_restaurant_data_audit_event();

-- Existing immutable-order protections remain in force except inside the service-only
-- monthly purge RPC. Authenticated clients cannot execute the RPC or delete these rows.
create or replace function public.guard_paid_order_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('app.setter_monthly_purge', true) = 'on' then return old; end if;
    raise exception 'Paid orders cannot be deleted';
  end if;
  if (to_jsonb(new) - 'status') is distinct from (to_jsonb(old) - 'status') then
    raise exception 'Paid order fields are immutable';
  end if;
  if old.status <> 'correct' or new.status <> 'erroneous'
     or not exists (select 1 from public.order_correction_events e where e.order_id = old.id and e.restaurant_id = old.restaurant_id) then
    raise exception 'Only an audited Correct to Erroneous transition is allowed';
  end if;
  return new;
end;
$$;

create or replace function public.reject_paid_order_detail_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and current_setting('app.setter_monthly_purge', true) = 'on' then return old; end if;
  raise exception 'Paid order details are immutable';
end;
$$;

create or replace function public.reject_order_correction_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and current_setting('app.setter_monthly_purge', true) = 'on' then return old; end if;
  raise exception 'Order correction events are append-only';
end;
$$;

create or replace function public.setter_data_months(p_restaurant_id uuid)
returns table(month_start date, total_records bigint, category_counts jsonb)
language sql stable security definer set search_path = '' as $$
  with activity as (
    select date_trunc('month', o.paid_at at time zone 'America/Lima')::date as month_start, 'paid_orders'::text as category from public.orders o where o.restaurant_id = p_restaurant_id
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

create or replace function public.setter_purge_data_month(p_restaurant_id uuid, p_month_start date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  current_month date := date_trunc('month', clock_timestamp() at time zone 'America/Lima')::date;
  deleted_orders bigint := 0;
  deleted_attendance bigint := 0;
  deleted_audit bigint := 0;
  deleted_open_orders bigint := 0;
  deleted_corrections bigint := 0;
  deleted_kitchen bigint := 0;
  deleted_salon bigint := 0;
  deleted_print_jobs bigint := 0;
  deleted_print_runs bigint := 0;
  affected_rows bigint := 0;
begin
  if p_restaurant_id is null or p_month_start is null or extract(day from p_month_start) <> 1 then raise exception 'invalid_restaurant_month'; end if;
  if p_month_start >= current_month then raise exception 'current_month_cannot_be_deleted'; end if;
  if not exists(select 1 from public.restaurants where id = p_restaurant_id) then raise exception 'restaurant_not_found'; end if;

  perform set_config('app.setter_monthly_purge', 'on', true);
  create temporary table if not exists setter_purge_orders(id uuid primary key) on commit drop;
  create temporary table if not exists setter_purge_open_orders(id uuid primary key) on commit drop;
  truncate table pg_temp.setter_purge_orders;
  truncate table pg_temp.setter_purge_open_orders;
  insert into pg_temp.setter_purge_orders(id)
    select o.id from public.orders o
    where o.restaurant_id = p_restaurant_id
      and o.paid_at >= (p_month_start::timestamp at time zone 'America/Lima')
      and o.paid_at < ((p_month_start + interval '1 month')::timestamp at time zone 'America/Lima');

  delete from public.order_correction_events e using pg_temp.setter_purge_orders target
    where e.restaurant_id = p_restaurant_id and e.order_id = target.id;
  get diagnostics deleted_corrections = row_count;
  delete from public.order_correction_events e
    where e.restaurant_id = p_restaurant_id
      and e.corrected_at >= (p_month_start::timestamp at time zone 'America/Lima')
      and e.corrected_at < ((p_month_start + interval '1 month')::timestamp at time zone 'America/Lima');
  get diagnostics affected_rows = row_count;
  deleted_corrections := deleted_corrections + affected_rows;
  delete from public.order_item_addons a using public.order_items i, pg_temp.setter_purge_orders target
    where a.restaurant_id = p_restaurant_id and a.order_item_id = i.id and i.restaurant_id = p_restaurant_id and i.order_id = target.id;
  delete from public.order_items i using pg_temp.setter_purge_orders target
    where i.restaurant_id = p_restaurant_id and i.order_id = target.id;

  delete from public.salon_open_order_links l using public.open_orders o, pg_temp.setter_purge_orders target
    where l.restaurant_id = p_restaurant_id and l.open_order_id = o.id and o.restaurant_id = p_restaurant_id and o.paid_order_id = target.id;
  delete from public.salon_service_entries s using pg_temp.setter_purge_orders target
    where s.restaurant_id = p_restaurant_id and s.source_order_kind = 'paid' and s.source_order_id = target.id;
  delete from public.kitchen_queue_entries k using pg_temp.setter_purge_orders target
    where k.restaurant_id = p_restaurant_id and k.source_order_kind = 'paid' and k.source_order_id = target.id;
  delete from public.open_orders o using pg_temp.setter_purge_orders target
    where o.restaurant_id = p_restaurant_id and o.paid_order_id = target.id;
  get diagnostics deleted_open_orders = row_count;
  delete from public.orders o using pg_temp.setter_purge_orders target
    where o.restaurant_id = p_restaurant_id and o.id = target.id;
  get diagnostics deleted_orders = row_count;

  delete from public.salon_service_entries s
    where s.restaurant_id = p_restaurant_id and s.status in ('delivered','cancelled')
      and ((s.queued_at >= (p_month_start::timestamp at time zone 'America/Lima') and s.queued_at < ((p_month_start + interval '1 month')::timestamp at time zone 'America/Lima'))
        or (s.delivered_at >= (p_month_start::timestamp at time zone 'America/Lima') and s.delivered_at < ((p_month_start + interval '1 month')::timestamp at time zone 'America/Lima')));
  get diagnostics deleted_salon = row_count;
  delete from public.kitchen_queue_entries k
    where k.restaurant_id = p_restaurant_id and k.status in ('completed','cancelled')
      and ((k.queued_at >= (p_month_start::timestamp at time zone 'America/Lima') and k.queued_at < ((p_month_start + interval '1 month')::timestamp at time zone 'America/Lima'))
        or (coalesce(k.completed_at, k.updated_at) >= (p_month_start::timestamp at time zone 'America/Lima') and coalesce(k.completed_at, k.updated_at) < ((p_month_start + interval '1 month')::timestamp at time zone 'America/Lima')));
  get diagnostics deleted_kitchen = row_count;

  delete from public.attendance_records a
    where a.restaurant_id = p_restaurant_id
      and a.occurred_at >= (p_month_start::timestamp at time zone 'America/Lima')
      and a.occurred_at < ((p_month_start + interval '1 month')::timestamp at time zone 'America/Lima');
  get diagnostics deleted_attendance = row_count;
  delete from public.attendance_records a
    where a.restaurant_id = p_restaurant_id
      and a.recorded_at >= (p_month_start::timestamp at time zone 'America/Lima')
      and a.recorded_at < ((p_month_start + interval '1 month')::timestamp at time zone 'America/Lima');
  get diagnostics affected_rows = row_count;
  deleted_attendance := deleted_attendance + affected_rows;

  insert into pg_temp.setter_purge_open_orders(id)
    select o.id from public.open_orders o
    where o.restaurant_id = p_restaurant_id and o.status <> 'open'
      and ((o.created_at >= (p_month_start::timestamp at time zone 'America/Lima') and o.created_at < ((p_month_start + interval '1 month')::timestamp at time zone 'America/Lima'))
        or (coalesce(o.closed_at, o.updated_at) >= (p_month_start::timestamp at time zone 'America/Lima') and coalesce(o.closed_at, o.updated_at) < ((p_month_start + interval '1 month')::timestamp at time zone 'America/Lima')))
      and not exists (select 1 from pg_temp.setter_purge_orders target where target.id = o.paid_order_id);
  delete from public.salon_open_order_links l using pg_temp.setter_purge_open_orders target
    where l.restaurant_id = p_restaurant_id and l.open_order_id = target.id;
  delete from public.salon_service_entries s using pg_temp.setter_purge_open_orders target
    where s.restaurant_id = p_restaurant_id and s.source_order_kind = 'open' and s.source_order_id = target.id;
  delete from public.kitchen_queue_entries k using pg_temp.setter_purge_open_orders target
    where k.restaurant_id = p_restaurant_id and k.source_order_kind = 'open' and k.source_order_id = target.id;
  delete from public.open_orders o using pg_temp.setter_purge_open_orders target
    where o.restaurant_id = p_restaurant_id and o.id = target.id;
  get diagnostics affected_rows = row_count;
  deleted_open_orders := deleted_open_orders + affected_rows;

  delete from public.restaurant_data_audit_events e
    where e.restaurant_id = p_restaurant_id
      and e.occurred_at >= (p_month_start::timestamp at time zone 'America/Lima')
      and e.occurred_at < ((p_month_start + interval '1 month')::timestamp at time zone 'America/Lima');
  get diagnostics deleted_audit = row_count;

  delete from public.printing_jobs j
    where j.restaurant_id = p_restaurant_id and j.status in ('success','failed')
      and j.created_at >= (p_month_start::timestamp at time zone 'America/Lima')
      and j.created_at < ((p_month_start + interval '1 month')::timestamp at time zone 'America/Lima');
  get diagnostics deleted_print_jobs = row_count;

  delete from public.printing_flow_runs r
    where r.restaurant_id = p_restaurant_id
      and r.created_at >= (p_month_start::timestamp at time zone 'America/Lima')
      and r.created_at < ((p_month_start + interval '1 month')::timestamp at time zone 'America/Lima')
      and not exists (select 1 from public.printing_jobs j where j.flow_run_id = r.id and j.status in ('published','taken'));
  get diagnostics deleted_print_runs = row_count;

  return jsonb_build_object(
    'restaurant_id', p_restaurant_id, 'month_start', p_month_start,
    'deleted', jsonb_build_object('paid_orders', deleted_orders, 'payment_corrections', deleted_corrections, 'attendance', deleted_attendance,
      'account_and_location_history', deleted_audit, 'closed_open_orders', deleted_open_orders,
      'kitchen_history', deleted_kitchen, 'salon_history', deleted_salon,
      'printing_runs', deleted_print_runs, 'printing_jobs', deleted_print_jobs),
    'preserved', jsonb_build_array('current_accounts', 'current_locations', 'active_open_orders', 'unfinished_print_jobs')
  );
end;
$$;

revoke all on function public.setter_data_months(uuid) from public, anon, authenticated;
revoke all on function public.setter_purge_data_month(uuid, date) from public, anon, authenticated;
grant execute on function public.setter_data_months(uuid) to service_role;
grant execute on function public.setter_purge_data_month(uuid, date) to service_role;

