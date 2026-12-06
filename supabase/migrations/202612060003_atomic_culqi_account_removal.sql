-- Final account removal is one database transaction: erase Culqi credentials,
-- clear current bank-method configuration, and delete the configured method.
-- Historical transactions and paid orders are intentionally not modified.
create or replace function public.disconnect_culqi_payment_method(
  p_restaurant_id uuid,
  p_method_key text,
  p_credential_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_credential_count integer;
  v_method_count integer;
begin
  if p_method_key not in ('bank_account_1','bank_account_2','bank_account_3') then
    raise exception 'payment_method_invalid';
  end if;

  if not exists (
    select 1 from public.restaurant_payment_methods pm
    where pm.restaurant_id = p_restaurant_id and pm.method_key = p_method_key
  ) then
    raise exception 'payment_method_not_found';
  end if;

  delete from public.restaurant_payment_provider_credentials c
  where c.id = p_credential_id
    and c.restaurant_id = p_restaurant_id
    and c.payment_method_key = p_method_key
    and c.provider_key = 'culqi';
  get diagnostics v_credential_count = row_count;
  if v_credential_count <> 1 then
    raise exception 'credential_delete_failed';
  end if;

  update public.restaurants r
  set payment_configuration = coalesce(r.payment_configuration, '{}'::jsonb) || jsonb_build_object(
    'bank_accounts', coalesce(r.payment_configuration->'bank_accounts', '{}'::jsonb) - p_method_key,
    'colors', coalesce(r.payment_configuration->'colors', '{}'::jsonb) - p_method_key
  )
  where r.id = p_restaurant_id;

  delete from public.restaurant_payment_methods pm
  where pm.restaurant_id = p_restaurant_id and pm.method_key = p_method_key;
  get diagnostics v_method_count = row_count;
  if v_method_count <> 1 then
    raise exception 'payment_method_not_found';
  end if;
  -- Location mappings cascade from the method row. Financial rows have no FK
  -- to this configuration and are deliberately retained as historical data.
end;
$$;

revoke all on function public.disconnect_culqi_payment_method(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.disconnect_culqi_payment_method(uuid,text,uuid) to service_role;

comment on function public.disconnect_culqi_payment_method(uuid,text,uuid) is
  'Atomically removes an authenticated-owner Culqi credential, webhook auth material, and current bank payment-method configuration. Historical transactions and orders are retained.';

notify pgrst, 'reload schema';
