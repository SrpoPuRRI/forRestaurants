alter table public.restaurants
  add column if not exists original_account_auth_user_id uuid;

update public.restaurants restaurant
set original_account_auth_user_id = (
  select account.auth_user_id
  from public.accounts account
  where account.restaurant_id = restaurant.id
  order by account.created_at, account.auth_user_id
  limit 1
)
where restaurant.original_account_auth_user_id is null;
