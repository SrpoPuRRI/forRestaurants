-- Explicit promotional-price variants. Paid orders use the promotional variant's
-- stored price, and the trigger verifies that the promotion is valid at payment.
create table if not exists public.catalog_promotions (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null default public.current_restaurant_id()
    references public.restaurants(id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  base_variant_id uuid not null,
  promotional_variant_id uuid not null,
  starts_at timestamptz,
  ends_at timestamptz,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, restaurant_id),
  unique (promotional_variant_id),
  foreign key (base_variant_id, restaurant_id)
    references public.variants(id, restaurant_id) on delete restrict,
  foreign key (promotional_variant_id, restaurant_id)
    references public.variants(id, restaurant_id) on delete restrict,
  check (starts_at is null or ends_at is null or ends_at > starts_at)
);
create index if not exists catalog_promotions_restaurant_idx
  on public.catalog_promotions(restaurant_id, enabled, starts_at, ends_at);

alter table public.catalog_promotions enable row level security;
drop policy if exists catalog_promotions_tenant_read on public.catalog_promotions;
create policy catalog_promotions_tenant_read on public.catalog_promotions
  for select to authenticated using (
    restaurant_id = (select public.current_restaurant_id())
  );
drop policy if exists catalog_promotions_admin_manage on public.catalog_promotions;
create policy catalog_promotions_admin_manage on public.catalog_promotions
  for all to authenticated using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.current_role_key()) = 'admin'
  ) with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.current_role_key()) = 'admin'
  );
grant select on public.catalog_promotions to authenticated;
revoke insert, update, delete on public.catalog_promotions from authenticated;

create or replace function public.create_catalog_promotion(
  p_name text,
  p_base_variant_id uuid,
  p_price numeric,
  p_starts_at timestamptz default null,
  p_ends_at timestamptz default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant uuid := public.current_restaurant_id();
  v_variant public.variants%rowtype;
  v_product public.products%rowtype;
  v_promo_variant uuid;
  v_promotion uuid;
  v_name text := nullif(btrim(p_name), '');
begin
  if v_restaurant is null or auth.uid() is null
     or public.current_role_key() <> 'admin' then
    raise exception 'catalog_promotion_permission_denied';
  end if;
  if not exists (
    select 1 from public.restaurants r where r.id = v_restaurant
      and r.catalog_promotions_enabled
  ) then raise exception 'catalog_promotions_disabled'; end if;
  if v_name is null or length(v_name) > 80 then raise exception 'catalog_promotion_name_invalid'; end if;
  if p_price is null or p_price <= 0 or p_price <> round(p_price, 2)
     or p_price * 10 <> trunc(p_price * 10) then
    raise exception 'catalog_promotion_price_invalid';
  end if;
  if p_starts_at is not null and p_ends_at is not null and p_ends_at <= p_starts_at then
    raise exception 'catalog_promotion_dates_invalid';
  end if;
  select v.* into v_variant from public.variants v
  join public.products p on p.id=v.product_id and p.restaurant_id=v.restaurant_id
  where v.id=p_base_variant_id and v.restaurant_id=v_restaurant
    and v.is_active and p.is_active and p.product_kind='standard';
  if not found then raise exception 'catalog_promotion_variant_unavailable'; end if;
  if p_price >= v_variant.price then raise exception 'catalog_promotion_price_must_be_lower'; end if;
  select p.* into v_product from public.products p
  where p.id=v_variant.product_id and p.restaurant_id=v_restaurant;

  insert into public.variants(restaurant_id, product_id, name, price, is_active)
  values(v_restaurant, v_product.id, left('Promo: ' || v_name, 100), p_price, true)
  returning id into v_promo_variant;
  insert into public.variant_locations(restaurant_id, variant_id, location_id, is_available)
  select v_restaurant, v_promo_variant, vl.location_id, true
  from public.variant_locations vl
  where vl.restaurant_id=v_restaurant and vl.variant_id=v_variant.id and vl.is_available;
  if not exists(select 1 from public.variant_locations vl where vl.variant_id=v_promo_variant and vl.restaurant_id=v_restaurant and vl.is_available) then
    delete from public.variants where id=v_promo_variant and restaurant_id=v_restaurant;
    raise exception 'catalog_promotion_variant_has_no_locations';
  end if;
  insert into public.catalog_promotions(
    restaurant_id,name,base_variant_id,promotional_variant_id,starts_at,ends_at
  ) values(v_restaurant,v_name,v_variant.id,v_promo_variant,p_starts_at,p_ends_at)
  returning id into v_promotion;
  return v_promotion;
end;
$$;

create or replace function public.set_catalog_promotion_enabled(
  p_promotion_id uuid, p_enabled boolean
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_restaurant uuid := public.current_restaurant_id(); v_rows integer;
begin
  if v_restaurant is null or auth.uid() is null
     or public.current_role_key() <> 'admin' then
    raise exception 'catalog_promotion_permission_denied';
  end if;
  if p_enabled and not exists(select 1 from public.restaurants r where r.id=v_restaurant and r.catalog_promotions_enabled) then
    raise exception 'catalog_promotions_disabled';
  end if;
  update public.catalog_promotions set enabled=p_enabled
  where id=p_promotion_id and restaurant_id=v_restaurant;
  get diagnostics v_rows = row_count;
  if v_rows=0 then raise exception 'catalog_promotion_not_found'; end if;
end;
$$;

create or replace function public.guard_catalog_promotion_order_item()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(
    select 1 from public.catalog_promotions cp
    join public.restaurants r on r.id=cp.restaurant_id
    where cp.restaurant_id=new.restaurant_id
      and cp.promotional_variant_id=new.variant_id
      and r.catalog_promotions_enabled
      and cp.enabled
      and (cp.starts_at is null or cp.starts_at <= clock_timestamp())
      and (cp.ends_at is null or cp.ends_at > clock_timestamp())
  ) then return new; end if;
  if exists(select 1 from public.catalog_promotions cp where cp.restaurant_id=new.restaurant_id and cp.promotional_variant_id=new.variant_id) then
    raise exception 'catalog_promotion_not_current';
  end if;
  return new;
end;
$$;
drop trigger if exists order_items_validate_catalog_promotion on public.order_items;
create trigger order_items_validate_catalog_promotion
  before insert on public.order_items
  for each row execute function public.guard_catalog_promotion_order_item();

revoke all on function public.create_catalog_promotion(text,uuid,numeric,timestamptz,timestamptz) from public, anon;
grant execute on function public.create_catalog_promotion(text,uuid,numeric,timestamptz,timestamptz) to authenticated;
revoke all on function public.set_catalog_promotion_enabled(uuid,boolean) from public, anon;
grant execute on function public.set_catalog_promotion_enabled(uuid,boolean) to authenticated;
notify pgrst, 'reload schema';
