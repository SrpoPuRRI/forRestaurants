-- Enforce the schedule editor's rules on persisted changes without changing
-- how already-saved schedules authorize opening an existing Cash session.

create or replace function public.location_hours_assert_overnight_buffer(p_location_id uuid, p_weekday smallint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Serialize edits to the same location so concurrent direct writes cannot
  -- both pass the deferred cross-day validation against a stale schedule.
  perform 1 from public.locations where id = p_location_id for update;

  if exists (
    select 1
    from public.location_hours overnight
    join lateral (
      select min(extract(hour from next_day.opens_at) * 60 + extract(minute from next_day.opens_at)) as first_open
      from public.location_hours next_day
      where next_day.location_id = overnight.location_id
        and next_day.weekday = ((overnight.weekday + 1) % 7)
        and not next_day.closed
    ) next_hours on next_hours.first_open is not null
    where overnight.location_id = p_location_id
      and overnight.weekday = p_weekday
      and not overnight.closed
      and overnight.ends_next_day
      and (next_hours.first_open - (extract(hour from overnight.closes_at) * 60 + extract(minute from overnight.closes_at))) not between 20 and 60
  ) then
    raise exception 'location_schedule_invalid';
  end if;
end;
$$;

revoke all on function public.location_hours_assert_overnight_buffer(uuid, smallint) from public, anon, authenticated;

create or replace function public.location_hours_enforce_overnight_buffer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op <> 'INSERT' then
    perform public.location_hours_assert_overnight_buffer(old.location_id, old.weekday);
    perform public.location_hours_assert_overnight_buffer(old.location_id, ((old.weekday + 6) % 7)::smallint);
  end if;
  if tg_op <> 'DELETE' then
    perform public.location_hours_assert_overnight_buffer(new.location_id, new.weekday);
    perform public.location_hours_assert_overnight_buffer(new.location_id, ((new.weekday + 6) % 7)::smallint);
  end if;
  return null;
end;
$$;

revoke all on function public.location_hours_enforce_overnight_buffer() from public, anon, authenticated;
drop trigger if exists location_hours_overnight_buffer on public.location_hours;
create constraint trigger location_hours_overnight_buffer
after insert or update or delete on public.location_hours
deferrable initially deferred
for each row
execute function public.location_hours_enforce_overnight_buffer();

create or replace function public.location_hours_enforce_ten_minute_intervals()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.closed then
    return new;
  end if;

  if new.opens_at is null or new.closes_at is null
    or extract(minute from new.opens_at)::integer % 10 <> 0
    or extract(minute from new.closes_at)::integer % 10 <> 0
    or extract(second from new.opens_at) <> 0
    or extract(second from new.closes_at) <> 0 then
    raise exception 'location_schedule_time_step_invalid';
  end if;

  return new;
end;
$$;

revoke all on function public.location_hours_enforce_ten_minute_intervals() from public, anon, authenticated;

drop trigger if exists location_hours_ten_minute_intervals on public.location_hours;
create trigger location_hours_ten_minute_intervals
before insert or update of opens_at, closes_at, ends_next_day, closed
on public.location_hours
for each row
execute function public.location_hours_enforce_ten_minute_intervals();
