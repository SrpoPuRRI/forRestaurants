-- staff-admin validates the caller and restaurant scope in the Edge Function,
-- then uses its service-role client for account lifecycle writes. The platform
-- core migration only granted service_role SELECT on accounts, so creating or
-- updating a staff account could fail with "permission denied for table accounts".
grant select, insert, update on table public.accounts to service_role;
