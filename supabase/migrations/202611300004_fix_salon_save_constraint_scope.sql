-- The map saver uses an empty search_path for security. SET CONSTRAINTS with an
-- unqualified name cannot resolve the table constraint there. The replacement
-- constraint is INITIALLY DEFERRED, so this explicit statement was redundant.
do $$
declare
  v_def text;
  v_old text := 'set constraints salon_tables_restaurant_id_table_number_key deferred;';
  v_constraint text;
  v_is_deferrable boolean;
  v_is_initially_deferred boolean;
begin
  select pg_get_constraintdef(c.oid), c.condeferrable, c.condeferred
    into v_constraint, v_is_deferrable, v_is_initially_deferred
  from pg_constraint c
  where c.conrelid='public.salon_tables'::regclass
    and c.conname='salon_tables_restaurant_id_table_number_key';

  if v_constraint is null then
    alter table public.salon_tables
      add constraint salon_tables_restaurant_id_table_number_key
      unique (restaurant_id, location_id, table_number) deferrable initially deferred;
  elsif v_constraint not like '%location_id%'
     or not coalesce(v_is_deferrable, false)
     or not coalesce(v_is_initially_deferred, false) then
    alter table public.salon_tables drop constraint salon_tables_restaurant_id_table_number_key;
    alter table public.salon_tables
      add constraint salon_tables_restaurant_id_table_number_key
      unique (restaurant_id, location_id, table_number) deferrable initially deferred;
  end if;

  v_def := pg_get_functiondef('public.salon_save_map(jsonb,jsonb)'::regprocedure);
  if position(v_old in v_def)=0 then
    raise exception 'salon_save_map_constraint_statement_not_found';
  end if;
  v_def := replace(v_def, v_old, '-- Number uniqueness is deferred by the constraint declaration itself.');
  execute v_def;
end;
$$;

notify pgrst, 'reload schema';
