-- Removing an employee from the occurrence they are currently assigned to
-- stops that attendance occurrence immediately. It does not invent a checkout
-- record or report that the shift was completed.

alter table public.attendance_shift_occurrences
  drop constraint if exists attendance_shift_occurrences_status_check;
alter table public.attendance_shift_occurrences
  add constraint attendance_shift_occurrences_status_check
  check (status in ('pending','working','completed','no_show','cancelled'));

drop index if exists public.attendance_occurrences_user_active_idx;
create index attendance_occurrences_user_active_idx
  on public.attendance_shift_occurrences(auth_user_id,scheduled_start desc)
  where status not in ('completed','no_show','cancelled');

create or replace function public.account_shift_assignment_cancel_occurrences()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.attendance_shift_occurrences
  set status='cancelled',cancelled_at=coalesce(cancelled_at,clock_timestamp()),prompt_at=null
  where assignment_id=old.id
    and cancelled_at is null
    and status in ('pending','working')
    and checked_out_at is null;

  update public.employee_shift_notes notes
  set closed_at=coalesce(notes.closed_at,clock_timestamp())
  where notes.occurrence_id in (
    select occurrence.id
    from public.attendance_shift_occurrences occurrence
    where occurrence.assignment_id=old.id
      and occurrence.status='cancelled'
      and occurrence.checked_out_at is null
  );
  return old;
end; $$;
drop trigger if exists account_shift_assignment_cancel_occurrences on public.account_shift_assignments;
create trigger account_shift_assignment_cancel_occurrences
before delete on public.account_shift_assignments
for each row execute function public.account_shift_assignment_cancel_occurrences();
revoke all on function public.account_shift_assignment_cancel_occurrences() from public,anon,authenticated;

-- Normalize future occurrences that the earlier trigger cancelled with only
-- cancelled_at set, so they do not remain indexed as pending work.
update public.attendance_shift_occurrences
set status='cancelled',prompt_at=null
where status in ('pending','working')
  and cancelled_at is not null
  and checked_out_at is null;

-- The previous trigger preserved working rows when their assignment was
-- deleted. ON DELETE SET NULL left those rows detached, so reconcile them now.
update public.attendance_shift_occurrences occurrence
set status='cancelled',cancelled_at=coalesce(occurrence.cancelled_at,clock_timestamp()),prompt_at=null
where occurrence.status in ('pending','working')
  and occurrence.checked_out_at is null
  and occurrence.cancelled_at is null
  and occurrence.assignment_id is null
  and occurrence.scheduled_start<=now()
  and occurrence.planned_end>now();

update public.employee_shift_notes notes
set closed_at=coalesce(notes.closed_at,clock_timestamp())
where notes.closed_at is null
  and exists (
    select 1 from public.attendance_shift_occurrences occurrence
    where occurrence.id=notes.occurrence_id
      and occurrence.status='cancelled'
      and occurrence.checked_out_at is null
  );

