-- Complete Caja's manual transaction flow and link order payments atomically.
-- Idempotency is enforced by client request UUIDs and per-order special lines.

alter table public.orders
  add column if not exists payment_request_id uuid,
  add column if not exists payment_request_fingerprint text;

create unique index if not exists orders_payment_request_id_idx
  on public.orders(restaurant_id, payment_request_id)
  where payment_request_id is not null;

update public.restaurant_payment_methods
set manual_enabled=false, automatic_enabled=false, updated_at=clock_timestamp()
where method_key in ('bank_account_1','bank_account_2');
update public.restaurant_payment_methods
set automatic_enabled=false, updated_at=clock_timestamp()
where method_key='plin';

create unique index if not exists cash_transactions_one_order_line_idx
  on public.cash_transactions(restaurant_id, paid_order_id, (metadata->>'order_item_id'))
  where paid_order_id is not null and metadata ? 'order_item_id';

-- The order item itself is the idempotency identity for special income/expense
-- transactions. Ordinary product allocations remain replaceable by the actual
-- Caja entries selected by the cashier.
create or replace function public.cash_transactions_from_paid_order(p_order_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.cash_transactions(
    restaurant_id,location_id,paid_order_id,cash_session_id,created_by,operator_name_snapshot,
    transaction_type,direction,amount,payment_method_key,payment_mode,source,source_key,
    occurred_at,metadata
  )
  select o.restaurant_id,o.location_id,o.id,o.cash_session_id,o.created_by,o.operator_name_snapshot,
    case when i.line_kind='income' then 'income' else 'expense' end,
    case when i.line_kind='expense' then 'out' else 'in' end,
    abs(i.line_total)::numeric(12,2),method.method_key,method.payment_mode,'order_payment',
    'paid-order:'||o.id::text||':special:'||i.id::text,
    o.paid_at,jsonb_build_object('line_kind',i.line_kind,'order_item_id',i.id,'concept',i.concept)
  from public.orders o
  join public.order_items i on i.order_id=o.id and i.restaurant_id=o.restaurant_id
  cross join lateral unnest(i.payment_amounts,i.payment_method_keys,i.payment_modes)
    as method(amount,method_key,payment_mode)
  where o.id=p_order_id and i.line_kind in ('income','expense')
    and method.amount<>0
  on conflict do nothing;
end;
$$;
revoke all on function public.cash_transactions_from_paid_order(uuid) from public,anon,authenticated;

create or replace function public.create_manual_cash_transaction(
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
  v_restaurant_id uuid:=public.current_restaurant_id();
  v_uid uuid:=auth.uid();
  v_name text;
  v_account_location uuid;
  v_session_id uuid;
  v_tx public.cash_transactions%rowtype;
  v_key text;
begin
  if v_uid is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not (public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_permission_denied'; end if;
  if p_request_id is null then raise exception 'cash_request_id_required'; end if;
  if p_direction not in ('in','out') then raise exception 'cash_direction_invalid'; end if;
  if p_payment_method_key not in ('cash','yape','plin') then raise exception 'cash_manual_method_invalid'; end if;
  if p_amount is null or p_amount<=0 or p_amount<>round(p_amount,2) then raise exception 'cash_amount_invalid'; end if;
  select a.display_name,a.location_id into v_name,v_account_location
  from public.accounts a where a.auth_user_id=v_uid and a.restaurant_id=v_restaurant_id and a.is_active;
  if v_name is null then raise exception 'active_account_required'; end if;
  if not exists(select 1 from public.locations l where l.id=p_location_id and l.restaurant_id=v_restaurant_id and l.is_active) then raise exception 'cash_location_invalid'; end if;
  if public.current_role_key()<>'admin' and v_account_location is distinct from p_location_id then raise exception 'cash_location_forbidden'; end if;
  if not exists(select 1 from public.restaurant_payment_methods pm where pm.restaurant_id=v_restaurant_id and pm.method_key=p_payment_method_key and pm.enabled and pm.manual_enabled) then raise exception 'cash_manual_method_disabled'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_restaurant_id::text||':'||p_request_id::text,0));
  v_key:='manual:'||p_request_id::text;
  select tx.* into v_tx from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.source_key=v_key;
  if found then
    if v_tx.location_id<>p_location_id or v_tx.direction<>p_direction or v_tx.amount<>p_amount
       or v_tx.payment_method_key<>p_payment_method_key or v_tx.note is distinct from nullif(btrim(p_note),'') then
      raise exception 'cash_request_reused_with_different_data';
    end if;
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
    jsonb_build_object('request_id',p_request_id)
  ) returning * into v_tx;
  return jsonb_build_object('transaction_id',v_tx.id,'replayed',false);
