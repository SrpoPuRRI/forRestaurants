-- Full promotion definitions and immutable order snapshots. The former
-- catalog_promotions table remains only for compatibility with paid history.

alter table public.restaurants
  add column if not exists catalog_promotion_codes jsonb not null default '[]'::jsonb,
  add column if not exists catalog_promotions_per_order smallint not null default 1;
alter table public.restaurants drop constraint if exists restaurants_catalog_promotion_codes_shape;
alter table public.restaurants add constraint restaurants_catalog_promotion_codes_shape check (jsonb_typeof(catalog_promotion_codes)='array');
alter table public.restaurants drop constraint if exists restaurants_catalog_promotions_per_order_range;
alter table public.restaurants add constraint restaurants_catalog_promotions_per_order_range check (catalog_promotions_per_order between 1 and 6);

create table if not exists public.catalog_promotion_definitions (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  name text not null check (btrim(name)<>'' and length(name)<=100),
  note text not null default '' check (length(note)<=2000),
  rule jsonb not null check (jsonb_typeof(rule)='object'),
  max_claims_per_order integer not null default 1 check (max_claims_per_order between 1 and 100),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(id,restaurant_id)
);
create index if not exists catalog_promotion_definitions_restaurant_idx on public.catalog_promotion_definitions(restaurant_id,enabled,created_at desc);
alter table public.catalog_promotion_definitions enable row level security;
drop policy if exists catalog_promotion_definitions_read on public.catalog_promotion_definitions;
create policy catalog_promotion_definitions_read on public.catalog_promotion_definitions for select to authenticated using (restaurant_id=(select public.current_restaurant_id()));
revoke all on public.catalog_promotion_definitions from anon,authenticated;
grant select on public.catalog_promotion_definitions to authenticated;

alter table public.order_items add column if not exists promotion_id_snapshot uuid, add column if not exists promotion_rule_snapshot jsonb, add column if not exists promotion_claim_id_snapshot uuid, add column if not exists promotion_authorized_by_admin_id uuid;
create table if not exists public.order_promotion_claims (
  id uuid primary key default gen_random_uuid(), restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  order_id uuid not null, promotion_id_snapshot uuid, promotion_name_snapshot text not null,
  rule_snapshot jsonb not null, claim_id_snapshot uuid not null, discount_amount numeric(12,2) not null check(discount_amount>=0),
  coupon_code_snapshot text, authorized_by_admin_id uuid, created_at timestamptz not null default now(), unique(restaurant_id,order_id,claim_id_snapshot),
  foreign key(order_id,restaurant_id) references public.orders(id,restaurant_id) on delete restrict
);
create index if not exists order_promotion_claims_order_idx on public.order_promotion_claims(restaurant_id,order_id);
alter table public.order_promotion_claims enable row level security;
drop policy if exists order_promotion_claims_read on public.order_promotion_claims;
create policy order_promotion_claims_read on public.order_promotion_claims for select to authenticated using(restaurant_id=(select public.current_restaurant_id()));
revoke all on public.order_promotion_claims from anon,authenticated;
grant select on public.order_promotion_claims to authenticated;

create table if not exists public.order_promotion_authorizations (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  claim_id uuid not null,
  promotion_id uuid not null,
  open_order_id uuid not null,
  authorized_by_admin_id uuid not null,
  authorized_at timestamptz not null default clock_timestamp(),
  consumed_order_id uuid,
  primary key(restaurant_id,claim_id),
  foreign key(open_order_id,restaurant_id) references public.open_orders(id,restaurant_id) on delete cascade
);
alter table public.order_promotion_authorizations enable row level security;
revoke all on public.order_promotion_authorizations from public,anon,authenticated;

