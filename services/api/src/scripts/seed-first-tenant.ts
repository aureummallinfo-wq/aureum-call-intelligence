import { Pool } from 'pg';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';

export interface SeedOptions {
  email: string;
  password: string;
  tenantName: string;
  displayName: string;
  planName: string;
}

export async function seedFirstTenant(pool: Pool, options: SeedOptions) {
  const email = options.email.trim().toLowerCase();
  const { password, tenantName, displayName } = options;
  const planName = options.planName.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8) {
    throw new Error('Seed requires a valid email and password of at least eight characters');
  }
  const slug = tenantName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
  if (!slug || !displayName.trim()) throw new Error('Seed requires a valid tenant name and display name');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Fail before writing if the requested active plan is absent.
    const plan = await client.query(`SELECT id FROM plans WHERE name = $1 AND status = 'active'`, [planName]);
    if (!plan.rowCount) throw new Error(`Requested plan "${planName}" does not exist or is inactive`);
    const planId = plan.rows[0].id;

    const existing = await client.query('SELECT id FROM users WHERE email = $1', [email]);
    if ((existing.rowCount ?? 0) > 0) {
      // Never reset credentials, memberships or billing on repeated provisioning.
      // An existing email must belong to the requested active tenant and plan.
      const workspace = await client.query(
        `SELECT t.id FROM tenants t JOIN memberships m ON m.tenant_id = t.id
         JOIN subscriptions s ON s.tenant_id = t.id AND s.plan_id = $3
         WHERE t.slug = $1 AND t.status = 'active' AND m.user_id = $2
           AND m.role = 'owner' AND m.status = 'active' AND s.status = 'active'`,
        [slug, existing.rows[0].id, planId],
      );
      if (!workspace.rowCount) throw new Error('Existing seed email is not the owner of the requested active tenant and plan');
      await client.query(
        `UPDATE users SET email_verified = true, email_verified_at = coalesce(email_verified_at, now()),
         email_verify_token = NULL, email_verify_expires = NULL WHERE id = $1`,
        [existing.rows[0].id],
      );
      await client.query('COMMIT');
      return { created: false, tenantId: workspace.rows[0].id, userId: existing.rows[0].id };
    }

    const tenantId = randomUUID();
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    await client.query(`INSERT INTO tenants (id, name, slug, status) VALUES ($1, $2, $3, 'active')`, [tenantId, tenantName, slug]);
    const hash = await bcrypt.hash(password, 12);
    const user = await client.query(
      `INSERT INTO users (email, email_verified_at, email_verified, password_hash, display_name)
       VALUES ($1, now(), true, $2, $3) RETURNING id`,
      [email, hash, displayName],
    );
    const userId = user.rows[0].id;
    await client.query(
      `INSERT INTO memberships (tenant_id, user_id, role, status) VALUES ($1, $2, 'owner', 'active')`, [tenantId, userId],
    );
    await client.query(`INSERT INTO employees (tenant_id, user_id, status) VALUES ($1, $2, 'active')`, [tenantId, userId]);
    await client.query(`INSERT INTO tenant_settings (tenant_id) VALUES ($1)`, [tenantId]);
    await client.query(
      `INSERT INTO subscriptions (tenant_id, plan_id, status, billing_cycle, current_period_end)
       VALUES ($1, $2, 'active', 'yearly', now() + interval '1 year')`, [tenantId, planId],
    );
    await client.query('COMMIT');
    return { created: true, tenantId, userId };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function main() {
  const { SEED_EMAIL, SEED_PASSWORD } = process.env;
  if (!SEED_EMAIL || !SEED_PASSWORD) throw new Error('Set SEED_EMAIL and SEED_PASSWORD in the environment');
  const connectionString = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Set MIGRATION_DATABASE_URL or DATABASE_URL in the environment');
  const pool = new Pool({ connectionString });
  try {
    const result = await seedFirstTenant(pool, {
      email: SEED_EMAIL, password: SEED_PASSWORD,
      tenantName: process.env.SEED_TENANT_NAME ?? 'Aureum HQ',
      displayName: process.env.SEED_DISPLAY_NAME ?? 'Owner',
      planName: process.env.SEED_PLAN ?? 'enterprise',
    });
    console.log(`[seed] ${result.created ? 'Created' : 'Verified existing'} tenant ${result.tenantId} and owner ${result.userId}`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error('[seed] Failed:', (err as Error).message);
    process.exitCode = 1;
  });
}
