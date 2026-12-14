-- Keep the setup switch independent from operational SUNAT issuance.
alter table public.restaurant_sunat_settings
  add column if not exists configuration_enabled boolean not null default false;

-- Preserve previously configured PSE accounts that were intentionally kept
-- non-operational by the readiness migration.
update public.restaurant_sunat_settings
set configuration_enabled = true,
    updated_at = now()
where provider_key is not null and not configuration_enabled;

notify pgrst, 'reload schema';
