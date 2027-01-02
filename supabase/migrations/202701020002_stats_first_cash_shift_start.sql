-- Returns the first real Caja opening for the requested operational day.
-- Stats-only read: cash_sessions remains unavailable directly to clients.
create or replace function public.stats_first_cash_shift_start(
  p_activity_date date,
  p_location_id uuid default null
)
returns timestamptz
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_account_location uuid;
  v_start timestamptz;
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_permission('statistics') then raise exception 'statistics_permission_denied'; end if;
  select a.location_id into v_account_location
  from public.accounts a where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key() <> 'admin' and p_location_id is not null and p_location_id is distinct from v_account_location then
    raise exception 'location_forbidden';
  end if;
  select min(cs.opened_at) into v_start
  from public.cash_sessions cs
  where cs.restaurant_id=v_restaurant_id
    and cs.shift_date=p_activity_date
    and (p_location_id is null or cs.location_id=p_location_id)
    and (public.current_role_key()='admin' or cs.location_id=v_account_location);
  return v_start;
end;
$$;
revoke all on function public.stats_first_cash_shift_start(date,uuid) from public,anon;
grant execute on function public.stats_first_cash_shift_start(date,uuid) to authenticated;
notify pgrst, 'reload schema';
