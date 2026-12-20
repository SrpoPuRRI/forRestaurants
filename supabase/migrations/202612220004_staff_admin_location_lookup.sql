-- staff-admin validates the selected employee location against the caller's
-- restaurant using its service-role client. Grant only the read access needed
-- for that tenant-scoped lookup; the Edge Function still enforces restaurant_id.
grant select on table public.locations to service_role;