end;
$$;

create or replace function public.list_unattached_cash_incomes(p_location_id uuid)
returns table(id uuid,amount numeric,payment_method_key text,payment_method_label text,payment_mode text,occurred_at timestamptz,note text,operator_name_snapshot text)
language plpgsql stable security definer set search_path = '' as $$
declare v_restaurant_id uuid:=public.current_restaurant_id(); v_location uuid; v_session uuid;
begin
  if v_restaurant_id is null or auth.uid() is null then raise exception 'authentication_required'; end if;
  if not (public.current_has_permission('orders') or public.current_has_permission('payments')) then raise exception 'cash_permission_denied'; end if;
  select a.location_id into v_location from public.accounts a where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' and p_location_id is distinct from v_location then raise exception 'cash_location_forbidden'; end if;
  select cs.id into v_session from public.cash_sessions cs where cs.restaurant_id=v_restaurant_id and cs.location_id=p_location_id and cs.state='open';
  if v_session is null then raise exception 'cash_session_closed'; end if;
  return query
  select tx.id,tx.amount,tx.payment_method_key,
    case tx.payment_method_key when 'cash' then 'Efectivo' when 'yape' then 'Yape' when 'plin' then 'Plin'
      when 'bank_account_1' then coalesce(nullif(r.payment_configuration#>>'{bank_accounts,bank_account_1,name}',''),'Cuenta bancaria 1')
      when 'bank_account_2' then coalesce(nullif(r.payment_configuration#>>'{bank_accounts,bank_account_2,name}',''),'Cuenta bancaria 2') else 'Pago' end,
    tx.payment_mode,tx.occurred_at,tx.note,tx.operator_name_snapshot
  from public.cash_transactions tx join public.restaurants r on r.id=tx.restaurant_id
  where tx.restaurant_id=v_restaurant_id and tx.location_id=p_location_id and tx.cash_session_id=v_session
    and tx.direction='in' and tx.paid_order_id is null
  order by tx.occurred_at,tx.id;
end;
$$;

create or replace function public.record_paid_order_manual(
  p_location_id uuid,p_note text,p_items jsonb,p_existing_transaction_ids uuid[],
  p_manual_allocations jsonb,p_request_id uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant_id uuid:=public.current_restaurant_id();
  v_default_method text:='cash';
  v_session uuid;
  v_base jsonb;
  v_order_id uuid;
  v_order public.orders%rowtype;
  v_fingerprint text;
  v_existing_sum numeric(12,2):=0;
  v_manual_sum numeric(12,2):=0;
  v_product_total numeric(12,2):=0;
  v_count integer:=0;
  v_manual jsonb;
  v_method text;
  v_amount numeric(12,2);
  v_refs integer;
  v_linked integer;
  v_signed_total numeric(12,2);
  v_amounts numeric(12,2)[];
  v_methods text[];
  v_modes text[];
begin
  if v_restaurant_id is null or auth.uid() is null then raise exception 'authentication_required'; end if;
  if p_request_id is null then raise exception 'payment_request_id_required'; end if;
  if not public.current_has_permission('payments') then raise exception 'payment_permission_denied'; end if;
  v_fingerprint:=md5(jsonb_build_array(p_location_id,p_note,p_items,coalesce(p_existing_transaction_ids,'{}'::uuid[]),p_manual_allocations)::text);
  perform pg_advisory_xact_lock(hashtextextended(v_restaurant_id::text||':'||p_request_id::text,0));
  select o.* into v_order from public.orders o where o.restaurant_id=v_restaurant_id and o.payment_request_id=p_request_id;
  if found then
    if v_order.payment_request_fingerprint is distinct from v_fingerprint then raise exception 'payment_request_conflict'; end if;
    if v_order.location_id is distinct from p_location_id then raise exception 'payment_request_conflict'; end if;
    if public.current_role_key()<>'admin' and not exists(select 1 from public.accounts a where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.location_id=p_location_id and a.is_active) then raise exception 'cash_location_forbidden'; end if;
    return jsonb_build_object('order_id',v_order.id,'total',v_order.total,'status',v_order.status,'replayed',true);
  end if;
  select cs.id into v_session from public.cash_sessions cs where cs.restaurant_id=v_restaurant_id and cs.location_id=p_location_id and cs.state='open' for update;
  if v_session is null then raise exception 'cash_session_closed'; end if;
  if coalesce(cardinality(p_existing_transaction_ids),0)>10 then raise exception 'cash_order_transaction_limit'; end if;
  if coalesce(cardinality(p_existing_transaction_ids),0)<>coalesce((select count(distinct x)::integer from unnest(p_existing_transaction_ids) x),0) then raise exception 'cash_transaction_duplicate_selection'; end if;
  if exists(
    select 1 from unnest(coalesce(p_existing_transaction_ids,'{}'::uuid[])) selected(id)
    left join public.cash_transactions tx on tx.id=selected.id and tx.restaurant_id=v_restaurant_id
    where tx.id is null or tx.location_id<>p_location_id or tx.cash_session_id<>v_session or tx.direction<>'in' or tx.paid_order_id is not null
  ) then raise exception 'cash_transaction_unavailable'; end if;
  perform 1 from public.cash_transactions tx
  where tx.id=any(coalesce(p_existing_transaction_ids,'{}'::uuid[])) and tx.restaurant_id=v_restaurant_id
  order by tx.id for update;
  select coalesce(sum(tx.amount),0)::numeric(12,2) into v_existing_sum
  from public.cash_transactions tx where tx.id=any(coalesce(p_existing_transaction_ids,'{}'::uuid[])) and tx.restaurant_id=v_restaurant_id;
  if p_manual_allocations is null or jsonb_typeof(p_manual_allocations) is distinct from 'array' then raise exception 'cash_manual_allocations_invalid'; end if;
  if jsonb_array_length(p_manual_allocations)>10 then raise exception 'cash_order_transaction_limit'; end if;
  for v_manual in select value from jsonb_array_elements(p_manual_allocations) loop
    v_method:=lower(coalesce(v_manual->>'method_key',''));
    v_amount:=(v_manual->>'amount')::numeric(12,2);
    if v_method not in ('cash','yape','plin') or v_amount is null or v_amount<=0 or v_amount<>round(v_amount,2) then raise exception 'cash_manual_allocation_invalid'; end if;
    if not exists(select 1 from public.restaurant_payment_methods pm where pm.restaurant_id=v_restaurant_id and pm.method_key=v_method and pm.enabled and pm.manual_enabled) then raise exception 'cash_manual_method_disabled'; end if;
    v_manual_sum:=v_manual_sum+v_amount;
    v_count:=v_count+1;
  end loop;
  if v_count+coalesce(cardinality(p_existing_transaction_ids),0)>10 then raise exception 'cash_order_transaction_limit'; end if;
  -- Item kinds and amounts are revalidated by record_paid_order; calculate the
  -- authoritative product total after creation instead of trusting the client.
  -- The legacy order writer requires a method while creating the order. Its
  -- generated product snapshot is replaced below from the final ledger. Always
  -- use mandatory cash here; selected provider/automatic entries are not a
  -- configuration method and must never be passed as this temporary value.
  v_default_method:='cash';
  v_base:=public.record_paid_order(p_location_id,p_note,p_items,true,v_default_method,0);
  v_order_id:=(v_base->>'order_id')::uuid;
  update public.orders set payment_request_id=p_request_id,payment_request_fingerprint=v_fingerprint where id=v_order_id and restaurant_id=v_restaurant_id returning * into v_order;
  select coalesce(sum(i.line_total) filter(where i.line_kind='product'),0)::numeric(12,2)
    into v_product_total from public.order_items i where i.order_id=v_order_id and i.restaurant_id=v_restaurant_id;
  if round(v_existing_sum+v_manual_sum,2)<>round(v_product_total,2) then raise exception 'cash_payment_total_mismatch'; end if;
  delete from public.cash_transactions tx
  where tx.restaurant_id=v_restaurant_id and tx.paid_order_id=v_order_id and tx.transaction_type='order_payment'
    and not (tx.metadata ? 'order_item_id');
  update public.cash_transactions tx set paid_order_id=v_order_id
  where tx.restaurant_id=v_restaurant_id and tx.id=any(coalesce(p_existing_transaction_ids,'{}'::uuid[]))
    and tx.paid_order_id is null and tx.direction='in';
  get diagnostics v_linked=row_count;
  if v_linked<>coalesce(cardinality(p_existing_transaction_ids),0) then raise exception 'cash_transaction_unavailable'; end if;
  if (select count(*) from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.paid_order_id=v_order_id and tx.metadata ? 'order_item_id') + coalesce(cardinality(p_existing_transaction_ids),0)+v_count>10 then raise exception 'cash_order_transaction_limit'; end if;
  for v_manual in select value from jsonb_array_elements(p_manual_allocations) loop
    v_method:=lower(v_manual->>'method_key'); v_amount:=(v_manual->>'amount')::numeric(12,2);
    insert into public.cash_transactions(
      restaurant_id,location_id,paid_order_id,cash_session_id,created_by,operator_name_snapshot,
      transaction_type,direction,amount,payment_method_key,payment_mode,source,source_key,occurred_at,metadata
    ) values (
      v_restaurant_id,p_location_id,v_order_id,v_session,auth.uid(),v_order.operator_name_snapshot,
      'order_payment','in',v_amount,v_method,'manual','order_payment',
      'paid-order:'||v_order_id::text||':manual:'||gen_random_uuid()::text,v_order.paid_at,
      jsonb_build_object('payment_request_id',p_request_id)
    );
  end loop;
  select count(*)::integer,coalesce(sum(case when tx.direction='out' then -tx.amount else tx.amount end),0)::numeric(12,2)
    into v_refs,v_signed_total from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.paid_order_id=v_order_id;
  if v_refs>10 then raise exception 'cash_order_transaction_limit'; end if;
  if round(v_signed_total,2)<>round(v_order.total,2) then raise exception 'cash_order_transaction_total_mismatch'; end if;
  select array_agg(t.net_amount order by t.payment_method_key,t.payment_mode),
         array_agg(t.payment_method_key order by t.payment_method_key,t.payment_mode),
         array_agg(t.payment_mode order by t.payment_method_key,t.payment_mode)
    into v_amounts,v_methods,v_modes
  from (
    select tx.payment_method_key,tx.payment_mode,
      sum(case when tx.direction='out' then -tx.amount else tx.amount end)::numeric(12,2) net_amount
    from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.paid_order_id=v_order_id
    group by tx.payment_method_key,tx.payment_mode
    having sum(case when tx.direction='out' then -tx.amount else tx.amount end)<>0
  ) t;
  if coalesce(cardinality(v_amounts),0)=0 and v_order.total=0 then
    v_amounts:=array[0::numeric(12,2)]; v_methods:=array['cash'::text]; v_modes:=array['manual'::text];
  end if;
  if coalesce(cardinality(v_amounts),0)=0 or cardinality(v_amounts)>10 then raise exception 'cash_order_payment_snapshot_invalid'; end if;
  update public.orders set payment_amounts=v_amounts,payment_method_keys=v_methods,payment_modes=v_modes,
    amount_yape=coalesce((select sum(case when tx.direction='out' then -tx.amount else tx.amount end) from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.paid_order_id=v_order_id and tx.payment_method_key='yape'),0),
    amount_cash=coalesce((select sum(case when tx.direction='out' then -tx.amount else tx.amount end) from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.paid_order_id=v_order_id and tx.payment_method_key='cash'),0)
  where id=v_order_id and restaurant_id=v_restaurant_id;
  return jsonb_build_object('order_id',v_order_id,'total',v_order.total,'status','correct','replayed',false,'cash_transaction_count',v_refs);
end;
$$;

create or replace function public.pay_open_order_manual(
  p_order_id uuid,p_expected_revision integer,p_existing_transaction_ids uuid[],
  p_manual_allocations jsonb,p_request_id uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_restaurant_id uuid:=public.current_restaurant_id(); v_location uuid; v_open public.open_orders%rowtype; v_result jsonb; v_paid public.orders%rowtype; v_request_order_id uuid; v_fingerprint text;
begin
  if v_restaurant_id is null or auth.uid() is null or not public.current_has_permission('payments') then raise exception 'payment_permission_denied'; end if;
  select a.location_id into v_location from public.accounts a where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  select o.* into v_open from public.open_orders o where o.id=p_order_id and o.restaurant_id=v_restaurant_id for update;
  if found and public.current_role_key()<>'admin' and v_open.location_id is distinct from v_location then raise exception 'Location forbidden'; end if;
  if found and v_open.status='paid' then
    select o.* into v_paid from public.orders o where o.restaurant_id=v_restaurant_id and o.payment_request_id=p_request_id and o.id=v_open.paid_order_id;
    if found then
      v_fingerprint:=md5(jsonb_build_array(v_open.location_id,v_open.note,v_open.items,coalesce(p_existing_transaction_ids,'{}'::uuid[]),p_manual_allocations)::text);
      if v_paid.payment_request_fingerprint is distinct from v_fingerprint then raise exception 'payment_request_conflict'; end if;
      return jsonb_build_object('order_id',v_paid.id,'total',v_paid.total,'status','paid','open_order_id',p_order_id,'replayed',true);
    end if;
  end if;
  if not found or v_open.status<>'open' then raise exception using errcode='P0002',message='Open order is no longer available'; end if;
  if public.current_role_key()<>'admin' and v_open.location_id is distinct from v_location then raise exception 'Location forbidden'; end if;
  if v_open.revision<>p_expected_revision then raise exception using errcode='40001',message='Open order changed; reload the latest version'; end if;
  select o.id into v_request_order_id from public.orders o where o.restaurant_id=v_restaurant_id and o.payment_request_id=p_request_id;
  if v_request_order_id is not null then raise exception 'payment_request_conflict'; end if;
  v_result:=public.record_paid_order_manual(v_open.location_id,v_open.note,v_open.items,p_existing_transaction_ids,p_manual_allocations,p_request_id);
  update public.open_orders set status='paid',paid_order_id=(v_result->>'order_id')::uuid,revision=revision+1,updated_at=now(),closed_at=now()
  where id=p_order_id and restaurant_id=v_restaurant_id;
  return v_result||jsonb_build_object('open_order_id',p_order_id,'status','paid');
end;
$$;

revoke all on function public.create_manual_cash_transaction(uuid,text,text,numeric,text,uuid) from public,anon;
revoke all on function public.list_unattached_cash_incomes(uuid) from public,anon;
revoke all on function public.record_paid_order_manual(uuid,text,jsonb,uuid[],jsonb,uuid) from public,anon;
revoke all on function public.pay_open_order_manual(uuid,integer,uuid[],jsonb,uuid) from public,anon;
grant execute on function public.create_manual_cash_transaction(uuid,text,text,numeric,text,uuid) to authenticated;
grant execute on function public.list_unattached_cash_incomes(uuid) to authenticated;
grant execute on function public.record_paid_order_manual(uuid,text,jsonb,uuid[],jsonb,uuid) to authenticated;
grant execute on function public.pay_open_order_manual(uuid,integer,uuid[],jsonb,uuid) to authenticated;
revoke all on function public.record_paid_order(uuid,text,jsonb,boolean,text,numeric) from public,anon,authenticated;
revoke all on function public.pay_open_order(uuid,integer,boolean,text,numeric) from public,anon,authenticated;

notify pgrst,'reload schema';
