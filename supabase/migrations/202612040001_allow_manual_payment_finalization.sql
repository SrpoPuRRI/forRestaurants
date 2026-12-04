-- A manual payment is created inside one database transaction. The wrapper
-- first writes its idempotency key, then finalizes the immutable payment
-- snapshot from the transaction ledger. Permit only those two exact updates.

create or replace function public.guard_paid_order_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_amounts numeric(12,2)[];
  v_methods text[];
  v_modes text[];
  v_yape numeric(12,2);
  v_cash numeric(12,2);
begin
  if tg_op = 'DELETE' then
    if current_setting('app.setter_monthly_purge', true) = 'on' then return old; end if;
    raise exception 'Paid orders cannot be deleted';
  end if;

  -- Bind the request UUID and fingerprint exactly once, without changing any
  -- order or payment data. They provide retry idempotency for the RPC.
  if old.status = 'correct'
     and old.payment_request_id is null
     and old.payment_request_fingerprint is null
     and new.payment_request_id is not null
     and new.payment_request_fingerprint is not null
     and (to_jsonb(new) - array['payment_request_id','payment_request_fingerprint'])
         = (to_jsonb(old) - array['payment_request_id','payment_request_fingerprint']) then
    return new;
  end if;

  -- The final summary is accepted only when it exactly matches the attached
  -- Caja ledger. This keeps the paid order immutable to all other updates.
  if old.status = 'correct'
     and new.status = 'correct'
     and old.payment_request_id is not null
     and old.payment_request_fingerprint is not null
     and (to_jsonb(new) - array['payment_amounts','payment_method_keys','payment_modes','amount_yape','amount_cash'])
         = (to_jsonb(old) - array['payment_amounts','payment_method_keys','payment_modes','amount_yape','amount_cash']) then
    select array_agg(x.net_amount order by x.payment_method_key,x.payment_mode),
           array_agg(x.payment_method_key order by x.payment_method_key,x.payment_mode),
           array_agg(x.payment_mode order by x.payment_method_key,x.payment_mode)
      into v_amounts,v_methods,v_modes
    from (
      select tx.payment_method_key,tx.payment_mode,
             sum(case when tx.direction='out' then -tx.amount else tx.amount end)::numeric(12,2) as net_amount
      from public.cash_transactions tx
      where tx.restaurant_id=new.restaurant_id and tx.paid_order_id=new.id
      group by tx.payment_method_key,tx.payment_mode
      having sum(case when tx.direction='out' then -tx.amount else tx.amount end)<>0
    ) x;

    if coalesce(cardinality(v_amounts),0)=0 and new.total=0 then
      v_amounts:=array[0::numeric(12,2)];
      v_methods:=array['cash'::text];
      v_modes:=array['manual'::text];
    end if;
    select coalesce(sum(case when tx.payment_method_key='yape' then case when tx.direction='out' then -tx.amount else tx.amount end else 0 end),0)::numeric(12,2),
           coalesce(sum(case when tx.payment_method_key='cash' then case when tx.direction='out' then -tx.amount else tx.amount end else 0 end),0)::numeric(12,2)
      into v_yape,v_cash
    from public.cash_transactions tx
    where tx.restaurant_id=new.restaurant_id and tx.paid_order_id=new.id;

    if new.payment_amounts is not distinct from v_amounts
       and new.payment_method_keys is not distinct from v_methods
       and new.payment_modes is not distinct from v_modes
       and new.amount_yape is not distinct from v_yape
       and new.amount_cash is not distinct from v_cash
       and round(coalesce((select sum(x.amount) from unnest(new.payment_amounts) as x(amount)),0),2)=round(new.total,2) then
      return new;
    end if;
  end if;

  if (to_jsonb(new) - 'status') is distinct from (to_jsonb(old) - 'status') then
    raise exception 'Paid order fields are immutable';
  end if;
  if old.status <> 'correct' or new.status <> 'erroneous'
     or not exists (
       select 1 from public.order_correction_events e
       where e.order_id=old.id and e.restaurant_id=old.restaurant_id
     ) then
    raise exception 'Only an audited Correct to Erroneous transition is allowed';
  end if;
  return new;
end;
$$;

notify pgrst,'reload schema';
