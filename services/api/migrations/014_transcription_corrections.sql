-- Manual corrections are append-only overlays on one completed provider job.
-- The original provider transcript, word timings and billing history remain unchanged.
CREATE TABLE transcription_corrections (
  tenant_id uuid NOT NULL,
  job_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version BETWEEN 1 AND 100),
  corrected_text text NOT NULL CHECK (char_length(corrected_text) BETWEEN 1 AND 20000 AND char_length(btrim(corrected_text)) > 0),
  corrected_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,job_id,id),
  UNIQUE (tenant_id,job_id,version),
  FOREIGN KEY (tenant_id,job_id) REFERENCES call_transcriptions(tenant_id,id),
  FOREIGN KEY (tenant_id,corrected_by) REFERENCES memberships(tenant_id,user_id)
);

ALTER TABLE transcription_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE transcription_corrections FORCE ROW LEVEL SECURITY;
CREATE POLICY transcription_corrections_tenant ON transcription_corrections
  USING (tenant_id::text=current_setting('app.tenant_id',true))
  WITH CHECK (tenant_id::text=current_setting('app.tenant_id',true));
