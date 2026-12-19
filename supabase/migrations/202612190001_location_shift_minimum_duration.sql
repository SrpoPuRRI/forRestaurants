create or replace function public.location_hours_enforce_minimum_duration()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_open integer;
  v_close integer;
  v_duration integer;
begin
  if new.closed then
    return new;
  end if;

  if new.opens_at is null or new.closes_at is null then
    raise exception 'location_schedule_invalid';
  end if;

  v_open := extract(hour from new.opens_at)::integer * 60 + extract(minute from new.opens_at)::integer;
  v_close := extract(hour from new.closes_at)::integer * 60 + extract(minute from new.closes_at)::integer;
  v_duration := case when new.ends_next_day then 1440 - v_open + v_close else v_close - v_open end;

  if v_duration < 20 then
    raise exception 'location_shift_minimum_duration';
  end if;

  return new;
end;
$$;

revoke all on function public.location_hours_enforce_minimum_duration() from public, anon, authenticated;

drop trigger if exists location_hours_minimum_duration on public.location_hours;
create trigger location_hours_minimum_duration
before insert or update of opens_at, closes_at, ends_next_day, closed
on public.location_hours
for each row execute function public.location_hours_enforce_minimum_duration();
