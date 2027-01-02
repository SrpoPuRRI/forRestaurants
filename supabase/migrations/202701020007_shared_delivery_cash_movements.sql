begin;

-- A cashier can explicitly hand an unlinked manual income to one courier in
-- the same open location session. The share never grants access to the rest of
-- the main cash ledger.
create table public.delivery_cash_income_shares (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  cash_session_id uuid not null references public.cash_sessions(id) on delete cascade,
  cash_transaction_id uuid not null references public.cash_transactions(id) on delete cascade,
  courier_auth_user_id uuid not null references public.accounts(auth_user_id) on delete cascade,
  shared_by uuid not null references public.accounts(auth_user_id) on delete restrict,
  shared_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  constraint delivery_cash_income_share_transaction_unique unique (cash_transaction_id, shared_at),
  constraint delivery_cash_income_share_distinct_users check (courier_auth_user_id <> shared_by)
);
create unique index delivery_cash_income_share_one_active_idx
  on public.delivery_cash_income_shares(cash_transaction_id)
  where revoked_at is null;
create index delivery_cash_income_share_courier_idx
  on public.delivery_cash_income_shares(restaurant_id, courier_auth_user_id, cash_session_id)
  where revoked_at is null;
alter table public.delivery_cash_income_shares enable row level security;
revoke all on public.delivery_cash_income_shares from public, anon, authenticated;
grant all on public.delivery_cash_income_shares to service_role;

-- This table exists only to pass a narrowly scoped permission through the
-- established payment RPCs while pay_delivery_task_order_manual is executing.
create table public.delivery_cash_payment_scopes (
  transaction_id bigint not null,
  auth_user_id uuid not null,
  restaurant_id uuid not null,
  task_id uuid not null,
  open_order_id uuid not null,
  location_id uuid not null,
  allowed_transaction_ids uuid[] not null default '{}',
  primary key (transaction_id, auth_user_id)
);
alter table public.delivery_cash_payment_scopes enable row level security;
revoke all on public.delivery_cash_payment_scopes from public, anon, authenticated;
grant all on public.delivery_cash_payment_scopes to service_role;

create or replace function public.guard_shared_delivery_cash_income_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.paid_order_id is null and new.paid_order_id is not null
    and exists(select 1 from public.delivery_cash_income_shares share_row
      where share_row.cash_transaction_id=old.id and share_row.revoked_at is null)
    and not exists(select 1 from public.delivery_cash_payment_scopes scope
      where scope.transaction_id=txid_current() and scope.auth_user_id=auth.uid()
        and scope.restaurant_id=old.restaurant_id and scope.open_order_id=new.paid_order_id
        and scope.location_id=old.location_id and old.id=any(scope.allowed_transaction_ids)) then
    raise exception 'cash_income_reserved_for_delivery';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_shared_delivery_cash_income_payment() from public,anon,authenticated;
drop trigger if exists guard_shared_delivery_cash_income_payment on public.cash_transactions;
create trigger guard_shared_delivery_cash_income_payment
  before update of paid_order_id on public.cash_transactions
  for each row execute function public.guard_shared_delivery_cash_income_payment();

