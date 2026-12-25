begin;

-- Promotion state is derived from its dependencies. Keep the historical RPC
-- from creating a second, manually pausable state for promotion definitions.
revoke all on function public.set_catalog_promotion_definition_enabled(uuid,boolean)
  from public, anon, authenticated;
-- Codes may be paused/reactivated during circulation, but never deleted by a
-- user. Expiration cleanup remains the only deletion path.
revoke all on function public.delete_catalog_promotion_code(text)
  from public, anon, authenticated;

-- Feature switches must serialize with open-order writes and reject shutdown
-- while an open order still depends on the feature.
create or replace function public.set_catalog_addons_enabled(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path=''
as $$
declare
  v_restaurant uuid:=public.current_restaurant_id();
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key()<>'admin' then
    raise exception 'catalog_addon_permission_denied';
  end if;
  perform 1 from public.restaurants where id=v_restaurant for update;
  if not found then raise exception 'catalog_restaurant_not_found'; end if;
  if not p_enabled and exists(
    select 1 from public.open_orders o
    where o.restaurant_id=v_restaurant and o.status='open'
      and public.catalog_open_order_uses_addons(o.items,null)
  ) then raise exception 'catalog_addons_in_use_by_open_order'; end if;
  update public.restaurants set catalog_addons_enabled=p_enabled where id=v_restaurant;
end;
$$;

create or replace function public.set_catalog_promotions_enabled(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path=''
as $$
declare
  v_restaurant uuid:=public.current_restaurant_id();
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key()<>'admin' then
    raise exception 'catalog_promotion_permission_denied';
  end if;
  perform 1 from public.restaurants where id=v_restaurant for update;
  if not found then raise exception 'catalog_restaurant_not_found'; end if;
  if not p_enabled and exists(
    select 1
    from public.open_orders o
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(o.items)='array' then o.items else '[]'::jsonb end
    ) item
    where o.restaurant_id=v_restaurant and o.status='open'
      and (
        nullif(item->>'promotion_id','') is not null
        or exists(
          select 1 from public.catalog_promotions cp
          where cp.restaurant_id=v_restaurant
            and cp.promotional_variant_id::text=item->>'variant_id'
        )
      )
  ) then raise exception 'catalog_promotions_in_use_by_open_order'; end if;
  update public.restaurants set catalog_promotions_enabled=p_enabled where id=v_restaurant;
end;
$$;

-- Coupon state can only be changed during its circulation window. The
-- restaurant row lock also serializes this change with open-order writes.
create or replace function public.set_catalog_promotion_code_active(p_code_id text,p_active boolean)
returns void
language plpgsql
security definer
set search_path=''
as $$
declare
  v_restaurant uuid:=public.current_restaurant_id();
  v_codes jsonb;
  v_code jsonb;
  v_promos uuid[];
  v_now timestamptz:=clock_timestamp();
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key()<>'admin' then
    raise exception 'catalog_promotion_permission_denied';
  end if;
  perform 1 from public.restaurants where id=v_restaurant for update;
  select catalog_promotion_codes into v_codes from public.restaurants where id=v_restaurant;
  select value into v_code from jsonb_array_elements(coalesce(v_codes,'[]'::jsonb)) where value->>'id'=p_code_id;
  if v_code is null then raise exception 'catalog_promotion_code_not_found'; end if;
  if (v_code->>'starts_at')::timestamptz>v_now then raise exception 'catalog_promotion_code_not_current'; end if;
  if (v_code->>'ends_at')::timestamptz<=v_now then raise exception 'catalog_promotion_code_expired'; end if;
  if coalesce((v_code->>'active')::boolean,false)=p_active then return; end if;
  if not p_active then
    select array_agg(id) into v_promos
    from public.catalog_promotion_definitions p
    where p.restaurant_id=v_restaurant and exists(
      select 1 from jsonb_array_elements(coalesce(p.rule->'conditions','[]'::jsonb)) c
      where c->>'type'='coupon' and c->>'code_id'=p_code_id
    );
    if exists(
      select 1 from public.open_orders o
      cross join lateral jsonb_array_elements(case when jsonb_typeof(o.items)='array' then o.items else '[]'::jsonb end) i
      where o.restaurant_id=v_restaurant and o.status='open'
        and i->>'promotion_id'=any(coalesce(v_promos,'{}'::uuid[])::text[])
    ) then raise exception 'catalog_promotion_in_use_by_open_order'; end if;
  end if;
  update public.restaurants r
  set catalog_promotion_codes=(
    select jsonb_agg(case when x->>'id'=p_code_id then jsonb_set(x,'{active}',to_jsonb(p_active)) else x end order by ord)
    from jsonb_array_elements(v_codes) with ordinality a(x,ord)
  )
  where r.id=v_restaurant;
end;
$$;

-- Also protect changes that reach restaurants through the general settings
-- save path or an administrative SQL client, not only through the switches.
create or replace function public.guard_catalog_feature_shutdown()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
begin
  if old.catalog_addons_enabled and not new.catalog_addons_enabled and exists(
    select 1 from public.open_orders o
    where o.restaurant_id=old.id and o.status='open'
      and public.catalog_open_order_uses_addons(o.items,null)
  ) then raise exception 'catalog_addons_in_use_by_open_order'; end if;

  if old.catalog_promotions_enabled and not new.catalog_promotions_enabled and exists(
    select 1
    from public.open_orders o
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(o.items)='array' then o.items else '[]'::jsonb end
    ) item
    where o.restaurant_id=old.id and o.status='open'
      and (
        nullif(item->>'promotion_id','') is not null
        or exists(
          select 1 from public.catalog_promotions cp
          where cp.restaurant_id=old.id
            and cp.promotional_variant_id::text=item->>'variant_id'
        )
      )
  ) then raise exception 'catalog_promotions_in_use_by_open_order'; end if;

  if old.catalog_category_groups_enabled and not new.catalog_category_groups_enabled and exists(
    select 1
    from public.open_orders o
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(o.items)='array' then o.items else '[]'::jsonb end
    ) item
    join public.catalog_promotion_definitions p
      on p.restaurant_id=old.id and p.id::text=item->>'promotion_id'
    where o.restaurant_id=old.id and o.status='open'
      and jsonb_array_length(coalesce(p.rule #> '{primary,buy_groups}','[]'::jsonb))>0
  ) then raise exception 'catalog_promotions_in_use_by_open_order'; end if;

  return new;
end;
$$;

drop trigger if exists restaurants_guard_catalog_feature_shutdown on public.restaurants;
create trigger restaurants_guard_catalog_feature_shutdown
before update of catalog_addons_enabled,catalog_promotions_enabled,catalog_category_groups_enabled
on public.restaurants
for each row execute function public.guard_catalog_feature_shutdown();

-- The manual-product BCGC consequence stores its target outside `items`, and
-- selected variants are stored in `variant_ids`. Include both shapes when the
-- existing stock/deletion guard checks whether a dependency is used by an
-- open order.
do $$ begin
  if to_regprocedure('public.catalog_promotion_rule_references_before_dependency_guard(jsonb,text,uuid,uuid)') is null then
    execute 'alter function public.catalog_promotion_rule_references(jsonb,text,uuid,uuid) rename to catalog_promotion_rule_references_before_dependency_guard';
  end if;
end $$;

create or replace function public.catalog_promotion_rule_references(
  p_rule jsonb,p_kind text,p_object_id uuid,p_product_id uuid default null
)
returns boolean
language sql
stable
set search_path=''
as $$
with item_refs as (
  select value item from jsonb_array_elements(coalesce(p_rule #> '{primary,items}','[]'::jsonb))
  union all
  select value item from jsonb_array_elements(coalesce(p_rule #> '{primary,buy}','[]'::jsonb)) where p_rule #>> '{primary,type}'='bcgc'
  union all
  select value item from jsonb_array_elements(case when p_rule #>> '{primary,type}'='bcgc' and p_rule #>> '{primary,get,type}'='bundle' then coalesce(p_rule #> '{primary,get,items}','[]'::jsonb) else '[]'::jsonb end)
), get_target as (
  select p_rule #> '{primary,get}' value where p_rule #>> '{primary,type}'='bcgc' and p_rule #>> '{primary,get,type}'='discount_each'
)
select case
  when p_kind='product' then exists(select 1 from item_refs i where i.item->>'product_id'=p_object_id::text)
    or exists(select 1 from get_target t where t.value->>'product_id'=p_object_id::text)
    or exists(select 1 from public.product_categories pc where pc.product_id=p_object_id
      and (exists(select 1 from jsonb_array_elements_text(coalesce(p_rule #> '{primary,buy_categories}','[]'::jsonb)) ids where ids=pc.category_id::text)
        or exists(select 1 from jsonb_array_elements_text(coalesce(p_rule #> '{primary,buy_groups}','[]'::jsonb)) ids where ids=pc.category_id::text)))
    or exists(select 1 from public.product_tags pt where pt.product_id=p_object_id
      and exists(select 1 from jsonb_array_elements_text(coalesce(p_rule #> '{primary,buy_tags}','[]'::jsonb)) ids where ids=pt.tag_id::text))
  when p_kind='variant' then exists(select 1 from item_refs i where i.item->>'variant_id'=p_object_id::text
      or exists(select 1 from jsonb_array_elements_text(coalesce(i.item->'variant_ids','[]'::jsonb)) v where v=p_object_id::text))
    or exists(select 1 from get_target t where exists(select 1 from jsonb_array_elements_text(coalesce(t.value->'variant_ids','[]'::jsonb)) v where v=p_object_id::text))
    or exists(select 1 from public.variants v join public.product_categories pc on pc.product_id=v.product_id
      where v.id=p_object_id and (exists(select 1 from jsonb_array_elements_text(coalesce(p_rule #> '{primary,buy_categories}','[]'::jsonb)) ids where ids=pc.category_id::text)
        or exists(select 1 from jsonb_array_elements_text(coalesce(p_rule #> '{primary,buy_groups}','[]'::jsonb)) ids where ids=pc.category_id::text)))
    or exists(select 1 from public.variants v join public.product_tags pt on pt.product_id=v.product_id
      where v.id=p_object_id and exists(select 1 from jsonb_array_elements_text(coalesce(p_rule #> '{primary,buy_tags}','[]'::jsonb)) ids where ids=pt.tag_id::text))
  when p_kind='addon' then exists(select 1 from item_refs i cross join lateral jsonb_array_elements(coalesce(i.item->'addons','[]'::jsonb)) a where a->>'addon_id'=p_object_id::text)
    or exists(select 1 from get_target t cross join lateral jsonb_array_elements(coalesce(t.value->'addons','[]'::jsonb)) a where a->>'addon_id'=p_object_id::text)
  when p_kind='product_addon' then exists(select 1 from item_refs i cross join lateral jsonb_array_elements(coalesce(i.item->'addons','[]'::jsonb)) a where i.item->>'product_id'=p_product_id::text and a->>'addon_id'=p_object_id::text)
    or exists(select 1 from get_target t cross join lateral jsonb_array_elements(coalesce(t.value->'addons','[]'::jsonb)) a where t.value->>'product_id'=p_product_id::text and a->>'addon_id'=p_object_id::text)
  when p_kind='category' then exists(select 1 from jsonb_array_elements_text(coalesce(p_rule #> '{primary,buy_categories}','[]'::jsonb)) ids where ids=p_object_id::text)
    or exists(select 1 from jsonb_array_elements_text(coalesce(p_rule #> '{primary,buy_groups}','[]'::jsonb)) ids where ids=p_object_id::text)
  when p_kind='tag' then exists(select 1 from jsonb_array_elements_text(coalesce(p_rule #> '{primary,buy_tags}','[]'::jsonb)) ids where ids=p_object_id::text)
  when p_kind='location' then exists(select 1 from jsonb_array_elements(coalesce(p_rule->'conditions','[]'::jsonb)) c where c->>'type'='location' and c->>'location_id'=p_object_id::text)
  when p_kind='product_category' then exists(select 1 from jsonb_array_elements_text(coalesce(p_rule #> '{primary,buy_categories}','[]'::jsonb)||coalesce(p_rule #> '{primary,buy_groups}','[]'::jsonb)) ids where ids=p_object_id::text)
    and p_product_id is not null
  when p_kind='product_tag' then exists(select 1 from jsonb_array_elements_text(coalesce(p_rule #> '{primary,buy_tags}','[]'::jsonb)) ids where ids=p_object_id::text)
    and p_product_id is not null
  else public.catalog_promotion_rule_references_before_dependency_guard(p_rule,p_kind,p_object_id,p_product_id)
end;
$$;

create or replace function public.guard_catalog_promotion_condition_dependency_mutation()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_restaurant uuid;
  v_object uuid;
  v_product uuid;
  v_kind text;
begin
  if tg_table_name='categories' then
    v_restaurant:=old.restaurant_id; v_object:=old.id; v_kind:='category';
  elsif tg_table_name='tags' then
    v_restaurant:=old.restaurant_id; v_object:=old.id; v_kind:='tag';
  elsif tg_table_name='locations' then
    if tg_op='UPDATE' and (not old.is_active or new.is_active) then return new; end if;
    v_restaurant:=old.restaurant_id; v_object:=old.id; v_kind:='location';
  elsif tg_table_name='product_categories' then
    if tg_op='INSERT' then
      v_restaurant:=new.restaurant_id; v_object:=new.category_id; v_product:=new.product_id;
    else
      v_restaurant:=old.restaurant_id; v_object:=old.category_id; v_product:=old.product_id;
    end if;
    v_kind:='product_category';
  elsif tg_table_name='product_tags' then
    if tg_op='INSERT' then
      v_restaurant:=new.restaurant_id; v_object:=new.tag_id; v_product:=new.product_id;
    else
      v_restaurant:=old.restaurant_id; v_object:=old.tag_id; v_product:=old.product_id;
    end if;
    v_kind:='product_tag';
  else
    return new;
  end if;
  perform 1 from public.restaurants where id=v_restaurant for update;
  if exists(
    select 1 from public.catalog_promotion_definitions p
    where p.restaurant_id=v_restaurant and public.catalog_promotion_rule_references(p.rule,v_kind,v_object,v_product)
      and exists(
        select 1 from public.open_orders o
        cross join lateral jsonb_array_elements(case when jsonb_typeof(o.items)='array' then o.items else '[]'::jsonb end) i
        where o.restaurant_id=v_restaurant and o.status='open'
          and i->>'promotion_id'=p.id::text
          and (v_product is null or i->>'product_id'=v_product::text or v_kind in('category','tag','location'))
      )
  ) then raise exception 'catalog_promotion_in_use_by_open_order'; end if;
  if tg_op='UPDATE' and tg_table_name in('product_categories','product_tags') then
    if tg_table_name='product_categories' then
      v_restaurant:=new.restaurant_id; v_object:=new.category_id; v_product:=new.product_id;
    else
      v_restaurant:=new.restaurant_id; v_object:=new.tag_id; v_product:=new.product_id;
    end if;
    if exists(
      select 1 from public.catalog_promotion_definitions p
      where p.restaurant_id=v_restaurant and public.catalog_promotion_rule_references(p.rule,v_kind,v_object,v_product)
        and exists(
          select 1 from public.open_orders o
          cross join lateral jsonb_array_elements(case when jsonb_typeof(o.items)='array' then o.items else '[]'::jsonb end) i
          where o.restaurant_id=v_restaurant and o.status='open'
            and i->>'promotion_id'=p.id::text and i->>'product_id'=v_product::text
        )
    ) then raise exception 'catalog_promotion_in_use_by_open_order'; end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists categories_guard_promotion_dependency on public.categories;
create trigger categories_guard_promotion_dependency before delete on public.categories
for each row execute function public.guard_catalog_promotion_condition_dependency_mutation();
drop trigger if exists tags_guard_promotion_dependency on public.tags;
create trigger tags_guard_promotion_dependency before delete on public.tags
for each row execute function public.guard_catalog_promotion_condition_dependency_mutation();
drop trigger if exists locations_guard_promotion_dependency on public.locations;
create trigger locations_guard_promotion_dependency before update of is_active or delete on public.locations
for each row execute function public.guard_catalog_promotion_condition_dependency_mutation();
drop trigger if exists product_categories_guard_promotion_dependency on public.product_categories;
create trigger product_categories_guard_promotion_dependency before insert or update or delete on public.product_categories
for each row execute function public.guard_catalog_promotion_condition_dependency_mutation();
drop trigger if exists product_tags_guard_promotion_dependency on public.product_tags;
create trigger product_tags_guard_promotion_dependency before insert or update or delete on public.product_tags
for each row execute function public.guard_catalog_promotion_condition_dependency_mutation();

revoke all on function public.guard_catalog_feature_shutdown() from public,anon,authenticated;
revoke all on function public.guard_catalog_promotion_condition_dependency_mutation() from public,anon,authenticated;
revoke all on function public.catalog_promotion_rule_references(jsonb,text,uuid,uuid) from public,anon,authenticated;
revoke all on function public.set_catalog_addons_enabled(boolean) from public,anon;
grant execute on function public.set_catalog_addons_enabled(boolean) to authenticated;
revoke all on function public.set_catalog_promotions_enabled(boolean) from public,anon;
grant execute on function public.set_catalog_promotions_enabled(boolean) to authenticated;
revoke all on function public.set_catalog_promotion_code_active(text,boolean) from public,anon;
grant execute on function public.set_catalog_promotion_code_active(text,boolean) to authenticated;

notify pgrst,'reload schema';
commit;
