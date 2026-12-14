-- Assign restaurant staff to the location's configured work periods.
-- Removing a location-hours row cascades its assignments by design.

create table if not exists public.account_shift_assignments (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  auth_user_id uuid not null references public.accounts(auth_user_id) on delete cascade,
  location_id uuid not null,
  location_hour_id uuid not null references public.location_hours(id) on delete cascade,
  work_minutes smallint not null check (work_minutes between 1 and 1440),
  match_shift_end boolean not null default false,
  created_at timestamptz not null default now(),
  unique (auth_user_id, location_hour_id),
  foreign key (location_id, restaurant_id)
    references public.locations(id, restaurant_id) on delete cascade
);

create index if not exists account_shift_assignments_account_idx
  on public.account_shift_assignments(restaurant_id, auth_user_id);
create index if not exists account_shift_assignments_shift_idx
  on public.account_shift_assignments(location_hour_id);

alter table public.account_shift_assignments enable row level security;
drop policy if exists account_shift_assignments_read on public.account_shift_assignments;
create policy account_shift_assignments_read on public.account_shift_assignments
  for select to authenticated using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.current_role_key()) = 'admin'
      or auth_user_id = (select auth.uid())
      or (select public.is_platform_operator())
    )
  );
revoke all on public.account_shift_assignments from anon, authenticated;
grant select on public.account_shift_assignments to authenticated;
grant all on public.account_shift_assignments to service_role;

create or replace function public.account_shift_assignment_validate()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_account_location uuid;
  v_shift public.location_hours%rowtype;
  v_length integer;
begin
  select account.location_id into v_account_location
  from public.accounts account
  where account.auth_user_id = new.auth_user_id
    and account.restaurant_id = new.restaurant_id
    and account.is_active;
  if not found then raise exception 'account_shift_account_unavailable'; end if;
  if v_account_location is distinct from new.location_id then
    raise exception 'account_shift_location_mismatch';
  end if;
  select * into v_shift from public.location_hours
  where id = new.location_hour_id and location_id = new.location_id;
  if not found or v_shift.closed or v_shift.opens_at is null or v_shift.closes_at is null then
    raise exception 'account_shift_not_available';
  end if;
  v_length := case when v_shift.ends_next_day
    then 1440 - (extract(hour from v_shift.opens_at)::integer * 60 + extract(minute from v_shift.opens_at)::integer)
      + (extract(hour from v_shift.closes_at)::integer * 60 + extract(minute from v_shift.closes_at)::integer)
    else (extract(hour from v_shift.closes_at)::integer * 60 + extract(minute from v_shift.closes_at)::integer)
      - (extract(hour from v_shift.opens_at)::integer * 60 + extract(minute from v_shift.opens_at)::integer)
  end;
  if new.work_minutes > v_length then raise exception 'account_shift_duration_exceeds_period'; end if;
  return new;
end;
$$;
drop trigger if exists account_shift_assignment_validate on public.account_shift_assignments;
create trigger account_shift_assignment_validate
before insert or update of auth_user_id, restaurant_id, location_id, location_hour_id, work_minutes, match_shift_end
on public.account_shift_assignments
for each row execute function public.account_shift_assignment_validate();

-- Preserve legacy account schedules where they exactly match the assigned
-- location's configured hours. Unmatched ad-hoc blocks are not guessed.
insert into public.account_shift_assignments(
  restaurant_id, auth_user_id, location_id, location_hour_id, work_minutes
)
select distinct account.restaurant_id, account.auth_user_id, account.location_id, hours.id,
  case when hours.ends_next_day
    then 1440 - (extract(hour from hours.opens_at)::integer * 60 + extract(minute from hours.opens_at)::integer)
      + (extract(hour from hours.closes_at)::integer * 60 + extract(minute from hours.closes_at)::integer)
    else (extract(hour from hours.closes_at)::integer * 60 + extract(minute from hours.closes_at)::integer)
      - (extract(hour from hours.opens_at)::integer * 60 + extract(minute from hours.opens_at)::integer)
  end
from public.accounts account
cross join lateral unnest(account.schedule_ids) legacy(schedule_id)
join public.account_schedules old_schedule
  on old_schedule.id = legacy.schedule_id and old_schedule.restaurant_id = account.restaurant_id
join public.location_hours hours
  on hours.location_id = account.location_id and hours.weekday = old_schedule.weekday
  and hours.opens_at = old_schedule.starts_at and hours.closes_at = old_schedule.ends_at
  and not hours.closed
where account.is_active and account.location_id is not null
on conflict (auth_user_id, location_hour_id) do nothing;

