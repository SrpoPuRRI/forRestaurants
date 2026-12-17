-- Culqi POS charges remain unassigned while the terminal identifier is under
-- observation. Keep them out of Caja until a verified routing rule assigns a
-- location; the Culqi integration settings read these existing ledger rows.
create or replace function public.list_cash_transactions(p_location_id uuid default null,p_limit integer default 100)
returns table(id uuid,transaction_type text,direction text,amount numeric,payment_method_key text,
  payment_method_label text,payment_mode text,source text,paid_order_id uuid,location_id uuid,
  location_name text,operator_name_snapshot text,occurred_at timestamptz,note text,
  provider_transaction_id text,link_status text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid:=public.current_restaurant_id();
  v_account_location uuid;
  v_limit integer:=greatest(1,least(coalesce(p_limit,100),500));
begin
  if v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not(public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_transactions_permission_denied'; end if;
  select a.location_id into v_account_location from public.accounts a
   where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' and p_location_id is not null and p_location_id is distinct from v_account_location then raise exception 'location_forbidden'; end if;
  return query
  select tx.id,tx.transaction_type,tx.direction,tx.amount,tx.payment_method_key,
    coalesce(tx.payment_method_label_snapshot,public.payment_method_label(tx.restaurant_id,tx.payment_method_key)),
    tx.payment_mode,tx.source,tx.paid_order_id,tx.location_id,
    case when tx.location_id is null then 'Pendiente de vincular'
      when tx.source='provider' and tx.paid_order_id is not null and p_location_id is not null and tx.location_id<>p_location_id
        then 'Vinculado en '||coalesce(l.name,'otra sede') else coalesce(l.name,'—') end,
    tx.operator_name_snapshot,tx.occurred_at,tx.note,tx.provider_transaction_id,
    case when tx.location_id is null then 'pending' when tx.paid_order_id is not null then 'linked' else 'assigned' end
  from public.cash_transactions tx
  left join public.locations l on l.id=tx.location_id and l.restaurant_id=tx.restaurant_id
  where tx.restaurant_id=v_restaurant_id
    -- During the real POS validation, unassigned Culqi charges are visible only
    -- in integration settings and must not enter Caja or paid-order selection.
    and not(tx.source='provider' and tx.provider_key='culqi' and tx.location_id is null)
    and (
      (public.current_role_key()='admin' and p_location_id is null)
      or (public.current_role_key()='admin' and p_location_id is not null and
        (tx.location_id=p_location_id or tx.metadata->'shared_location_ids'?p_location_id::text))
      or (public.current_role_key()<>'admin' and
        (tx.location_id=v_account_location or tx.metadata->'shared_location_ids'?v_account_location::text))
    )
  order by tx.occurred_at desc,tx.id desc limit v_limit;
end;
$$;
revoke all on function public.list_cash_transactions(uuid,integer) from public,anon;
grant execute on function public.list_cash_transactions(uuid,integer) to authenticated;

-- Keep these unassigned test movements out of the paid-order registration
-- selector as well as the Caja ledger view.
create or replace function public.list_unattached_cash_incomes(p_location_id uuid)
returns table(id uuid,amount numeric,payment_method_key text,payment_method_label text,payment_mode text,
  occurred_at timestamptz,note text,operator_name_snapshot text,provider_transaction_id text)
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
  return query select tx.id,tx.amount,tx.payment_method_key,
    coalesce(tx.payment_method_label_snapshot,public.payment_method_label(tx.restaurant_id,tx.payment_method_key)),
    tx.payment_mode,tx.occurred_at,tx.note,tx.operator_name_snapshot,tx.provider_transaction_id
  from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.direction='in'
    and tx.paid_order_id is null
    and not(tx.source='provider' and tx.provider_key='culqi' and tx.location_id is null)
    and ((tx.location_id=p_location_id and tx.cash_session_id=v_session)
      or (tx.location_id is null and tx.source='provider' and tx.payment_mode='automatic'
        and tx.metadata->'shared_location_ids'?p_location_id::text))
  order by tx.occurred_at,tx.id;
end;
$$;
revoke all on function public.list_unattached_cash_incomes(uuid) from public,anon;
grant execute on function public.list_unattached_cash_incomes(uuid) to authenticated;
