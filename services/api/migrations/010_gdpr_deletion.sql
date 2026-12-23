-- GDPR tenant deletion + consent fields

alter table tenants
  add column if not exists deletion_scheduled_for timestamptz,
  add column if not exists deletion_reason text,
  add column if not exists deletion_requested_by uuid,
  add column if not exists deletion_requested_at timestamptz;

alter table tenant_settings
  add column if not exists consent_jurisdiction text default 'US',
  add column if not exists consent_version text default 'v1',
  add column if not exists consent_accepted_at timestamptz,
  add column if not exists consent_accepted_by uuid;

create index if not exists idx_tenants_deletion_scheduled
  on tenants (deletion_scheduled_for)
  where deletion_scheduled_for is not null;

comment on column tenants.deletion_scheduled_for is
  'GDPR: 30-day grace period before hard delete';
comment on column tenant_settings.consent_jurisdiction is
  'Legal consent jurisdiction: US (one-party), EU (opt-in GDPR), UK, PK (Pakistan), IN (India), CA (California CCPA)';
