-- How many of each task type (Battery Swap, Move, Drop-Off, ...) each person did per week, from Lime's report.
alter table public.payroll_entries add column if not exists task_counts jsonb;

create or replace function public.payroll_import(p_start date, p_end date, p_rows jsonb, p_file text, p_lime_tasks integer, p_lime_fee numeric)
 returns table(lime_name text, email text, tasks integer, fee_per_task numeric, actual_pay numeric)
 language plpgsql security definer set search_path to ''
as $function$
#variable_conflict use_column
declare
  r jsonb;
  em text;
  missing text[] := '{}';
  f record;
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    if not exists (select 1 from public.lime_names l where l.lime_name = r->>'limeName') then
      missing := missing || (r->>'limeName');
    end if;
  end loop;
  if array_length(missing, 1) > 0 then raise exception 'unmapped:%', array_to_string(missing, '|'); end if;

  insert into public.payroll_weeks (week_start, week_end, lime_tasks, lime_fee, source_file)
  values (p_start, p_end, p_lime_tasks, p_lime_fee, p_file)
  on conflict (week_start) do update set week_end = excluded.week_end, lime_tasks = excluded.lime_tasks,
    lime_fee = excluded.lime_fee, source_file = excluded.source_file, uploaded_at = now(), uploaded_by = auth.uid();

  delete from public.payroll_entries e where e.week_start = p_start and not e.manual
    and e.lime_name not in (select x->>'limeName' from jsonb_array_elements(p_rows) x);

  for r in select * from jsonb_array_elements(p_rows) loop
    select l.email into em from public.lime_names l where l.lime_name = r->>'limeName';
    select * into f from public.fee_for(em, (r->>'tasks')::int, p_start);
    insert into public.payroll_entries as e (week_start, lime_name, email, tasks, gross, lime_bonus, plan, referrals, fee_per_task, task_counts)
    values (p_start, r->>'limeName', em, (r->>'tasks')::int, (r->>'gross')::numeric, coalesce((r->>'limeBonus')::numeric, 0), f.plan, f.referrals, f.fee,
            case when jsonb_typeof(r->'taskCounts') = 'object' then r->'taskCounts' end)
    on conflict (week_start, lime_name) do update set
      email = excluded.email, tasks = excluded.tasks, gross = excluded.gross, lime_bonus = excluded.lime_bonus,
      plan = excluded.plan, referrals = excluded.referrals,
      fee_per_task = case when e.fee_override then e.fee_per_task else excluded.fee_per_task end,
      task_counts = coalesce(excluded.task_counts, e.task_counts),
      manual = false,
      updated_at = now();
  end loop;

  perform public.referrals_refresh();

  return query select e.lime_name, e.email, e.tasks, e.fee_per_task, e.actual_pay
    from public.payroll_entries e where e.week_start = p_start order by e.lime_name;
end $function$;

-- my_earnings gains task_mix: the week's task counts by type, added up across the person's Lime accounts.
drop function if exists public.my_earnings();
create function public.my_earnings()
 returns table(week_start date, week_end date, tasks integer, actual_pay numeric, bonus numeric, adjustment numeric, notes text, task_mix jsonb)
 language sql stable security definer set search_path to ''
as $function$
  with mine as (
    select e.* from public.payroll_entries e
    where auth.uid() is not null
      and e.email in (
        select lower(u.email) from auth.users u where u.id = auth.uid()
        union select i.email from public.roster_invites i where i.claimed_by = auth.uid()
      )
  )
  select w.week_start, w.week_end, sum(e.tasks)::int, sum(e.actual_pay), sum(e.bonus),
    sum(case when coalesce(e.adjustment_note,'') ilike 'Matches amount paid%' then 0 else e.adjustment end),
    nullif(concat_ws(' · ', string_agg(nullif(e.bonus_note, ''), ' · '),
      string_agg(case when e.adjustment <> 0 and coalesce(e.adjustment_note,'') not ilike 'Matches amount paid%' then
        coalesce(nullif(e.adjustment_note, ''), 'Pay adjustment') end, ' · ')), ''),
    (select jsonb_object_agg(k, n) from (
       select t.key k, sum(t.value::int) n from mine m2, jsonb_each_text(coalesce(m2.task_counts, '{}'::jsonb)) t
       where m2.week_start = w.week_start group by t.key) x)
  from mine e join public.payroll_weeks w using (week_start)
  group by w.week_start, w.week_end
  order by w.week_start desc;
$function$;
revoke all on function public.my_earnings() from public, anon;
grant execute on function public.my_earnings() to authenticated;
