-- Preserve catalog selections independently in paid orders and protect active orders.

alter table public.products
  add column if not exists last_addons_settings uuid[] not null default '{}'::uuid[];

-- Seed restoration state for restaurants that already have addon links.
update public.products p
set last_addons_settings = coalesce((
  select array_agg(pa.addon_id order by pa.addon_id)
  from public.product_addons pa
  where pa.restaurant_id = p.restaurant_id and pa.product_id = p.id
), '{}'::uuid[]);

-- Bring already-disabled restaurants into the same stored-state model.
delete from public.product_addons pa
using public.restaurants r
where r.id = pa.restaurant_id and not r.catalog_addons_enabled;

-- Paid addon rows already contain immutable name, quantity and price snapshots.
-- Keep those snapshots and detach the optional catalog reference on deletion.
alter table public.order_item_addons
  drop constraint if exists order_item_addons_addon_id_restaurant_id_fkey;
alter table public.order_item_addons
  add constraint order_item_addons_addon_id_restaurant_id_fkey
  foreign key (addon_id, restaurant_id)
  references public.addons(id, restaurant_id) on delete set null (addon_id);

-- Paid item rows already snapshot the variant name and price. Add an explicit
-- promotion label so this history remains readable after catalog deletion.
alter table public.order_items
  add column if not exists promotion_name_snapshot text;
update public.order_items oi
set promotion_name_snapshot = cp.name
from public.catalog_promotions cp
where cp.restaurant_id = oi.restaurant_id
  and cp.promotional_variant_id = oi.variant_id
  and oi.promotion_name_snapshot is null;
alter table public.order_items
  drop constraint if exists order_items_variant_id_restaurant_id_fkey;
alter table public.order_items
  add constraint order_items_variant_id_restaurant_id_fkey
  foreign key (variant_id, restaurant_id)
  references public.variants(id, restaurant_id) on delete set null (variant_id);

create or replace function public.catalog_open_order_uses_addons(
  p_items jsonb,
  p_addon_id uuid default null
)
returns boolean language sql immutable set search_path = '' as $$
  select exists (
    select 1
    from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) item
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(item->'addons') = 'array' then item->'addons' else '[]'::jsonb end
    ) addon
    where p_addon_id is null or addon->>'addon_id' = p_addon_id::text
  );
$$;

create or replace function public.catalog_open_order_uses_promo(
  p_items jsonb,
  p_variant_id uuid default null
)
returns boolean language sql immutable set search_path = '' as $$
  select exists (
    select 1
    from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) item
    where nullif(item->>'variant_id', '') is not null
      and (p_variant_id is null or item->>'variant_id' = p_variant_id::text)
  );
$$;

-- Keep the per-product restoration list synchronized with live relations.
create or replace function public.sync_product_addon_snapshot()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_product_id uuid := coalesce(new.product_id, old.product_id);
        v_restaurant_id uuid := coalesce(new.restaurant_id, old.restaurant_id);
        v_enabled boolean;
begin
  select r.catalog_addons_enabled into v_enabled
  from public.restaurants r where r.id = v_restaurant_id;
  if coalesce(v_enabled, false) then
    update public.products p
    set last_addons_settings = coalesce((
      select array_agg(pa.addon_id order by pa.addon_id)
      from public.product_addons pa
      where pa.restaurant_id = v_restaurant_id and pa.product_id = v_product_id
    ), '{}'::uuid[])
    where p.id = v_product_id and p.restaurant_id = v_restaurant_id;
    if tg_op = 'UPDATE' and old.product_id is distinct from new.product_id then
      update public.products p
      set last_addons_settings = coalesce((
        select array_agg(pa.addon_id order by pa.addon_id)
        from public.product_addons pa
        where pa.restaurant_id = old.restaurant_id and pa.product_id = old.product_id
      ), '{}'::uuid[])
      where p.id = old.product_id and p.restaurant_id = old.restaurant_id;
    end if;
  end if;
  return null;
end;
$$;
drop trigger if exists product_addons_sync_snapshot on public.product_addons;
create trigger product_addons_sync_snapshot
  after insert or update or delete on public.product_addons
  for each row execute function public.sync_product_addon_snapshot();

create or replace function public.guard_product_addon_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_restaurant uuid := coalesce(new.restaurant_id, old.restaurant_id);
        v_enabled boolean;
        v_transition text := current_setting('bnw.catalog_addon_transition', true);
