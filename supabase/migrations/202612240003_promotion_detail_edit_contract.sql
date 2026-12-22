alter table public.catalog_promotion_definitions
  add column if not exists detail_snapshot jsonb not null default '{}'::jsonb;
alter table public.catalog_promotion_definitions
  drop constraint if exists catalog_promotion_definitions_detail_snapshot_object;
alter table public.catalog_promotion_definitions
  add constraint catalog_promotion_definitions_detail_snapshot_object
  check (jsonb_typeof(detail_snapshot)='object');

update public.catalog_promotion_definitions cp
set enabled=true,
    detail_snapshot=jsonb_build_object(
      'name',cp.name,
      'note',cp.note,
      'rule',cp.rule,
      'max_claims_per_order',cp.max_claims_per_order,
      'product_names',coalesce((
        select jsonb_object_agg(p.id::text,p.name) from public.products p
        where p.restaurant_id=cp.restaurant_id and p.id in (
          select (i->>'product_id')::uuid from jsonb_array_elements(coalesce(cp.rule #> '{primary,items}','[]'::jsonb)) i
          union select (i->>'product_id')::uuid from jsonb_array_elements(coalesce(cp.rule #> '{primary,buy}','[]'::jsonb)) i
          union select (i->>'product_id')::uuid from jsonb_array_elements(coalesce(cp.rule #> '{primary,get,items}','[]'::jsonb)) i
        )
      ),'{}'::jsonb),
      'variant_names',coalesce((
        select jsonb_object_agg(v.id::text,v.name) from public.variants v
        where v.restaurant_id=cp.restaurant_id and v.id in (
          select nullif(i->>'variant_id','')::uuid from jsonb_array_elements(coalesce(cp.rule #> '{primary,items}','[]'::jsonb)) i where nullif(i->>'variant_id','') is not null
          union select nullif(i->>'variant_id','')::uuid from jsonb_array_elements(coalesce(cp.rule #> '{primary,buy}','[]'::jsonb)) i where nullif(i->>'variant_id','') is not null
          union select nullif(i->>'variant_id','')::uuid from jsonb_array_elements(coalesce(cp.rule #> '{primary,get,items}','[]'::jsonb)) i where nullif(i->>'variant_id','') is not null
        )
      ),'{}'::jsonb),
      'addon_names',coalesce((
        select jsonb_object_agg(a.id::text,a.name) from public.addons a
        where a.restaurant_id=cp.restaurant_id and a.id in (
          select (addon->>'addon_id')::uuid
          from jsonb_array_elements(
            coalesce(cp.rule #> '{primary,items}','[]'::jsonb)||
            coalesce(cp.rule #> '{primary,buy}','[]'::jsonb)||
            coalesce(cp.rule #> '{primary,get,items}','[]'::jsonb)
          ) i cross join lateral jsonb_array_elements(coalesce(i->'addons','[]'::jsonb)) addon
        )
      ),'{}'::jsonb),
      'code_names',coalesce((
        select jsonb_object_agg(code->>'id',code->>'name')
        from public.restaurants r cross join lateral jsonb_array_elements(r.catalog_promotion_codes) code
        where r.id=cp.restaurant_id and code->>'id' in (
          select c->>'code_id' from jsonb_array_elements(coalesce(cp.rule->'conditions','[]'::jsonb)) c where c->>'type'='coupon'
        )
      ),'{}'::jsonb)
    );

create or replace function public.save_catalog_promotion_definition(
  p_promotion_id uuid,
  p_name text,
  p_note text,
  p_rule jsonb,
  p_max_claims integer,
  p_detail_snapshot jsonb
)
returns uuid
language plpgsql
security definer
set search_path=''
as $$
declare
  v_restaurant uuid:=public.current_restaurant_id();
  v_id uuid;
  v_snapshot jsonb;
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key()<>'admin' then
    raise exception 'catalog_promotion_permission_denied';
  end if;
  if nullif(btrim(p_name),'') is null or length(p_name)>100 or length(coalesce(p_note,''))>2000 then
    raise exception 'catalog_promotion_name_invalid';
  end if;
  if p_max_claims is null or p_max_claims not between 1 and 5
     or p_rule is null or not public.catalog_promotion_rule_valid(p_rule) then
    raise exception 'catalog_promotion_rule_invalid';
  end if;

  perform 1 from public.restaurants where id=v_restaurant for update;
  if not exists(select 1 from public.restaurants r where r.id=v_restaurant and r.catalog_promotions_enabled) then
    raise exception 'catalog_promotions_disabled';
  end if;
  if exists(
    select 1
    from jsonb_array_elements(coalesce(p_rule->'conditions','[]'::jsonb)) c
    where c->>'type'='coupon' and not exists(
      select 1 from public.restaurants r
      cross join lateral jsonb_array_elements(r.catalog_promotion_codes) code
      where r.id=v_restaurant and code->>'id'=c->>'code_id'
        and coalesce((code->>'active')::boolean,false)
        and (code->>'ends_at')::timestamptz>clock_timestamp()
    )
  ) then
    raise exception 'catalog_promotion_code_invalid';
  end if;

  if p_promotion_id is not null then
    perform 1 from public.catalog_promotion_definitions
      where id=p_promotion_id and restaurant_id=v_restaurant for update;
    if not found then raise exception 'catalog_promotion_not_found'; end if;
    if public.catalog_promotion_invalidation_reason(p_promotion_id) is not null then
      raise exception 'catalog_promotion_invalidated';
    end if;
    if exists(
      select 1 from public.open_orders o
      cross join lateral jsonb_array_elements(o.items) i
      where o.restaurant_id=v_restaurant and o.status='open'
        and i->>'promotion_id'=p_promotion_id::text
    ) then raise exception 'catalog_promotion_in_use_by_open_order'; end if;
    v_id:=p_promotion_id;
  else
    v_id:=gen_random_uuid();
  end if;

  v_snapshot:=case when jsonb_typeof(p_detail_snapshot)='object' then p_detail_snapshot else '{}'::jsonb end;
  v_snapshot:=v_snapshot||jsonb_build_object(
    'name',btrim(p_name),
    'note',coalesce(p_note,''),
    'rule',p_rule,
    'max_claims_per_order',p_max_claims
  );

  if p_promotion_id is null then
    insert into public.catalog_promotion_definitions(
      id,restaurant_id,name,note,rule,detail_snapshot,max_claims_per_order,enabled
    ) values(v_id,v_restaurant,btrim(p_name),coalesce(p_note,''),p_rule,v_snapshot,p_max_claims,true);
  else
    update public.catalog_promotion_definitions
      set name=btrim(p_name),note=coalesce(p_note,''),rule=p_rule,
          detail_snapshot=v_snapshot,max_claims_per_order=p_max_claims,
          enabled=true,updated_at=clock_timestamp()
      where id=v_id and restaurant_id=v_restaurant;
  end if;

  if public.catalog_promotion_invalidation_reason(v_id) is not null then
    raise exception 'catalog_promotion_invalidated';
  end if;
  return v_id;
end;
$$;

revoke all on function public.save_catalog_promotion_definition(uuid,text,text,jsonb,integer,jsonb) from public,anon;
grant execute on function public.save_catalog_promotion_definition(uuid,text,text,jsonb,integer,jsonb) to authenticated;

create or replace function public.create_catalog_promotion_definition(p_name text,p_note text,p_rule jsonb,p_max_claims integer default 1)
returns uuid
language plpgsql
security definer
set search_path=''
as $$
begin
  return public.save_catalog_promotion_definition(null,p_name,p_note,p_rule,p_max_claims,'{}'::jsonb);
end;
$$;
revoke all on function public.create_catalog_promotion_definition(text,text,jsonb,integer) from public,anon;
grant execute on function public.create_catalog_promotion_definition(text,text,jsonb,integer) to authenticated;

-- Promotions no longer have an on/off state. Invalidations come only from
-- broken referenced objects or feature dependencies, and remain server checked.
revoke all on function public.set_catalog_promotion_definition_enabled(uuid,boolean) from public,anon,authenticated;
