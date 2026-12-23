-- Contacts: name lookups for phone numbers
-- pg_trgm is required for the GIN trigram index on display_name below.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS contacts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  display_name  TEXT NOT NULL,
  phone_hash    BYTEA NOT NULL,
  phone_last4   TEXT,
  company       TEXT,
  tags          TEXT[] DEFAULT '{}',
  notes         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, phone_hash)
);

ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;

CREATE POLICY contacts_tenant ON contacts
  USING (tenant_id = current_setting('app.tenant_id')::UUID);

CREATE INDEX idx_contacts_tenant ON contacts(tenant_id);
CREATE INDEX idx_contacts_phone_hash ON contacts(tenant_id, phone_hash);
CREATE INDEX idx_contacts_name_trgm ON contacts USING gin (display_name gin_trgm_ops);

-- Full-text search index on call_events
CREATE INDEX IF NOT EXISTS idx_call_events_occurred ON call_events(tenant_id, occurred_at DESC);
