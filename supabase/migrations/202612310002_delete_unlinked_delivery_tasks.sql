-- Let authorized staff remove orphaned manual tasks that cannot be completed.
create or replace function public.delivery_delete_unlinked_task(p_task_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid;
  v_task public.delivery_tasks%rowtype;
begin
  select * into v_task from public.delivery_tasks
  where id = p_task_id and restaurant_id = public.current_restaurant_id()
  for update;
  if not found then raise exception 'delivery_task_not_found'; end if;
  v_restaurant_id := public.delivery_assert_actor(v_task.location_id, false);
  if v_task.status <> 'waiting_order' or v_task.linked_open_order_id is not null then
    raise exception 'delivery_task_not_deletable';
  end if;

  delete from public.ephemeral_customer_links
  where restaurant_id = v_restaurant_id and owner_type = 'delivery_task' and owner_id = p_task_id;
  delete from public.delivery_tasks where id = p_task_id and restaurant_id = v_restaurant_id;
  delete from public.ephemeral_customers c
  where c.id = v_task.customer_id and c.restaurant_id = v_restaurant_id
    and not exists (
      select 1 from public.ephemeral_customer_links l
      where l.restaurant_id = c.restaurant_id and l.customer_id = c.id and l.is_active
    )
    and not exists (
      select 1 from public.delivery_tasks t
      where t.restaurant_id = c.restaurant_id and t.customer_id = c.id
    );
end;
$$;
revoke all on function public.delivery_delete_unlinked_task(uuid) from public, anon;
grant execute on function public.delivery_delete_unlinked_task(uuid) to authenticated;
