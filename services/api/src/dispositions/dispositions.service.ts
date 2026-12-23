import { Injectable, NotFoundException } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';

@Injectable()
export class DispositionsService {
  constructor(private readonly database: DatabaseService) {}

  async setDisposition(
    tenantId: string,
    callEventId: string,
    userId: string,
    data: { disposition: string; note?: string; followUpAt?: string },
  ) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const callCheck = await client.query(
        `select id from call_events where tenant_id = $1 and id = $2 for update`,
        [tenantId, callEventId],
      );
      if (callCheck.rowCount === 0) throw new NotFoundException({ code: 'CALL_NOT_FOUND' });

      const updated = await client.query(
        `update call_dispositions set disposition=$3, note=$4, follow_up_at=$5, created_by=$6, updated_at=now()
         where tenant_id=$1 and call_event_id=$2`,
        [tenantId, callEventId, data.disposition, data.note ?? null, data.followUpAt ?? null, userId],
      );
      if (!updated.rowCount) await client.query(
        `insert into call_dispositions (tenant_id, call_event_id, disposition, note, follow_up_at, created_by)
         values ($1, $2, $3, $4, $5, $6)`,
        [tenantId, callEventId, data.disposition, data.note ?? null, data.followUpAt ?? null, userId],
      );

      return { callEventId, disposition: data.disposition };
    });
  }

  async getDisposition(tenantId: string, callEventId: string) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const result = await client.query(
        `select cd.*, u.display_name as set_by_name
         from call_dispositions cd
         left join users u on u.id = cd.created_by
         where cd.tenant_id = $1 and cd.call_event_id = $2`,
        [tenantId, callEventId],
      );
      return result.rows[0] ?? null;
    });
  }

  async listFollowUps(tenantId: string, options: { employeeId?: string; from?: string; to?: string }) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const conditions = ['cd.tenant_id = $1', 'cd.follow_up_at is not null'];
      const params: any[] = [tenantId];
      let idx = 2;

      if (options.employeeId) {
        conditions.push(`d.employee_id = $${idx++}`);
        params.push(options.employeeId);
      }
      if (options.from) {
        conditions.push(`cd.follow_up_at >= $${idx++}`);
        params.push(options.from);
      }
      if (options.to) {
        conditions.push(`cd.follow_up_at <= $${idx++}`);
        params.push(options.to);
      }

      const result = await client.query(
        `select cd.call_event_id, cd.disposition, cd.note, cd.follow_up_at,
                ce.direction, ce.result, ce.duration_seconds, ce.occurred_at,
                ce.remote_number_last4, u.display_name as set_by_name
         from call_dispositions cd
         join call_events ce on ce.id = cd.call_event_id and ce.tenant_id = cd.tenant_id
         join devices d on d.id = ce.device_id and d.tenant_id = ce.tenant_id
         left join users u on u.id = cd.created_by
         where ${conditions.join(' and ')}
         order by cd.follow_up_at asc`,
        params,
      );
      return result.rows;
    });
  }
}
