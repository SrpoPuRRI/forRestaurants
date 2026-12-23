-- Cart Wide is a recurring threshold. Each whole multiple of the trigger
-- earns one fixed-amount claim, bounded by the per-promotion and restaurant limits.

create or replace function public.catalog_promotion_normalize_cartwide_rule(p_rule jsonb)
returns jsonb
language plpgsql
immutable
set search_path=''
as $$
declare
  v_primary jsonb;
  v_trigger numeric;
  v_discount_type text;
  v_discount numeric;
begin
  if coalesce(p_rule #>> '{primary,type}','')<>'cartwide' then return p_rule; end if;
  v_primary:=p_rule->'primary';
  v_trigger:=coalesce(
    nullif(v_primary->>'threshold','')::numeric,
    nullif(v_primary->>'min_total','')::numeric
  );
  v_discount_type:=coalesce(v_primary #>> '{discount,type}','amount');
  v_discount:=nullif(v_primary #>> '{discount,value}','')::numeric;
  if v_trigger is null or v_trigger<0.1 or v_trigger>800 or v_discount is null or v_discount<=0 then
    raise exception 'catalog_promotion_cart_trigger_invalid';
  end if;
  if v_discount_type='percent' then
    if v_discount>100 then raise exception 'catalog_promotion_cart_discount_invalid'; end if;
    -- Preserve the old percentage's value at the trigger total as a fixed
    -- amount, rounded to the editor's 10-cent increment.
    v_discount:=greatest(0.1::numeric,round(v_trigger*v_discount/100*10)/10);
  elsif v_discount_type='amount' then
    v_discount:=round(v_discount*10)/10;
  else
    raise exception 'catalog_promotion_cart_discount_invalid';
  end if;
  if v_discount<=0 or v_discount>800 then raise exception 'catalog_promotion_cart_discount_invalid'; end if;

  v_primary:=jsonb_set(v_primary-'min_total'-'max_total','{threshold}',to_jsonb(v_trigger),true);
  v_primary:=jsonb_set(v_primary,'{discount}',jsonb_build_object('type','amount','value',v_discount),true);
  return jsonb_set(p_rule,'{primary}',v_primary,true);
exception
  when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'catalog_promotion_cart_trigger_invalid';
end;
$$;

drop trigger if exists catalog_promotion_cartwide_range_normalize on public.catalog_promotion_definitions;

-- Normalize saved definitions and their live detail snapshots. Paid-order
-- snapshots are deliberately left unchanged as historical records.
update public.catalog_promotion_definitions p
set rule=public.catalog_promotion_normalize_cartwide_rule(p.rule),
    detail_snapshot=case
      when jsonb_typeof(p.detail_snapshot)='object'
        then jsonb_set(p.detail_snapshot,'{rule}',public.catalog_promotion_normalize_cartwide_rule(p.rule),true)
      else p.detail_snapshot
    end
where p.rule #>> '{primary,type}'='cartwide';

create or replace function public.normalize_catalog_promotion_cartwide_rule()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
begin
  new.rule:=public.catalog_promotion_normalize_cartwide_rule(new.rule);
  if jsonb_typeof(new.detail_snapshot)='object'
     and new.rule #>> '{primary,type}'='cartwide' then
    new.detail_snapshot:=jsonb_set(new.detail_snapshot,'{rule}',new.rule,true);
  end if;
  return new;
end;
$$;

create trigger catalog_promotion_cartwide_trigger_normalize
before insert or update on public.catalog_promotion_definitions
for each row execute function public.normalize_catalog_promotion_cartwide_rule();

create or replace function public.catalog_promotion_rule_valid(p_rule jsonb)
returns boolean
language plpgsql
volatile
set search_path=''
as $$
declare
  v_type text:=p_rule #>> '{primary,type}';
  v_condition jsonb;
  v_item jsonb;
  v_count integer;
  v_get_type text:=p_rule #>> '{primary,get,type}';
  v_min integer;
  v_max integer;
  v_value numeric;
  v_trigger numeric;
  v_discount_type text;
begin
  if coalesce(jsonb_typeof(p_rule),'')<>'object'
     or coalesce(jsonb_typeof(p_rule->'conditions'),'')<>'array'
     or coalesce(jsonb_typeof(p_rule->'primary'),'')<>'object'
     or coalesce(v_type,'') not in('cartwide','fixed_bundle','bcgc') then return false; end if;
  v_count:=jsonb_array_length(p_rule->'conditions');
  if exists(select 1 from jsonb_array_elements(p_rule->'conditions') c where coalesce(c->>'type','') not in('arbitrary','coupon','period','weekday','daily_window')) then return false; end if;
  if (select count(*) from jsonb_array_elements(p_rule->'conditions') c where c->>'type'='coupon')>1 then return false; end if;
  if exists(select 1 from jsonb_array_elements(p_rule->'conditions') c where c->>'type'='arbitrary') and v_count<>1 then return false; end if;
  if v_type='cartwide' then
    v_trigger:=coalesce((p_rule #>> '{primary,threshold}')::numeric,(p_rule #>> '{primary,min_total}')::numeric,0);
    v_discount_type:=coalesce(p_rule #>> '{primary,discount,type}','amount');
    v_value:=coalesce((p_rule #>> '{primary,discount,value}')::numeric,0);
    if v_trigger<0.1 or v_trigger>800 or v_value<=0
       or v_discount_type not in('amount','percent')
       or (v_discount_type='amount' and v_value>800)
       or (v_discount_type='percent' and v_value>100) then return false; end if;
  end if;
  if v_type='fixed_bundle' and (coalesce(jsonb_typeof(p_rule #> '{primary,items}'),'')<>'array' or jsonb_array_length(p_rule #> '{primary,items}')=0 or coalesce((p_rule #>> '{primary,price}')::numeric,-1)<0) then return false; end if;
  if v_type='bcgc' and (coalesce(jsonb_typeof(p_rule #> '{primary,buy}'),'')<>'array' or jsonb_array_length(p_rule #> '{primary,buy}')=0 or coalesce(v_get_type,'') not in('bundle','discount_all','discount_each')) then return false; end if;
  for v_condition in select value from jsonb_array_elements(p_rule->'conditions') loop
    if v_condition->>'type'='coupon' and nullif(v_condition->>'code_id','') is null then return false; end if;
    if v_condition->>'type'='period' and (nullif(v_condition->>'starts_at','') is null or nullif(v_condition->>'ends_at','') is null or (v_condition->>'starts_at')::timestamptz<clock_timestamp()+interval '5 minutes' or (v_condition->>'ends_at')::timestamptz<(v_condition->>'starts_at')::timestamptz+interval '20 minutes') then return false; end if;
    if v_condition->>'type'='weekday' and (coalesce(jsonb_typeof(v_condition->'days'),'')<>'array' or jsonb_array_length(v_condition->'days')=0 or exists(select 1 from jsonb_array_elements_text(v_condition->'days') d where d::integer not between 0 and 6)) then return false; end if;
    if v_condition->>'type'='daily_window' and (coalesce(v_condition->>'starts_at','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(v_condition->>'ends_at','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or v_condition->>'starts_at'=v_condition->>'ends_at') then return false; end if;
  end loop;
  if v_type='fixed_bundle' then
    for v_item in select value from jsonb_array_elements(p_rule #> '{primary,items}') loop
      if nullif(v_item->>'product_id','') is null or nullif(v_item->>'variant_id','') is null or coalesce((v_item->>'quantity')::integer,0)<1 or (v_item ? 'addons' and coalesce(jsonb_typeof(v_item->'addons'),'')<>'array') then return false; end if;
    end loop;
  end if;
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
end;
$$;

create or replace function public.catalog_evaluate_promotions(p_location uuid,p_items jsonb,p_coupon_code text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $$
declare
  v_restaurant uuid:=public.current_restaurant_id();
  v_promo record;
  v_result jsonb;
  v_list jsonb:='[]'::jsonb;
  v_claims integer:=0;
  v_used integer;
  v_earned integer;
  v_global smallint;
  v_discount_used numeric(12,2):=0;
begin
  if v_restaurant is null or auth.uid() is null or not public.current_has_permission('orders') then raise exception 'catalog_promotion_permission_denied'; end if;
  if jsonb_typeof(p_items)<>'array' then raise exception 'catalog_promotion_items_invalid'; end if;
  perform public.catalog_prune_promotion_codes(v_restaurant);
  select catalog_promotions_per_order into v_global from public.restaurants where id=v_restaurant;
  select count(*)::integer into v_claims from jsonb_array_elements(p_items) i where i->>'promotion_part'='discount';
  select coalesce(sum((i->>'manual_amount')::numeric),0)::numeric(12,2) into v_discount_used from jsonb_array_elements(p_items) i where i->>'promotion_part'='discount';
  for v_promo in select cp.* from public.catalog_promotion_definitions cp where cp.restaurant_id=v_restaurant and cp.enabled order by cp.created_at,cp.id loop
    if public.catalog_promotion_invalidation_reason(v_promo.id) is not null then continue; end if;
    if exists(select 1 from jsonb_array_elements(coalesce(v_promo.rule->'conditions','[]'::jsonb)) c where c->>'type'='arbitrary') and public.current_role_key()<>'admin' then continue; end if;
    v_result:=public.catalog_promotion_compute(v_restaurant,p_location,v_promo.rule,p_items,p_coupon_code);
    if not coalesce((v_result->>'eligible')::boolean,false) then continue; end if;
    v_result:=jsonb_set(v_result,'{discount}',to_jsonb(least((v_result->>'discount')::numeric,greatest(0,(v_result->>'total')::numeric-v_discount_used))));
    if coalesce((v_result->>'discount')::numeric,0)<=0 then continue; end if;
    select count(*)::integer into v_used from jsonb_array_elements(p_items) i where i->>'promotion_id'=v_promo.id::text and i->>'promotion_part'='discount';
    v_earned:=v_promo.max_claims_per_order;
    if v_promo.rule #>> '{primary,type}'='cartwide' then
      v_earned:=least(v_promo.max_claims_per_order,floor((v_result->>'total')::numeric/(v_promo.rule #>> '{primary,threshold}')::numeric)::integer);
    end if;
    if v_used>=v_earned or (v_global<6 and v_claims>=v_global) then continue; end if;
    v_list:=v_list||jsonb_build_array(jsonb_build_object('id',v_promo.id,'name',v_promo.name,'note',v_promo.note,'rule',v_promo.rule,'discount',v_result->'discount','required_items',v_result->'required_items','claim_number',v_used+1,'max_claims',v_promo.max_claims_per_order,'global_remaining',case when v_global=6 then null else v_global-v_claims end));
  end loop;
  return v_list;
end;
$$;

create or replace function public.catalog_validate_open_order_promotions(p_restaurant uuid,p_location uuid,p_items jsonb,p_open_order_id uuid)
returns void
language plpgsql
security definer
set search_path=''
as $$
declare
  v_item jsonb;
  v_promo public.catalog_promotion_definitions%rowtype;
  v_calc jsonb;
  v_claims integer:=0;
  v_claims_for_promo integer;
  v_allowed_claims integer;
  v_per smallint;
  v_total numeric:=0;
  v_expected_discount numeric(12,2);
begin
  select catalog_promotions_per_order into v_per from public.restaurants where id=p_restaurant;
  if exists(select 1 from jsonb_array_elements(p_items) i where i->>'promotion_id' is not null and (coalesce(i->>'promotion_part','') not in('discount','get_product') or i->>'promotion_claim_id' is null)) then raise exception 'catalog_promotion_claim_invalid'; end if;
  if (select count(*) from jsonb_array_elements(p_items) i where i->>'promotion_part'='discount')<>(select count(distinct i->>'promotion_claim_id') from jsonb_array_elements(p_items) i where i->>'promotion_part'='discount') then raise exception 'catalog_promotion_claim_invalid'; end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if coalesce(v_item->>'promotion_part','')<>'discount' then continue; end if;
    v_claims:=v_claims+1;
    select * into v_promo from public.catalog_promotion_definitions where id=(v_item->>'promotion_id')::uuid and restaurant_id=p_restaurant and enabled;
    if not found or public.catalog_promotion_invalidation_reason(v_promo.id) is not null then raise exception 'catalog_promotion_invalidated'; end if;
    select count(*)::integer into v_claims_for_promo from jsonb_array_elements(p_items) i where i->>'promotion_id'=v_promo.id::text and i->>'promotion_part'='discount';
    if v_claims_for_promo>v_promo.max_claims_per_order then raise exception 'catalog_promotion_claim_limit_reached'; end if;
    v_calc:=public.catalog_promotion_compute(p_restaurant,p_location,v_promo.rule,p_items,v_item->>'promotion_coupon_code');
    if not coalesce((v_calc->>'eligible')::boolean,false) then raise exception 'catalog_promotion_claim_invalid'; end if;
    if v_promo.rule #>> '{primary,type}'='cartwide' then
      v_allowed_claims:=floor((v_calc->>'total')::numeric/(v_promo.rule #>> '{primary,threshold}')::numeric)::integer;
      if v_claims_for_promo>v_allowed_claims then raise exception 'catalog_promotion_claim_limit_reached'; end if;
    end if;
    v_expected_discount:=least((v_calc->>'discount')::numeric,greatest(0,(v_calc->>'total')::numeric-v_total));
    if v_expected_discount<=0 or round((v_item->>'manual_amount')::numeric,2)<>round(v_expected_discount,2) then raise exception 'catalog_promotion_claim_invalid'; end if;
    if v_promo.rule #>> '{primary,type}'='bcgc' and v_promo.rule #>> '{primary,get,type}'='bundle'
       and not public.catalog_promotion_bundle_complete(p_items,v_promo.id,(v_item->>'promotion_claim_id')::uuid,v_promo.rule #> '{primary,get,items}') then raise exception 'catalog_promotion_get_bundle_incomplete'; end if;
    if exists(select 1 from jsonb_array_elements(coalesce(v_promo.rule->'conditions','[]'::jsonb)) c where c->>'type'='arbitrary')
       and not exists(select 1 from public.order_promotion_authorizations a where a.restaurant_id=p_restaurant and a.claim_id=(v_item->>'promotion_claim_id')::uuid and a.promotion_id=v_promo.id and a.open_order_id=p_open_order_id and a.consumed_order_id is null) then raise exception 'catalog_promotion_admin_authorization_required'; end if;
    v_total:=v_total+(v_item->>'manual_amount')::numeric;
  end loop;
  if exists(select 1 from jsonb_array_elements(p_items) i where i->>'promotion_part'='get_product' and not exists(select 1 from jsonb_array_elements(p_items) d where d->>'promotion_part'='discount' and d->>'promotion_id'=i->>'promotion_id' and d->>'promotion_claim_id'=i->>'promotion_claim_id')) then raise exception 'catalog_promotion_claim_invalid'; end if;
  if v_per<6 and v_claims>v_per then raise exception 'catalog_promotions_limit_reached'; end if;
  if v_total>0 and not exists(select 1 from public.restaurants where id=p_restaurant and catalog_promotions_enabled) then raise exception 'catalog_promotions_disabled'; end if;
end;
$$;

create or replace function public.guard_catalog_promotion_cartwide_claim_frequency()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_marker jsonb;
  v_promotion uuid;
  v_part text;
  v_promo public.catalog_promotion_definitions%rowtype;
  v_items jsonb;
  v_calc jsonb;
  v_location uuid;
  v_trigger numeric;
  v_earned integer;
  v_used integer;
begin
  if new.concept is null or left(new.concept,13)<>'__BNW_PROMO__' then return new; end if;
  begin v_marker:=substring(new.concept from 14)::jsonb; exception when others then return new; end;
  if coalesce(v_marker->>'part','')<>'discount' then return new; end if;
  v_promotion:=(v_marker->>'promotion_id')::uuid;
  select * into v_promo from public.catalog_promotion_definitions p where p.id=v_promotion and p.restaurant_id=new.restaurant_id;
  if not found or v_promo.rule #>> '{primary,type}'<>'cartwide' then return new; end if;
  v_trigger:=(v_promo.rule #>> '{primary,threshold}')::numeric;
  if v_trigger<=0 then raise exception 'catalog_promotion_rule_invalid'; end if;
  v_location:=nullif(current_setting('bnw.promotion_location',true),'')::uuid;
  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id',i.product_id,
    'variant_id',i.variant_id,
    'quantity',i.quantity,
    'addons',coalesce((select jsonb_agg(jsonb_build_object('addon_id',a.addon_id,'quantity',a.quantity)) from public.order_item_addons a where a.order_item_id=i.id),'[]'::jsonb),
    'promotion_id',i.promotion_id_snapshot::text,
    'promotion_claim_id',i.promotion_claim_id_snapshot::text,
    'promotion_part',case when i.promotion_id_snapshot is not null then 'get_product' else '' end
  )),'[]'::jsonb)
  into v_items
  from public.order_items i
  where i.order_id=new.order_id and i.restaurant_id=new.restaurant_id and i.line_kind='product';
  v_calc:=public.catalog_promotion_compute(new.restaurant_id,v_location,v_promo.rule,v_items,v_marker->>'coupon_code');
  if not coalesce((v_calc->>'eligible')::boolean,false) then raise exception 'catalog_promotion_claim_invalid'; end if;
  v_earned:=least(v_promo.max_claims_per_order,floor((v_calc->>'total')::numeric/v_trigger)::integer);
  select count(*)::integer into v_used from public.order_items i
  where i.order_id=new.order_id and i.restaurant_id=new.restaurant_id
    and i.promotion_id_snapshot=v_promotion and i.promotion_rule_snapshot->>'part'='discount';
  if v_used>=v_earned then raise exception 'catalog_promotion_claim_limit_reached'; end if;
  return new;
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception 'catalog_promotion_claim_invalid';
end;
$$;

drop trigger if exists order_items_validate_cartwide_claim_frequency on public.order_items;
create trigger order_items_validate_cartwide_claim_frequency
before insert on public.order_items
for each row execute function public.guard_catalog_promotion_cartwide_claim_frequency();

revoke all on function public.catalog_promotion_normalize_cartwide_rule(jsonb) from public,anon,authenticated;
revoke all on function public.normalize_catalog_promotion_cartwide_rule() from public,anon,authenticated;
revoke all on function public.guard_catalog_promotion_cartwide_claim_frequency() from public,anon,authenticated;
notify pgrst,'reload schema';