begin
  if v_transition in ('disable', 'restore') then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  select r.catalog_addons_enabled into v_enabled
  from public.restaurants r where r.id = v_restaurant for share;
  if not coalesce(v_enabled, false) then raise exception 'catalog_addons_disabled'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
drop trigger if exists product_addons_guard_feature on public.product_addons;
create trigger product_addons_guard_feature
  before insert or update or delete on public.product_addons
  for each row execute function public.guard_product_addon_write();

-- Lock the restaurant while an open-order item list is being accepted. This
-- serializes edits against feature shutdown and catalog deletion.
create or replace function public.guard_open_order_catalog_items()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_addons_enabled boolean; v_promos_enabled boolean;
begin
  select r.catalog_addons_enabled, r.catalog_promotions_enabled
  into v_addons_enabled, v_promos_enabled
  from public.restaurants r
  where r.id = new.restaurant_id
  for share;
  if not found then raise exception 'restaurant_not_found'; end if;
  if public.catalog_open_order_uses_addons(new.items, null) and not v_addons_enabled then
    raise exception 'catalog_addons_in_use_by_open_order';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(case when jsonb_typeof(new.items) = 'array' then new.items else '[]'::jsonb end) item
    join public.catalog_promotions cp
      on cp.restaurant_id = new.restaurant_id
     and cp.promotional_variant_id::text = item->>'variant_id'
    where not v_promos_enabled
  ) then raise exception 'catalog_promotions_in_use_by_open_order'; end if;
  if v_promos_enabled and exists (
    select 1
    from jsonb_array_elements(case when jsonb_typeof(new.items) = 'array' then new.items else '[]'::jsonb end) item
    join public.catalog_promotions cp
      on cp.restaurant_id = new.restaurant_id
     and cp.promotional_variant_id::text = item->>'variant_id'
    where not cp.enabled
       or (cp.starts_at is not null and cp.starts_at > clock_timestamp())
       or (cp.ends_at is not null and cp.ends_at <= clock_timestamp())
  ) then raise exception 'catalog_promotion_not_current'; end if;
  if v_addons_enabled and exists (
    select 1
    from jsonb_array_elements(case when jsonb_typeof(new.items) = 'array' then new.items else '[]'::jsonb end) item
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(item->'addons') = 'array' then item->'addons' else '[]'::jsonb end
    ) addon
    where not exists (
      select 1 from public.product_addons pa
      where pa.restaurant_id = new.restaurant_id
        and pa.product_id::text = item->>'product_id'
        and pa.addon_id::text = addon->>'addon_id'
    )
  ) then raise exception 'open_order_addon_unavailable_for_product'; end if;
  return new;
end;
$$;
drop trigger if exists open_orders_guard_catalog_items on public.open_orders;
create trigger open_orders_guard_catalog_items
  before insert or update of items on public.open_orders
  for each row when (new.status = 'open')
  execute function public.guard_open_order_catalog_items();

-- Stop feature shutdown while any open order still depends on the feature.
create or replace function public.guard_catalog_feature_shutdown()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.catalog_addons_enabled and not new.catalog_addons_enabled and exists (
    select 1 from public.open_orders o
    where o.restaurant_id = new.id and o.status = 'open'
      and public.catalog_open_order_uses_addons(o.items, null)
  ) then raise exception 'catalog_addons_in_use_by_open_order'; end if;
  if old.catalog_promotions_enabled and not new.catalog_promotions_enabled and exists (
    select 1 from public.open_orders o
    where o.restaurant_id = new.id and o.status = 'open'
      and exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(o.items) = 'array' then o.items else '[]'::jsonb end) item
        join public.catalog_promotions cp
          on cp.restaurant_id = o.restaurant_id
         and cp.promotional_variant_id::text = item->>'variant_id'
      )
  ) then raise exception 'catalog_promotions_in_use_by_open_order'; end if;
  return new;
end;
$$;
drop trigger if exists restaurants_guard_catalog_feature_shutdown on public.restaurants;
create trigger restaurants_guard_catalog_feature_shutdown
  before update of catalog_addons_enabled, catalog_promotions_enabled on public.restaurants
  for each row execute function public.guard_catalog_feature_shutdown();

