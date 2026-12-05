-- Current home address on the signed agreement. Nullable: agreements signed before this stay as they were.
alter table public.waiver_signatures add column if not exists home_address text;

-- Required on every NEW signature (insert only, so older agreements are never touched).
create or replace function public.waiver_require_address()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.home_address is null or length(trim(new.home_address)) < 5 then
    raise exception 'Home address is required';
  end if;
  return new;
end $$;
revoke execute on function public.waiver_require_address() from public, anon, authenticated;
create trigger waiver_require_address before insert on public.waiver_signatures
  for each row execute function public.waiver_require_address();
