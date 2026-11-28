-- Replace generic bank transfer/card switches with two configurable bank slots.
-- Historical payment snapshots retain their slot identity after this migration.

alter table public.restaurants
  add column if not exists payment_configuration jsonb not null
  default '{"bank_accounts":{},"colors":{"cash":null,"yape":null,"plin":null,"bank_account_1":null,"bank_account_2":null}}'::jsonb;

update public.restaurants
set payment_configuration = jsonb_build_object(
  'bank_accounts', coalesce(payment_configuration->'bank_accounts', '{}'::jsonb),
  'colors', jsonb_build_object(
    'cash', null,
    'yape', payment_configuration->'colors'->'yape',
    'plin', payment_configuration->'colors'->'plin',
    'bank_account_1', payment_configuration->'colors'->'bank_account_1',
    'bank_account_2', payment_configuration->'colors'->'bank_account_2'
  )
)
where payment_configuration is null
   or jsonb_typeof(payment_configuration) <> 'object'
   or not (payment_configuration ? 'bank_accounts')
   or not (payment_configuration ? 'colors')
   or not ((payment_configuration->'colors') ? 'cash')
   or not ((payment_configuration->'colors') ? 'yape')
   or not ((payment_configuration->'colors') ? 'plin')
   or not ((payment_configuration->'colors') ? 'bank_account_1')
   or not ((payment_configuration->'colors') ? 'bank_account_2');

-- Preserve an existing configured payment method as the corresponding bank slot.
update public.restaurants r
set payment_configuration = jsonb_set(
  r.payment_configuration,
  '{bank_accounts,bank_account_1}',
  coalesce(nullif(r.payment_configuration->'bank_accounts'->'bank_account_1', 'null'::jsonb), '{"name":"Cuenta bancaria 1"}'::jsonb),
  true
)
where exists (
  select 1 from public.restaurant_payment_methods pm
  where pm.restaurant_id = r.id and pm.method_key = 'bank_transfer'
    and (pm.enabled or pm.manual_enabled or pm.automatic_enabled)
);

update public.restaurants r
set payment_configuration = jsonb_set(
  r.payment_configuration,
  '{bank_accounts,bank_account_2}',
  coalesce(nullif(r.payment_configuration->'bank_accounts'->'bank_account_2', 'null'::jsonb), '{"name":"Cuenta bancaria 2"}'::jsonb),
  true
)
where exists (
  select 1 from public.restaurant_payment_methods pm
  where pm.restaurant_id = r.id and pm.method_key = 'card'
    and (pm.enabled or pm.manual_enabled or pm.automatic_enabled)
);

-- Remove the old checks before moving the two legacy keys.
alter table public.restaurant_payment_methods
  drop constraint if exists restaurant_payment_methods_method_key_check;

do $$
declare v_constraint record;
begin
  for v_constraint in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.restaurant_payment_methods'::regclass
      and c.contype = 'c'
  loop
    execute format('alter table public.restaurant_payment_methods drop constraint %I', v_constraint.conname);
  end loop;
end $$;

insert into public.restaurant_payment_methods
  (restaurant_id, method_key, enabled, manual_enabled, automatic_enabled, updated_at)
select restaurant_id,
       case method_key when 'bank_transfer' then 'bank_account_1' else 'bank_account_2' end,
       enabled, manual_enabled, false, updated_at
from public.restaurant_payment_methods
where method_key in ('bank_transfer','card')
on conflict (restaurant_id, method_key) do update
set enabled = restaurant_payment_methods.enabled or excluded.enabled,
    manual_enabled = restaurant_payment_methods.manual_enabled or excluded.manual_enabled,
    automatic_enabled = restaurant_payment_methods.automatic_enabled or excluded.automatic_enabled,
    updated_at = greatest(restaurant_payment_methods.updated_at, excluded.updated_at);

delete from public.restaurant_payment_methods where method_key in ('bank_transfer','card');

do $$
declare v_unmapped text;
begin
  select string_agg(distinct method_key, ', ' order by method_key)
    into v_unmapped
  from public.restaurant_payment_methods
  where method_key not in ('cash','yape','plin','bank_account_1','bank_account_2');
  if v_unmapped is not null then
    raise notice 'Payment method rows outside the new allowlist remain: %', v_unmapped;
  end if;
end $$;

-- Do not rescan unrelated historical rows while installing the new allowlist.
-- NOT VALID still enforces the check on every new or updated row; it only skips
-- validating rows that already existed when this migration began.
alter table public.restaurant_payment_methods
  add constraint restaurant_payment_methods_method_key_check
    check (method_key in ('cash','yape','plin','bank_account_1','bank_account_2')) not valid,
  add constraint restaurant_payment_methods_enabled_modes_check
    check ((not manual_enabled or enabled) and (not automatic_enabled or enabled)),
  add constraint restaurant_payment_methods_cash_manual_only_check
    check (method_key <> 'cash' or not automatic_enabled);

-- Translate historical method keys to their stable bank slots. The amounts and
-- order of the parallel arrays remain untouched.
update public.orders o
set payment_method_keys = (
  select array_agg(case p.method_key
    when 'bank_transfer' then 'bank_account_1'
    when 'card' then 'bank_account_2'
    else p.method_key end order by p.ordinality)
  from unnest(o.payment_method_keys) with ordinality as p(method_key, ordinality)
)
where o.payment_method_keys && array['bank_transfer','card']::text[];

update public.order_items i
set payment_method_keys = (
  select array_agg(case p.method_key
    when 'bank_transfer' then 'bank_account_1'
    when 'card' then 'bank_account_2'
    else p.method_key end order by p.ordinality)
  from unnest(i.payment_method_keys) with ordinality as p(method_key, ordinality)
)
where i.payment_method_keys && array['bank_transfer','card']::text[];

create or replace function public.order_payment_arrays_valid(
  p_amounts numeric[],
  p_methods text[],
  p_modes text[],
  p_total numeric
)
returns boolean
language plpgsql immutable set search_path = '' as $$
declare i integer; v_sum numeric(12,2) := 0;
begin
  if coalesce(cardinality(p_amounts), 0) < 1
     or cardinality(p_amounts) > 10
     or cardinality(p_amounts) is distinct from cardinality(p_methods)
     or cardinality(p_amounts) is distinct from cardinality(p_modes) then
    return false;
  end if;
  for i in 1..cardinality(p_amounts) loop
    if p_amounts[i] is null
       or p_methods[i] is null
       or p_methods[i] not in ('cash','yape','plin','bank_account_1','bank_account_2','bank_transfer','card')
       or p_modes[i] is null
       or p_modes[i] not in ('manual','automatic') then
      return false;
    end if;
    v_sum := v_sum + p_amounts[i];
  end loop;
  return round(v_sum, 2) = round(p_total, 2);
end;
$$;

-- Extend the existing server-side method allowlist without replacing the rest
-- of the order validation and transaction logic.
do $$
declare v_function record; v_definition text; v_old text := '''cash'',''yape'',''plin'',''bank_transfer'',''card''';
begin
  for v_function in
    select p.oid
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'record_paid_order'
  loop
    v_definition := pg_get_functiondef(v_function.oid);
    v_definition := replace(v_definition, v_old,
      '''cash'',''yape'',''plin'',''bank_account_1'',''bank_account_2'',''bank_transfer'',''card''');
    execute v_definition;
  end loop;
end $$;

grant select, insert, update, delete on public.restaurant_payment_methods to authenticated;
