-- Per-location availability for restaurant payment methods.
-- Cash remains mandatory and available at every active location.

create table if not exists public.restaurant_payment_method_locations (
  restaurant_id uuid not null,
  method_key text not null,
  location_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (restaurant_id, method_key, location_id),
  foreign key (restaurant_id, method_key)
    references public.restaurant_payment_methods(restaurant_id, method_key) on delete cascade,
  foreign key (location_id, restaurant_id)
    references public.locations(id, restaurant_id) on delete cascade
);

create index if not exists restaurant_payment_method_locations_location_idx
  on public.restaurant_payment_method_locations(restaurant_id, location_id, method_key);

alter table public.restaurant_payment_method_locations enable row level security;

drop policy if exists "payment method locations restaurant read" on public.restaurant_payment_method_locations;
create policy "payment method locations restaurant read"
  on public.restaurant_payment_method_locations for select to authenticated
  using (restaurant_id = (select public.current_restaurant_id()));

revoke all on public.restaurant_payment_method_locations from public, anon, authenticated;
grant select on public.restaurant_payment_method_locations to authenticated;

-- Before this migration, configured methods had restaurant-wide scope. Seed all
-- existing method/location pairs so their historical availability and reports
-- are preserved; the global enabled switch still decides whether a method can
-- be used for new activity.
insert into public.restaurant_payment_method_locations(restaurant_id, method_key, location_id)
select pm.restaurant_id, pm.method_key, l.id
from public.restaurant_payment_methods pm
join public.locations l on l.restaurant_id = pm.restaurant_id and l.is_active
on conflict do nothing;

create or replace function public.set_restaurant_payment_method_locations(
  p_method_key text,
  p_location_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_ids uuid[] := coalesce(p_location_ids, '{}'::uuid[]);
  v_enabled boolean;
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if public.current_role_key() <> 'admin' then raise exception 'payment_settings_admin_required'; end if;
  if p_method_key not in ('cash','yape','plin','bank_account_1','bank_account_2') then
    raise exception 'payment_method_key_invalid';
  end if;
  select pm.enabled into v_enabled
  from public.restaurant_payment_methods pm
  where pm.restaurant_id = v_restaurant_id and pm.method_key = p_method_key;
  if not found then raise exception 'payment_method_not_found'; end if;
  if cardinality(v_ids) <> (select count(distinct x)::integer from unnest(v_ids) x) then
    raise exception 'payment_location_duplicate';
  end if;
  if exists (
    select 1 from unnest(v_ids) selected(id)
    where not exists (
      select 1 from public.locations l
      where l.id = selected.id and l.restaurant_id = v_restaurant_id and l.is_active
    )
  ) then raise exception 'payment_location_invalid'; end if;
  if p_method_key = 'cash' then
    if exists (
      select 1 from public.locations l
      where l.restaurant_id = v_restaurant_id and l.is_active
        and not (l.id = any(v_ids))
    ) or cardinality(v_ids) <> (
      select count(*)::integer from public.locations l
      where l.restaurant_id = v_restaurant_id and l.is_active
    ) then raise exception 'cash_must_be_available_all_locations'; end if;
  elsif v_enabled and cardinality(v_ids) = 0 then
    raise exception 'payment_method_requires_location';
  end if;

  delete from public.restaurant_payment_method_locations
  where restaurant_id = v_restaurant_id and method_key = p_method_key;
  insert into public.restaurant_payment_method_locations(restaurant_id, method_key, location_id)
  select v_restaurant_id, p_method_key, x
  from unnest(v_ids) x
  on conflict do nothing;
end;
$$;

revoke all on function public.set_restaurant_payment_method_locations(text, uuid[]) from public, anon;
grant execute on function public.set_restaurant_payment_method_locations(text, uuid[]) to authenticated;

create or replace function public.sync_payment_methods_to_new_location()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_active then
    insert into public.restaurant_payment_method_locations(restaurant_id, method_key, location_id)
    select pm.restaurant_id, pm.method_key, new.id
    from public.restaurant_payment_methods pm
    where pm.restaurant_id = new.restaurant_id and (pm.enabled or pm.method_key = 'cash')
    on conflict do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists sync_payment_methods_to_new_location on public.locations;
create trigger sync_payment_methods_to_new_location
  after insert or update of is_active on public.locations
  for each row execute function public.sync_payment_methods_to_new_location();

create or replace function public.sync_payment_method_to_restaurant_locations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.enabled or new.method_key = 'cash' then
    insert into public.restaurant_payment_method_locations(restaurant_id, method_key, location_id)
    select new.restaurant_id, new.method_key, l.id
    from public.locations l
    where l.restaurant_id = new.restaurant_id and l.is_active
    on conflict do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists sync_payment_method_to_restaurant_locations on public.restaurant_payment_methods;
create trigger sync_payment_method_to_restaurant_locations
  after insert on public.restaurant_payment_methods
  for each row execute function public.sync_payment_method_to_restaurant_locations();

create or replace function public.validate_cash_transaction_method_location()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.payment_mode in ('manual','automatic') and new.payment_method_key is not null then
    if not exists (
      select 1
      from public.restaurant_payment_methods pm
      join public.restaurant_payment_method_locations pml
        on pml.restaurant_id = pm.restaurant_id
       and pml.method_key = pm.method_key
       and pml.location_id = new.location_id
      where pm.restaurant_id = new.restaurant_id
        and pm.method_key = new.payment_method_key
        and pm.enabled
        and case new.payment_mode
          when 'manual' then pm.manual_enabled
          when 'automatic' then pm.automatic_enabled
          else false
        end
    ) then
      if new.payment_mode = 'manual' then
        raise exception 'cash_manual_method_unavailable_at_location';
      else
        raise exception 'cash_automatic_method_unavailable_at_location';
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists cash_transaction_method_location_check on public.cash_transactions;
create trigger cash_transaction_method_location_check
  before insert or update of restaurant_id, location_id, payment_method_key, payment_mode
  on public.cash_transactions
  for each row execute function public.validate_cash_transaction_method_location();

notify pgrst, 'reload schema';
