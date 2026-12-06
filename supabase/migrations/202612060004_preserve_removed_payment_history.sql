-- Existing Caja income remains linkable to a paid order after its payment
-- method is removed. New transactions still require a currently enabled method.
create or replace function public.validate_cash_transaction_method_location()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and old.source = 'provider'
     and new.source = old.source
     and old.paid_order_id is null
     and new.paid_order_id is not null
     and new.payment_method_key is not distinct from old.payment_method_key
     and new.payment_mode is not distinct from old.payment_mode
     and new.direction is not distinct from old.direction
     and new.transaction_type is not distinct from old.transaction_type
     and new.location_id is not null
     and (
       old.location_id = new.location_id
       or old.metadata->'shared_location_ids' ? new.location_id::text
     )
     and exists (
       select 1 from public.locations l
       where l.id = new.location_id and l.restaurant_id = new.restaurant_id and l.is_active
     ) then
    -- This transaction was already verified and recorded by the provider.
    -- Linking it later is not a new payment and must survive method removal.
    return new;
  end if;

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

revoke all on function public.validate_cash_transaction_method_location() from public, anon, authenticated;

notify pgrst, 'reload schema';
