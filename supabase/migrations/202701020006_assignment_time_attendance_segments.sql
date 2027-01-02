-- Preserve when each assignment was made. This prevents a mid-shift
-- assignment or reassignment from claiming time before the employee was
-- actually assigned to that occurrence.
alter table public.attendance_shift_occurrences
  add column if not exists assignment_created_at timestamptz;

update public.attendance_shift_occurrences occurrence
set assignment_created_at=coalesce(
  (select assignment.created_at
   from public.account_shift_assignments assignment
   where assignment.id=occurrence.assignment_id),
  occurrence.scheduled_start
)
where occurrence.assignment_created_at is null;

alter table public.attendance_shift_occurrences
  alter column assignment_created_at set default now(),
  alter column assignment_created_at set not null;

-- A removal processed after close still represents the planned work window,
-- not extra time after closing. Preserve the boundary so history can display
-- that full scheduled interval.
update public.attendance_shift_occurrences occurrence
set cancelled_at=occurrence.planned_end
where occurrence.status='cancelled' and occurrence.cancelled_at>occurrence.planned_end;

-- A just-created no-check-in shift can be unassigned before the reconciler
-- gets its next run. Capture the assumed start from assignment time then, and
-- cap the measured end at the planned end if removal happens after close.
create or replace function public.account_shift_assignment_cancel_occurrences()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_cancelled_at timestamptz:=clock_timestamp();
begin
  update public.attendance_shift_occurrences occurrence
  set status='cancelled',
      cancelled_at=least(v_cancelled_at,occurrence.planned_end),
      checked_in_at=case
        when not occurrence.entry_required and occurrence.checked_in_at is null
          and occurrence.scheduled_start<=v_cancelled_at
        then greatest(occurrence.scheduled_start,occurrence.assignment_created_at)
        else occurrence.checked_in_at
      end,
      last_activity_at=case
        when not occurrence.entry_required and occurrence.checked_in_at is null
          and occurrence.scheduled_start<=v_cancelled_at
        then greatest(occurrence.scheduled_start,occurrence.assignment_created_at)
        else occurrence.last_activity_at
      end,
      prompt_at=null
  where occurrence.assignment_id=old.id
    and occurrence.cancelled_at is null
    and occurrence.status in ('pending','working')
    and occurrence.checked_out_at is null;

  update public.employee_shift_notes notes
  set closed_at=coalesce(notes.closed_at,v_cancelled_at)
  where notes.occurrence_id in (
    select occurrence.id from public.attendance_shift_occurrences occurrence
    where occurrence.assignment_id=old.id and occurrence.status='cancelled'
      and occurrence.checked_out_at is null
  );
  return old;
end; $$;
revoke all on function public.account_shift_assignment_cancel_occurrences() from public,anon,authenticated;

