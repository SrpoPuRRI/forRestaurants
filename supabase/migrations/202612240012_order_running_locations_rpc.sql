-- Return the same currently open locations the order backend accepts for Admin.
create or replace function public.get_order_running_locations()
returns table(location_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant uuid := public.current_restaurant_id();
  v_location record;
begin
  if auth.uid() is null or v_restaurant is null or public.current_role_key() <> 'admin'
    or not public.current_has_permission('orders') then
    raise exception 'order_running_locations_permission_denied';
  end if;
  for v_location in
    select l.id from public.locations l
    where l.restaurant_id = v_restaurant and l.is_active
    order by l.id
  loop
    begin
      perform public.cash_assert_location_schedule(v_location.id, clock_timestamp());
      location_id := v_location.id;
      return next;
    exception when others then
      continue;
    end;
  end loop;
end;
$$;
revoke all on function public.get_order_running_locations() from public, anon;
grant execute on function public.get_order_running_locations() to authenticated;
notify pgrst, 'reload schema';
