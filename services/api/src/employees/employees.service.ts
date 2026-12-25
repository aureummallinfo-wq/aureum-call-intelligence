import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { hash } from 'bcrypt';
import { randomBytes, randomUUID } from 'node:crypto';

import { DatabaseService } from '../database/database.service';
import type { PoolClient } from 'pg';
import type { AccessTokenPayload } from '../auth/jwt.service';
import { EMPLOYEE_REPORT_SCOPE } from '../security/call-access-scope';

@Injectable()
export class EmployeesService {
  constructor(private readonly database: DatabaseService) {}

  async list(user: AccessTokenPayload, teamId?: string, limit = 50, offset = 0) {
    const tenantId = user.tenantId;
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const whereClause = `where e.tenant_id = $1 and ${EMPLOYEE_REPORT_SCOPE}` + (teamId ? ' and e.team_id = $5' : '');
      const whereParams = [tenantId, user.sub, user.membershipId, user.role, ...(teamId ? [teamId] : [])];

      const countResult = await client.query<{ total: number }>(
        `select count(*)::int as total from employees e ${whereClause}`,
        whereParams,
      );
      const dataResult = await client.query(
        `select e.id, e.employee_code, e.status, u.email, u.display_name, e.team_id, m.role,
                t.name as team_name, e.created_at
         from employees e
         join users u on u.id = e.user_id
         join memberships m on m.user_id=e.user_id and m.tenant_id=e.tenant_id
         left join teams t on t.id = e.team_id
         ${whereClause}
         order by u.display_name
         limit $${whereParams.length + 1} offset $${whereParams.length + 2}`,
        [...whereParams, limit, offset],
      );
      return { total: countResult.rows[0].total, limit, offset, data: dataResult.rows };
    });
  }

  async invite(tenantId: string, email: string, displayName: string, role: string = 'agent') {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const existing = await client.query(
        `SELECT id FROM public.auth_invite_user($1)`, [email],
      );

      let userId: string;
      const tempPassword = randomBytes(16).toString('hex');

      if (existing.rowCount! > 0) {
        userId = existing.rows[0].id;
        const memberCheck = await client.query(
          `SELECT id FROM memberships WHERE user_id = $1 AND tenant_id = $2`, [userId, tenantId],
        );
        if (memberCheck.rowCount! > 0) {
          throw new ConflictException({ code: 'ALREADY_MEMBER', message: 'User is already a member of this workspace.' });
        }
      } else {
        const passwordHash = await hash(tempPassword, 12);
        userId = randomUUID();
        await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
        await client.query(
          `INSERT INTO users (id, email, password_hash, display_name) VALUES ($1, lower(trim($2)), $3, $4)`,
          [userId, email, passwordHash, displayName],
        );
      }

      await client.query(
        `INSERT INTO memberships (user_id, tenant_id, role, status) VALUES ($1, $2, $3, 'active')`,
        [userId, tenantId, role],
      );

      const empResult = await client.query(
        `INSERT INTO employees (tenant_id, user_id, status) VALUES ($1, $2, 'active') RETURNING id, employee_code`,
        [tenantId, userId],
      );

      return { employeeId: empResult.rows[0].id, userId, email, tempPassword: existing.rowCount! > 0 ? undefined : tempPassword };
    });
  }

  private async assertEmployeeAccess(client: PoolClient, user: AccessTokenPayload, employeeId: string) {
    const allowed = await client.query(
      `select e.id from employees e where e.tenant_id=$1 and e.id=$5 and ${EMPLOYEE_REPORT_SCOPE}`,
      [user.tenantId, user.sub, user.membershipId, user.role, employeeId],
    );
    if (!allowed.rowCount) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND' });
  }

  async findById(user: AccessTokenPayload, employeeId: string) {
    const tenantId = user.tenantId;
    return this.database.inTenantTransaction(tenantId, async (client) => {
      await this.assertEmployeeAccess(client, user, employeeId);
      const result = await client.query(
        `select e.*, u.email, u.display_name, m.role from employees e
         join users u on u.id = e.user_id
         join memberships m on m.user_id=e.user_id and m.tenant_id=e.tenant_id
         where e.tenant_id = $1 and e.id = $2`,
        [tenantId, employeeId],
      );
      if (result.rowCount === 0) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND' });
      return result.rows[0];
    });
  }

  async getMetrics(user: AccessTokenPayload, employeeId: string, date?: string) {
    const tenantId = user.tenantId;
    const targetDate = date ?? new Date().toISOString().slice(0, 10);
    return this.database.inTenantTransaction(tenantId, async (client) => {
      await this.assertEmployeeAccess(client, user, employeeId);
      const result = await client.query(
        `select * from daily_agent_metrics
         where tenant_id = $1 and employee_id = $2 and metric_date = $3`,
        [tenantId, employeeId, targetDate],
      );
      return result.rows[0] ?? {
        total_calls: 0, connected_calls: 0, missed_calls: 0,
        outgoing_calls: 0, incoming_calls: 0, total_duration_seconds: 0,
      };
    });
  }
}
