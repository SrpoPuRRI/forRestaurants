begin;

-- BCGC alternatives are OR: product/range, category, tag, or category group.
-- The fixed bundle primary keeps its existing exact AND tuple semantics.

alter function public.catalog_promotion_rule_valid(jsonb)
  rename to catalog_promotion_rule_valid_location_base;

create or replace function public.catalog_promotion_rule_valid(p_rule jsonb)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_type text := p_rule #>> '{primary,type}';
  v_condition jsonb;
  v_item jsonb;
  v_count integer;
  v_get_type text := p_rule #>> '{primary,get,type}';
  v_min integer;
  v_max integer;
  v_value numeric;
  v_trigger numeric;
  v_discount_type text;
  v_buy_count integer;
begin
  if coalesce(jsonb_typeof(p_rule), '') <> 'object'
     or coalesce(jsonb_typeof(p_rule->'conditions'), '') <> 'array'
     or coalesce(jsonb_typeof(p_rule->'primary'), '') <> 'object'
     or coalesce(v_type, '') not in ('cartwide', 'fixed_bundle', 'bcgc') then return false; end if;
  v_count := jsonb_array_length(p_rule->'conditions');
  if exists(select 1 from jsonb_array_elements(p_rule->'conditions') c where coalesce(c->>'type', '') not in ('arbitrary','coupon','period','weekday','daily_window','location')) then return false; end if;
  if (select count(*) from jsonb_array_elements(p_rule->'conditions') c where c->>'type'='coupon') > 1 then return false; end if;
  if exists(select 1 from jsonb_array_elements(p_rule->'conditions') c where c->>'type'='arbitrary') and v_count <> 1 then return false; end if;
  if exists(select 1 from jsonb_array_elements(p_rule->'conditions') c where c->>'type'='location' and coalesce(c->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then return false; end if;
  if v_type='cartwide' then
    v_trigger := coalesce((p_rule #>> '{primary,threshold}')::numeric,(p_rule #>> '{primary,min_total}')::numeric,0);
    v_discount_type := coalesce(p_rule #>> '{primary,discount,type}', 'amount');
    v_value := coalesce((p_rule #>> '{primary,discount,value}')::numeric,0);
    if v_trigger < 0.1 or v_trigger > 800 or v_value <= 0 or v_discount_type not in ('amount','percent') or (v_discount_type='amount' and v_value>800) or (v_discount_type='percent' and v_value>100) then return false; end if;
  end if;
  if v_type='fixed_bundle' and (coalesce(jsonb_typeof(p_rule #> '{primary,items}'),'')<>'array' or jsonb_array_length(p_rule #> '{primary,items}')=0 or coalesce((p_rule #>> '{primary,price}')::numeric,-1)<0) then return false; end if;
  if v_type='bcgc' then
    if coalesce(jsonb_typeof(p_rule #> '{primary,buy}'),'')<>'array'
       or (p_rule #> '{primary,buy_categories}' is not null and jsonb_typeof(p_rule #> '{primary,buy_categories}')<>'array')
       or (p_rule #> '{primary,buy_tags}' is not null and jsonb_typeof(p_rule #> '{primary,buy_tags}')<>'array')
       or (p_rule #> '{primary,buy_groups}' is not null and jsonb_typeof(p_rule #> '{primary,buy_groups}')<>'array')
       or coalesce(v_get_type,'') not in ('bundle','discount_all','discount_each') then return false; end if;
    v_buy_count := coalesce(jsonb_array_length(p_rule #> '{primary,buy}'),0)
      + coalesce(jsonb_array_length(p_rule #> '{primary,buy_categories}'),0)
      + coalesce(jsonb_array_length(p_rule #> '{primary,buy_tags}'),0)
      + coalesce(jsonb_array_length(p_rule #> '{primary,buy_groups}'),0);
    if v_buy_count=0 then return false; end if;
    if exists(select 1 from jsonb_array_elements_text(coalesce(p_rule #> '{primary,buy_categories}','[]'::jsonb)) x where x !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
       or exists(select 1 from jsonb_array_elements_text(coalesce(p_rule #> '{primary,buy_tags}','[]'::jsonb)) x where x !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
       or exists(select 1 from jsonb_array_elements_text(coalesce(p_rule #> '{primary,buy_groups}','[]'::jsonb)) x where x !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then return false; end if;
  end if;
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
      if nullif(v_item->>'product_id','') is null or v_min<1 or v_max<v_min or v_max>10000 then return false; end if;
      if (v_item ? 'variant_ids' and coalesce(jsonb_typeof(v_item->'variant_ids'),'')<>'array') or (coalesce((v_item->>'any_variants')::boolean,false)=false and coalesce(jsonb_array_length(v_item->'variant_ids'),0)=0 and nullif(v_item->>'variant_id','') is null) then return false; end if;
      if (v_item ? 'allow_addons' and coalesce(jsonb_typeof(v_item->'addons'),'')<>'array') or (coalesce((v_item->>'allow_addons')::boolean,false) and coalesce(jsonb_array_length(v_item->'addons'),0)=0) then return false; end if;
    end loop;
    if v_get_type='bundle' then
      if coalesce(jsonb_typeof(p_rule #> '{primary,get,items}'),'')<>'array' or jsonb_array_length(p_rule #> '{primary,get,items}')=0 or coalesce((p_rule #>> '{primary,get,price}')::numeric,-1)<0 then return false; end if;
      for v_item in select value from jsonb_array_elements(p_rule #> '{primary,get,items}') loop
        if nullif(v_item->>'product_id','') is null or nullif(v_item->>'variant_id','') is null or coalesce((v_item->>'quantity')::integer,0)<1 then return false; end if;
      end loop;
    elsif v_get_type='discount_all' then
      v_value:=coalesce((p_rule #>> '{primary,get,value}')::numeric,0);
      if coalesce(p_rule #>> '{primary,get,discount_type}','') not in ('amount','percent') or v_value<=0 or (p_rule #>> '{primary,get,discount_type}'='percent' and v_value>100) then return false; end if;
    elsif v_get_type='discount_each' then
      if coalesce(jsonb_typeof(p_rule #> '{primary,get,items}'),'')<>'array' or jsonb_array_length(p_rule #> '{primary,get,items}')=0 then return false; end if;
      for v_item in select value from jsonb_array_elements(p_rule #> '{primary,get,items}') loop
        v_value:=coalesce((v_item->>'value')::numeric,0);
        if nullif(v_item->>'product_id','') is null or coalesce(v_item->>'discount_type','') not in ('amount','percent') or v_value<=0 or (v_item->>'discount_type'='percent' and v_value>100) or (v_item ? 'addons' and coalesce(jsonb_typeof(v_item->'addons'),'')<>'array') then return false; end if;
      end loop;
    end if;
  end if;
  return true;
exception when others then return false;
end;
$$;

create or replace function public.catalog_promotion_bcgc_line_matches(p_spec jsonb,p_item jsonb)
returns boolean
language plpgsql immutable set search_path=''
as $$
declare v_allowed jsonb; v_cart_addon jsonb;
begin
  if p_item->>'product_id' is distinct from p_spec->>'product_id' then return false; end if;
  if coalesce((p_spec->>'any_variants')::boolean, true)=false then
    if coalesce(jsonb_array_length(p_spec->'variant_ids'),0)>0 then
      if not exists(select 1 from jsonb_array_elements_text(p_spec->'variant_ids') ids where ids=p_item->>'variant_id') then return false; end if;
    elsif nullif(p_spec->>'variant_id','') is not null and p_spec->>'variant_id' is distinct from p_item->>'variant_id' then return false; end if;
  elsif nullif(p_spec->>'variant_id','') is not null and p_spec->>'variant_id' is distinct from p_item->>'variant_id' then return false;
  end if;
  if p_spec ? 'allow_addons' then
    v_allowed:=coalesce(p_spec->'addons','[]'::jsonb);
    if not coalesce((p_spec->>'allow_addons')::boolean,false) and jsonb_array_length(coalesce(p_item->'addons','[]'::jsonb))>0 then return false; end if;
    if coalesce((p_spec->>'allow_addons')::boolean,false) then
      for v_cart_addon in select value from jsonb_array_elements(coalesce(p_item->'addons','[]'::jsonb)) loop
        if not exists(select 1 from jsonb_array_elements(v_allowed) allowed where allowed->>'addon_id'=v_cart_addon->>'addon_id') then return false; end if;
      end loop;
    end if;
  end if;
  return true;
exception when others then return false;
end;
$$;

create or replace function public.catalog_promotion_bcgc_match_indices(p_items jsonb,p_primary jsonb)
returns jsonb
language plpgsql immutable set search_path=''
as $$
declare
  v_spec jsonb; v_item jsonb; v_id text; v_index integer; v_qty integer; v_min integer; v_max integer;
  v_spec_indices jsonb; v_matches jsonb:='[]'::jsonb; v_kind text; v_selector text;
begin
  for v_spec in select value from jsonb_array_elements(coalesce(p_primary->'buy','[]'::jsonb)) loop
    v_qty:=0; v_spec_indices:='[]'::jsonb; v_min:=coalesce((v_spec->>'min_quantity')::integer,1); v_max:=coalesce((v_spec->>'max_quantity')::integer,10000);
    for v_item,v_index in select value,ordinality::integer from jsonb_array_elements(p_items) with ordinality where coalesce(value->>'promotion_part','')='' and coalesce(value->>'promotion_id','')='' loop
      if public.catalog_promotion_bcgc_line_matches(v_spec,v_item) then
        v_qty:=v_qty+coalesce((v_item->>'quantity')::integer,1);
        v_spec_indices:=v_spec_indices||jsonb_build_array(v_index);
      end if;
    end loop;
    if v_qty between v_min and v_max then
      for v_id in select value::text from jsonb_array_elements(v_spec_indices) loop
        if not (v_matches @> jsonb_build_array(v_id::integer)) then v_matches:=v_matches||jsonb_build_array(v_id::integer); end if;
      end loop;
    end if;
  end loop;
  for v_kind,v_selector in select 'category',value from jsonb_array_elements_text(coalesce(p_primary->'buy_categories','[]'::jsonb))
    union all select 'tag',value from jsonb_array_elements_text(coalesce(p_primary->'buy_tags','[]'::jsonb))
    union all select 'group',value from jsonb_array_elements_text(coalesce(p_primary->'buy_groups','[]'::jsonb)) loop
    for v_item,v_index in select value,ordinality::integer from jsonb_array_elements(p_items) with ordinality where coalesce(value->>'promotion_part','')='' and coalesce(value->>'promotion_id','')='' loop
      if (v_kind in ('category','group') and exists(select 1 from public.product_categories pc where pc.product_id=(v_item->>'product_id')::uuid and pc.category_id=v_selector::uuid))
         or (v_kind='tag' and exists(select 1 from public.product_tags pt where pt.product_id=(v_item->>'product_id')::uuid and pt.tag_id=v_selector::uuid)) then
        if not (v_matches @> jsonb_build_array(v_index)) then v_matches:=v_matches||jsonb_build_array(v_index); end if;
      end if;
    end loop;
  end loop;
  return v_matches;
exception when others then return '[]'::jsonb;
end;
$$;

alter function public.catalog_promotion_compute(uuid,uuid,jsonb,jsonb,text)
  rename to catalog_promotion_compute_location_base;

create or replace function public.catalog_promotion_compute(p_restaurant uuid,p_location uuid,p_rule jsonb,p_items jsonb,p_coupon_code text default null)
returns jsonb
language plpgsql volatile security definer set search_path=''
as $$
declare
  v_primary jsonb:=p_rule->'primary'; v_rule jsonb; v_check_rule jsonb; v_check_result jsonb; v_result jsonb; v_indices jsonb; v_eval_items jsonb:='[]'::jsonb;
  v_item jsonb; v_spec jsonb; v_addon jsonb; v_index integer; v_variant uuid; v_product uuid; v_qty integer;
  v_line numeric(12,2); v_addon_total numeric(12,2); v_buy_total numeric(12,2):=0; v_discount numeric(12,2);
  v_synthetic_buy jsonb:='[]'::jsonb; v_group record; v_each_spec jsonb; v_each_addon jsonb; v_position integer;
  v_each_total numeric(12,2); v_each_discount numeric(12,2):=0; v_any_each boolean:=false;
begin
  if v_primary->>'type'<>'bcgc' then return public.catalog_promotion_compute_location_base(p_restaurant,p_location,p_rule,p_items,p_coupon_code); end if;
  v_indices:=public.catalog_promotion_bcgc_match_indices(p_items,v_primary);
  if jsonb_array_length(v_indices)=0 then return jsonb_build_object('eligible',false,'reason','buy_alternative_not_met'); end if;
  -- Validate shared conditions and calculate the full, undiscounted cart total
  -- independently from the BCGC subset.
  v_check_rule:=jsonb_set(p_rule,'{primary}',jsonb_build_object(
    'type','cartwide','threshold',0.01,'discount',jsonb_build_object('type','amount','value',0.01)),true);
  v_check_result:=public.catalog_promotion_compute_location_base(p_restaurant,p_location,v_check_rule,p_items,p_coupon_code);
  if not coalesce((v_check_result->>'eligible')::boolean,false) then return v_check_result; end if;

  -- Adapt OR matches to the old evaluator's product/variant range contract.
  -- Each generated row represents only cart lines that passed an OR alternative.
  for v_group in
    select value->>'product_id' as product_id, value->>'variant_id' as variant_id,
      sum(coalesce((value->>'quantity')::integer,1))::integer as quantity
    from jsonb_array_elements(p_items) with ordinality
    where ordinality in (select value::integer from jsonb_array_elements(v_indices))
    group by value->>'product_id',value->>'variant_id'
  loop
    v_synthetic_buy:=v_synthetic_buy||jsonb_build_array(jsonb_build_object(
      'product_id',v_group.product_id,'variant_id',v_group.variant_id,
      'min_quantity',v_group.quantity,'max_quantity',v_group.quantity));
  end loop;
  for v_position in 1..jsonb_array_length(p_items) loop
    if v_indices @> jsonb_build_array(v_position) then
      v_eval_items:=v_eval_items||jsonb_build_array(p_items->(v_position-1));
    end if;
  end loop;
  v_rule:=jsonb_set(p_rule,'{primary,buy}',v_synthetic_buy,true);

  -- The legacy evaluator already handles bundle delivery and global discounts
  -- correctly once its buy list contains only the OR-matched cart lines.
  -- For per-product discounts it does not intersect with the buy list, so use
  -- a small internal discount to validate all other rules before calculating
  -- the real discount only across matched line indices below.
  if v_primary #>> '{get,type}'='discount_each' then
    v_rule:=jsonb_set(v_rule,'{primary,get,type}','"discount_all"'::jsonb,true);
    v_rule:=jsonb_set(v_rule,'{primary,get,discount_type}','"amount"'::jsonb,true);
    v_rule:=jsonb_set(v_rule,'{primary,get,value}','0.01'::jsonb,true);
    v_rule:=jsonb_set(v_rule,'{primary,get,include_addons}','true'::jsonb,true);
  end if;
  v_result:=public.catalog_promotion_compute_location_base(p_restaurant,p_location,v_rule,v_eval_items,p_coupon_code);
  if not coalesce((v_result->>'eligible')::boolean,false) then return v_result; end if;
  v_result:=jsonb_set(v_result,'{total}',coalesce(v_check_result->'total','0'::jsonb),true);
  if v_primary #>> '{get,type}'='discount_all' then
    for v_index in select value::integer from jsonb_array_elements(v_indices) loop
      select value into v_item from jsonb_array_elements(p_items) with ordinality where ordinality=v_index;
      v_product:=nullif(v_item->>'product_id','')::uuid; v_variant:=nullif(v_item->>'variant_id','')::uuid; v_qty:=coalesce((v_item->>'quantity')::integer,1);
      select v.price*v_qty into v_line from public.variants v where v.id=v_variant and v.restaurant_id=p_restaurant and v.product_id=v_product and v.is_active;
      if not found then continue; end if;
      if coalesce((v_primary #>> '{get,include_addons}')::boolean,false) then
        for v_addon in select value from jsonb_array_elements(coalesce(v_item->'addons','[]'::jsonb)) loop
          select a.price*coalesce((v_addon->>'quantity')::integer,1)*v_qty into v_addon_total from public.addons a where a.id=(v_addon->>'addon_id')::uuid and a.restaurant_id=p_restaurant and a.is_active;
          if found then v_line:=v_line+v_addon_total; end if;
        end loop;
      end if;
      v_buy_total:=v_buy_total+v_line;
    end loop;
    v_discount:=case when v_primary #>> '{get,discount_type}'='percent' then round(v_buy_total*(v_primary #>> '{get,value}')::numeric/100,2) else (v_primary #>> '{get,value}')::numeric end;
    v_result:=jsonb_set(v_result,'{discount}',to_jsonb(greatest(0,v_discount)),true);
    v_result:=jsonb_set(v_result,'{discount_base}',to_jsonb(v_buy_total),true);
  elsif v_primary #>> '{get,type}'='discount_each' then
    for v_index in select value::integer from jsonb_array_elements(v_indices) loop
      select value into v_item from jsonb_array_elements(p_items) with ordinality where ordinality=v_index;
      v_product:=nullif(v_item->>'product_id','')::uuid;
      v_variant:=nullif(v_item->>'variant_id','')::uuid;
      v_qty:=coalesce((v_item->>'quantity')::integer,1);
      for v_each_spec in select value from jsonb_array_elements(coalesce(v_primary #> '{get,items}','[]'::jsonb)) loop
        if v_each_spec->>'product_id' is distinct from v_product::text
          or (nullif(v_each_spec->>'variant_id','') is not null and v_each_spec->>'variant_id' is distinct from v_variant::text) then continue; end if;
        select v.price*v_qty into v_each_total from public.variants v
        where v.id=v_variant and v.restaurant_id=p_restaurant and v.product_id=v_product and v.is_active;
        if not found then continue; end if;
        for v_each_addon in select value from jsonb_array_elements(coalesce(v_each_spec->'addons','[]'::jsonb)) loop
          select a.price*coalesce((v_each_addon->>'quantity')::integer,1)*v_qty into v_addon_total
          from public.addons a join public.product_addons pa on pa.addon_id=a.id and pa.restaurant_id=a.restaurant_id
          where a.id=(v_each_addon->>'addon_id')::uuid and a.restaurant_id=p_restaurant and a.is_active and pa.product_id=v_product
            and exists(select 1 from jsonb_array_elements(coalesce(v_item->'addons','[]'::jsonb)) cart_addon where cart_addon->>'addon_id'=v_each_addon->>'addon_id');
          if found then v_each_total:=v_each_total+v_addon_total; end if;
        end loop;
        v_buy_total:=v_buy_total+v_each_total;
        v_each_discount:=v_each_discount+case when v_each_spec->>'discount_type'='percent'
          then round(v_each_total*(v_each_spec->>'value')::numeric/100,2)
          else least(v_each_total,(v_each_spec->>'value')::numeric*v_qty) end;
        v_any_each:=true;
      end loop;
    end loop;
    if not v_any_each or v_each_discount<=0 then return jsonb_build_object('eligible',false,'reason','discount_not_positive'); end if;
    v_result:=jsonb_set(v_result,'{discount}',to_jsonb(least(v_buy_total,greatest(0,round(v_each_discount,2)))),true);
    v_result:=jsonb_set(v_result,'{discount_base}',to_jsonb(v_buy_total),true);
  end if;
  return v_result;
exception when others then return jsonb_build_object('eligible',false,'reason','promotion_rule_invalid');
end;
$$;

alter function public.catalog_promotion_invalidation_reason(uuid)
  rename to catalog_promotion_invalidation_reason_location_base;

create or replace function public.catalog_promotion_invalidation_reason(p_promotion_id uuid)
returns text
language plpgsql volatile security definer set search_path=''
as $$
declare v_restaurant uuid; v_rule jsonb; v_base text; v_item jsonb; v_id text;
begin
  select restaurant_id,rule into v_restaurant,v_rule from public.catalog_promotion_definitions where id=p_promotion_id;
  if not found then return 'promotion_missing'; end if;
  v_base:=public.catalog_promotion_invalidation_reason_location_base(p_promotion_id);
  if v_base is not null then return v_base; end if;
  if exists(select 1 from jsonb_array_elements_text(coalesce(v_rule #> '{primary,buy_groups}','[]'::jsonb)) ids where not exists(select 1 from public.restaurants r where r.id=v_restaurant and r.catalog_category_groups_enabled)) then return 'groups_disabled'; end if;
  for v_id in select value from jsonb_array_elements_text(coalesce(v_rule #> '{primary,buy_categories}','[]'::jsonb)) loop
    if not exists(select 1 from public.categories c where c.id=v_id::uuid and c.restaurant_id=v_restaurant) then return 'category_invalidated'; end if;
  end loop;
  for v_id in select value from jsonb_array_elements_text(coalesce(v_rule #> '{primary,buy_groups}','[]'::jsonb)) loop
    if not exists(select 1 from public.categories c where c.id=v_id::uuid and c.restaurant_id=v_restaurant) then return 'group_invalidated'; end if;
  end loop;
  if exists(select 1 from jsonb_array_elements_text(coalesce(v_rule #> '{primary,buy_tags}','[]'::jsonb)) ids where not exists(select 1 from public.tags t where t.id=ids::uuid and t.restaurant_id=v_restaurant)) then return 'tag_invalidated'; end if;
  for v_item in select value from jsonb_array_elements(coalesce(v_rule #> '{primary,buy}','[]'::jsonb)) loop
    for v_id in select value from jsonb_array_elements_text(coalesce(v_item->'variant_ids','[]'::jsonb)) loop
      if not exists(select 1 from public.variants v where v.id=v_id::uuid and v.restaurant_id=v_restaurant and v.product_id=(v_item->>'product_id')::uuid and v.is_active) then return 'product_invalidated'; end if;
    end loop;
  end loop;
  return null;
exception when others then return 'promotion_rule_invalid';
end;
$$;

revoke all on function public.catalog_promotion_rule_valid(jsonb) from public,anon,authenticated;
revoke all on function public.catalog_promotion_rule_valid_location_base(jsonb) from public,anon,authenticated;
revoke all on function public.catalog_promotion_bcgc_line_matches(jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.catalog_promotion_bcgc_match_indices(jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.catalog_promotion_compute(uuid,uuid,jsonb,jsonb,text) from public,anon,authenticated;
revoke all on function public.catalog_promotion_compute_location_base(uuid,uuid,jsonb,jsonb,text) from public,anon,authenticated;
revoke all on function public.catalog_promotion_invalidation_reason(uuid) from public,anon,authenticated;
revoke all on function public.catalog_promotion_invalidation_reason_location_base(uuid) from public,anon,authenticated;

commit;