create or replace function public.staff_replace_account_shift_assignments(
  p_auth_user_id uuid,
  p_restaurant_id uuid,
  p_location_id uuid,
  p_assignments jsonb
)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_account public.accounts%rowtype;
  v_assignment jsonb;
  v_shift_id uuid;
  v_minutes smallint;
  v_count integer := 0;
  v_seen uuid[] := '{}';
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_required';
  end if;
  if jsonb_typeof(p_assignments) is distinct from 'array' then raise exception 'employee_requires_work_shift'; end if;
  if jsonb_array_length(p_assignments) = 0 then raise exception 'employee_requires_work_shift'; end if;
  select * into v_account from public.accounts
  where auth_user_id = p_auth_user_id and restaurant_id = p_restaurant_id and is_active
  for update;
  if not found then raise exception 'account_shift_account_unavailable'; end if;
  if v_account.location_id is distinct from p_location_id then raise exception 'account_shift_location_mismatch'; end if;

  for v_assignment in select value from jsonb_array_elements(p_assignments) loop
    begin
      v_shift_id := (v_assignment->>'location_hour_id')::uuid;
      v_minutes := (v_assignment->>'work_minutes')::smallint;
    exception when others then raise exception 'account_shift_assignment_invalid';
    end;
    if v_shift_id = any(v_seen) then raise exception 'duplicate_account_shift'; end if;
    v_seen := array_append(v_seen, v_shift_id);
  end loop;

  delete from public.account_shift_assignments
  where auth_user_id = p_auth_user_id and restaurant_id = p_restaurant_id;
  for v_assignment in select value from jsonb_array_elements(p_assignments) loop
    v_shift_id := (v_assignment->>'location_hour_id')::uuid;
    v_minutes := (v_assignment->>'work_minutes')::smallint;
    insert into public.account_shift_assignments(
      restaurant_id, auth_user_id, location_id, location_hour_id, work_minutes, match_shift_end
    ) values (p_restaurant_id, p_auth_user_id, p_location_id, v_shift_id, v_minutes,
      coalesce((v_assignment->>'match_shift_end')::boolean,false));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.staff_replace_account_shift_assignments(uuid,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.staff_replace_account_shift_assignments(uuid,uuid,uuid,jsonb) to service_role;

-- Change account identity/location and its current work-period assignments in
-- one transaction, so a location change cannot leave mismatched shifts.
create or replace function public.staff_update_account_shift_assignments(
  p_auth_user_id uuid,
  p_restaurant_id uuid,
  p_display_name text,
  p_role_ids uuid[],
  p_location_id uuid,
  p_assignments jsonb
)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_account public.accounts%rowtype;
  v_assignment jsonb;
  v_shift_id uuid;
  v_minutes smallint;
  v_count integer := 0;
  v_seen uuid[] := '{}';
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_required'; end if;
  if p_display_name is null or btrim(p_display_name) = '' or coalesce(cardinality(p_role_ids),0) = 0 then
    raise exception 'account_update_fields_invalid';
  end if;
  select * into v_account from public.accounts
  where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id and is_active for update;
  if not found then raise exception 'account_shift_account_unavailable'; end if;

  if p_location_id is null then
    if jsonb_typeof(p_assignments) is distinct from 'array' then
      raise exception 'admin_account_must_not_have_shift_assignments';
    end if;
    if jsonb_array_length(p_assignments) <> 0 then
      raise exception 'admin_account_must_not_have_shift_assignments';
    end if;
    update public.accounts set display_name=btrim(p_display_name), role_ids=p_role_ids, location_id=null
    where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id;
    delete from public.account_shift_assignments where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id;
    return 0;
  end if;

  if not exists(select 1 from public.locations where id=p_location_id and restaurant_id=p_restaurant_id and is_active) then
    raise exception 'account_shift_location_mismatch';
  end if;
  if jsonb_typeof(p_assignments) is distinct from 'array' then raise exception 'employee_requires_work_shift'; end if;
  if jsonb_array_length(p_assignments) = 0 then
    if p_location_id is distinct from v_account.location_id or exists(
      select 1 from public.account_shift_assignments
      where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id
    ) then raise exception 'employee_requires_work_shift'; end if;
    update public.accounts set display_name=btrim(p_display_name), role_ids=p_role_ids
    where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id;
    return 0;
  end if;
  for v_assignment in select value from jsonb_array_elements(p_assignments) loop
    begin
      v_shift_id := (v_assignment->>'location_hour_id')::uuid;
      v_minutes := (v_assignment->>'work_minutes')::smallint;
    exception when others then raise exception 'account_shift_assignment_invalid';
    end;
    if v_shift_id = any(v_seen) then raise exception 'duplicate_account_shift'; end if;
    v_seen := array_append(v_seen,v_shift_id);
  end loop;

  update public.accounts set display_name=btrim(p_display_name), role_ids=p_role_ids, location_id=p_location_id
  where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id;
  delete from public.account_shift_assignments where auth_user_id=p_auth_user_id and restaurant_id=p_restaurant_id;
  for v_assignment in select value from jsonb_array_elements(p_assignments) loop
    v_shift_id := (v_assignment->>'location_hour_id')::uuid;
    v_minutes := (v_assignment->>'work_minutes')::smallint;
    insert into public.account_shift_assignments(restaurant_id,auth_user_id,location_id,location_hour_id,work_minutes,match_shift_end)
    values(p_restaurant_id,p_auth_user_id,p_location_id,v_shift_id,v_minutes,coalesce((v_assignment->>'match_shift_end')::boolean,false));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.staff_update_account_shift_assignments(uuid,uuid,text,uuid[],uuid,jsonb) from public, anon, authenticated;
grant execute on function public.staff_update_account_shift_assignments(uuid,uuid,text,uuid[],uuid,jsonb) to service_role;

-- Keep existing shift identities stable. Removed periods disappear with their
-- assignments; unchanged periods keep the same id even if the week is edited.
create or replace function public.save_location_hours(p_location_id uuid,p_hours jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_row jsonb;
  v_id uuid;
  v_requested_id uuid;
  v_weekday smallint;
  v_order smallint;
  v_opens time;
  v_closes time;
  v_closed boolean;
  v_overnight boolean;
  v_count integer := 0;
  v_kept uuid[] := '{}';
  v_shift_minutes integer;
begin
  if auth.uid() is null or v_restaurant_id is null or public.current_role_key() <> 'admin' then
    raise exception 'location_schedule_permission_denied';
  end if;
  if jsonb_typeof(p_hours) is distinct from 'array' then raise exception 'location_schedule_payload_invalid'; end if;
  perform 1 from public.locations l where l.id=p_location_id and l.restaurant_id=v_restaurant_id and l.is_active for update;
  if not found then raise exception 'cash_location_invalid'; end if;

  -- Free the unique weekday/period slots before reordering or removing rows.
  -- Assignment FKs use the stable row id, so temporary order changes are safe.
  update public.location_hours set period_order=period_order+1000 where location_id=p_location_id and not closed;
  -- Closed-day markers carry no schedule identity and must free period 1 when
  -- a day changes from closed to open.
  delete from public.account_shift_assignments
  where location_hour_id in (select id from public.location_hours where location_id=p_location_id and closed);
  delete from public.location_hours where location_id=p_location_id and closed;

  for v_row in select value from jsonb_array_elements(p_hours) loop
    begin
      v_weekday := (v_row->>'weekday')::smallint;
      v_order := (v_row->>'period_order')::smallint;
      v_opens := nullif(v_row->>'opens_at','')::time;
      v_closes := nullif(v_row->>'closes_at','')::time;
      v_closed := coalesce((v_row->>'closed')::boolean,false);
      v_overnight := coalesce((v_row->>'ends_next_day')::boolean,false);
      v_requested_id := nullif(v_row->>'id','')::uuid;
    exception when others then raise exception 'location_schedule_payload_invalid';
    end;
    if v_weekday not between 0 and 6 or v_order < 1 then raise exception 'location_schedule_payload_invalid'; end if;
    if v_requested_id is not null then
      if v_requested_id = any(v_kept) then raise exception 'location_schedule_payload_invalid'; end if;
      if not exists(select 1 from public.location_hours where id=v_requested_id and location_id=p_location_id) then
        raise exception 'location_schedule_period_not_found';
      end if;
      if v_closed then
        delete from public.account_shift_assignments where location_hour_id=v_requested_id;
      elsif v_opens is not null and v_closes is not null then
        v_shift_minutes := case when v_overnight
          then 1440 - (extract(hour from v_opens)::integer * 60 + extract(minute from v_opens)::integer)
            + (extract(hour from v_closes)::integer * 60 + extract(minute from v_closes)::integer)
          else (extract(hour from v_closes)::integer * 60 + extract(minute from v_closes)::integer)
            - (extract(hour from v_opens)::integer * 60 + extract(minute from v_opens)::integer)
        end;
        if exists(select 1 from public.account_shift_assignments where location_hour_id=v_requested_id and work_minutes > v_shift_minutes and not match_shift_end) then
          raise exception 'location_shift_duration_conflicts_with_accounts';
        end if;
      end if;
      update public.location_hours set weekday=v_weekday, period_order=v_order,
        opens_at=v_opens, closes_at=v_closes, closed=v_closed, ends_next_day=v_overnight
      where id=v_requested_id and location_id=p_location_id
      returning id into v_id;
      if not found then raise exception 'location_schedule_period_not_found'; end if;
      if not v_closed then
        update public.account_shift_assignments set work_minutes=v_shift_minutes
        where location_hour_id=v_requested_id and match_shift_end;
      end if;
    else
      insert into public.location_hours(location_id,weekday,period_order,opens_at,closes_at,closed,ends_next_day)
      values(p_location_id,v_weekday,v_order,v_opens,v_closes,v_closed,v_overnight)
      returning id into v_id;
    end if;
    v_kept := array_append(v_kept,v_id);
    v_count := v_count + 1;
  end loop;

  if cardinality(v_kept) > 0 then
    -- Detach staff assignments first so removing a configured period never
    -- relies on an implicit cascade to clean up account schedules.
    delete from public.account_shift_assignments
    where location_id=p_location_id and not (location_hour_id=any(v_kept));
    delete from public.location_hours where location_id=p_location_id and not (id=any(v_kept));
  else
    delete from public.account_shift_assignments where location_id=p_location_id;
    delete from public.location_hours where location_id=p_location_id;
  end if;
  perform public.cash_validate_location_schedule(p_location_id);
  return v_count;
end;
$$;
revoke all on function public.save_location_hours(uuid,jsonb) from public, anon;
grant execute on function public.save_location_hours(uuid,jsonb) to authenticated;
