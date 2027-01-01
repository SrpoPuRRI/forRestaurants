create or replace function public.workspace_salon_payment_states(p_source_order_ids uuid[])
returns table(source_order_id uuid,is_paid boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_restaurant_id uuid;
begin
  v_restaurant_id := public.workspace_assert_actor('salon');
  return query
  select service.source_order_id, (open_order.status='paid')
  from public.salon_service_entries service
  join public.open_orders open_order on open_order.id=service.source_order_id
    and open_order.restaurant_id=v_restaurant_id
  where service.restaurant_id=v_restaurant_id
    and service.status='ready'
    and service.source_order_kind='open'
    and service.source_order_id=any(coalesce(p_source_order_ids,'{}'::uuid[]));
end;
$$;
revoke all on function public.workspace_salon_payment_states(uuid[]) from public,anon;
grant execute on function public.workspace_salon_payment_states(uuid[]) to authenticated;
notify pgrst,'reload schema';
