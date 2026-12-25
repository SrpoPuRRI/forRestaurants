-- BCGC consequence modes: tuple, global discount, or a manually added product
-- with a promotional unit discount. Pending product claims remain in open-order
-- JSON and must be completed or removed before payment.

alter function public.catalog_promotion_compute(uuid,uuid,jsonb,jsonb,text)
  rename to catalog_promotion_compute_before_manual_product;

create or replace function public.catalog_promotion_compute(p_restaurant uuid,p_location uuid,p_rule jsonb,p_items jsonb,p_coupon_code text default null)
returns jsonb
language plpgsql volatile security definer set search_path=''
as $$
declare
  v_get jsonb:=p_rule #> '{primary,get}';
  v_rule jsonb:=p_rule;
  v_result jsonb;
  v_product uuid;
  v_variant uuid;
  v_base numeric(12,2);
  v_discount numeric(12,2);
  v_qty integer;
  v_item jsonb;
  v_addon jsonb;
  v_addon_price numeric(12,2);
  v_target_found boolean:=false;
begin
  if p_rule #>> '{primary,type}'<>'bcgc' or v_get->>'type'<>'discount_each' then
    return public.catalog_promotion_compute_before_manual_product(p_restaurant,p_location,p_rule,p_items,p_coupon_code);
  end if;

  -- Reuse the established BCGC OR matcher and all shared condition checks.
  v_rule:=jsonb_set(v_rule,'{primary,get,type}','"discount_all"'::jsonb,true);
  v_rule:=jsonb_set(v_rule,'{primary,get,discount_type}','"amount"'::jsonb,true);
  v_rule:=jsonb_set(v_rule,'{primary,get,value}','0.01'::jsonb,true);
  v_rule:=jsonb_set(v_rule,'{primary,get,include_addons}','true'::jsonb,true);
  v_result:=public.catalog_promotion_compute_before_manual_product(p_restaurant,p_location,v_rule,p_items,p_coupon_code);
  if not coalesce((v_result->>'eligible')::boolean,false) then return v_result; end if;

  -- When a claimed target product is already in the cart, use its actual
  -- selected variant/add-ons. Before it is added, show the promotion using the
  -- cheapest active variant as a positive eligibility preview.
  for v_item in
    select value from jsonb_array_elements(coalesce(p_items,'[]'::jsonb))
    where value->>'product_id'=v_get->>'product_id'
      and value->>'promotion_part'='get_product'
      and value->>'promotion_id' in(select id::text from public.catalog_promotion_definitions where restaurant_id=p_restaurant and rule=p_rule)
      and exists(select 1 from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) claimed where claimed->>'promotion_id'=value->>'promotion_id' and claimed->>'promotion_claim_id'=value->>'promotion_claim_id' and claimed->>'promotion_part'='discount')
  loop
    v_variant:=nullif(v_item->>'variant_id','')::uuid;
    if coalesce((v_get->>'any_variants')::boolean,true)=false
       and not exists(select 1 from jsonb_array_elements_text(coalesce(v_get->'variant_ids','[]'::jsonb)) x where x=v_variant::text) then continue; end if;
    if coalesce((v_get->>'allow_addons')::boolean,false) and exists(
      select 1 from jsonb_array_elements(coalesce(v_item->'addons','[]'::jsonb)) actual
      where not exists(select 1 from jsonb_array_elements(coalesce(v_get->'addons','[]'::jsonb)) allowed where allowed->>'addon_id'=actual->>'addon_id')
    ) then continue; end if;
    if not coalesce((v_get->>'allow_addons')::boolean,false) and jsonb_array_length(coalesce(v_item->'addons','[]'::jsonb))>0 then continue; end if;
    select v.price into v_base from public.variants v where v.id=v_variant and v.restaurant_id=p_restaurant and v.product_id=(v_get->>'product_id')::uuid and v.is_active;
    if not found then continue; end if;
    v_qty:=greatest(1,coalesce((v_item->>'quantity')::integer,1));
    v_base:=v_base*v_qty;
    for v_addon in select value from jsonb_array_elements(coalesce(v_item->'addons','[]'::jsonb)) loop
      select a.price*greatest(1,coalesce((v_addon->>'quantity')::integer,1))*v_qty into v_addon_price
      from public.addons a join public.product_addons pa on pa.restaurant_id=a.restaurant_id and pa.addon_id=a.id and pa.product_id=(v_get->>'product_id')::uuid
      where a.id=(v_addon->>'addon_id')::uuid and a.restaurant_id=p_restaurant and a.is_active;
      if found then v_base:=v_base+v_addon_price; end if;
    end loop;
    v_target_found:=true;
    exit;
  end loop;
  if not v_target_found then
    select v.id,v.price into v_variant,v_base from public.variants v
    where v.restaurant_id=p_restaurant and v.product_id=(v_get->>'product_id')::uuid and v.is_active
      and (coalesce((v_get->>'any_variants')::boolean,true) or exists(select 1 from jsonb_array_elements_text(coalesce(v_get->'variant_ids','[]'::jsonb)) ids where ids=v.id::text))
    order by v.price,v.id limit 1;
    if not found then return jsonb_build_object('eligible',false,'reason','discount_product_unavailable'); end if;
    if coalesce((v_get->>'allow_addons')::boolean,false) then
      select coalesce(sum(a.price),0) into v_addon_price from public.addons a
      join public.product_addons pa on pa.restaurant_id=a.restaurant_id and pa.addon_id=a.id and pa.product_id=(v_get->>'product_id')::uuid
      where a.restaurant_id=p_restaurant and a.is_active and exists(select 1 from jsonb_array_elements(coalesce(v_get->'addons','[]'::jsonb)) x where x->>'addon_id'=a.id::text);
      v_base:=v_base+v_addon_price;
    end if;
  end if;
  v_discount:=case when v_get->>'discount_type'='percent'
    then round(v_base*coalesce((v_get->>'value')::numeric,0)/100,2)
    else least(v_base,coalesce((v_get->>'value')::numeric,0)*greatest(1,v_qty)) end;
  if v_discount<=0 then return jsonb_build_object('eligible',false,'reason','discount_not_positive'); end if;
  if v_target_found then v_result:=jsonb_set(v_result,'{total}',to_jsonb(coalesce((v_result->>'total')::numeric,0)+v_base),true); end if;
  v_result:=jsonb_set(v_result,'{discount}',to_jsonb(v_discount),true);
  v_result:=jsonb_set(v_result,'{target_product_matched}',to_jsonb(v_target_found),true);
  return v_result;
