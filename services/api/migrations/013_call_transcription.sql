-- Additive, opt-in speech-to-text settings, durable jobs and monthly budget.
CREATE TABLE transcription_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  provider text NOT NULL DEFAULT 'cartesia' CHECK (provider = 'cartesia'),
  model text NOT NULL DEFAULT 'ink-whisper' CHECK (model = 'ink-whisper'),
  language text NOT NULL DEFAULT 'ur' CHECK (language IN ('ur','en','pa')),
  threshold_seconds integer NOT NULL DEFAULT 180 CHECK (threshold_seconds BETWEEN 0 AND 86399),
  monthly_limit_seconds integer NOT NULL DEFAULT 0 CHECK (monthly_limit_seconds BETWEEN 0 AND 31536000),
  enabled boolean NOT NULL DEFAULT false,
  automatic_enabled boolean NOT NULL DEFAULT false,
  automatic_since timestamptz,
  consent_confirmed_at timestamptz,
  consent_confirmed_by uuid,
  credential_ciphertext text,
  credential_version uuid,
  configured_at timestamptz,
  verified_at timestamptz,
  test_started_at timestamptz,
  config_version integer NOT NULL DEFAULT 1 CHECK (config_version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT enabled OR (credential_ciphertext IS NOT NULL AND credential_version IS NOT NULL AND verified_at IS NOT NULL AND consent_confirmed_at IS NOT NULL AND monthly_limit_seconds > 0)),
  CHECK (NOT automatic_enabled OR (enabled AND automatic_since IS NOT NULL)),
  CHECK ((credential_ciphertext IS NULL) = (credential_version IS NULL))
);

-- The nullable FK references are separate from immutable source IDs so that
-- ordinary recording expiry does not delete an existing transcript or budget history.
CREATE UNIQUE INDEX call_recordings_transcription_ref_idx ON call_recordings (tenant_id,id,call_event_id);

CREATE TABLE call_transcriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES transcription_settings(tenant_id),
  call_id uuid,
  recording_id uuid,
  source_call_id uuid NOT NULL,
  source_recording_id uuid NOT NULL,
  file_sha256 text NOT NULL CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  config_version integer NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  parent_job_id uuid,
  credential_version uuid NOT NULL,
  model text NOT NULL CHECK (model = 'ink-whisper'),
  language text NOT NULL CHECK (language IN ('ur','en','pa')),
  mode text NOT NULL CHECK (mode IN ('manual','automatic')),
  requested_by uuid,
  duration_seconds integer NOT NULL CHECK (duration_seconds BETWEEN 1 AND 86400),
  status text NOT NULL CHECK (status IN ('queued','processing','completed','retryable_failure','permanent_failure','needs_review','cancelled','skipped','disabled','quota_exceeded')),
  reason text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  available_at timestamptz NOT NULL DEFAULT now(),
  worker_id text,
  lease_until timestamptz,
  dispatch_started_at timestamptz,
  transcript_text text,
  words jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(words) = 'array'),
  provider_request_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,source_recording_id,file_sha256,config_version,revision),
  UNIQUE (tenant_id,parent_job_id),
  FOREIGN KEY (tenant_id,parent_job_id) REFERENCES call_transcriptions(tenant_id,id),
  FOREIGN KEY (tenant_id,call_id) REFERENCES call_events(tenant_id,id) ON DELETE SET NULL (call_id),
  FOREIGN KEY (tenant_id,recording_id,call_id) REFERENCES call_recordings(tenant_id,id,call_event_id) ON DELETE SET NULL (recording_id),
  CHECK (call_id IS NULL OR call_id = source_call_id),
  CHECK (recording_id IS NULL OR recording_id = source_recording_id),
  CHECK (status <> 'completed' OR (transcript_text IS NOT NULL AND completed_at IS NOT NULL))
);
CREATE INDEX call_transcriptions_claim_idx ON call_transcriptions(tenant_id,available_at,created_at) WHERE status IN ('queued','retryable_failure','processing');
CREATE INDEX call_transcriptions_call_idx ON call_transcriptions(tenant_id,source_call_id,created_at DESC);

CREATE TABLE transcription_usage (
  tenant_id uuid NOT NULL,
  job_id uuid NOT NULL,
  month_start date NOT NULL CHECK (extract(day from month_start) = 1),
  reserved_seconds integer NOT NULL DEFAULT 0 CHECK (reserved_seconds >= 0),
  consumed_seconds integer NOT NULL DEFAULT 0 CHECK (consumed_seconds >= 0),
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','consumed','released','unknown')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,job_id),
  FOREIGN KEY (tenant_id,job_id) REFERENCES call_transcriptions(tenant_id,id),
  CHECK ((state IN ('reserved','unknown') AND reserved_seconds > 0) OR (state IN ('consumed','released') AND reserved_seconds = 0))
);
CREATE INDEX transcription_usage_month_idx ON transcription_usage(tenant_id,month_start);

ALTER TABLE transcription_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE transcription_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY transcription_settings_tenant ON transcription_settings USING (tenant_id::text=current_setting('app.tenant_id',true)) WITH CHECK (tenant_id::text=current_setting('app.tenant_id',true));
ALTER TABLE call_transcriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_transcriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY call_transcriptions_tenant ON call_transcriptions USING (tenant_id::text=current_setting('app.tenant_id',true)) WITH CHECK (tenant_id::text=current_setting('app.tenant_id',true));
ALTER TABLE transcription_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE transcription_usage FORCE ROW LEVEL SECURITY;
CREATE POLICY transcription_usage_tenant ON transcription_usage USING (tenant_id::text=current_setting('app.tenant_id',true)) WITH CHECK (tenant_id::text=current_setting('app.tenant_id',true));
