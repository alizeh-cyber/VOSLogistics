-- Team: automatic Inactive / Active.
--  * Someone who shows up with tasks on a weekly Lime report moves back to active.
--  * Someone with no tasks for 3 months moves to inactive. The clock starts at the latest of:
--    their last week worked, when an admin last moved them back to active, or (only if they've
--    never worked) when they were added to the team.
alter table public.roster_invites add column if not exists active_since timestamptz;

-- Every email that belongs to the person behind each team-list entry.
create or replace function public.team_person_emails()
returns table (invite_email text, email text)
language sql stable security definer set search_path = public as $$
  select i.email, lower(i.email) from roster_invites i
  union select i.email, lower(u.email) from roster_invites i join auth.users u on u.id = i.claimed_by
  union select i.email, lower(a.email) from roster_invites i join associates a on a.user_id = i.claimed_by
$$;
revoke all on function public.team_person_emails() from public, anon, authenticated;

-- Back to active when they do tasks on a weekly report (only recent work counts).
create or replace function public.payroll_reactivate()
returns trigger language plpgsql security definer set search_path = public as $$
declare we date;
begin
  if coalesce(new.tasks, 0) <= 0 or new.email is null then return new; end if;
  select week_end into we from payroll_weeks where week_start = new.week_start;
  if coalesce(we, new.week_start + 6) < current_date - interval '3 months' then return new; end if;
  update roster_invites r set inactive_at = null, active_since = now()
  where r.inactive_at is not null and (
    r.email in (select invite_email from team_person_emails() where email = lower(new.email))
    or r.claimed_by in (select i.claimed_by from roster_invites i
                        where i.claimed_by is not null
                          and i.email in (select invite_email from team_person_emails() where email = lower(new.email))));
  return new;
end $$;
drop trigger if exists payroll_reactivate on public.payroll_entries;
create trigger payroll_reactivate after insert or update of tasks on public.payroll_entries
  for each row execute function public.payroll_reactivate();

-- Move people with no tasks for 3 months to inactive. Admins only; the Team page runs it on load.
create or replace function public.team_auto_inactive()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not is_admin() then raise exception 'admins only'; end if;
  with person as (   -- one key per person: their account, or the entry itself if no account
    select i.email, coalesce(i.claimed_by::text, i.email) k, i.created_at, i.active_since from roster_invites i
  ), worked as (
    select p.k, max(w.week_end) last_end
    from person p join team_person_emails() e on e.invite_email = p.email
    join payroll_entries pe on lower(pe.email) = e.email and pe.tasks > 0
    join payroll_weeks w on w.week_start = pe.week_start
    group by p.k
  ), clock as (
    select p.k, greatest(coalesce(max(wk.last_end), max(p.created_at)::date), coalesce(max(p.active_since)::date, '1900-01-01')) since
    from person p left join worked wk on wk.k = p.k group by p.k
  )
  update roster_invites r set inactive_at = now()
  from clock c
  where c.k = coalesce(r.claimed_by::text, r.email) and r.inactive_at is null
    and c.since < current_date - interval '3 months';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.team_auto_inactive() from public, anon;
grant execute on function public.team_auto_inactive() to authenticated;

-- Team: last time each person signed in to the portal. Admins only.
create or replace function public.team_last_logins()
returns table (user_id uuid, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'admins only'; end if;
  return query select u.id, u.last_sign_in_at from auth.users u;
end $$;
revoke all on function public.team_last_logins() from public, anon;
grant execute on function public.team_last_logins() to authenticated;
