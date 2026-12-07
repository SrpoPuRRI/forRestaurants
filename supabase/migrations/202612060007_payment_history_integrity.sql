-- Preserve payment labels as historical snapshots, keep transaction records
-- independent from paid-order purges, and expose the required manual-income audit.

alter table public.cash_transactions
  add column if not exists payment_method_label_snapshot text;

create or replace function public.payment_method_label(p_restaurant_id uuid,p_method_key text)
returns text
language sql stable security definer set search_path = '' as $$
  select case p_method_key
    when 'cash' then 'Efectivo'
    when 'yape' then 'Yape'
    when 'plin' then 'Plin'
    else coalesce(
      nullif(btrim(r.payment_configuration #>> array['bank_accounts',
        case p_method_key when 'bank_transfer' then 'bank_account_1' when 'card' then 'bank_account_2' else p_method_key end,
        'name']),''),
      case p_method_key when 'bank_account_1' then 'Cuenta bancaria 1' when 'bank_transfer' then 'Cuenta bancaria 1'
        when 'bank_account_2' then 'Cuenta bancaria 2' when 'card' then 'Cuenta bancaria 2'
        when 'bank_account_3' then 'Cuenta bancaria 3' else p_method_key end
    )
  end
  from public.restaurants r where r.id=p_restaurant_id;
$$;
revoke all on function public.payment_method_label(uuid,text) from public,anon,authenticated;

update public.cash_transactions tx
set payment_method_label_snapshot=public.payment_method_label(tx.restaurant_id,tx.payment_method_key)
where tx.payment_method_label_snapshot is null;

create or replace function public.snapshot_cash_transaction_payment_label()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.payment_method_key is not null then
    new.payment_method_label_snapshot:=public.payment_method_label(new.restaurant_id,new.payment_method_key);
  end if;
  return new;
end;
$$;
revoke all on function public.snapshot_cash_transaction_payment_label() from public,anon,authenticated;
drop trigger if exists cash_transaction_payment_label_snapshot on public.cash_transactions;
create trigger cash_transaction_payment_label_snapshot
  before insert on public.cash_transactions
  for each row execute function public.snapshot_cash_transaction_payment_label();

alter table public.orders add column if not exists payment_method_labels text[];
drop trigger if exists orders_immutable on public.orders;

-- Backfill old rows from their existing transaction records where possible;
-- otherwise keep the best label available from the current configuration.
update public.orders o
set payment_method_labels = array(
  select coalesce(
    (select max(tx.payment_method_label_snapshot)
       from public.cash_transactions tx
      where tx.restaurant_id=o.restaurant_id and tx.paid_order_id=o.id
        and tx.payment_method_key=m.method_key),
    public.payment_method_label(o.restaurant_id,m.method_key)
  )
  from unnest(o.payment_method_keys) with ordinality as m(method_key,ordinality)
  order by m.ordinality
)
where o.payment_method_labels is null;

create or replace function public.snapshot_paid_order_payment_labels()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='INSERT' then
    new.payment_method_labels:=array(
      select public.payment_method_label(new.restaurant_id,m.method_key)
      from unnest(new.payment_method_keys) with ordinality as m(method_key,ordinality)
      order by m.ordinality
    );
  elsif new.payment_method_keys is distinct from old.payment_method_keys
     or new.payment_modes is distinct from old.payment_modes
     or new.payment_amounts is distinct from old.payment_amounts then
    new.payment_method_labels:=array(
      select coalesce(
        (select max(tx.payment_method_label_snapshot)
           from public.cash_transactions tx
          where tx.restaurant_id=new.restaurant_id and tx.paid_order_id=new.id
            and tx.payment_method_key=m.method_key and tx.payment_mode=m.payment_mode),
        public.payment_method_label(new.restaurant_id,m.method_key)
      )
      from unnest(new.payment_method_keys,new.payment_modes)
        with ordinality as m(method_key,payment_mode,ordinality)
      order by m.ordinality
    );
  end if;
  return new;
end;
$$;
revoke all on function public.snapshot_paid_order_payment_labels() from public,anon,authenticated;
drop trigger if exists a_orders_payment_label_snapshot on public.orders;
create trigger a_orders_payment_label_snapshot
  before insert or update on public.orders
  for each row execute function public.snapshot_paid_order_payment_labels();

create or replace function public.guard_paid_order_mutation()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_amounts numeric(12,2)[];
  v_methods text[];
  v_modes text[];
  v_labels text[];
  v_yape numeric(12,2);
  v_cash numeric(12,2);
