import { Pool, PoolClient } from 'pg';

const tenantTables = [
  'tenants', 'memberships', 'teams', 'employees', 'employee_numbers',
  'devices', 'device_sync_cursors', 'call_events', 'call_recordings',
  'ingestion_dedup', 'integration_outbox', 'call_dispositions', 'call_event_updates',
  'external_mappings', 'integrations', 'webhook_endpoints', 'webhook_deliveries',
  'api_keys', 'daily_agent_metrics', 'hourly_call_metrics',
  'subscriptions', 'entitlements', 'usage_ledger', 'audit_logs', 'retention_jobs',
  'tenant_settings', 'contacts', 'push_tokens', 'payment_history',
  // Transcription credentials and speech-to-text jobs must be tenant-scoped.
  'transcription_settings', 'call_transcriptions', 'transcription_usage',
  // Identity tables are also RLS-protected by 011.
  'users', 'refresh_tokens', 'password_resets',
];

const appendOnlyTables = ['transcription_corrections'];
const protectedTables = [...tenantTables, ...appendOnlyTables];

const lookupFunctions = [
  'auth_user_by_email(text)', 'auth_select_membership(uuid,text,uuid)',
  'auth_reset_user(text)', 'auth_verify_email(text)',
  'auth_invite_user(text)', 'enrollment_tenant(text,bytea)',
  'api_key_validate(bytea)', 'worker_tenant_ids()',
  'billing_stripe_tenant(text)',
];

function checkedRole(role: string): string {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role) || role.startsWith('pg_')) {
    throw new Error('POSTGRES_RUNTIME_USER must be a dedicated PostgreSQL role identifier');
  }
  return '"' + role + '"';
}

/** Run only in the separate, short-lived privileged migration process. */
export async function provisionRuntimeRole(pool: Pool, role: string, password: string): Promise<void> {
  const ident = checkedRole(role);
  if (password.length < 16) throw new Error('POSTGRES_RUNTIME_PASSWORD must contain at least 16 characters');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owner = (await client.query('SELECT current_user AS name, current_database() AS db')).rows[0];
    if (owner.name === role) throw new Error('Runtime role must differ from migration/database owner');
    const existing = (await client.query(
      'SELECT oid, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication FROM pg_roles WHERE rolname = $1',
      [role],
    )).rows[0];
    if (existing) {
      const membership = await client.query('SELECT 1 FROM pg_auth_members WHERE member = $1 LIMIT 1', [existing.oid]);
      const owned = await client.query(
        'SELECT 1 FROM pg_class WHERE relowner = $1 UNION ALL SELECT 1 FROM pg_database WHERE datdba = $1 LIMIT 1',
        [existing.oid],
      );
      if (existing.rolsuper || existing.rolbypassrls || existing.rolcreaterole ||
          existing.rolcreatedb || existing.rolreplication || membership.rowCount || owned.rowCount) {
        throw new Error('Existing runtime role has elevated privileges or owns database objects; refusing to reuse');
      }
    }
    // format(%I, %L) safely quotes the identifier and literal. Never log the
    // generated DDL, which contains the runtime password.
    const verb = existing ? 'ALTER' : 'CREATE';
    const ddl = (await client.query(
      `SELECT format('${verb} ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD %L', $1::text, $2::text) AS ddl`,
      [role, password],
    )).rows[0].ddl;
    await client.query(ddl);
    const dbIdent = '"' + String(owner.db).replace(/"/g, '""') + '"';
    await client.query(`GRANT CONNECT ON DATABASE ${dbIdent} TO ${ident}`);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${ident}`);
    await client.query(`REVOKE CREATE ON SCHEMA public FROM ${ident}`);
    await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${ident}`);
    await client.query(`REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM ${ident}`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ${tenantTables.map(table => 'public.' + table).join(', ')} TO ${ident}`);
    await client.query(`GRANT SELECT, INSERT ON TABLE ${appendOnlyTables.map(table => 'public.' + table).join(', ')} TO ${ident}`);
    await client.query(`GRANT SELECT ON TABLE public.plans TO ${ident}`);
    await client.query(`GRANT USAGE, SELECT ON SEQUENCE public.integration_outbox_id_seq TO ${ident}`);
    for (const signature of lookupFunctions) {
      const exists = await client.query('SELECT to_regprocedure($1) IS NOT NULL AS exists', ['public.' + signature]);
      if (!exists.rows[0].exists) throw new Error('Missing required database function: ' + signature);
      await client.query(`GRANT EXECUTE ON FUNCTION public.${signature} TO ${ident}`);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** The HTTP process never receives owner credentials. Fail closed if the
 * runtime login can bypass row policies or modify the migration ledger. */
export async function verifyRuntimeRole(client: PoolClient): Promise<void> {
  const result = await client.query(`
    SELECT current_user = session_user AS direct_login,
           r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb, r.rolreplication,
           EXISTS (SELECT 1 FROM pg_auth_members WHERE member = r.oid) AS has_memberships,
           EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                   WHERE n.nspname='public' AND c.relowner=r.oid AND c.relkind IN ('r','p')) AS owns_tables,
           has_schema_privilege(current_user,'public','CREATE') AS can_create,
           has_table_privilege(current_user,'public._migrations','SELECT,INSERT,UPDATE,DELETE') AS can_write_ledger,
           has_table_privilege(current_user,'public.transcription_corrections','UPDATE,DELETE,TRUNCATE') AS can_change_corrections,
           has_table_privilege(current_user,'public.transcription_corrections','SELECT') AND
           has_table_privilege(current_user,'public.transcription_corrections','INSERT') AS can_append_corrections,
           (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND c.relrowsecurity AND c.relforcerowsecurity) AS rls_count
      FROM pg_roles r WHERE r.rolname=current_user
  `, [protectedTables]);
  const r = result.rows[0];
  if (!r || !r.direct_login || r.rolsuper || r.rolbypassrls || r.rolcreaterole ||
      r.rolcreatedb || r.rolreplication || r.has_memberships || r.owns_tables ||
      r.can_create || r.can_write_ledger || r.can_change_corrections || !r.can_append_corrections || r.rls_count !== protectedTables.length) {
    throw new Error('Unsafe production database role or incomplete forced RLS policies; refusing to start API');
  }
}
