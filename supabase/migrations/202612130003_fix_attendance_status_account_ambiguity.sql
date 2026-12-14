begin;

-- In a RETURNS TABLE function, output columns are PL/pgSQL variables. Qualify
-- the account lookup to avoid colliding with the auth_user_id output column.
create or replace function public.attendance_account_statuses(p_work_date date default null)
returns table(
  auth_user_id uuid,
  status text,
  location_id uuid,
  occurrence_id uuid,
  event_type text,
  can_check_in boolean,
  can_check_out boolean,
  scheduled_start timestamptz,
  planned_end timestamptz,
  prompt_at timestamptz,
  notice text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  actor public.accounts%rowtype;
  target_date date := coalesce(p_work_date, (now() at time zone 'America/Lima')::date);
begin
  select account_row.* into actor
  from public.accounts as account_row
  where account_row.auth_user_id = (select auth.uid())
    and account_row.is_active;

  if not found then raise exception 'active_account_required'; end if;
  if target_date <> (now() at time zone 'America/Lima')::date
     and not public.current_has_role('admin') then
    raise exception 'attendance_history_admin_only';
  end if;

  return query
  select a.auth_user_id,
    case
      when o.id is null and exists (
        select 1 from public.attendance_records ar
        where ar.assistance_id = a.assistance_id
          and ar.restaurant_id = a.restaurant_id
          and (ar.occurred_at at time zone 'America/Lima')::date = target_date
      ) then 'Marca histórica sin turno vinculado'
      when o.id is null then 'Sin turno'
      when o.auto_close_reason = 'next_shift' then 'Sin turno'
      when target_date < (now() at time zone 'America/Lima')::date
        and o.status = 'pending' and o.checked_in_at is null then 'Sin marcas'
      when o.status = 'completed' and o.checked_out_at < o.planned_end
        and now() < o.planned_end then 'Turno completado'
      when target_date = (now() at time zone 'America/Lima')::date
        and now() >= o.planned_end then 'Sin turno'
      when o.status = 'completed' then 'Turno completado'
      when o.entry_required and o.checked_in_at is null then 'Pendiente'
      when o.checked_out_at is null then 'Trabajando'
      else 'Turno completado'
    end,
    coalesce(o.location_id, a.location_id),
    o.id,
    case when o.checked_out_at is not null then 'check_out'
      when o.checked_in_at is not null then 'check_in' else null end,
    coalesce(o.entry_required, false) and o.checked_in_at is null and o.status = 'pending',
    coalesce(o.exit_required, false)
      and (not o.entry_required or o.checked_in_at is not null)
      and o.checked_out_at is null and o.status = 'working',
    o.scheduled_start,
    o.planned_end,
    o.prompt_at,
    case
      when o.auto_close_reason = 'next_shift'
        and target_date = (now() at time zone 'America/Lima')::date
      then 'Marcamos tu salida obligatoriamente puesto que el siguiente turno está a 5 minutos de empezar.'
      else null
    end
  from public.accounts a
  left join lateral (
    select x.*
    from public.attendance_shift_occurrences x
    where x.auth_user_id = a.auth_user_id
      and x.cancelled_at is null
      and (x.work_date = target_date or (
        target_date = (now() at time zone 'America/Lima')::date
        and x.work_date = target_date - 1
        and x.scheduled_start <= now()
      ))
      and (target_date <> (now() at time zone 'America/Lima')::date or (
        now() >= x.scheduled_start
        and (now() < x.planned_end
          or (x.prompt_at is not null and now() < x.prompt_at + interval '60 seconds')
          or (x.status = 'completed' and x.checked_out_at < x.planned_end))
      ))
    order by
      (now() >= x.scheduled_start and now() < x.planned_end) desc,
      case when target_date = (now() at time zone 'America/Lima')::date
        then abs(extract(epoch from (now() - x.scheduled_start))) end,
      x.scheduled_start desc
    limit 1
  ) o on true
  where a.restaurant_id = actor.restaurant_id
    and a.is_active
    and (public.current_has_role('admin')
      or a.auth_user_id = actor.auth_user_id
      or (actor.location_id is not null and a.location_id = actor.location_id))
  order by a.display_name;
end;
$$;

revoke all on function public.attendance_account_statuses(date) from public, anon;
grant execute on function public.attendance_account_statuses(date) to authenticated;

notify pgrst, 'reload schema';
commit;
