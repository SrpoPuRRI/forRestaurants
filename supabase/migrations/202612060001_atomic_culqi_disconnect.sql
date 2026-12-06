-- Atomically disable automatic payments and erase the Culqi credential.
-- The webhook username is stored on the credential row, so deleting this row
-- immediately invalidates future webhook authentication as well.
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
  v_method_count integer;
  v_credential_count integer;
begin
  if p_method_key not in ('bank_account_1','bank_account_2','bank_account_3') then
    raise exception 'payment_method_invalid';
  end if;

  update public.restaurant_payment_methods
  set automatic_enabled = false,
      updated_at = clock_timestamp()
  where restaurant_id = p_restaurant_id
    and method_key = p_method_key;
  get diagnostics v_method_count = row_count;
  if v_method_count <> 1 then
    raise exception 'payment_method_not_found';
  end if;

  delete from public.restaurant_payment_provider_credentials
  where id = p_credential_id
    and restaurant_id = p_restaurant_id
    and payment_method_key = p_method_key
    and provider_key = 'culqi';
  get diagnostics v_credential_count = row_count;
  if v_credential_count <> 1 then
    raise exception 'credential_delete_failed';
  end if;
end;
$$;

revoke all on function public.disconnect_culqi_payment_method(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.disconnect_culqi_payment_method(uuid,text,uuid) to service_role;

comment on function public.disconnect_culqi_payment_method(uuid,text,uuid) is
  'Atomically disables automatic payments and deletes the Culqi credential and webhook authentication data for a bank method.';

notify pgrst, 'reload schema';
