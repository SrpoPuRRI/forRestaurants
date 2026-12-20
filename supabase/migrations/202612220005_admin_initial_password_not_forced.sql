-- Admin credentials are assigned by the restaurant admin. Keep the app from
-- forcing a password rotation for administrators, including promoted staff.
create or replace function public.accounts_clear_password_requirement_for_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.roles r
    where r.id = any(coalesce(new.role_ids, '{}'::uuid[]))
      and r.key = 'admin'
  ) then
    new.must_change_password := false;
  end if;
  return new;
end;
$$;

revoke all on function public.accounts_clear_password_requirement_for_admin() from public, anon, authenticated;

drop trigger if exists accounts_clear_password_requirement_for_admin on public.accounts;
create trigger accounts_clear_password_requirement_for_admin
before insert or update of role_ids on public.accounts
for each row
execute function public.accounts_clear_password_requirement_for_admin();

update public.accounts a
set must_change_password = false
where a.must_change_password
  and exists (
    select 1
    from public.roles r
    where r.id = any(coalesce(a.role_ids, '{}'::uuid[]))
      and r.key = 'admin'
  );
