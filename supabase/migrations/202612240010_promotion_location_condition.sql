-- Promotion location conditions form one allow-list (OR within the group),
-- while all other conditions retain the existing AND semantics.

alter function public.catalog_promotion_rule_valid(jsonb)
  rename to catalog_promotion_rule_valid_base;

create or replace function public.catalog_promotion_rule_valid(p_rule jsonb)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_conditions jsonb;
  v_rule jsonb;
  v_location_count integer;
  v_distinct_location_count integer;
begin
  if coalesce(jsonb_typeof(p_rule), '') <> 'object'
    or coalesce(jsonb_typeof(p_rule->'conditions'), '') <> 'array' then
    return false;
  end if;

  select count(*)::integer, count(distinct lower(condition->>'location_id'))::integer
  into v_location_count, v_distinct_location_count
  from jsonb_array_elements(p_rule->'conditions') as entries(condition)
  where condition->>'type' = 'location';

  if v_location_count <> v_distinct_location_count then
    return false;
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_rule->'conditions') as entries(condition)
    where condition->>'type' = 'location'
      and coalesce(condition->>'location_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    return false;
  end if;

  if v_location_count > 0 and exists (
    select 1 from jsonb_array_elements(p_rule->'conditions') as entries(condition)
    where condition->>'type' = 'arbitrary'
  ) then
    return false;
  end if;

  select coalesce(jsonb_agg(condition order by ordinal), '[]'::jsonb)
  into v_conditions
  from jsonb_array_elements(p_rule->'conditions') with ordinality as entries(condition, ordinal)
  where coalesce(condition->>'type', '') <> 'location';

  v_rule := jsonb_set(p_rule, '{conditions}', v_conditions, true);
  return public.catalog_promotion_rule_valid_base(v_rule);
exception when others then
  return false;
end;
$$;

revoke all on function public.catalog_promotion_rule_valid(jsonb) from public, anon, authenticated;
revoke all on function public.catalog_promotion_rule_valid_base(jsonb) from public, anon, authenticated;

create or replace function public.guard_catalog_promotion_location_conditions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_location_count integer;
  v_active_location_count integer;
  v_distinct_location_count integer;
  v_conditions jsonb;
  v_location_names jsonb;
begin
  if not exists (
    select 1 from jsonb_array_elements(coalesce(new.rule->'conditions', '[]'::jsonb)) as entries(condition)
    where condition->>'type' = 'location'
  ) then
    return new;
  end if;

  select count(*)::integer into v_location_count
  from public.locations location
  where location.restaurant_id = new.restaurant_id and location.is_active;
  if v_location_count < 2 then
    raise exception 'catalog_promotion_location_condition_requires_multiple_locations';
  end if;

  select count(*)::integer, count(distinct lower(condition->>'location_id'))::integer
  into v_location_count, v_distinct_location_count
  from jsonb_array_elements(new.rule->'conditions') as entries(condition)
  where condition->>'type' = 'location';
  if v_location_count <> v_distinct_location_count then
    raise exception 'catalog_promotion_location_duplicate';
  end if;

  select count(*)::integer into v_active_location_count
  from public.locations location
  where location.restaurant_id = new.restaurant_id and location.is_active;

  if exists (
    select 1
    from jsonb_array_elements(new.rule->'conditions') as entries(condition)
    where condition->>'type' = 'location'
      and not exists (
        select 1 from public.locations location
        where location.id = (condition->>'location_id')::uuid
          and location.restaurant_id = new.restaurant_id
          and location.is_active
      )
  ) then
    raise exception 'catalog_promotion_location_unavailable';
  end if;

  -- Persist an unrestricted rule when every active location is selected.
  -- This keeps the meaning “all locations” if the restaurant adds another later.
  if v_location_count = v_active_location_count then
    select coalesce(jsonb_agg(condition order by ordinal), '[]'::jsonb)
    into v_conditions
    from jsonb_array_elements(new.rule->'conditions') with ordinality as entries(condition, ordinal)
    where coalesce(condition->>'type', '') <> 'location';
    new.rule := jsonb_set(new.rule, '{conditions}', v_conditions, true);
  end if;

  select coalesce(jsonb_object_agg(location.id::text, location.name), '{}'::jsonb)
  into v_location_names
  from jsonb_array_elements(new.rule->'conditions') as entries(condition)
  join public.locations location
    on location.id = (condition->>'location_id')::uuid
   and location.restaurant_id = new.restaurant_id
   and location.is_active
  where condition->>'type' = 'location';

  new.detail_snapshot := jsonb_set(
    coalesce(new.detail_snapshot, '{}'::jsonb),
    '{location_names}',
    case when v_location_count = v_active_location_count then '{}'::jsonb else v_location_names end,
    true
  );
  new.detail_snapshot := jsonb_set(new.detail_snapshot, '{rule}', new.rule, true);

  return new;
end;
$$;

revoke all on function public.guard_catalog_promotion_location_conditions() from public, anon, authenticated;
drop trigger if exists catalog_promotion_location_condition_guard on public.catalog_promotion_definitions;
create trigger catalog_promotion_location_condition_guard
before insert or update of rule, restaurant_id on public.catalog_promotion_definitions
for each row execute function public.guard_catalog_promotion_location_conditions();

alter function public.catalog_promotion_compute(uuid, uuid, jsonb, jsonb, text)
  rename to catalog_promotion_compute_base;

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
set search_path = ''
as $$
declare
  v_conditions jsonb;
  v_rule jsonb;
  v_has_location_filter boolean;
  v_location_allowed boolean;
begin
  select exists (
    select 1 from jsonb_array_elements(coalesce(p_rule->'conditions', '[]'::jsonb)) as entries(condition)
    where condition->>'type' = 'location'
  ) into v_has_location_filter;

  if v_has_location_filter then
    select exists (
      select 1
      from jsonb_array_elements(p_rule->'conditions') as entries(condition)
      join public.locations location on location.id = (condition->>'location_id')::uuid
      where condition->>'type' = 'location'
        and location.restaurant_id = p_restaurant
        and location.is_active
        and location.id = p_location
    ) into v_location_allowed;

    if not coalesce(v_location_allowed, false) then
      return jsonb_build_object('eligible', false, 'reason', 'location_not_allowed');
    end if;
  end if;

  select coalesce(jsonb_agg(condition order by ordinal), '[]'::jsonb)
  into v_conditions
  from jsonb_array_elements(coalesce(p_rule->'conditions', '[]'::jsonb)) with ordinality as entries(condition, ordinal)
  where coalesce(condition->>'type', '') <> 'location';

  v_rule := jsonb_set(p_rule, '{conditions}', v_conditions, true);
  return public.catalog_promotion_compute_base(p_restaurant, p_location, v_rule, p_items, p_coupon_code);
exception when others then
  return jsonb_build_object('eligible', false, 'reason', 'promotion_rule_invalid');
end;
$$;

revoke all on function public.catalog_promotion_compute(uuid, uuid, jsonb, jsonb, text) from public, anon, authenticated;
revoke all on function public.catalog_promotion_compute_base(uuid, uuid, jsonb, jsonb, text) from public, anon, authenticated;

alter function public.catalog_promotion_invalidation_reason(uuid)
  rename to catalog_promotion_invalidation_reason_base;

create or replace function public.catalog_promotion_invalidation_reason(p_promotion_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_restaurant uuid;
  v_rule jsonb;
  v_base_reason text;
begin
  select restaurant_id, rule into v_restaurant, v_rule
  from public.catalog_promotion_definitions where id = p_promotion_id;
  if not found then return 'promotion_missing'; end if;

  v_base_reason := public.catalog_promotion_invalidation_reason_base(p_promotion_id);
  if v_base_reason is not null then return v_base_reason; end if;

  if exists (
    select 1
    from jsonb_array_elements(coalesce(v_rule->'conditions', '[]'::jsonb)) as entries(condition)
    where condition->>'type' = 'location'
      and not exists (
        select 1 from public.locations location
        where location.id = (condition->>'location_id')::uuid
          and location.restaurant_id = v_restaurant
          and location.is_active
      )
  ) then
    return 'location_invalidated';
  end if;

  return null;
exception when others then
  return 'promotion_rule_invalid';
end;
$$;

revoke all on function public.catalog_promotion_invalidation_reason(uuid) from public, anon, authenticated;
revoke all on function public.catalog_promotion_invalidation_reason_base(uuid) from public, anon, authenticated;
