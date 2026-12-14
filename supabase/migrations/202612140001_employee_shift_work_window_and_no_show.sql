begin;

-- A business opening period and an employee's work window are distinct. The
-- employee may start later than the assigned location period.
alter table public.account_shift_assignments
  add column if not exists work_start_minute smallint not null default 0;

-- Existing assignments began at the location opening. Freeze their effective
-- end now so the employee schedule no longer tracks future location edits.
update public.account_shift_assignments a
set work_start_minute=extract(hour from h.opens_at)::integer*60+extract(minute from h.opens_at)::integer,
    work_minutes=case when a.match_shift_end then
      case when h.ends_next_day
        then 1440-(extract(hour from h.opens_at)::integer*60+extract(minute from h.opens_at)::integer)
          +(extract(hour from h.closes_at)::integer*60+extract(minute from h.closes_at)::integer)
        else (extract(hour from h.closes_at)::integer*60+extract(minute from h.closes_at)::integer)
          -(extract(hour from h.opens_at)::integer*60+extract(minute from h.opens_at)::integer)
      end
      else a.work_minutes end,
    match_shift_end=false
from public.location_hours h where h.id=a.location_hour_id;

create or replace function public.account_shift_assignment_validate()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_account_location uuid;
  v_shift public.location_hours%rowtype;
  v_length integer;
  v_shift_start integer;
  v_shift_end integer;
  v_remaining integer;
  v_weekly integer;
begin
  select account.location_id into v_account_location
  from public.accounts account
  where account.auth_user_id=new.auth_user_id
    and account.restaurant_id=new.restaurant_id
    and account.is_active;
  if not found then raise exception 'account_shift_account_unavailable'; end if;
  if v_account_location is distinct from new.location_id then
    raise exception 'account_shift_location_mismatch';
  end if;
  select * into v_shift from public.location_hours
  where id=new.location_hour_id and location_id=new.location_id for share;
  if not found or v_shift.closed or v_shift.opens_at is null or v_shift.closes_at is null then
    raise exception 'account_shift_not_available';
  end if;
  v_length := case when v_shift.ends_next_day
    then 1440-(extract(hour from v_shift.opens_at)::integer*60+extract(minute from v_shift.opens_at)::integer)
      +(extract(hour from v_shift.closes_at)::integer*60+extract(minute from v_shift.closes_at)::integer)
    else (extract(hour from v_shift.closes_at)::integer*60+extract(minute from v_shift.closes_at)::integer)
      -(extract(hour from v_shift.opens_at)::integer*60+extract(minute from v_shift.opens_at)::integer)
  end;
  v_shift_start:=extract(hour from v_shift.opens_at)::integer*60+extract(minute from v_shift.opens_at)::integer;
  v_shift_end:=v_shift_start+v_length;
  if new.work_start_minute<v_shift_start and v_shift.ends_next_day then new.work_start_minute:=new.work_start_minute+1440; end if;
  if new.work_start_minute<v_shift_start or new.work_start_minute>=v_shift_end then
    raise exception 'account_shift_start_outside_period';
  end if;
  v_remaining:=v_shift_end-new.work_start_minute;
  new.match_shift_end:=false;
  if new.work_minutes<1 or new.work_minutes>v_remaining then
    raise exception 'account_shift_duration_exceeds_period';
  end if;
  select coalesce(sum(work_minutes),0) into v_weekly
  from public.account_shift_assignments
  where auth_user_id=new.auth_user_id and restaurant_id=new.restaurant_id
    and id is distinct from new.id;
  if v_weekly+new.work_minutes>5760 then raise exception 'account_shift_weekly_limit_exceeded'; end if;
  return new;
end; $$;

drop trigger if exists account_shift_assignment_validate on public.account_shift_assignments;
create trigger account_shift_assignment_validate
before insert or update of auth_user_id,restaurant_id,location_id,location_hour_id,
  work_minutes,match_shift_end,work_start_minute
on public.account_shift_assignments
for each row execute function public.account_shift_assignment_validate();

