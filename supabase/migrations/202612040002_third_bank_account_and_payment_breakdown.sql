-- Support a third optional bank account and keep payment reports scoped to
-- methods that are actually enabled for the selected location(s).

alter table public.restaurant_payment_methods
  drop constraint if exists restaurant_payment_methods_method_key_check;
alter table public.restaurant_payment_methods
  add constraint restaurant_payment_methods_method_key_check
    check (method_key in ('cash','yape','plin','bank_account_1','bank_account_2','bank_account_3')) not valid;

alter table public.cash_transactions
  drop constraint if exists cash_transactions_payment_method_key_check;
alter table public.cash_transactions
  add constraint cash_transactions_payment_method_key_check
    check (payment_method_key is null or payment_method_key in ('cash','yape','plin','bank_account_1','bank_account_2','bank_account_3')) not valid;
alter table public.cash_transactions
  validate constraint cash_transactions_payment_method_key_check;

alter table public.restaurants
  alter column payment_configuration set default
  '{"bank_accounts":{},"colors":{"cash":null,"yape":null,"plin":null,"bank_account_1":null,"bank_account_2":null,"bank_account_3":null}}'::jsonb;

update public.restaurants
set payment_configuration = jsonb_set(
  coalesce(payment_configuration, '{}'::jsonb),
  '{colors}',
  coalesce(payment_configuration->'colors', '{}'::jsonb) || '{"bank_account_3":null}'::jsonb,
  true
)
where not (coalesce(payment_configuration #> '{colors}', '{}'::jsonb) ? 'bank_account_3');

insert into public.restaurant_payment_methods
  (restaurant_id,method_key,enabled,manual_enabled,automatic_enabled,updated_at)
select r.id,'bank_account_3',false,false,false,clock_timestamp()
from public.restaurants r
on conflict (restaurant_id,method_key) do nothing;

-- Existing snapshots may contain historical bank_transfer/card values; retain
-- their readability while permitting the new stable bank slot.
create or replace function public.order_payment_arrays_valid(
  p_amounts numeric[], p_methods text[], p_modes text[], p_total numeric
)
returns boolean
language plpgsql immutable set search_path = '' as $$
declare i integer; v_sum numeric(12,2) := 0;
begin
  if coalesce(cardinality(p_amounts),0)<1
     or cardinality(p_amounts)>10
     or cardinality(p_amounts) is distinct from cardinality(p_methods)
     or cardinality(p_amounts) is distinct from cardinality(p_modes) then return false; end if;
  for i in 1..cardinality(p_amounts) loop
    if p_amounts[i] is null or p_methods[i] is null
       or p_methods[i] not in ('cash','yape','plin','bank_account_1','bank_account_2','bank_account_3','bank_transfer','card')
       or p_modes[i] is null or p_modes[i] not in ('manual','automatic') then return false; end if;
    v_sum:=v_sum+p_amounts[i];
  end loop;
  return round(v_sum,2)=round(p_total,2);
end;
$$;

-- Extend the internal legacy writer's allowlist without changing its other
-- validation. New automatic methods still enter the ledger from providers.
do $$
declare v_function record; v_definition text;
  v_old text := '''cash'',''yape'',''plin'',''bank_account_1'',''bank_account_2'',''bank_transfer'',''card''';
begin
  for v_function in
    select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='record_paid_order'
  loop
    v_definition:=pg_get_functiondef(v_function.oid);
    v_definition:=replace(v_definition,v_old,
      '''cash'',''yape'',''plin'',''bank_account_1'',''bank_account_2'',''bank_account_3'',''bank_transfer'',''card''');
    execute v_definition;
  end loop;
end;
$$;

create or replace function public.set_restaurant_payment_method_locations(
  p_method_key text,p_location_ids uuid[]
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid:=public.current_restaurant_id();
  v_ids uuid[]:=coalesce(p_location_ids,'{}'::uuid[]);
  v_enabled boolean;
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if public.current_role_key()<>'admin' then raise exception 'payment_settings_admin_required'; end if;
  if p_method_key not in ('cash','yape','plin','bank_account_1','bank_account_2','bank_account_3') then raise exception 'payment_method_key_invalid'; end if;
  select pm.enabled into v_enabled from public.restaurant_payment_methods pm
  where pm.restaurant_id=v_restaurant_id and pm.method_key=p_method_key;
  if not found then raise exception 'payment_method_not_found'; end if;
  if cardinality(v_ids)<>(select count(distinct x)::integer from unnest(v_ids) x) then raise exception 'payment_location_duplicate'; end if;
  if exists(select 1 from unnest(v_ids) selected(id) where not exists(
    select 1 from public.locations l where l.id=selected.id and l.restaurant_id=v_restaurant_id and l.is_active
  )) then raise exception 'payment_location_invalid'; end if;
  if p_method_key='cash' then
    if exists(select 1 from public.locations l where l.restaurant_id=v_restaurant_id and l.is_active and not(l.id=any(v_ids)))
       or cardinality(v_ids)<>(select count(*)::integer from public.locations l where l.restaurant_id=v_restaurant_id and l.is_active)
    then raise exception 'cash_must_be_available_all_locations'; end if;
  elsif v_enabled and cardinality(v_ids)=0 then raise exception 'payment_method_requires_location';
  end if;
  delete from public.restaurant_payment_method_locations where restaurant_id=v_restaurant_id and method_key=p_method_key;
  insert into public.restaurant_payment_method_locations(restaurant_id,method_key,location_id)
  select v_restaurant_id,p_method_key,x from unnest(v_ids) x on conflict do nothing;
end;
$$;
revoke all on function public.set_restaurant_payment_method_locations(text,uuid[]) from public,anon;
grant execute on function public.set_restaurant_payment_method_locations(text,uuid[]) to authenticated;

create or replace function public.list_cash_transactions(p_location_id uuid default null,p_limit integer default 100)
returns table(
  id uuid,transaction_type text,direction text,amount numeric,payment_method_key text,
  payment_method_label text,payment_mode text,source text,paid_order_id uuid,location_id uuid,
  location_name text,operator_name_snapshot text,occurred_at timestamptz,note text
)
language plpgsql stable security definer set search_path = '' as $$
declare v_restaurant_id uuid:=public.current_restaurant_id(); v_account_location uuid; v_limit integer:=greatest(1,least(coalesce(p_limit,100),500));
begin
  if v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not(public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_transactions_permission_denied'; end if;
  select a.location_id into v_account_location from public.accounts a
  where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' and p_location_id is not null and p_location_id is distinct from v_account_location then raise exception 'location_forbidden'; end if;
  return query
  select tx.id,tx.transaction_type,tx.direction,tx.amount,tx.payment_method_key,
    case tx.payment_method_key
      when 'cash' then 'Efectivo' when 'yape' then 'Yape' when 'plin' then 'Plin'
      when 'bank_account_1' then coalesce(nullif(r.payment_configuration #>> '{bank_accounts,bank_account_1,name}',''),'Cuenta bancaria 1')
      when 'bank_account_2' then coalesce(nullif(r.payment_configuration #>> '{bank_accounts,bank_account_2,name}',''),'Cuenta bancaria 2')
      when 'bank_account_3' then coalesce(nullif(r.payment_configuration #>> '{bank_accounts,bank_account_3,name}',''),'Cuenta bancaria 3')
      else null end,
    tx.payment_mode,tx.source,tx.paid_order_id,tx.location_id,l.name,tx.operator_name_snapshot,tx.occurred_at,tx.note
  from public.cash_transactions tx
  join public.locations l on l.id=tx.location_id and l.restaurant_id=tx.restaurant_id
  join public.restaurants r on r.id=tx.restaurant_id
  where tx.restaurant_id=v_restaurant_id and (
    public.current_role_key()='admin' and (p_location_id is null or tx.location_id=p_location_id)
    or public.current_role_key()<>'admin' and tx.location_id=v_account_location
  )
  order by tx.occurred_at desc,tx.id desc limit v_limit;
end;
$$;
revoke all on function public.list_cash_transactions(uuid,integer) from public,anon;
grant execute on function public.list_cash_transactions(uuid,integer) to authenticated;

create or replace function public.list_unattached_cash_incomes(p_location_id uuid)
returns table(id uuid,amount numeric,payment_method_key text,payment_method_label text,payment_mode text,occurred_at timestamptz,note text,operator_name_snapshot text)
language plpgsql stable security definer set search_path = '' as $$
declare v_restaurant_id uuid:=public.current_restaurant_id(); v_location uuid; v_session uuid;
begin
  if v_restaurant_id is null or auth.uid() is null then raise exception 'authentication_required'; end if;
  if not(public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_permission_denied'; end if;
  select a.location_id into v_location from public.accounts a where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' and p_location_id is distinct from v_location then raise exception 'cash_location_forbidden'; end if;
  select cs.id into v_session from public.cash_sessions cs where cs.restaurant_id=v_restaurant_id and cs.location_id=p_location_id and cs.state='open';
  if v_session is null then raise exception 'cash_session_closed'; end if;
  return query
  select tx.id,tx.amount,tx.payment_method_key,
    case tx.payment_method_key when 'cash' then 'Efectivo' when 'yape' then 'Yape' when 'plin' then 'Plin'
      when 'bank_account_1' then coalesce(nullif(r.payment_configuration#>>'{bank_accounts,bank_account_1,name}',''),'Cuenta bancaria 1')
      when 'bank_account_2' then coalesce(nullif(r.payment_configuration#>>'{bank_accounts,bank_account_2,name}',''),'Cuenta bancaria 2')
      when 'bank_account_3' then coalesce(nullif(r.payment_configuration#>>'{bank_accounts,bank_account_3,name}',''),'Cuenta bancaria 3') else 'Pago' end,
    tx.payment_mode,tx.occurred_at,tx.note,tx.operator_name_snapshot
  from public.cash_transactions tx join public.restaurants r on r.id=tx.restaurant_id
  where tx.restaurant_id=v_restaurant_id and tx.location_id=p_location_id and tx.cash_session_id=v_session
    and tx.direction='in' and tx.paid_order_id is null
  order by tx.occurred_at,tx.id;
end;
$$;
revoke all on function public.list_unattached_cash_incomes(uuid) from public,anon;
grant execute on function public.list_unattached_cash_incomes(uuid) to authenticated;

notify pgrst,'reload schema';
