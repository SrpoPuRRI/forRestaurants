-- Password changes are voluntary for every account. Keep the legacy column
-- for compatibility with older clients, but clear all existing flags and
-- remove the old helper/trigger so no login flow can depend on them.
alter table public.accounts
  alter column must_change_password set default false;

update public.accounts
set must_change_password = false
where must_change_password;

drop function if exists public.clear_own_password_change_requirement();
drop trigger if exists accounts_clear_password_requirement_for_admin on public.accounts;
drop function if exists public.accounts_clear_password_requirement_for_admin();
