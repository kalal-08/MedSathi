-- Run once in the Supabase SQL editor (projects made before 28-Nov; schema.sql already has it).
-- Without it, adding a time that already passed today is reported to the caregiver as a missed dose.
-- The API works with or without this column. Existing times count as added now.
alter table schedules add column if not exists created_at timestamptz not null default now();
