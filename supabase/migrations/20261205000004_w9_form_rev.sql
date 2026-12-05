-- Which IRS W-9 revision the associate filled out, so a new IRS revision can ask everyone to redo it.
alter table public.w9_forms add column if not exists form_rev text;
