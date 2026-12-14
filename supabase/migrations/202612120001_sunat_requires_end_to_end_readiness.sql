-- A valid PSE login is not equivalent to a production-ready SUNAT flow.
-- Keep issuance disabled until the complete order-to-accepted-document path
-- has been implemented and explicitly marked ready by a future backend change.
alter table public.restaurant_sunat_settings
  add column if not exists issuance_ready boolean not null default false;

-- Configuration is managed through the authenticated Edge Function only.
-- In particular, clients cannot write issuance_ready or enabled directly.
revoke all on public.restaurant_sunat_settings from public, anon, authenticated;
drop policy if exists restaurant_sunat_settings_admin_all on public.restaurant_sunat_settings;

update public.restaurant_sunat_settings
set enabled = false,
    issuance_ready = false,
    updated_at = now()
where enabled is distinct from false or issuance_ready is distinct from false;

alter table public.restaurant_sunat_settings
  drop constraint if exists restaurant_sunat_settings_enabled_requires_readiness;
alter table public.restaurant_sunat_settings
  add constraint restaurant_sunat_settings_enabled_requires_readiness
  check (not enabled or issuance_ready);

create or replace function public.create_sunat_document_for_paid_order()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_provider text;
begin
  select settings.provider_key into v_provider
  from public.restaurant_sunat_settings settings
  where settings.restaurant_id = new.restaurant_id
    and settings.enabled
    and settings.issuance_ready
    and exists (
      select 1 from public.restaurant_sunat_provider_credentials credentials
      where credentials.restaurant_id = settings.restaurant_id
        and credentials.provider_key = settings.provider_key
        and credentials.validated_at is not null
    );
  if v_provider is null or new.status <> 'correct' then return new; end if;
  insert into public.sunat_documents(restaurant_id, order_id, location_id, provider_key, status)
  values(new.restaurant_id, new.id, new.location_id, v_provider, 'queued')
  on conflict(order_id) do nothing;
  return new;
end;
$$;
revoke all on function public.create_sunat_document_for_paid_order() from public, anon, authenticated;

notify pgrst, 'reload schema';
