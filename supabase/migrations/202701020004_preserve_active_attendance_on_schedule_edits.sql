-- A schedule edit may cancel upcoming occurrences, but it must not erase an
-- occurrence whose work window has already begun. Attendance is an independent
-- record of what happened during the shift, not a live projection of the plan.
create or replace function public.account_shift_assignment_cancel_future_occurrences()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.attendance_shift_occurrences
  set cancelled_at=now()
  where assignment_id=old.id
    and cancelled_at is null
    and status='pending'
    and checked_in_at is null
    and scheduled_start>now();
  return old;
end; $$;

create or replace function public.prepare_attendance_occurrences(p_days integer default 14)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if coalesce(auth.role(),'') not in ('service_role','postgres') and current_user not in ('postgres','supabase_admin') then
    raise exception 'service_role_required';
  end if;
  insert into public.attendance_shift_occurrences(
    restaurant_id,auth_user_id,assistance_id,assignment_id,location_id,location_hour_id,
    work_date,turn_number,scheduled_start,scheduled_end,planned_end,planned_minutes,entry_required,exit_required
  )
  select a.restaurant_id,a.auth_user_id,a.assistance_id,asa.id,lh.location_id,lh.id,d.work_date,
    lh.period_order,
    ((d.work_date + make_interval(mins => asa.work_start_minute)) at time zone 'America/Lima'),
    ((d.work_date + case when lh.ends_next_day then 1 else 0 end) + lh.closes_at) at time zone 'America/Lima',
    ((d.work_date + make_interval(mins => asa.work_start_minute)) at time zone 'America/Lima') + make_interval(mins => asa.work_minutes),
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
    and public.attendance_shift_occurrences.scheduled_start>now();
  get diagnostics v_count = row_count;
  return v_count;
end; $$;
revoke all on function public.prepare_attendance_occurrences(integer) from public,anon,authenticated;
grant execute on function public.prepare_attendance_occurrences(integer) to service_role;

-- Keep assignment IDs stable when an administrator edits account details or
-- adjusts another day. Existing attendance occurrences refer to those IDs.
create or replace function public.staff_update_account_shift_assignments(
  p_auth_user_id uuid,p_restaurant_id uuid,p_display_name text,p_role_ids uuid[],p_location_id uuid,p_assignments jsonb
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_account public.accounts%rowtype;
  v_assignment jsonb;
  v_shift_id uuid;
  v_minutes smallint;
  v_start smallint;
  v_count integer:=0;
  v_seen uuid[]:='{}';
  v_location_changed boolean;
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'service_role_required'; end if;
  if p_display_name is null or btrim(p_display_name)='' or coalesce(cardinality(p_role_ids),0)=0 then
    raise exception 'account_update_fields_invalid';
  end if;
  select * into v_account from public.accounts
  where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id and is_active for update;
  if not found then raise exception 'account_shift_account_unavailable'; end if;

  if p_location_id is null then
    if jsonb_typeof(p_assignments) is distinct from 'array' then
      raise exception 'admin_account_must_not_have_shift_assignments';
    end if;
    if jsonb_array_length(p_assignments)<>0 then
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
    if v_shift_id is null or v_minutes is null or v_start is null then
      raise exception 'account_shift_assignment_invalid';
    end if;
    if v_shift_id=any(v_seen) then raise exception 'duplicate_account_shift'; end if;
    v_seen:=array_append(v_seen,v_shift_id);
  end loop;

  v_location_changed:=v_account.location_id is distinct from p_location_id;
  update public.accounts set display_name=btrim(p_display_name),role_ids=p_role_ids,location_id=p_location_id
  where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id;

  if v_location_changed then
    delete from public.account_shift_assignments where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id;
  else
    delete from public.account_shift_assignments
    where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id
      and not (location_hour_id=any(v_seen));
  end if;

  for v_assignment in select value from jsonb_array_elements(p_assignments) loop
    v_shift_id:=(v_assignment->>'location_hour_id')::uuid;
    v_minutes:=(v_assignment->>'work_minutes')::smallint;
    v_start:=(v_assignment->>'work_start_minute')::smallint;
    if v_location_changed or not exists(
      select 1 from public.account_shift_assignments
      where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id and location_hour_id=v_shift_id
    ) then
      insert into public.account_shift_assignments(
        restaurant_id,auth_user_id,location_id,location_hour_id,work_minutes,match_shift_end,work_start_minute
      ) values(p_restaurant_id,p_auth_user_id,p_location_id,v_shift_id,v_minutes,false,v_start);
    else
      update public.account_shift_assignments set location_id=p_location_id,work_minutes=v_minutes,
        match_shift_end=false,work_start_minute=v_start
      where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id and location_hour_id=v_shift_id;
    end if;
    v_count:=v_count+1;
  end loop;
  return v_count;
end; $$;
revoke all on function public.staff_update_account_shift_assignments(uuid,uuid,text,uuid[],uuid,jsonb) from public,anon,authenticated;
grant execute on function public.staff_update_account_shift_assignments(uuid,uuid,text,uuid[],uuid,jsonb) to service_role;
