-- Tidy tasks: no VOS split. The associate keeps the full Tidy pay, past and future weeks.
-- VOS cut (rent_total) and associate pay (actual_pay) now leave Tidy tasks out of tasks x fee.
alter table public.payroll_entries alter column rent_total set expression as
  (round(((tasks - coalesce((task_counts->>'Tidy')::int, 0))::numeric * fee_per_task), 2));
alter table public.payroll_entries alter column actual_pay set expression as
  (((gross - round(((tasks - coalesce((task_counts->>'Tidy')::int, 0))::numeric * fee_per_task), 2)) + bonus) + adjustment);
