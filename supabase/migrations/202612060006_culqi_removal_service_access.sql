-- The Culqi Edge Function uses service_role for its narrowly scoped recovery
-- path when PostgREST cannot execute the atomic removal RPC. RLS remains
-- enabled; browser roles receive no additional access from this migration.
grant select, update on public.restaurants to service_role;
grant select, delete on public.restaurant_payment_methods to service_role;
grant select, delete on public.restaurant_payment_provider_credentials to service_role;

notify pgrst, 'reload schema';
