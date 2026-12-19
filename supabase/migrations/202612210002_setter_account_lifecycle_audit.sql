-- Setter audit trail for restaurant account creation and deactivation.
-- Password changes remain in account_password_change_events; a password change
-- also clears the pending "new account" notice for that same account.

create table if not exists public.account_lifecycle_events (
  id bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  auth_user_id uuid not null,
  username_snapshot text not null,
  display_name_snapshot text not null,
  event_type text not null check (event_type in ('account_created', 'account_deleted')),
  occurred_at timestamptz not null default clock_timestamp(),
  reviewed_at timestamptz,
  reviewed_by uuid,
  dismissed_by_password_change_at timestamptz
);

create index if not exists account_lifecycle_events_pending_idx
  on public.account_lifecycle_events (restaurant_id, occurred_at desc, id desc)
  where reviewed_at is null and dismissed_by_password_change_at is null;

alter table public.account_lifecycle_events enable row level security;
revoke all on public.account_lifecycle_events from anon, authenticated;
grant all on public.account_lifecycle_events to service_role;

create or replace function public.log_account_lifecycle_event()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  if tg_op = 'INSERT' then
    if new.is_active then
      insert into public.account_lifecycle_events (
        restaurant_id, auth_user_id, username_snapshot, display_name_snapshot, event_type
      ) values (
        new.restaurant_id, new.auth_user_id, new.username, new.display_name, 'account_created'
      );
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.is_active
     and not new.is_active then
    insert into public.account_lifecycle_events (
      restaurant_id, auth_user_id, username_snapshot, display_name_snapshot, event_type
    ) values (
      old.restaurant_id, old.auth_user_id, old.username, old.display_name, 'account_deleted'
    );
  end if;
  return new;
end;
$$;

revoke all on function public.log_account_lifecycle_event() from public, anon, authenticated;
drop trigger if exists account_lifecycle_audit on public.accounts;
create trigger account_lifecycle_audit
  after insert or update of is_active on public.accounts
  for each row
  execute function public.log_account_lifecycle_event();

create or replace function public.log_account_password_change()
returns trigger
language plpgsql
security definer
set search_path = public, auth
set row_security = off
as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password then
    update public.account_lifecycle_events event
    set dismissed_by_password_change_at = clock_timestamp()
    from public.accounts account
    where account.auth_user_id = new.id
      and account.is_active
      and event.auth_user_id = account.auth_user_id
      and event.restaurant_id = account.restaurant_id
      and event.event_type = 'account_created'
      and event.reviewed_at is null
      and event.dismissed_by_password_change_at is null;

    insert into public.account_password_change_events (
      restaurant_id, auth_user_id, username_snapshot, display_name_snapshot
    )
    select account.restaurant_id, account.auth_user_id, account.username, account.display_name
    from public.accounts account
    where account.auth_user_id = new.id
      and account.is_active;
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

comment on table public.account_lifecycle_events is
  'Setter-only audit notices for restaurant account creation and deactivation; contains snapshots, never credentials.';
comment on column public.account_lifecycle_events.dismissed_by_password_change_at is
  'Clears a pending account-created notice after that account changes its initial password; deletion notices require Setter review.';
