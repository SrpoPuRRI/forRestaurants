-- Culqi charges are shared across the locations selected for a bank account.
-- They remain unassigned until one paid order atomically claims the whole charge.

-- Yape automatic confirmation is not implemented by the current bank-account
-- Culqi connector; do not expose a mode the server cannot actually ingest.
update public.restaurant_payment_methods
set automatic_enabled=false,updated_at=clock_timestamp()
where method_key='yape' and automatic_enabled;

alter table public.cash_transactions
  alter column location_id drop not null;

alter table public.cash_transactions
  drop constraint if exists cash_transactions_shared_provider_location_check;
alter table public.cash_transactions
  add constraint cash_transactions_shared_provider_location_check check (
    location_id is not null
    or (
      source = 'provider'
      and transaction_type = 'provider'
      and direction = 'in'
      and payment_mode = 'automatic'
      and cash_session_id is null
      and paid_order_id is null
      and provider_key is not null
      and provider_transaction_id is not null
      and case when jsonb_typeof(metadata->'shared_location_ids') = 'array'
        then jsonb_array_length(metadata->'shared_location_ids') > 0 else false end
    )
  ) not valid;
alter table public.cash_transactions
  validate constraint cash_transactions_shared_provider_location_check;

create index if not exists cash_transactions_pending_provider_idx
  on public.cash_transactions(restaurant_id, occurred_at desc)
  where location_id is null and source = 'provider' and paid_order_id is null;

create or replace function public.assign_shared_provider_transaction_to_order()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_order public.orders%rowtype;
begin
  if old.location_id is not null or new.paid_order_id is null or old.paid_order_id is not null then
    return new;
  end if;

  if old.source <> 'provider' or old.transaction_type <> 'provider'
     or old.payment_mode <> 'automatic' or old.cash_session_id is not null
     or old.direction <> 'in' then
    raise exception 'cash_transaction_unavailable';
  end if;

  select o.* into v_order
  from public.orders o
  where o.id = new.paid_order_id and o.restaurant_id = new.restaurant_id;
  if not found or v_order.location_id is null or v_order.cash_session_id is null then
    raise exception 'cash_transaction_order_context_required';
  end if;
  if not coalesce(old.metadata->'shared_location_ids' ? v_order.location_id::text,false) then
    raise exception 'cash_transaction_unavailable';
  end if;

  new.location_id := v_order.location_id;
  new.cash_session_id := v_order.cash_session_id;
  new.metadata := old.metadata || jsonb_build_object(
    'linked_location_id', v_order.location_id,
    'linked_cash_session_id', v_order.cash_session_id,
    'linked_at', clock_timestamp()
  );
  return new;
end;
$$;
revoke all on function public.assign_shared_provider_transaction_to_order() from public, anon, authenticated;

drop trigger if exists cash_transaction_assign_shared_provider_link on public.cash_transactions;
create trigger cash_transaction_assign_shared_provider_link
  before update of paid_order_id on public.cash_transactions
  for each row execute function public.assign_shared_provider_transaction_to_order();