-- Keep a cancellation at the scheduled end visible in employee history. The
-- cancellation timestamp is capped at that boundary to avoid claiming extra
-- minutes when the admin removes an assignment after the shift has ended.
create or replace function public.attendance_month(p_auth_user_id uuid,p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor public.accounts%rowtype;
  target public.accounts%rowtype;
  result jsonb;
  month_start date:=date_trunc('month',p_month)::date;
  fee_enabled boolean:=false;
begin
  select * into actor from public.accounts
  where auth_user_id=(select auth.uid()) and is_active;
  if not found then raise exception 'active_account_required'; end if;
  if p_auth_user_id<>actor.auth_user_id and not public.current_has_role('admin') then
    raise exception 'attendance_heatmap_forbidden';
  end if;
  select * into target from public.accounts
  where auth_user_id=p_auth_user_id and restaurant_id=actor.restaurant_id and is_active;
  if not found then raise exception 'attendance_account_not_found'; end if;
  if exists (
    select 1 from unnest(target.role_ids) assigned(role_id)
    join public.roles role_row on role_row.id=assigned.role_id
    where role_row.key='admin'
  ) then raise exception 'attendance_admin_has_no_heatmap'; end if;
  if month_start>date_trunc('month',now() at time zone 'America/Lima')::date
    and not public.current_has_role('admin') then
    raise exception 'attendance_future_month_forbidden';
  end if;
  select restaurant.employee_fee_calculation_enabled into fee_enabled
  from public.restaurants restaurant where restaurant.id=actor.restaurant_id;

  select jsonb_build_object(
    'occurrences',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',occurrence.id,'work_date',occurrence.work_date,'turn_number',occurrence.turn_number,
        'scheduled_start',occurrence.scheduled_start,'scheduled_end',occurrence.scheduled_end,
        'planned_end',occurrence.planned_end,'planned_minutes',occurrence.planned_minutes,
        'entry_required',occurrence.entry_required,'exit_required',occurrence.exit_required,
        'checked_in_at',occurrence.checked_in_at,'checked_out_at',occurrence.checked_out_at,
        'cancelled_at',occurrence.cancelled_at,'status',occurrence.status,
        'prompt_at',occurrence.prompt_at,'auto_close_reason',occurrence.auto_close_reason,
        'note',shift_note.note,'location_id',occurrence.location_id
      ) order by occurrence.work_date,occurrence.turn_number,
        coalesce(occurrence.checked_in_at,occurrence.cancelled_at,occurrence.scheduled_start))
      from public.attendance_shift_occurrences occurrence
      left join public.employee_shift_notes shift_note on shift_note.occurrence_id=occurrence.id
      where occurrence.auth_user_id=p_auth_user_id
        and occurrence.work_date>=month_start
        and occurrence.work_date<month_start+interval '1 month'
        and (occurrence.cancelled_at is null or (
          occurrence.status='cancelled'
          and occurrence.cancelled_at>=occurrence.scheduled_start
          and occurrence.cancelled_at<=occurrence.planned_end
        ))
    ),'[]'::jsonb),
    'monthly_note',(select employee_note.note from public.employee_notes employee_note where employee_note.auth_user_id=p_auth_user_id),
    'monthly_note_reset_at',(select employee_note.admin_reset_notice_at from public.employee_notes employee_note where employee_note.auth_user_id=p_auth_user_id),
    'legacy_marks',coalesce((
      select jsonb_agg(jsonb_build_object(
        'event_type',record_row.event_type,'occurred_at',record_row.occurred_at,'location_id',record_row.location_id
      ) order by record_row.occurred_at)
      from public.attendance_records record_row
      join public.accounts account_row on account_row.assistance_id=record_row.assistance_id
      where account_row.auth_user_id=p_auth_user_id
        and record_row.restaurant_id=actor.restaurant_id
        and (record_row.occurred_at at time zone 'America/Lima')::date>=month_start
        and (record_row.occurred_at at time zone 'America/Lima')::date<month_start+interval '1 month'
        and record_row.shift_occurrence_id is null
    ),'[]'::jsonb),
    'hourly_rate',case when fee_enabled then (
      select hourly_rate.rate from public.employee_hourly_rates hourly_rate
      where hourly_rate.auth_user_id=p_auth_user_id
        and hourly_rate.restaurant_id=actor.restaurant_id
        and (p_auth_user_id=actor.auth_user_id or public.current_has_role('admin'))
    ) else null end
  ) into result;
  return result;
end; $$;
revoke all on function public.attendance_month(uuid,date) from public,anon;
grant execute on function public.attendance_month(uuid,date) to authenticated;

