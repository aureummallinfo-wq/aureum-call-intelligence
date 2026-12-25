import { Controller, Get, Query } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';
import { CurrentUser } from '../auth/auth.guard';
import type { AccessTokenPayload } from '../auth/jwt.service';
import { CALL_ACCESS_SCOPE, EMPLOYEE_REPORT_SCOPE } from '../security/call-access-scope';

@Controller('search')
export class SearchController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  async search(
    @CurrentUser() user: AccessTokenPayload,
    @Query('q') q: string,
    @Query('type') type?: string,
    @Query('limit') limit?: string,
  ) {
    const tenantId = user.tenantId;
    const requestedLimit = Number.parseInt(limit || '20', 10);
    const safeLimit = Number.isSafeInteger(requestedLimit) ? Math.max(1, Math.min(requestedLimit, 100)) : 20;
    const term = (q || '').trim();
    if (!term) return { calls: [], contacts: [], employees: [] };

    const results: any = {};

    if (!type || type === 'calls') {
      const callResult = await this.database.tenantQuery(tenantId,
        `SELECT id, direction, result, duration_seconds AS "durationSeconds",
                remote_number_last4 AS "remoteNumberLast4",
                occurred_at AS "occurredAt", has_recording AS "hasRecording"
         FROM call_events ce
         WHERE ce.tenant_id = $1 AND ${CALL_ACCESS_SCOPE}
           AND (remote_number_last4 LIKE $5 OR result ILIKE $5 OR direction ILIKE $5)
         ORDER BY occurred_at DESC LIMIT $6`,
        [tenantId, user.sub, user.membershipId, user.role, `%${term}%`, safeLimit],
      );
      results.calls = callResult.rows;
    }

    if (!type || type === 'contacts') {
      const contactResult = await this.database.tenantQuery(tenantId,
        `SELECT id, display_name AS "displayName", phone_last4 AS "phoneLast4", company
         FROM contacts
         WHERE tenant_id = $1 AND (display_name ILIKE $2 OR company ILIKE $2 OR phone_last4 LIKE $3)
         ORDER BY display_name LIMIT $4`,
        [tenantId, `%${term}%`, `%${term}%`, safeLimit],
      );
      results.contacts = contactResult.rows;
    }

    if (!type || type === 'employees') {
      const empResult = await this.database.tenantQuery(tenantId,
        `SELECT e.id, u.display_name AS "displayName", u.email, m.role
         FROM employees e JOIN users u ON u.id = e.user_id
         JOIN memberships m ON m.user_id = e.user_id AND m.tenant_id = e.tenant_id
         WHERE e.tenant_id = $1 AND ${EMPLOYEE_REPORT_SCOPE}
           AND (u.display_name ILIKE $5 OR u.email ILIKE $5)
         ORDER BY u.display_name LIMIT $6`,
        [tenantId, user.sub, user.membershipId, user.role, `%${term}%`, safeLimit],
      );
      results.employees = empResult.rows;
    }

    return results;
  }
}
