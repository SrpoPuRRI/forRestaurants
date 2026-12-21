-- Catalog access is split between classification, stock availability, and
-- administration of product/pricing/promotion data.

update public.roles
set permissions = coalesce(permissions, '{}'::jsonb)
  || jsonb_build_object('catalog_classification', true)
where key = 'cook';

drop policy if exists categories_admin_manage on public.categories;
create policy categories_catalog_classification_manage on public.categories
  for all to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.current_has_permission('catalog_classification'))
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.current_has_permission('catalog_classification'))
  );

drop policy if exists tags_admin_manage on public.tags;
create policy tags_catalog_classification_manage on public.tags
  for all to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.current_has_permission('catalog_classification'))
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.current_has_permission('catalog_classification'))
  );

create or replace function public.save_catalog_product_classification(
  p_product_id uuid,
  p_category_ids uuid[] default '{}',
  p_tag_ids uuid[] default '{}'
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant uuid := public.current_restaurant_id();
  v_categories uuid[] := coalesce(p_category_ids, '{}');
  v_tags uuid[] := coalesce(p_tag_ids, '{}');
  v_category_id uuid;
begin
  if v_restaurant is null
     or not coalesce(public.current_has_permission('catalog_classification'), false) then
    raise exception 'catalog_classification_permission_denied';
  end if;

  perform 1 from public.products p
  where p.id = p_product_id
    and p.restaurant_id = v_restaurant
    and p.product_kind = 'standard'
  for update;
  if not found then
    raise exception 'catalog_product_not_found';
  end if;

  if exists (
    select 1
    from unnest(v_categories) requested(id)
    where not exists (
      select 1 from public.categories c
      where c.id = requested.id and c.restaurant_id = v_restaurant
    )
  ) then
    raise exception 'catalog_category_not_found';
  end if;
  if exists (
    select 1
    from unnest(v_tags) requested(id)
    where not exists (
      select 1 from public.tags t
      where t.id = requested.id and t.restaurant_id = v_restaurant
    )
  ) then
    raise exception 'catalog_tag_not_found';
  end if;

  v_category_id := v_categories[1];
  update public.products
  set category_id = v_category_id
  where id = p_product_id and restaurant_id = v_restaurant;

  delete from public.product_categories
  where product_id = p_product_id and restaurant_id = v_restaurant;
  insert into public.product_categories(restaurant_id, product_id, category_id)
  select v_restaurant, p_product_id, selected.id
  from (select distinct id from unnest(v_categories) requested(id)) selected;

  delete from public.product_tags
  where product_id = p_product_id and restaurant_id = v_restaurant;
  insert into public.product_tags(restaurant_id, product_id, tag_id)
  select v_restaurant, p_product_id, selected.id
  from (select distinct id from unnest(v_tags) requested(id)) selected;
end;
$$;

revoke all on function public.save_catalog_product_classification(uuid,uuid[],uuid[])
  from public, anon;
grant execute on function public.save_catalog_product_classification(uuid,uuid[],uuid[])
  to authenticated;

create or replace function public.set_catalog_stock_availability(
  p_entity text,
  p_entity_id uuid,
  p_is_available boolean
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant uuid := public.current_restaurant_id();
  v_rows integer;
begin
  if v_restaurant is null
     or not coalesce(public.current_has_permission('catalog_stock'), false) then
    raise exception 'catalog_stock_permission_denied';
  end if;

  if p_entity = 'product' then
    update public.products set is_active = p_is_available
    where id = p_entity_id and restaurant_id = v_restaurant and product_kind = 'standard';
  elsif p_entity = 'variant' then
    update public.variants v set is_active = p_is_available
    where v.id = p_entity_id and v.restaurant_id = v_restaurant
      and exists (
        select 1 from public.products p
        where p.id = v.product_id and p.restaurant_id = v.restaurant_id
          and p.product_kind = 'standard'
      );
  elsif p_entity = 'addon' then
    update public.addons set is_active = p_is_available
    where id = p_entity_id and restaurant_id = v_restaurant;
  else
    raise exception 'catalog_stock_entity_invalid';
  end if;

  get diagnostics v_rows = row_count;
  if v_rows = 0 then raise exception 'catalog_stock_item_not_found'; end if;
end;
$$;

revoke all on function public.set_catalog_stock_availability(text,uuid,boolean)
  from public, anon;
grant execute on function public.set_catalog_stock_availability(text,uuid,boolean)
  to authenticated;

notify pgrst, 'reload schema';