exception when others then return jsonb_build_object('eligible',false,'reason','promotion_rule_invalid');
end;
$$;

alter function public.catalog_promotion_rule_valid(jsonb)
  rename to catalog_promotion_rule_valid_before_manual_product;

create or replace function public.catalog_promotion_rule_valid(p_rule jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare v_get jsonb:=p_rule #> '{primary,get}'; v_adjusted jsonb:=p_rule; v_item jsonb;
begin
  if p_rule #>> '{primary,type}'='bcgc' and v_get->>'type'='discount_each' then
    if nullif(v_get->>'product_id','') is null or v_get->>'discount_type' not in('amount','percent')
      or coalesce((v_get->>'value')::numeric,0)<=0
      or (v_get->>'discount_type'='percent' and (v_get->>'value')::numeric>100)
      or (coalesce((v_get->>'any_variants')::boolean,true)=false and jsonb_array_length(coalesce(v_get->'variant_ids','[]'::jsonb))=0)
      or (coalesce((v_get->>'allow_addons')::boolean,false) and jsonb_array_length(coalesce(v_get->'addons','[]'::jsonb))=0) then return false; end if;
    v_item:=jsonb_build_object('product_id',v_get->>'product_id','discount_type',v_get->>'discount_type','value',v_get->'value','addons',coalesce(v_get->'addons','[]'::jsonb));
    if jsonb_array_length(coalesce(v_get->'variant_ids','[]'::jsonb))>0 then v_item:=v_item||jsonb_build_object('variant_id',v_get->'variant_ids'->>0); end if;
    v_adjusted:=jsonb_set(v_adjusted,'{primary,get}',jsonb_build_object('type','discount_each','items',jsonb_build_array(v_item)),true);
    -- Legacy schema validates that each discount target is also a buy item.
    -- Add a synthetic alternative for schema validation only; the evaluator
    -- continues to use the actual OR selectors as supplied.
    v_adjusted:=jsonb_set(v_adjusted,'{primary,buy}',coalesce(v_adjusted #> '{primary,buy}','[]'::jsonb)||jsonb_build_array(jsonb_build_object('product_id',v_get->>'product_id','min_quantity',1,'max_quantity',10000,'any_variants',true,'allow_addons',false,'addons','[]'::jsonb)),true);
  end if;
  return public.catalog_promotion_rule_valid_before_manual_product(v_adjusted);
exception when others then return false;
end;
$$;

alter function public.catalog_promotion_invalidation_reason(uuid)
  rename to catalog_promotion_invalidation_reason_before_manual_product;

create or replace function public.catalog_promotion_invalidation_reason(p_promotion_id uuid)
returns text language plpgsql volatile security definer set search_path='' as $$
declare v_restaurant uuid; v_rule jsonb; v_get jsonb; v_id text;
begin
  select restaurant_id,rule into v_restaurant,v_rule from public.catalog_promotion_definitions where id=p_promotion_id;
  if not found then return 'promotion_missing'; end if;
  if v_rule #>> '{primary,type}'='bcgc' and v_rule #>> '{primary,get,type}'='discount_each' then
    v_get:=v_rule #> '{primary,get}';
    if not exists(select 1 from public.products p where p.id=(v_get->>'product_id')::uuid and p.restaurant_id=v_restaurant and p.is_active and p.product_kind='standard') then return 'product_invalidated'; end if;
    if coalesce((v_get->>'any_variants')::boolean,true) and not exists(select 1 from public.variants v where v.restaurant_id=v_restaurant and v.product_id=(v_get->>'product_id')::uuid and v.is_active) then return 'product_invalidated'; end if;
    for v_id in select value from jsonb_array_elements_text(coalesce(v_get->'variant_ids','[]'::jsonb)) loop
      if not exists(select 1 from public.variants v where v.id=v_id::uuid and v.restaurant_id=v_restaurant and v.product_id=(v_get->>'product_id')::uuid and v.is_active) then return 'product_invalidated'; end if;
    end loop;
    if coalesce((v_get->>'allow_addons')::boolean,false) then
      if not exists(select 1 from public.restaurants r where r.id=v_restaurant and r.catalog_addons_enabled) then return 'addons_disabled'; end if;
      for v_id in select value->>'addon_id' from jsonb_array_elements(coalesce(v_get->'addons','[]'::jsonb)) loop
        if not exists(select 1 from public.addons a join public.product_addons pa on pa.restaurant_id=a.restaurant_id and pa.addon_id=a.id and pa.product_id=(v_get->>'product_id')::uuid where a.id=v_id::uuid and a.restaurant_id=v_restaurant and a.is_active) then return 'addon_invalidated'; end if;
      end loop;
    end if;
  end if;
  return public.catalog_promotion_invalidation_reason_before_manual_product(p_promotion_id);
exception when others then return 'promotion_rule_invalid';
end;
$$;

alter function public.catalog_validate_open_order_promotions(uuid,uuid,jsonb,uuid)
  rename to catalog_validate_open_order_promotions_before_pending_product;

create or replace function public.catalog_validate_open_order_promotions(p_restaurant uuid,p_location uuid,p_items jsonb,p_open_order_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_item jsonb; v_promo public.catalog_promotion_definitions%rowtype; v_calc jsonb; v_clean jsonb; v_claims integer; v_used integer; v_per smallint;
begin
  select coalesce(jsonb_agg(i), '[]'::jsonb) into v_clean from jsonb_array_elements(p_items) i where coalesce(i->>'promotion_part','')<>'pending_product';
  select catalog_promotions_per_order into v_per from public.restaurants where id=p_restaurant;
  for v_item in select value from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) where value->>'promotion_part'='pending_product' loop
    select * into v_promo from public.catalog_promotion_definitions where id=(v_item->>'promotion_id')::uuid and restaurant_id=p_restaurant and enabled;
    if not found or v_promo.rule #>> '{primary,type}'<>'bcgc' or v_promo.rule #>> '{primary,get,type}'<>'discount_each'
      or public.catalog_promotion_invalidation_reason(v_promo.id) is not null then raise exception 'catalog_promotion_claim_invalid'; end if;
    v_calc:=public.catalog_promotion_compute(p_restaurant,p_location,v_promo.rule,v_clean,v_item->>'promotion_coupon_code');
    if not coalesce((v_calc->>'eligible')::boolean,false) then raise exception 'catalog_promotion_claim_invalid'; end if;
    if exists(select 1 from jsonb_array_elements(coalesce(v_promo.rule->'conditions','[]'::jsonb)) c where c->>'type'='arbitrary')
      and not exists(select 1 from public.order_promotion_authorizations a where a.restaurant_id=p_restaurant and a.claim_id=(v_item->>'promotion_claim_id')::uuid and a.promotion_id=v_promo.id and a.open_order_id=p_open_order_id and a.consumed_order_id is null) then raise exception 'catalog_promotion_admin_authorization_required'; end if;
  end loop;
  select count(*)::integer into v_claims from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) i where i->>'promotion_part' in('discount','pending_product');
  if v_per<6 and v_claims>v_per then raise exception 'catalog_promotions_limit_reached'; end if;
  for v_item in select value from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) where value->>'promotion_part' in('discount','pending_product') loop
    select count(*)::integer into v_used from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) i where i->>'promotion_id'=v_item->>'promotion_id' and i->>'promotion_part' in('discount','pending_product');
    select * into v_promo from public.catalog_promotion_definitions where id=(v_item->>'promotion_id')::uuid and restaurant_id=p_restaurant;
    if v_promo.rule #>> '{primary,type}'='bcgc'
       and v_promo.rule #>> '{primary,get,type}'<>'discount_each'
       and v_used>1 then raise exception 'catalog_promotion_claim_limit_reached'; end if;
    if v_used>coalesce(v_promo.max_claims_per_order,0) then raise exception 'catalog_promotion_claim_limit_reached'; end if;
  end loop;
  perform public.catalog_validate_open_order_promotions_before_pending_product(p_restaurant,p_location,v_clean,p_open_order_id);
  for v_item in select value from jsonb_array_elements(coalesce(v_clean,'[]'::jsonb)) i where i->>'promotion_part'='discount' loop
    select * into v_promo from public.catalog_promotion_definitions where id=(v_item->>'promotion_id')::uuid and restaurant_id=p_restaurant;
    if v_promo.rule #>> '{primary,type}'='bcgc' and v_promo.rule #>> '{primary,get,type}'='discount_each'
      and not exists(
        select 1 from jsonb_array_elements(v_clean) target
        where target->>'promotion_part'='get_product' and target->>'promotion_id'=v_promo.id::text
          and target->>'promotion_claim_id'=v_item->>'promotion_claim_id'
          and target->>'product_id'=v_promo.rule #>> '{primary,get,product_id}'
          and (coalesce((v_promo.rule #>> '{primary,get,any_variants}')::boolean,true)
            or exists(select 1 from jsonb_array_elements_text(coalesce(v_promo.rule #> '{primary,get,variant_ids}','[]'::jsonb)) allowed where allowed=target->>'variant_id'))
          and (coalesce((v_promo.rule #>> '{primary,get,allow_addons}')::boolean,false)
            or jsonb_array_length(coalesce(target->'addons','[]'::jsonb))=0)
          and (not coalesce((v_promo.rule #>> '{primary,get,allow_addons}')::boolean,false)
            or not exists(select 1 from jsonb_array_elements(coalesce(target->'addons','[]'::jsonb)) actual where not exists(select 1 from jsonb_array_elements(coalesce(v_promo.rule #> '{primary,get,addons}','[]'::jsonb)) allowed where allowed->>'addon_id'=actual->>'addon_id')))
      ) then raise exception 'catalog_promotion_target_product_required'; end if;
  end loop;
end;
$$;

create or replace function public.guard_catalog_promotion_order_item()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_marker jsonb; v_promotion uuid; v_claim uuid; v_part text; v_coupon text; v_source_open_order uuid; v_authorized_by uuid;
  v_promo public.catalog_promotion_definitions%rowtype; v_items jsonb; v_calc jsonb; v_limit smallint;
  v_location uuid; v_expected_discount numeric(12,2); v_get jsonb;
begin
  if new.concept is null or left(new.concept,13)<>'__BNW_PROMO__' then
    if exists(select 1 from public.catalog_promotions cp join public.restaurants r on r.id=cp.restaurant_id
      where cp.restaurant_id=new.restaurant_id and cp.promotional_variant_id=new.variant_id and r.catalog_promotions_enabled and cp.enabled
        and (cp.starts_at is null or cp.starts_at<=clock_timestamp()) and (cp.ends_at is null or cp.ends_at>clock_timestamp())) then return new; end if;
    if exists(select 1 from public.catalog_promotions cp where cp.restaurant_id=new.restaurant_id and cp.promotional_variant_id=new.variant_id) then raise exception 'catalog_promotion_not_current'; end if;
    return new;
  end if;
  begin v_marker:=substring(new.concept from 14)::jsonb; exception when others then raise exception 'catalog_promotion_claim_invalid'; end;
  v_promotion:=(v_marker->>'promotion_id')::uuid; v_claim:=(v_marker->>'claim_id')::uuid; v_part:=v_marker->>'part'; v_coupon:=v_marker->>'coupon_code'; v_source_open_order:=nullif(v_marker->>'source_open_order_id','')::uuid;
  select * into v_promo from public.catalog_promotion_definitions cp where cp.id=v_promotion and cp.restaurant_id=new.restaurant_id for share;
  if not found or not v_promo.enabled or not exists(select 1 from public.restaurants r where r.id=new.restaurant_id and r.catalog_promotions_enabled) then raise exception 'catalog_promotion_not_current'; end if;
  if (v_part='discount' and new.line_kind<>'expense') or (v_part='get_product' and new.line_kind<>'product') then raise exception 'catalog_promotion_claim_invalid'; end if;
  if v_part='get_product' and not exists(select 1 from public.products p where p.id=new.product_id and p.restaurant_id=new.restaurant_id and p.product_kind='standard') then raise exception 'catalog_promotion_get_item_invalid'; end if;
  if public.catalog_promotion_invalidation_reason(v_promotion) is not null then raise exception 'catalog_promotion_invalidated'; end if;
  if exists(select 1 from jsonb_array_elements(coalesce(v_promo.rule->'conditions','[]'::jsonb)) c where c->>'type'='arbitrary') then
    select a.authorized_by_admin_id into v_authorized_by from public.order_promotion_authorizations a where a.restaurant_id=new.restaurant_id and a.claim_id=v_claim and a.promotion_id=v_promotion and a.open_order_id=v_source_open_order and a.consumed_order_id is null;
    if v_authorized_by is null then raise exception 'catalog_promotion_admin_authorization_required'; end if;
  end if;
  v_location:=nullif(current_setting('bnw.promotion_location',true),'')::uuid;
  if v_part='discount' then
    select coalesce(jsonb_agg(jsonb_build_object('product_id',i.product_id,'variant_id',i.variant_id,'quantity',i.quantity,
      'addons',coalesce((select jsonb_agg(jsonb_build_object('addon_id',a.addon_id,'quantity',a.quantity)) from public.order_item_addons a where a.order_item_id=i.id),'[]'::jsonb),
      'promotion_id',i.promotion_id_snapshot::text,'promotion_claim_id',i.promotion_claim_id_snapshot::text,
      'promotion_part',case when i.promotion_id_snapshot is not null then 'get_product' else '' end)), '[]'::jsonb)
    into v_items from public.order_items i where i.order_id=new.order_id and i.restaurant_id=new.restaurant_id and i.line_kind='product';
    v_items:=v_items||jsonb_build_array(jsonb_build_object('promotion_id',v_promotion::text,'promotion_claim_id',v_claim::text,'promotion_part','discount'));
    v_calc:=public.catalog_promotion_compute(new.restaurant_id,v_location,v_promo.rule,v_items,v_coupon);
    if not coalesce((v_calc->>'eligible')::boolean,false) then raise exception 'catalog_promotion_claim_invalid'; end if;
    if v_promo.rule #>> '{primary,type}'='bcgc' and v_promo.rule #>> '{primary,get,type}'='discount_each'
      and not coalesce((v_calc->>'target_product_matched')::boolean,false) then raise exception 'catalog_promotion_target_product_required'; end if;
    select coalesce(sum(abs(i.line_total)),0)::numeric(12,2) into v_expected_discount from public.order_items i where i.order_id=new.order_id and i.restaurant_id=new.restaurant_id and i.promotion_rule_snapshot->>'part'='discount';
    v_expected_discount:=least((v_calc->>'discount')::numeric,greatest(0,(v_calc->>'total')::numeric-v_expected_discount));
    if round(abs(new.line_total),2)<>round(v_expected_discount,2) or v_expected_discount<=0 then raise exception 'catalog_promotion_claim_invalid'; end if;
    if v_promo.rule #>> '{primary,type}'='bcgc' and v_promo.rule #>> '{primary,get,type}'='bundle' and not public.catalog_promotion_bundle_complete(v_items,v_promotion,v_claim,v_promo.rule #> '{primary,get,items}') then raise exception 'catalog_promotion_get_bundle_incomplete'; end if;
    select catalog_promotions_per_order into v_limit from public.restaurants where id=new.restaurant_id;
    if v_limit<6 and (select count(*) from public.order_items i where i.order_id=new.order_id and i.restaurant_id=new.restaurant_id and i.promotion_rule_snapshot->>'part'='discount')>=v_limit then raise exception 'catalog_promotions_limit_reached'; end if;
    if v_promo.rule #>> '{primary,type}'='bcgc'
       and v_promo.rule #>> '{primary,get,type}'<>'discount_each'
       and exists(select 1 from public.order_items i where i.order_id=new.order_id and i.restaurant_id=new.restaurant_id and i.promotion_id_snapshot=v_promotion and i.promotion_rule_snapshot->>'part'='discount') then raise exception 'catalog_promotion_claim_limit_reached'; end if;
    if (select count(*) from public.order_items i where i.order_id=new.order_id and i.restaurant_id=new.restaurant_id and i.promotion_id_snapshot=v_promotion and i.promotion_rule_snapshot->>'part'='discount')>=v_promo.max_claims_per_order then raise exception 'catalog_promotion_claim_limit_reached'; end if;
  elsif v_part='get_product' then
    v_get:=v_promo.rule #> '{primary,get}';
    if v_get->>'type'='discount_each' then
      if new.product_id is distinct from (v_get->>'product_id')::uuid
        or (not coalesce((v_get->>'any_variants')::boolean,true) and not exists(select 1 from jsonb_array_elements_text(coalesce(v_get->'variant_ids','[]'::jsonb)) ids where ids=new.variant_id::text))
        or (not coalesce((v_get->>'allow_addons')::boolean,false) and jsonb_array_length(coalesce(v_marker->'addons','[]'::jsonb))>0)
        or (coalesce((v_get->>'allow_addons')::boolean,false) and exists(select 1 from jsonb_array_elements(coalesce(v_marker->'addons','[]'::jsonb)) actual where not exists(select 1 from jsonb_array_elements(coalesce(v_get->'addons','[]'::jsonb)) allowed where allowed->>'addon_id'=actual->>'addon_id'))) then raise exception 'catalog_promotion_get_item_invalid'; end if;
    elsif not exists(select 1 from jsonb_array_elements(coalesce(v_get->'items','[]'::jsonb)) r where r->>'product_id'=new.product_id::text and r->>'variant_id'=new.variant_id::text and coalesce((r->>'quantity')::integer,1)=new.quantity and public.catalog_promotion_addon_sets_equal(r->'addons',v_marker->'addons')) then
      raise exception 'catalog_promotion_get_item_invalid';
    end if;
  else raise exception 'catalog_promotion_claim_invalid'; end if;
  new.promotion_name_snapshot:=v_promo.name; new.promotion_id_snapshot:=v_promotion; new.promotion_claim_id_snapshot:=v_claim; new.promotion_authorized_by_admin_id:=v_authorized_by;
  new.promotion_rule_snapshot:=v_promo.rule||jsonb_build_object('part',v_part,'coupon_code',v_coupon,'claim_id',v_claim); new.concept:='Promoción: '||v_promo.name;
  return new;
end; $$;

revoke all on function public.catalog_promotion_compute(uuid,uuid,jsonb,jsonb,text) from public,anon,authenticated;
revoke all on function public.catalog_promotion_rule_valid(jsonb) from public,anon,authenticated;
revoke all on function public.catalog_promotion_invalidation_reason(uuid) from public,anon,authenticated;
revoke all on function public.catalog_validate_open_order_promotions(uuid,uuid,jsonb,uuid) from public,anon,authenticated;
notify pgrst,'reload schema';
