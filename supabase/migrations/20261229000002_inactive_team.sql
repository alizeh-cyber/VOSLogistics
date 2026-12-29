-- Team: let admins move people to an "Inactive" section without removing them.
-- Empty = active. Set = the time they were moved to inactive.
alter table public.roster_invites add column if not exists inactive_at timestamptz;