-- A later edit to the location schedule must not silently invalidate the
-- employee's explicit work window. The schedule editor's transaction rolls
-- back with a clear conflict if it would strand an assigned employee.
create or replace function public.location_hour_preserve_employee_work_windows()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_open integer; v_close integer; v_length integer;
begin
  if new.closed then
    if exists(select 1 from public.account_shift_assignments a where a.location_hour_id=new.id) then
      raise exception 'location_shift_work_window_conflicts_with_accounts';
    end if;
    return new;
  end if;
  if new.opens_at is null or new.closes_at is null then
    raise exception 'location_shift_work_window_conflicts_with_accounts';
  end if;
  v_open:=extract(hour from new.opens_at)::integer*60+extract(minute from new.opens_at)::integer;
  v_length:=case when new.ends_next_day then
    1440-v_open+(extract(hour from new.closes_at)::integer*60+extract(minute from new.closes_at)::integer)
    else (extract(hour from new.closes_at)::integer*60+extract(minute from new.closes_at)::integer)-v_open
  end;
  v_close:=v_open+v_length;
  if v_length<=0 then raise exception 'location_shift_work_window_conflicts_with_accounts'; end if;
  if exists(select 1 from public.account_shift_assignments a
    where a.location_hour_id=new.id
      and (a.work_start_minute<v_open or a.work_start_minute>=v_close
        or a.work_start_minute+a.work_minutes>v_close)) then
    raise exception 'location_shift_work_window_conflicts_with_accounts';
  end if;
  return new;
end; $$;
drop trigger if exists location_hour_preserve_employee_work_windows on public.location_hours;
create trigger location_hour_preserve_employee_work_windows
before update of opens_at,closes_at,ends_next_day,closed on public.location_hours
for each row execute function public.location_hour_preserve_employee_work_windows();

-- An unmarked required entry means the employee did not attend. Keep the
-- scheduled occurrence as an explicit no-show, with no fabricated mark rows.
alter table public.attendance_shift_occurrences
  drop constraint if exists attendance_shift_occurrences_status_check,
  drop constraint if exists attendance_shift_occurrences_auto_close_reason_check;
alter table public.attendance_shift_occurrences
  add constraint attendance_shift_occurrences_status_check
    check (status in ('pending','working','completed','no_show')),
  add constraint attendance_shift_occurrences_auto_close_reason_check
    check (auto_close_reason in ('next_shift','timeout','planned_end','no_show'));
update public.attendance_shift_occurrences
set status='no_show',auto_closed_at=planned_end,auto_close_reason='no_show'
where status='pending' and entry_required and checked_in_at is null
  and cancelled_at is null and planned_end<=now();
drop index if exists public.attendance_occurrences_user_active_idx;
create index attendance_occurrences_user_active_idx
  on public.attendance_shift_occurrences(auth_user_id,scheduled_start desc)
  where status not in ('completed','no_show');

create or replace function public.prepare_attendance_occurrences(p_days integer default 14)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if coalesce(auth.role(),'') not in ('service_role','postgres')
     and current_user not in ('postgres','supabase_admin') then
    raise exception 'service_role_required';
  end if;
  insert into public.attendance_shift_occurrences(
    restaurant_id,auth_user_id,assistance_id,assignment_id,location_id,location_hour_id,
    work_date,turn_number,scheduled_start,scheduled_end,planned_end,planned_minutes,entry_required,exit_required
  )
  select a.restaurant_id,a.auth_user_id,a.assistance_id,asa.id,lh.location_id,lh.id,d.work_date,
    lh.period_order,
    ((d.work_date + make_interval(mins => asa.work_start_minute)) at time zone 'America/Lima'),
    (((d.work_date + case when lh.ends_next_day then 1 else 0 end) + lh.closes_at) at time zone 'America/Lima'),
    ((d.work_date + make_interval(mins => asa.work_start_minute)) at time zone 'America/Lima')
      + make_interval(mins => asa.work_minutes),
    asa.work_minutes,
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
  get diagnostics v_count=row_count;
  return v_count;
end; $$;
revoke all on function public.prepare_attendance_occurrences(integer) from public,anon,authenticated;
grant execute on function public.prepare_attendance_occurrences(integer) to service_role;