begin
  if tg_op='DELETE' then
    if current_setting('app.setter_monthly_purge',true)='on' then return old; end if;
    raise exception 'Paid orders cannot be deleted';
  end if;
  if old.status='correct' and old.payment_request_id is null and old.payment_request_fingerprint is null
     and new.payment_request_id is not null and new.payment_request_fingerprint is not null
     and (to_jsonb(new)-array['payment_request_id','payment_request_fingerprint'])
         =(to_jsonb(old)-array['payment_request_id','payment_request_fingerprint']) then
    return new;
  end if;
  if old.status='correct' and new.status='correct' and old.payment_request_id is not null
     and old.payment_request_fingerprint is not null
     and (to_jsonb(new)-array['payment_amounts','payment_method_keys','payment_modes','payment_method_labels','amount_yape','amount_cash'])
         =(to_jsonb(old)-array['payment_amounts','payment_method_keys','payment_modes','payment_method_labels','amount_yape','amount_cash']) then
    select array_agg(x.net_amount order by x.payment_method_key,x.payment_mode),
           array_agg(x.payment_method_key order by x.payment_method_key,x.payment_mode),
           array_agg(x.payment_mode order by x.payment_method_key,x.payment_mode),
           array_agg(x.payment_method_label_snapshot order by x.payment_method_key,x.payment_mode)
      into v_amounts,v_methods,v_modes,v_labels
    from (
      select tx.payment_method_key,tx.payment_mode,
             sum(case when tx.direction='out' then -tx.amount else tx.amount end)::numeric(12,2) net_amount,
             coalesce(max(tx.payment_method_label_snapshot),public.payment_method_label(new.restaurant_id,tx.payment_method_key)) payment_method_label_snapshot
      from public.cash_transactions tx
      where tx.restaurant_id=new.restaurant_id and tx.paid_order_id=new.id
      group by tx.payment_method_key,tx.payment_mode
      having sum(case when tx.direction='out' then -tx.amount else tx.amount end)<>0
    ) x;
    if coalesce(cardinality(v_amounts),0)=0 and new.total=0 then
      v_amounts:=array[0::numeric(12,2)]; v_methods:=array['cash'::text];
      v_modes:=array['manual'::text]; v_labels:=array[public.payment_method_label(new.restaurant_id,'cash')];
    end if;
    select coalesce(sum(case when tx.payment_method_key='yape' then case when tx.direction='out' then -tx.amount else tx.amount end else 0 end),0)::numeric(12,2),
           coalesce(sum(case when tx.payment_method_key='cash' then case when tx.direction='out' then -tx.amount else tx.amount end else 0 end),0)::numeric(12,2)
      into v_yape,v_cash from public.cash_transactions tx
     where tx.restaurant_id=new.restaurant_id and tx.paid_order_id=new.id;
    if new.payment_amounts is not distinct from v_amounts
       and new.payment_method_keys is not distinct from v_methods
       and new.payment_modes is not distinct from v_modes
       and new.payment_method_labels is not distinct from v_labels
       and new.amount_yape is not distinct from v_yape and new.amount_cash is not distinct from v_cash
       and round(coalesce((select sum(x.amount) from unnest(new.payment_amounts) as x(amount)),0),2)=round(new.total,2) then
      return new;
    end if;
  end if;
  if (to_jsonb(new)-'status') is distinct from (to_jsonb(old)-'status') then
    raise exception 'Paid order fields are immutable';
  end if;
  if old.status<>'correct' or new.status<>'erroneous'
     or not exists(select 1 from public.order_correction_events e where e.order_id=old.id and e.restaurant_id=old.restaurant_id) then
    raise exception 'Only an audited Correct to Erroneous transition is allowed';
  end if;
  return new;
end;
$$;
create trigger orders_immutable before update or delete on public.orders
  for each row execute function public.guard_paid_order_mutation();

-- A paid order is not the owner of a money movement. Purging its month must
-- not cascade-delete a provider/manual transaction whose real timestamp is in
-- another month. Keep that transaction and clear only the optional link.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
    where conrelid='public.cash_transactions'::regclass and contype='f'
      and pg_get_constraintdef(oid) ilike 'FOREIGN KEY (paid_order_id, restaurant_id)%'
  loop execute format('alter table public.cash_transactions drop constraint %I',c.conname); end loop;
end;
$$;
alter table public.cash_transactions
  add constraint cash_transactions_paid_order_restaurant_fk
  foreign key (paid_order_id,restaurant_id)
  references public.orders(id,restaurant_id) on delete set null (paid_order_id);

drop function if exists public.list_cash_transactions(uuid,integer);
create function public.list_cash_transactions(p_location_id uuid default null,p_limit integer default 100)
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
  where tx.restaurant_id=v_restaurant_id and (
    (public.current_role_key()='admin' and p_location_id is null)
    or (public.current_role_key()='admin' and p_location_id is not null and
      (tx.location_id=p_location_id or tx.metadata->'shared_location_ids'?p_location_id::text))
    or (public.current_role_key()<>'admin' and
      (tx.location_id=v_account_location or tx.metadata->'shared_location_ids'?v_account_location::text))
  ) order by tx.occurred_at desc,tx.id desc limit v_limit;
