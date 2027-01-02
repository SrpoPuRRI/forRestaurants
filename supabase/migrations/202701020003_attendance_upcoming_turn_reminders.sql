alter table public.attendance_shift_occurrences
  add column if not exists reminder_15m_checked_at timestamptz;

create index if not exists attendance_shift_occurrences_upcoming_reminder_idx
  on public.attendance_shift_occurrences(scheduled_start)
  where reminder_15m_checked_at is null and status='pending' and cancelled_at is null;
