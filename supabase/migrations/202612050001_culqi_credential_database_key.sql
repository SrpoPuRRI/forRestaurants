-- Move Culqi credential encryption key material into a server-only database table.
-- The linked production project currently has no stored provider credentials.

create table if not exists public.payment_credential_crypto_config (
  key_id smallint primary key check (key_id = 1),
  key_material text not null check (key_material ~ '^[0-9a-f]{64}$'),
  key_version smallint not null default 1,
  created_at timestamptz not null default now()
);

alter table public.payment_credential_crypto_config enable row level security;
revoke all on public.payment_credential_crypto_config from public, anon, authenticated;
grant select, insert on public.payment_credential_crypto_config to service_role;

comment on table public.payment_credential_crypto_config is
  'Server-only encryption key material for payment provider credentials. Never query from app clients or Setter.';

alter table public.restaurant_payment_provider_credentials
  add column if not exists credential_owner_id uuid references auth.users(id) on delete restrict;

alter table public.restaurant_payment_provider_credentials
  alter column credential_owner_id set not null;

comment on column public.restaurant_payment_provider_credentials.credential_owner_id is
  'Auth user ID of the restaurant administrator who configured this credential; only this user may reveal or manage it after password reauthentication.';

notify pgrst, 'reload schema';
