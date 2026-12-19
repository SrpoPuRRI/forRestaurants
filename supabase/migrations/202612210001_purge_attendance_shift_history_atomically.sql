-- A monthly Setter purge must remove a shift occurrence as one historical unit:
-- its notes, attendance marks, and sealed occurrence. Otherwise heatmaps could
-- still show a completed shift after its attendance month had been purged.

create or replace function public.setter_data_months(p_restaurant_id uuid)
returns table(month_start date, total_records bigint, category_counts jsonb)
language sql stable security definer set search_path = '' as $$
  with activity as (
    select date_trunc('month', o.paid_at at time zone 'America/Lima')::date as month_start, 'paid_orders'::text as category from public.orders o where o.restaurant_id = p_restaurant_id
    union all select date_trunc('month', tx.occurred_at at time zone 'America/Lima')::date, 'cash_transactions' from public.cash_transactions tx where tx.restaurant_id = p_restaurant_id
    union all select date_trunc('month', cs.opened_at at time zone 'America/Lima')::date, 'cash_sessions' from public.cash_sessions cs where cs.restaurant_id = p_restaurant_id
    union all select date_trunc('month', cs.closed_at at time zone 'America/Lima')::date, 'cash_sessions' from public.cash_sessions cs where cs.restaurant_id = p_restaurant_id and cs.closed_at is not null
    union all select date_trunc('month', a.occurred_at at time zone 'America/Lima')::date, 'attendance' from public.attendance_records a where a.restaurant_id = p_restaurant_id
    union all select date_trunc('month', a.recorded_at at time zone 'America/Lima')::date, 'attendance' from public.attendance_records a where a.restaurant_id = p_restaurant_id
    union all select date_trunc('month', o.work_date::timestamp)::date, 'attendance' from public.attendance_shift_occurrences o where o.restaurant_id = p_restaurant_id
    union all select date_trunc('month', c.corrected_at at time zone 'America/Lima')::date, 'payment_corrections' from public.order_correction_events c where c.restaurant_id = p_restaurant_id
    union all select date_trunc('month', e.occurred_at at time zone 'America/Lima')::date, case when e.entity_type = 'account' then 'account_history' else 'location_history' end from public.restaurant_data_audit_events e where e.restaurant_id = p_restaurant_id
    union all select date_trunc('month', o.created_at at time zone 'America/Lima')::date, 'open_orders' from public.open_orders o where o.restaurant_id = p_restaurant_id
    union all select date_trunc('month', o.closed_at at time zone 'America/Lima')::date, 'open_orders' from public.open_orders o where o.restaurant_id = p_restaurant_id and o.closed_at is not null
    union all select date_trunc('month', k.queued_at at time zone 'America/Lima')::date, 'kitchen' from public.kitchen_queue_entries k where k.restaurant_id = p_restaurant_id
    union all select date_trunc('month', k.happened_at at time zone 'America/Lima')::date, 'kitchen' from public.kitchen_queue_events k where k.restaurant_id = p_restaurant_id
    union all select date_trunc('month', s.queued_at at time zone 'America/Lima')::date, 'salon' from public.salon_service_entries s where s.restaurant_id = p_restaurant_id
    union all select date_trunc('month', s.delivered_at at time zone 'America/Lima')::date, 'salon' from public.salon_service_entries s where s.restaurant_id = p_restaurant_id and s.delivered_at is not null
    union all select date_trunc('month', l.created_at at time zone 'America/Lima')::date, 'salon' from public.salon_open_order_links l where l.restaurant_id = p_restaurant_id
    union all select date_trunc('month', j.created_at at time zone 'America/Lima')::date, 'printing' from public.printing_jobs j where j.restaurant_id = p_restaurant_id
    union all select date_trunc('month', r.created_at at time zone 'America/Lima')::date, 'printing' from public.printing_flow_runs r where r.restaurant_id = p_restaurant_id
  ), grouped as (
    select a.month_start, a.category, count(*)::bigint as amount from activity a where a.month_start is not null group by a.month_start, a.category
  )
  select g.month_start, sum(g.amount), jsonb_object_agg(g.category, g.amount order by g.category)
  from grouped g group by g.month_start order by g.month_start desc;
