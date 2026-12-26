-- Product quantity limits shared by drafts, open orders, promotion tuples,
-- and finalized orders: at most 15 units per product line and 35 per order.

create or replace function public.guard_order_item_unit_limits()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_item jsonb;
  v_quantity integer;
  v_total integer:=0;
  v_product_kind text;
begin
  if coalesce(jsonb_typeof(new.items),'')<>'array' then raise exception 'order_items_invalid'; end if;
  for v_item in select value from jsonb_array_elements(new.items) loop
    v_product_kind:=coalesce(v_item->>'product_kind',v_item->>'line_kind','standard');
    if v_product_kind in ('income','expense','promotion_pending') or v_item->>'promotion_part'='pending_product' then continue; end if;
    v_quantity:=coalesce(nullif(v_item->>'quantity','')::integer,1);
    if v_quantity<1 or v_quantity>15 then raise exception 'order_item_quantity_limit_exceeded'; end if;
    v_total:=v_total+v_quantity;
  end loop;
  if v_total>35 then raise exception 'order_total_quantity_limit_exceeded'; end if;
  return new;
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception 'order_items_invalid';
end;
$$;

drop trigger if exists open_orders_item_unit_limits on public.open_orders;
create trigger open_orders_item_unit_limits
before insert or update of items on public.open_orders
for each row execute function public.guard_order_item_unit_limits();

create or replace function public.guard_paid_order_item_unit_limits()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_total integer;
  v_old_id uuid;
begin
  if new.line_kind<>'product' then return new; end if;
  if new.quantity<1 or new.quantity>15 then raise exception 'order_item_quantity_limit_exceeded'; end if;
  if tg_op='UPDATE' then v_old_id:=old.id; end if;
  perform 1 from public.orders o where o.id=new.order_id and o.restaurant_id=new.restaurant_id for update;
  select coalesce(sum(i.quantity),0)::integer into v_total
  from public.order_items i
  where i.order_id=new.order_id and i.restaurant_id=new.restaurant_id
    and i.line_kind='product' and (v_old_id is null or i.id<>v_old_id);
  if v_total+new.quantity>35 then raise exception 'order_total_quantity_limit_exceeded'; end if;
  return new;
end;
$$;

drop trigger if exists order_items_unit_limits on public.order_items;
create trigger order_items_unit_limits
before insert or update of quantity,order_id,line_kind on public.order_items
for each row execute function public.guard_paid_order_item_unit_limits();

alter function public.catalog_promotion_rule_valid(jsonb)
  rename to catalog_promotion_rule_valid_before_order_unit_limits_v2;

create or replace function public.catalog_promotion_rule_valid(p_rule jsonb)
returns boolean
language plpgsql
volatile
security definer
set search_path=''
as $$
declare
  v_items jsonb;
  v_item jsonb;
  v_total integer;
  v_index integer;
  v_primary_type text:=p_rule #>> '{primary,type}';
  v_get_type text:=p_rule #>> '{primary,get,type}';
begin
  if not public.catalog_promotion_rule_valid_before_order_unit_limits_v2(p_rule) then return false; end if;
  if v_primary_type='fixed_bundle' then
    v_items:=coalesce(p_rule #> '{primary,items}','[]'::jsonb);
    v_total:=0;
    for v_item in select value from jsonb_array_elements(v_items) loop
      v_index:=coalesce((v_item->>'quantity')::integer,0);
      if v_index<1 or v_index>15 then return false; end if;
      v_total:=v_total+v_index;
    end loop;
    if v_total>35 then return false; end if;
  elsif v_primary_type='bcgc' then
    for v_item in select value from jsonb_array_elements(coalesce(p_rule #> '{primary,buy}','[]'::jsonb)) loop
      if coalesce((v_item->>'min_quantity')::integer,0)<1 or coalesce((v_item->>'max_quantity')::integer,0)>15 then return false; end if;
    end loop;
    if v_get_type='bundle' then
      v_items:=coalesce(p_rule #> '{primary,get,items}','[]'::jsonb);
      v_total:=0;
      for v_item in select value from jsonb_array_elements(v_items) loop
        v_index:=coalesce((v_item->>'quantity')::integer,0);
        if v_index<1 or v_index>15 then return false; end if;
        v_total:=v_total+v_index;
      end loop;
      if v_total>35 then return false; end if;
    end if;
  end if;
  return true;
exception when others then return false;
end;
$$;

revoke all on function public.guard_order_item_unit_limits() from public,anon,authenticated;
revoke all on function public.guard_paid_order_item_unit_limits() from public,anon,authenticated;
revoke all on function public.catalog_promotion_rule_valid_before_order_unit_limits_v2(jsonb) from public,anon,authenticated;
revoke all on function public.catalog_promotion_rule_valid(jsonb) from public,anon,authenticated;
notify pgrst,'reload schema';