create or replace function public.attendance_account_statuses(p_work_date date default null)
returns table(
  auth_user_id uuid,status text,location_id uuid,occurrence_id uuid,event_type text,
  can_check_in boolean,can_check_out boolean,scheduled_start timestamptz,
  planned_end timestamptz,prompt_at timestamptz,notice text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  actor public.accounts%rowtype;
  target_date date:=coalesce(p_work_date,(now() at time zone 'America/Lima')::date);
begin
  select account_row.* into actor
  from public.accounts account_row
  where account_row.auth_user_id=(select auth.uid()) and account_row.is_active;
  if not found then raise exception 'active_account_required'; end if;
  if target_date<>(now() at time zone 'America/Lima')::date and not public.current_has_role('admin') then
    raise exception 'attendance_history_admin_only';
  end if;

  return query
  select a.auth_user_id,
    case
      when o.id is null and exists(
        select 1 from public.attendance_records record_row
        where record_row.assistance_id=a.assistance_id
          and record_row.restaurant_id=a.restaurant_id
          and (record_row.occurred_at at time zone 'America/Lima')::date=target_date
      ) then 'Marca histórica sin turno vinculado'
      when o.id is null then 'Sin turno'
      when o.status='cancelled' then 'Turno desasignado'
      when o.status='no_show' then 'No asistió'
      when o.auto_close_reason='next_shift' then 'Sin turno'
      when target_date<(now() at time zone 'America/Lima')::date
        and o.status='pending' and o.checked_in_at is null then 'Sin marcas'
      when o.status='completed' and o.checked_out_at<o.planned_end and now()<o.planned_end
        then 'Turno completado'
      when target_date=(now() at time zone 'America/Lima')::date and now()>=o.planned_end
        then 'Sin turno'
      when o.status='completed' then 'Turno completado'
      when o.entry_required and o.checked_in_at is null then 'Pendiente'
      when o.checked_out_at is null then 'Trabajando'
      else 'Turno completado'
    end,
    coalesce(o.location_id,a.location_id),o.id,
    case when o.checked_out_at is not null then 'check_out'
      when o.checked_in_at is not null then 'check_in' else null end,
    coalesce(o.entry_required,false) and o.checked_in_at is null and o.status='pending',
    coalesce(o.exit_required,false)
      and (not o.entry_required or o.checked_in_at is not null)
      and o.checked_out_at is null and o.status='working',
    o.scheduled_start,o.planned_end,o.prompt_at,
    case when o.auto_close_reason='next_shift'
      and target_date=(now() at time zone 'America/Lima')::date
      then 'Marcamos tu salida obligatoriamente puesto que el siguiente turno está a 5 minutos de empezar.'
      else null end
  from public.accounts a
  left join lateral (
    select occurrence.*
    from public.attendance_shift_occurrences occurrence
    where occurrence.auth_user_id=a.auth_user_id
      and (
        occurrence.cancelled_at is null
        or (occurrence.status='cancelled'
          and occurrence.cancelled_at>=occurrence.scheduled_start
          and occurrence.cancelled_at<occurrence.planned_end)
      )
      and (occurrence.work_date=target_date or (
        target_date=(now() at time zone 'America/Lima')::date
        and occurrence.work_date=target_date-1
        and occurrence.scheduled_start<=now()
      ))
      and (target_date<>(now() at time zone 'America/Lima')::date or (
        now()>=occurrence.scheduled_start
        and (now()<occurrence.planned_end
          or (occurrence.prompt_at is not null and now()<occurrence.prompt_at+interval '60 seconds')
          or (occurrence.status='completed' and occurrence.checked_out_at<occurrence.planned_end))
      ))
    order by (occurrence.cancelled_at is null) desc,
      (now()>=occurrence.scheduled_start and now()<occurrence.planned_end) desc,
      case when target_date=(now() at time zone 'America/Lima')::date
        then abs(extract(epoch from (now()-occurrence.scheduled_start)))
      end,
      occurrence.scheduled_start desc
    limit 1
  ) o on true
  where a.restaurant_id=actor.restaurant_id and a.is_active
    and (public.current_has_role('admin') or a.auth_user_id=actor.auth_user_id
      or (actor.location_id is not null and a.location_id=actor.location_id))
  order by a.display_name;
end; $$;
revoke all on function public.attendance_account_statuses(date) from public,anon;
grant execute on function public.attendance_account_statuses(date) to authenticated;

-- Permissions remain available to an administrator and statistics remain
-- readable off shift. Employee operational permissions require a live,
-- uncancelled occurrence so deleting an assignment revokes them immediately.
create or replace function public.current_has_active_shift()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.accounts account_row
    join public.attendance_shift_occurrences occurrence
      on occurrence.auth_user_id=account_row.auth_user_id
     and occurrence.restaurant_id=account_row.restaurant_id
    where account_row.auth_user_id=(select auth.uid())
      and account_row.is_active
      and occurrence.location_id=account_row.location_id
      and occurrence.status in ('pending','working')
      and occurrence.cancelled_at is null
      and occurrence.checked_out_at is null
      and (not occurrence.entry_required or occurrence.checked_in_at is not null)
      and occurrence.scheduled_start<=now()
      and occurrence.planned_end>now()
  );
$$;
revoke all on function public.current_has_active_shift() from public,anon;
grant execute on function public.current_has_active_shift() to authenticated;

