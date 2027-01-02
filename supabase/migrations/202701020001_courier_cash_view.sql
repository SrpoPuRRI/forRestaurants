-- Couriers share their location's cash session but may read only movements
-- recorded by their own account through the Courier Cash workspace.
create or replace function public.create_courier_cash_transaction(
  p_location_id uuid,
  p_direction text,
  p_payment_method_key text,
  p_amount numeric,
  p_note text default null,
  p_request_id uuid default null
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_uid uuid := auth.uid();
  v_name text;
  v_account_location uuid;
  v_session_id uuid;
  v_tx public.cash_transactions%rowtype;
  v_key text;
begin
  if v_uid is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_role('courier') or not public.current_has_permission('delivery') then
    raise exception 'courier_cash_permission_denied';
  end if;
  if p_request_id is null then raise exception 'cash_request_id_required'; end if;
  if p_direction not in ('in','out') then raise exception 'cash_direction_invalid'; end if;
  if p_payment_method_key not in ('cash','yape','plin') then raise exception 'cash_manual_method_invalid'; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount,2) then raise exception 'cash_amount_invalid'; end if;
  select a.display_name,a.location_id into v_name,v_account_location
  from public.accounts a where a.auth_user_id=v_uid and a.restaurant_id=v_restaurant_id and a.is_active;
  if v_name is null then raise exception 'active_account_required'; end if;
  if v_account_location is distinct from p_location_id then raise exception 'cash_location_forbidden'; end if;
  if not exists(select 1 from public.locations l where l.id=p_location_id and l.restaurant_id=v_restaurant_id and l.is_active) then raise exception 'cash_location_invalid'; end if;
  if not exists(select 1 from public.restaurant_payment_methods pm where pm.restaurant_id=v_restaurant_id and pm.method_key=p_payment_method_key and pm.enabled and pm.manual_enabled) then raise exception 'cash_manual_method_disabled'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_restaurant_id::text||':'||p_request_id::text,0));
  v_key:='courier-manual:'||p_request_id::text;
  select tx.* into v_tx from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.source_key=v_key;
  if found then
    if v_tx.created_by is distinct from v_uid or v_tx.location_id<>p_location_id or v_tx.direction<>p_direction
       or v_tx.amount<>p_amount or v_tx.payment_method_key<>p_payment_method_key
       or v_tx.note is distinct from nullif(btrim(p_note),'') then raise exception 'cash_request_reused_with_different_data'; end if;
    return jsonb_build_object('transaction_id',v_tx.id,'replayed',true);
  end if;
  select cs.id into v_session_id from public.cash_sessions cs
  where cs.restaurant_id=v_restaurant_id and cs.location_id=p_location_id and cs.state='open' for update;
  if v_session_id is null then raise exception 'cash_session_closed'; end if;
  insert into public.cash_transactions(
    restaurant_id,location_id,cash_session_id,created_by,operator_name_snapshot,
    transaction_type,direction,amount,payment_method_key,payment_mode,source,source_key,note,occurred_at,metadata
  ) values (
    v_restaurant_id,p_location_id,v_session_id,v_uid,v_name,
    case when p_direction='in' then 'income' else 'expense' end,p_direction,p_amount,
    p_payment_method_key,'manual','manual',v_key,nullif(btrim(p_note),''),clock_timestamp(),
    jsonb_build_object('request_id',p_request_id,'origin','courier_cash')
  ) returning * into v_tx;
  return jsonb_build_object('transaction_id',v_tx.id,'replayed',false);
end;
$$;

revoke all on function public.create_courier_cash_transaction(uuid,text,text,numeric,text,uuid) from public, anon;
grant execute on function public.create_courier_cash_transaction(uuid,text,text,numeric,text,uuid) to authenticated;

create or replace function public.list_courier_cash_transactions(
  p_location_id uuid,
  p_limit integer default 100
)
returns table(
  id uuid,
  transaction_type text,
  direction text,
  amount numeric,
  payment_method_key text,
  payment_method_label text,
  payment_mode text,
  source text,
  paid_order_id uuid,
  location_id uuid,
  location_name text,
  operator_name_snapshot text,
  occurred_at timestamptz,
  note text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_account_location uuid;
  v_limit integer := greatest(1, least(coalesce(p_limit, 100), 500));
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_role('courier') or not public.current_has_permission('delivery') then
    raise exception 'courier_cash_permission_denied';
  end if;
  select a.location_id into v_account_location
  from public.accounts a
  where a.auth_user_id = auth.uid() and a.restaurant_id = v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if p_location_id is distinct from v_account_location then raise exception 'cash_location_forbidden'; end if;
  if not exists (
    select 1 from public.cash_sessions cs
    where cs.restaurant_id = v_restaurant_id and cs.location_id = p_location_id and cs.state = 'open'
  ) then raise exception 'cash_session_closed'; end if;

  return query
  select tx.id, tx.transaction_type, tx.direction, tx.amount, tx.payment_method_key,
    case tx.payment_method_key
      when 'cash' then 'Efectivo'
      when 'yape' then 'Yape'
      when 'plin' then 'Plin'
      when 'bank_account_1' then coalesce(nullif(r.payment_configuration #>> '{bank_accounts,bank_account_1,name}', ''), 'Cuenta bancaria 1')
      when 'bank_account_2' then coalesce(nullif(r.payment_configuration #>> '{bank_accounts,bank_account_2,name}', ''), 'Cuenta bancaria 2')
      else null
    end,
    tx.payment_mode, tx.source, tx.paid_order_id, tx.location_id, l.name,
    tx.operator_name_snapshot, tx.occurred_at, tx.note
  from public.cash_transactions tx
  join public.locations l on l.id = tx.location_id and l.restaurant_id = tx.restaurant_id
  join public.restaurants r on r.id = tx.restaurant_id
  where tx.restaurant_id = v_restaurant_id
    and tx.location_id = p_location_id
    and tx.created_by = auth.uid()
    and tx.cash_session_id = (
      select cs.id from public.cash_sessions cs
      where cs.restaurant_id = v_restaurant_id and cs.location_id = p_location_id and cs.state = 'open'
      order by cs.opened_at desc limit 1
    )
  order by tx.occurred_at desc, tx.id desc
  limit v_limit;
end;
$$;

revoke all on function public.list_courier_cash_transactions(uuid, integer) from public, anon;
grant execute on function public.list_courier_cash_transactions(uuid, integer) to authenticated;

create or replace function public.get_courier_cash_status(p_location_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_location uuid;
  v_session public.cash_sessions%rowtype;
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_role('courier') or not public.current_has_permission('delivery') then
    raise exception 'courier_cash_permission_denied';
  end if;
  select a.location_id into v_location from public.accounts a
  where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if p_location_id is distinct from v_location then raise exception 'cash_location_forbidden'; end if;
  select cs.* into v_session from public.cash_sessions cs
  where cs.restaurant_id=v_restaurant_id and cs.location_id=v_location and cs.state='open';
  if not found then return jsonb_build_object('is_open',false); end if;
  return jsonb_build_object('id',v_session.id,'is_open',true,'shift_date',v_session.shift_date,
    'shift_number',v_session.shift_number,'opened_by',v_session.operator_name_snapshot,
    'opened_at',v_session.opened_at,'location_name',(select l.name from public.locations l where l.id=v_location));
end;
$$;
revoke all on function public.get_courier_cash_status(uuid) from public, anon;
grant execute on function public.get_courier_cash_status(uuid) to authenticated;

notify pgrst, 'reload schema';