-- On disable, save current associations before removing only the links. On
-- re-enable, restore those links. Addon catalog rows remain untouched.
create or replace function public.apply_catalog_addon_feature_transition()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_previous_transition text := current_setting('bnw.catalog_addon_transition', true);
begin
  if old.catalog_addons_enabled and not new.catalog_addons_enabled then
    update public.products p
    set last_addons_settings = coalesce((
      select array_agg(pa.addon_id order by pa.addon_id)
      from public.product_addons pa
      where pa.restaurant_id = new.id and pa.product_id = p.id
    ), '{}'::uuid[])
    where p.restaurant_id = new.id;
    perform set_config('bnw.catalog_addon_transition', 'disable', true);
    delete from public.product_addons pa where pa.restaurant_id = new.id;
    perform set_config('bnw.catalog_addon_transition', coalesce(v_previous_transition, ''), true);
  elsif not old.catalog_addons_enabled and new.catalog_addons_enabled then
    perform set_config('bnw.catalog_addon_transition', 'restore', true);
    insert into public.product_addons(restaurant_id, product_id, addon_id)
    select p.restaurant_id, p.id, a.id
    from public.products p
    cross join lateral unnest(p.last_addons_settings) saved(addon_id)
    join public.addons a on a.id = saved.addon_id and a.restaurant_id = p.restaurant_id
    where p.restaurant_id = new.id
    on conflict (product_id, addon_id) do nothing;
    perform set_config('bnw.catalog_addon_transition', coalesce(v_previous_transition, ''), true);
  end if;
  return new;
end;
$$;
drop trigger if exists restaurants_apply_catalog_addon_transition on public.restaurants;
create trigger restaurants_apply_catalog_addon_transition
  after update of catalog_addons_enabled on public.restaurants
  for each row when (old.catalog_addons_enabled is distinct from new.catalog_addons_enabled)
  execute function public.apply_catalog_addon_feature_transition();

