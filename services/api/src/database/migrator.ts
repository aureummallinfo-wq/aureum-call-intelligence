import { readdir, readFile } from 'fs/promises';
import { join } from 'path';
import { Pool } from 'pg';

export async function runMigrations(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    // Serialize migrations between release jobs.
    await client.query("SELECT pg_advisory_lock(731266104)");
    await client.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const applied = await client.query('SELECT name FROM _migrations ORDER BY id');
    const appliedSet = new Set(applied.rows.map((r: any) => r.name));

    const migrationsDir = join(__dirname, '..', '..', 'migrations');
    let files: string[];
    try {
      files = await readdir(migrationsDir);
    } catch {
      throw new Error('[migrator] Migrations directory missing; refusing to start');
    }

    const sqlFiles = files.filter(f => f.endsWith('.sql')).sort();

    for (const file of sqlFiles) {
      if (appliedSet.has(file)) continue;

      let sql = await readFile(join(migrationsDir, file), 'utf-8');
      // 001 and 002 historically contain their own outer transaction.
      // Execute their unchanged SQL bodies inside our transaction so the
      // _migrations record and every statement commit atomically.
      if (file === '001_initial.sql' || file === '002_full_schema.sql') {
        if (!/^\s*begin;[\s\S]*commit;\s*$/i.test(sql)) {
          throw new Error('Unexpected legacy transaction structure: ' + file);
        }
        sql = sql.replace(/^\s*begin;\s*/i, '').replace(/\s*commit;\s*$/i, '');
      }
      console.log(`[migrator] Running ${file}...`);

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO _migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.log(`[migrator] ✓ ${file}`);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        console.error(`[migrator] ✗ ${file} failed:`, (err as Error).message);
        throw err;
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(731266104)").catch(() => undefined);
    client.release();
  }
}
