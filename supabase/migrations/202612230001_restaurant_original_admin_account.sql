alter table public.restaurants
  add column if not exists original_admin_auth_user_id uuid;

update public.restaurants restaurant
set original_admin_auth_user_id = (
  select account.auth_user_id
  from public.accounts account
  where account.restaurant_id = restaurant.id
    and exists (
      select 1
      from unnest(account.role_ids) assigned(role_id)
      join public.roles role on role.id = assigned.role_id
      where role.key = 'admin'
    )
  order by account.created_at, account.auth_user_id
  limit 1
)
where restaurant.original_admin_auth_user_id is null;
