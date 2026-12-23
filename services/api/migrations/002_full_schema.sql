begin;

-- ============================================================
-- Users, authentication and tenancy
-- ============================================================

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  email_verified_at timestamptz,
  password_hash text not null,
  display_name text not null,
  status text not null default 'active'
    check (status in ('active', 'suspended', 'deactivated')),
  mfa_secret_encrypted bytea,
  mfa_enabled boolean not null default false,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  user_id uuid not null references users(id),
  role text not null default 'agent'
    check (role in ('owner', 'admin', 'manager', 'agent', 'viewer')),
  status text not null default 'active'
    check (status in ('invited', 'active', 'suspended', 'removed')),
  invited_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id)
);

create table refresh_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  token_hash bytea not null unique,
  device_id uuid references devices(id),
  family_id uuid not null,
  revoked boolean not null default false,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index refresh_tokens_user_idx on refresh_tokens (user_id, revoked, expires_at);
create index refresh_tokens_family_idx on refresh_tokens (family_id);

-- ============================================================
-- Teams and employees
-- ============================================================

create table teams (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null,
  manager_user_id uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, name)
);

create table employees (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  user_id uuid not null references users(id),
  team_id uuid references teams(id),
  employee_code text,
  status text not null default 'active'
    check (status in ('onboarding', 'active', 'suspended', 'offboarded')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id),
  unique (tenant_id, employee_code)
);

create table employee_numbers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  employee_id uuid not null references employees(id),
  number_hash bytea not null,
  number_ciphertext bytea not null,
  number_last4 char(4) not null,
  label text not null default 'business',
  sim_slot integer,
  carrier text,
  is_primary boolean not null default false,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, number_hash)
);

-- ============================================================
-- Enhance devices table with employee link
-- ============================================================

alter table devices
  add column employee_id uuid references employees(id),
  add column device_model text,
  add column manufacturer text,
  add column android_version text,
  add column app_build_number integer,
  add column sim_count integer default 1,
  add column enrollment_code_hash bytea,
  add column enrolled_at timestamptz,
  add column last_sync_at timestamptz,
  add column battery_level integer,
  add column battery_optimization_disabled boolean;

create table device_sync_cursors (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  device_id uuid not null,
  last_acknowledged_at timestamptz not null default now(),
  last_call_log_id text,
  event_count_total bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, device_id),
  foreign key (tenant_id, device_id) references devices(tenant_id, id)
);

-- ============================================================
-- Call dispositions and updates
-- ============================================================

create table call_dispositions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  call_event_id uuid not null,
  disposition text not null,
  note text,
  follow_up_at timestamptz,
  follow_up_completed boolean not null default false,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (tenant_id, call_event_id) references call_events(tenant_id, id)
);

create index call_dispositions_followup_idx
  on call_dispositions (tenant_id, follow_up_at)
  where follow_up_at is not null and not follow_up_completed;

create table call_event_updates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  call_event_id uuid not null,
  field_name text not null,
  old_value text,
  new_value text,
  changed_by uuid references users(id),
  source text not null default 'user'
    check (source in ('user', 'system', 'reconciliation', 'api')),
  created_at timestamptz not null default now(),
  foreign key (tenant_id, call_event_id) references call_events(tenant_id, id)
);

-- ============================================================
-- Lead matching / external mappings
-- ============================================================

create table external_mappings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  integration_id uuid not null,
  number_hash bytea not null,
  external_entity_type text not null,
  external_entity_id text not null,
  external_entity_name text,
  match_confidence text not null default 'exact'
    check (match_confidence in ('exact', 'normalized', 'partial', 'manual')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, integration_id, number_hash)
);

-- ============================================================
-- Integrations and webhooks
-- ============================================================

create table integrations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  type text not null
    check (type in ('aureum_crm', 'generic_webhook', 'zapier', 'api')),
  name text not null,
  config_encrypted bytea,
  status text not null default 'active'
    check (status in ('setup', 'active', 'paused', 'error', 'removed')),
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, name)
);