create or replace function public.staff_replace_account_shift_assignments(
  p_auth_user_id uuid,p_restaurant_id uuid,p_location_id uuid,p_assignments jsonb
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_account public.accounts%rowtype; v_assignment jsonb; v_shift_id uuid;
  v_minutes smallint; v_start smallint;
  v_count integer:=0; v_seen uuid[]:='{}';
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'service_role_required'; end if;
  if jsonb_typeof(p_assignments) is distinct from 'array' or jsonb_array_length(p_assignments)=0 then
    raise exception 'employee_requires_work_shift';
  end if;
  select * into v_account from public.accounts
  where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id and is_active for update;
  if not found then raise exception 'account_shift_account_unavailable'; end if;
  if v_account.location_id is distinct from p_location_id then raise exception 'account_shift_location_mismatch'; end if;
  for v_assignment in select value from jsonb_array_elements(p_assignments) loop
    begin
      v_shift_id:=(v_assignment->>'location_hour_id')::uuid;
      v_minutes:=(v_assignment->>'work_minutes')::smallint;
      v_start:=(v_assignment->>'work_start_minute')::smallint;
    exception when others then raise exception 'account_shift_assignment_invalid'; end;
    if v_shift_id=any(v_seen) then raise exception 'duplicate_account_shift'; end if;
    v_seen:=array_append(v_seen,v_shift_id);
  end loop;
  delete from public.account_shift_assignments where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id;
  for v_assignment in select value from jsonb_array_elements(p_assignments) loop
    v_shift_id:=(v_assignment->>'location_hour_id')::uuid;
    v_minutes:=(v_assignment->>'work_minutes')::smallint;
    v_start:=(v_assignment->>'work_start_minute')::smallint;
    insert into public.account_shift_assignments(
      restaurant_id,auth_user_id,location_id,location_hour_id,work_minutes,match_shift_end,work_start_minute
    ) values(p_restaurant_id,p_auth_user_id,p_location_id,v_shift_id,v_minutes,false,v_start);
    v_count:=v_count+1;
  end loop;
  return v_count;
end; $$;
revoke all on function public.staff_replace_account_shift_assignments(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.staff_replace_account_shift_assignments(uuid,uuid,uuid,jsonb) to service_role;

create or replace function public.staff_update_account_shift_assignments(
  p_auth_user_id uuid,p_restaurant_id uuid,p_display_name text,p_role_ids uuid[],p_location_id uuid,p_assignments jsonb
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_account public.accounts%rowtype; v_assignment jsonb; v_shift_id uuid;
  v_minutes smallint; v_start smallint;
  v_count integer:=0; v_seen uuid[]:='{}';
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'service_role_required'; end if;
  if p_display_name is null or btrim(p_display_name)='' or coalesce(cardinality(p_role_ids),0)=0 then
    raise exception 'account_update_fields_invalid';
  end if;
  select * into v_account from public.accounts
  where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id and is_active for update;
  if not found then raise exception 'account_shift_account_unavailable'; end if;
  if p_location_id is null then
    if jsonb_typeof(p_assignments) is distinct from 'array' or jsonb_array_length(p_assignments)<>0 then
      raise exception 'admin_account_must_not_have_shift_assignments';
    end if;
    update public.accounts set display_name=btrim(p_display_name),role_ids=p_role_ids,location_id=null
    where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id;
    delete from public.account_shift_assignments where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id;
    return 0;
  end if;
  if not exists(select 1 from public.locations where id=p_location_id and restaurant_id=p_restaurant_id and is_active) then
    raise exception 'account_shift_location_mismatch';
  end if;
  if jsonb_typeof(p_assignments) is distinct from 'array' then raise exception 'employee_requires_work_shift'; end if;
  if jsonb_array_length(p_assignments)=0 then
    if p_location_id is distinct from v_account.location_id or exists(
      select 1 from public.account_shift_assignments where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id
    ) then raise exception 'employee_requires_work_shift'; end if;
    update public.accounts set display_name=btrim(p_display_name),role_ids=p_role_ids
    where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id;
    return 0;
  end if;
  for v_assignment in select value from jsonb_array_elements(p_assignments) loop
    begin
      v_shift_id:=(v_assignment->>'location_hour_id')::uuid;
      v_minutes:=(v_assignment->>'work_minutes')::smallint;
      v_start:=(v_assignment->>'work_start_minute')::smallint;
    exception when others then raise exception 'account_shift_assignment_invalid'; end;
    if v_shift_id=any(v_seen) then raise exception 'duplicate_account_shift'; end if;
    v_seen:=array_append(v_seen,v_shift_id);
  end loop;
  update public.accounts set display_name=btrim(p_display_name),role_ids=p_role_ids,location_id=p_location_id
  where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id;
  delete from public.account_shift_assignments where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id;
  for v_assignment in select value from jsonb_array_elements(p_assignments) loop
    v_shift_id:=(v_assignment->>'location_hour_id')::uuid;
    v_minutes:=(v_assignment->>'work_minutes')::smallint;
    v_start:=(v_assignment->>'work_start_minute')::smallint;
    insert into public.account_shift_assignments(
      restaurant_id,auth_user_id,location_id,location_hour_id,work_minutes,match_shift_end,work_start_minute
    ) values(p_restaurant_id,p_auth_user_id,p_location_id,v_shift_id,v_minutes,false,v_start);
    v_count:=v_count+1;
  end loop;
  return v_count;
end; $$;
revoke all on function public.staff_update_account_shift_assignments(uuid,uuid,text,uuid[],uuid,jsonb) from public,anon,authenticated;
grant execute on function public.staff_update_account_shift_assignments(uuid,uuid,text,uuid[],uuid,jsonb) to service_role;

create or replace function public.attendance_account_statuses(p_work_date date default null)
returns table(auth_user_id uuid,status text,location_id uuid,occurrence_id uuid,event_type text,can_check_in boolean,can_check_out boolean,scheduled_start timestamptz,planned_end timestamptz,prompt_at timestamptz,notice text)
language plpgsql stable security definer set search_path = '' as $$
declare actor public.accounts%rowtype; target_date date:=coalesce(p_work_date,(now() at time zone 'America/Lima')::date);
begin
  select account_row.* into actor from public.accounts as account_row
  where account_row.auth_user_id=(select auth.uid()) and account_row.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if target_date<>(now() at time zone 'America/Lima')::date and not public.current_has_role('admin') then
    raise exception 'attendance_history_admin_only';
  end if;
  return query
  select a.auth_user_id,
    case when o.id is null and exists(select 1 from public.attendance_records ar
      where ar.assistance_id=a.assistance_id and ar.restaurant_id=a.restaurant_id
        and (ar.occurred_at at time zone 'America/Lima')::date=target_date) then 'Marca histórica sin turno vinculado'
      when o.id is null then 'Sin turno'
      when o.status='no_show' then 'No asistió'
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
    coalesce(o.exit_required,false) and (not o.entry_required or o.checked_in_at is not null)
      and o.checked_out_at is null and o.status='working',
    o.scheduled_start,o.planned_end,o.prompt_at,
    case when o.auto_close_reason='next_shift' and target_date=(now() at time zone 'America/Lima')::date
      then 'Marcamos tu salida obligatoriamente puesto que el siguiente turno está a 5 minutos de empezar.' else null end
  from public.accounts a
  left join lateral (select x.* from public.attendance_shift_occurrences x
    where x.auth_user_id=a.auth_user_id and x.cancelled_at is null
      and (x.work_date=target_date or (target_date=(now() at time zone 'America/Lima')::date
        and x.work_date=target_date-1 and x.scheduled_start<=now()))
      and (target_date<>(now() at time zone 'America/Lima')::date or
        (now()>=x.scheduled_start and (now()<x.planned_end
          or (x.prompt_at is not null and now()<x.prompt_at+interval '60 seconds')
          or (x.status='completed' and x.checked_out_at<x.planned_end))))
    order by (now()>=x.scheduled_start and now()<x.planned_end) desc,
      case when target_date=(now() at time zone 'America/Lima')::date then abs(extract(epoch from (now()-x.scheduled_start))) end,
      x.scheduled_start desc limit 1) o on true
  where a.restaurant_id=actor.restaurant_id and a.is_active
    and (public.current_has_role('admin') or a.auth_user_id=actor.auth_user_id
      or (actor.location_id is not null and a.location_id=actor.location_id))
  order by a.display_name;
end; $$;
revoke all on function public.attendance_account_statuses(date) from public,anon;
grant execute on function public.attendance_account_statuses(date) to authenticated;

create or replace function public.attendance_reconcile()
returns integer language plpgsql security definer set search_path = '' as $$
declare changed integer:=0; n integer;
begin
  if coalesce(auth.role(),'') not in ('service_role','postgres') and current_user not in ('postgres','supabase_admin') then
    raise exception 'service_role_required';
  end if;
  perform public.prepare_attendance_occurrences(14);
  -- Required check-in not registered by the planned end is an explicit no-show.
  update public.attendance_shift_occurrences
  set status='no_show',auto_closed_at=planned_end,auto_close_reason='no_show',prompt_at=null
  where status='pending' and entry_required and checked_in_at is null
    and cancelled_at is null and now()>=planned_end;
  get diagnostics n=row_count; changed:=changed+n;
  -- When check-in is not configured, both assumed timestamps use the assigned
  -- employee work window, even if this scheduler wakes after the whole shift.
  update public.attendance_shift_occurrences
  set status='working',checked_in_at=scheduled_start,last_activity_at=scheduled_start
  where status='pending' and cancelled_at is null and not entry_required
    and now()>=scheduled_start;
  get diagnostics n=row_count; changed:=changed+n;
  -- The 60-second prompt is anchored to the scheduled end, not cron wake-up.
  update public.attendance_shift_occurrences
  set prompt_at=planned_end
  where status='working' and cancelled_at is null and exit_required
    and checked_out_at is null and prompt_at is null and now()>=planned_end;
  get diagnostics n=row_count; changed:=changed+n;
  update public.attendance_shift_occurrences
  set prompt_at=now()
  where status='working' and cancelled_at is null and exit_required
    and checked_out_at is null and prompt_at is null and last_activity_at is not null
    and now()>=last_activity_at+interval '10 minutes' and now()<planned_end;
  get diagnostics n=row_count; changed:=changed+n;
  update public.attendance_shift_occurrences o
  set checked_out_at=now(),status='completed',auto_closed_at=now(),auto_close_reason='next_shift',prompt_at=null
  where o.status='working' and o.cancelled_at is null and o.checked_out_at is null
    and exists(select 1 from public.attendance_shift_occurrences next_o
      where next_o.auth_user_id=o.auth_user_id and next_o.id<>o.id and next_o.cancelled_at is null
        and next_o.scheduled_start>now() and next_o.scheduled_start<=now()+interval '5 minutes');
  get diagnostics n=row_count; changed:=changed+n;
  update public.attendance_shift_occurrences
  set checked_out_at=prompt_at+interval '60 seconds',status='completed',
      auto_closed_at=prompt_at+interval '60 seconds',auto_close_reason='timeout',prompt_at=null
  where status='working' and cancelled_at is null and exit_required and checked_out_at is null
    and prompt_at is not null and now()>=prompt_at+interval '60 seconds';
  get diagnostics n=row_count; changed:=changed+n;
  update public.attendance_shift_occurrences
  set checked_out_at=planned_end,status='completed',auto_closed_at=planned_end,auto_close_reason='planned_end'
  where status='working' and cancelled_at is null and not exit_required
    and checked_out_at is null and now()>=planned_end;
  get diagnostics n=row_count; changed:=changed+n;
  update public.employee_shift_notes n set closed_at=o.checked_out_at,updated_at=now()
  from public.attendance_shift_occurrences o
  where n.occurrence_id=o.id and n.closed_at is null and o.status='completed';
  return changed;
end; $$;
revoke all on function public.attendance_reconcile() from public,anon,authenticated;
grant execute on function public.attendance_reconcile() to service_role;

-- Close already-missed required-entry occurrences immediately during rollout.
select public.attendance_reconcile();
notify pgrst,'reload schema';
commit;
