import { Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';

import { DatabaseService } from '../database/database.service';

@Injectable()
export class ApiKeysService {
  constructor(private readonly database: DatabaseService) {}

  async create(tenantId: string, createdBy: string, name: string, scopes: string[]) {
    const rawKey = `ak_${randomBytes(32).toString('base64url')}`;
    const keyHash = createHash('sha256').update(rawKey).digest();
    const prefix = rawKey.slice(0, 8);

    return this.database.inTenantTransaction(tenantId, async (client) => {
      const result = await client.query<{ id: string }>(
        `insert into api_keys (tenant_id, key_hash, key_prefix, name, scopes, created_by, status)
         values ($1, $2, $3, $4, $5, $6, 'active')
         returning id`,
        [tenantId, keyHash, prefix, name, scopes, createdBy],
      );
      return { apiKeyId: result.rows[0].id, key: rawKey, prefix };
    });
  }

  async list(tenantId: string) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const result = await client.query(
        `select id, key_prefix, name, scopes, status, last_used_at, created_at
         from api_keys where tenant_id = $1 order by created_at desc`,
        [tenantId],
      );
      return result.rows;
    });
  }

  async revoke(tenantId: string, keyId: string) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const result = await client.query(
        `update api_keys set status = 'revoked', revoked_at = now()
         where tenant_id = $1 and id = $2 and status = 'active'
         returning id`,
        [tenantId, keyId],
      );
      if (result.rowCount === 0) throw new NotFoundException({ code: 'API_KEY_NOT_FOUND' });
      return { revoked: true };
    });
  }

  async validateKey(rawKey: string): Promise<{ tenantId: string; scopes: string[] } | null> {
    const keyHash = createHash('sha256').update(rawKey).digest();
    const result = await this.database.query(
      `select tenant_id, scopes from public.api_key_validate($1)`,
      [keyHash],
    );
    if (result.rowCount === 0) return null;
    return { tenantId: result.rows[0].tenant_id, scopes: result.rows[0].scopes };
  }
}