create table webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  integration_id uuid not null references integrations(id),
  url text not null,
  secret_hash bytea not null,
  event_types text[] not null default '{}',
  status text not null default 'active'
    check (status in ('active', 'paused', 'disabled', 'removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  endpoint_id uuid not null references webhook_endpoints(id),
  event_type text not null,
  event_id uuid not null,
  payload jsonb not null,
  status text not null default 'pending'
    check (status in ('pending', 'delivering', 'delivered', 'failed', 'dead_letter')),
  attempt_count integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_response_code integer,
  last_response_body text,
  last_error text,
  hmac_signature text not null,
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);

create index webhook_deliveries_ready_idx
  on webhook_deliveries (status, next_attempt_at, id)
  where status in ('pending', 'failed');

-- ============================================================
-- API keys
-- ============================================================

create table api_keys (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null,
  key_prefix char(8) not null,
  key_hash bytea not null unique,
  scopes text[] not null default '{read}',
  rate_limit_per_minute integer not null default 60,
  status text not null default 'active'
    check (status in ('active', 'revoked')),
  last_used_at timestamptz,
  expires_at timestamptz,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

-- ============================================================
-- Analytics
-- ============================================================

create table daily_agent_metrics (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  employee_id uuid not null references employees(id),
  metric_date date not null,
  total_calls integer not null default 0,
  connected_calls integer not null default 0,
  missed_calls integer not null default 0,
  rejected_calls integer not null default 0,
  incoming_calls integer not null default 0,
  outgoing_calls integer not null default 0,
  unique_customers integer not null default 0,
  total_duration_seconds bigint not null default 0,
  avg_duration_seconds integer not null default 0,
  first_call_at timestamptz,
  last_call_at timestamptz,
  dispositions_completed integer not null default 0,
  follow_ups_scheduled integer not null default 0,
  computed_at timestamptz not null default now(),
  unique (tenant_id, employee_id, metric_date)
);

create table hourly_call_metrics (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  metric_hour timestamptz not null,
  total_calls integer not null default 0,
  connected_calls integer not null default 0,
  missed_calls integer not null default 0,
  incoming_calls integer not null default 0,
  outgoing_calls integer not null default 0,
  total_duration_seconds bigint not null default 0,
  computed_at timestamptz not null default now(),
  unique (tenant_id, metric_hour)
);

-- ============================================================
-- Plans, subscriptions, entitlements
-- ============================================================

create table plans (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  display_name text not null,
  max_devices integer not null,
  max_employees integer not null,
  max_api_keys integer not null default 5,
  features jsonb not null default '{}'::jsonb,
  price_monthly_cents integer not null default 0,
  currency char(3) not null default 'PKR',
  status text not null default 'active'
    check (status in ('active', 'deprecated', 'hidden')),
  created_at timestamptz not null default now()
);

create table subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  plan_id uuid not null references plans(id),
  status text not null default 'trialing'
    check (status in ('trialing', 'active', 'past_due', 'cancelled', 'expired')),
  trial_ends_at timestamptz,
  current_period_start timestamptz not null default now(),
  current_period_end timestamptz not null,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id)
);

create table entitlements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  feature text not null,
  limit_value integer,
  unlimited boolean not null default false,
  source text not null default 'plan'
    check (source in ('plan', 'addon', 'override')),
  created_at timestamptz not null default now(),
  unique (tenant_id, feature, source)
);

create table usage_ledger (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  feature text not null,
  quantity integer not null default 1,
  recorded_at timestamptz not null default now(),
  period_start timestamptz not null,
  period_end timestamptz not null
);

create index usage_ledger_tenant_period_idx
  on usage_ledger (tenant_id, feature, period_start, period_end);

-- ============================================================
-- Audit logs
-- ============================================================

create table audit_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  actor_type text not null
    check (actor_type in ('user', 'device', 'api_key', 'system', 'webhook')),
  actor_id uuid not null,
  action text not null,
  resource_type text not null,
  resource_id uuid,
  details jsonb not null default '{}'::jsonb,
  ip_address inet,
  user_agent text,
  created_at timestamptz not null default now()
);

create index audit_logs_tenant_time_idx
  on audit_logs (tenant_id, created_at desc);
create index audit_logs_actor_idx
  on audit_logs (tenant_id, actor_type, actor_id, created_at desc);

-- ============================================================
-- Data retention
-- ============================================================

