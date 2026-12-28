-- One team list: everyone with a portal account is also on the team list.

-- 1) Add people who made an account without being on the team list first.
insert into public.roster_invites (email, full_name, phone, pay_plan, claimed_by, claimed_at)
select lower(trim(u.email)), a.full_name, coalesce(a.phone, ''), a.pay_plan, a.user_id, coalesce(a.status_changed_at, a.created_at)
from public.associates a
join auth.users u on u.id = a.user_id
where a.status <> 'pending'
  and coalesce(u.email, '') like '%@%'
  and lower(trim(u.email)) not like '%@example.com'
  and not exists (select 1 from public.roster_invites i where i.claimed_by = a.user_id)
on conflict (email) do nothing;

-- 2) From now on, an approved account with no team-list match is added to the list.
create or replace function public.add_to_team_list(p_user uuid)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if exists (select 1 from public.roster_invites where claimed_by = p_user) then return; end if;
  insert into public.roster_invites (email, full_name, phone, pay_plan, claimed_by, claimed_at)
  select lower(trim(u.email)), a.full_name, coalesce(a.phone, ''), a.pay_plan, a.user_id, now()
  from public.associates a join auth.users u on u.id = a.user_id
  where a.user_id = p_user and coalesce(u.email, '') like '%@%'
  on conflict (email) do update set claimed_by = excluded.claimed_by, claimed_at = coalesce(public.roster_invites.claimed_at, now())
    where public.roster_invites.claimed_by is null;
end $$;
revoke all on function public.add_to_team_list(uuid) from public, anon, authenticated;

create or replace function public.handle_new_auth_user()
 returns trigger language plpgsql security definer set search_path to '' as $function$
declare
  inv public.roster_invites;
  auto boolean;
begin
  if coalesce(new.is_anonymous, false) then return new; end if;
  select coalesce((select auto_approve from public.portal_settings limit 1), false) into auto;
  inv := public.find_invite_for(new.email, new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'phone');
  insert into public.associates (user_id, full_name, phone, email, status, pay_plan, status_changed_at)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), split_part(coalesce(new.email, 'Associate'), '@', 1)), 80),
    left(coalesce(trim(new.raw_user_meta_data->>'phone'), ''), 30),
    left(coalesce(new.email, ''), 200),
    case when auto then 'approved' else 'pending' end,
    coalesce(inv.pay_plan, 'scale_100'),
    case when auto then now() end
  )
  on conflict (user_id) do nothing;
  if auto and inv.email is not null then
    update public.roster_invites set claimed_by = new.id, claimed_at = coalesce(claimed_at, now()) where email = inv.email and (claimed_by is null or claimed_by = new.id);
  end if;
  if auto then perform public.add_to_team_list(new.id); end if;
  return new;
end $function$;

create or replace function public.associates_guard()
 returns trigger language plpgsql security definer set search_path to '' as $function$
declare
  inv public.roster_invites;
  login_email text;
begin
  new.user_id := old.user_id;
  new.created_at := old.created_at;
  if not public.is_admin() then
    new.status := old.status;
    new.pay_plan := old.pay_plan;
    return new;
  end if;
  if new.status is distinct from old.status then
    new.status_changed_at := now();
    if new.status = 'approved' and old.status = 'pending' then
      select lower(trim(email)) into login_email from auth.users where id = new.user_id;
      if not exists (select 1 from public.roster_invites where claimed_by = new.user_id) then
        inv := public.find_invite_for(login_email, new.full_name, new.phone);
        if inv.email is not null then
          if new.pay_plan is not distinct from old.pay_plan then new.pay_plan := inv.pay_plan; end if;
          update public.roster_invites set claimed_by = new.user_id, claimed_at = coalesce(claimed_at, now()) where email = inv.email and (claimed_by is null or claimed_by = new.user_id);
        elsif login_email like '%@%' then
          insert into public.roster_invites (email, full_name, phone, pay_plan, claimed_by, claimed_at)
          values (login_email, new.full_name, coalesce(new.phone, ''), new.pay_plan, new.user_id, now())
          on conflict (email) do nothing;
        end if;
      end if;
    end if;
  end if;
  return new;
end $function$;
