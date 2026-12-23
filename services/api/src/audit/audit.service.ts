import { Injectable, Logger } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';

export interface AuditEntry {
  tenantId: string;
  actorId: string;
  actorType: 'user' | 'device' | 'api_key' | 'system';
  action: string;
  resourceType: string;
  resourceId?: string;
  meta?: Record<string, unknown>;
  ipAddress?: string;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly database: DatabaseService) {}

  async log(entry: AuditEntry): Promise<void> {
    try {
      await this.database.tenantQuery(entry.tenantId,
        `insert into audit_logs (tenant_id, actor_id, actor_type, action, resource_type, resource_id, details, ip_address)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          entry.tenantId,
          entry.actorId,
          entry.actorType,
          entry.action,
          entry.resourceType,
          entry.resourceId ?? null,
          JSON.stringify(entry.meta ?? {}),
          entry.ipAddress ?? null,
        ],
      );
    } catch (error: any) {
      this.logger.error(`Failed to write audit log: ${error.message}`);
    }
  }

  async query(
    tenantId: string,
    options: { limit: number; offset: number; action?: string; actorId?: string; resourceType?: string },
  ) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const conditions = ['tenant_id = $1'];
      const params: any[] = [tenantId];
      let idx = 2;

      if (options.action) { conditions.push(`action = $${idx++}`); params.push(options.action); }
      if (options.actorId) { conditions.push(`actor_id = $${idx++}`); params.push(options.actorId); }
      if (options.resourceType) { conditions.push(`resource_type = $${idx++}`); params.push(options.resourceType); }

      const where = conditions.join(' and ');
      const result = await client.query(
        `select * from audit_logs where ${where}
         order by created_at desc limit $${idx++} offset $${idx++}`,
        [...params, options.limit, options.offset],
      );
      return result.rows;
    });
  }
}