create or replace function public.current_has_permission(p_permission_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select
    (
      p_permission_key='statistics'
      and exists (
        select 1
        from public.accounts account_row
        join public.restaurants restaurant on restaurant.id=account_row.restaurant_id
        join public.roles assigned on assigned.id=any(account_row.role_ids)
        where account_row.auth_user_id=(select auth.uid())
          and account_row.is_active
          and restaurant.status='active'
          and assigned.id=any(restaurant.available_role_ids)
      )
    )
    or exists (
      select 1
      from public.accounts account_row
      join public.restaurants restaurant on restaurant.id=account_row.restaurant_id
      join public.roles assigned on assigned.id=any(account_row.role_ids)
      where account_row.auth_user_id=(select auth.uid())
        and account_row.is_active
        and restaurant.status='active'
        and assigned.id=any(restaurant.available_role_ids)
        and (
          assigned.key='admin'
          or (public.current_has_active_shift() and (
            (assigned.key='employee' and (
              exists (
                select 1 from public.roles enabled
                where enabled.id=any(restaurant.available_role_ids)
                  and enabled.key not in ('admin','employee')
                  and coalesce((enabled.permissions->>p_permission_key)::boolean,false)
              )
              or (p_permission_key in ('orders','payments') and not exists (
                select 1 from unnest(coalesce(restaurant.needs,'{}'::text[])) as need(key)
                where need.key<>'printing_systems'
              ))
            ))
            or (assigned.key not in ('admin','employee')
              and coalesce((assigned.permissions->>p_permission_key)::boolean,false))
          ))
        )
    )
    or (
      p_permission_key='payments'
      and exists (
        select 1
        from public.delivery_cash_payment_scopes scope
        where scope.transaction_id=txid_current()
          and scope.auth_user_id=(select auth.uid())
          and scope.restaurant_id=(select public.current_restaurant_id())
      )
    );
$$;
revoke all on function public.current_has_permission(text) from public,anon;
grant execute on function public.current_has_permission(text) to authenticated,service_role;

create or replace function public.list_cash_location_couriers(p_location_id uuid)
returns table(auth_user_id uuid, display_name text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_actor_location uuid;
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_permission('payments') then raise exception 'cash_share_permission_denied'; end if;
  select account_row.location_id into v_actor_location
  from public.accounts account_row
  where account_row.auth_user_id=auth.uid() and account_row.restaurant_id=v_restaurant_id and account_row.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' and p_location_id is distinct from v_actor_location then raise exception 'cash_location_forbidden'; end if;
  if not exists(select 1 from public.cash_sessions session_row
    where session_row.restaurant_id=v_restaurant_id and session_row.location_id=p_location_id and session_row.state='open') then
    raise exception 'cash_session_closed';
  end if;

  return query
  select account_row.auth_user_id, account_row.display_name
  from public.accounts account_row
  join public.restaurants restaurant on restaurant.id=account_row.restaurant_id
  where account_row.restaurant_id=v_restaurant_id and account_row.location_id=p_location_id and account_row.is_active
    and exists (
      select 1 from public.roles assigned
      where assigned.id=any(account_row.role_ids) and assigned.key='courier'
        and assigned.id=any(restaurant.available_role_ids)
        and coalesce((assigned.permissions->>'delivery')::boolean,false)
    )
    and exists (
      select 1 from public.attendance_shift_occurrences occurrence
      where occurrence.auth_user_id=account_row.auth_user_id and occurrence.restaurant_id=v_restaurant_id
        and occurrence.location_id=p_location_id and occurrence.status in ('pending','working')
        and occurrence.cancelled_at is null and occurrence.checked_out_at is null
        and (not occurrence.entry_required or occurrence.checked_in_at is not null)
        and occurrence.scheduled_start<=now() and occurrence.planned_end>now()
    )
  order by account_row.display_name, account_row.auth_user_id;
end;
$$;
revoke all on function public.list_cash_location_couriers(uuid) from public,anon;
grant execute on function public.list_cash_location_couriers(uuid) to authenticated;

create or replace function public.share_cash_income_movements(
  p_location_id uuid,
  p_courier_auth_user_id uuid,
  p_transaction_ids uuid[]
)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_actor_location uuid;
  v_session_id uuid;
  v_count integer;
  v_distinct integer;
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_permission('payments') then raise exception 'cash_share_permission_denied'; end if;
  if p_courier_auth_user_id is null then raise exception 'cash_share_courier_required'; end if;
  if coalesce(cardinality(p_transaction_ids),0)=0 or cardinality(p_transaction_ids)>50 then raise exception 'cash_share_selection_invalid'; end if;
  select count(distinct selected.id) into v_distinct from unnest(p_transaction_ids) selected(id);
  if v_distinct<>cardinality(p_transaction_ids) then raise exception 'cash_share_duplicate_selection'; end if;
  select account_row.location_id into v_actor_location from public.accounts account_row
    where account_row.auth_user_id=auth.uid() and account_row.restaurant_id=v_restaurant_id and account_row.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' and p_location_id is distinct from v_actor_location then raise exception 'cash_location_forbidden'; end if;
  select session_row.id into v_session_id from public.cash_sessions session_row
    where session_row.restaurant_id=v_restaurant_id and session_row.location_id=p_location_id and session_row.state='open'
    for update;
  if v_session_id is null then raise exception 'cash_session_closed'; end if;
  if not exists (
    select 1 from public.accounts courier
    join public.restaurants restaurant on restaurant.id=courier.restaurant_id
    join public.roles assigned on assigned.id=any(courier.role_ids)
    where courier.auth_user_id=p_courier_auth_user_id and courier.restaurant_id=v_restaurant_id
      and courier.location_id=p_location_id and courier.is_active
      and assigned.key='courier' and assigned.id=any(restaurant.available_role_ids)
      and coalesce((assigned.permissions->>'delivery')::boolean,false)
      and exists(select 1 from public.attendance_shift_occurrences occurrence
        where occurrence.auth_user_id=courier.auth_user_id and occurrence.restaurant_id=v_restaurant_id
          and occurrence.location_id=p_location_id and occurrence.status in ('pending','working')
          and occurrence.cancelled_at is null and occurrence.checked_out_at is null
          and (not occurrence.entry_required or occurrence.checked_in_at is not null)
          and occurrence.scheduled_start<=now() and occurrence.planned_end>now())
  ) then raise exception 'cash_share_courier_unavailable'; end if;

  perform 1 from public.cash_transactions tx
  where tx.restaurant_id=v_restaurant_id and tx.id=any(p_transaction_ids)
  order by tx.id for update;
  select count(*) into v_count from public.cash_transactions tx
  where tx.restaurant_id=v_restaurant_id and tx.id=any(p_transaction_ids)
    and tx.location_id=p_location_id and tx.cash_session_id=v_session_id
    and tx.direction='in' and tx.transaction_type='income' and tx.payment_mode='manual' and tx.source='manual'
    and tx.paid_order_id is null and coalesce(tx.metadata->>'origin','')<>'courier_cash'
    and not exists(select 1 from public.delivery_cash_income_shares share_row
      where share_row.cash_transaction_id=tx.id and share_row.revoked_at is null);
  if v_count<>cardinality(p_transaction_ids) then raise exception 'cash_share_transaction_unavailable'; end if;

  insert into public.delivery_cash_income_shares(
    restaurant_id,location_id,cash_session_id,cash_transaction_id,courier_auth_user_id,shared_by
  )
  select v_restaurant_id,p_location_id,v_session_id,tx.id,p_courier_auth_user_id,auth.uid()
  from public.cash_transactions tx
  where tx.restaurant_id=v_restaurant_id and tx.id=any(p_transaction_ids);
  return v_count;
end;
$$;
revoke all on function public.share_cash_income_movements(uuid,uuid,uuid[]) from public,anon;
grant execute on function public.share_cash_income_movements(uuid,uuid,uuid[]) to authenticated;

create or replace function public.revoke_cash_income_share(p_transaction_id uuid,p_location_id uuid)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_actor_location uuid;
  v_session_id uuid;
  v_share public.delivery_cash_income_shares%rowtype;
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_permission('payments') then raise exception 'cash_share_permission_denied'; end if;
  select account_row.location_id into v_actor_location from public.accounts account_row
    where account_row.auth_user_id=auth.uid() and account_row.restaurant_id=v_restaurant_id and account_row.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' and p_location_id is distinct from v_actor_location then raise exception 'cash_location_forbidden'; end if;
  select session_row.id into v_session_id from public.cash_sessions session_row
    where session_row.restaurant_id=v_restaurant_id and session_row.location_id=p_location_id and session_row.state='open'
    for update;
  if v_session_id is null then raise exception 'cash_session_closed'; end if;
  select share_row.* into v_share from public.delivery_cash_income_shares share_row
  where share_row.restaurant_id=v_restaurant_id and share_row.cash_transaction_id=p_transaction_id
    and share_row.location_id=p_location_id and share_row.cash_session_id=v_session_id and share_row.revoked_at is null
  for update;
  if not found then return false; end if;
  if public.current_role_key()<>'admin' and v_share.shared_by<>auth.uid() then raise exception 'cash_share_forbidden'; end if;
  if exists(select 1 from public.cash_transactions tx where tx.id=p_transaction_id and tx.restaurant_id=v_restaurant_id and tx.paid_order_id is not null) then
    raise exception 'cash_share_already_used';
  end if;
  update public.delivery_cash_income_shares set revoked_at=clock_timestamp() where id=v_share.id;
  return true;
end;
$$;
revoke all on function public.revoke_cash_income_share(uuid,uuid) from public,anon;
grant execute on function public.revoke_cash_income_share(uuid,uuid) to authenticated;

drop function public.list_cash_transactions_for_date(uuid,date,integer);
create function public.list_cash_transactions_for_date(
  p_location_id uuid,
  p_activity_date date,
  p_limit integer default 500
)
returns table(id uuid,transaction_type text,direction text,amount numeric,payment_method_key text,
  payment_method_label text,payment_mode text,source text,paid_order_id uuid,location_id uuid,
  location_name text,operator_name_snapshot text,occurred_at timestamptz,note text,
  provider_transaction_id text,link_status text,cash_session_id uuid,share_eligible boolean,
  shared_courier_id uuid,shared_courier_name text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid:=public.current_restaurant_id();
  v_account_location uuid;
  v_limit integer:=greatest(1,least(coalesce(p_limit,500),2000));
  v_from timestamptz;
  v_until timestamptz;
begin
  if v_restaurant_id is null or auth.uid() is null then raise exception 'authentication_required'; end if;
  if not(public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_transactions_permission_denied'; end if;
  if p_activity_date is null then raise exception 'cash_activity_date_required'; end if;
  select account_row.location_id into v_account_location from public.accounts account_row
    where account_row.auth_user_id=auth.uid() and account_row.restaurant_id=v_restaurant_id and account_row.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' and p_location_id is distinct from v_account_location then raise exception 'location_forbidden'; end if;
  if p_location_id is not null and not exists(select 1 from public.locations location_row where location_row.id=p_location_id and location_row.restaurant_id=v_restaurant_id and location_row.is_active) then raise exception 'cash_location_invalid'; end if;
  v_from := (p_activity_date::timestamp at time zone 'America/Lima');
  v_until := ((p_activity_date+1)::timestamp at time zone 'America/Lima');
  return query
  select tx.id,tx.transaction_type,tx.direction,tx.amount,tx.payment_method_key,
    coalesce(tx.payment_method_label_snapshot,public.payment_method_label(tx.restaurant_id,tx.payment_method_key)),
    tx.payment_mode,tx.source,tx.paid_order_id,tx.location_id,
    case when tx.location_id is null then 'Pendiente de vincular'
      when tx.source='provider' and tx.paid_order_id is not null and p_location_id is not null and tx.location_id<>p_location_id
        then 'Vinculado en '||coalesce(location_row.name,'otra sede') else coalesce(location_row.name,'—') end,
    tx.operator_name_snapshot,tx.occurred_at,tx.note,tx.provider_transaction_id,
    case when tx.location_id is null then 'pending' when tx.paid_order_id is not null then 'linked' else 'assigned' end,
    tx.cash_session_id,
    (tx.location_id=p_location_id and tx.cash_session_id=session_row.id and tx.direction='in'
      and tx.transaction_type='income' and tx.payment_mode='manual' and tx.source='manual'
      and tx.paid_order_id is null and coalesce(tx.metadata->>'origin','')<>'courier_cash'
      and share_row.id is null),
    share_row.courier_auth_user_id, courier.display_name
  from public.cash_transactions tx
  left join public.locations location_row on location_row.id=tx.location_id and location_row.restaurant_id=tx.restaurant_id
  left join public.cash_sessions session_row on session_row.id=tx.cash_session_id and session_row.restaurant_id=tx.restaurant_id and session_row.state='open'
  left join public.delivery_cash_income_shares share_row on share_row.cash_transaction_id=tx.id and share_row.revoked_at is null
  left join public.accounts courier on courier.auth_user_id=share_row.courier_auth_user_id and courier.restaurant_id=share_row.restaurant_id
  where tx.restaurant_id=v_restaurant_id and tx.occurred_at>=v_from and tx.occurred_at<v_until
    and not(tx.source='provider' and tx.provider_key='culqi' and tx.location_id is null)
    and ((public.current_role_key()='admin' and (p_location_id is null or tx.location_id=p_location_id or tx.metadata->'shared_location_ids'?p_location_id::text))
      or (public.current_role_key()<>'admin' and (tx.location_id=v_account_location or tx.metadata->'shared_location_ids'?v_account_location::text)))
  order by tx.occurred_at desc,tx.id desc limit v_limit;
end;
$$;
revoke all on function public.list_cash_transactions_for_date(uuid,date,integer) from public,anon;
grant execute on function public.list_cash_transactions_for_date(uuid,date,integer) to authenticated;

drop function public.list_courier_cash_transactions(uuid,integer);
create function public.list_courier_cash_transactions(p_location_id uuid,p_limit integer default 100)
returns table(
  id uuid,transaction_type text,direction text,amount numeric,payment_method_key text,payment_method_label text,
  payment_mode text,source text,paid_order_id uuid,location_id uuid,location_name text,
  operator_name_snapshot text,occurred_at timestamptz,note text,shared_by_cashier boolean,shared_by_name text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_account_location uuid;
  v_limit integer := greatest(1,least(coalesce(p_limit,100),500));
  v_session_id uuid;
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_role('courier') or not public.current_has_permission('delivery') then raise exception 'courier_cash_permission_denied'; end if;
  if not public.current_has_active_shift() then raise exception 'workspace_permission_denied'; end if;
  select account_row.location_id into v_account_location from public.accounts account_row
    where account_row.auth_user_id=auth.uid() and account_row.restaurant_id=v_restaurant_id and account_row.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if p_location_id is distinct from v_account_location then raise exception 'cash_location_forbidden'; end if;
  select session_row.id into v_session_id from public.cash_sessions session_row
    where session_row.restaurant_id=v_restaurant_id and session_row.location_id=p_location_id and session_row.state='open';
  if v_session_id is null then raise exception 'cash_session_closed'; end if;

  return query
  select tx.id,tx.transaction_type,tx.direction,tx.amount,tx.payment_method_key,
    coalesce(tx.payment_method_label_snapshot,public.payment_method_label(tx.restaurant_id,tx.payment_method_key)),
    tx.payment_mode,tx.source,tx.paid_order_id,tx.location_id,location_row.name,
    tx.operator_name_snapshot,tx.occurred_at,tx.note,
    (share_row.id is not null),share_row_shared_by.display_name
  from public.cash_transactions tx
  join public.locations location_row on location_row.id=tx.location_id and location_row.restaurant_id=tx.restaurant_id
  left join public.delivery_cash_income_shares share_row on share_row.cash_transaction_id=tx.id
    and share_row.courier_auth_user_id=auth.uid() and share_row.cash_session_id=v_session_id and share_row.revoked_at is null
  left join public.accounts share_row_shared_by on share_row_shared_by.auth_user_id=share_row.shared_by and share_row_shared_by.restaurant_id=share_row.restaurant_id
  where tx.restaurant_id=v_restaurant_id and tx.location_id=p_location_id and tx.cash_session_id=v_session_id
    and (tx.created_by=auth.uid() or share_row.id is not null)
  order by tx.occurred_at desc,tx.id desc limit v_limit;
end;
$$;
revoke all on function public.list_courier_cash_transactions(uuid,integer) from public,anon;
grant execute on function public.list_courier_cash_transactions(uuid,integer) to authenticated;

create or replace function public.list_delivery_payment_incomes(p_task_id uuid,p_location_id uuid)
returns table(id uuid,amount numeric,payment_method_key text,payment_method_label text,payment_mode text,
  occurred_at timestamptz,note text,operator_name_snapshot text,provider_transaction_id text,
  shared_by_cashier boolean,shared_by_name text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_account_location uuid;
  v_session_id uuid;
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_role('courier') or not public.current_has_permission('delivery') or not public.current_has_active_shift() then
    raise exception 'courier_cash_permission_denied';
  end if;
  select account_row.location_id into v_account_location from public.accounts account_row
    where account_row.auth_user_id=auth.uid() and account_row.restaurant_id=v_restaurant_id and account_row.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if p_location_id is distinct from v_account_location then raise exception 'cash_location_forbidden'; end if;
  if not exists(select 1 from public.delivery_tasks task
    join public.open_orders open_order on open_order.id=task.linked_open_order_id and open_order.restaurant_id=task.restaurant_id
    where task.id=p_task_id and task.restaurant_id=v_restaurant_id and task.location_id=p_location_id
      and task.status in ('ready_for_delivery','in_delivery') and open_order.status='open') then
    raise exception 'delivery_payment_task_unavailable';
  end if;
  select session_row.id into v_session_id from public.cash_sessions session_row
    where session_row.restaurant_id=v_restaurant_id and session_row.location_id=p_location_id and session_row.state='open';
  if v_session_id is null then raise exception 'cash_session_closed'; end if;

  return query
  select tx.id,tx.amount,tx.payment_method_key,
    coalesce(tx.payment_method_label_snapshot,public.payment_method_label(tx.restaurant_id,tx.payment_method_key)),
    tx.payment_mode,tx.occurred_at,tx.note,tx.operator_name_snapshot,tx.provider_transaction_id,
    (share_row.id is not null),share_by.display_name
  from public.cash_transactions tx
  left join public.delivery_cash_income_shares share_row on share_row.cash_transaction_id=tx.id
    and share_row.courier_auth_user_id=auth.uid() and share_row.cash_session_id=v_session_id and share_row.revoked_at is null
  left join public.accounts share_by on share_by.auth_user_id=share_row.shared_by and share_by.restaurant_id=share_row.restaurant_id
  where tx.restaurant_id=v_restaurant_id and tx.location_id=p_location_id and tx.cash_session_id=v_session_id
    and tx.direction='in' and tx.transaction_type='income' and tx.payment_mode='manual' and tx.source='manual'
    and tx.paid_order_id is null and (tx.created_by=auth.uid() or share_row.id is not null)
  order by tx.occurred_at,tx.id;
end;
$$;
revoke all on function public.list_delivery_payment_incomes(uuid,uuid) from public,anon;
grant execute on function public.list_delivery_payment_incomes(uuid,uuid) to authenticated;

create or replace function public.pay_delivery_task_order_manual(
  p_task_id uuid,p_order_id uuid,p_expected_revision integer,p_existing_transaction_ids uuid[],
  p_manual_allocations jsonb,p_request_id uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_account_location uuid;
  v_task public.delivery_tasks%rowtype;
  v_open public.open_orders%rowtype;
  v_session_id uuid;
  v_count integer;
  v_result jsonb;
  v_tx public.cash_transactions%rowtype;
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_role('courier') or not public.current_has_permission('delivery') or not public.current_has_active_shift() then
    raise exception 'courier_cash_permission_denied';
  end if;
  if p_request_id is null then raise exception 'payment_request_id_required'; end if;
  select account_row.location_id into v_account_location from public.accounts account_row
    where account_row.auth_user_id=auth.uid() and account_row.restaurant_id=v_restaurant_id and account_row.is_active;
  if not found then raise exception 'active_account_required'; end if;
  select task.* into v_task from public.delivery_tasks task
    where task.id=p_task_id and task.restaurant_id=v_restaurant_id and task.location_id=v_account_location
    for update;
  if not found or v_task.linked_open_order_id is distinct from p_order_id then raise exception 'delivery_payment_task_unavailable'; end if;
  select open_order.* into v_open from public.open_orders open_order
    where open_order.id=p_order_id and open_order.restaurant_id=v_restaurant_id and open_order.location_id=v_account_location
    for update;
  if not found then raise exception 'delivery_payment_order_unavailable'; end if;
  if v_open.status='open' and v_task.status not in ('ready_for_delivery','in_delivery') then raise exception 'delivery_payment_task_unavailable'; end if;
  if v_open.status='paid' and v_task.status not in ('ready_for_delivery','in_delivery','completed') then raise exception 'delivery_payment_task_unavailable'; end if;
  select session_row.id into v_session_id from public.cash_sessions session_row
    where session_row.restaurant_id=v_restaurant_id and session_row.location_id=v_account_location and session_row.state='open'
    for update;
  if v_session_id is null then raise exception 'cash_session_closed'; end if;
  if coalesce(cardinality(p_existing_transaction_ids),0)>10 then raise exception 'cash_order_transaction_limit'; end if;
  select count(distinct selected.id) into v_count from unnest(coalesce(p_existing_transaction_ids,'{}'::uuid[])) selected(id);
  if v_count<>coalesce(cardinality(p_existing_transaction_ids),0) then raise exception 'cash_transaction_duplicate_selection'; end if;
  for v_tx in
    select tx.* from public.cash_transactions tx
    where tx.restaurant_id=v_restaurant_id and tx.id=any(coalesce(p_existing_transaction_ids,'{}'::uuid[]))
    order by tx.id for update
  loop
    if v_tx.location_id is distinct from v_account_location or v_tx.cash_session_id is distinct from v_session_id
      or v_tx.direction<>'in' or v_tx.transaction_type<>'income' or v_tx.payment_mode<>'manual' or v_tx.source<>'manual'
      or (v_tx.paid_order_id is not null and not (v_open.status='paid' and v_tx.paid_order_id=v_open.paid_order_id))
      or (v_tx.created_by is distinct from auth.uid() and not exists(
        select 1 from public.delivery_cash_income_shares share_row where share_row.cash_transaction_id=v_tx.id
          and share_row.courier_auth_user_id=auth.uid() and share_row.cash_session_id=v_session_id and share_row.revoked_at is null
      )) then raise exception 'cash_transaction_unavailable';
    end if;
  end loop;

  insert into public.delivery_cash_payment_scopes(
    transaction_id,auth_user_id,restaurant_id,task_id,open_order_id,location_id,allowed_transaction_ids
  ) values(txid_current(),auth.uid(),v_restaurant_id,p_task_id,p_order_id,v_account_location,coalesce(p_existing_transaction_ids,'{}'::uuid[]));
  v_result:=public.pay_open_order_manual(
    p_order_id,p_expected_revision,p_existing_transaction_ids,p_manual_allocations,p_request_id
  );
  delete from public.delivery_cash_payment_scopes
  where transaction_id=txid_current() and auth_user_id=auth.uid();
  return v_result;
end;
$$;
revoke all on function public.pay_delivery_task_order_manual(uuid,uuid,integer,uuid[],jsonb,uuid) from public,anon;
grant execute on function public.pay_delivery_task_order_manual(uuid,uuid,integer,uuid[],jsonb,uuid) to authenticated;

create or replace function public.return_shared_cash_income_to_main(p_transaction_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_location_id uuid;
  v_session_id uuid;
  v_share public.delivery_cash_income_shares%rowtype;
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_role('courier') or not public.current_has_permission('delivery') or not public.current_has_active_shift() then
    raise exception 'courier_cash_permission_denied';
  end if;
  select account_row.location_id into v_location_id from public.accounts account_row
    where account_row.auth_user_id=auth.uid() and account_row.restaurant_id=v_restaurant_id and account_row.is_active;
  if not found then raise exception 'active_account_required'; end if;
  select session_row.id into v_session_id from public.cash_sessions session_row
    where session_row.restaurant_id=v_restaurant_id and session_row.location_id=v_location_id and session_row.state='open'
    for update;
  if v_session_id is null then raise exception 'cash_session_closed'; end if;
  select share_row.* into v_share from public.delivery_cash_income_shares share_row
    where share_row.restaurant_id=v_restaurant_id and share_row.cash_transaction_id=p_transaction_id
      and share_row.location_id=v_location_id and share_row.cash_session_id=v_session_id
      and share_row.courier_auth_user_id=auth.uid() and share_row.revoked_at is null
    for update;
  if not found then raise exception 'cash_income_not_shared_with_courier'; end if;
  if exists(select 1 from public.cash_transactions tx
    where tx.id=p_transaction_id and tx.restaurant_id=v_restaurant_id and tx.paid_order_id is not null) then
    raise exception 'cash_share_already_used';
  end if;
  update public.delivery_cash_income_shares set revoked_at=clock_timestamp() where id=v_share.id;
  return true;
end;
$$;
revoke all on function public.return_shared_cash_income_to_main(uuid) from public,anon;
grant execute on function public.return_shared_cash_income_to_main(uuid) to authenticated;

-- The ordinary Flujo de pedidos selector must not see income reserved for a courier.
create or replace function public.list_unattached_cash_incomes(p_location_id uuid)
returns table(id uuid,amount numeric,payment_method_key text,payment_method_label text,payment_mode text,
  occurred_at timestamptz,note text,operator_name_snapshot text,provider_transaction_id text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid:=public.current_restaurant_id();
  v_location uuid;
  v_session uuid;
begin
  if v_restaurant_id is null or auth.uid() is null then raise exception 'authentication_required'; end if;
  if not(public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_permission_denied'; end if;
  select account_row.location_id into v_location from public.accounts account_row
    where account_row.auth_user_id=auth.uid() and account_row.restaurant_id=v_restaurant_id and account_row.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' and p_location_id is distinct from v_location then raise exception 'cash_location_forbidden'; end if;
  select session_row.id into v_session from public.cash_sessions session_row
    where session_row.restaurant_id=v_restaurant_id and session_row.location_id=p_location_id and session_row.state='open';
  if v_session is null then raise exception 'cash_session_closed'; end if;
  return query
  select tx.id,tx.amount,tx.payment_method_key,
    coalesce(tx.payment_method_label_snapshot,public.payment_method_label(tx.restaurant_id,tx.payment_method_key)),
    tx.payment_mode,tx.occurred_at,tx.note,tx.operator_name_snapshot,tx.provider_transaction_id
  from public.cash_transactions tx
  where tx.restaurant_id=v_restaurant_id and tx.direction='in' and tx.paid_order_id is null
    and not(tx.source='provider' and tx.provider_key='culqi' and tx.location_id is null)
    and ((tx.location_id=p_location_id and tx.cash_session_id=v_session)
      or (tx.location_id is null and tx.source='provider' and tx.payment_mode='automatic'
        and tx.metadata->'shared_location_ids'?p_location_id::text))
    and not exists(select 1 from public.delivery_cash_income_shares share_row
      where share_row.cash_transaction_id=tx.id and share_row.revoked_at is null)
  order by tx.occurred_at,tx.id;
end;
$$;
revoke all on function public.list_unattached_cash_incomes(uuid) from public,anon;
grant execute on function public.list_unattached_cash_incomes(uuid) to authenticated;

notify pgrst,'reload schema';
commit;
