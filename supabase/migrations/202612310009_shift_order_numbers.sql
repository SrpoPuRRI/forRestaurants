-- Give each order a human-facing number scoped to its cash shift.
alter table public.cash_sessions
  add column if not exists next_workspace_order_number integer not null default 1;

create table if not exists public.workspace_shift_order_numbers (
  cash_session_id uuid not null references public.cash_sessions(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  order_number integer not null check (order_number > 0),
  open_order_id uuid,
  paid_order_id uuid,
  created_at timestamptz not null default now(),
  primary key (cash_session_id, order_number),
  unique (cash_session_id, open_order_id),
  unique (cash_session_id, paid_order_id)
);

alter table public.kitchen_queue_entries add column if not exists shift_order_number integer;
alter table public.salon_service_entries add column if not exists shift_order_number integer;

create or replace function public.workspace_assign_shift_order_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  session_id uuid;
  open_id uuid;
  number_value integer;
begin
  if new.source_order_kind = 'paid' then
    select o.cash_session_id into session_id
      from public.orders o
      where o.id = new.source_order_id and o.restaurant_id = new.restaurant_id;
    select oo.id into open_id from public.open_orders oo
      where oo.paid_order_id = new.source_order_id and oo.restaurant_id = new.restaurant_id
      order by oo.updated_at desc limit 1;
  else
    open_id := new.source_order_id;
    select cs.id into session_id
      from public.cash_sessions cs
      join public.open_orders oo on oo.restaurant_id = cs.restaurant_id and oo.location_id = cs.location_id
      where oo.id = new.source_order_id and cs.restaurant_id = new.restaurant_id
        and oo.created_at >= cs.opened_at and (cs.closed_at is null or oo.created_at <= cs.closed_at)
      order by cs.opened_at desc limit 1;
  end if;

  if session_id is null then
    new.shift_order_number := null;
    return new;
  end if;

  select mapping.order_number into number_value
    from public.workspace_shift_order_numbers mapping
    where mapping.cash_session_id = session_id
      and ((open_id is not null and mapping.open_order_id = open_id)
        or mapping.paid_order_id = new.source_order_id)
    limit 1;

  if number_value is null then
    update public.cash_sessions cs
      set next_workspace_order_number = cs.next_workspace_order_number + 1
      where cs.id = session_id
      returning next_workspace_order_number - 1 into number_value;
    insert into public.workspace_shift_order_numbers(cash_session_id, restaurant_id, order_number, open_order_id, paid_order_id)
      values (session_id, new.restaurant_id, number_value, open_id,
        case when new.source_order_kind = 'paid' then new.source_order_id else null end)
      on conflict do nothing;
    select mapping.order_number into number_value
      from public.workspace_shift_order_numbers mapping
      where mapping.cash_session_id = session_id
        and ((open_id is not null and mapping.open_order_id = open_id)
          or mapping.paid_order_id = new.source_order_id)
      limit 1;
  elsif new.source_order_kind = 'paid' then
    update public.workspace_shift_order_numbers
      set paid_order_id = new.source_order_id
      where cash_session_id = session_id and order_number = number_value and paid_order_id is null;
  end if;

  new.shift_order_number := number_value;
  return new;
end;
$function$;

drop trigger if exists kitchen_queue_assign_shift_order_number on public.kitchen_queue_entries;
create trigger kitchen_queue_assign_shift_order_number
before insert on public.kitchen_queue_entries
for each row execute function public.workspace_assign_shift_order_number();
drop trigger if exists kitchen_queue_update_shift_order_number on public.kitchen_queue_entries;
create trigger kitchen_queue_update_shift_order_number
before update of source_order_id, source_order_kind on public.kitchen_queue_entries
for each row execute function public.workspace_assign_shift_order_number();

drop trigger if exists salon_service_assign_shift_order_number on public.salon_service_entries;
create trigger salon_service_assign_shift_order_number
before insert on public.salon_service_entries
for each row execute function public.workspace_assign_shift_order_number();
drop trigger if exists salon_service_update_shift_order_number on public.salon_service_entries;
create trigger salon_service_update_shift_order_number
before update of source_order_id, source_order_kind on public.salon_service_entries
for each row execute function public.workspace_assign_shift_order_number();

revoke all on public.workspace_shift_order_numbers from public, anon, authenticated;
revoke all on function public.workspace_assign_shift_order_number() from public, anon, authenticated;

-- Backfill active kitchen and salon entries without changing their queue state.
update public.kitchen_queue_entries set source_order_id = source_order_id
where status = 'queued' and shift_order_number is null;
update public.salon_service_entries set source_order_id = source_order_id
where status = 'ready' and shift_order_number is null;
