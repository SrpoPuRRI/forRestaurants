-- A bank method can expose one Culqi ecosystem to several restaurant locations.
alter table public.restaurant_payment_provider_credentials
  add column if not exists location_ids uuid[] not null default '{}';

update public.restaurant_payment_provider_credentials
set location_ids = array[location_id]
where cardinality(location_ids) = 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.restaurant_payment_provider_credentials'::regclass
      and conname='restaurant_payment_provider_credentials_location_ids_nonempty'
  ) then
    alter table public.restaurant_payment_provider_credentials
      add constraint restaurant_payment_provider_credentials_location_ids_nonempty
      check (cardinality(location_ids) > 0);
  end if;
end;
$$;

comment on column public.restaurant_payment_provider_credentials.location_ids is
  'Active restaurant locations where this single provider integration is available. Incoming charges stay shared until linked to a paid order.';

notify pgrst, 'reload schema';
