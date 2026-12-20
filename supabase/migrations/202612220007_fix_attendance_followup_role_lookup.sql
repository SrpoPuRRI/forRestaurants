-- public.roles is a global role catalog and has no restaurant_id column.
-- Tenant isolation comes from the account lookup above and the caller's
-- restaurant membership; role_ids are resolved against the global catalog.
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
    where r.key='admin'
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
    where r.key='admin'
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
