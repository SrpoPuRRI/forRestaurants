-- Read-only schedule details for the account owner and same-location cashiers.
-- The RPC returns only weekday, shift order, and assigned work window; it does
-- not reveal the location name, address, or another employee's other records.
create or replace function public.read_account_work_schedule(p_target_auth_user_id uuid)
returns table(
  weekday smallint,
  period_order smallint,
  work_start_minute integer,
  work_minutes integer
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor public.accounts%rowtype;
  v_target public.accounts%rowtype;
  v_is_admin boolean;
  v_can_view_team boolean;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;

  select * into v_actor from public.accounts
  where auth_user_id = (select auth.uid()) and is_active;
  if not found then raise exception 'active_account_required'; end if;

  v_is_admin := public.current_has_role('admin');
  v_can_view_team := public.current_has_role('cashier') or public.current_has_role('employee');
  select * into v_target from public.accounts
  where auth_user_id = p_target_auth_user_id
    and restaurant_id = v_actor.restaurant_id
    and is_active;
  if not found then raise exception 'account_schedule_target_unavailable'; end if;

  if not v_is_admin
    and p_target_auth_user_id is distinct from v_actor.auth_user_id
    and not (
      v_can_view_team
      and v_actor.location_id is not null
      and v_target.location_id = v_actor.location_id
    ) then
    raise exception 'account_schedule_permission_denied';
  end if;

  if exists (
    select 1 from public.roles role
    where role.key = 'admin' and role.id = any(v_target.role_ids)
  ) then
    return;
  end if;

  return query
  select hours.weekday, hours.period_order,
         assignment.work_start_minute::integer, assignment.work_minutes::integer
  from public.account_shift_assignments assignment
  join public.location_hours hours on hours.id = assignment.location_hour_id
  where assignment.restaurant_id = v_actor.restaurant_id
    and assignment.auth_user_id = p_target_auth_user_id
    and assignment.location_id = v_target.location_id
    and not hours.closed
  order by hours.weekday, hours.period_order;
end;
$$;

revoke all on function public.read_account_work_schedule(uuid) from public, anon;
grant execute on function public.read_account_work_schedule(uuid) to authenticated;

comment on function public.read_account_work_schedule(uuid) is
  'Returns assigned work windows to the account owner, restaurant administrators, and authorized same-location cashiers; no location identity is returned.';
