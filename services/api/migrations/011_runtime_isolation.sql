-- Keep 001–010 immutable. Complete forced RLS for late-added tenant tables
-- and isolate global identity/session data. Cross-tenant lookups needed before
-- authentication are narrowly parameterized SECURITY DEFINER functions.

ALTER TABLE contacts FORCE ROW LEVEL SECURITY;
ALTER POLICY contacts_tenant ON contacts
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE push_tokens FORCE ROW LEVEL SECURITY;
ALTER POLICY push_tokens_tenant ON push_tokens
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE call_recordings FORCE ROW LEVEL SECURITY;
ALTER TABLE payment_history FORCE ROW LEVEL SECURITY;
ALTER POLICY payment_history_tenant ON payment_history
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_read_workspace ON users FOR SELECT
  USING (
    id = nullif(current_setting('app.user_id', true), '')::uuid
    OR EXISTS (
      SELECT 1 FROM public.memberships m
       WHERE m.user_id = users.id
         AND m.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    )
  );
CREATE POLICY users_insert_self ON users FOR INSERT
  WITH CHECK (id = nullif(current_setting('app.user_id', true), '')::uuid);
CREATE POLICY users_update_self ON users FOR UPDATE
  USING (id = nullif(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (id = nullif(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE refresh_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY refresh_tokens_self ON refresh_tokens
  USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
ALTER TABLE password_resets ENABLE ROW LEVEL SECURITY;
ALTER TABLE password_resets FORCE ROW LEVEL SECURITY;
CREATE POLICY password_resets_self ON password_resets
  USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);

CREATE FUNCTION auth_user_by_email(p_email text)
RETURNS TABLE(id uuid, email text, display_name text, password_hash text, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
  SELECT u.id, u.email, u.display_name, u.password_hash, u.status
  FROM public.users u WHERE u.email = lower(trim(p_email))
$fn$;
REVOKE ALL ON FUNCTION auth_user_by_email(text) FROM PUBLIC;

CREATE FUNCTION auth_select_membership(p_user uuid, p_slug text, p_tenant uuid)
RETURNS TABLE(id uuid, tenant_id uuid, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
  SELECT m.id, m.tenant_id, m.role
  FROM public.memberships m
  JOIN public.tenants t ON t.id = m.tenant_id
  JOIN public.users u ON u.id = m.user_id
  WHERE p_user = nullif(current_setting('app.user_id', true), '')::uuid
    AND m.user_id = p_user AND m.status = 'active' AND u.status = 'active'
    AND t.status IN ('setup', 'trial', 'active', 'past_due')
    AND (p_slug IS NULL OR t.slug = lower(trim(p_slug)))
    AND (p_tenant IS NULL OR t.id = p_tenant)
  ORDER BY m.created_at, m.id LIMIT 1
$fn$;
REVOKE ALL ON FUNCTION auth_select_membership(uuid,text,uuid) FROM PUBLIC;

CREATE FUNCTION auth_reset_user(p_token_hash text)
RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
  SELECT r.user_id FROM public.password_resets r
  WHERE r.token_hash = p_token_hash AND r.expires_at > now() AND r.used_at IS NULL
  ORDER BY r.created_at DESC LIMIT 1
$fn$;
REVOKE ALL ON FUNCTION auth_reset_user(text) FROM PUBLIC;

CREATE FUNCTION auth_verify_email(p_token text)
RETURNS TABLE(id uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
  UPDATE public.users u SET email_verified = true, email_verified_at = now(),
    email_verify_token = NULL, email_verify_expires = NULL
  WHERE u.email_verify_token = p_token AND u.email_verify_expires > now()
  RETURNING u.id
$fn$;
REVOKE ALL ON FUNCTION auth_verify_email(text) FROM PUBLIC;

CREATE FUNCTION auth_invite_user(p_email text)
RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
  SELECT u.id FROM public.users u WHERE u.email = lower(trim(p_email))
$fn$;
REVOKE ALL ON FUNCTION auth_invite_user(text) FROM PUBLIC;

CREATE FUNCTION enrollment_tenant(p_slug text, p_code_hash bytea)
RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
  SELECT t.id FROM public.tenants t WHERE t.slug = lower(trim(p_slug))
  AND t.status IN ('setup', 'trial', 'active')
  AND EXISTS (
    SELECT 1 FROM public.devices d WHERE d.tenant_id = t.id AND d.status = 'pending'
      AND d.enrollment_code_hash = p_code_hash AND d.created_at > now() - interval '30 minutes'
  )
$fn$;
REVOKE ALL ON FUNCTION enrollment_tenant(text,bytea) FROM PUBLIC;

CREATE FUNCTION api_key_validate(p_key_hash bytea)
RETURNS TABLE(tenant_id uuid, scopes text[])
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
  UPDATE public.api_keys k SET last_used_at = now()
   WHERE k.key_hash = p_key_hash AND k.status = 'active'
     AND (k.expires_at IS NULL OR k.expires_at > now())
   RETURNING k.tenant_id, k.scopes
$fn$;
REVOKE ALL ON FUNCTION api_key_validate(bytea) FROM PUBLIC;

-- Internal workers enumerate active workspace IDs, then execute all work
-- through the ordinary tenant-scoped runtime role.
CREATE FUNCTION worker_tenant_ids()
RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
  SELECT t.id FROM public.tenants t WHERE t.status IN ('setup','trial','active','past_due')
$fn$;
REVOKE ALL ON FUNCTION worker_tenant_ids() FROM PUBLIC;

-- Additional optional endpoint display text used by webhook management.
ALTER TABLE webhook_endpoints ADD COLUMN description text;