drop function if exists public.list_cash_transactions(uuid, integer);
create function public.list_cash_transactions(p_location_id uuid default null,p_limit integer default 100)
returns table(
  id uuid,transaction_type text,direction text,amount numeric,payment_method_key text,
  payment_method_label text,payment_mode text,source text,paid_order_id uuid,location_id uuid,
  location_name text,operator_name_snapshot text,occurred_at timestamptz,note text,
  provider_transaction_id text,link_status text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_account_location uuid;
  v_limit integer := greatest(1,least(coalesce(p_limit,100),500));
begin
  if v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not (public.current_has_permission('orders') or public.current_has_permission('payments')) then
    raise exception 'cash_transactions_permission_denied';
  end if;
  select a.location_id into v_account_location
  from public.accounts a
  where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' and p_location_id is not null and p_location_id is distinct from v_account_location then
    raise exception 'location_forbidden';
  end if;

  return query
  select tx.id,tx.transaction_type,tx.direction,tx.amount,tx.payment_method_key,
    case tx.payment_method_key
      when 'cash' then 'Efectivo' when 'yape' then 'Yape' when 'plin' then 'Plin'
      when 'bank_account_1' then coalesce(nullif(r.payment_configuration #>> '{bank_accounts,bank_account_1,name}',''),'Cuenta bancaria 1')
      when 'bank_account_2' then coalesce(nullif(r.payment_configuration #>> '{bank_accounts,bank_account_2,name}',''),'Cuenta bancaria 2')
      when 'bank_account_3' then coalesce(nullif(r.payment_configuration #>> '{bank_accounts,bank_account_3,name}',''),'Cuenta bancaria 3')
      else null end,
    tx.payment_mode,tx.source,tx.paid_order_id,tx.location_id,
    case
      when tx.location_id is null then 'Pendiente de vincular'
      when tx.source='provider' and tx.paid_order_id is not null and p_location_id is not null and tx.location_id<>p_location_id
        then 'Vinculado en ' || coalesce(linked_location.name,'otra sede')
      else coalesce(linked_location.name,'—')
    end,
    tx.operator_name_snapshot,tx.occurred_at,tx.note,tx.provider_transaction_id,
    case when tx.location_id is null then 'pending'
         when tx.paid_order_id is not null then 'linked'
         else 'assigned' end
  from public.cash_transactions tx
  join public.restaurants r on r.id=tx.restaurant_id
  left join public.locations linked_location on linked_location.id=tx.location_id and linked_location.restaurant_id=tx.restaurant_id
  where tx.restaurant_id=v_restaurant_id and (
    (public.current_role_key()='admin' and p_location_id is null)
    or (public.current_role_key()='admin' and p_location_id is not null and (
      tx.location_id=p_location_id or tx.metadata->'shared_location_ids' ? p_location_id::text
    ))
    or (public.current_role_key()<>'admin' and (
      tx.location_id=v_account_location or tx.metadata->'shared_location_ids' ? v_account_location::text
    ))
  )
  order by tx.occurred_at desc,tx.id desc limit v_limit;
end;
$$;
revoke all on function public.list_cash_transactions(uuid,integer) from public,anon;
grant execute on function public.list_cash_transactions(uuid,integer) to authenticated;

drop function if exists public.list_unattached_cash_incomes(uuid);
create function public.list_unattached_cash_incomes(p_location_id uuid)
returns table(
  id uuid,amount numeric,payment_method_key text,payment_method_label text,payment_mode text,
  occurred_at timestamptz,note text,operator_name_snapshot text,provider_transaction_id text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_location uuid;
  v_session uuid;
begin
  if v_restaurant_id is null or auth.uid() is null then raise exception 'authentication_required'; end if;
  if not (public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_permission_denied'; end if;
  select a.location_id into v_location from public.accounts a
  where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' and p_location_id is distinct from v_location then raise exception 'cash_location_forbidden'; end if;
  select cs.id into v_session from public.cash_sessions cs
  where cs.restaurant_id=v_restaurant_id and cs.location_id=p_location_id and cs.state='open';
  if v_session is null then raise exception 'cash_session_closed'; end if;

  return query
  select tx.id,tx.amount,tx.payment_method_key,
    case tx.payment_method_key
      when 'cash' then 'Efectivo' when 'yape' then 'Yape' when 'plin' then 'Plin'
      when 'bank_account_1' then coalesce(nullif(r.payment_configuration#>>'{bank_accounts,bank_account_1,name}',''),'Cuenta bancaria 1')
      when 'bank_account_2' then coalesce(nullif(r.payment_configuration#>>'{bank_accounts,bank_account_2,name}',''),'Cuenta bancaria 2')
      when 'bank_account_3' then coalesce(nullif(r.payment_configuration#>>'{bank_accounts,bank_account_3,name}',''),'Cuenta bancaria 3')
      else 'Pago' end,
    tx.payment_mode,tx.occurred_at,tx.note,tx.operator_name_snapshot,tx.provider_transaction_id
  from public.cash_transactions tx
  join public.restaurants r on r.id=tx.restaurant_id
  where tx.restaurant_id=v_restaurant_id and tx.direction='in' and tx.paid_order_id is null and (
    (tx.location_id=p_location_id and tx.cash_session_id=v_session)
    or (tx.location_id is null and tx.source='provider' and tx.payment_mode='automatic'
        and tx.metadata->'shared_location_ids' ? p_location_id::text)
  )
  order by tx.occurred_at,tx.id;
end;
$$;
revoke all on function public.list_unattached_cash_incomes(uuid) from public,anon;
grant execute on function public.list_unattached_cash_incomes(uuid) to authenticated;

-- An unassigned shared provider row is checked against every configured active
-- location; once it has a location, retain the normal per-location validation.
create or replace function public.validate_cash_transaction_method_location()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.payment_mode in ('manual','automatic') and new.payment_method_key is not null then
    if new.location_id is null then
      if new.source <> 'provider' or new.transaction_type <> 'provider' or new.direction <> 'in'
         or new.payment_mode <> 'automatic' or new.cash_session_id is not null or new.paid_order_id is not null
         or jsonb_typeof(new.metadata->'shared_location_ids') is distinct from 'array' then
        raise exception 'cash_automatic_method_unavailable_at_location';
      end if;
      if not exists (
        select 1 from public.restaurant_payment_methods pm
        where pm.restaurant_id=new.restaurant_id and pm.method_key=new.payment_method_key
          and pm.enabled and pm.automatic_enabled
      ) then raise exception 'cash_automatic_method_unavailable_at_location'; end if;
      if exists (
        select 1 from jsonb_array_elements_text(new.metadata->'shared_location_ids') selected(location_id)
        where selected.location_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          or not exists (
          select 1 from public.locations l
          join public.restaurant_payment_method_locations pml
            on pml.restaurant_id=l.restaurant_id and pml.location_id=l.id and pml.method_key=new.payment_method_key
          where l.restaurant_id=new.restaurant_id and l.id=selected.location_id::uuid and l.is_active
        )
      ) then raise exception 'cash_automatic_method_unavailable_at_location'; end if;
    elsif not exists (
      select 1 from public.restaurant_payment_methods pm
      join public.restaurant_payment_method_locations pml
        on pml.restaurant_id=pm.restaurant_id and pml.method_key=pm.method_key and pml.location_id=new.location_id
      where pm.restaurant_id=new.restaurant_id and pm.method_key=new.payment_method_key and pm.enabled
        and case new.payment_mode when 'manual' then pm.manual_enabled when 'automatic' then pm.automatic_enabled else false end
    ) then
      if new.payment_mode='manual' then raise exception 'cash_manual_method_unavailable_at_location';
      else raise exception 'cash_automatic_method_unavailable_at_location'; end if;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.validate_cash_transaction_method_location() from public,anon,authenticated;

comment on column public.cash_transactions.location_id is
  'Null only for an unlinked provider income explicitly shared with the locations recorded in metadata.shared_location_ids. Linking to a paid order assigns its location and cash session atomically.';

notify pgrst,'reload schema';
