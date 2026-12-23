-- The AI text interview was dropped. Remove its (empty) storage.
drop trigger if exists job_applications_sms_guard on public.job_applications;
drop function if exists public.job_applications_sms_guard();
drop table if exists public.sms_messages;
alter table public.job_applications drop constraint if exists job_applications_ti_status_check;
alter table public.job_applications
  drop column if exists sms_consent, drop column if exists sms_consent_at, drop column if exists sms_consent_source,
  drop column if exists sms_opted_out, drop column if exists ti_status, drop column if exists ti_step,
  drop column if exists ti_summary, drop column if exists ti_handoff_reason;
alter table public.portal_settings drop column if exists text_interview;
