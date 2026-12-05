-- Culqi automatic income credentials and webhook idempotency.
-- Secret keys are encrypted by the Edge Function; the master key never lives in Postgres.

create table if not exists public.restaurant_payment_provider_credentials (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  payment_method_key text not null check (payment_method_key in ('bank_account_1','bank_account_2','bank_account_3')),
  provider_key text not null check (provider_key = 'culqi'),
  location_id uuid not null,
  environment text not null check (environment in ('test','live')),
  encrypted_secret_key text not null,
  encryption_nonce text not null,
  encryption_key_version smallint not null default 1,
  webhook_username text not null unique,
  webhook_password_sha256 text not null,
  webhook_created_at timestamptz not null default now(),
  last_webhook_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, payment_method_key, provider_key),
  foreign key (location_id, restaurant_id)
    references public.locations(id, restaurant_id) on delete restrict
);

create index if not exists restaurant_payment_provider_credentials_webhook_idx
  on public.restaurant_payment_provider_credentials(webhook_username);

alter table public.restaurant_payment_provider_credentials enable row level security;
revoke all on public.restaurant_payment_provider_credentials from public, anon, authenticated;
grant select, insert, update, delete on public.restaurant_payment_provider_credentials to service_role;

comment on table public.restaurant_payment_provider_credentials is
  'Provider credentials and webhook authentication material. Secret API keys are ciphertext only; accessible through the server-side Culqi integration function.';

create or replace function public.require_culqi_credential_for_bank_automatic()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.method_key in ('bank_account_1','bank_account_2','bank_account_3')
     and new.automatic_enabled
     and not exists (
       select 1 from public.restaurant_payment_provider_credentials c
       where c.restaurant_id = new.restaurant_id
         and c.payment_method_key = new.method_key
         and c.provider_key = 'culqi'
     ) then
    raise exception 'payment_provider_credential_required';
  end if;
  return new;
end;
$$;
revoke all on function public.require_culqi_credential_for_bank_automatic() from public, anon, authenticated;
drop trigger if exists restaurant_payment_methods_require_culqi_credential on public.restaurant_payment_methods;
create trigger restaurant_payment_methods_require_culqi_credential
  before insert or update of automatic_enabled, method_key, restaurant_id
  on public.restaurant_payment_methods
  for each row execute function public.require_culqi_credential_for_bank_automatic();

notify pgrst, 'reload schema';
