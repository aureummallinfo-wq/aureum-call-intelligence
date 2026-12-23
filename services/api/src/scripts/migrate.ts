import { Pool } from 'pg';
import { runMigrations } from '../database/migrator';
import { provisionRuntimeRole } from '../database/runtime-role';

async function main() {
  let connectionString = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) {
    const { POSTGRES_HOST, POSTGRES_PORT, POSTGRES_DB, POSTGRES_USER, POSTGRES_PASSWORD } = process.env;
    if (!POSTGRES_DB || !POSTGRES_USER || !POSTGRES_PASSWORD) {
      console.error('[migrate] Missing MIGRATION_DATABASE_URL, DATABASE_URL or POSTGRES_* env vars');
      process.exit(1);
    }
    connectionString = `postgres://${encodeURIComponent(POSTGRES_USER)}:${encodeURIComponent(POSTGRES_PASSWORD)}@${POSTGRES_HOST ?? 'postgres'}:${POSTGRES_PORT ?? 5432}/${encodeURIComponent(POSTGRES_DB)}`;
  }

  const role = process.env.POSTGRES_RUNTIME_USER;
  const password = process.env.POSTGRES_RUNTIME_PASSWORD;
  if (Boolean(role) !== Boolean(password)) throw new Error('Provide both POSTGRES_RUNTIME_USER and POSTGRES_RUNTIME_PASSWORD');
  if (process.env.NODE_ENV === 'production' && (!role || !password)) {
    throw new Error('Production migrations require dedicated runtime role credentials');
  }
  const pool = new Pool({ connectionString });
  try {
    await runMigrations(pool);
    if (role && password) {
      await provisionRuntimeRole(pool, role, password);
      console.log('[migrate] Restricted runtime role provisioned');
    }
    console.log('[migrate] All migrations applied');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  // Do not print connection-string/password-bearing query objects.
  console.error('[migrate] Failed:', err instanceof Error ? err.message : 'Unknown migration error');
  process.exit(1);
});
