-- Allow multiple weekly intervals per location, including overnight spans,
-- and bind every Caja session to the location whose hours authorize it.

alter table public.location_hours
  add column if not exists period_order smallint not null default 1,
  add column if not exists ends_next_day boolean not null default false;

alter table public.location_hours drop constraint if exists location_hours_location_id_weekday_key;
alter table public.location_hours drop constraint if exists location_hours_check;
alter table public.location_hours drop constraint if exists location_hours_weekday_period_key;
alter table public.location_hours drop constraint if exists location_hours_period_valid;
alter table public.location_hours
  add constraint location_hours_weekday_period_key unique(location_id,weekday,period_order),
  add constraint location_hours_period_valid check (
    period_order > 0 and (
      (closed and period_order = 1 and opens_at is null and closes_at is null and not ends_next_day)
      or
      (not closed and opens_at is not null and closes_at is not null and opens_at <> closes_at
        and (ends_next_day or opens_at < closes_at))
    )
  );

alter table public.cash_sessions add column if not exists location_id uuid;
insert into public.locations(restaurant_id,name)
select r.id,'Sede principal' from public.restaurants r
where not exists(select 1 from public.locations l where l.restaurant_id=r.id);
update public.cash_sessions cs set location_id=coalesce(
  (select a.location_id from public.accounts a where a.auth_user_id=cs.opened_by and a.restaurant_id=cs.restaurant_id),
  (select l.id from public.locations l where l.restaurant_id=cs.restaurant_id order by l.created_at,l.id limit 1)
) where cs.location_id is null;
alter table public.cash_sessions alter column location_id set not null;
alter table public.cash_sessions drop constraint if exists cash_sessions_location_restaurant_fk;
alter table public.cash_sessions add constraint cash_sessions_location_restaurant_fk
  foreign key(location_id,restaurant_id) references public.locations(id,restaurant_id) on delete restrict;
alter table public.cash_sessions drop constraint if exists cash_sessions_restaurant_id_shift_date_shift_number_key;

-- The previous schema had one Caja per restaurant. Split each legacy session
-- into per-location sessions wherever its orders or transactions span sites.
create temporary table cash_session_location_remap (
  old_session_id uuid not null,
  location_id uuid not null,
  session_id uuid not null,
  primary key(old_session_id,location_id)
);
insert into pg_temp.cash_session_location_remap(old_session_id,location_id,session_id)
select cs.id,cs.location_id,cs.id from public.cash_sessions cs;
insert into pg_temp.cash_session_location_remap(old_session_id,location_id,session_id)
select distinct cs.id,refs.location_id,gen_random_uuid()
from public.cash_sessions cs
join (
  select o.cash_session_id as session_id,o.location_id from public.orders o where o.cash_session_id is not null
  union
  select tx.cash_session_id,tx.location_id from public.cash_transactions tx where tx.cash_session_id is not null
) refs on refs.session_id=cs.id
where refs.location_id is distinct from cs.location_id;
insert into public.cash_sessions(id,restaurant_id,location_id,shift_date,shift_number,opened_by,operator_name_snapshot,opened_at,opening_amount,closed_by,closed_name_snapshot,closed_at,state,created_at)
select m.session_id,cs.restaurant_id,m.location_id,cs.shift_date,cs.shift_number,cs.opened_by,cs.operator_name_snapshot,cs.opened_at,
  0,cs.closed_by,cs.closed_name_snapshot,cs.closed_at,cs.state,cs.created_at
from pg_temp.cash_session_location_remap m join public.cash_sessions cs on cs.id=m.old_session_id
where m.session_id is distinct from m.old_session_id;
update public.orders o set cash_session_id=m.session_id
from pg_temp.cash_session_location_remap m
where o.cash_session_id=m.old_session_id and o.location_id=m.location_id and o.cash_session_id is distinct from m.session_id;
update public.cash_transactions tx set cash_session_id=m.session_id
from pg_temp.cash_session_location_remap m
where tx.cash_session_id=m.old_session_id and tx.location_id=m.location_id and tx.cash_session_id is distinct from m.session_id;
drop table pg_temp.cash_session_location_remap;
alter table public.cash_sessions drop constraint if exists cash_sessions_location_shift_key;
alter table public.cash_sessions add constraint cash_sessions_location_shift_key unique(restaurant_id,location_id,shift_date,shift_number);
drop index if exists public.cash_sessions_one_open_per_restaurant_idx;
create unique index if not exists cash_sessions_one_open_per_location_idx
  on public.cash_sessions(restaurant_id,location_id) where state='open';