create or replace function public.current_has_permission(p_permission_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select
    (
      p_permission_key='statistics'
      and exists (
        select 1
        from public.accounts account_row
        join public.restaurants restaurant on restaurant.id=account_row.restaurant_id
        join public.roles assigned on assigned.id=any(account_row.role_ids)
        where account_row.auth_user_id=(select auth.uid())
          and account_row.is_active
          and restaurant.status='active'
          and assigned.id=any(restaurant.available_role_ids)
      )
    )
    or exists (
      select 1
      from public.accounts account_row
      join public.restaurants restaurant on restaurant.id=account_row.restaurant_id
      join public.roles assigned on assigned.id=any(account_row.role_ids)
      where account_row.auth_user_id=(select auth.uid())
        and account_row.is_active
        and restaurant.status='active'
        and assigned.id=any(restaurant.available_role_ids)
        and (
          assigned.key='admin'
          or (public.current_has_active_shift() and (
            (assigned.key='employee' and (
              exists (
                select 1 from public.roles enabled
                where enabled.id=any(restaurant.available_role_ids)
                  and enabled.key not in ('admin','employee')
                  and coalesce((enabled.permissions->>p_permission_key)::boolean,false)
              )
              or (p_permission_key in ('orders','payments') and not exists (
                select 1 from unnest(coalesce(restaurant.needs,'{}'::text[])) as need(key)
                where need.key<>'printing_systems'
              ))
            ))
            or (assigned.key not in ('admin','employee')
              and coalesce((assigned.permissions->>p_permission_key)::boolean,false))
          ))
        )
    );
$$;
revoke all on function public.current_has_permission(text) from public,anon;
grant execute on function public.current_has_permission(text) to authenticated,service_role;

drop policy if exists salon_floors_read on public.salon_floors;
create policy salon_floors_read on public.salon_floors for select to authenticated
  using (restaurant_id=(select public.current_restaurant_id())
    and (select public.workspace_has_need('salon'))
    and (select public.current_has_permission('salon')));
drop policy if exists salon_tables_read on public.salon_tables;
create policy salon_tables_read on public.salon_tables for select to authenticated
  using (restaurant_id=(select public.current_restaurant_id())
    and (select public.workspace_has_need('salon'))
    and (select public.current_has_permission('salon')));
drop policy if exists salon_open_order_links_read on public.salon_open_order_links;
create policy salon_open_order_links_read on public.salon_open_order_links for select to authenticated
  using (restaurant_id=(select public.current_restaurant_id())
    and (select public.workspace_has_need('salon'))
    and (select public.current_has_permission('salon')));
drop policy if exists kitchen_queue_read on public.kitchen_queue_entries;
create policy kitchen_queue_read on public.kitchen_queue_entries for select to authenticated
  using (restaurant_id=(select public.current_restaurant_id())
    and (select public.workspace_has_need('kitchen'))
    and (select public.current_has_permission('kitchen')));
drop policy if exists kitchen_events_read on public.kitchen_queue_events;
create policy kitchen_events_read on public.kitchen_queue_events for select to authenticated
  using (restaurant_id=(select public.current_restaurant_id())
    and (select public.workspace_has_need('kitchen'))
    and (select public.current_has_permission('kitchen')));
drop policy if exists salon_queue_read on public.salon_service_entries;
create policy salon_queue_read on public.salon_service_entries for select to authenticated
  using (restaurant_id=(select public.current_restaurant_id())
    and (select public.workspace_has_need('salon'))
    and (select public.current_has_permission('salon')));

-- Legacy workspace RPCs treat the base Employee role as the union of every
-- enabled role. Keep that model, but require the account to still be on shift.
create or replace function public.workspace_assert_actor(p_need text)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  rid uuid:=public.current_restaurant_id();
  actor_role text:=coalesce(public.current_role_key(),'');
begin
  if rid is null or not coalesce(public.workspace_has_need(p_need),false) then
    raise exception 'workspace_not_enabled';
  end if;
  if actor_role='admin' then return rid; end if;
  if not public.current_has_active_shift() then raise exception 'workspace_permission_denied'; end if;
  if actor_role='employee' then return rid; end if;
  if actor_role='cashier'
    and coalesce(current_setting('bnw.allow_order_queue_insert',true),'')='on'
    and public.current_has_permission('orders') then
    return rid;
  end if;
  raise exception 'workspace_permission_denied';
end; $$;

create or replace function public.workspace_can_edit_salon_map()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.current_role_key()='admin' or (
    public.current_role_key()='employee'
    and public.current_has_active_shift()
    and exists (
      select 1 from public.restaurants restaurant
      where restaurant.id=public.current_restaurant_id()
        and (restaurant.salon_waiter_map_edit or restaurant.salon_host_map_edit)
    )
  );
$$;

create or replace function public.workspace_cancel_order(p_source_order_id uuid,p_source_order_kind text)
returns void language plpgsql security definer set search_path = '' as $$
declare rid uuid:=public.current_restaurant_id(); target_table uuid;
begin
  if rid is null or p_source_order_kind is null or p_source_order_kind not in ('open','paid') then
    raise exception 'workspace_order_reference_invalid';
  end if;
  if public.current_role_key()<>'admin'
    and (public.current_role_key()<>'employee' or not public.current_has_active_shift()) then
    raise exception 'workspace_permission_denied';
  end if;
  select coalesce(
    (select kitchen_entry.table_id from public.kitchen_queue_entries kitchen_entry
      where kitchen_entry.restaurant_id=rid and kitchen_entry.source_order_id=p_source_order_id
        and kitchen_entry.source_order_kind=p_source_order_kind limit 1),
    (select salon_entry.table_id from public.salon_service_entries salon_entry
      where salon_entry.restaurant_id=rid and salon_entry.source_order_id=p_source_order_id
        and salon_entry.source_order_kind=p_source_order_kind limit 1),
    (select order_link.table_id from public.salon_open_order_links order_link
      where order_link.restaurant_id=rid and order_link.open_order_id=p_source_order_id)
  ) into target_table;
  if public.workspace_has_need('kitchen') then
    update public.kitchen_queue_entries set status='cancelled',updated_at=now()
    where restaurant_id=rid and source_order_id=p_source_order_id
      and source_order_kind=p_source_order_kind and status='queued';
  end if;
  if public.workspace_has_need('salon') then
    update public.salon_service_entries set status='cancelled'
    where restaurant_id=rid and source_order_id=p_source_order_id
      and source_order_kind=p_source_order_kind and status='ready';
  end if;
  if p_source_order_kind='open' then
    delete from public.salon_open_order_links
    where restaurant_id=rid and open_order_id=p_source_order_id;
  end if;
  update public.salon_tables table_row set status='free',updated_at=now()
  where table_row.restaurant_id=rid and table_row.id=target_table and table_row.status='occupied'
    and not exists (select 1 from public.salon_open_order_links order_link
      where order_link.table_id=table_row.id and order_link.restaurant_id=rid)
    and not exists (select 1 from public.salon_service_entries salon_entry
      where salon_entry.table_id=table_row.id and salon_entry.restaurant_id=rid and salon_entry.status='ready')
    and not exists (select 1 from public.kitchen_queue_entries kitchen_entry
      where kitchen_entry.table_id=table_row.id and kitchen_entry.restaurant_id=rid and kitchen_entry.status='queued');
end; $$;
revoke all on function public.workspace_assert_actor(text) from public,anon;
grant execute on function public.workspace_assert_actor(text) to authenticated;
revoke all on function public.workspace_can_edit_salon_map() from public,anon;
grant execute on function public.workspace_can_edit_salon_map() to authenticated;
revoke all on function public.workspace_cancel_order(uuid,text) from public,anon;
grant execute on function public.workspace_cancel_order(uuid,text) to authenticated;

-- Keep CRM failures explicit: a missing restaurant need, a missing CRM role
-- permission, and a location with no customers are different states.
create or replace function public.crm_assert_actor()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_restaurant_id uuid:=public.current_restaurant_id();
begin
  if auth.uid() is null or v_restaurant_id is null then raise exception 'active_account_required'; end if;
  if not coalesce(public.workspace_has_need('crm'),false) then raise exception 'crm_not_enabled'; end if;
  if not public.current_has_role('admin') and not public.current_has_active_shift() then
    raise exception 'crm_shift_required';
  end if;
  if not coalesce(public.current_has_permission('crm'),false) then raise exception 'crm_permission_denied'; end if;
  return v_restaurant_id;
end; $$;
revoke all on function public.crm_assert_actor() from public,anon;
grant execute on function public.crm_assert_actor() to authenticated;

-- The heatmap includes an assignment cancelled during its actual work window.
-- cancelled_at is the end of measured time; checked_out_at remains untouched.
create or replace function public.attendance_month(p_auth_user_id uuid,p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor public.accounts%rowtype;
  target public.accounts%rowtype;
  result jsonb;
  month_start date:=date_trunc('month',p_month)::date;
  fee_enabled boolean:=false;
begin
  select * into actor from public.accounts
  where auth_user_id=(select auth.uid()) and is_active;
  if not found then raise exception 'active_account_required'; end if;
  if p_auth_user_id<>actor.auth_user_id and not public.current_has_role('admin') then
    raise exception 'attendance_heatmap_forbidden';
  end if;
  select * into target from public.accounts
  where auth_user_id=p_auth_user_id and restaurant_id=actor.restaurant_id and is_active;
  if not found then raise exception 'attendance_account_not_found'; end if;
  if exists (
    select 1 from unnest(target.role_ids) assigned(role_id)
    join public.roles role_row on role_row.id=assigned.role_id
    where role_row.key='admin'
  ) then raise exception 'attendance_admin_has_no_heatmap'; end if;
  if month_start>date_trunc('month',now() at time zone 'America/Lima')::date
    and not public.current_has_role('admin') then
    raise exception 'attendance_future_month_forbidden';
  end if;
  select restaurant.employee_fee_calculation_enabled into fee_enabled
  from public.restaurants restaurant where restaurant.id=actor.restaurant_id;

  select jsonb_build_object(
    'occurrences',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',occurrence.id,'work_date',occurrence.work_date,'turn_number',occurrence.turn_number,
        'scheduled_start',occurrence.scheduled_start,'scheduled_end',occurrence.scheduled_end,
        'planned_end',occurrence.planned_end,'planned_minutes',occurrence.planned_minutes,
        'entry_required',occurrence.entry_required,'exit_required',occurrence.exit_required,
        'checked_in_at',occurrence.checked_in_at,'checked_out_at',occurrence.checked_out_at,
        'cancelled_at',occurrence.cancelled_at,'status',occurrence.status,
        'prompt_at',occurrence.prompt_at,'auto_close_reason',occurrence.auto_close_reason,
        'note',shift_note.note,'location_id',occurrence.location_id
      ) order by occurrence.work_date,occurrence.turn_number)
      from public.attendance_shift_occurrences occurrence
      left join public.employee_shift_notes shift_note on shift_note.occurrence_id=occurrence.id
      where occurrence.auth_user_id=p_auth_user_id
        and occurrence.work_date>=month_start
        and occurrence.work_date<month_start+interval '1 month'
        and (occurrence.cancelled_at is null or (
          occurrence.status='cancelled'
          and occurrence.cancelled_at>=occurrence.scheduled_start
          and occurrence.cancelled_at<occurrence.planned_end
        ))
    ),'[]'::jsonb),
    'monthly_note',(select employee_note.note from public.employee_notes employee_note where employee_note.auth_user_id=p_auth_user_id),
    'monthly_note_reset_at',(select employee_note.admin_reset_notice_at from public.employee_notes employee_note where employee_note.auth_user_id=p_auth_user_id),
    'legacy_marks',coalesce((
      select jsonb_agg(jsonb_build_object(
        'event_type',record_row.event_type,'occurred_at',record_row.occurred_at,'location_id',record_row.location_id
      ) order by record_row.occurred_at)
      from public.attendance_records record_row
      join public.accounts account_row on account_row.assistance_id=record_row.assistance_id
      where account_row.auth_user_id=p_auth_user_id
        and record_row.restaurant_id=actor.restaurant_id
        and (record_row.occurred_at at time zone 'America/Lima')::date>=month_start
        and (record_row.occurred_at at time zone 'America/Lima')::date<month_start+interval '1 month'
        and record_row.shift_occurrence_id is null
    ),'[]'::jsonb),
    'hourly_rate',case when fee_enabled then (
      select hourly_rate.rate from public.employee_hourly_rates hourly_rate
      where hourly_rate.auth_user_id=p_auth_user_id
        and hourly_rate.restaurant_id=actor.restaurant_id
        and (p_auth_user_id=actor.auth_user_id or public.current_has_role('admin'))
    ) else null end
  ) into result;
  return result;
end; $$;
revoke all on function public.attendance_month(uuid,date) from public,anon;
grant execute on function public.attendance_month(uuid,date) to authenticated;

notify pgrst,'reload schema';