$$;

create or replace function public.setter_purge_data_month_with_cash_transactions(
  p_restaurant_id uuid,
  p_month_start date
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_current_month date := date_trunc('month', clock_timestamp() at time zone 'America/Lima')::date;
  v_month_start timestamptz := p_month_start::timestamp at time zone 'America/Lima';
  v_month_end timestamptz := (p_month_start + interval '1 month')::timestamp at time zone 'America/Lima';
  v_deleted_transactions bigint := 0;
  v_deleted_cash_sessions bigint := 0;
  v_deleted_shift_marks bigint := 0;
  v_deleted_shift_notes bigint := 0;
  v_deleted_shift_occurrences bigint := 0;
  v_result jsonb;
begin
  if p_restaurant_id is null or p_month_start is null or extract(day from p_month_start) <> 1 then raise exception 'invalid_restaurant_month'; end if;
  if p_month_start >= v_current_month then raise exception 'current_month_cannot_be_deleted'; end if;
  if not exists (select 1 from public.restaurants r where r.id=p_restaurant_id) then raise exception 'restaurant_not_found'; end if;

  create temporary table if not exists setter_purge_shift_occurrences(id uuid primary key) on commit drop;
  truncate table pg_temp.setter_purge_shift_occurrences;
  insert into pg_temp.setter_purge_shift_occurrences(id)
  select o.id
  from public.attendance_shift_occurrences o
  where o.restaurant_id=p_restaurant_id
    and (
      (o.work_date >= p_month_start and o.work_date < p_month_start + interval '1 month')
      or exists (
        select 1 from public.attendance_records ar
        where ar.shift_occurrence_id=o.id and ar.restaurant_id=p_restaurant_id
          and ((ar.occurred_at >= v_month_start and ar.occurred_at < v_month_end)
            or (ar.recorded_at >= v_month_start and ar.recorded_at < v_month_end))
      )
    );

  delete from public.employee_shift_notes n using pg_temp.setter_purge_shift_occurrences target
  where n.occurrence_id=target.id and n.restaurant_id=p_restaurant_id;
  get diagnostics v_deleted_shift_notes=row_count;

  delete from public.attendance_records ar using pg_temp.setter_purge_shift_occurrences target
  where ar.shift_occurrence_id=target.id and ar.restaurant_id=p_restaurant_id;
  get diagnostics v_deleted_shift_marks=row_count;

  delete from public.cash_transactions tx
  where tx.restaurant_id=p_restaurant_id and tx.occurred_at >= v_month_start and tx.occurred_at < v_month_end;
  get diagnostics v_deleted_transactions=row_count;

  v_result := public.setter_purge_data_month(p_restaurant_id,p_month_start);

  delete from public.attendance_shift_occurrences o using pg_temp.setter_purge_shift_occurrences target
  where o.id=target.id and o.restaurant_id=p_restaurant_id;
  get diagnostics v_deleted_shift_occurrences=row_count;

  delete from public.cash_sessions cs
  where cs.restaurant_id=p_restaurant_id
    and cs.state <> 'open'
    and cs.opened_at >= v_month_start and cs.opened_at < v_month_end
    and not exists(select 1 from public.orders o where o.restaurant_id=cs.restaurant_id and o.cash_session_id=cs.id)
    and not exists(select 1 from public.cash_transactions tx where tx.restaurant_id=cs.restaurant_id and tx.cash_session_id=cs.id);
  get diagnostics v_deleted_cash_sessions=row_count;

  v_result := jsonb_set(v_result,'{deleted,cash_transactions}',to_jsonb(v_deleted_transactions),true);
  v_result := jsonb_set(v_result,'{deleted,cash_sessions}',to_jsonb(v_deleted_cash_sessions),true);
  v_result := jsonb_set(v_result,'{deleted,attendance_shift_marks}',to_jsonb(v_deleted_shift_marks),true);
  v_result := jsonb_set(v_result,'{deleted,attendance_shift_notes}',to_jsonb(v_deleted_shift_notes),true);
  return jsonb_set(v_result,'{deleted,attendance_shift_occurrences}',to_jsonb(v_deleted_shift_occurrences),true);
end;
$$;

notify pgrst, 'reload schema';