create or replace function public.attendance_account_statuses(p_work_date date default null)
returns table(
  auth_user_id uuid,status text,location_id uuid,occurrence_id uuid,event_type text,
  can_check_in boolean,can_check_out boolean,scheduled_start timestamptz,
  planned_end timestamptz,prompt_at timestamptz,notice text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  actor public.accounts%rowtype;
  target_date date:=coalesce(p_work_date,(now() at time zone 'America/Lima')::date);
begin
  select account_row.* into actor from public.accounts account_row
  where account_row.auth_user_id=(select auth.uid()) and account_row.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if target_date<>(now() at time zone 'America/Lima')::date and not public.current_has_role('admin') then
    raise exception 'attendance_history_admin_only';
  end if;
  return query
  select account.auth_user_id,
    case
      when occurrence.id is null and exists(
        select 1 from public.attendance_records record_row
        where record_row.assistance_id=account.assistance_id
          and record_row.restaurant_id=account.restaurant_id
          and (record_row.occurred_at at time zone 'America/Lima')::date=target_date
      ) then 'Marca histórica sin turno vinculado'
      when occurrence.id is null then 'Sin turno'
      when occurrence.status='cancelled' then 'Turno desasignado'
      when occurrence.status='no_show' then 'No asistió'
      when occurrence.auto_close_reason='next_shift' then 'Sin turno'
      when target_date<(now() at time zone 'America/Lima')::date
        and occurrence.status='pending' and occurrence.checked_in_at is null then 'Sin marcas'
      when occurrence.status='completed' and occurrence.checked_out_at<occurrence.planned_end
        and now()<occurrence.planned_end then 'Turno completado'
      when target_date=(now() at time zone 'America/Lima')::date and now()>=occurrence.planned_end
        then 'Sin turno'
      when occurrence.status='completed' then 'Turno completado'
      when occurrence.entry_required and occurrence.checked_in_at is null then 'Pendiente'
      when occurrence.checked_out_at is null then 'Trabajando'
      else 'Turno completado'
    end,
    coalesce(occurrence.location_id,account.location_id),occurrence.id,
    case when occurrence.checked_out_at is not null then 'check_out'
      when occurrence.checked_in_at is not null then 'check_in' else null end,
    coalesce(occurrence.entry_required,false) and occurrence.checked_in_at is null and occurrence.status='pending',
    coalesce(occurrence.exit_required,false)
      and (not occurrence.entry_required or occurrence.checked_in_at is not null)
      and occurrence.checked_out_at is null and occurrence.status='working',
    occurrence.scheduled_start,occurrence.planned_end,occurrence.prompt_at,
    case when occurrence.auto_close_reason='next_shift'
      and target_date=(now() at time zone 'America/Lima')::date
      then 'Marcamos tu salida obligatoriamente puesto que el siguiente turno está a 5 minutos de empezar.'
      else null end
  from public.accounts account
  left join lateral (
    select item.* from public.attendance_shift_occurrences item
    where item.auth_user_id=account.auth_user_id
      and (item.cancelled_at is null or (item.status='cancelled'
        and item.cancelled_at>=item.scheduled_start and item.cancelled_at<=item.planned_end))
      and (item.work_date=target_date or (target_date=(now() at time zone 'America/Lima')::date
        and item.work_date=target_date-1 and item.scheduled_start<=now()))
      and (target_date<>(now() at time zone 'America/Lima')::date or (now()>=item.scheduled_start
        and (now()<item.planned_end
          or (item.prompt_at is not null and now()<item.prompt_at+interval '60 seconds')
          or (item.status='completed' and item.checked_out_at<item.planned_end))))
    order by (item.cancelled_at is null) desc,
      (now()>=item.scheduled_start and now()<item.planned_end) desc,
      case when target_date=(now() at time zone 'America/Lima')::date
        then abs(extract(epoch from (now()-item.scheduled_start))) end,
      item.scheduled_start desc
    limit 1
  ) occurrence on true
  where account.restaurant_id=actor.restaurant_id and account.is_active
    and (public.current_has_role('admin') or account.auth_user_id=actor.auth_user_id
      or (actor.location_id is not null and account.location_id=actor.location_id))
  order by account.display_name;
end; $$;
revoke all on function public.attendance_account_statuses(date) from public,anon;
grant execute on function public.attendance_account_statuses(date) to authenticated;

update public.attendance_shift_occurrences occurrence
set status='cancelled',
    cancelled_at=occurrence.assignment_created_at,
    checked_in_at=null,
    checked_out_at=null,
    last_activity_at=null,
    prompt_at=null,
    auto_closed_at=null,
    auto_close_reason=null
where occurrence.assignment_created_at>=occurrence.planned_end
  and occurrence.status in ('pending','working','completed','no_show')
  and not exists (
    select 1 from public.attendance_records record_row
    where record_row.shift_occurrence_id=occurrence.id
  );

-- Repair assumed starts from late assignments already materialized by the
-- previous release. These rows have no employee-created check-in record.
update public.attendance_shift_occurrences occurrence
set checked_in_at=greatest(occurrence.scheduled_start,occurrence.assignment_created_at),
    last_activity_at=case
      when occurrence.last_activity_at is null
        or occurrence.last_activity_at=occurrence.scheduled_start
      then greatest(occurrence.scheduled_start,occurrence.assignment_created_at)
      else occurrence.last_activity_at
    end
where not occurrence.entry_required
  and occurrence.checked_in_at=occurrence.scheduled_start
  and occurrence.assignment_created_at>occurrence.scheduled_start
  and occurrence.status in ('working','completed','cancelled');

-- Older releases could cancel a no-check-in occurrence before reconciliation
-- had supplied its assumed start. Recover that start only when cancellation
-- happened during the assigned work window.
update public.attendance_shift_occurrences occurrence
set checked_in_at=greatest(occurrence.scheduled_start,occurrence.assignment_created_at),
    last_activity_at=greatest(occurrence.scheduled_start,occurrence.assignment_created_at)
where not occurrence.entry_required
  and occurrence.checked_in_at is null
  and occurrence.status='cancelled'
  and occurrence.cancelled_at>=occurrence.scheduled_start
  and occurrence.cancelled_at<=occurrence.planned_end
  and occurrence.assignment_created_at<occurrence.planned_end;

update public.employee_shift_notes notes
set closed_at=coalesce(notes.closed_at,clock_timestamp())
where notes.closed_at is null
  and exists (
    select 1 from public.attendance_shift_occurrences occurrence
    where occurrence.id=notes.occurrence_id and occurrence.status='cancelled'
  );

create or replace function public.prepare_attendance_occurrences(p_days integer default 14)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if coalesce(auth.role(),'') not in ('service_role','postgres')
     and current_user not in ('postgres','supabase_admin') then
    raise exception 'service_role_required';
  end if;
  insert into public.attendance_shift_occurrences(
    restaurant_id,auth_user_id,assistance_id,assignment_id,assignment_created_at,
    location_id,location_hour_id,work_date,turn_number,scheduled_start,
    scheduled_end,planned_end,planned_minutes,entry_required,exit_required
  )
  select account.restaurant_id,account.auth_user_id,account.assistance_id,
    assignment.id,assignment.created_at,location_hour.location_id,location_hour.id,work_date.work_date,
    location_hour.period_order,
    ((work_date.work_date+make_interval(mins=>assignment.work_start_minute)) at time zone 'America/Lima'),
    (((work_date.work_date+case when location_hour.ends_next_day then 1 else 0 end)
      +location_hour.closes_at) at time zone 'America/Lima'),
    ((work_date.work_date+make_interval(mins=>assignment.work_start_minute)) at time zone 'America/Lima')
      +make_interval(mins=>assignment.work_minutes),
    assignment.work_minutes,
    restaurant.attendance_check_in_self or restaurant.attendance_check_in_peer_at_location,
    restaurant.attendance_check_out_self or restaurant.attendance_check_out_peer_at_location
  from public.account_shift_assignments assignment
  join public.accounts account
    on account.auth_user_id=assignment.auth_user_id
   and account.restaurant_id=assignment.restaurant_id
   and account.is_active
  join public.location_hours location_hour
    on location_hour.id=assignment.location_hour_id and not location_hour.closed
  join public.restaurants restaurant
    on restaurant.id=account.restaurant_id and restaurant.status='active'
  cross join lateral generate_series(
    (now() at time zone 'America/Lima')::date-1,
    (now() at time zone 'America/Lima')::date+greatest(1,least(p_days,60)),
    interval '1 day'
  ) dates(day_value)
  cross join lateral (select dates.day_value::date as work_date) work_date
  where extract(dow from work_date.work_date)::integer=location_hour.weekday
    and assignment.created_at < (
      ((work_date.work_date+make_interval(mins=>assignment.work_start_minute))
        at time zone 'America/Lima')+make_interval(mins=>assignment.work_minutes)
    )
  on conflict (auth_user_id,assignment_id,work_date) do update set
    assignment_created_at=excluded.assignment_created_at,
    scheduled_start=excluded.scheduled_start,
    scheduled_end=excluded.scheduled_end,
    planned_end=excluded.planned_end,
    planned_minutes=excluded.planned_minutes,
    entry_required=excluded.entry_required,
    exit_required=excluded.exit_required
  where public.attendance_shift_occurrences.status='pending'
    and public.attendance_shift_occurrences.checked_in_at is null
    and public.attendance_shift_occurrences.cancelled_at is null
    and public.attendance_shift_occurrences.work_date>=(now() at time zone 'America/Lima')::date;
  get diagnostics v_count=row_count;
  return v_count;
end; $$;
revoke all on function public.prepare_attendance_occurrences(integer) from public,anon,authenticated;
grant execute on function public.prepare_attendance_occurrences(integer) to service_role;

create or replace function public.attendance_reconcile()
returns integer language plpgsql security definer set search_path = '' as $$
declare changed integer:=0; n integer;
begin
  if coalesce(auth.role(),'') not in ('service_role','postgres')
     and current_user not in ('postgres','supabase_admin') then
    raise exception 'service_role_required';
  end if;
  perform public.prepare_attendance_occurrences(14);

  update public.attendance_shift_occurrences
  set status='no_show',auto_closed_at=planned_end,auto_close_reason='no_show',prompt_at=null
  where status='pending' and entry_required and checked_in_at is null
    and cancelled_at is null and now()>=planned_end;
  get diagnostics n=row_count; changed:=changed+n;

  -- A late assignment starts at its assignment timestamp. A pre-existing
  -- schedule keeps the planned start, even if reconciliation wakes up late.
  update public.attendance_shift_occurrences
  set status='working',
      checked_in_at=greatest(scheduled_start,assignment_created_at),
      last_activity_at=greatest(scheduled_start,assignment_created_at)
  where status='pending' and cancelled_at is null and not entry_required
    and now()>=scheduled_start and assignment_created_at<planned_end;
  get diagnostics n=row_count; changed:=changed+n;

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

  update public.attendance_shift_occurrences occurrence
  set checked_out_at=now(),status='completed',auto_closed_at=now(),
      auto_close_reason='next_shift',prompt_at=null
  where occurrence.status='working' and occurrence.cancelled_at is null
    and occurrence.checked_out_at is null
    and exists (
      select 1 from public.attendance_shift_occurrences next_occurrence
      where next_occurrence.auth_user_id=occurrence.auth_user_id
        and next_occurrence.id<>occurrence.id
        and next_occurrence.cancelled_at is null
        and next_occurrence.scheduled_start>now()
        and next_occurrence.scheduled_start<=now()+interval '5 minutes'
    );
  get diagnostics n=row_count; changed:=changed+n;

  update public.attendance_shift_occurrences
  set checked_out_at=prompt_at+interval '60 seconds',status='completed',
      auto_closed_at=prompt_at+interval '60 seconds',auto_close_reason='timeout',prompt_at=null
  where status='working' and cancelled_at is null and exit_required
    and checked_out_at is null and prompt_at is not null
    and now()>=prompt_at+interval '60 seconds';
  get diagnostics n=row_count; changed:=changed+n;

  update public.attendance_shift_occurrences
  set checked_out_at=planned_end,status='completed',auto_closed_at=planned_end,
      auto_close_reason='planned_end'
  where status='working' and cancelled_at is null and not exit_required
    and checked_out_at is null and now()>=planned_end;
  get diagnostics n=row_count; changed:=changed+n;

  update public.employee_shift_notes note_row
  set closed_at=occurrence.checked_out_at,updated_at=now()
  from public.attendance_shift_occurrences occurrence
  where note_row.occurrence_id=occurrence.id
    and note_row.closed_at is null and occurrence.status='completed';
  return changed;
end; $$;
revoke all on function public.attendance_reconcile() from public,anon,authenticated;
grant execute on function public.attendance_reconcile() to service_role;

select public.attendance_reconcile();
notify pgrst,'reload schema';
