-- SUNAT can be switched on before a PSE is connected. Do not create issuance
-- records until a validated provider credential exists.
create or replace function public.create_sunat_document_for_paid_order()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_provider text;
begin
  select settings.provider_key into v_provider
  from public.restaurant_sunat_settings settings
  where settings.restaurant_id = new.restaurant_id and settings.enabled;
  if v_provider is null or new.status <> 'correct' then return new; end if;
  if not exists (
    select 1 from public.restaurant_sunat_provider_credentials credentials
    where credentials.restaurant_id = new.restaurant_id
      and credentials.provider_key = v_provider
  ) then return new; end if;
  insert into public.sunat_documents(restaurant_id, order_id, location_id, provider_key, status)
  values(new.restaurant_id, new.id, new.location_id, v_provider, 'queued')
  on conflict(order_id) do nothing;
  return new;
end;
$$;
revoke all on function public.create_sunat_document_for_paid_order() from public, anon, authenticated;

notify pgrst, 'reload schema';
