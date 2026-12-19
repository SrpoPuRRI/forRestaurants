-- A configured work period counts on both calendar days when it crosses midnight.
-- Enforce the six-period daily limit in the database, including overnight periods.

do $$
declare
  v_location_id uuid;
  v_weekday integer;
  v_count integer;
begin
  for v_location_id, v_weekday, v_count in
    select l.id, days.weekday, count(h.id)::integer
    from public.locations l
    cross join generate_series(0, 6) as days(weekday)
    left join public.location_hours h
      on h.location_id = l.id
      and not h.closed
      and h.opens_at is not null
      and h.closes_at is not null
      and (
        h.weekday = days.weekday
        or (h.weekday = (days.weekday + 6) % 7 and h.ends_next_day)
      )
    group by l.id, days.weekday
    having count(h.id) > 6
  loop
    raise exception 'location_daily_shift_limit_exceeded: location %, weekday %, count %',
      v_location_id, v_weekday, v_count;
  end loop;
end;
$$;

create or replace function public.location_hours_enforce_daily_shift_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_location_ids uuid[];
  v_location_id uuid;
  v_weekday integer;
  v_count integer;
begin
  if tg_op = 'DELETE' then
    v_location_ids := array[old.location_id];
  elsif tg_op = 'UPDATE' and old.location_id is distinct from new.location_id then
    v_location_ids := array[old.location_id, new.location_id];
  else
    v_location_ids := array[new.location_id];
  end if;

  foreach v_location_id in array v_location_ids loop
    if v_location_id is null then
      continue;
    end if;

    for v_weekday in 0..6 loop
      select count(*)::integer into v_count
      from public.location_hours h
      where h.location_id = v_location_id
        and not h.closed
        and h.opens_at is not null
        and h.closes_at is not null
        and (
          h.weekday = v_weekday
          or (h.weekday = (v_weekday + 6) % 7 and h.ends_next_day)
        );

      if v_count > 6 then
        raise exception 'location_daily_shift_limit_exceeded';
      end if;
    end loop;
  end loop;

  return null;
end;
$$;

revoke all on function public.location_hours_enforce_daily_shift_limit() from public, anon, authenticated;

drop trigger if exists location_hours_daily_shift_limit on public.location_hours;
create constraint trigger location_hours_daily_shift_limit
after insert or update or delete on public.location_hours
deferrable initially deferred
for each row
execute function public.location_hours_enforce_daily_shift_limit();
