-- Make bank-account removal safe to retry. The Edge Function validates the
-- administrator and password; this transaction removes the credential and
-- current method configuration together while retaining financial history.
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

  -- Serialize concurrent removal attempts. If a previous attempt already
  -- completed, absence of both rows is the desired state and counts as success.
  perform 1
  from public.restaurant_payment_methods pm
  where pm.restaurant_id = p_restaurant_id and pm.method_key = p_method_key
  for update;

  if not found then
    if exists (
      select 1 from public.restaurant_payment_provider_credentials c
      where c.restaurant_id = p_restaurant_id
        and c.payment_method_key = p_method_key
        and c.provider_key = 'culqi'
    ) then
      raise exception 'payment_method_not_found';
    end if;
    return;
  end if;

  delete from public.restaurant_payment_provider_credentials c
  where c.restaurant_id = p_restaurant_id
    and c.payment_method_key = p_method_key
    and c.provider_key = 'culqi'
    and (p_credential_id is null or c.id = p_credential_id);
  get diagnostics v_credential_count = row_count;
  if v_credential_count = 0 and exists (
    select 1 from public.restaurant_payment_provider_credentials c
    where c.restaurant_id = p_restaurant_id
      and c.payment_method_key = p_method_key
      and c.provider_key = 'culqi'
  ) then
    raise exception 'credential_delete_failed';
  end if;

  update public.restaurants r
  set payment_configuration = coalesce(r.payment_configuration, '{}'::jsonb) || jsonb_build_object(
    'bank_accounts', coalesce(r.payment_configuration->'bank_accounts', '{}'::jsonb) - p_method_key,
    'colors', coalesce(r.payment_configuration->'colors', '{}'::jsonb) - p_method_key
  )
  where r.id = p_restaurant_id;
  if not found then raise exception 'restaurant_not_found'; end if;

  delete from public.restaurant_payment_methods pm
  where pm.restaurant_id = p_restaurant_id and pm.method_key = p_method_key;
  get diagnostics v_method_count = row_count;
  if v_method_count <> 1 and exists (
    select 1 from public.restaurant_payment_methods pm
    where pm.restaurant_id = p_restaurant_id and pm.method_key = p_method_key
  ) then
    raise exception 'payment_method_update_failed';
  end if;
  -- Location mappings cascade from the method row. Financial records are not
  -- linked to this configuration row and remain unchanged.
end;
$$;

revoke all on function public.disconnect_culqi_payment_method(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.disconnect_culqi_payment_method(uuid,text,uuid) to service_role;

comment on function public.disconnect_culqi_payment_method(uuid,text,uuid) is
  'Idempotently removes a password-reauthenticated Culqi credential, webhook auth material, and current bank payment-method configuration. Historical transactions and paid orders are retained.';

notify pgrst, 'reload schema';
