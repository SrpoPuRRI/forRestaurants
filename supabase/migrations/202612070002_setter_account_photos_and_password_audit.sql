alter table public.accounts
  add column if not exists avatar_path text;
grant update (avatar_path) on public.accounts to service_role;

create table if not exists public.account_password_change_events (
  id bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  auth_user_id uuid,
  username_snapshot text not null,
  display_name_snapshot text not null,
  changed_at timestamptz not null default clock_timestamp(),
  reviewed_at timestamptz,
  reviewed_by uuid
);

create index if not exists account_password_change_events_pending_idx
  on public.account_password_change_events (restaurant_id, changed_at desc)
  where reviewed_at is null;

alter table public.account_password_change_events enable row level security;
revoke all on public.account_password_change_events from anon, authenticated;
grant all on public.account_password_change_events to service_role;

create or replace function public.log_account_password_change()
returns trigger
language plpgsql
security definer
set search_path = public, auth
set row_security = off
as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password then
    insert into public.account_password_change_events (
      restaurant_id, auth_user_id, username_snapshot, display_name_snapshot
    )
    select a.restaurant_id, a.auth_user_id, a.username, a.display_name
    from public.accounts a
    where a.auth_user_id = new.id
      and a.is_active;
  end if;
  return new;
end;
$$;

revoke all on function public.log_account_password_change() from public, anon, authenticated;
drop trigger if exists account_password_change_audit on auth.users;
create trigger account_password_change_audit
  after update of encrypted_password on auth.users
  for each row
  when (old.encrypted_password is distinct from new.encrypted_password)
  execute function public.log_account_password_change();
