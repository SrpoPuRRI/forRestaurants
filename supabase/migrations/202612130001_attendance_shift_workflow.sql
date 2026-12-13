-- Shift-linked attendance, server-owned transitions, and bounded history reads.
-- Historical records remain append-only; this migration adds explicit shift
-- occurrences instead of guessing from the employee's latest global event.

alter table public.account_shift_assignments
  add column if not exists match_shift_end boolean not null default false;

create or replace function public.account_shift_assignment_validate()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_account_location uuid; v_shift public.location_hours%rowtype; v_length integer; v_weekly integer;
begin
  select account.location_id into v_account_location from public.accounts account
    where account.auth_user_id=new.auth_user_id and account.restaurant_id=new.restaurant_id and account.is_active;
  if not found then raise exception 'account_shift_account_unavailable'; end if;
  if v_account_location is distinct from new.location_id then raise exception 'account_shift_location_mismatch'; end if;
  select * into v_shift from public.location_hours where id=new.location_hour_id and location_id=new.location_id;
  if not found or v_shift.closed or v_shift.opens_at is null or v_shift.closes_at is null then raise exception 'account_shift_not_available'; end if;
  v_length := case when v_shift.ends_next_day
    then 1440-(extract(hour from v_shift.opens_at)::integer*60+extract(minute from v_shift.opens_at)::integer)+(extract(hour from v_shift.closes_at)::integer*60+extract(minute from v_shift.closes_at)::integer)
    else (extract(hour from v_shift.closes_at)::integer*60+extract(minute from v_shift.closes_at)::integer)-(extract(hour from v_shift.opens_at)::integer*60+extract(minute from v_shift.opens_at)::integer) end;
  if new.match_shift_end then new.work_minutes:=v_length; end if;
  if new.work_minutes>v_length then raise exception 'account_shift_duration_exceeds_period'; end if;
  select coalesce(sum(work_minutes),0) into v_weekly from public.account_shift_assignments
    where auth_user_id=new.auth_user_id and restaurant_id=new.restaurant_id and id is distinct from new.id;
  if v_weekly+new.work_minutes>5760 then raise exception 'account_shift_weekly_limit_exceeded'; end if;
  return new;
end; $$;
drop trigger if exists account_shift_assignment_validate on public.account_shift_assignments;
create trigger account_shift_assignment_validate before insert or update of auth_user_id,restaurant_id,location_id,location_hour_id,work_minutes,match_shift_end
on public.account_shift_assignments for each row execute function public.account_shift_assignment_validate();


alter table public.attendance_records
  add column if not exists shift_occurrence_id uuid,
  drop constraint if exists attendance_records_method_check;
alter table public.attendance_records
  add constraint attendance_records_method_check
  check (method in ('self','peer','admin','admin_correction','system_assumed'));

create table if not exists public.attendance_shift_occurrences (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  auth_user_id uuid not null references public.accounts(auth_user_id) on delete cascade,
  assistance_id uuid not null references public.attendance_objects(id) on delete restrict,
  assignment_id uuid references public.account_shift_assignments(id) on delete set null,
  location_id uuid not null references public.locations(id) on delete restrict,
  location_hour_id uuid,
  work_date date not null,
  turn_number smallint not null,
  scheduled_start timestamptz not null,
  scheduled_end timestamptz not null,
  planned_end timestamptz not null,
  planned_minutes integer not null check (planned_minutes between 1 and 1440),
  entry_required boolean not null,
  exit_required boolean not null,
  checked_in_at timestamptz,
  checked_out_at timestamptz,
  check_in_record_id uuid references public.attendance_records(id) on delete set null,
  check_out_record_id uuid references public.attendance_records(id) on delete set null,
  last_activity_at timestamptz,
  prompt_at timestamptz,
  auto_closed_at timestamptz,
  auto_close_reason text check (auto_close_reason in ('next_shift','timeout','planned_end')),
  status text not null default 'pending' check (status in ('pending','working','completed')),
  created_at timestamptz not null default now(),
  unique (auth_user_id, assignment_id, work_date),
  check (scheduled_end > scheduled_start),
  check (planned_end > scheduled_start)
);
alter table public.attendance_shift_occurrences
  add column if not exists cancelled_at timestamptz;
create or replace function public.account_shift_assignment_cancel_future_occurrences()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.attendance_shift_occurrences set cancelled_at=now()
  where assignment_id=old.id and cancelled_at is null and status='pending'
    and checked_in_at is null and planned_end>now();
  return old;
