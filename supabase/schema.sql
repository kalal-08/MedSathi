-- MedSathi schema: tables, keys, RLS. Paste into the Supabase SQL editor (fresh project).
-- Backend rule: queries use the caller's JWT so RLS applies.
-- The service role is used ONLY for /internal/tick and care-invite accept.

create type user_role as enum ('patient', 'caregiver');
create type dose_status as enum ('pending', 'taken', 'missed', 'skipped');
create type proposal_status as enum ('proposed', 'approved', 'rejected', 'executed', 'failed', 'expired');
create type alert_kind as enum ('missed_dose', 'refill');

-- §profiles
create table profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role user_role not null default 'patient',
  full_name text not null default '',
  timezone text not null default 'Asia/Kolkata',
  theme text not null default 'system' check (theme in ('light', 'dark', 'system')),
  high_contrast boolean not null default false,
  text_scale numeric not null default 1 check (text_scale between 1 and 2),
  voice_mode boolean not null default false,
  push_token text,
  notify_caregiver_on_missed boolean not null default false,
  created_at timestamptz not null default now()
);

-- Creates the profile row at sign-up; role and name come from sign-up metadata.
create function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, role, full_name) values (
    new.id,
    case when new.raw_user_meta_data ->> 'role' = 'caregiver' then 'caregiver'::user_role else 'patient'::user_role end,
    coalesce(new.raw_user_meta_data ->> 'full_name', '')
  );
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- §care_links
create table care_links (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references profiles (id) on delete cascade,
  caregiver_id uuid references profiles (id) on delete cascade,
  invite_code text not null unique,
  status text not null default 'pending' check (status in ('pending', 'active')),
  created_at timestamptz not null default now()
);
create unique index care_links_pair on care_links (patient_id, caregiver_id);

-- §medications
create table medications (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references profiles (id) on delete cascade,
  name text not null,
  generic_name text,
  strength text,
  form text,
  instructions text,
  fda_set_id text,
  stock_qty integer not null default 0 check (stock_qty >= 0),
  refill_threshold integer not null default 7,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, patient_id)
);
create index medications_patient on medications (patient_id);

-- §agent_proposals
create table agent_proposals (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references profiles (id) on delete cascade,
  goal text not null,
  summary text not null default '',
  steps jsonb not null default '[]',
  status proposal_status not null default 'proposed',
  model text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  decided_at timestamptz,
  executed_at timestamptz,
  result jsonb
);

-- §schedules
-- patient_id is denormalised for RLS; the composite FK keeps it truthful.
create table schedules (
  id uuid primary key default gen_random_uuid(),
  medication_id uuid not null,
  patient_id uuid not null,
  time_of_day time not null,
  days_of_week smallint[] not null default '{0,1,2,3,4,5,6}',
  dose_qty numeric not null default 1 check (dose_qty > 0),
  with_food boolean not null default false,
  source text not null default 'manual' check (source in ('manual', 'agent')),
  proposal_id uuid references agent_proposals (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (medication_id, patient_id) references medications (id, patient_id) on delete cascade
);
create index schedules_patient on schedules (patient_id);

-- §dose_events
-- The two unique keys make offline sync idempotent.
create table dose_events (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null,
  schedule_id uuid references schedules (id) on delete set null,
  medication_id uuid not null,
  scheduled_for timestamptz not null,
  status dose_status not null default 'pending',
  taken_at timestamptz,
  client_id uuid unique,
  unique (schedule_id, scheduled_for),
  foreign key (medication_id, patient_id) references medications (id, patient_id) on delete cascade
);
create index dose_events_patient_time on dose_events (patient_id, scheduled_for);

-- §alerts
create table alerts (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references profiles (id) on delete cascade,
  kind alert_kind not null,
  dose_event_id uuid references dose_events (id) on delete cascade,
  medication_id uuid references medications (id) on delete cascade,
  message text not null,
  created_at timestamptz not null default now(),
  pushed_at timestamptz,
  acknowledged_at timestamptz
);
-- One alert per missed dose; one open refill alert per medication.
create unique index alerts_one_per_missed on alerts (dose_event_id) where kind = 'missed_dose';
create unique index alerts_one_open_refill on alerts (medication_id) where kind = 'refill' and acknowledged_at is null;

-- §rls
create function is_caregiver_of(p uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from care_links
    where patient_id = p and caregiver_id = auth.uid() and status = 'active'
  )
$$;

alter table profiles enable row level security;
alter table care_links enable row level security;
alter table medications enable row level security;
alter table schedules enable row level security;
alter table dose_events enable row level security;
alter table agent_proposals enable row level security;
alter table alerts enable row level security;

create policy profiles_select on profiles for select using (id = auth.uid() or is_caregiver_of(id));
create policy profiles_update on profiles for update using (id = auth.uid()) with check (id = auth.uid());
create policy care_links_select on care_links for select
  using (patient_id = auth.uid() or caregiver_id = auth.uid());
create policy care_links_insert on care_links for insert
  with check (patient_id = auth.uid() and caregiver_id is null and status = 'pending');

create policy medications_patient on medications for all
  using (patient_id = auth.uid()) with check (patient_id = auth.uid());
create policy medications_caregiver on medications for select using (is_caregiver_of(patient_id));

create policy schedules_patient on schedules for all
  using (patient_id = auth.uid()) with check (patient_id = auth.uid());
create policy schedules_caregiver on schedules for select using (is_caregiver_of(patient_id));

create policy dose_events_patient on dose_events for all
  using (patient_id = auth.uid()) with check (patient_id = auth.uid());
create policy dose_events_caregiver on dose_events for select using (is_caregiver_of(patient_id));

create policy agent_proposals_patient on agent_proposals for all
  using (patient_id = auth.uid()) with check (patient_id = auth.uid());

create policy alerts_select on alerts for select
  using (patient_id = auth.uid() or is_caregiver_of(patient_id));
create policy alerts_ack on alerts for update
  using (is_caregiver_of(patient_id)) with check (is_caregiver_of(patient_id));

-- §grants
-- New Supabase projects do not expose new tables to the Data API, so grant explicitly.
-- Revoke first so the result is the same on projects that still auto-grant.
-- Grants decide which tables a role can touch; the policies above decide which rows.
revoke all on profiles, care_links, medications, schedules, dose_events, agent_proposals, alerts
  from anon, authenticated;
grant usage on schema public to authenticated, service_role;

grant select on profiles to authenticated;
-- Users cannot change their own role or id.
grant update (full_name, timezone, theme, high_contrast, text_scale, voice_mode, push_token, notify_caregiver_on_missed)
  on profiles to authenticated;
grant select, insert on care_links to authenticated;
grant select, insert, update, delete on medications, schedules, dose_events to authenticated;
grant select, insert, update on agent_proposals to authenticated; -- never deleted (audit trail)
grant select on alerts to authenticated;
grant update (acknowledged_at) on alerts to authenticated;

grant select, insert, update, delete
  on profiles, care_links, medications, schedules, dose_events, agent_proposals, alerts to service_role;
grant execute on function is_caregiver_of(uuid) to authenticated, service_role;
