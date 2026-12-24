-- Admin order availability follows the active location's business schedule.
-- Employees still require their own checked-in working occurrence.
create or replace function public.create_open_order(p_location_id uuid,p_note text default null,p_items jsonb default '[]'::jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_restaurant_id uuid:=public.current_restaurant_id(); v_uid uuid:=auth.uid(); v_name text; v_location uuid; v_id uuid;
begin
  if v_restaurant_id is null or v_uid is null or not public.current_has_permission('orders') then raise exception 'Order permission required'; end if;
  select display_name,location_id into v_name,v_location from public.accounts where auth_user_id=v_uid and restaurant_id=v_restaurant_id and is_active;
  if not found then raise exception 'Active account not found'; end if;
  if not exists(select 1 from public.locations where id=p_location_id and restaurant_id=v_restaurant_id and is_active) then raise exception 'Location unavailable'; end if;
  if public.current_role_key()='admin' then
    begin perform public.cash_assert_location_schedule(p_location_id,clock_timestamp());
    exception when others then raise exception 'order_location_no_running_shift'; end;
  elsif not exists(
    select 1 from public.attendance_shift_occurrences o
    where o.restaurant_id=v_restaurant_id and o.location_id=p_location_id
      and o.auth_user_id=v_uid and o.status='working' and o.checked_out_at is null and o.cancelled_at is null
  ) then raise exception 'order_location_no_running_shift'; end if;
  if public.current_role_key()<>'admin' and v_location is distinct from p_location_id then raise exception 'Location forbidden'; end if;
  if p_items is null or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)=0 then raise exception 'Open order must contain items'; end if;
  insert into public.open_orders(restaurant_id,location_id,created_by,operator_name_snapshot,note,items)
  values(v_restaurant_id,p_location_id,v_uid,v_name,nullif(btrim(p_note),''),p_items) returning id into v_id;
  return v_id;
end;
$$;
notify pgrst,'reload schema';
