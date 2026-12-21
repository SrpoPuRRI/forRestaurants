-- Catalog feature switches are immediate server actions, separate from the
-- general restaurant settings save operation.

create or replace function public.set_catalog_addons_enabled(p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_restaurant uuid := public.current_restaurant_id(); v_rows integer;
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key() <> 'admin' then
    raise exception 'catalog_addon_permission_denied';
  end if;
  update public.restaurants
  set catalog_addons_enabled = p_enabled
  where id = v_restaurant;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then raise exception 'catalog_restaurant_not_found'; end if;
end;
$$;

create or replace function public.set_catalog_promotions_enabled(p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_restaurant uuid := public.current_restaurant_id(); v_rows integer;
begin
  if v_restaurant is null or auth.uid() is null or public.current_role_key() <> 'admin' then
    raise exception 'catalog_promotion_permission_denied';
  end if;
  update public.restaurants
  set catalog_promotions_enabled = p_enabled
  where id = v_restaurant;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then raise exception 'catalog_restaurant_not_found'; end if;
end;
$$;

revoke all on function public.set_catalog_addons_enabled(boolean) from public, anon;
grant execute on function public.set_catalog_addons_enabled(boolean) to authenticated;
revoke all on function public.set_catalog_promotions_enabled(boolean) from public, anon;
grant execute on function public.set_catalog_promotions_enabled(boolean) to authenticated;
notify pgrst, 'reload schema';
