-- Push subscriptions belong to a browser/device, never to a restaurant or account.
drop trigger if exists accounts_remove_disabled_push_subscriptions on public.accounts;
drop function if exists public.remove_disabled_account_push_subscriptions();

drop index if exists public.web_push_subscriptions_recipient_idx;

alter table public.web_push_subscriptions
  drop constraint if exists web_push_subscriptions_restaurant_id_auth_user_id_endpoint_hash_key,
  drop constraint if exists web_push_subscriptions_restaurant_id_fkey,
  drop constraint if exists web_push_subscriptions_auth_user_id_fkey,
  drop column if exists restaurant_id,
  drop column if exists auth_user_id;
