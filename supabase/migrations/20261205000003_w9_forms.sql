-- W-9 (Request for Taxpayer Identification Number and Certification), filled out in the portal.
-- The full SSN/EIN lives only inside the signed PDF in the private "w9s" bucket.
-- The table keeps the other answers plus the last 4 digits so admins can see who has one on file.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('w9s', 'w9s', false, 5242880, array['application/pdf'])
on conflict (id) do nothing;

create policy "associates upload own w9" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'w9s'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and coalesce((auth.jwt()->>'is_anonymous')::boolean, false) = false);
create policy "owner or admin reads w9s" on storage.objects
  for select to authenticated
  using (bucket_id = 'w9s' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.is_admin()));
create policy "admin deletes w9s" on storage.objects
  for delete to authenticated using (bucket_id = 'w9s' and public.is_admin());

create table public.w9_forms (
  user_id uuid primary key references public.associates(user_id) on delete cascade,
  legal_name text not null check (length(trim(legal_name)) > 1),
  business_name text,
  tax_class text not null check (tax_class in ('individual','c_corp','s_corp','partnership','trust_estate','llc','other')),
  llc_class text check (llc_class in ('C','S','P')),
  other_class text,
  exempt_payee_code text,
  fatca_code text,
  address_line text not null check (length(trim(address_line)) > 3),
  city_state_zip text not null check (length(trim(city_state_zip)) > 4),
  tin_type text not null check (tin_type in ('ssn','ein')),
  tin_last4 text not null check (tin_last4 ~ '^[0-9]{4}$'),
  backup_withholding boolean not null default false,
  pdf_path text not null,
  signed_at timestamptz not null default now()
);
alter table public.w9_forms enable row level security;
create policy "see own w9 or admin" on public.w9_forms
  for select to authenticated using (user_id = (select auth.uid()) or public.is_admin());
create policy "add own w9" on public.w9_forms
  for insert to authenticated with check (user_id = (select auth.uid()) and pdf_path like (select auth.uid())::text || '/%');
create policy "update own w9" on public.w9_forms
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and pdf_path like (select auth.uid())::text || '/%');
create policy "admin removes w9" on public.w9_forms
  for delete to authenticated using (public.is_admin());

create or replace function public.w9_forms_touch()
returns trigger language plpgsql set search_path = '' as $$
begin new.signed_at := now(); return new; end $$;
revoke execute on function public.w9_forms_touch() from public, anon, authenticated;
create trigger w9_forms_touch before insert or update on public.w9_forms
  for each row execute function public.w9_forms_touch();
