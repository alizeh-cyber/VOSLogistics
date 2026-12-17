alter table public.roster_invites add column if not exists source text;

-- Lifetime production per team-list person (admin only).
create or replace function public.admin_team_production()
returns table(invite_email text, tasks bigint, gross numeric, cut numeric)
language sql stable security definer set search_path to ''
as $$
  select coalesce(i1.email, i2.email), sum(e.tasks), sum(e.gross),
         sum(e.gross - e.actual_pay + e.bonus + case when e.adj_passthrough then e.adjustment else 0 end)
  from public.payroll_entries e
  left join public.roster_invites i1 on i1.email = e.email
  left join lateral (
    select i.email from public.roster_invites i join auth.users u on u.id = i.claimed_by
    where i1.email is null and lower(u.email) = e.email order by i.claimed_at limit 1) i2 on true
  where public.is_admin() and e.tasks > 0
  group by 1;
$$;
revoke all on function public.admin_team_production() from public, anon;
grant execute on function public.admin_team_production() to authenticated;
