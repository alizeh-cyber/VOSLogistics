-- AI text interview: "handoff" status (AI asks a person to take over), AI summary, handoff reason.
alter table public.job_applications drop constraint if exists job_applications_ti_status_check;
alter table public.job_applications add constraint job_applications_ti_status_check check (ti_status in ('running','done','stopped','handoff'));
alter table public.job_applications add column if not exists ti_summary jsonb, add column if not exists ti_handoff_reason text;
create or replace function public.job_applications_sms_guard() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if public.is_admin() then return new; end if;
  new.sms_consent_source := case when new.sms_consent then 'application form' end;
  new.sms_consent_at := case when new.sms_consent then now() end;
  new.sms_opted_out := false; new.ti_status := null; new.ti_step := null; new.ti_summary := null; new.ti_handoff_reason := null;
  return new;
end $$;
