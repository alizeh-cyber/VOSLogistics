-- Consents and notices each associate has accepted (electronic records & signatures consent, privacy notice).
-- Each has a version: when a notice changes, everyone is asked to accept the new version once, without
-- re-signing their agreement or W-9. Rows are never edited; a new version is a new row.
create table public.consents (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.associates(user_id) on delete cascade,
  kind text not null check (kind in ('esign', 'privacy')),
  version text not null check (length(version) between 4 and 40),
  accepted_at timestamptz not null default now(),
  user_agent text,
  unique (user_id, kind, version)
);
alter table public.consents enable row level security;
create policy "see own consents or admin" on public.consents
  for select to authenticated using (user_id = (select auth.uid()) or public.is_admin());
create policy "accept for yourself" on public.consents
  for insert to authenticated
  with check (user_id = (select auth.uid()) and coalesce((auth.jwt()->>'is_anonymous')::boolean, false) = false);

-- The server sets the time, so it can't be backdated.
create or replace function public.consents_stamp()
returns trigger language plpgsql set search_path = '' as $$
begin new.accepted_at := now(); return new; end $$;
revoke execute on function public.consents_stamp() from public, anon, authenticated;
create trigger consents_stamp before insert on public.consents
  for each row execute function public.consents_stamp();