create or replace function public.catalog_authorize_arbitrary_promotion(p_open_order_id uuid,p_promotion_id uuid,p_claim_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_restaurant uuid:=public.current_restaurant_id(); v_admin uuid:=auth.uid(); v_authorized uuid;
begin
  if v_restaurant is null or v_admin is null or public.current_role_key()<>'admin' or not public.current_has_permission('orders') then raise exception 'catalog_promotion_permission_denied'; end if;
  if coalesce((auth.jwt()->>'auth_time')::bigint,0)<extract(epoch from clock_timestamp())::bigint-180 then raise exception 'catalog_promotion_admin_reauthentication_required'; end if;
  if not exists(select 1 from public.open_orders o where o.id=p_open_order_id and o.restaurant_id=v_restaurant and o.status='open') then raise exception 'catalog_promotion_order_not_open'; end if;
  if not exists(select 1 from public.catalog_promotion_definitions p where p.id=p_promotion_id and p.restaurant_id=v_restaurant and p.enabled and exists(select 1 from jsonb_array_elements(p.rule->'conditions') c where c->>'type'='arbitrary')) then raise exception 'catalog_promotion_not_current'; end if;
  insert into public.order_promotion_authorizations(restaurant_id,claim_id,promotion_id,open_order_id,authorized_by_admin_id)
  values(v_restaurant,p_claim_id,p_promotion_id,p_open_order_id,v_admin)
  on conflict(restaurant_id,claim_id) do update set promotion_id=excluded.promotion_id,open_order_id=excluded.open_order_id,authorized_by_admin_id=excluded.authorized_by_admin_id,authorized_at=clock_timestamp(),consumed_order_id=null
  where public.order_promotion_authorizations.consumed_order_id is null
  returning authorized_by_admin_id into v_authorized;
  if v_authorized is null then raise exception 'catalog_promotion_claim_already_consumed'; end if;
  return v_authorized;
end; $$;

-- Detect references by catalog identity, not by fuzzy JSON text matches.
create or replace function public.catalog_promotion_rule_references(p_rule jsonb,p_kind text,p_object_id uuid,p_product_id uuid default null)
returns boolean language sql immutable set search_path='' as $$
with item_refs as (
  select value item from jsonb_array_elements(coalesce(p_rule #> '{primary,items}','[]'::jsonb))
  union all
  select value item from jsonb_array_elements(coalesce(p_rule #> '{primary,buy}','[]'::jsonb)) where p_rule #>> '{primary,type}'='bcgc'
  union all
  select value item from jsonb_array_elements(case when p_rule #>> '{primary,type}'='bcgc' and p_rule #>> '{primary,get,type}' in('bundle','discount_each') then coalesce(p_rule #> '{primary,get,items}','[]'::jsonb) else '[]'::jsonb end)
)
select case
  when p_kind='product' then exists(select 1 from item_refs i where i.item->>'product_id'=p_object_id::text)
  when p_kind='variant' then exists(select 1 from item_refs i where i.item->>'variant_id'=p_object_id::text)
  when p_kind='addon' then exists(select 1 from item_refs i cross join lateral jsonb_array_elements(coalesce(i.item->'addons','[]'::jsonb)) a where a->>'addon_id'=p_object_id::text)
  when p_kind='product_addon' then exists(select 1 from item_refs i cross join lateral jsonb_array_elements(coalesce(i.item->'addons','[]'::jsonb)) a where i.item->>'product_id'=p_product_id::text and a->>'addon_id'=p_object_id::text)
  else false
end;
$$;

create or replace function public.guard_catalog_promotion_dependency_mutation()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_restaurant uuid;
  v_object uuid;
  v_product uuid;
  v_kind text;
  v_transition text:=current_setting('bnw.catalog_addon_transition',true);
begin
  if tg_table_name='product_addons' then
    if v_transition in('disable','restore') then if tg_op='DELETE' then return old; else return new; end if; end if;
    v_restaurant:=old.restaurant_id; v_object:=old.addon_id; v_product:=old.product_id; v_kind:='product_addon';
  elsif tg_table_name='products' then
    if tg_op='UPDATE' and (not old.is_active or new.is_active) then return new; end if;
    v_restaurant:=old.restaurant_id; v_object:=old.id; v_kind:='product';
  elsif tg_table_name='variants' then
    if tg_op='UPDATE' and (not old.is_active or new.is_active) then return new; end if;
    v_restaurant:=old.restaurant_id; v_object:=old.id; v_kind:='variant';
  elsif tg_table_name='addons' then
    if tg_op='UPDATE' and (not old.is_active or new.is_active) then return new; end if;
    v_restaurant:=old.restaurant_id; v_object:=old.id; v_kind:='addon';
  else
    return new;
  end if;
  perform 1 from public.restaurants where id=v_restaurant for update;
  if exists(
    select 1 from public.catalog_promotion_definitions cp
    where cp.restaurant_id=v_restaurant
      and public.catalog_promotion_rule_references(cp.rule,v_kind,v_object,v_product)
      and exists(select 1 from public.open_orders o cross join lateral jsonb_array_elements(case when jsonb_typeof(o.items)='array' then o.items else '[]'::jsonb end) i
        where o.restaurant_id=v_restaurant and o.status='open' and i->>'promotion_id'=cp.id::text)
  ) then raise exception 'catalog_promotion_in_use_by_open_order'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end; $$;

drop trigger if exists products_guard_promotion_dependencies on public.products;
create trigger products_guard_promotion_dependencies before update of is_active or delete on public.products for each row execute function public.guard_catalog_promotion_dependency_mutation();
drop trigger if exists variants_guard_promotion_dependencies on public.variants;
create trigger variants_guard_promotion_dependencies before update of is_active or delete on public.variants for each row execute function public.guard_catalog_promotion_dependency_mutation();
drop trigger if exists addons_guard_promotion_dependencies on public.addons;
create trigger addons_guard_promotion_dependencies before update of is_active or delete on public.addons for each row execute function public.guard_catalog_promotion_dependency_mutation();
drop trigger if exists product_addons_guard_promotion_dependencies on public.product_addons;
create trigger product_addons_guard_promotion_dependencies before update or delete on public.product_addons for each row execute function public.guard_catalog_promotion_dependency_mutation();

revoke all on function public.catalog_promotion_rule_references(jsonb,text,uuid,uuid) from public,anon,authenticated;
revoke all on function public.guard_catalog_promotion_dependency_mutation() from public,anon,authenticated;

revoke all on function public.catalog_authorize_arbitrary_promotion(uuid,uuid,uuid) from public,anon;
grant execute on function public.catalog_authorize_arbitrary_promotion(uuid,uuid,uuid) to authenticated;

create or replace function public.catalog_promotion_rule_valid(p_rule jsonb)
returns boolean language plpgsql volatile set search_path='' as $$
declare
  v_type text:=p_rule #>> '{primary,type}'; v_condition jsonb; v_item jsonb; v_count integer;
  v_get_type text:=p_rule #>> '{primary,get,type}'; v_min integer; v_max integer; v_value numeric;
begin
  if coalesce(jsonb_typeof(p_rule),'')<>'object' or coalesce(jsonb_typeof(p_rule->'conditions'),'')<>'array' or coalesce(jsonb_typeof(p_rule->'primary'),'')<>'object' or coalesce(v_type,'') not in('cartwide','fixed_bundle','bcgc') then return false; end if;
  v_count:=jsonb_array_length(p_rule->'conditions');
  if exists(select 1 from jsonb_array_elements(p_rule->'conditions') c where coalesce(c->>'type','') not in('arbitrary','coupon','period','weekday','daily_window')) then return false; end if;
  if (select count(*) from jsonb_array_elements(p_rule->'conditions') c where c->>'type'='coupon')>1 then return false; end if;
  if exists(select 1 from jsonb_array_elements(p_rule->'conditions') c where c->>'type'='arbitrary') and v_count<>1 then return false; end if;
  if v_type='cartwide' and (coalesce((p_rule #>> '{primary,threshold}')::numeric,0)<=0 or coalesce((p_rule #>> '{primary,discount,value}')::numeric,0)<=0 or coalesce(p_rule #>> '{primary,discount,type}','') not in('amount','percent') or (p_rule #>> '{primary,discount,type}'='percent' and coalesce((p_rule #>> '{primary,discount,value}')::numeric,0)>100)) then return false; end if;
  if v_type='fixed_bundle' and (coalesce(jsonb_typeof(p_rule #> '{primary,items}'),'')<>'array' or jsonb_array_length(p_rule #> '{primary,items}')=0 or coalesce((p_rule #>> '{primary,price}')::numeric,-1)<0) then return false; end if;
  if v_type='bcgc' and (coalesce(jsonb_typeof(p_rule #> '{primary,buy}'),'')<>'array' or jsonb_array_length(p_rule #> '{primary,buy}')=0 or coalesce(v_get_type,'') not in('bundle','discount_all','discount_each')) then return false; end if;
  for v_condition in select value from jsonb_array_elements(p_rule->'conditions') loop
    if v_condition->>'type'='coupon' and nullif(v_condition->>'code_id','') is null then return false; end if;
    if v_condition->>'type'='period' and (nullif(v_condition->>'starts_at','') is null or nullif(v_condition->>'ends_at','') is null or (v_condition->>'starts_at')::timestamptz<clock_timestamp()+interval '5 minutes' or (v_condition->>'ends_at')::timestamptz<(v_condition->>'starts_at')::timestamptz+interval '20 minutes') then return false; end if;
    if v_condition->>'type'='weekday' and (coalesce(jsonb_typeof(v_condition->'days'),'')<>'array' or jsonb_array_length(v_condition->'days')=0 or exists(select 1 from jsonb_array_elements_text(v_condition->'days') d where d::integer not between 0 and 6)) then return false; end if;
    if v_condition->>'type'='daily_window' and (coalesce(v_condition->>'starts_at','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(v_condition->>'ends_at','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or v_condition->>'starts_at'=v_condition->>'ends_at') then return false; end if;
  end loop;
  if v_type='fixed_bundle' then for v_item in select value from jsonb_array_elements(p_rule #> '{primary,items}') loop
    if nullif(v_item->>'product_id','') is null or nullif(v_item->>'variant_id','') is null or coalesce((v_item->>'quantity')::integer,0)<1 or (v_item ? 'addons' and coalesce(jsonb_typeof(v_item->'addons'),'')<>'array') then return false; end if;
  end loop; end if;
  if v_type='bcgc' then
    for v_item in select value from jsonb_array_elements(p_rule #> '{primary,buy}') loop
      v_min:=coalesce((v_item->>'min_quantity')::integer,0); v_max:=coalesce((v_item->>'max_quantity')::integer,0);
      if nullif(v_item->>'product_id','') is null or v_min<1 or v_max<v_min then return false; end if;
    end loop;
    if v_get_type='bundle' then
      if coalesce(jsonb_typeof(p_rule #> '{primary,get,items}'),'')<>'array' or jsonb_array_length(p_rule #> '{primary,get,items}')=0 or coalesce((p_rule #>> '{primary,get,price}')::numeric,-1)<0 then return false; end if;
      for v_item in select value from jsonb_array_elements(p_rule #> '{primary,get,items}') loop
        if nullif(v_item->>'product_id','') is null or nullif(v_item->>'variant_id','') is null or coalesce((v_item->>'quantity')::integer,0)<1 then return false; end if;
      end loop;
    elsif v_get_type='discount_all' then
      v_value:=coalesce((p_rule #>> '{primary,get,value}')::numeric,0);
      if coalesce(p_rule #>> '{primary,get,discount_type}','') not in('amount','percent') or v_value<=0 or (p_rule #>> '{primary,get,discount_type}'='percent' and v_value>100) then return false; end if;
    elsif v_get_type='discount_each' then
      if coalesce(jsonb_typeof(p_rule #> '{primary,get,items}'),'')<>'array' or jsonb_array_length(p_rule #> '{primary,get,items}')=0 then return false; end if;
      for v_item in select value from jsonb_array_elements(p_rule #> '{primary,get,items}') loop
        v_value:=coalesce((v_item->>'value')::numeric,0);
        if nullif(v_item->>'product_id','') is null or coalesce(v_item->>'discount_type','') not in('amount','percent') or v_value<=0 or (v_item->>'discount_type'='percent' and v_value>100) or (v_item ? 'addons' and coalesce(jsonb_typeof(v_item->'addons'),'')<>'array') then return false; end if;
        if not exists(select 1 from jsonb_array_elements(p_rule #> '{primary,buy}') b where b->>'product_id'=v_item->>'product_id') then return false; end if;
      end loop;
    end if;
  end if;
  return true;
exception when others then return false;
end; $$;
create or replace function public.catalog_promotion_addon_sets_equal(p_expected jsonb,p_actual jsonb)
returns boolean language sql immutable set search_path='' as $$
  select jsonb_typeof(coalesce(p_expected,'[]'::jsonb))='array'
     and jsonb_typeof(coalesce(p_actual,'[]'::jsonb))='array'
     and jsonb_array_length(coalesce(p_expected,'[]'::jsonb))=jsonb_array_length(coalesce(p_actual,'[]'::jsonb))
     and not exists(
       select 1 from jsonb_array_elements(coalesce(p_expected,'[]'::jsonb)) e
       where not exists(select 1 from jsonb_array_elements(coalesce(p_actual,'[]'::jsonb)) a
         where a->>'addon_id'=e->>'addon_id'
           and coalesce((a->>'quantity')::integer,1)=coalesce((e->>'quantity')::integer,1))
     );
$$;

create or replace function public.catalog_promotion_bundle_complete(p_items jsonb,p_promotion uuid,p_claim uuid,p_specs jsonb)
returns boolean language sql immutable set search_path='' as $$
  select (select count(*) from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) i
          where i->>'promotion_id'=p_promotion::text and i->>'promotion_claim_id'=p_claim::text and i->>'promotion_part'='get_product')
         = jsonb_array_length(coalesce(p_specs,'[]'::jsonb))
     and not exists(select 1 from jsonb_array_elements(coalesce(p_specs,'[]'::jsonb)) s
       where not exists(select 1 from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) i
         where i->>'promotion_id'=p_promotion::text and i->>'promotion_claim_id'=p_claim::text and i->>'promotion_part'='get_product'
           and i->>'product_id'=s->>'product_id' and i->>'variant_id'=s->>'variant_id'
           and coalesce((i->>'quantity')::integer,1)=coalesce((s->>'quantity')::integer,1)
           and public.catalog_promotion_addon_sets_equal(s->'addons',i->'addons')));
$$;

create or replace function public.guard_catalog_promotion_order_item()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_marker jsonb; v_promotion uuid; v_claim uuid; v_part text; v_coupon text; v_source_open_order uuid; v_authorized_by uuid;
  v_promo public.catalog_promotion_definitions%rowtype; v_items jsonb; v_calc jsonb; v_limit smallint;
  v_location uuid; v_required jsonb; v_discount_used numeric(12,2):=0; v_expected_discount numeric(12,2);
begin
  if new.concept is not null and left(new.concept,13)='__BNW_PROMO__' then
    begin v_marker:=substring(new.concept from 14)::jsonb; exception when others then raise exception 'catalog_promotion_claim_invalid'; end;
    v_promotion:=(v_marker->>'promotion_id')::uuid; v_claim:=(v_marker->>'claim_id')::uuid; v_part:=v_marker->>'part'; v_coupon:=v_marker->>'coupon_code'; v_source_open_order:=nullif(v_marker->>'source_open_order_id','')::uuid;
    select * into v_promo from public.catalog_promotion_definitions cp where cp.id=v_promotion and cp.restaurant_id=new.restaurant_id for share;
    if not found or not v_promo.enabled or not exists(select 1 from public.restaurants r where r.id=new.restaurant_id and r.catalog_promotions_enabled) then raise exception 'catalog_promotion_not_current'; end if;
    if (v_part='discount' and new.line_kind<>'expense') or (v_part='get_product' and new.line_kind<>'product') then raise exception 'catalog_promotion_claim_invalid'; end if;
    if v_part='get_product' and not exists(select 1 from public.products p where p.id=new.product_id and p.restaurant_id=new.restaurant_id and p.product_kind='standard') then raise exception 'catalog_promotion_get_item_invalid'; end if;
    if public.catalog_promotion_invalidation_reason(v_promotion) is not null then raise exception 'catalog_promotion_invalidated'; end if;
    if exists(select 1 from jsonb_array_elements(coalesce(v_promo.rule->'conditions','[]'::jsonb)) c where c->>'type'='arbitrary') then
      select a.authorized_by_admin_id into v_authorized_by from public.order_promotion_authorizations a
      where a.restaurant_id=new.restaurant_id and a.claim_id=v_claim and a.promotion_id=v_promotion and a.open_order_id=v_source_open_order and a.consumed_order_id is null;
      if v_authorized_by is null then raise exception 'catalog_promotion_admin_authorization_required'; end if;
    end if;
    v_location:=nullif(current_setting('bnw.promotion_location',true),'')::uuid;
    if v_part='discount' then
      select coalesce(jsonb_agg(jsonb_build_object('product_id',i.product_id,'variant_id',i.variant_id,'quantity',i.quantity,
        'addons',coalesce((select jsonb_agg(jsonb_build_object('addon_id',a.addon_id,'quantity',a.quantity)) from public.order_item_addons a where a.order_item_id=i.id),'[]'::jsonb),
        'promotion_id',i.promotion_id_snapshot::text,'promotion_claim_id',i.promotion_claim_id_snapshot::text,
        'promotion_part',case when i.promotion_id_snapshot is not null then 'get_product' else '' end)), '[]'::jsonb)
      into v_items from public.order_items i where i.order_id=new.order_id and i.restaurant_id=new.restaurant_id and i.line_kind='product';
      v_calc:=public.catalog_promotion_compute(new.restaurant_id,v_location,v_promo.rule,v_items,v_coupon);
      if not coalesce((v_calc->>'eligible')::boolean,false) then raise exception 'catalog_promotion_claim_invalid'; end if;
      select coalesce(sum(abs(i.line_total)),0)::numeric(12,2) into v_discount_used
      from public.order_items i where i.order_id=new.order_id and i.restaurant_id=new.restaurant_id
        and i.promotion_rule_snapshot->>'part'='discount';
      v_expected_discount:=least((v_calc->>'discount')::numeric,greatest(0,(v_calc->>'total')::numeric-v_discount_used));
      if round(abs(new.line_total),2)<>round(v_expected_discount,2) or v_expected_discount<=0 then raise exception 'catalog_promotion_claim_invalid'; end if;
      if v_promo.rule #>> '{primary,type}'='bcgc' and v_promo.rule #>> '{primary,get,type}'='bundle'
         and not public.catalog_promotion_bundle_complete(v_items,v_promotion,v_claim,v_promo.rule #> '{primary,get,items}') then raise exception 'catalog_promotion_get_bundle_incomplete'; end if;
      select catalog_promotions_per_order into v_limit from public.restaurants where id=new.restaurant_id;
      if v_limit<6 and (select count(*) from public.order_items i where i.order_id=new.order_id and i.restaurant_id=new.restaurant_id and i.promotion_rule_snapshot->>'part'='discount')>=v_limit then raise exception 'catalog_promotions_limit_reached'; end if;
      if (select count(*) from public.order_items i where i.order_id=new.order_id and i.restaurant_id=new.restaurant_id and i.promotion_id_snapshot=v_promotion and i.promotion_rule_snapshot->>'part'='discount')>=v_promo.max_claims_per_order then raise exception 'catalog_promotion_claim_limit_reached'; end if;
    elsif v_part='get_product' then
      if not exists(select 1 from jsonb_array_elements(coalesce(v_promo.rule #> '{primary,get,items}','[]'::jsonb)) r
        where r->>'product_id'=new.product_id::text and r->>'variant_id'=new.variant_id::text and coalesce((r->>'quantity')::integer,1)=new.quantity
          and public.catalog_promotion_addon_sets_equal(r->'addons',v_marker->'addons')) then raise exception 'catalog_promotion_get_item_invalid'; end if;
    else raise exception 'catalog_promotion_claim_invalid'; end if;
    new.promotion_name_snapshot:=v_promo.name; new.promotion_id_snapshot:=v_promotion; new.promotion_claim_id_snapshot:=v_claim; new.promotion_authorized_by_admin_id:=v_authorized_by;
    new.promotion_rule_snapshot:=v_promo.rule||jsonb_build_object('part',v_part,'coupon_code',v_coupon,'claim_id',v_claim);
    new.concept:='Promoción: '||v_promo.name;
    return new;
  end if;
  -- Preserve validation for legacy discounted-price variants.
  if exists(select 1 from public.catalog_promotions cp join public.restaurants r on r.id=cp.restaurant_id
    where cp.restaurant_id=new.restaurant_id and cp.promotional_variant_id=new.variant_id and r.catalog_promotions_enabled and cp.enabled
      and (cp.starts_at is null or cp.starts_at<=clock_timestamp()) and (cp.ends_at is null or cp.ends_at>clock_timestamp())) then return new; end if;
  if exists(select 1 from public.catalog_promotions cp where cp.restaurant_id=new.restaurant_id and cp.promotional_variant_id=new.variant_id) then raise exception 'catalog_promotion_not_current'; end if;
  return new;
end; $$;
drop trigger if exists order_items_validate_catalog_promotion on public.order_items;
create trigger order_items_validate_catalog_promotion before insert on public.order_items for each row execute function public.guard_catalog_promotion_order_item();

create or replace function public.catalog_validate_open_order_promotions(p_restaurant uuid,p_location uuid,p_items jsonb,p_open_order_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_item jsonb; v_promo public.catalog_promotion_definitions%rowtype; v_calc jsonb; v_claims integer:=0; v_per smallint; v_total numeric:=0; v_expected_discount numeric(12,2);
begin
  select catalog_promotions_per_order into v_per from public.restaurants where id=p_restaurant;
  if exists(select 1 from jsonb_array_elements(p_items) i where i->>'promotion_id' is not null
      and (coalesce(i->>'promotion_part','') not in('discount','get_product') or i->>'promotion_claim_id' is null)) then raise exception 'catalog_promotion_claim_invalid'; end if;
  if (select count(*) from jsonb_array_elements(p_items) i where i->>'promotion_part'='discount')<>
     (select count(distinct i->>'promotion_claim_id') from jsonb_array_elements(p_items) i where i->>'promotion_part'='discount') then raise exception 'catalog_promotion_claim_invalid'; end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if coalesce(v_item->>'promotion_part','')<>'discount' then continue; end if;
    v_claims:=v_claims+1;
    select * into v_promo from public.catalog_promotion_definitions where id=(v_item->>'promotion_id')::uuid and restaurant_id=p_restaurant and enabled;
    if not found or public.catalog_promotion_invalidation_reason(v_promo.id) is not null then raise exception 'catalog_promotion_invalidated'; end if;
    if (select count(*) from jsonb_array_elements(p_items) i where i->>'promotion_id'=v_promo.id::text and i->>'promotion_part'='discount')>v_promo.max_claims_per_order then raise exception 'catalog_promotion_claim_limit_reached'; end if;
    v_calc:=public.catalog_promotion_compute(p_restaurant,p_location,v_promo.rule,p_items,v_item->>'promotion_coupon_code');
    v_expected_discount:=least((v_calc->>'discount')::numeric,greatest(0,(v_calc->>'total')::numeric-v_total));
    if not coalesce((v_calc->>'eligible')::boolean,false) or v_expected_discount<=0 or round((v_item->>'manual_amount')::numeric,2)<>round(v_expected_discount,2) then raise exception 'catalog_promotion_claim_invalid'; end if;
    if v_promo.rule #>> '{primary,type}'='bcgc' and v_promo.rule #>> '{primary,get,type}'='bundle'
       and not public.catalog_promotion_bundle_complete(p_items,v_promo.id,(v_item->>'promotion_claim_id')::uuid,v_promo.rule #> '{primary,get,items}') then raise exception 'catalog_promotion_get_bundle_incomplete'; end if;
    if exists(select 1 from jsonb_array_elements(coalesce(v_promo.rule->'conditions','[]'::jsonb)) c where c->>'type'='arbitrary')
       and not exists(select 1 from public.order_promotion_authorizations a where a.restaurant_id=p_restaurant and a.claim_id=(v_item->>'promotion_claim_id')::uuid and a.promotion_id=v_promo.id and a.open_order_id=p_open_order_id and a.consumed_order_id is null) then raise exception 'catalog_promotion_admin_authorization_required'; end if;
    v_total:=v_total+(v_item->>'manual_amount')::numeric;
  end loop;
  if exists(select 1 from jsonb_array_elements(p_items) i where i->>'promotion_part'='get_product'
      and not exists(select 1 from jsonb_array_elements(p_items) d where d->>'promotion_part'='discount' and d->>'promotion_id'=i->>'promotion_id' and d->>'promotion_claim_id'=i->>'promotion_claim_id')) then raise exception 'catalog_promotion_claim_invalid'; end if;
  if v_per<6 and v_claims>v_per then raise exception 'catalog_promotions_limit_reached'; end if;
  if v_total>0 and not exists(select 1 from public.restaurants where id=p_restaurant and catalog_promotions_enabled) then raise exception 'catalog_promotions_disabled'; end if;
end; $$;

create or replace function public.guard_open_order_catalog_items()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_addons_enabled boolean; v_promos_enabled boolean;
begin
  select r.catalog_addons_enabled,r.catalog_promotions_enabled into v_addons_enabled,v_promos_enabled from public.restaurants r where r.id=new.restaurant_id for share;
  if not found then raise exception 'restaurant_not_found'; end if;
  if public.catalog_open_order_uses_addons(new.items,null) and not v_addons_enabled then raise exception 'catalog_addons_in_use_by_open_order'; end if;
  if exists(select 1 from jsonb_array_elements(new.items) i where i->>'promotion_id' is not null) then
    if not v_promos_enabled then raise exception 'catalog_promotions_in_use_by_open_order'; end if;
    perform public.catalog_validate_open_order_promotions(new.restaurant_id,new.location_id,new.items,new.id);
  end if;
  if v_promos_enabled and exists(select 1 from jsonb_array_elements(new.items) i join public.catalog_promotions cp on cp.restaurant_id=new.restaurant_id and cp.promotional_variant_id::text=i->>'variant_id' where not cp.enabled or (cp.starts_at is not null and cp.starts_at>clock_timestamp()) or (cp.ends_at is not null and cp.ends_at<=clock_timestamp())) then raise exception 'catalog_promotion_not_current'; end if;
  if v_addons_enabled and exists(select 1 from jsonb_array_elements(new.items) i cross join lateral jsonb_array_elements(case when jsonb_typeof(i->'addons')='array' then i->'addons' else '[]'::jsonb end) ad where not exists(select 1 from public.product_addons pa where pa.restaurant_id=new.restaurant_id and pa.product_id::text=i->>'product_id' and pa.addon_id::text=ad->>'addon_id')) then raise exception 'open_order_addon_unavailable_for_product'; end if;
  delete from public.order_promotion_authorizations a
  where a.restaurant_id=new.restaurant_id and a.open_order_id=new.id
    and a.consumed_order_id is null
    and not exists(select 1 from jsonb_array_elements(case when jsonb_typeof(new.items)='array' then new.items else '[]'::jsonb end) i
      where i->>'promotion_id'=a.promotion_id::text and i->>'promotion_claim_id'=a.claim_id::text);
  return new;
end; $$;
drop trigger if exists open_orders_guard_catalog_items on public.open_orders;
create trigger open_orders_guard_catalog_items before insert or update of items on public.open_orders for each row when(new.status='open') execute function public.guard_open_order_catalog_items();

create or replace function public.guard_catalog_feature_shutdown()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.catalog_addons_enabled and not new.catalog_addons_enabled and exists(
    select 1 from public.open_orders o cross join lateral jsonb_array_elements(o.items) i
    join public.catalog_promotion_definitions cp on cp.restaurant_id=o.restaurant_id and cp.id=(i->>'promotion_id')::uuid
    where o.restaurant_id=new.id and o.status='open' and cp.rule::text like '%addon_id%'
  ) then raise exception 'catalog_addons_in_use_by_open_order'; end if;
  if old.catalog_addons_enabled and not new.catalog_addons_enabled and exists(select 1 from public.open_orders o where o.restaurant_id=new.id and o.status='open' and public.catalog_open_order_uses_addons(o.items,null)) then raise exception 'catalog_addons_in_use_by_open_order'; end if;
  if old.catalog_promotions_enabled and not new.catalog_promotions_enabled and exists(select 1 from public.open_orders o cross join lateral jsonb_array_elements(o.items) i where o.restaurant_id=new.id and o.status='open' and i->>'promotion_id' is not null) then raise exception 'catalog_promotions_in_use_by_open_order'; end if;
  if old.catalog_promotions_enabled and not new.catalog_promotions_enabled and exists(
    select 1 from public.open_orders o cross join lateral jsonb_array_elements(case when jsonb_typeof(o.items)='array' then o.items else '[]'::jsonb end) i
    join public.catalog_promotions cp on cp.restaurant_id=o.restaurant_id and cp.promotional_variant_id::text=i->>'variant_id'
    where o.restaurant_id=new.id and o.status='open'
  ) then raise exception 'catalog_promotions_in_use_by_open_order'; end if;
  return new;
end; $$;
drop trigger if exists restaurants_guard_catalog_feature_shutdown on public.restaurants;
create trigger restaurants_guard_catalog_feature_shutdown before update of catalog_addons_enabled,catalog_promotions_enabled on public.restaurants for each row execute function public.guard_catalog_feature_shutdown();

create or replace function public.capture_order_promotion_claims()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.order_promotion_claims(restaurant_id,order_id,promotion_id_snapshot,promotion_name_snapshot,rule_snapshot,claim_id_snapshot,discount_amount,coupon_code_snapshot,authorized_by_admin_id)
  select i.restaurant_id,i.order_id,i.promotion_id_snapshot,i.promotion_name_snapshot,i.promotion_rule_snapshot,i.promotion_claim_id_snapshot,abs(i.line_total),i.promotion_rule_snapshot->>'coupon_code',i.promotion_authorized_by_admin_id
  from public.order_items i where i.restaurant_id=new.restaurant_id and i.order_id=new.id and i.promotion_id_snapshot is not null and i.promotion_rule_snapshot->>'part'='discount'
  on conflict(restaurant_id,order_id,claim_id_snapshot) do nothing;
  update public.order_promotion_authorizations a set consumed_order_id=new.id
  where a.restaurant_id=new.restaurant_id and a.consumed_order_id is null
    and exists(select 1 from public.order_items i where i.restaurant_id=new.restaurant_id and i.order_id=new.id
      and i.promotion_claim_id_snapshot=a.claim_id and i.promotion_authorized_by_admin_id=a.authorized_by_admin_id);
  return new;
end; $$;
drop trigger if exists orders_capture_promotion_claims on public.orders;
create trigger orders_capture_promotion_claims after insert on public.orders for each row execute function public.capture_order_promotion_claims();

create or replace function public.cash_transactions_from_paid_order(p_order_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  insert into public.cash_transactions(restaurant_id,location_id,paid_order_id,cash_session_id,created_by,operator_name_snapshot,transaction_type,direction,amount,payment_method_key,payment_mode,source,source_key,occurred_at,metadata)
  select o.restaurant_id,o.location_id,o.id,o.cash_session_id,o.created_by,o.operator_name_snapshot,
    case i.line_kind when 'income' then 'income' else 'expense' end,
    case i.line_kind when 'expense' then 'out' else 'in' end,abs(sum(m.amount))::numeric(12,2),m.method_key,m.payment_mode,'order_payment',
    'paid-order:'||o.id::text||':special:'||i.id::text,
    o.paid_at,jsonb_build_object('line_kind',i.line_kind,'order_item_id',i.id,'concept',i.concept)
  from public.orders o join public.order_items i on i.order_id=o.id and i.restaurant_id=o.restaurant_id
  cross join lateral unnest(i.payment_amounts,i.payment_method_keys,i.payment_modes) m(amount,method_key,payment_mode)
  where o.id=p_order_id and cardinality(i.payment_amounts)=cardinality(i.payment_method_keys) and cardinality(i.payment_modes)=cardinality(i.payment_method_keys)
    and i.line_kind in('income','expense') and not(i.promotion_id_snapshot is not null and i.promotion_rule_snapshot->>'part'='discount')
  group by o.restaurant_id,o.location_id,o.id,o.created_by,o.operator_name_snapshot,o.paid_at,i.id,i.concept,i.line_kind,m.method_key,m.payment_mode
  having abs(sum(m.amount))>0
  on conflict(restaurant_id,source_key) do nothing;
end; $$;


create or replace function public.catalog_promotion_code_valid(p_restaurant uuid,p_code_id text,p_code text default null)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.restaurants r cross join lateral jsonb_array_elements(r.catalog_promotion_codes) c
    where r.id=p_restaurant and c->>'id'=p_code_id and coalesce((c->>'active')::boolean,false)
      and (c->>'starts_at')::timestamptz<=clock_timestamp() and (c->>'ends_at')::timestamptz>clock_timestamp()
      and (p_code is null or upper(c->>'code')=upper(p_code)));
$$;

create or replace function public.catalog_prune_promotion_codes(p_restaurant uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  update public.restaurants r set catalog_promotion_codes=coalesce((
    select jsonb_agg(c order by ord) from jsonb_array_elements(r.catalog_promotion_codes) with ordinality a(c,ord)
    where (c->>'ends_at')::timestamptz>clock_timestamp()
  ),'[]'::jsonb) where r.id=p_restaurant;
end; $$;
revoke all on function public.catalog_prune_promotion_codes(uuid) from public,anon,authenticated;
-- Calculates qualification and the amount from live catalog prices.
-- Promotion-generated lines never satisfy their own conditions.
create or replace function public.catalog_promotion_compute(p_restaurant uuid,p_location uuid,p_rule jsonb,p_items jsonb,p_coupon_code text default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  v_now timestamptz:=clock_timestamp(); v_local timestamp:=clock_timestamp() at time zone 'America/Lima';
  v_total numeric(12,2):=0; v_buy_total numeric(12,2):=0; v_get_total numeric(12,2):=0;
  v_discount numeric(12,2):=0; v_discount_base numeric(12,2):=0; v_part_discount numeric(12,2):=0;
  v_condition jsonb; v_item jsonb; v_spec jsonb; v_addon jsonb; v_cart_addon jsonb;
  v_type text; v_product uuid; v_variant uuid; v_qty integer; v_min integer; v_max integer; v_match integer;
  v_line numeric(12,2); v_addon_price numeric(12,2); v_rule jsonb:=p_rule->'primary'; v_day integer;
begin
  if coalesce(jsonb_typeof(p_items),'')<>'array' then return jsonb_build_object('eligible',false,'reason','items_invalid'); end if;
  if not exists(select 1 from public.restaurants r where r.id=p_restaurant and r.catalog_promotions_enabled) then return jsonb_build_object('eligible',false,'reason','promotions_disabled'); end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if coalesce(v_item->>'promotion_part','')<>'' or coalesce(v_item->>'promotion_id','')<>'' then continue; end if;
    v_product:=nullif(v_item->>'product_id','')::uuid; v_variant:=nullif(v_item->>'variant_id','')::uuid; v_qty:=coalesce((v_item->>'quantity')::integer,1);
    if v_qty<1 or v_qty>10000 then return jsonb_build_object('eligible',false,'reason','quantity_invalid'); end if;
    select p.product_kind into v_type from public.products p where p.id=v_product and p.restaurant_id=p_restaurant and p.is_active;
    if not found then return jsonb_build_object('eligible',false,'reason','product_unavailable'); end if;
    -- Income and expense rows are cashier movements, not purchasable catalog
    -- products. They must not make an otherwise eligible cart fail validation.
    if v_type<>'standard' then continue; end if;
    select v.price*v_qty into v_line from public.products p join public.variants v on v.product_id=p.id and v.restaurant_id=p.restaurant_id
    where p.id=v_product and p.restaurant_id=p_restaurant and p.product_kind='standard' and p.is_active and v.id=v_variant and v.is_active
      and (p_location is null or exists(select 1 from public.variant_locations vl where vl.restaurant_id=p_restaurant and vl.variant_id=v.id and vl.location_id=p_location and vl.is_available));
    if not found then return jsonb_build_object('eligible',false,'reason','product_unavailable'); end if;
    for v_addon in select value from jsonb_array_elements(coalesce(v_item->'addons','[]'::jsonb)) loop
      if not exists(select 1 from public.restaurants r where r.id=p_restaurant and r.catalog_addons_enabled) then return jsonb_build_object('eligible',false,'reason','addons_disabled'); end if;
      select a.price*coalesce((v_addon->>'quantity')::integer,1)*v_qty into v_addon_price
      from public.addons a join public.product_addons pa on pa.addon_id=a.id and pa.restaurant_id=a.restaurant_id
      where a.id=(v_addon->>'addon_id')::uuid and a.restaurant_id=p_restaurant and a.is_active and pa.product_id=v_product;
      if not found then return jsonb_build_object('eligible',false,'reason','addon_unavailable'); end if;
      v_line:=v_line+v_addon_price;
    end loop;
    v_total:=v_total+v_line;
  end loop;

  for v_condition in select value from jsonb_array_elements(coalesce(p_rule->'conditions','[]'::jsonb)) loop
    v_type:=v_condition->>'type';
    if v_type='arbitrary' then
      null;
    elsif v_type='coupon' then
      if not public.catalog_promotion_code_valid(p_restaurant,v_condition->>'code_id',p_coupon_code) then return jsonb_build_object('eligible',false,'reason','coupon_required'); end if;
    elsif v_type='period' then
      if v_now<(v_condition->>'starts_at')::timestamptz or v_now>=(v_condition->>'ends_at')::timestamptz then return jsonb_build_object('eligible',false,'reason','outside_period'); end if;
    elsif v_type='weekday' then
      v_day:=extract(dow from v_local)::integer;
      if not exists(select 1 from jsonb_array_elements_text(v_condition->'days') d where d::integer=v_day) then return jsonb_build_object('eligible',false,'reason','wrong_weekday'); end if;
    elsif v_type='daily_window' then
      if (v_condition->>'starts_at'<v_condition->>'ends_at' and to_char(v_local,'HH24:MI')>=v_condition->>'starts_at' and to_char(v_local,'HH24:MI')<v_condition->>'ends_at')
         or (v_condition->>'starts_at'>v_condition->>'ends_at' and (to_char(v_local,'HH24:MI')>=v_condition->>'starts_at' or to_char(v_local,'HH24:MI')<v_condition->>'ends_at')) then null;
      else return jsonb_build_object('eligible',false,'reason','outside_daily_window'); end if;
    end if;
  end loop;

  if v_rule->>'type'='cartwide' then
    if v_total<(v_rule->>'threshold')::numeric then return jsonb_build_object('eligible',false,'reason','cart_threshold'); end if;
    v_discount_base:=v_total;
    v_discount:=case when v_rule #>> '{discount,type}'='percent' then round(v_total*(v_rule #>> '{discount,value}')::numeric/100,2) else (v_rule #>> '{discount,value}')::numeric end;
  elsif v_rule->>'type'='fixed_bundle' then
    for v_spec in select value from jsonb_array_elements(v_rule->'items') loop
      v_product:=(v_spec->>'product_id')::uuid; v_variant:=(v_spec->>'variant_id')::uuid; v_qty:=(v_spec->>'quantity')::integer;
      select coalesce(sum((i->>'quantity')::integer),0)::integer into v_match from jsonb_array_elements(p_items) i
      where i->>'product_id'=v_product::text and i->>'variant_id'=v_variant::text and coalesce(i->>'promotion_part','')='' and coalesce(i->>'promotion_id','')=''
        and jsonb_array_length(coalesce(i->'addons','[]'::jsonb))=jsonb_array_length(coalesce(v_spec->'addons','[]'::jsonb))
        and not exists(select 1 from jsonb_array_elements(coalesce(v_spec->'addons','[]'::jsonb)) sa where not exists(select 1 from jsonb_array_elements(coalesce(i->'addons','[]'::jsonb)) ia where ia->>'addon_id'=sa->>'addon_id' and coalesce((ia->>'quantity')::integer,1)=coalesce((sa->>'quantity')::integer,1)));
      if v_match<>v_qty then return jsonb_build_object('eligible',false,'reason','fixed_bundle_not_exact'); end if;
      select v.price into v_line from public.products p join public.variants v on v.product_id=p.id and v.restaurant_id=p.restaurant_id where p.id=v_product and p.restaurant_id=p_restaurant and p.is_active and v.id=v_variant and v.is_active;
      if not found then return jsonb_build_object('eligible',false,'reason','product_unavailable'); end if;
      for v_addon in select value from jsonb_array_elements(coalesce(v_spec->'addons','[]'::jsonb)) loop
        select a.price*coalesce((v_addon->>'quantity')::integer,1) into v_addon_price from public.addons a join public.product_addons pa on pa.addon_id=a.id and pa.restaurant_id=a.restaurant_id where a.id=(v_addon->>'addon_id')::uuid and a.restaurant_id=p_restaurant and a.is_active and pa.product_id=v_product;
        if not found then return jsonb_build_object('eligible',false,'reason','addon_unavailable'); end if;
        v_line:=v_line+v_addon_price;
      end loop;
      v_get_total:=v_get_total+v_line*v_qty;
    end loop;
    v_discount_base:=v_get_total;
    v_discount:=v_get_total-(v_rule->>'price')::numeric;
  elsif v_rule->>'type'='bcgc' then
    for v_spec in select value from jsonb_array_elements(v_rule->'buy') loop
      v_product:=(v_spec->>'product_id')::uuid; v_min:=coalesce((v_spec->>'min_quantity')::integer,1); v_max:=coalesce((v_spec->>'max_quantity')::integer,10000);
      select coalesce(sum((i->>'quantity')::integer),0)::integer into v_match from jsonb_array_elements(p_items) i
      where i->>'product_id'=v_product::text and (nullif(v_spec->>'variant_id','') is null or i->>'variant_id'=v_spec->>'variant_id')
        and coalesce(i->>'promotion_part','')='' and coalesce(i->>'promotion_id','')='';
      if v_match<v_min or v_match>v_max then return jsonb_build_object('eligible',false,'reason','buy_quantity_not_met'); end if;
    end loop;
    v_type:=v_rule #>> '{get,type}';
    if v_type='bundle' then
      for v_spec in select value from jsonb_array_elements(v_rule #> '{get,items}') loop
        v_product:=(v_spec->>'product_id')::uuid; v_variant:=(v_spec->>'variant_id')::uuid; v_qty:=coalesce((v_spec->>'quantity')::integer,1);
        select v.price into v_line from public.products p join public.variants v on v.product_id=p.id and v.restaurant_id=p.restaurant_id
        where p.id=v_product and p.restaurant_id=p_restaurant and p.product_kind='standard' and p.is_active and v.id=v_variant and v.is_active
          and (p_location is null or exists(select 1 from public.variant_locations vl where vl.restaurant_id=p_restaurant and vl.variant_id=v.id and vl.location_id=p_location and vl.is_available));
        if not found then return jsonb_build_object('eligible',false,'reason','get_product_unavailable'); end if;
        for v_addon in select value from jsonb_array_elements(coalesce(v_spec->'addons','[]'::jsonb)) loop
          select a.price*coalesce((v_addon->>'quantity')::integer,1) into v_addon_price from public.addons a join public.product_addons pa on pa.addon_id=a.id and pa.restaurant_id=a.restaurant_id where a.id=(v_addon->>'addon_id')::uuid and a.restaurant_id=p_restaurant and a.is_active and pa.product_id=v_product;
          if not found then return jsonb_build_object('eligible',false,'reason','get_addon_unavailable'); end if;
          v_line:=v_line+v_addon_price;
        end loop;
        v_get_total:=v_get_total+v_line*v_qty;
      end loop;
      v_discount_base:=v_get_total;
      v_discount:=v_get_total-(v_rule #>> '{get,price}')::numeric;
    elsif v_type='discount_all' then
      for v_item in select value from jsonb_array_elements(p_items) i where coalesce(i->>'promotion_part','')='' and coalesce(i->>'promotion_id','')='' and exists(select 1 from jsonb_array_elements(v_rule->'buy') b where b->>'product_id'=i->>'product_id' and (nullif(b->>'variant_id','') is null or b->>'variant_id'=i->>'variant_id')) loop
        select v.price*(v_item->>'quantity')::integer into v_line from public.variants v where v.id=(v_item->>'variant_id')::uuid and v.restaurant_id=p_restaurant;
        if not found then continue; end if;
        if coalesce((v_rule #>> '{get,include_addons}')::boolean,false) then for v_addon in select value from jsonb_array_elements(coalesce(v_item->'addons','[]'::jsonb)) loop
          select a.price*coalesce((v_addon->>'quantity')::integer,1)*(v_item->>'quantity')::integer into v_addon_price from public.addons a where a.id=(v_addon->>'addon_id')::uuid and a.restaurant_id=p_restaurant and a.is_active;
          if found then v_line:=v_line+v_addon_price; end if;
        end loop; end if;
        v_buy_total:=v_buy_total+v_line;
      end loop;
      v_discount_base:=v_buy_total;
      v_discount:=case when v_rule #>> '{get,discount_type}'='percent' then round(v_buy_total*(v_rule #>> '{get,value}')::numeric/100,2) else (v_rule #>> '{get,value}')::numeric end;
    elsif v_type='discount_each' then
      for v_spec in select value from jsonb_array_elements(v_rule #> '{get,items}') loop
        for v_item in select value from jsonb_array_elements(p_items) i where i->>'product_id'=v_spec->>'product_id' and (nullif(v_spec->>'variant_id','') is null or i->>'variant_id'=v_spec->>'variant_id') and coalesce(i->>'promotion_part','')='' and coalesce(i->>'promotion_id','')='' loop
          select v.price*(v_item->>'quantity')::integer into v_line from public.variants v where v.id=(v_item->>'variant_id')::uuid and v.restaurant_id=p_restaurant;
          if not found then continue; end if;
          for v_addon in select value from jsonb_array_elements(coalesce(v_spec->'addons','[]'::jsonb)) loop
            select a.price*coalesce((cart_addon->>'quantity')::integer,1)*(v_item->>'quantity')::integer into v_addon_price
            from public.addons a cross join lateral jsonb_array_elements(coalesce(v_item->'addons','[]'::jsonb)) cart_addon
            where a.id=(v_addon->>'addon_id')::uuid and a.restaurant_id=p_restaurant and a.is_active and cart_addon->>'addon_id'=v_addon->>'addon_id';
            if found then v_line:=v_line+v_addon_price; end if;
          end loop;
          v_buy_total:=v_buy_total+v_line;
          v_part_discount:=case when v_spec->>'discount_type'='percent' then round(v_line*(v_spec->>'value')::numeric/100,2) else least(v_line,(v_spec->>'value')::numeric*(v_item->>'quantity')::integer) end;
          v_discount:=v_discount+v_part_discount;
        end loop;
      end loop;
      v_discount_base:=v_buy_total;
    end if;
  end if;
  v_discount:=least(v_discount_base,greatest(0,round(v_discount,2)));
  if v_discount<=0 then return jsonb_build_object('eligible',false,'reason','discount_not_positive'); end if;
  return jsonb_build_object('eligible',true,'discount',v_discount,'total',v_total,'required_items',case when v_rule #>> '{get,type}'='bundle' then v_rule #> '{get,items}' else '[]'::jsonb);
exception when others then return jsonb_build_object('eligible',false,'reason','promotion_rule_invalid');
end; $$;
create or replace function public.create_catalog_promotion_definition(p_name text,p_note text,p_rule jsonb,p_max_claims integer default 1)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_restaurant uuid:=public.current_restaurant_id(); v_id uuid;
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key()<>'admin' then raise exception 'catalog_promotion_permission_denied'; end if;
  perform 1 from public.restaurants where id=v_restaurant for update;
  if not exists(select 1 from public.restaurants r where r.id=v_restaurant and r.catalog_promotions_enabled) then raise exception 'catalog_promotions_disabled'; end if;
  if nullif(btrim(p_name),'') is null or length(p_name)>100 or length(coalesce(p_note,''))>2000 then raise exception 'catalog_promotion_name_invalid'; end if;
  if p_max_claims not between 1 and 100 or not public.catalog_promotion_rule_valid(p_rule) then raise exception 'catalog_promotion_rule_invalid'; end if;
  if exists(select 1 from jsonb_array_elements(coalesce(p_rule->'conditions','[]'::jsonb)) c where c->>'type'='coupon'
    and not exists(select 1 from public.restaurants r cross join lateral jsonb_array_elements(r.catalog_promotion_codes) code
      where r.id=v_restaurant and code->>'id'=c->>'code_id' and coalesce((code->>'active')::boolean,false) and (code->>'ends_at')::timestamptz>clock_timestamp())) then raise exception 'catalog_promotion_code_invalid'; end if;
  insert into public.catalog_promotion_definitions(restaurant_id,name,note,rule,max_claims_per_order)
  values(v_restaurant,btrim(p_name),coalesce(p_note,''),p_rule,p_max_claims) returning id into v_id;
  if public.catalog_promotion_invalidation_reason(v_id) is not null then raise exception 'catalog_promotion_invalidated'; end if;
  return v_id;
end; $$;

create or replace function public.set_catalog_promotion_definition_enabled(p_promotion_id uuid,p_enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
declare v_restaurant uuid:=public.current_restaurant_id();
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key()<>'admin' then raise exception 'catalog_promotion_permission_denied'; end if;
  perform 1 from public.restaurants where id=v_restaurant for update;
  if p_enabled and not exists(select 1 from public.restaurants where id=v_restaurant and catalog_promotions_enabled) then raise exception 'catalog_promotions_disabled'; end if;
  if p_enabled and public.catalog_promotion_invalidation_reason(p_promotion_id) is not null then raise exception 'catalog_promotion_invalidated'; end if;
  if not p_enabled and exists(select 1 from public.open_orders o cross join lateral jsonb_array_elements(o.items) i where o.restaurant_id=v_restaurant and o.status='open' and i->>'promotion_id'=p_promotion_id::text) then raise exception 'catalog_promotion_in_use_by_open_order'; end if;
  update public.catalog_promotion_definitions set enabled=p_enabled,updated_at=now() where id=p_promotion_id and restaurant_id=v_restaurant;
  if not found then raise exception 'catalog_promotion_not_found'; end if;
end; $$;

create or replace function public.delete_catalog_promotion_definition(p_promotion_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_restaurant uuid:=public.current_restaurant_id();
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key()<>'admin' then raise exception 'catalog_promotion_permission_denied'; end if;
  perform 1 from public.restaurants where id=v_restaurant for update;
  if exists(select 1 from public.open_orders o cross join lateral jsonb_array_elements(o.items) i where o.restaurant_id=v_restaurant and o.status='open' and i->>'promotion_id'=p_promotion_id::text) then raise exception 'catalog_promotion_in_use_by_open_order'; end if;
  delete from public.catalog_promotion_definitions where id=p_promotion_id and restaurant_id=v_restaurant;
  if not found then raise exception 'catalog_promotion_not_found'; end if;
end; $$;

create or replace function public.set_catalog_promotions_per_order(p_limit smallint)
returns void language plpgsql security definer set search_path='' as $$
declare v_restaurant uuid:=public.current_restaurant_id();
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key()<>'admin' then raise exception 'catalog_promotion_permission_denied'; end if;
  if p_limit not between 1 and 6 then raise exception 'catalog_promotion_limit_invalid'; end if;
  perform 1 from public.restaurants where id=v_restaurant for update;
  if p_limit<6 and exists(select 1 from public.open_orders o where o.restaurant_id=v_restaurant and o.status='open' and (select count(*) from jsonb_array_elements(o.items) i where i->>'promotion_part'='discount')>p_limit) then raise exception 'catalog_promotions_in_use_by_open_order'; end if;
  update public.restaurants set catalog_promotions_per_order=p_limit where id=v_restaurant;
end; $$;

create or replace function public.create_catalog_promotion_code(p_name text,p_code text,p_starts_at timestamptz,p_ends_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_restaurant uuid:=public.current_restaurant_id(); v_code jsonb; v_clean text:=upper(btrim(p_code));
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key()<>'admin' then raise exception 'catalog_promotion_permission_denied'; end if;
  if nullif(btrim(p_name),'') is null or length(p_name)>100 or length(v_clean) not between 3 and 16 or v_clean !~ '^[A-Z0-9]+$' then raise exception 'catalog_promotion_code_invalid'; end if;
  if p_starts_at is null or p_ends_at is null or p_starts_at<clock_timestamp()+interval '5 minutes' or p_ends_at<p_starts_at+interval '20 minutes' then raise exception 'catalog_promotion_code_dates_invalid'; end if;
  perform 1 from public.restaurants where id=v_restaurant for update;
  perform public.catalog_prune_promotion_codes(v_restaurant);
  if exists(select 1 from public.restaurants r cross join lateral jsonb_array_elements(r.catalog_promotion_codes) c where r.id=v_restaurant and upper(c->>'code')=v_clean) then raise exception 'catalog_promotion_code_taken'; end if;
  v_code:=jsonb_build_object('id',gen_random_uuid()::text,'name',btrim(p_name),'code',v_clean,'active',true,'starts_at',p_starts_at,'ends_at',p_ends_at,'created_at',clock_timestamp());
  update public.restaurants set catalog_promotion_codes=catalog_promotion_codes||jsonb_build_array(v_code) where id=v_restaurant;
  return v_code;
end; $$;

create or replace function public.set_catalog_promotion_code_active(p_code_id text,p_active boolean)
returns void language plpgsql security definer set search_path='' as $$
declare v_restaurant uuid:=public.current_restaurant_id(); v_codes jsonb; v_code jsonb; v_promos uuid[];
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key()<>'admin' then raise exception 'catalog_promotion_permission_denied'; end if;
  perform 1 from public.restaurants where id=v_restaurant for update;
  select catalog_promotion_codes into v_codes from public.restaurants where id=v_restaurant;
  select value into v_code from jsonb_array_elements(v_codes) where value->>'id'=p_code_id;
  if v_code is null then raise exception 'catalog_promotion_code_not_found'; end if;
  if (v_code->>'ends_at')::timestamptz<=clock_timestamp() then raise exception 'catalog_promotion_code_expired'; end if;
  if not p_active then
    select array_agg(id) into v_promos from public.catalog_promotion_definitions cp where cp.restaurant_id=v_restaurant and exists(select 1 from jsonb_array_elements(cp.rule->'conditions') c where c->>'type'='coupon' and c->>'code_id'=p_code_id);
    if exists(select 1 from public.open_orders o cross join lateral jsonb_array_elements(o.items) i where o.restaurant_id=v_restaurant and o.status='open' and (i->>'promotion_id')::uuid=any(coalesce(v_promos,'{}'::uuid[]))) then raise exception 'catalog_promotion_in_use_by_open_order'; end if;
  end if;
  update public.restaurants set catalog_promotion_codes=(select jsonb_agg(case when x->>'id'=p_code_id then jsonb_set(x,'{active}',to_jsonb(p_active)) else x end order by ord) from jsonb_array_elements(v_codes) with ordinality a(x,ord)) where id=v_restaurant;
end; $$;

create or replace function public.delete_catalog_promotion_code(p_code_id text)
returns void language plpgsql security definer set search_path='' as $$
declare v_restaurant uuid:=public.current_restaurant_id(); v_promos uuid[];
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key()<>'admin' then raise exception 'catalog_promotion_permission_denied'; end if;
  perform 1 from public.restaurants where id=v_restaurant for update;
  select array_agg(id) into v_promos from public.catalog_promotion_definitions cp where cp.restaurant_id=v_restaurant and exists(select 1 from jsonb_array_elements(cp.rule->'conditions') c where c->>'type'='coupon' and c->>'code_id'=p_code_id);
  if exists(select 1 from public.open_orders o cross join lateral jsonb_array_elements(o.items) i where o.restaurant_id=v_restaurant and o.status='open' and (i->>'promotion_id')::uuid=any(coalesce(v_promos,'{}'::uuid[]))) then raise exception 'catalog_promotion_in_use_by_open_order'; end if;
  update public.restaurants set catalog_promotion_codes=coalesce((select jsonb_agg(c) from jsonb_array_elements(catalog_promotion_codes) c where c->>'id'<>p_code_id),'[]'::jsonb) where id=v_restaurant;
end; $$;

create or replace function public.catalog_list_promotion_codes()
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_restaurant uuid:=public.current_restaurant_id();
begin
  if v_restaurant is null or auth.uid() is null then raise exception 'authentication_required'; end if;
  perform 1 from public.restaurants where id=v_restaurant for update;
  perform public.catalog_prune_promotion_codes(v_restaurant);
  return (select catalog_promotion_codes from public.restaurants where id=v_restaurant);
end; $$;

revoke all on function public.catalog_promotion_rule_valid(jsonb) from public,anon,authenticated;
revoke all on function public.catalog_promotion_code_valid(uuid,text,text) from public,anon,authenticated;
revoke all on function public.catalog_promotion_compute(uuid,uuid,jsonb,jsonb,text) from public,anon,authenticated;
revoke all on function public.catalog_promotion_invalidation_reason(uuid) from public,anon,authenticated;
revoke all on function public.create_catalog_promotion_definition(text,text,jsonb,integer) from public,anon;
grant execute on function public.create_catalog_promotion_definition(text,text,jsonb,integer) to authenticated;
revoke all on function public.set_catalog_promotion_definition_enabled(uuid,boolean) from public,anon;
grant execute on function public.set_catalog_promotion_definition_enabled(uuid,boolean) to authenticated;
revoke all on function public.delete_catalog_promotion_definition(uuid) from public,anon;
grant execute on function public.delete_catalog_promotion_definition(uuid) to authenticated;
revoke all on function public.set_catalog_promotions_per_order(smallint) from public,anon;
grant execute on function public.set_catalog_promotions_per_order(smallint) to authenticated;
revoke all on function public.create_catalog_promotion_code(text,text,timestamptz,timestamptz) from public,anon;
grant execute on function public.create_catalog_promotion_code(text,text,timestamptz,timestamptz) to authenticated;
revoke all on function public.set_catalog_promotion_code_active(text,boolean) from public,anon;
grant execute on function public.set_catalog_promotion_code_active(text,boolean) to authenticated;
revoke all on function public.delete_catalog_promotion_code(text) from public,anon;
grant execute on function public.delete_catalog_promotion_code(text) to authenticated;
revoke all on function public.catalog_list_promotion_codes() from public,anon;
grant execute on function public.catalog_list_promotion_codes() to authenticated;
-- Rebuild the manual payment wrapper so discounts lower what staff collect.
create or replace function public.record_paid_order_manual(
  p_location_id uuid,p_note text,p_items jsonb,p_existing_transaction_ids uuid[],
  p_manual_allocations jsonb,p_request_id uuid
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_restaurant_id uuid:=public.current_restaurant_id(); v_session uuid; v_base jsonb; v_order_id uuid;
  v_order public.orders%rowtype; v_fingerprint text; v_existing_sum numeric(12,2):=0;
  v_manual_sum numeric(12,2):=0; v_product_total numeric(12,2):=0; v_discount numeric(12,2):=0;
  v_count integer:=0; v_manual jsonb; v_method text; v_amount numeric(12,2);
  v_refs integer; v_linked integer; v_signed_total numeric(12,2);
  v_amounts numeric(12,2)[]; v_methods text[]; v_modes text[];
begin
  if v_restaurant_id is null or auth.uid() is null then raise exception 'authentication_required'; end if;
  if p_request_id is null then raise exception 'payment_request_id_required'; end if;
  if not public.current_has_permission('payments') then raise exception 'payment_permission_denied'; end if;
  v_fingerprint:=md5(jsonb_build_array(p_location_id,p_note,p_items,coalesce(p_existing_transaction_ids,'{}'::uuid[]),p_manual_allocations)::text);
  perform pg_advisory_xact_lock(hashtextextended(v_restaurant_id::text||':'||p_request_id::text,0));
  select o.* into v_order from public.orders o where o.restaurant_id=v_restaurant_id and o.payment_request_id=p_request_id;
  if found then
    if v_order.payment_request_fingerprint is distinct from v_fingerprint or v_order.location_id is distinct from p_location_id then raise exception 'payment_request_conflict'; end if;
    if public.current_role_key()<>'admin' and not exists(select 1 from public.accounts a where a.auth_user_id=auth.uid() and a.restaurant_id=v_restaurant_id and a.location_id=p_location_id and a.is_active) then raise exception 'cash_location_forbidden'; end if;
    return jsonb_build_object('order_id',v_order.id,'total',v_order.total,'status',v_order.status,'replayed',true);
  end if;
  select cs.id into v_session from public.cash_sessions cs where cs.restaurant_id=v_restaurant_id and cs.location_id=p_location_id and cs.state='open' for update;
  if v_session is null then raise exception 'cash_session_closed'; end if;
  if coalesce(cardinality(p_existing_transaction_ids),0)>10 or p_manual_allocations is null or jsonb_typeof(p_manual_allocations)<>'array' or jsonb_array_length(p_manual_allocations)>10 then raise exception 'cash_order_transaction_limit'; end if;
  if coalesce(cardinality(p_existing_transaction_ids),0)<>coalesce((select count(distinct x)::integer from unnest(p_existing_transaction_ids) x),0) then raise exception 'cash_transaction_duplicate_selection'; end if;
  if exists(select 1 from unnest(coalesce(p_existing_transaction_ids,'{}'::uuid[])) selected(id) left join public.cash_transactions tx on tx.id=selected.id and tx.restaurant_id=v_restaurant_id where tx.id is null or tx.location_id<>p_location_id or tx.cash_session_id<>v_session or tx.direction<>'in' or tx.paid_order_id is not null) then raise exception 'cash_transaction_unavailable'; end if;
  perform 1 from public.cash_transactions tx where tx.id=any(coalesce(p_existing_transaction_ids,'{}'::uuid[])) and tx.restaurant_id=v_restaurant_id order by tx.id for update;
  select coalesce(sum(tx.amount),0)::numeric(12,2) into v_existing_sum from public.cash_transactions tx where tx.id=any(coalesce(p_existing_transaction_ids,'{}'::uuid[])) and tx.restaurant_id=v_restaurant_id;
  for v_manual in select value from jsonb_array_elements(p_manual_allocations) loop
    v_method:=lower(coalesce(v_manual->>'method_key','')); v_amount:=(v_manual->>'amount')::numeric(12,2);
    if v_method not in('cash','yape','plin') or v_amount is null or v_amount<=0 or v_amount<>round(v_amount,2) then raise exception 'cash_manual_allocation_invalid'; end if;
    if not exists(select 1 from public.restaurant_payment_methods pm where pm.restaurant_id=v_restaurant_id and pm.method_key=v_method and pm.enabled and pm.manual_enabled) then raise exception 'cash_manual_method_disabled'; end if;
    v_manual_sum:=v_manual_sum+v_amount; v_count:=v_count+1;
  end loop;
  if v_count+coalesce(cardinality(p_existing_transaction_ids),0)>10 then raise exception 'cash_order_transaction_limit'; end if;
  perform set_config('bnw.promotion_location',p_location_id::text,true);
  v_base:=public.record_paid_order(p_location_id,p_note,p_items,true,'cash',0);
  v_order_id:=(v_base->>'order_id')::uuid;
  update public.orders set payment_request_id=p_request_id,payment_request_fingerprint=v_fingerprint where id=v_order_id and restaurant_id=v_restaurant_id returning * into v_order;
  select coalesce(sum(i.line_total) filter(where i.line_kind='product'),0)::numeric(12,2),
    coalesce(sum(abs(i.line_total)) filter(where i.promotion_id_snapshot is not null and i.promotion_rule_snapshot->>'part'='discount'),0)::numeric(12,2)
  into v_product_total,v_discount from public.order_items i where i.order_id=v_order_id and i.restaurant_id=v_restaurant_id;
  if round(v_existing_sum+v_manual_sum,2)<>round(v_product_total-v_discount,2) then raise exception 'cash_payment_total_mismatch'; end if;
  delete from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.paid_order_id=v_order_id and tx.transaction_type='order_payment' and not(tx.metadata?'order_item_id');
  update public.cash_transactions tx set paid_order_id=v_order_id where tx.restaurant_id=v_restaurant_id and tx.id=any(coalesce(p_existing_transaction_ids,'{}'::uuid[])) and tx.paid_order_id is null and tx.direction='in';
  get diagnostics v_linked=row_count;
  if v_linked<>coalesce(cardinality(p_existing_transaction_ids),0) then raise exception 'cash_transaction_unavailable'; end if;
  if (select count(*) from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.paid_order_id=v_order_id and tx.metadata?'order_item_id')+coalesce(cardinality(p_existing_transaction_ids),0)+v_count>10 then raise exception 'cash_order_transaction_limit'; end if;
  for v_manual in select value from jsonb_array_elements(p_manual_allocations) loop
    v_method:=lower(v_manual->>'method_key');v_amount:=(v_manual->>'amount')::numeric(12,2);
    insert into public.cash_transactions(restaurant_id,location_id,paid_order_id,cash_session_id,created_by,operator_name_snapshot,transaction_type,direction,amount,payment_method_key,payment_mode,source,source_key,occurred_at,metadata)
    values(v_restaurant_id,p_location_id,v_order_id,v_session,auth.uid(),v_order.operator_name_snapshot,'order_payment','in',v_amount,v_method,'manual','order_payment','paid-order:'||v_order_id::text||':manual:'||gen_random_uuid()::text,v_order.paid_at,jsonb_build_object('payment_request_id',p_request_id));
  end loop;
  select count(*)::integer,coalesce(sum(case when tx.direction='out' then -tx.amount else tx.amount end),0)::numeric(12,2) into v_refs,v_signed_total from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.paid_order_id=v_order_id;
  if v_refs>10 then raise exception 'cash_order_transaction_limit'; end if;
  if round(v_signed_total,2)<>round(v_order.total,2) then raise exception 'cash_order_transaction_total_mismatch'; end if;
  select array_agg(t.net_amount order by t.payment_method_key,t.payment_mode),array_agg(t.payment_method_key order by t.payment_method_key,t.payment_mode),array_agg(t.payment_mode order by t.payment_method_key,t.payment_mode)
    into v_amounts,v_methods,v_modes from(select tx.payment_method_key,tx.payment_mode,sum(case when tx.direction='out' then -tx.amount else tx.amount end)::numeric(12,2) net_amount from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.paid_order_id=v_order_id group by tx.payment_method_key,tx.payment_mode having sum(case when tx.direction='out' then -tx.amount else tx.amount end)<>0)t;
  if coalesce(cardinality(v_amounts),0)=0 and v_order.total=0 then v_amounts:=array[0::numeric(12,2)];v_methods:=array['cash'::text];v_modes:=array['manual'::text];end if;
  if coalesce(cardinality(v_amounts),0)=0 or cardinality(v_amounts)>10 then raise exception 'cash_order_payment_snapshot_invalid'; end if;
  update public.orders set payment_amounts=v_amounts,payment_method_keys=v_methods,payment_modes=v_modes,
    amount_yape=coalesce((select sum(case when tx.direction='out' then -tx.amount else tx.amount end) from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.paid_order_id=v_order_id and tx.payment_method_key='yape'),0),
    amount_cash=coalesce((select sum(case when tx.direction='out' then -tx.amount else tx.amount end) from public.cash_transactions tx where tx.restaurant_id=v_restaurant_id and tx.paid_order_id=v_order_id and tx.payment_method_key='cash'),0)
  where id=v_order_id and restaurant_id=v_restaurant_id;
  return jsonb_build_object('order_id',v_order_id,'total',v_order.total,'status','correct','replayed',false,'cash_transaction_count',v_refs);
end; $$;

revoke all on function public.catalog_validate_open_order_promotions(uuid,uuid,jsonb,uuid) from public,anon,authenticated;
revoke all on function public.catalog_promotion_addon_sets_equal(jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.catalog_promotion_bundle_complete(jsonb,uuid,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.guard_catalog_promotion_order_item() from public,anon,authenticated;
revoke all on function public.capture_order_promotion_claims() from public,anon,authenticated;
revoke all on function public.record_paid_order_manual(uuid,text,jsonb,uuid[],jsonb,uuid) from public,anon;
grant execute on function public.record_paid_order_manual(uuid,text,jsonb,uuid[],jsonb,uuid) to authenticated;
notify pgrst,'reload schema';
create or replace function public.catalog_evaluate_promotions(p_location uuid,p_items jsonb,p_coupon_code text default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  v_restaurant uuid:=public.current_restaurant_id(); v_promo record; v_result jsonb; v_list jsonb:='[]'::jsonb;
  v_claims integer:=0; v_used integer; v_global smallint; v_discount_used numeric(12,2):=0;
begin
  if v_restaurant is null or auth.uid() is null or not public.current_has_permission('orders') then raise exception 'catalog_promotion_permission_denied'; end if;
  if jsonb_typeof(p_items)<>'array' then raise exception 'catalog_promotion_items_invalid'; end if;
  perform public.catalog_prune_promotion_codes(v_restaurant);
  select catalog_promotions_per_order into v_global from public.restaurants where id=v_restaurant;
  select count(*)::integer into v_claims from jsonb_array_elements(p_items) i where i->>'promotion_part'='discount';
  select coalesce(sum((i->>'manual_amount')::numeric),0)::numeric(12,2) into v_discount_used
  from jsonb_array_elements(p_items) i where i->>'promotion_part'='discount';
  for v_promo in select cp.* from public.catalog_promotion_definitions cp where cp.restaurant_id=v_restaurant and cp.enabled order by cp.created_at,cp.id loop
    if public.catalog_promotion_invalidation_reason(v_promo.id) is not null then continue; end if;
    if exists(select 1 from jsonb_array_elements(coalesce(v_promo.rule->'conditions','[]'::jsonb)) c where c->>'type'='arbitrary') and public.current_role_key()<>'admin' then continue; end if;
    v_result:=public.catalog_promotion_compute(v_restaurant,p_location,v_promo.rule,p_items,p_coupon_code);
    if not coalesce((v_result->>'eligible')::boolean,false) then continue; end if;
    v_result:=jsonb_set(v_result,'{discount}',to_jsonb(least((v_result->>'discount')::numeric,greatest(0,(v_result->>'total')::numeric-v_discount_used))));
    if coalesce((v_result->>'discount')::numeric,0)<=0 then continue; end if;
    select count(*)::integer into v_used from jsonb_array_elements(p_items) i where i->>'promotion_id'=v_promo.id::text and i->>'promotion_part'='discount';
    if v_used>=v_promo.max_claims_per_order or (v_global<6 and v_claims>=v_global) then continue; end if;
    v_list:=v_list||jsonb_build_array(jsonb_build_object('id',v_promo.id,'name',v_promo.name,'note',v_promo.note,'rule',v_promo.rule,'discount',v_result->'discount','required_items',v_result->'required_items','claim_number',v_used+1,'max_claims',v_promo.max_claims_per_order,'global_remaining',case when v_global=6 then null else v_global-v_claims end));
  end loop;
  return v_list;
end; $$;
revoke all on function public.catalog_evaluate_promotions(uuid,jsonb,text) from public,anon;
grant execute on function public.catalog_evaluate_promotions(uuid,jsonb,text) to authenticated;




create or replace function public.catalog_promotion_invalidation_reason(p_promotion_id uuid)
returns text language plpgsql volatile security definer set search_path='' as $$
declare v_restaurant uuid; v_rule jsonb;
begin
  select restaurant_id,rule into v_restaurant,v_rule from public.catalog_promotion_definitions where id=p_promotion_id;
  if not found then return 'promotion_missing'; end if;
  -- A scheduled code is still a valid dependency; only deletion, pause or expiry invalidates it.
  if exists(select 1 from jsonb_array_elements(coalesce(v_rule->'conditions','[]'::jsonb)) c
    where c->>'type'='coupon' and not exists(
      select 1 from public.restaurants r cross join lateral jsonb_array_elements(r.catalog_promotion_codes) code
      where r.id=v_restaurant and code->>'id'=c->>'code_id' and coalesce((code->>'active')::boolean,false)
        and (code->>'ends_at')::timestamptz>clock_timestamp())) then return 'coupon_invalidated'; end if;
  if exists(select 1 from (
      select i->>'product_id' as product_id,i->>'variant_id' as variant_id from jsonb_array_elements(coalesce(v_rule #> '{primary,items}','[]'::jsonb)) i where v_rule #>> '{primary,type}'='fixed_bundle'
      union all select i->>'product_id' as product_id,i->>'variant_id' as variant_id from jsonb_array_elements(
        coalesce(v_rule #> '{primary,buy}','[]'::jsonb)||case when v_rule #>> '{primary,get,type}' in('bundle','discount_each') then coalesce(v_rule #> '{primary,get,items}','[]'::jsonb) else '[]'::jsonb end
      ) i where v_rule #>> '{primary,type}'='bcgc'
    ) ref where not exists(select 1 from public.products p where p.id=(ref.product_id)::uuid and p.restaurant_id=v_restaurant and p.is_active and p.product_kind='standard')
      or (nullif(ref.variant_id,'') is not null and not exists(select 1 from public.variants v where v.id=(ref.variant_id)::uuid and v.restaurant_id=v_restaurant and v.product_id=(ref.product_id)::uuid and v.is_active))
  ) then return 'product_invalidated'; end if;
  if v_rule::text like '%addon_id%' then
    if not exists(select 1 from public.restaurants r where r.id=v_restaurant and r.catalog_addons_enabled) then return 'addons_disabled'; end if;
    if exists(select 1 from (
        select i->>'product_id' as product_id,a->>'addon_id' as addon_id from jsonb_array_elements(coalesce(v_rule #> '{primary,items}','[]'::jsonb)) i cross join lateral jsonb_array_elements(coalesce(i->'addons','[]'::jsonb)) a where v_rule #>> '{primary,type}'='fixed_bundle'
        union all select i->>'product_id' as product_id,a->>'addon_id' as addon_id from jsonb_array_elements(case when v_rule #>> '{primary,get,type}' in('bundle','discount_each') then coalesce(v_rule #> '{primary,get,items}','[]'::jsonb) else '[]'::jsonb end) i cross join lateral jsonb_array_elements(coalesce(i->'addons','[]'::jsonb)) a where v_rule #>> '{primary,type}'='bcgc'
      ) ref where not exists(select 1 from public.addons a join public.product_addons pa on pa.addon_id=a.id and pa.restaurant_id=a.restaurant_id
        where a.id=(ref.addon_id)::uuid and a.restaurant_id=v_restaurant and a.is_active and pa.product_id=(ref.product_id)::uuid)
    ) then return 'addon_invalidated'; end if;
  end if;
  return null;
exception when others then return 'promotion_rule_invalid';
end; $$;


\n
