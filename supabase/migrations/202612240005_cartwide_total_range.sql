-- Validate and calculate the cart total against an inclusive minimum/maximum range.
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
  if v_type='cartwide' and (coalesce((p_rule #>> '{primary,min_total}')::numeric,(p_rule #>> '{primary,threshold}')::numeric,0)<=0 or (nullif(p_rule #>> '{primary,max_total}','') is not null and (p_rule #>> '{primary,max_total}')::numeric<coalesce((p_rule #>> '{primary,min_total}')::numeric,(p_rule #>> '{primary,threshold}')::numeric,0)) or coalesce((p_rule #>> '{primary,discount,value}')::numeric,0)<=0 or coalesce(p_rule #>> '{primary,discount,type}','') not in('amount','percent') or (p_rule #>> '{primary,discount,type}'='percent' and coalesce((p_rule #>> '{primary,discount,value}')::numeric,0)>100)) then return false; end if;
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
    if v_total<coalesce((v_rule->>'min_total')::numeric,(v_rule->>'threshold')::numeric,0) or (nullif(v_rule->>'max_total','') is not null and v_total>(v_rule->>'max_total')::numeric) then return jsonb_build_object('eligible',false,'reason','cart_threshold'); end if;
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
  return jsonb_build_object('eligible',true,'discount',v_discount,'total',v_total,'required_items',case when v_rule #>> '{get,type}'='bundle' then v_rule #> '{get,items}' else '[]'::jsonb end);
exception when others then return jsonb_build_object('eligible',false,'reason','promotion_rule_invalid');
end; $$;
