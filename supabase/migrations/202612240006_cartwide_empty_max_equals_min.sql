-- A blank cart-wide maximum means an exact cart total, equal to the minimum.
-- Keep this invariant in stored rules so the evaluator never treats NULL as unlimited.
create or replace function public.normalize_catalog_promotion_cartwide_range()
returns trigger
language plpgsql
set search_path=''
as $$
declare
  v_min numeric;
  v_max numeric;
  v_max_raw text;
  v_rule jsonb;
begin
  if coalesce(new.rule #>> '{primary,type}','')<>'cartwide' then
    return new;
  end if;

  v_min:=coalesce(
    nullif(new.rule #>> '{primary,min_total}','')::numeric,
    nullif(new.rule #>> '{primary,threshold}','')::numeric
  );
  v_max_raw:=nullif(btrim(new.rule #>> '{primary,max_total}'),'');
  v_max:=case when v_max_raw is null then v_min else v_max_raw::numeric end;

  if v_min is null or v_min<=0 or v_min>800 or v_max is null or v_max<v_min or v_max>800 then
    raise exception 'catalog_promotion_cart_range_invalid';
  end if;

  v_rule:=jsonb_set(new.rule,'{primary,min_total}',to_jsonb(v_min),true);
  v_rule:=jsonb_set(v_rule,'{primary,max_total}',to_jsonb(v_max),true);
  new.rule:=v_rule;
  if jsonb_typeof(new.detail_snapshot)='object' then
    new.detail_snapshot:=jsonb_set(new.detail_snapshot,'{rule}',v_rule,true);
  end if;
  return new;
exception
  when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'catalog_promotion_cart_range_invalid';
end;
$$;

drop trigger if exists catalog_promotion_cartwide_range_normalize on public.catalog_promotion_definitions;
create trigger catalog_promotion_cartwide_range_normalize
before insert or update on public.catalog_promotion_definitions
for each row execute function public.normalize_catalog_promotion_cartwide_range();

with cartwide_rules as (
  select
    id,
    rule,
    coalesce(
      nullif(rule #>> '{primary,min_total}','')::numeric,
      nullif(rule #>> '{primary,threshold}','')::numeric
    ) as min_total
  from public.catalog_promotion_definitions
  where rule #>> '{primary,type}'='cartwide'
    and nullif(btrim(rule #>> '{primary,max_total}'),'') is null
)
update public.catalog_promotion_definitions p
set rule=jsonb_set(
      jsonb_set(r.rule,'{primary,min_total}',to_jsonb(r.min_total),true),
      '{primary,max_total}',to_jsonb(r.min_total),true
    ),
    detail_snapshot=jsonb_set(
      coalesce(p.detail_snapshot,'{}'::jsonb),
      '{rule}',
      jsonb_set(
        jsonb_set(r.rule,'{primary,min_total}',to_jsonb(r.min_total),true),
        '{primary,max_total}',to_jsonb(r.min_total),true
      ),
      true
    )
from cartwide_rules r
where p.id=r.id and r.min_total>0 and r.min_total<=800;

revoke all on function public.normalize_catalog_promotion_cartwide_range() from public,anon,authenticated;
