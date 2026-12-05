-- Extra encryption for SSNs and driver's license numbers ("the vault").
--
-- How it works:
--  * A VOS key pair (RSA-OAEP 3072) is created in an admin's browser. The public key is stored here and anyone
--    logged in can read it. The private key is stored only after being encrypted (AES-GCM) with a key derived
--    from the VOS vault passphrase (PBKDF2-SHA256), which is never sent anywhere.
--  * Associates' browsers encrypt the DL number, ID photos and W-9 PDFs with the public key before upload.
--  * Only someone who types the passphrase in the admin console can decrypt them. The database, Supabase and
--    a stolen admin login alone cannot.

create table public.vault_keys (
  id int primary key default 1 check (id = 1),
  public_key text not null,
  enc_private_key text not null,
  kdf_salt text not null,
  kdf_iterations int not null check (kdf_iterations >= 100000),
  key_iv text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
alter table public.vault_keys enable row level security;
create policy "admins read vault" on public.vault_keys for select to authenticated using (public.is_admin());
create policy "admins create vault" on public.vault_keys for insert to authenticated with check (public.is_admin());
create policy "admins change vault passphrase" on public.vault_keys for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

create or replace function public.vault_public_key()
returns text language sql stable security definer set search_path = '' as $$
  select public_key from public.vault_keys where id = 1
$$;
revoke execute on function public.vault_public_key() from public, anon;
grant execute on function public.vault_public_key() to authenticated;

alter table public.waiver_signatures
  add column if not exists id_number_enc text,
  add column if not exists pdf_encrypted boolean not null default false;
alter table public.id_documents add column if not exists encrypted boolean not null default false;
alter table public.w9_forms add column if not exists encrypted boolean not null default false;

-- Encrypted files are uploaded as application/octet-stream.
update storage.buckets set allowed_mime_types = array_append(allowed_mime_types, 'application/octet-stream')
  where id in ('waivers', 'ids', 'w9s') and not ('application/octet-stream' = any(allowed_mime_types));

-- Admins re-upload encrypted copies of records that were saved before the vault existed.
create policy "admin uploads encrypted copies" on storage.objects
  for insert to authenticated with check (bucket_id in ('ids', 'w9s', 'waivers') and public.is_admin());

-- Once the vault exists, new records must arrive encrypted.
create or replace function public.vault_require_encrypted()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.vault_keys) then return new; end if;
  if tg_table_name = 'waiver_signatures' then
    if new.id_number_enc is null or new.id_number !~ '^\*{4}' or new.id_number ~ '[0-9]{5}' then
      raise exception 'ID number must be encrypted';
    end if;
  elsif not new.encrypted then
    raise exception 'File must be encrypted';
  end if;
  return new;
end $$;
revoke execute on function public.vault_require_encrypted() from public, anon, authenticated;
create trigger vault_require_encrypted before insert on public.waiver_signatures
  for each row execute function public.vault_require_encrypted();
create trigger vault_require_encrypted before insert or update on public.id_documents
  for each row execute function public.vault_require_encrypted();
create trigger vault_require_encrypted before insert or update on public.w9_forms
  for each row execute function public.vault_require_encrypted();

-- Keep the original upload/sign dates when an admin swaps in an encrypted copy.
create or replace function public.id_documents_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('vos.keep_time', true), '') <> '1' then new.uploaded_at := now(); end if;
  return new;
end $$;
create or replace function public.w9_forms_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('vos.keep_time', true), '') <> '1' then new.signed_at := now(); end if;
  return new;
end $$;

-- Admin-only: record the encrypted copies of older records.
create or replace function public.admin_vault_store_waiver(p_id uuid, p_masked text, p_enc text, p_pdf_path text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  if p_masked !~ '^\*{4}' or p_enc is null then raise exception 'bad input'; end if;
  update public.waiver_signatures
     set id_number = p_masked, id_number_enc = p_enc,
         pdf_path = coalesce(p_pdf_path, pdf_path),
         pdf_encrypted = pdf_encrypted or p_pdf_path is not null
   where id = p_id;
end $$;
create or replace function public.admin_vault_store_id(p_user uuid, p_front text, p_back text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  perform set_config('vos.keep_time', '1', true);
  update public.id_documents set front_path = p_front, back_path = p_back, encrypted = true where user_id = p_user;
end $$;
create or replace function public.admin_vault_store_w9(p_user uuid, p_path text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  perform set_config('vos.keep_time', '1', true);
  update public.w9_forms set pdf_path = p_path, encrypted = true where user_id = p_user;
end $$;
revoke execute on function public.admin_vault_store_waiver(uuid, text, text, text) from public, anon;
revoke execute on function public.admin_vault_store_id(uuid, text, text) from public, anon;
revoke execute on function public.admin_vault_store_w9(uuid, text) from public, anon;
grant execute on function public.admin_vault_store_waiver(uuid, text, text, text) to authenticated;
grant execute on function public.admin_vault_store_id(uuid, text, text) to authenticated;
grant execute on function public.admin_vault_store_w9(uuid, text) to authenticated;

-- The check above must see the vault even when an associate (who can't read vault_keys) is saving.
create or replace function public.vault_require_encrypted()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.vault_keys) then return new; end if;
  if tg_table_name = 'waiver_signatures' then
    if new.id_number_enc is null or new.id_number !~ '^\*{4}' or new.id_number ~ '[0-9]{5}' then
      raise exception 'ID number must be encrypted';
    end if;
  elsif not new.encrypted then
    raise exception 'File must be encrypted';
  end if;
  return new;
end $$;
revoke execute on function public.vault_require_encrypted() from public, anon, authenticated;
