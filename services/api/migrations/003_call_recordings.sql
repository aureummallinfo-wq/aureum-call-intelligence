-- Call recordings storage
CREATE TABLE IF NOT EXISTS call_recordings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    call_event_id UUID NOT NULL,
    file_path TEXT NOT NULL,
    mime_type TEXT NOT NULL DEFAULT 'audio/mp4',
    size_bytes BIGINT NOT NULL DEFAULT 0,
    duration_ms INTEGER,
    sha256 TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ,
    UNIQUE (tenant_id, call_event_id)
);

CREATE INDEX idx_recordings_tenant ON call_recordings(tenant_id);
CREATE INDEX idx_recordings_call_event ON call_recordings(call_event_id);

-- RLS
ALTER TABLE call_recordings ENABLE ROW LEVEL SECURITY;

CREATE POLICY recordings_tenant_isolation ON call_recordings
    USING (tenant_id::text = current_setting('app.tenant_id', true));

-- Add recording_url to webhook delivery payloads (column on call_events for quick lookups)
ALTER TABLE call_events ADD COLUMN IF NOT EXISTS has_recording BOOLEAN NOT NULL DEFAULT FALSE;
