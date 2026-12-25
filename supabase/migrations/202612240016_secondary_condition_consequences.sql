begin;

-- A secondary/coupon condition may use a general fixed discount or a BCGC
-- benefit. The primary condition remains optional in those two cases. A
-- Fixed Bundle benefit still requires the Fixed Bundle primary condition.
-- Keep the existing JSON contract so older saved promotions remain valid.

do $$ begin
  if to_regprocedure('public.catalog_promotion_rule_valid_before_secondary_consequence(jsonb)') is null then
    execute 'alter function public.catalog_promotion_rule_valid(jsonb) rename to catalog_promotion_rule_valid_before_secondary_consequence';
  end if;
end $$;

create or replace function public.catalog_promotion_rule_valid(p_rule jsonb)
returns boolean
language plpgsql
volatile
security definer
set search_path=''
as $$
declare
  v_rule jsonb:=p_rule;
  v_primary jsonb:=p_rule->'primary';
  v_type text:=p_rule #>> '{primary,type}';
  v_has_secondary boolean:=coalesce(jsonb_array_length(p_rule->'conditions'),0)>0;
begin
  if v_type in ('cartwide','bcgc') and coalesce((v_primary->>'condition_enabled')::boolean,true)=false then
    if not v_has_secondary then return false; end if;
    if v_type='cartwide' then
      -- 0.10 is a neutral evaluator threshold; the condition is explicitly off.
      v_rule:=jsonb_set(v_rule,'{primary,threshold}',to_jsonb(coalesce((v_primary->>'threshold')::numeric,0.10)),true);
    else
      -- The legacy validator requires a non-empty purchase selector. Add a
      -- throwaway selector only for its structural checks; never persist it.
      if coalesce(jsonb_array_length(v_primary->'buy'),0)=0
        and coalesce(jsonb_array_length(v_primary->'buy_categories'),0)=0
        and coalesce(jsonb_array_length(v_primary->'buy_tags'),0)=0
        and coalesce(jsonb_array_length(v_primary->'buy_groups'),0)=0 then
        v_rule:=jsonb_set(v_rule,'{primary,buy}',jsonb_build_array(jsonb_build_object(
          'product_id','00000000-0000-0000-0000-000000000001',
          'min_quantity',1,'max_quantity',1,'any_variants',true)),true);
      end if;
    end if;
  end if;
  return public.catalog_promotion_rule_valid_before_secondary_consequence(v_rule);
exception when others then return false;
end;
$$;

do $$ begin
  if to_regprocedure('public.catalog_promotion_compute_before_secondary_consequence(uuid,uuid,jsonb,jsonb,text)') is null then
    execute 'alter function public.catalog_promotion_compute(uuid,uuid,jsonb,jsonb,text) rename to catalog_promotion_compute_before_secondary_consequence';
  end if;
end $$;

create or replace function public.catalog_promotion_compute(
  p_restaurant uuid,
  p_location uuid,
  p_rule jsonb,
  p_items jsonb,
  p_coupon_code text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $$
declare
  v_rule jsonb:=p_rule;
  v_type text:=p_rule #>> '{primary,type}';
  v_buy jsonb:='[]'::jsonb;
begin
  if v_type='cartwide' and coalesce((p_rule #>> '{primary,condition_enabled}')::boolean,true)=false then
    -- Shared conditions determine eligibility; the tiny threshold does not add
    -- a cart condition and keeps legacy Cart Wide claim accounting compatible.
    v_rule:=jsonb_set(v_rule,'{primary,threshold}',to_jsonb(0.10::numeric),true);
    return public.catalog_promotion_compute_before_secondary_consequence(
      p_restaurant,p_location,v_rule,p_items,p_coupon_code);
  end if;

  if v_type='bcgc' and coalesce((p_rule #>> '{primary,condition_enabled}')::boolean,true)=false then
    -- With no BCGC primary, any ordinary catalog item is the purchase context;
    -- the configured consequence still supplies the benefit. Generate temporary
    -- selectors from this order only, so catalog changes do not invalidate it.
    select coalesce(jsonb_agg(jsonb_build_object(
      'product_id',x.product_id::text,'min_quantity',1,'max_quantity',10000,'any_variants',true
    )), '[]'::jsonb)
    into v_buy
    from (
      select distinct p.id as product_id
      from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) i
      join public.products p on p.id=(i->>'product_id')::uuid
      where p.restaurant_id=p_restaurant and p.is_active and p.product_kind='standard'
        and coalesce(i->>'promotion_part','')=''
        and coalesce(i->>'promotion_id','')=''
    ) x;
    if jsonb_array_length(v_buy)=0 then
      return jsonb_build_object('eligible',false,'reason','purchase_required');
    end if;
    v_rule:=jsonb_set(v_rule,'{primary,buy}',v_buy,true);
    v_rule:=jsonb_set(v_rule,'{primary,buy_categories}','[]'::jsonb,true);
    v_rule:=jsonb_set(v_rule,'{primary,buy_tags}','[]'::jsonb,true);
    v_rule:=jsonb_set(v_rule,'{primary,buy_groups}','[]'::jsonb,true);
    return public.catalog_promotion_compute_before_secondary_consequence(
      p_restaurant,p_location,v_rule,p_items,p_coupon_code);
  end if;

  return public.catalog_promotion_compute_before_secondary_consequence(
    p_restaurant,p_location,p_rule,p_items,p_coupon_code);
exception when others then
  return jsonb_build_object('eligible',false,'reason','promotion_rule_invalid');
end;
$$;

revoke all on function public.catalog_promotion_compute(uuid,uuid,jsonb,jsonb,text) from public,anon,authenticated;
revoke all on function public.catalog_promotion_rule_valid(jsonb) from public,anon,authenticated;
grant execute on function public.catalog_promotion_compute(uuid,uuid,jsonb,jsonb,text) to authenticated;
notify pgrst,'reload schema';

commit;
