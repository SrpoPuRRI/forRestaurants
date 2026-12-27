-- Grant CRM access only to active users with the CRM need and permission,
-- while preserving tenant isolation for customer data and order summaries.
alter table public.crm_customers enable row level security;
alter table public.crm_order_links enable row level security;
alter table public.crm_campaign_drafts enable row level security;

revoke all on table
  public.crm_customers,
  public.crm_order_links,
  public.crm_campaign_drafts
from public, anon, authenticated;
grant select, insert, update, delete on table
  public.crm_customers,
  public.crm_order_links,
  public.crm_campaign_drafts
to authenticated;
grant all on table
  public.crm_customers,
  public.crm_order_links,
  public.crm_campaign_drafts
to service_role;

drop policy if exists crm_customers_access on public.crm_customers;
create policy crm_customers_access on public.crm_customers
  for all to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
  );

drop policy if exists crm_order_links_access on public.crm_order_links;
create policy crm_order_links_access on public.crm_order_links
  for all to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
  );

drop policy if exists crm_campaign_drafts_access on public.crm_campaign_drafts;
create policy crm_campaign_drafts_access on public.crm_campaign_drafts
  for all to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
  );

-- CRM needs tenant-scoped order summaries to show visits and link past orders.
drop policy if exists orders_crm_read on public.orders;
create policy orders_crm_read on public.orders
  for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.workspace_has_need('crm'))
    and (select public.current_has_permission('crm'))
  );

-- CRM users can review temporary customers across their restaurant, while
-- delivery/order users keep the existing location-scoped access.
drop policy if exists ephemeral_customers_read on public.ephemeral_customers;
create policy ephemeral_customers_read on public.ephemeral_customers
  for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (
        (select public.workspace_has_need('crm'))
        and (select public.current_has_permission('crm'))
      )
      or (
        public.delivery_actor_can_access_location(location_id)
        and (
          (select public.current_has_permission('orders'))
          or (select public.current_has_permission('delivery'))
        )
      )
    )
  );

-- Conversion updates delivery-owned rows, so perform it as the function owner
-- after validating the caller's CRM permission and restaurant scope.
create or replace function public.crm_convert_customer(p_ephemeral_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant_id uuid := public.current_restaurant_id();
  v_ephemeral public.ephemeral_customers%rowtype;
  v_customer_id uuid;
begin
  if auth.uid() is null
     or v_restaurant_id is null
     or not coalesce(public.workspace_has_need('crm'), false)
     or not coalesce(public.current_has_permission('crm'), false) then
    raise exception 'crm_permission_denied';
  end if;

  select *
  into v_ephemeral
  from public.ephemeral_customers
  where id = p_ephemeral_id
    and restaurant_id = v_restaurant_id
  for update;

  if not found then
    raise exception 'crm_ephemeral_customer_not_found';
  end if;
  if v_ephemeral.crm_customer_id is not null then
    return v_ephemeral.crm_customer_id;
  end if;

  insert into public.crm_customers(restaurant_id, full_name, phone)
  values (v_restaurant_id, v_ephemeral.full_name, v_ephemeral.phone)
  returning id into v_customer_id;

  update public.ephemeral_customers
  set crm_customer_id = v_customer_id
  where id = v_ephemeral.id
    and restaurant_id = v_restaurant_id
    and crm_customer_id is null;

  update public.delivery_tasks
  set crm_customer_id = v_customer_id
  where restaurant_id = v_restaurant_id
    and customer_id = v_ephemeral.id;

  return v_customer_id;
end;
$$;

revoke all on function public.crm_convert_customer(uuid) from public, anon, authenticated;
grant execute on function public.crm_convert_customer(uuid) to authenticated;
