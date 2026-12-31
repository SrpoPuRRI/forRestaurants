-- Explicitly move a ready delivery into the courier's active delivery lane.
alter table public.delivery_task_events
  drop constraint if exists delivery_task_events_event_key_check;
alter table public.delivery_task_events
  add constraint delivery_task_events_event_key_check
  check (event_key in ('task_created','order_linked','order_unlinked','ready_marked','ready_automatically','task_started','task_completed','task_cancelled'));

create or replace function public.delivery_start_task(p_task_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_restaurant_id uuid; v_location_id uuid; v_task public.delivery_tasks%rowtype;
begin
  select location_id into v_location_id from public.delivery_tasks
    where id=p_task_id and restaurant_id=public.current_restaurant_id();
  if not found then raise exception 'delivery_task_not_found'; end if;
  v_restaurant_id := public.delivery_assert_actor(v_location_id,false);
  select * into v_task from public.delivery_tasks
    where id=p_task_id and restaurant_id=v_restaurant_id for update;
  if v_task.status <> 'ready_for_delivery' then raise exception 'delivery_task_not_ready_to_start'; end if;
  update public.delivery_tasks set status='in_delivery',updated_at=clock_timestamp()
    where id=p_task_id and restaurant_id=v_restaurant_id;
  insert into public.delivery_task_events(restaurant_id,task_id,event_key,actor_id,details)
    values(v_restaurant_id,p_task_id,'task_started',auth.uid(),'{}'::jsonb);
end;
$$;

revoke all on function public.delivery_start_task(uuid) from public,anon;
grant execute on function public.delivery_start_task(uuid) to authenticated;
