-- Keep the role editor concrete: generic Employee accounts inherit permissions
-- granted to any enabled non-admin restaurant role.
create or replace function public.correct_paid_order(p_order_id uuid,p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_role text := public.current_role_key();
  v_order public.orders%rowtype;
  v_name text;
  v_loc uuid;
  v_allowed boolean := false;
begin
  if v_restaurant_id is null or auth.uid() is null then raise exception 'Authentication required'; end if;
  select a.display_name,a.location_id into v_name,v_loc
  from public.accounts a
  where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'Active account not found'; end if;

  if v_role='admin' then
    select corrections_admin into v_allowed from public.restaurants where id=v_restaurant_id;
  else
    select coalesce(r.corrections_employees,false) and exists (
      select 1
      from public.accounts a
      join public.restaurant_role_settings rs on rs.restaurant_id=a.restaurant_id
      join public.roles eligible_role on eligible_role.id=rs.role_id
      where a.auth_user_id=auth.uid()
        and a.restaurant_id=v_restaurant_id
        and a.is_active
        and rs.corrections_allowed
        and rs.role_id=any(r.available_role_ids)
        and eligible_role.key not in ('admin','employee')
        and (v_role='employee' or rs.role_id=any(a.role_ids))
    ) into v_allowed
    from public.restaurants r where r.id=v_restaurant_id;
  end if;
  if not coalesce(v_allowed,false) then raise exception 'Order correction is not enabled for this account'; end if;

  select * into v_order from public.orders
  where id=p_order_id and restaurant_id=v_restaurant_id for update;
  if not found or v_order.status<>'correct' then raise exception 'Order is unavailable or already corrected'; end if;
  if v_role<>'admin' and v_order.location_id is distinct from v_loc then raise exception 'Location forbidden'; end if;
  if (v_order.paid_at at time zone 'America/Lima')::date not between
      (now() at time zone 'America/Lima')::date-1 and (now() at time zone 'America/Lima')::date then
    raise exception 'Only today and yesterday can be corrected';
  end if;
  insert into public.order_correction_events(restaurant_id,order_id,corrected_by,operator_name_snapshot,reason)
  values(v_restaurant_id,v_order.id,auth.uid(),v_name,null);
  update public.orders set status='erroneous' where id=v_order.id;
  return jsonb_build_object('order_id',v_order.id,'excluded_amount',v_order.total,'status','erroneous');
end;
$$;
revoke all on function public.correct_paid_order(uuid,text) from public,anon;
grant execute on function public.correct_paid_order(uuid,text) to authenticated;
