-- Keep older cached clients working by routing the original RPC through the
-- cashier-safe order-flow permission check. The internal workspace function
-- remains protected by workspace_assert_actor for all operational actions.
alter function public.workspace_enqueue_order(text,uuid,text,uuid,uuid,text,text,jsonb,uuid)
  rename to workspace_enqueue_order_internal;

create or replace function public.workspace_enqueue_order_from_order_flow(
  p_destination text,
  p_source_order_id uuid,
  p_source_order_kind text,
  p_location_id uuid,
  p_table_id uuid,
  p_table_label text,
  p_order_note text,
  p_items jsonb,
  p_open_order_id uuid default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_order_location_id uuid;
begin
  if auth.uid() is null or v_restaurant_id is null or not public.current_has_permission('orders') then
    raise exception 'workspace_order_flow_permission_denied';
  end if;
  if p_destination not in ('kitchen','salon') or not public.workspace_has_need(p_destination) then
    raise exception 'workspace_not_enabled';
  end if;
  if p_source_order_kind='open' then
    select o.location_id into v_order_location_id from public.open_orders o
      where o.id=p_source_order_id and o.restaurant_id=v_restaurant_id and o.status='open';
  elsif p_source_order_kind='paid' then
    select o.location_id into v_order_location_id from public.orders o
      where o.id=p_source_order_id and o.restaurant_id=v_restaurant_id and o.status='correct';
  else
    raise exception 'workspace_order_payload_invalid';
  end if;
  if v_order_location_id is null then raise exception 'workspace_source_order_required'; end if;
  if coalesce(public.current_role_key(),'')='cashier' and not exists(
    select 1 from public.accounts a where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id
      and a.location_id=v_order_location_id and a.is_active
  ) then raise exception 'workspace_location_forbidden'; end if;
  perform set_config('bnw.allow_order_queue_insert','on',true);
  return public.workspace_enqueue_order_internal(
    p_destination,p_source_order_id,p_source_order_kind,
    coalesce(p_location_id,v_order_location_id),p_table_id,p_table_label,
    p_order_note,p_items,p_open_order_id
  );
end;
$$;

create or replace function public.workspace_enqueue_order(
  p_destination text,
  p_source_order_id uuid,
  p_source_order_kind text,
  p_location_id uuid,
  p_table_id uuid,
  p_table_label text,
  p_order_note text,
  p_items jsonb,
  p_open_order_id uuid default null
)
returns uuid language sql security definer set search_path = '' as $$
  select public.workspace_enqueue_order_from_order_flow(
    p_destination,p_source_order_id,p_source_order_kind,p_location_id,
    p_table_id,p_table_label,p_order_note,p_items,p_open_order_id
  );
$$;

revoke all on function public.workspace_enqueue_order(text,uuid,text,uuid,uuid,text,text,jsonb,uuid) from public,anon;
grant execute on function public.workspace_enqueue_order(text,uuid,text,uuid,uuid,text,text,jsonb,uuid) to authenticated;
revoke all on function public.workspace_enqueue_order_internal(text,uuid,text,uuid,uuid,text,text,jsonb,uuid) from public,anon,authenticated;
notify pgrst,'reload schema';
