-- Clear operational workspaces at shift end while preserving every record and status.
alter table public.kitchen_queue_entries
  add column if not exists workspace_cleared_at timestamptz;
alter table public.salon_service_entries
  add column if not exists workspace_cleared_at timestamptz;
alter table public.delivery_tasks
  add column if not exists workspace_cleared_at timestamptz;

create or replace function public.workspace_clear_turn_workspaces()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.state = 'open' and new.state <> 'open' then
    update public.kitchen_queue_entries
    set workspace_cleared_at = coalesce(new.closed_at, clock_timestamp())
    where restaurant_id = new.restaurant_id and location_id = new.location_id
      and workspace_cleared_at is null and queued_at <= coalesce(new.closed_at, clock_timestamp());

    update public.salon_service_entries
    set workspace_cleared_at = coalesce(new.closed_at, clock_timestamp())
    where restaurant_id = new.restaurant_id and location_id = new.location_id
      and workspace_cleared_at is null and queued_at <= coalesce(new.closed_at, clock_timestamp());

    update public.delivery_tasks
    set workspace_cleared_at = coalesce(new.closed_at, clock_timestamp())
    where restaurant_id = new.restaurant_id and location_id = new.location_id
      and workspace_cleared_at is null and created_at <= coalesce(new.closed_at, clock_timestamp());
  end if;
  return new;
end;
$$;

drop trigger if exists cash_session_clear_operational_workspaces on public.cash_sessions;
create trigger cash_session_clear_operational_workspaces
after update of state on public.cash_sessions
for each row execute function public.workspace_clear_turn_workspaces();

revoke all on function public.workspace_clear_turn_workspaces() from public, anon, authenticated;

-- Completed Kitchen rows remain historical records; shift cleanup hides them
-- instead of deleting them on the next KDS visit.
create or replace function public.workspace_prune_completed_queues()
returns integer language plpgsql security definer set search_path = '' as $$
begin
  perform public.workspace_assert_actor('kitchen');
  return 0;
end;
$$;
revoke all on function public.workspace_prune_completed_queues() from public, anon;
grant execute on function public.workspace_prune_completed_queues() to authenticated;

-- Hide old rows that belong to an already closed turn (including old queue rows
-- that predate this marker); keep their original status and event history intact.
update public.kitchen_queue_entries entry
set workspace_cleared_at = coalesce(
  (select max(session.closed_at) from public.cash_sessions session
   where session.restaurant_id = entry.restaurant_id and session.location_id = entry.location_id
     and session.state <> 'open' and session.closed_at >= entry.queued_at),
  clock_timestamp())
where entry.workspace_cleared_at is null
  and not exists(select 1 from public.cash_sessions session
    where session.restaurant_id = entry.restaurant_id and session.location_id = entry.location_id
      and session.state = 'open' and entry.queued_at >= session.opened_at);

update public.salon_service_entries entry
set workspace_cleared_at = coalesce(
  (select max(session.closed_at) from public.cash_sessions session
   where session.restaurant_id = entry.restaurant_id and session.location_id = entry.location_id
     and session.state <> 'open' and session.closed_at >= entry.queued_at),
  clock_timestamp())
where entry.workspace_cleared_at is null
  and not exists(select 1 from public.cash_sessions session
    where session.restaurant_id = entry.restaurant_id and session.location_id = entry.location_id
      and session.state = 'open' and entry.queued_at >= session.opened_at);

update public.delivery_tasks task
set workspace_cleared_at = coalesce(
  (select max(session.closed_at) from public.cash_sessions session
   where session.restaurant_id = task.restaurant_id and session.location_id = task.location_id
     and session.state <> 'open' and session.closed_at >= task.created_at),
  clock_timestamp())
where task.workspace_cleared_at is null
  and not exists(select 1 from public.cash_sessions session
    where session.restaurant_id = task.restaurant_id and session.location_id = task.location_id
      and session.state = 'open' and task.created_at >= session.opened_at);
