-- Setter's platform-operator Edge Function reads these restaurant records with service_role.
-- RLS bypass does not replace SQL table privileges, so grant only SELECT on export sources.
grant select on public.orders,
  public.order_items,
  public.order_item_addons,
  public.order_correction_events,
  public.attendance_records,
  public.restaurant_data_audit_events,
  public.open_orders,
  public.kitchen_queue_entries,
  public.kitchen_queue_events,
  public.salon_service_entries,
  public.salon_open_order_links,
  public.printing_flow_runs,
  public.printing_jobs
to service_role;

