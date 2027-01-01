-- Delivery tasks capture the catalog variant and linking requires that exact
-- variant, while older tasks without a variant remain product-level matches.
create or replace function public.delivery_order_matches_expected(p_restaurant_id uuid, p_expected jsonb, p_actual jsonb)
returns boolean language sql stable security definer set search_path = '' as $$
  with expected_raw as (
    select coalesce(nullif(line->>'product_id',''), lower(btrim(line->>'name'))) as product_key,
      nullif(line->>'variant_id','') as variant_id,
      sum(coalesce((line->>'quantity')::integer,1))::integer as quantity
    from jsonb_array_elements(coalesce(p_expected,'[]'::jsonb)) as x(line)
    group by coalesce(nullif(line->>'product_id',''), lower(btrim(line->>'name'))), nullif(line->>'variant_id','')
  ), actual_raw as (
    select coalesce(nullif(line->>'product_id',''), lower(btrim(coalesce(line->>'product_name',line->>'product_name_snapshot',line->>'name',p.name)))) as product_key,
      nullif(line->>'variant_id','') as variant_id,
      sum(coalesce((line->>'quantity')::integer,1))::integer as quantity
    from jsonb_array_elements(coalesce(p_actual,'[]'::jsonb)) as x(line)
    left join public.products p on p.id=nullif(line->>'product_id','')::uuid and p.restaurant_id=p_restaurant_id
    where coalesce(line->>'product_kind',line->>'line_kind',p.product_kind,'') <> 'expense'
      and coalesce(line->>'promotion_part','') <> 'discount'
    group by coalesce(nullif(line->>'product_id',''), lower(btrim(coalesce(line->>'product_name',line->>'product_name_snapshot',line->>'name',p.name)))), nullif(line->>'variant_id','')
  ), expected_totals as (
    select product_key, sum(quantity)::integer as quantity from expected_raw group by product_key
  ), actual_totals as (
    select product_key, sum(quantity)::integer as quantity from actual_raw group by product_key
  ), expected_variant_lines as (
    select product_key, variant_id, quantity from expected_raw where variant_id is not null
  ), actual_variant_lines as (
    select product_key, variant_id, quantity from actual_raw where variant_id is not null
  ), variant_required_products as (
    select distinct product_key from expected_variant_lines
  )
  select exists(select 1 from expected_totals)
    and not exists(
      (select product_key,quantity from expected_totals except select product_key,quantity from actual_totals)
      union all
      (select product_key,quantity from actual_totals except select product_key,quantity from expected_totals)
    )
    and not exists(
      (select e.product_key,e.variant_id,e.quantity from expected_variant_lines e
        except select a.product_key,a.variant_id,a.quantity from actual_variant_lines a)
      union all
      (select a.product_key,a.variant_id,a.quantity from actual_variant_lines a
        join variant_required_products r using(product_key)
        except select e.product_key,e.variant_id,e.quantity from expected_variant_lines e)
    );
$$;

create or replace function public.delivery_create_manual_task(
  p_location_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_address text,
  p_address_reference text,
  p_expected_order jsonb,
  p_order_note text default ''
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_restaurant_id uuid; v_task_id uuid; v_customer_id uuid; v_actor_name text;
begin
  v_restaurant_id := public.delivery_assert_actor(p_location_id, true);
  if nullif(btrim(p_customer_name),'') is null then raise exception 'delivery_customer_name_required'; end if;
  if nullif(btrim(p_delivery_address),'') is null then raise exception 'delivery_address_required'; end if;
  if jsonb_typeof(p_expected_order) is distinct from 'array' then raise exception 'delivery_expected_order_required'; end if;
  if jsonb_array_length(p_expected_order)=0 then raise exception 'delivery_expected_order_required'; end if;
  if exists(select 1 from jsonb_array_elements(p_expected_order) as x(line)
    where jsonb_typeof(line) <> 'object' or nullif(btrim(line->>'name'),'') is null
      or coalesce(line->>'quantity','') !~ '^[0-9]+$'
      or case when coalesce(line->>'quantity','') ~ '^[0-9]+$' then (line->>'quantity')::integer else 0 end not between 1 and 15) then raise exception 'delivery_expected_order_invalid'; end if;
  if (select coalesce(sum((line->>'quantity')::integer),0) from jsonb_array_elements(p_expected_order) as x(line))>35 then raise exception 'delivery_order_item_limit'; end if;
  if exists(select 1 from jsonb_array_elements(p_expected_order) as x(line)
    where nullif(line->>'product_id','') is not null and not exists(
      select 1 from public.products p where p.id::text=line->>'product_id' and p.restaurant_id=v_restaurant_id
        and p.product_kind='standard' and p.is_active
    )) then raise exception 'delivery_expected_order_invalid'; end if;
  if exists(select 1 from jsonb_array_elements(p_expected_order) as x(line)
    where nullif(line->>'product_id','') is not null and not exists(
      select 1 from public.variants v
      join public.variant_locations vl on vl.variant_id=v.id and vl.location_id=p_location_id and vl.is_available
      where v.id::text=nullif(line->>'variant_id','') and v.product_id::text=line->>'product_id' and v.is_active
    )) then raise exception 'delivery_expected_variant_invalid'; end if;

  select coalesce(a.display_name,a.username,'Equipo') into v_actor_name from public.accounts a
    where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.is_active;
  if v_actor_name is null then raise exception 'active_account_required'; end if;

  insert into public.ephemeral_customers(restaurant_id,location_id,full_name,phone,created_by)
  values(v_restaurant_id,p_location_id,btrim(p_customer_name),coalesce(btrim(p_customer_phone),''),auth.uid())
  returning id into v_customer_id;

  insert into public.delivery_tasks(restaurant_id,location_id,customer_id,customer_name_snapshot,customer_phone_snapshot,
    delivery_address,address_reference,expected_order,order_note,source_mode,created_by,created_by_name_snapshot)
  values(v_restaurant_id,p_location_id,v_customer_id,btrim(p_customer_name),coalesce(btrim(p_customer_phone),''),
    btrim(p_delivery_address),coalesce(btrim(p_address_reference),''),p_expected_order,coalesce(btrim(p_order_note),''),
    'employee_manual_no_crm',auth.uid(),v_actor_name)
  returning id into v_task_id;

  insert into public.ephemeral_customer_links(restaurant_id,customer_id,owner_type,owner_id)
  values(v_restaurant_id,v_customer_id,'delivery_task',v_task_id);
  insert into public.delivery_task_events(restaurant_id,task_id,event_key,actor_id)
  values(v_restaurant_id,v_task_id,'task_created',auth.uid());
  return v_task_id;
end;
$$;