end;
$$;
revoke all on function public.list_cash_transactions(uuid,integer) from public,anon;
grant execute on function public.list_cash_transactions(uuid,integer) to authenticated;

drop function if exists public.list_unattached_cash_incomes(uuid);
create function public.list_unattached_cash_incomes(p_location_id uuid)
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
    and tx.paid_order_id is null and ((tx.location_id=p_location_id and tx.cash_session_id=v_session)
      or (tx.location_id is null and tx.source='provider' and tx.payment_mode='automatic'
        and tx.metadata->'shared_location_ids'?p_location_id::text))
  order by tx.occurred_at,tx.id;
end;
$$;
revoke all on function public.list_unattached_cash_incomes(uuid) from public,anon;
grant execute on function public.list_unattached_cash_incomes(uuid) to authenticated;

-- Expose by shift the manual incomes that still have no paid-order link.
create or replace function public.list_unlinked_manual_cash_incomes(
  p_from_date date,p_until_date date,p_location_id uuid default null
)
returns table(cash_session_id uuid,location_id uuid,location_name text,shift_date date,
  shift_number integer,opened_at timestamptz,unlinked_income_count bigint,unlinked_income_total numeric)
language plpgsql stable security definer set search_path = '' as $$
declare v_restaurant_id uuid:=public.current_restaurant_id(); v_account_location uuid;
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_permission('statistics') then raise exception 'statistics_permission_denied'; end if;
  if p_from_date is null or p_until_date is null or p_until_date<=p_from_date then raise exception 'statistics_period_invalid'; end if;
  select a.location_id into v_account_location from public.accounts a
   where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' then
    if v_account_location is null then raise exception 'cash_location_required'; end if;
    if p_location_id is not null and p_location_id is distinct from v_account_location then raise exception 'location_forbidden'; end if;
    p_location_id:=v_account_location;
  end if;
  if p_location_id is not null and not exists(select 1 from public.locations l where l.id=p_location_id and l.restaurant_id=v_restaurant_id and l.is_active) then raise exception 'cash_location_invalid'; end if;
  return query
  select cs.id,cs.location_id,l.name,cs.shift_date,cs.shift_number,cs.opened_at,count(tx.id),
    coalesce(sum(tx.amount),0)::numeric(12,2)
  from public.cash_transactions tx
  join public.cash_sessions cs on cs.id=tx.cash_session_id and cs.restaurant_id=tx.restaurant_id
  join public.locations l on l.id=cs.location_id and l.restaurant_id=cs.restaurant_id
  where tx.restaurant_id=v_restaurant_id and tx.direction='in' and tx.payment_mode='manual'
    and tx.paid_order_id is null and tx.cash_session_id is not null
    and tx.occurred_at >= (p_from_date::timestamp at time zone 'America/Lima')
    and tx.occurred_at < (p_until_date::timestamp at time zone 'America/Lima')
    and (p_location_id is null or tx.location_id=p_location_id)
  group by cs.id,cs.location_id,l.name,cs.shift_date,cs.shift_number,cs.opened_at
  order by cs.opened_at desc,cs.shift_number desc;
end;
$$;
revoke all on function public.list_unlinked_manual_cash_incomes(date,date,uuid) from public,anon;
grant execute on function public.list_unlinked_manual_cash_incomes(date,date,uuid) to authenticated;

create or replace function public.list_unlinked_manual_cash_income_dates(p_location_id uuid default null)
returns table(activity_date date)
language plpgsql stable security definer set search_path = '' as $$
declare v_restaurant_id uuid:=public.current_restaurant_id(); v_account_location uuid;
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'authentication_required'; end if;
  if not public.current_has_permission('statistics') then raise exception 'statistics_permission_denied'; end if;
  select a.location_id into v_account_location from public.accounts a
   where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if public.current_role_key()<>'admin' then
    if v_account_location is null then raise exception 'cash_location_required'; end if;
    if p_location_id is not null and p_location_id is distinct from v_account_location then raise exception 'location_forbidden'; end if;
    p_location_id:=v_account_location;
  end if;
  if p_location_id is not null and not exists(select 1 from public.locations l where l.id=p_location_id and l.restaurant_id=v_restaurant_id and l.is_active) then raise exception 'cash_location_invalid'; end if;
  return query
  select distinct (tx.occurred_at at time zone 'America/Lima')::date
  from public.cash_transactions tx
  where tx.restaurant_id=v_restaurant_id and tx.direction='in' and tx.payment_mode='manual'
    and tx.paid_order_id is null and tx.cash_session_id is not null
    and (p_location_id is null or tx.location_id=p_location_id)
  order by 1;
end;
$$;
revoke all on function public.list_unlinked_manual_cash_income_dates(uuid) from public,anon;
grant execute on function public.list_unlinked_manual_cash_income_dates(uuid) to authenticated;

notify pgrst,'reload schema';
