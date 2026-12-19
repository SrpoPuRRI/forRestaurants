-- Browser push subscriptions are only managed by the authenticated Edge Function.
-- The application VAPID pair is generated once on demand and never returned in full.
create table if not exists public.web_push_application_keys (
  singleton boolean primary key default true check (singleton),
  public_key text not null,
  private_key text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.web_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  endpoint_hash text not null unique,
  endpoint text not null,
  p256dh text not null,
  auth_secret text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, auth_user_id, endpoint_hash),
  check (length(endpoint) between 1 and 2048),
  check (length(p256dh) between 1 and 256),
  check (length(auth_secret) between 1 and 256)
);

create index if not exists web_push_subscriptions_recipient_idx
  on public.web_push_subscriptions (restaurant_id, auth_user_id);

alter table public.web_push_application_keys enable row level security;
alter table public.web_push_subscriptions enable row level security;
revoke all on public.web_push_application_keys from anon, authenticated;
revoke all on public.web_push_subscriptions from anon, authenticated;
grant all on public.web_push_application_keys to service_role;
grant all on public.web_push_subscriptions to service_role;

create or replace function public.remove_disabled_account_push_subscriptions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.web_push_subscriptions
    where auth_user_id = old.auth_user_id and restaurant_id = old.restaurant_id;
    return old;
  end if;
  if old.is_active and not new.is_active then
    delete from public.web_push_subscriptions
    where auth_user_id = old.auth_user_id and restaurant_id = old.restaurant_id;
  end if;
  return new;
end;
$$;

drop trigger if exists accounts_remove_disabled_push_subscriptions on public.accounts;
create trigger accounts_remove_disabled_push_subscriptions
after update of is_active or delete on public.accounts
for each row execute function public.remove_disabled_account_push_subscriptions();

revoke all on function public.remove_disabled_account_push_subscriptions() from public, anon, authenticated;
