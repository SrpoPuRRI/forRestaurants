-- Administrators can perform attendance actions for staff but are never a
-- shift/attendance target themselves. Record administrator actions distinctly.
create or replace function public.attendance_apply_mark(
  p_actor_id uuid,
  p_target_id uuid,
  p_event_type text,
  p_password_verified boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor public.accounts%rowtype;
  target public.accounts%rowtype;
  restaurant public.restaurants%rowtype;
  occurrence public.attendance_shift_occurrences%rowtype;
  permitted boolean;
  record_id uuid;
  is_admin boolean;
  target_is_admin boolean;
begin
  if (coalesce(auth.role(),'') <> 'service_role' and current_user not in ('postgres','supabase_admin'))
    or p_password_verified is distinct from true then
    raise exception 'attendance_reauthentication_required';
  end if;
  if p_event_type not in ('check_in','check_out') then
    raise exception 'attendance_event_invalid';
  end if;

  select * into actor from public.accounts where auth_user_id=p_actor_id and is_active;
  if not found then raise exception 'active_account_required'; end if;
  select exists(select 1 from public.roles r where r.key='admin' and r.id=any(actor.role_ids)) into is_admin;

  select * into target from public.accounts
  where auth_user_id=p_target_id and restaurant_id=actor.restaurant_id and is_active;
  if not found then raise exception 'attendance_account_not_found'; end if;
  select exists(select 1 from public.roles r where r.key='admin' and r.id=any(target.role_ids)) into target_is_admin;
  if target_is_admin then raise exception 'attendance_admin_target_forbidden'; end if;

  select * into restaurant from public.restaurants where id=actor.restaurant_id and status='active';
  if not found then raise exception 'active_restaurant_required'; end if;
  if is_admin then
    permitted := case p_event_type
      when 'check_in' then restaurant.attendance_check_in_self or restaurant.attendance_check_in_peer_at_location
      else restaurant.attendance_check_out_self or restaurant.attendance_check_out_peer_at_location end;
  elsif p_actor_id=p_target_id then
    permitted := case p_event_type
      when 'check_in' then restaurant.attendance_check_in_self
      else restaurant.attendance_check_out_self end;
  else
    permitted := actor.location_id is not null and actor.location_id=target.location_id and
      case p_event_type
        when 'check_in' then restaurant.attendance_check_in_peer_at_location
        else restaurant.attendance_check_out_peer_at_location end;
  end if;
  if not permitted then raise exception 'attendance_permission_denied'; end if;

  perform 1 from public.attendance_shift_occurrences
  where auth_user_id=p_target_id and status <> 'completed' and cancelled_at is null for update;
  select * into occurrence from public.attendance_shift_occurrences
  where auth_user_id=p_target_id and now() >= scheduled_start
    and (now() < planned_end or
      (p_event_type='check_out' and prompt_at is not null and now()<prompt_at+interval '60 seconds'))
    and status <> 'completed' and cancelled_at is null
  order by abs(extract(epoch from (now()-scheduled_start))),scheduled_start
  limit 1 for update;
  if not found then raise exception 'attendance_no_active_shift'; end if;

  if p_event_type='check_in' then
    if not occurrence.entry_required then raise exception 'attendance_entry_not_required'; end if;
    if occurrence.checked_in_at is not null then raise exception 'attendance_already_checked_in'; end if;
    update public.attendance_shift_occurrences
      set checked_in_at=now(),last_activity_at=now(),status='working' where id=occurrence.id;
  else
    if not occurrence.exit_required then raise exception 'attendance_exit_not_required'; end if;
    if occurrence.entry_required and occurrence.checked_in_at is null then raise exception 'attendance_check_in_required'; end if;
    if occurrence.checked_out_at is not null then raise exception 'attendance_already_checked_out'; end if;
    update public.attendance_shift_occurrences
      set checked_out_at=now(),status='completed',auto_closed_at=null where id=occurrence.id;
  end if;

  insert into public.attendance_records(
    assistance_id,restaurant_id,location_id,event_type,occurred_at,recorded_at,
    recorded_by,method,shift_occurrence_id,correction_reason
  ) values(
    target.assistance_id,target.restaurant_id,occurrence.location_id,p_event_type,now(),now(),p_actor_id,
    case when is_admin then 'admin' when p_actor_id=p_target_id then 'self' else 'peer' end,
    occurrence.id,null
  ) returning id into record_id;

  if p_event_type='check_in' then
    update public.attendance_shift_occurrences set check_in_record_id=record_id where id=occurrence.id;
  else
    update public.attendance_shift_occurrences set check_out_record_id=record_id where id=occurrence.id;
    update public.employee_shift_notes set closed_at=now(),updated_at=now()
      where occurrence_id=occurrence.id and closed_at is null;
  end if;
  return record_id;
end;
$$;
revoke all on function public.attendance_apply_mark(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.attendance_apply_mark(uuid,uuid,text,boolean) to service_role;