end; $$;
drop trigger if exists account_shift_assignment_cancel_occurrences on public.account_shift_assignments;
create trigger account_shift_assignment_cancel_occurrences before delete on public.account_shift_assignments
for each row execute function public.account_shift_assignment_cancel_future_occurrences();
create index if not exists attendance_occurrences_restaurant_date_idx
  on public.attendance_shift_occurrences(restaurant_id, work_date desc, auth_user_id);
create index if not exists attendance_occurrences_user_active_idx
  on public.attendance_shift_occurrences(auth_user_id, scheduled_start desc)
  where status <> 'completed';
alter table public.attendance_records
  add constraint attendance_records_occurrence_fk foreign key (shift_occurrence_id)
  references public.attendance_shift_occurrences(id) on delete restrict;
create index if not exists attendance_records_occurrence_idx
  on public.attendance_records(shift_occurrence_id, event_type);

create table if not exists public.employee_shift_notes (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  auth_user_id uuid not null references public.accounts(auth_user_id) on delete cascade,
  occurrence_id uuid not null unique references public.attendance_shift_occurrences(id) on delete restrict,
  note text not null default '' check (length(note) <= 5000),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists employee_shift_notes_history_idx
  on public.employee_shift_notes(auth_user_id, created_at desc) where note <> '';

create table if not exists public.employee_hourly_rates (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  auth_user_id uuid not null references public.accounts(auth_user_id) on delete cascade,
  rate numeric(10,2) not null check (rate >= 0),
  updated_at timestamptz not null default now(),
  primary key (restaurant_id, auth_user_id)
);

alter table public.attendance_shift_occurrences enable row level security;
alter table public.employee_shift_notes enable row level security;
alter table public.employee_hourly_rates enable row level security;
drop policy if exists attendance_occurrence_self_admin_read on public.attendance_shift_occurrences;
create policy attendance_occurrence_self_admin_read on public.attendance_shift_occurrences
  for select to authenticated using (
    restaurant_id=(select public.current_restaurant_id()) and
    (auth_user_id=(select auth.uid()) or (select public.current_role_key())='admin')
  );
drop policy if exists "attendance records team read" on public.attendance_records;
create policy "attendance records own or admin read" on public.attendance_records
  for select to authenticated using (
    restaurant_id=(select public.current_restaurant_id()) and
    (exists(select 1 from public.accounts a where a.auth_user_id=(select auth.uid()) and a.assistance_id=attendance_records.assistance_id)
     or (select public.current_role_key())='admin')
  );
create policy employee_shift_notes_self_admin_read on public.employee_shift_notes
  for select to authenticated using (
    restaurant_id=(select public.current_restaurant_id()) and
    (auth_user_id=(select auth.uid()) or (select public.current_role_key())='admin')
  );
create policy employee_hourly_rate_self_admin_read on public.employee_hourly_rates
  for select to authenticated using (
    restaurant_id=(select public.current_restaurant_id()) and
    (auth_user_id=(select auth.uid()) or (select public.current_role_key())='admin')
  );
create policy employee_hourly_rate_admin_write on public.employee_hourly_rates
  for all to authenticated using (
    restaurant_id=(select public.current_restaurant_id()) and (select public.current_role_key())='admin'
  ) with check (
    restaurant_id=(select public.current_restaurant_id()) and (select public.current_role_key())='admin'
  );
revoke all on public.attendance_shift_occurrences, public.employee_shift_notes, public.employee_hourly_rates from anon, authenticated;
grant select on public.attendance_shift_occurrences, public.employee_shift_notes, public.employee_hourly_rates to authenticated;
grant insert,update,delete on public.employee_hourly_rates to authenticated;
grant all on public.attendance_shift_occurrences, public.employee_shift_notes, public.employee_hourly_rates to service_role;
revoke insert, update, delete on public.attendance_records from authenticated;

-- Employee account lists and attendance summaries are scoped to the employee's
-- assigned location. Admin retains restaurant-wide account visibility.
create or replace function public.attendance_actor_location_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select a.location_id from public.accounts a
  where a.auth_user_id=(select auth.uid()) and a.is_active limit 1;
$$;
revoke all on function public.attendance_actor_location_id() from public,anon;
grant execute on function public.attendance_actor_location_id() to authenticated;
drop policy if exists "account team read" on public.accounts;
create policy "account team location read" on public.accounts for select to authenticated
  using (
    auth_user_id=(select auth.uid())
    or (restaurant_id=(select public.current_restaurant_id()) and (select public.current_role_key())='admin')
    or (restaurant_id=(select public.current_restaurant_id()) and is_active
      and location_id is not null and location_id=(select public.attendance_actor_location_id()))
    or (select public.is_platform_operator())
  );

create or replace function public.prepare_attendance_occurrences(p_days integer default 14)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if coalesce(auth.role(),'') not in ('service_role','postgres') and current_user not in ('postgres','supabase_admin') then raise exception 'service_role_required'; end if;
  insert into public.attendance_shift_occurrences(
    restaurant_id,auth_user_id,assistance_id,assignment_id,location_id,location_hour_id,
    work_date,turn_number,scheduled_start,scheduled_end,planned_end,planned_minutes,entry_required,exit_required
  )
  select a.restaurant_id,a.auth_user_id,a.assistance_id,asa.id,lh.location_id,lh.id,d.work_date,
    lh.period_order,
    (d.work_date + lh.opens_at) at time zone 'America/Lima',
    ((d.work_date + case when lh.ends_next_day then 1 else 0 end) + lh.closes_at) at time zone 'America/Lima',
    case when asa.match_shift_end
      then ((d.work_date + case when lh.ends_next_day then 1 else 0 end) + lh.closes_at) at time zone 'America/Lima'
      else ((d.work_date + lh.opens_at) at time zone 'America/Lima') + make_interval(mins => asa.work_minutes)
    end,
    case when asa.match_shift_end then greatest(1,round(extract(epoch from (
      (((d.work_date + case when lh.ends_next_day then 1 else 0 end) + lh.closes_at) at time zone 'America/Lima') -
      ((d.work_date + lh.opens_at) at time zone 'America/Lima')))/60)::integer) else asa.work_minutes end,
    r.attendance_check_in_self or r.attendance_check_in_peer_at_location,
    r.attendance_check_out_self or r.attendance_check_out_peer_at_location
  from public.account_shift_assignments asa
  join public.accounts a on a.auth_user_id=asa.auth_user_id and a.restaurant_id=asa.restaurant_id and a.is_active
  join public.location_hours lh on lh.id=asa.location_hour_id and not lh.closed
  join public.restaurants r on r.id=a.restaurant_id and r.status='active'
  cross join lateral generate_series(
    (now() at time zone 'America/Lima')::date - 1,
    (now() at time zone 'America/Lima')::date + greatest(1,least(p_days,60)), interval '1 day'
  ) g(day_value)
  cross join lateral (select g.day_value::date as work_date) d
  where extract(dow from d.work_date)::integer=lh.weekday
  on conflict (auth_user_id,assignment_id,work_date) do update set
    scheduled_start=excluded.scheduled_start,scheduled_end=excluded.scheduled_end,
    planned_end=excluded.planned_end,planned_minutes=excluded.planned_minutes,
    entry_required=excluded.entry_required,exit_required=excluded.exit_required
  where public.attendance_shift_occurrences.status='pending'
    and public.attendance_shift_occurrences.checked_in_at is null
    and public.attendance_shift_occurrences.cancelled_at is null
    and public.attendance_shift_occurrences.work_date >= (now() at time zone 'America/Lima')::date;
  get diagnostics v_count = row_count;
  return v_count;
end; $$;
revoke all on function public.prepare_attendance_occurrences(integer) from public,anon,authenticated;
grant execute on function public.prepare_attendance_occurrences(integer) to service_role;

create or replace function public.attendance_apply_mark(
  p_actor_id uuid,p_target_id uuid,p_event_type text,p_password_verified boolean default false
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor public.accounts%rowtype; target public.accounts%rowtype; restaurant public.restaurants%rowtype;
  occurrence public.attendance_shift_occurrences%rowtype; permitted boolean; record_id uuid; is_admin boolean;
begin
  if (coalesce(auth.role(),'') <> 'service_role' and current_user not in ('postgres','supabase_admin')) or p_password_verified is distinct from true then raise exception 'attendance_reauthentication_required'; end if;
  if p_event_type not in ('check_in','check_out') then raise exception 'attendance_event_invalid'; end if;
  select * into actor from public.accounts where auth_user_id=p_actor_id and is_active;
  if not found then raise exception 'active_account_required'; end if;
  select exists(select 1 from public.roles r where r.key='admin' and r.id=any(actor.role_ids)) into is_admin;
  select * into target from public.accounts where auth_user_id=p_target_id and restaurant_id=actor.restaurant_id and is_active;
  if not found then raise exception 'attendance_account_not_found'; end if;
  select * into restaurant from public.restaurants where id=actor.restaurant_id and status='active';
  if not found then raise exception 'active_restaurant_required'; end if;
  if is_admin then
    permitted := case p_event_type when 'check_in' then restaurant.attendance_check_in_self or restaurant.attendance_check_in_peer_at_location else restaurant.attendance_check_out_self or restaurant.attendance_check_out_peer_at_location end;
  elsif p_actor_id=p_target_id then
    permitted := case p_event_type when 'check_in' then restaurant.attendance_check_in_self else restaurant.attendance_check_out_self end;
  else
    permitted := actor.location_id is not null and actor.location_id=target.location_id and
      case p_event_type when 'check_in' then restaurant.attendance_check_in_peer_at_location else restaurant.attendance_check_out_peer_at_location end;
  end if;
  if not permitted then raise exception 'attendance_permission_denied'; end if;
  perform 1 from public.attendance_shift_occurrences where auth_user_id=p_target_id and status <> 'completed' and cancelled_at is null for update;
  select * into occurrence from public.attendance_shift_occurrences
    where auth_user_id=p_target_id and now() >= scheduled_start and
      (now() < planned_end or (p_event_type='check_out' and prompt_at is not null and now()<prompt_at+interval '60 seconds'))
      and status <> 'completed' and cancelled_at is null
    order by abs(extract(epoch from (now()-scheduled_start))),scheduled_start limit 1 for update;
  if not found then raise exception 'attendance_no_active_shift'; end if;
  if p_event_type='check_in' then
    if not occurrence.entry_required then raise exception 'attendance_entry_not_required'; end if;
    if occurrence.checked_in_at is not null then raise exception 'attendance_already_checked_in'; end if;
    update public.attendance_shift_occurrences set checked_in_at=now(),last_activity_at=now(),status='working'
      where id=occurrence.id;
  else
    if not occurrence.exit_required then raise exception 'attendance_exit_not_required'; end if;
    if occurrence.entry_required and occurrence.checked_in_at is null then raise exception 'attendance_check_in_required'; end if;
    if occurrence.checked_out_at is not null then raise exception 'attendance_already_checked_out'; end if;
    update public.attendance_shift_occurrences set checked_out_at=now(),status='completed',auto_closed_at=null
      where id=occurrence.id;
  end if;
  insert into public.attendance_records(assistance_id,restaurant_id,location_id,event_type,occurred_at,recorded_at,recorded_by,method,shift_occurrence_id,correction_reason)
  values(target.assistance_id,target.restaurant_id,occurrence.location_id,p_event_type,now(),now(),p_actor_id,
    case when p_actor_id=p_target_id then 'self' else 'peer' end,occurrence.id,null)
  returning id into record_id;
  if p_event_type='check_in' then update public.attendance_shift_occurrences set check_in_record_id=record_id where id=occurrence.id;
  else update public.attendance_shift_occurrences set check_out_record_id=record_id where id=occurrence.id; end if;
  if p_event_type='check_out' then update public.employee_shift_notes set closed_at=now(),updated_at=now() where occurrence_id=occurrence.id and closed_at is null; end if;
  return record_id;
end; $$;
revoke all on function public.attendance_apply_mark(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.attendance_apply_mark(uuid,uuid,text,boolean) to service_role;

create or replace function public.attendance_refresh_stay(p_actor_id uuid,p_password_verified boolean default false)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare o public.attendance_shift_occurrences%rowtype;
begin
  if (coalesce(auth.role(),'') <> 'service_role' and current_user not in ('postgres','supabase_admin')) or p_password_verified is distinct from true then raise exception 'attendance_reauthentication_required'; end if;
  select * into o from public.attendance_shift_occurrences
    where auth_user_id=p_actor_id and status='working' and exit_required and checked_out_at is null
      and prompt_at is not null and now()<prompt_at+interval '60 seconds' and cancelled_at is null
    order by scheduled_start desc limit 1 for update;
  if not found then raise exception 'attendance_no_active_shift'; end if;
  update public.attendance_shift_occurrences set last_activity_at=now(),prompt_at=null where id=o.id;
  return now()+interval '10 minutes';
end; $$;
revoke all on function public.attendance_refresh_stay(uuid,boolean) from public,anon,authenticated;
grant execute on function public.attendance_refresh_stay(uuid,boolean) to service_role;

create or replace function public.attendance_touch(p_actor_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_actor_id<>(select auth.uid()) then raise exception 'attendance_actor_mismatch'; end if;
  update public.attendance_shift_occurrences set last_activity_at=now()
    where auth_user_id=p_actor_id and status='working' and exit_required and checked_out_at is null
      and prompt_at is null and cancelled_at is null;
end; $$;
revoke all on function public.attendance_touch(uuid) from public,anon;
grant execute on function public.attendance_touch(uuid) to authenticated;

drop function if exists public.mark_attendance(uuid,uuid,text,timestamptz,text);
create function public.mark_attendance(uuid,uuid,text,timestamptz,text)
returns uuid language plpgsql security definer set search_path = '' as $$
begin raise exception 'attendance_actions_require_password_reauthentication'; end; $$;
revoke all on function public.mark_attendance(uuid,uuid,text,timestamptz,text) from public,anon,authenticated;
grant execute on function public.mark_attendance(uuid,uuid,text,timestamptz,text) to service_role;

create or replace function public.attendance_account_statuses(p_work_date date default null)
returns table(auth_user_id uuid,status text,location_id uuid,occurrence_id uuid,event_type text,can_check_in boolean,can_check_out boolean,scheduled_start timestamptz,planned_end timestamptz,prompt_at timestamptz,notice text)
language plpgsql stable security definer set search_path = '' as $$
declare actor public.accounts%rowtype; target_date date := coalesce(p_work_date,(now() at time zone 'America/Lima')::date);
begin
  select * into actor from public.accounts where auth_user_id=(select auth.uid()) and is_active;
  if not found then raise exception 'active_account_required'; end if;
  if target_date <> (now() at time zone 'America/Lima')::date and not public.current_has_role('admin') then raise exception 'attendance_history_admin_only'; end if;
  return query
  select a.auth_user_id,
    case when o.id is null and exists(select 1 from public.attendance_records ar where ar.assistance_id=a.assistance_id and ar.restaurant_id=a.restaurant_id and (ar.occurred_at at time zone 'America/Lima')::date=target_date) then 'Marca histórica sin turno vinculado'
      when o.id is null then 'Sin turno'
      when o.auto_close_reason='next_shift' then 'Sin turno'
      when target_date<(now() at time zone 'America/Lima')::date and o.status='pending' and o.checked_in_at is null then 'Sin marcas'
      when o.status='completed' and o.checked_out_at<o.planned_end and now()<o.planned_end then 'Turno completado'
      when target_date=(now() at time zone 'America/Lima')::date and now()>=o.planned_end then 'Sin turno'
      when o.status='completed' then 'Turno completado'
      when o.entry_required and o.checked_in_at is null then 'Pendiente'
      when o.checked_out_at is null then 'Trabajando'
      else 'Turno completado' end,
    coalesce(o.location_id,a.location_id),o.id,
    case when o.checked_out_at is not null then 'check_out' when o.checked_in_at is not null then 'check_in' else null end,
    coalesce(o.entry_required,false) and o.checked_in_at is null and o.status='pending',
    coalesce(o.exit_required,false) and (not o.entry_required or o.checked_in_at is not null) and o.checked_out_at is null and o.status='working',
    o.scheduled_start,o.planned_end,o.prompt_at,
    case when o.auto_close_reason='next_shift' and target_date=(now() at time zone 'America/Lima')::date
      then 'Marcamos tu salida obligatoriamente puesto que el siguiente turno está a 5 minutos de empezar.' else null end
  from public.accounts a
  left join lateral (select x.* from public.attendance_shift_occurrences x
    where x.auth_user_id=a.auth_user_id and x.cancelled_at is null and (x.work_date=target_date or
      (target_date=(now() at time zone 'America/Lima')::date and x.work_date=target_date-1 and x.scheduled_start<=now()))
      and (target_date<>(now() at time zone 'America/Lima')::date or
        (now()>=x.scheduled_start and (now()<x.planned_end or (x.prompt_at is not null and now()<x.prompt_at+interval '60 seconds') or (x.status='completed' and x.checked_out_at<x.planned_end))))
    order by (now()>=x.scheduled_start and now()<x.planned_end) desc,
      case when target_date=(now() at time zone 'America/Lima')::date then abs(extract(epoch from (now()-x.scheduled_start))) end,
      x.scheduled_start desc limit 1) o on true
  where a.restaurant_id=actor.restaurant_id and a.is_active
    and (public.current_has_role('admin') or a.auth_user_id=actor.auth_user_id or (actor.location_id is not null and a.location_id=actor.location_id))
  order by a.display_name;
end; $$;
revoke all on function public.attendance_account_statuses(date) from public,anon;
grant execute on function public.attendance_account_statuses(date) to authenticated;

create or replace function public.attendance_month(p_auth_user_id uuid,p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor public.accounts%rowtype; target public.accounts%rowtype; result jsonb; month_start date := date_trunc('month',p_month)::date;
begin
  select * into actor from public.accounts where auth_user_id=(select auth.uid()) and is_active;
  if not found then raise exception 'active_account_required'; end if;
  if p_auth_user_id <> actor.auth_user_id and not public.current_has_role('admin') then raise exception 'attendance_heatmap_forbidden'; end if;
  select * into target from public.accounts where auth_user_id=p_auth_user_id and restaurant_id=actor.restaurant_id and is_active;
  if not found then raise exception 'attendance_account_not_found'; end if;
  if month_start > date_trunc('month',now() at time zone 'America/Lima')::date and not public.current_has_role('admin') then raise exception 'attendance_future_month_forbidden'; end if;
  select jsonb_build_object(
    'occurrences',coalesce((select jsonb_agg(jsonb_build_object(
      'id',o.id,'work_date',o.work_date,'turn_number',o.turn_number,'scheduled_start',o.scheduled_start,'scheduled_end',o.scheduled_end,
      'planned_end',o.planned_end,'planned_minutes',o.planned_minutes,'entry_required',o.entry_required,'exit_required',o.exit_required,
      'checked_in_at',o.checked_in_at,'checked_out_at',o.checked_out_at,'status',o.status,'prompt_at',o.prompt_at,'auto_close_reason',o.auto_close_reason,'note',n.note,
      'location_id',o.location_id
    ) order by o.work_date,o.turn_number) from public.attendance_shift_occurrences o
      left join public.employee_shift_notes n on n.occurrence_id=o.id
      where o.auth_user_id=p_auth_user_id and o.cancelled_at is null and o.work_date>=month_start and o.work_date<month_start+interval '1 month'),'[]'::jsonb),
    'monthly_note',(select en.note from public.employee_notes en where en.auth_user_id=p_auth_user_id),
    'legacy_marks',coalesce((select jsonb_agg(jsonb_build_object('event_type',ar.event_type,'occurred_at',ar.occurred_at,'location_id',ar.location_id) order by ar.occurred_at)
      from public.attendance_records ar join public.accounts a on a.assistance_id=ar.assistance_id
      where a.auth_user_id=p_auth_user_id and ar.restaurant_id=actor.restaurant_id
        and (ar.occurred_at at time zone 'America/Lima')::date>=month_start
        and (ar.occurred_at at time zone 'America/Lima')::date<month_start+interval '1 month'
        and ar.shift_occurrence_id is null),'[]'::jsonb),
    'hourly_rate',(select hr.rate from public.employee_hourly_rates hr where hr.auth_user_id=p_auth_user_id and (p_auth_user_id=actor.auth_user_id or public.current_has_role('admin')))
  ) into result;
  return result;
end; $$;
revoke all on function public.attendance_month(uuid,date) from public,anon;
grant execute on function public.attendance_month(uuid,date) to authenticated;

create or replace function public.attendance_save_notes(p_monthly_note text,p_occurrence_id uuid,p_shift_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare actor public.accounts%rowtype; o public.attendance_shift_occurrences%rowtype;
begin
  select * into actor from public.accounts where auth_user_id=(select auth.uid()) and is_active;
  if not found then raise exception 'active_account_required'; end if;
  if p_monthly_note is not null then
    insert into public.employee_notes(auth_user_id,restaurant_id,note,updated_at) values(actor.auth_user_id,actor.restaurant_id,left(p_monthly_note,5000),now())
      on conflict(auth_user_id) do update set note=excluded.note,updated_at=now();
  end if;
  if p_occurrence_id is not null then
    select * into o from public.attendance_shift_occurrences where id=p_occurrence_id and auth_user_id=actor.auth_user_id for update;
    if not found or o.status<>'working' or o.checked_out_at is not null or o.cancelled_at is not null then raise exception 'attendance_shift_note_locked'; end if;
    insert into public.employee_shift_notes(restaurant_id,auth_user_id,occurrence_id,note,updated_at)
      values(actor.restaurant_id,actor.auth_user_id,o.id,left(coalesce(p_shift_note,''),5000),now())
      on conflict(occurrence_id) do update set note=excluded.note,updated_at=now()
      where public.employee_shift_notes.closed_at is null;
  end if;
end; $$;
revoke all on function public.attendance_save_notes(text,uuid,text) from public,anon;
grant execute on function public.attendance_save_notes(text,uuid,text) to authenticated;

create or replace function public.attendance_reconcile()
returns integer language plpgsql security definer set search_path = '' as $$
declare changed integer := 0; n integer;
begin
  if coalesce(auth.role(),'') not in ('service_role','postgres') and current_user not in ('postgres','supabase_admin') then raise exception 'service_role_required'; end if;
  perform public.prepare_attendance_occurrences(14);
  -- With no check-in setting, the scheduled start is the assumed arrival.
  update public.attendance_shift_occurrences set status='working',checked_in_at=scheduled_start,last_activity_at=scheduled_start
    where status='pending' and cancelled_at is null and not entry_required and now()>=scheduled_start and now()<planned_end;
  get diagnostics n=row_count; changed:=changed+n;
  -- A controlled checkout gets the 60-second prompt at the planned end.
  update public.attendance_shift_occurrences set prompt_at=now()
    where status='working' and cancelled_at is null and exit_required and checked_out_at is null and prompt_at is null and now()>=planned_end;
  get diagnostics n=row_count; changed:=changed+n;
  -- Prompt again after ten idle minutes after the employee chose to refresh.
  update public.attendance_shift_occurrences set prompt_at=now()
    where status='working' and cancelled_at is null and exit_required and checked_out_at is null and prompt_at is null
      and last_activity_at is not null and now()>=last_activity_at+interval '10 minutes';
  get diagnostics n=row_count; changed:=changed+n;
  -- If another assigned shift starts within five minutes, close this occurrence now.
  update public.attendance_shift_occurrences o set checked_out_at=now(),status='completed',auto_closed_at=now(),auto_close_reason='next_shift',prompt_at=null
    where o.status='working' and o.cancelled_at is null and o.checked_out_at is null and exists(
      select 1 from public.attendance_shift_occurrences next_o where next_o.auth_user_id=o.auth_user_id
        and next_o.id<>o.id and next_o.cancelled_at is null
        and next_o.scheduled_start>now() and next_o.scheduled_start<=now()+interval '5 minutes'
    );
  get diagnostics n=row_count; changed:=changed+n;
  -- Timer expiry closes even when the user's browser is offline or closed.
  update public.attendance_shift_occurrences set checked_out_at=prompt_at+interval '60 seconds',status='completed',auto_closed_at=prompt_at+interval '60 seconds',auto_close_reason='timeout',prompt_at=null
    where status='working' and cancelled_at is null and exit_required and checked_out_at is null and prompt_at is not null and now()>=prompt_at+interval '60 seconds';
  get diagnostics n=row_count; changed:=changed+n;
  -- Uncontrolled checkout ends at the Admin's planned limit.
  update public.attendance_shift_occurrences set checked_out_at=planned_end,status='completed',auto_closed_at=planned_end,auto_close_reason='planned_end'
    where status='working' and cancelled_at is null and not exit_required and checked_out_at is null and now()>=planned_end;
  get diagnostics n=row_count; changed:=changed+n;
  update public.employee_shift_notes n set closed_at=o.checked_out_at,updated_at=now()
    from public.attendance_shift_occurrences o where n.occurrence_id=o.id and n.closed_at is null and o.status='completed';
  return changed;
end; $$;
revoke all on function public.attendance_reconcile() from public,anon,authenticated;
grant execute on function public.attendance_reconcile() to service_role;

do $$ begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname='attendance-shift-reconcile';
    -- Sub-minute scheduling keeps the 60-second close prompt and five-minute
    -- next-shift rule server-owned without relying on an open browser.
    perform cron.schedule('attendance-shift-reconcile','10 seconds','select public.attendance_reconcile();');
  end if;
end $$;

-- Read access to monthly attendance is now date-bounded through attendance_month;
-- raw teammate event rows are no longer exposed by RLS.