create index if not exists cash_sessions_location_time_idx
  on public.cash_sessions(restaurant_id,location_id,opened_at desc);

create or replace function public.cash_validate_location_schedule(p_location_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_restaurant_id uuid:=public.current_restaurant_id();
begin
  if p_location_id is null or not exists(select 1 from public.locations l where l.id=p_location_id and l.restaurant_id=v_restaurant_id and l.is_active) then
    raise exception 'cash_location_invalid';
  end if;
  if exists(
    select 1 from public.location_hours c where c.location_id=p_location_id and c.closed
      and exists(select 1 from public.location_hours o where o.location_id=c.location_id and o.weekday=c.weekday and not o.closed)
  ) then raise exception 'location_schedule_invalid'; end if;
  if exists(
    select 1 from public.location_hours a join public.location_hours b
      on b.location_id=a.location_id and b.weekday=a.weekday and b.period_order>a.period_order
    where a.location_id=p_location_id and not a.closed and not b.closed
      and (extract(hour from a.opens_at)*60+extract(minute from a.opens_at)) <
          (extract(hour from b.closes_at)*60+extract(minute from b.closes_at)+case when b.ends_next_day then 1440 else 0 end)
      and (extract(hour from b.opens_at)*60+extract(minute from b.opens_at)) <
          (extract(hour from a.closes_at)*60+extract(minute from a.closes_at)+case when a.ends_next_day then 1440 else 0 end)
  ) then raise exception 'location_schedule_invalid'; end if;
  if exists(
    select 1 from public.location_hours overnight
    join lateral (
      select min(extract(hour from next_day.opens_at)*60+extract(minute from next_day.opens_at)) as first_open
      from public.location_hours next_day
      where next_day.location_id=overnight.location_id and next_day.weekday=((overnight.weekday+1)%7) and not next_day.closed
    ) next_hours on next_hours.first_open is not null
    where overnight.location_id=p_location_id and not overnight.closed and overnight.ends_next_day
      and (next_hours.first_open-(extract(hour from overnight.closes_at)*60+extract(minute from overnight.closes_at))) not between 0 and 60
  ) then raise exception 'location_schedule_invalid'; end if;
end;
$$;
revoke all on function public.cash_validate_location_schedule(uuid) from public,anon,authenticated;

create or replace function public.cash_assert_location_schedule(p_location_id uuid,p_at timestamptz default clock_timestamp())
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_local timestamp;
  v_weekday integer;
  v_clock time;
  v_has_schedule boolean;
begin
  perform 1 from public.locations l where l.id=p_location_id and l.is_active for share;
  if not found then raise exception 'cash_location_invalid'; end if;
  perform public.cash_validate_location_schedule(p_location_id);

  select exists(select 1 from public.location_hours h where h.location_id=p_location_id and not h.closed)
    into v_has_schedule;
  if not v_has_schedule then raise exception 'cash_location_schedule_unconfigured'; end if;

  v_local := p_at at time zone 'America/Lima';
  v_weekday := extract(dow from v_local)::integer;
  v_clock := v_local::time;
  if not (
    exists(
      select 1 from public.location_hours h
      where h.location_id=p_location_id and h.weekday=v_weekday and not h.closed
        and ((h.ends_next_day and v_clock>=h.opens_at) or (not h.ends_next_day and v_clock>=h.opens_at and v_clock<h.closes_at))
    )
    or exists(
      select 1 from public.location_hours h
      where h.location_id=p_location_id and h.weekday=((v_weekday+6)%7) and not h.closed
        and h.ends_next_day and v_clock<h.closes_at
    )
  ) then raise exception 'cash_outside_location_hours'; end if;
end;
$$;
revoke all on function public.cash_assert_location_schedule(uuid,timestamptz) from public,anon,authenticated;

create or replace function public.save_location_hours(p_location_id uuid,p_hours jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_restaurant_id uuid:=public.current_restaurant_id(); v_count integer;
begin
  if auth.uid() is null or v_restaurant_id is null or public.current_role_key()<>'admin' then raise exception 'location_schedule_permission_denied'; end if;
  if jsonb_typeof(p_hours) is distinct from 'array' then raise exception 'location_schedule_payload_invalid'; end if;
  perform 1 from public.locations l where l.id=p_location_id and l.restaurant_id=v_restaurant_id and l.is_active for update;
  if not found then raise exception 'cash_location_invalid'; end if;
  delete from public.location_hours h where h.location_id=p_location_id;
  insert into public.location_hours(location_id,weekday,period_order,opens_at,closes_at,closed,ends_next_day)
  select p_location_id,x.weekday,x.period_order,x.opens_at,x.closes_at,x.closed,x.ends_next_day
  from jsonb_to_recordset(p_hours) as x(weekday smallint,period_order smallint,opens_at time,closes_at time,closed boolean,ends_next_day boolean);
  get diagnostics v_count=row_count;
  perform public.cash_validate_location_schedule(p_location_id);
  return v_count;
end;
$$;
revoke all on function public.save_location_hours(uuid,jsonb) from public,anon;
grant execute on function public.save_location_hours(uuid,jsonb) to authenticated;

create or replace function public.cash_require_open_session(p_restaurant_id uuid,p_location_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_session_id uuid;
begin
  if p_restaurant_id is null or p_restaurant_id is distinct from public.current_restaurant_id() or p_location_id is null then
    raise exception 'cash_restaurant_mismatch';
  end if;
  select cs.id into v_session_id from public.cash_sessions cs
  where cs.restaurant_id=p_restaurant_id and cs.location_id=p_location_id and cs.state='open' for update;
  if v_session_id is null then raise exception 'cash_session_closed'; end if;
  return v_session_id;
end;
$$;
revoke all on function public.cash_require_open_session(uuid,uuid) from public,anon,authenticated;

create or replace function public.orders_attach_cash_session()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.cash_require_salon_tables(new.restaurant_id);
  new.cash_session_id:=public.cash_require_open_session(new.restaurant_id,new.location_id);
  return new;
end;
$$;
revoke all on function public.orders_attach_cash_session() from public,anon,authenticated;

create or replace function public.open_orders_require_cash()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='INSERT' or (new.status='open' and (new.items is distinct from old.items or new.note is distinct from old.note)) then
    perform public.cash_require_salon_tables(new.restaurant_id);
    perform public.cash_require_open_session(new.restaurant_id,new.location_id);
  end if;
  return new;
end;
$$;
revoke all on function public.open_orders_require_cash() from public,anon,authenticated;

drop function if exists public.open_cash_session(numeric);
drop function if exists public.open_cash_session(numeric,uuid);
create function public.open_cash_session(p_opening_amount numeric,p_location_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid:=public.current_restaurant_id();
  v_uid uuid:=auth.uid();
  v_name text;
  v_account_location_id uuid;
  v_session public.cash_sessions%rowtype;
  v_date date:=(clock_timestamp() at time zone 'America/Lima')::date;
  v_shift integer;
  v_lock_key bigint;
begin
  if v_uid is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not (public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_permission_denied'; end if;
  if p_opening_amount is null or p_opening_amount<0 or p_opening_amount<>round(p_opening_amount,2) then raise exception 'cash_opening_amount_invalid'; end if;
  select a.display_name,a.location_id into v_name,v_account_location_id
  from public.accounts a where a.auth_user_id=v_uid and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' and p_location_id is distinct from v_account_location_id then raise exception 'cash_location_forbidden'; end if;
  perform public.cash_assert_location_schedule(p_location_id,clock_timestamp());
  v_lock_key:=hashtextextended(v_restaurant_id::text||':'||p_location_id::text,0);
  perform pg_advisory_xact_lock(v_lock_key);
  if exists(select 1 from public.cash_sessions cs where cs.restaurant_id=v_restaurant_id and cs.location_id=p_location_id and cs.state='open') then
    raise exception 'cash_session_already_open';
  end if;
  select coalesce(max(cs.shift_number),0)+1 into v_shift from public.cash_sessions cs
  where cs.restaurant_id=v_restaurant_id and cs.location_id=p_location_id and cs.shift_date=v_date;
  insert into public.cash_sessions(restaurant_id,location_id,shift_date,shift_number,opened_by,operator_name_snapshot,opening_amount)
  values(v_restaurant_id,p_location_id,v_date,v_shift,v_uid,v_name,p_opening_amount) returning * into v_session;
  return jsonb_build_object('id',v_session.id,'is_open',true,'location_id',p_location_id,
    'shift_date',v_session.shift_date,'shift_number',v_session.shift_number,'opened_by',v_session.operator_name_snapshot,
    'opened_at',v_session.opened_at,'opening_amount',v_session.opening_amount);
end;
$$;

drop function if exists public.close_cash_session();
drop function if exists public.close_cash_session(uuid);
create function public.close_cash_session(p_location_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid:=public.current_restaurant_id();
  v_uid uuid:=auth.uid();
  v_name text;
  v_account_location_id uuid;
  v_location_id uuid:=p_location_id;
  v_session public.cash_sessions%rowtype;
  v_closed_at timestamptz:=clock_timestamp();
  v_order_ids uuid[]:='{}'::uuid[];
begin
  if v_uid is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not (public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_permission_denied'; end if;
  select a.display_name,a.location_id into v_name,v_account_location_id
  from public.accounts a where a.auth_user_id=v_uid and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if v_location_id is null then v_location_id:=v_account_location_id; end if;
  if v_location_id is null or (public.current_role_key()<>'admin' and v_location_id is distinct from v_account_location_id) then raise exception 'cash_location_forbidden'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_restaurant_id::text||':'||v_location_id::text,0));
  select cs.* into v_session from public.cash_sessions cs
  where cs.restaurant_id=v_restaurant_id and cs.location_id=v_location_id and cs.state='open' for update;
  if not found then raise exception 'cash_session_closed'; end if;
  perform 1 from public.open_orders o where o.restaurant_id=v_restaurant_id and o.location_id=v_location_id and o.status='open' order by o.id for update;
  select coalesce(array_agg(o.id),'{}'::uuid[]) into v_order_ids from public.open_orders o
  where o.restaurant_id=v_restaurant_id and o.location_id=v_location_id and o.status='open';
  if cardinality(v_order_ids)>0 then
    update public.open_orders o set status='cancelled',revision=o.revision+1,updated_at=v_closed_at,closed_at=v_closed_at
    where o.restaurant_id=v_restaurant_id and o.location_id=v_location_id and o.id=any(v_order_ids) and o.status='open';
    update public.kitchen_queue_entries k set status='cancelled',updated_at=v_closed_at
    where k.restaurant_id=v_restaurant_id and k.source_order_kind='open' and k.source_order_id=any(v_order_ids) and k.status='queued';
    update public.salon_service_entries s set status='cancelled'
    where s.restaurant_id=v_restaurant_id and s.source_order_kind='open' and s.source_order_id=any(v_order_ids) and s.status='ready';
    delete from public.salon_open_order_links l where l.restaurant_id=v_restaurant_id and l.open_order_id=any(v_order_ids);
    update public.salon_tables t set status='free',updated_at=v_closed_at where t.restaurant_id=v_restaurant_id and t.status='occupied'
      and not exists(select 1 from public.salon_open_order_links l where l.restaurant_id=t.restaurant_id and l.table_id=t.id)
      and not exists(select 1 from public.salon_service_entries s where s.restaurant_id=t.restaurant_id and s.table_id=t.id and s.status='ready')
      and not exists(select 1 from public.kitchen_queue_entries k where k.restaurant_id=t.restaurant_id and k.table_id=t.id and k.status='queued');
  end if;
  update public.cash_sessions cs set state='closed',closed_by=v_uid,closed_name_snapshot=v_name,closed_at=v_closed_at
  where cs.id=v_session.id and cs.restaurant_id=v_restaurant_id returning * into v_session;
  return jsonb_build_object('id',v_session.id,'is_open',false,'location_id',v_session.location_id,
    'shift_date',v_session.shift_date,'shift_number',v_session.shift_number,'opened_by',v_session.operator_name_snapshot,
    'opened_at',v_session.opened_at,'opening_amount',v_session.opening_amount,
    'closed_by',v_session.closed_name_snapshot,'closed_at',v_session.closed_at,'cancelled_open_orders',cardinality(v_order_ids));
end;
$$;

drop function if exists public.get_cashier_status();
drop function if exists public.get_cashier_status(uuid);
create function public.get_cashier_status(p_location_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid:=public.current_restaurant_id();
  v_uid uuid:=auth.uid();
  v_location_id uuid:=p_location_id;
  v_account_location_id uuid;
  v_location_name text;
  v_salon_required boolean:=false;
  v_salon_tables_configured boolean:=false;
  v_session public.cash_sessions%rowtype;
  v_sales numeric(12,2):=0;
  v_net_movements numeric(12,2):=0;
  v_cash_movements numeric(12,2):=0;
  v_manual numeric(12,2):=0;
  v_automatic numeric(12,2):=0;
begin
  if v_restaurant_id is null or v_uid is null then raise exception 'authentication_required'; end if;
  if not (public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_permission_denied'; end if;
  select a.location_id into v_account_location_id from public.accounts a
  where a.auth_user_id=v_uid and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if v_location_id is null then v_location_id:=v_account_location_id; end if;
  if v_location_id is null then raise exception 'cash_location_required'; end if;
  if public.current_role_key()<>'admin' and v_location_id is distinct from v_account_location_id then raise exception 'cash_location_forbidden'; end if;
  select l.name into v_location_name from public.locations l where l.id=v_location_id and l.restaurant_id=v_restaurant_id and l.is_active;
  if not found then raise exception 'cash_location_invalid'; end if;
  select coalesce('salon'=any(r.needs),false),exists(select 1 from public.salon_tables t where t.restaurant_id=r.id)
  into v_salon_required,v_salon_tables_configured from public.restaurants r where r.id=v_restaurant_id;
  select cs.* into v_session from public.cash_sessions cs
  where cs.restaurant_id=v_restaurant_id and cs.location_id=v_location_id and cs.state='open';
  if not found then return jsonb_build_object('is_open',false,'location_id',v_location_id,'location_name',v_location_name,
    'salon_required',v_salon_required,'salon_tables_configured',v_salon_tables_configured); end if;
  select coalesce(sum(o.total) filter(where o.status='correct'),0)::numeric(12,2) into v_sales
  from public.orders o where o.restaurant_id=v_restaurant_id and o.cash_session_id=v_session.id and o.location_id=v_location_id;
  select coalesce(sum(case when tx.direction='out' then -tx.amount else tx.amount end),0)::numeric(12,2),
    coalesce(sum(case when tx.direction='out' then -tx.amount else tx.amount end) filter(where tx.payment_method_key='cash'),0)::numeric(12,2),
    coalesce(sum(tx.amount) filter(where tx.direction='in' and tx.payment_mode='manual'),0)::numeric(12,2),
    coalesce(sum(tx.amount) filter(where tx.direction='in' and tx.payment_mode='automatic'),0)::numeric(12,2)
  into v_net_movements,v_cash_movements,v_manual,v_automatic
  from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.cash_session_id=v_session.id and tx.location_id=v_location_id;
  return jsonb_build_object('id',v_session.id,'is_open',true,'location_id',v_location_id,'location_name',v_location_name,
    'shift_date',v_session.shift_date,'shift_number',v_session.shift_number,'opened_by',v_session.operator_name_snapshot,
    'opened_at',v_session.opened_at,'opening_amount',v_session.opening_amount,'salon_required',v_salon_required,
    'salon_tables_configured',v_salon_tables_configured,'sales_total',v_sales,'net_movements',v_net_movements,
    'manual_payments',v_manual,'automatic_payments',v_automatic,'cash_balance',v_session.opening_amount+v_cash_movements);
end;
$$;

revoke all on function public.open_cash_session(numeric,uuid) from public,anon;
revoke all on function public.close_cash_session(uuid) from public,anon;
revoke all on function public.get_cashier_status(uuid) from public,anon;
grant execute on function public.open_cash_session(numeric,uuid) to authenticated;
grant execute on function public.close_cash_session(uuid) to authenticated;
grant execute on function public.get_cashier_status(uuid) to authenticated;

notify pgrst,'reload schema';
