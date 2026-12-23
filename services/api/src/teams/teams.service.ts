import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { AccessTokenPayload } from '../auth/jwt.service';

import { DatabaseService } from '../database/database.service';

@Injectable()
export class TeamsService {
  constructor(private readonly database: DatabaseService) {}

  private async assertAdmin(client: PoolClient, user: AccessTokenPayload): Promise<void> {
    // Team membership grants access to employee recordings/transcripts; never
    // permit a manager (or a stale demoted-admin token) to expand its scope.
    const result = await client.query(`SELECT m.id FROM memberships m
      JOIN users u ON u.id=m.user_id AND u.status='active'
      JOIN tenants t ON t.id=m.tenant_id AND t.status IN ('setup','trial','active','past_due')
      WHERE m.tenant_id=$1 AND m.id=$2 AND m.user_id=$3 AND m.role=$4
        AND m.role IN ('owner','admin') AND m.status='active' FOR SHARE OF m`,
      [user.tenantId,user.membershipId,user.sub,user.role]);
    if (result.rowCount !== 1) throw new ForbiddenException('Insufficient permissions to manage team access');
  }

  async create(user: AccessTokenPayload, name: string, managerId?: string) {
    const tenantId = user.tenantId;
    return this.database.inTenantTransaction(tenantId, async (client) => {
      await this.assertAdmin(client,user);
      const result = await client.query<{ id: string }>(
        `insert into teams (tenant_id, name, manager_user_id)
         select $1, $2, (select user_id from employees where tenant_id=$1 and id=$3::uuid)
         where $3::uuid is null or exists (select 1 from employees where tenant_id=$1 and id=$3::uuid)
         returning id`,
        [tenantId, name, managerId ?? null],
      );
      if (!result.rowCount) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND' });
      return { teamId: result.rows[0].id };
    });
  }

  async list(tenantId: string) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const result = await client.query(
        `select t.id, t.name, e2.id as manager_id, u.display_name as manager_name, t.created_at,
                (select count(*)::int from employees e where e.team_id = t.id and e.status = 'active') as member_count
         from teams t
         left join employees e2 on e2.user_id = t.manager_user_id and e2.tenant_id = t.tenant_id
         left join users u on u.id = e2.user_id
         where t.tenant_id = $1
         order by t.name`,
        [tenantId],
      );
      return result.rows;
    });
  }

  async update(user: AccessTokenPayload, teamId: string, name?: string, managerId?: string) {
    const tenantId = user.tenantId;
    return this.database.inTenantTransaction(tenantId, async (client) => {
      await this.assertAdmin(client,user);
      const sets: string[] = [];
      const params: any[] = [tenantId, teamId];
      let idx = 3;
      if (name !== undefined) { sets.push(`name = $${idx++}`); params.push(name); }
      if (managerId !== undefined) {
        const manager = await client.query('select user_id from employees where tenant_id=$1 and id=$2', [tenantId, managerId]);
        if (!manager.rowCount) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND' });
        sets.push(`manager_user_id = $${idx++}`); params.push(manager.rows[0].user_id);
      }
      if (sets.length === 0) return { updated: false };
      sets.push('updated_at = now()');
      const result = await client.query(
        `update teams set ${sets.join(', ')} where tenant_id = $1 and id = $2 returning id`,
        params,
      );
      if (result.rowCount === 0) throw new NotFoundException({ code: 'TEAM_NOT_FOUND' });
      return { updated: true };
    });
  }

  async assignEmployee(user: AccessTokenPayload, teamId: string, employeeId: string) {
    const tenantId = user.tenantId;
    return this.database.inTenantTransaction(tenantId, async (client) => {
      await this.assertAdmin(client,user);
      const result = await client.query(
        `update employees set team_id = $3, updated_at = now()
         where tenant_id = $1 and id = $2
           and exists (select 1 from teams where tenant_id=$1 and id=$3) returning id`,
        [tenantId, employeeId, teamId],
      );
      if (result.rowCount === 0) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND' });
      return { assigned: true };
    });
  }

  async removeEmployee(user: AccessTokenPayload, teamId: string, employeeId: string) {
    const tenantId = user.tenantId;
    return this.database.inTenantTransaction(tenantId, async (client) => {
      await this.assertAdmin(client,user);
      const removed = await client.query(
        `update employees set team_id = null, updated_at = now()
         where tenant_id = $1 and id = $2 and team_id = $3`,
        [tenantId, employeeId, teamId],
      );
      if (removed.rowCount !== 1) throw new NotFoundException({ code: 'TEAM_MEMBER_NOT_FOUND' });
      return { removed: true };
    });
  }

  async delete(user: AccessTokenPayload, teamId: string) {
    const tenantId = user.tenantId;
    return this.database.inTenantTransaction(tenantId, async (client) => {
      await this.assertAdmin(client,user);
      await client.query(
        `update employees set team_id = null where tenant_id = $1 and team_id = $2`,
        [tenantId, teamId],
      );
      const result = await client.query(
        `delete from teams where tenant_id = $1 and id = $2 returning id`,
        [tenantId, teamId],
      );
      if (result.rowCount === 0) throw new NotFoundException({ code: 'TEAM_NOT_FOUND' });
      return { deleted: true };
    });
  }
}