-- Atomic addon deletion: refuse active-order references, remove links and
-- restoration IDs, then delete the catalog row. Paid snapshots are detached by FK.
create or replace function public.delete_catalog_addon(p_addon_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_restaurant uuid := public.current_restaurant_id();
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key() <> 'admin' then
    raise exception 'catalog_addon_permission_denied';
  end if;
  perform 1 from public.restaurants r where r.id = v_restaurant for update;
  if not exists (select 1 from public.addons a where a.id = p_addon_id and a.restaurant_id = v_restaurant) then
    raise exception 'catalog_addon_not_found';
  end if;
  if exists (
    select 1 from public.open_orders o
    where o.restaurant_id = v_restaurant and o.status = 'open'
      and public.catalog_open_order_uses_addons(o.items, p_addon_id)
  ) then raise exception 'catalog_addon_in_use_by_open_order'; end if;
  delete from public.product_addons where restaurant_id = v_restaurant and addon_id = p_addon_id;
  update public.products p
  set last_addons_settings = array_remove(p.last_addons_settings, p_addon_id)
  where p.restaurant_id = v_restaurant and p_addon_id = any(p.last_addons_settings);
  delete from public.addons where id = p_addon_id and restaurant_id = v_restaurant;
end;
$$;

-- Promotion pause/delete cannot invalidate active open orders. Paid rows keep
-- immutable variant/promotion snapshots and can outlive the promo/variant rows.
create or replace function public.set_catalog_promotion_enabled(
  p_promotion_id uuid, p_enabled boolean
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_restaurant uuid := public.current_restaurant_id(); v_variant uuid; v_rows integer;
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key() <> 'admin' then
    raise exception 'catalog_promotion_permission_denied';
  end if;
  perform 1 from public.restaurants r where r.id = v_restaurant for update;
  select cp.promotional_variant_id into v_variant
  from public.catalog_promotions cp where cp.id = p_promotion_id and cp.restaurant_id = v_restaurant for update;
  if not found then raise exception 'catalog_promotion_not_found'; end if;
  if p_enabled and not exists(select 1 from public.restaurants r where r.id=v_restaurant and r.catalog_promotions_enabled) then
    raise exception 'catalog_promotions_disabled';
  end if;
  if not p_enabled and exists (
    select 1 from public.open_orders o where o.restaurant_id = v_restaurant and o.status = 'open'
      and public.catalog_open_order_uses_promo(o.items, v_variant)
  ) then raise exception 'catalog_promotion_in_use_by_open_order'; end if;
  update public.catalog_promotions set enabled = p_enabled
  where id = p_promotion_id and restaurant_id = v_restaurant;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then raise exception 'catalog_promotion_not_found'; end if;
end;
$$;

create or replace function public.delete_catalog_promotion(p_promotion_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_restaurant uuid := public.current_restaurant_id(); v_variant uuid;
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key() <> 'admin' then
    raise exception 'catalog_promotion_permission_denied';
  end if;
  perform 1 from public.restaurants r where r.id = v_restaurant for update;
  select cp.promotional_variant_id into v_variant
  from public.catalog_promotions cp where cp.id = p_promotion_id and cp.restaurant_id = v_restaurant for update;
  if not found then raise exception 'catalog_promotion_not_found'; end if;
  if exists (
    select 1 from public.open_orders o where o.restaurant_id = v_restaurant and o.status = 'open'
      and public.catalog_open_order_uses_promo(o.items, v_variant)
  ) then raise exception 'catalog_promotion_in_use_by_open_order'; end if;
  if exists (
    select 1 from public.catalog_promotions cp
    where cp.restaurant_id = v_restaurant and cp.id <> p_promotion_id and cp.base_variant_id = v_variant
  ) then raise exception 'catalog_promotion_is_base_for_another_promotion'; end if;
  delete from public.catalog_promotions where id = p_promotion_id and restaurant_id = v_restaurant;
  delete from public.variants where id = v_variant and restaurant_id = v_restaurant;
end;
$$;

-- Capture immutable promotion labels on paid items.
create or replace function public.guard_catalog_promotion_order_item()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  select cp.name into v_name
  from public.catalog_promotions cp
  join public.restaurants r on r.id = cp.restaurant_id
  where cp.restaurant_id = new.restaurant_id
    and cp.promotional_variant_id = new.variant_id
    and r.catalog_promotions_enabled and cp.enabled
    and (cp.starts_at is null or cp.starts_at <= clock_timestamp())
    and (cp.ends_at is null or cp.ends_at > clock_timestamp());
  if found then
    new.promotion_name_snapshot := v_name;
    return new;
  end if;
  if exists(select 1 from public.catalog_promotions cp where cp.restaurant_id = new.restaurant_id and cp.promotional_variant_id = new.variant_id) then
    raise exception 'catalog_promotion_not_current';
  end if;
  return new;
end;
$$;

-- Permit only the FK's catalog-reference detach while preserving every paid
-- snapshot field. All other updates and deletes remain rejected.
create or replace function public.reject_paid_order_detail_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE'
     and tg_table_name = 'order_item_addons'
     and old.addon_id is not null and new.addon_id is null
     and (to_jsonb(new) - 'addon_id') = (to_jsonb(old) - 'addon_id') then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and tg_table_name = 'order_items'
     and old.variant_id is not null and new.variant_id is null
     and (to_jsonb(new) - 'variant_id') = (to_jsonb(old) - 'variant_id') then
    return new;
  end if;
  raise exception 'Paid order details are immutable';
end;
$$;

revoke all on function public.catalog_open_order_uses_addons(jsonb,uuid) from public, anon, authenticated;
revoke all on function public.catalog_open_order_uses_promo(jsonb,uuid) from public, anon, authenticated;
revoke all on function public.sync_product_addon_snapshot() from public, anon, authenticated;
revoke all on function public.guard_product_addon_write() from public, anon, authenticated;
revoke all on function public.guard_open_order_catalog_items() from public, anon, authenticated;
revoke all on function public.guard_catalog_feature_shutdown() from public, anon, authenticated;
revoke all on function public.apply_catalog_addon_feature_transition() from public, anon, authenticated;
revoke all on function public.guard_catalog_promotion_order_item() from public, anon, authenticated;
revoke all on function public.reject_paid_order_detail_mutation() from public, anon, authenticated;
revoke all on function public.delete_catalog_addon(uuid) from public, anon;
grant execute on function public.delete_catalog_addon(uuid) to authenticated;
revoke all on function public.delete_catalog_promotion(uuid) from public, anon;
grant execute on function public.delete_catalog_promotion(uuid) to authenticated;
notify pgrst, 'reload schema';
