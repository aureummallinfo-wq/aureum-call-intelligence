begin;

create extension if not exists pgcrypto;

create table tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  status text not null default 'setup'
    check (status in ('setup', 'trial', 'active', 'past_due', 'suspended', 'cancelled', 'deleting', 'deleted')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  employee_external_id text not null,
  credential_hash bytea not null,
  status text not null default 'pending'
    check (status in ('pending', 'enrolling', 'healthy', 'warning', 'offline', 'permission_revoked', 'revoked', 'replaced')),
  platform text not null default 'android' check (platform = 'android'),
  app_version text,
  os_build text,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create table call_events (
  id uuid primary key,
  tenant_id uuid not null references tenants(id),
  device_id uuid not null,
  client_event_id uuid not null,
  source_call_id text not null,
  occurred_at timestamptz not null,
  ended_at timestamptz,
  duration_seconds integer not null check (duration_seconds between 0 and 86400),
  direction text not null check (direction in ('incoming', 'outgoing')),
  result text not null check (result in ('connected', 'missed', 'rejected', 'unanswered')),
  remote_number_state text not null
    check (remote_number_state in ('present', 'withheld', 'unknown', 'non_e164')),
  remote_number_ciphertext bytea,
  remote_number_hash bytea,
  remote_number_last4 char(4),
  phone_account_ref text,
  sim_evidence jsonb not null default '{}'::jsonb,
  event_fingerprint bytea not null,
  ingestion_state text not null default 'accepted'
    check (ingestion_state in ('accepted', 'updated', 'rejected')),
  correlation_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (length(source_call_id) between 1 and 180),
  check (phone_account_ref is null or length(phone_account_ref) <= 180),
  check (ended_at is null or ended_at >= occurred_at),
  check (length(correlation_id) between 1 and 180),
  check (
    (remote_number_state = 'present'
      and remote_number_ciphertext is not null
      and remote_number_hash is not null
      and remote_number_last4 is not null)
    or
    (remote_number_state != 'present'
      and remote_number_ciphertext is null
      and remote_number_hash is null
      and remote_number_last4 is null)
  ),
  unique (tenant_id, id),
  unique (tenant_id, client_event_id),
  foreign key (tenant_id, device_id) references devices(tenant_id, id)
);

create table ingestion_dedup (
  tenant_id uuid not null references tenants(id),
  event_id uuid not null,
  batch_key text not null,
  call_event_id uuid not null,
  first_seen_at timestamptz not null default now(),
  primary key (tenant_id, event_id),
  foreign key (tenant_id, call_event_id) references call_events(tenant_id, id)
);

create table integration_outbox (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references tenants(id),
  event_type text not null,
  aggregate_id uuid not null,
  payload jsonb not null,
  status text not null default 'pending'
    check (status in ('pending', 'delivering', 'delivered', 'retry_scheduled', 'dead_letter')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  next_attempt_at timestamptz not null default now(),
  last_error_code text,
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  unique (tenant_id, event_type, aggregate_id)
);

create index call_events_tenant_time_idx
  on call_events (tenant_id, occurred_at desc, id);
create index call_events_tenant_number_idx
  on call_events (tenant_id, remote_number_hash, occurred_at desc);
create index devices_tenant_health_idx
  on devices (tenant_id, status, last_seen_at);
create index integration_outbox_ready_idx
  on integration_outbox (status, next_attempt_at, id)
  where status in ('pending', 'retry_scheduled');

alter table tenants enable row level security;
alter table tenants force row level security;
alter table devices enable row level security;
alter table devices force row level security;
alter table call_events enable row level security;
alter table call_events force row level security;
alter table ingestion_dedup enable row level security;
alter table ingestion_dedup force row level security;
alter table integration_outbox enable row level security;
alter table integration_outbox force row level security;

create policy tenants_isolation on tenants
  using (id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (id = nullif(current_setting('app.tenant_id', true), '')::uuid);

create policy devices_isolation on devices
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

create policy call_events_isolation on call_events
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

create policy ingestion_dedup_isolation on ingestion_dedup
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

create policy integration_outbox_isolation on integration_outbox
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

commit;
