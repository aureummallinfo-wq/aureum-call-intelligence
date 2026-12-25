import { Injectable, NotFoundException } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';
import type { AccessTokenPayload } from '../auth/jwt.service';
import { CALL_ACCESS_SCOPE } from '../security/call-access-scope';

@Injectable()
export class DispositionsService {
  constructor(private readonly database: DatabaseService) {}

  async setDisposition(
    user: AccessTokenPayload,
    callEventId: string,
    data: { disposition: string; note?: string; followUpAt?: string },
  ) {
    const tenantId = user.tenantId;
    const userId = user.sub;
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const callCheck = await client.query(
        `select ce.id from call_events ce where ce.tenant_id = $1 and ce.id = $5
         and ${CALL_ACCESS_SCOPE} for update of ce`,
        [tenantId, user.sub, user.membershipId, user.role, callEventId],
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

  async getDisposition(user: AccessTokenPayload, callEventId: string) {
    const tenantId = user.tenantId;
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const result = await client.query(
        `select cd.*, u.display_name as set_by_name
         from call_dispositions cd
         join call_events ce on ce.id = cd.call_event_id and ce.tenant_id = cd.tenant_id
         left join users u on u.id = cd.created_by
         where cd.tenant_id = $1 and cd.call_event_id = $5 and ${CALL_ACCESS_SCOPE}`,
        [tenantId, user.sub, user.membershipId, user.role, callEventId],
      );
      return result.rows[0] ?? null;
    });
  }

  async listFollowUps(user: AccessTokenPayload, options: { employeeId?: string; from?: string; to?: string }) {
    const tenantId = user.tenantId;
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const conditions = ['cd.tenant_id = $1', 'cd.follow_up_at is not null', CALL_ACCESS_SCOPE];
      const params: any[] = [tenantId, user.sub, user.membershipId, user.role];
      let idx = 5;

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