create table retention_jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  job_type text not null
    check (job_type in ('call_events', 'recordings', 'audit_logs', 'webhook_deliveries')),
  retention_days integer not null,
  last_run_at timestamptz,
  rows_deleted bigint not null default 0,
  status text not null default 'active'
    check (status in ('active', 'paused', 'completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, job_type)
);

-- ============================================================
-- Tenant settings
-- ============================================================

create table tenant_settings (
  tenant_id uuid primary key references tenants(id),
  timezone text not null default 'Asia/Karachi',
  phone_country_code char(3) not null default 'PK',
  default_number_prefix text not null default '+92',
  auto_create_leads boolean not null default false,
  recording_enabled boolean not null default false,
  recording_consent_mode text not null default 'all_party'
    check (recording_consent_mode in ('one_party', 'all_party', 'notification_only')),
  data_retention_days integer not null default 365,
  webhook_retry_max integer not null default 8,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ============================================================
-- RLS on new tables
-- ============================================================

alter table memberships enable row level security;
alter table memberships force row level security;
create policy memberships_isolation on memberships
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table teams enable row level security;
alter table teams force row level security;
create policy teams_isolation on teams
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table employees enable row level security;
alter table employees force row level security;
create policy employees_isolation on employees
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table employee_numbers enable row level security;
alter table employee_numbers force row level security;
create policy employee_numbers_isolation on employee_numbers
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table device_sync_cursors enable row level security;
alter table device_sync_cursors force row level security;
create policy device_sync_cursors_isolation on device_sync_cursors
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table call_dispositions enable row level security;
alter table call_dispositions force row level security;
create policy call_dispositions_isolation on call_dispositions
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table call_event_updates enable row level security;
alter table call_event_updates force row level security;
create policy call_event_updates_isolation on call_event_updates
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table external_mappings enable row level security;
alter table external_mappings force row level security;
create policy external_mappings_isolation on external_mappings
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table integrations enable row level security;
alter table integrations force row level security;
create policy integrations_isolation on integrations
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table webhook_endpoints enable row level security;
alter table webhook_endpoints force row level security;
create policy webhook_endpoints_isolation on webhook_endpoints
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table webhook_deliveries enable row level security;
alter table webhook_deliveries force row level security;
create policy webhook_deliveries_isolation on webhook_deliveries
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table api_keys enable row level security;
alter table api_keys force row level security;
create policy api_keys_isolation on api_keys
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table daily_agent_metrics enable row level security;
alter table daily_agent_metrics force row level security;
create policy daily_agent_metrics_isolation on daily_agent_metrics
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table hourly_call_metrics enable row level security;
alter table hourly_call_metrics force row level security;
create policy hourly_call_metrics_isolation on hourly_call_metrics
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table subscriptions enable row level security;
alter table subscriptions force row level security;
create policy subscriptions_isolation on subscriptions
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table entitlements enable row level security;
alter table entitlements force row level security;
create policy entitlements_isolation on entitlements
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table usage_ledger enable row level security;
alter table usage_ledger force row level security;
create policy usage_ledger_isolation on usage_ledger
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table audit_logs enable row level security;
alter table audit_logs force row level security;
create policy audit_logs_isolation on audit_logs
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table retention_jobs enable row level security;
alter table retention_jobs force row level security;
create policy retention_jobs_isolation on retention_jobs
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table tenant_settings enable row level security;
alter table tenant_settings force row level security;
create policy tenant_settings_isolation on tenant_settings
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- ============================================================
-- Seed default plans
-- ============================================================

insert into plans (name, display_name, max_devices, max_employees, max_api_keys, features, price_monthly_cents, currency) values
  ('starter', 'Starter', 10, 10, 2, '{"webhooks": false, "api_access": false, "recording": false}'::jsonb, 500000, 'PKR'),
  ('professional', 'Professional', 50, 50, 10, '{"webhooks": true, "api_access": true, "recording": false}'::jsonb, 1500000, 'PKR'),
  ('enterprise', 'Enterprise', 500, 500, 50, '{"webhooks": true, "api_access": true, "recording": true, "white_label": true}'::jsonb, 0, 'PKR');

commit;
