-- Removing a disconnected bank account removes only its current payment-method
-- configuration. Historical cash transactions and paid orders remain intact.
create or replace function public.remove_bank_payment_method(p_method_key text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
begin
  if auth.uid() is null or v_restaurant_id is null then
    raise exception 'authentication_required';
  end if;
  if public.current_role_key() <> 'admin' then
    raise exception 'payment_settings_admin_required';
  end if;
  if p_method_key not in ('bank_account_1','bank_account_2','bank_account_3') then
    raise exception 'payment_method_key_invalid';
  end if;
  if exists (
    select 1 from public.restaurant_payment_provider_credentials c
    where c.restaurant_id = v_restaurant_id
      and c.payment_method_key = p_method_key
  ) then
    raise exception 'payment_provider_still_connected';
  end if;

  update public.restaurants r
  set payment_configuration = coalesce(r.payment_configuration, '{}'::jsonb) || jsonb_build_object(
    'bank_accounts', coalesce(r.payment_configuration->'bank_accounts', '{}'::jsonb) - p_method_key,
    'colors', coalesce(r.payment_configuration->'colors', '{}'::jsonb) - p_method_key
  )
  where r.id = v_restaurant_id;

  delete from public.restaurant_payment_methods pm
  where pm.restaurant_id = v_restaurant_id
    and pm.method_key = p_method_key;
  -- payment_method_locations are removed by their ON DELETE CASCADE relation.
  -- cash_transactions and orders deliberately have no FK to this configuration;
  -- removing a method must never erase financial history.
end;
$$;

revoke all on function public.remove_bank_payment_method(text) from public, anon;
grant execute on function public.remove_bank_payment_method(text) to authenticated;

comment on function public.remove_bank_payment_method(text) is
  'Deletes a disconnected bank payment-method configuration for the current restaurant admin while retaining historical transactions and orders.';

notify pgrst, 'reload schema';
