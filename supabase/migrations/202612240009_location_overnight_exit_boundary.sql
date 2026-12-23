-- Keep the location schedule's ten-minute selector rules in sync with its
-- supported end-of-day and next-day boundary values.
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
    or (extract(minute from new.closes_at)::integer % 10 <> 0 and new.closes_at <> time '23:59')
    or extract(second from new.opens_at) <> 0
    or extract(second from new.closes_at) <> 0 then
    raise exception 'location_schedule_time_step_invalid';
  end if;

  if new.ends_next_day and new.closes_at <= time '00:00' then
    raise exception 'location_schedule_overnight_end_invalid';
  end if;

  return new;
end;
$$;

revoke all on function public.location_hours_enforce_ten_minute_intervals() from public, anon, authenticated;
