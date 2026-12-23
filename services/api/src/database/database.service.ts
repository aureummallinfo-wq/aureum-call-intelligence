import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient, QueryResult } from 'pg';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly pool = new Pool({
    connectionString: requireEnvironment('DATABASE_URL'),
    max: Number.parseInt(process.env.DATABASE_POOL_MAX ?? '12', 10),
    ssl: process.env.DATABASE_SSL === 'require'
      ? { rejectUnauthorized: true }
      : undefined,
  });

  async getClient(): Promise<PoolClient> {
    return this.pool.connect();
  }

  async query(text: string, params?: any[]): Promise<QueryResult> {
    return this.pool.query(text, params);
  }

  async health(): Promise<QueryResult> {
    return this.pool.query('select 1 as healthy');
  }

  async tenantQuery(tenantId: string, text: string, params?: any[]): Promise<QueryResult> {
    return this.inTenantTransaction(tenantId, client => client.query(text, params));
  }

  async workerTenantIds(): Promise<string[]> {
    const result = await this.pool.query<{ id: string }>('SELECT id FROM public.worker_tenant_ids()');
    return result.rows.map(row => row.id);
  }

  async inTenantTransaction<T>(
    tenantId: string,
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    return this.inScopedTransaction({ tenantId }, work);
  }

  async inUserTransaction<T>(userId: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.inScopedTransaction({ userId }, work);
  }

  async inScopedTransaction<T>(
    scope: { tenantId?: string; userId?: string },
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      // Always reset both GUCs inside this transaction. Never set tenant
      // state on a pooled connection outside an open transaction.
      await client.query(
        "select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
        [scope.tenantId ?? '', scope.userId ?? ''],
      );
      const result = await work(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}

function requireEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be configured`);
  return value;
}
