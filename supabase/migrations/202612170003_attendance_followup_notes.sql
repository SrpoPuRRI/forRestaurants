-- Keep monthly employee-note resets auditable and expose attendance and
-- communication together through the existing, date-bounded RPC.
alter table public.employee_notes
  add column if not exists admin_reset_notice_at timestamptz,
  add column if not exists admin_reset_by uuid;

-- Note writes must pass through the RPCs below so an employee edit clears the
-- reset notice and an administrator reset cannot be forged from the client.
revoke insert, update, delete on public.employee_notes from authenticated;

create table if not exists public.employee_note_reset_runs (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  reset_mode_days smallint not null check (reset_mode_days in (7,15,30)),
  reset_date date not null,
  created_at timestamptz not null default now(),
  primary key (restaurant_id, reset_date)
);
alter table public.employee_note_reset_runs enable row level security;
revoke all on public.employee_note_reset_runs from public, anon, authenticated;
grant all on public.employee_note_reset_runs to service_role;

create or replace function public.attendance_month(p_auth_user_id uuid,p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor public.accounts%rowtype;
  target public.accounts%rowtype;
  result jsonb;
  month_start date := date_trunc('month',p_month)::date;
  fee_enabled boolean := false;
begin
  select * into actor from public.accounts where auth_user_id=(select auth.uid()) and is_active;
  if not found then raise exception 'active_account_required'; end if;
  if p_auth_user_id <> actor.auth_user_id and not public.current_has_role('admin') then
    raise exception 'attendance_heatmap_forbidden';
  end if;
  select * into target from public.accounts
    where auth_user_id=p_auth_user_id and restaurant_id=actor.restaurant_id and is_active;
  if not found then raise exception 'attendance_account_not_found'; end if;
  if exists(
    select 1 from unnest(target.role_ids) assigned(role_id)
    join public.roles r on r.id=assigned.role_id
    where r.restaurant_id=actor.restaurant_id and r.key='admin'
  ) then raise exception 'attendance_admin_has_no_heatmap'; end if;
  if month_start > date_trunc('month',now() at time zone 'America/Lima')::date
    and not public.current_has_role('admin') then
    raise exception 'attendance_future_month_forbidden';
  end if;
  select r.employee_fee_calculation_enabled into fee_enabled
    from public.restaurants r where r.id=actor.restaurant_id;

  select jsonb_build_object(
    'occurrences',coalesce((select jsonb_agg(jsonb_build_object(
      'id',o.id,'work_date',o.work_date,'turn_number',o.turn_number,'scheduled_start',o.scheduled_start,
      'scheduled_end',o.scheduled_end,'planned_end',o.planned_end,'planned_minutes',o.planned_minutes,
      'entry_required',o.entry_required,'exit_required',o.exit_required,'checked_in_at',o.checked_in_at,
      'checked_out_at',o.checked_out_at,'status',o.status,'prompt_at',o.prompt_at,
      'auto_close_reason',o.auto_close_reason,'note',n.note,'location_id',o.location_id
    ) order by o.work_date,o.turn_number) from public.attendance_shift_occurrences o
      left join public.employee_shift_notes n on n.occurrence_id=o.id
      where o.auth_user_id=p_auth_user_id and o.cancelled_at is null
        and o.work_date>=month_start and o.work_date<month_start+interval '1 month'),'[]'::jsonb),
    'monthly_note',(select en.note from public.employee_notes en where en.auth_user_id=p_auth_user_id),
    'monthly_note_reset_at',(select en.admin_reset_notice_at from public.employee_notes en where en.auth_user_id=p_auth_user_id),
    'legacy_marks',coalesce((select jsonb_agg(jsonb_build_object(
      'event_type',ar.event_type,'occurred_at',ar.occurred_at,'location_id',ar.location_id
    ) order by ar.occurred_at) from public.attendance_records ar
      join public.accounts a on a.assistance_id=ar.assistance_id
      where a.auth_user_id=p_auth_user_id and ar.restaurant_id=actor.restaurant_id
        and (ar.occurred_at at time zone 'America/Lima')::date>=month_start
        and (ar.occurred_at at time zone 'America/Lima')::date<month_start+interval '1 month'
        and ar.shift_occurrence_id is null),'[]'::jsonb),
    'hourly_rate',case when fee_enabled then (select hr.rate from public.employee_hourly_rates hr
      where hr.auth_user_id=p_auth_user_id and hr.restaurant_id=actor.restaurant_id
        and (p_auth_user_id=actor.auth_user_id or public.current_has_role('admin')))
      else null end
  ) into result;
  return result;
end;
$$;
revoke all on function public.attendance_month(uuid,date) from public,anon;
grant execute on function public.attendance_month(uuid,date) to authenticated;

create or replace function public.attendance_save_notes(p_monthly_note text,p_occurrence_id uuid,p_shift_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare actor public.accounts%rowtype; o public.attendance_shift_occurrences%rowtype;
begin
  select * into actor from public.accounts where auth_user_id=(select auth.uid()) and is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_has_role('admin') then raise exception 'attendance_admin_notes_unavailable'; end if;
  if p_monthly_note is not null then
    insert into public.employee_notes(auth_user_id,restaurant_id,note,updated_at)
      values(actor.auth_user_id,actor.restaurant_id,left(p_monthly_note,5000),now())
    on conflict(auth_user_id) do update set
      note=excluded.note,
      updated_at=now(),
      admin_reset_notice_at=case when public.employee_notes.note is distinct from excluded.note then null else public.employee_notes.admin_reset_notice_at end,
      admin_reset_by=case when public.employee_notes.note is distinct from excluded.note then null else public.employee_notes.admin_reset_by end;
  end if;
  if p_occurrence_id is not null then
    select * into o from public.attendance_shift_occurrences where id=p_occurrence_id and auth_user_id=actor.auth_user_id for update;
    if not found or o.status<>'working' or o.checked_out_at is not null or o.cancelled_at is not null then raise exception 'attendance_shift_note_locked'; end if;
    insert into public.employee_shift_notes(restaurant_id,auth_user_id,occurrence_id,note,updated_at)
      values(actor.restaurant_id,actor.auth_user_id,o.id,left(coalesce(p_shift_note,''),5000),now())
      on conflict(occurrence_id) do update set note=excluded.note,updated_at=now()
      where public.employee_shift_notes.closed_at is null;
  end if;
end;
$$;
revoke all on function public.attendance_save_notes(text,uuid,text) from public,anon;
grant execute on function public.attendance_save_notes(text,uuid,text) to authenticated;

create or replace function public.attendance_reset_monthly_note(p_auth_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor public.accounts%rowtype;
  target public.accounts%rowtype;
  reset_mode text;
begin
  select * into actor from public.accounts where auth_user_id=(select auth.uid()) and is_active;
  if not found then raise exception 'active_account_required'; end if;
  if not public.current_has_role('admin') then raise exception 'attendance_heatmap_forbidden'; end if;
  select * into target from public.accounts
    where auth_user_id=p_auth_user_id and restaurant_id=actor.restaurant_id and is_active;
  if not found or exists(
    select 1 from unnest(target.role_ids) assigned(role_id)
    join public.roles r on r.id=assigned.role_id
    where r.restaurant_id=actor.restaurant_id and r.key='admin'
  ) then raise exception 'attendance_monthly_note_target_invalid'; end if;
  select employee_note_reset_mode into reset_mode from public.restaurants where id=actor.restaurant_id;
  if reset_mode <> 'manual' then raise exception 'attendance_monthly_note_reset_manual_only'; end if;
  insert into public.employee_notes(auth_user_id,restaurant_id,note,updated_at,admin_reset_notice_at,admin_reset_by)
    values(target.auth_user_id,target.restaurant_id,'',now(),now(),actor.auth_user_id)
  on conflict(auth_user_id) do update set
    note='',updated_at=now(),admin_reset_notice_at=now(),admin_reset_by=actor.auth_user_id;
end;
$$;
revoke all on function public.attendance_reset_monthly_note(uuid) from public,anon;
grant execute on function public.attendance_reset_monthly_note(uuid) to authenticated;

create or replace function public.employee_notes_auto_reset()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  local_now timestamp := now() at time zone 'America/Lima';
  local_day date := (now() at time zone 'America/Lima')::date;
  last_day date := (date_trunc('month',now() at time zone 'America/Lima') + interval '1 month - 1 day')::date;
  restaurant record;
  reset_count integer := 0;
begin
  if coalesce(auth.role(),'') not in ('service_role','postgres') and current_user not in ('postgres','supabase_admin') then
    raise exception 'service_role_required';
  end if;
  if local_now::time >= time '00:10' then return 0; end if;
  for restaurant in
    select id,employee_note_reset_days from public.restaurants where employee_note_reset_mode='automatic'
  loop
    if not (
      (restaurant.employee_note_reset_days=7 and extract(dow from local_day)=0)
      or (restaurant.employee_note_reset_days=15 and (extract(day from local_day)=15 or local_day=last_day))
      or (restaurant.employee_note_reset_days=30 and local_day=last_day)
    ) then continue; end if;
    insert into public.employee_note_reset_runs(restaurant_id,reset_mode_days,reset_date)
      values(restaurant.id,restaurant.employee_note_reset_days,local_day)
      on conflict do nothing;
    if not found then continue; end if;
    update public.employee_notes en set note='',updated_at=now(),admin_reset_notice_at=null,admin_reset_by=null
      where en.restaurant_id=restaurant.id and not exists(
        select 1 from public.accounts a
        join public.roles r on r.id=any(a.role_ids)
        where a.auth_user_id=en.auth_user_id and r.key='admin'
      );
    reset_count := reset_count + 1;
  end loop;
  return reset_count;
end;
$$;
revoke all on function public.employee_notes_auto_reset() from public,anon,authenticated;
grant execute on function public.employee_notes_auto_reset() to service_role;

do $$ begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname='employee-notes-auto-reset';
    perform cron.schedule('employee-notes-auto-reset','*/5 * * * *','select public.employee_notes_auto_reset();');
  end if;
end $$;
