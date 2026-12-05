-- Driver's license / state ID photos, uploaded when signing the agreement (or later from My account).
-- Private bucket: only the associate (their own folder) and admins can read.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ids', 'ids', false, 10485760, array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf'])
on conflict (id) do nothing;

create policy "associates upload own id" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'ids'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and coalesce((auth.jwt()->>'is_anonymous')::boolean, false) = false);
create policy "owner or admin reads ids" on storage.objects
  for select to authenticated
  using (bucket_id = 'ids' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.is_admin()));
create policy "admin deletes ids" on storage.objects
  for delete to authenticated using (bucket_id = 'ids' and public.is_admin());

create table public.id_documents (
  user_id uuid primary key references public.associates(user_id) on delete cascade,
  front_path text not null,
  back_path text,
  uploaded_at timestamptz not null default now()
);
alter table public.id_documents enable row level security;
create policy "see own id or admin" on public.id_documents
  for select to authenticated using (user_id = (select auth.uid()) or public.is_admin());
create policy "add own id" on public.id_documents
  for insert to authenticated with check (user_id = (select auth.uid()) and front_path like (select auth.uid())::text || '/%');
create policy "replace own id" on public.id_documents
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and front_path like (select auth.uid())::text || '/%'
    and (back_path is null or back_path like (select auth.uid())::text || '/%'));
create policy "admin removes ids" on public.id_documents
  for delete to authenticated using (public.is_admin());

create or replace function public.id_documents_touch()
returns trigger language plpgsql set search_path = '' as $$
begin new.uploaded_at := now(); return new; end $$;
revoke execute on function public.id_documents_touch() from public, anon, authenticated;
create trigger id_documents_touch before insert or update on public.id_documents
  for each row execute function public.id_documents_touch();
