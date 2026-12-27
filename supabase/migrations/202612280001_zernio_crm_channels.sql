create table if not exists public.crm_zernio_profiles (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null unique references public.restaurants(id) on delete cascade,
  zernio_profile_id text not null unique,
  created_at timestamptz not null default now(),
  unique (restaurant_id, zernio_profile_id)
);

create table if not exists public.crm_zernio_connection_attempts (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  location_id uuid not null,
  zernio_profile_id text not null,
  zernio_connection_id text not null unique,
  platform text not null check (platform in ('facebook', 'instagram', 'tiktok', 'whatsapp')),
  status text not null check (status in ('awaiting_authorization', 'awaiting_selection', 'connected', 'failed', 'expired')),
  error_code text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (location_id, restaurant_id) references public.locations(id, restaurant_id) on delete cascade,
  foreign key (restaurant_id, zernio_profile_id) references public.crm_zernio_profiles(restaurant_id, zernio_profile_id) on delete cascade
);

create index if not exists crm_zernio_connection_attempts_location_idx
  on public.crm_zernio_connection_attempts (restaurant_id, location_id, created_at desc);

create table if not exists public.crm_social_accounts (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  location_id uuid not null,
  zernio_profile_id text not null,
  zernio_account_id text not null unique,
  platform text not null check (platform in ('facebook', 'instagram', 'tiktok', 'whatsapp')),
  username text not null default '',
  display_name text,
  account_status text not null default 'connected' check (account_status in ('connected', 'disconnected')),
  needs_reconnect boolean not null default false,
  messaging_readable boolean not null default false,
  messaging_ready boolean not null default false,
  permission_status text not null default 'pending' check (permission_status in ('pending', 'ready', 'restricted', 'reconnect_required', 'verification_failed')),
  permission_details jsonb not null default '{}'::jsonb check (jsonb_typeof(permission_details) = 'object'),
  last_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (location_id, restaurant_id) references public.locations(id, restaurant_id) on delete cascade,
  foreign key (restaurant_id, zernio_profile_id) references public.crm_zernio_profiles(restaurant_id, zernio_profile_id) on delete cascade
);

create index if not exists crm_social_accounts_location_idx
  on public.crm_social_accounts (restaurant_id, location_id, platform);

alter table public.crm_zernio_profiles enable row level security;
alter table public.crm_zernio_connection_attempts enable row level security;
alter table public.crm_social_accounts enable row level security;

revoke all on public.crm_zernio_profiles from anon, authenticated;
revoke all on public.crm_zernio_connection_attempts from anon, authenticated;
revoke all on public.crm_social_accounts from anon, authenticated;
grant all on public.crm_zernio_profiles to service_role;
grant all on public.crm_zernio_connection_attempts to service_role;
grant all on public.crm_social_accounts to service_role;
