import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';

import { DatabaseService } from '../database/database.service';
import type { AccessTokenPayload } from '../auth/jwt.service';

export interface EnrollmentResult {
  tenantId: string;
  deviceId: string;
  deviceToken: string;
  enrolledAt: string;
}

interface DeviceInfo {
  deviceModel: string;
  manufacturer: string;
  androidVersion: string;
  appVersion: string;
  appBuildNumber: number;
  simCount: number;
}

@Injectable()
export class DevicesService {
  constructor(private readonly database: DatabaseService) {}

  async generateEnrollmentCode(user: AccessTokenPayload, employeeId: string): Promise<{ code: string; expiresAt: string }> {
    const tenantId = user.tenantId;
    const code = randomBytes(6).toString('hex').toUpperCase().match(/.{3}/g)!.join('-');
    const codeHash = createHash('sha256').update(code).digest();
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

    await this.database.inTenantTransaction(tenantId, async (client) => {
      // Assignment of a new recording device is an administrative decision.
      // Revalidate the live role to prevent stale/manager tokens impersonating employees.
      const authorized = await client.query(`SELECT m.id FROM memberships m JOIN users u ON u.id=m.user_id AND u.status='active'
        JOIN tenants t ON t.id=m.tenant_id AND t.status IN ('setup','trial','active','past_due')
        WHERE m.tenant_id=$1 AND m.id=$2 AND m.user_id=$3 AND m.role=$4 AND m.role IN ('owner','admin')
          AND m.status='active' FOR SHARE OF m`, [tenantId,user.membershipId,user.sub,user.role]);
      if (authorized.rowCount !== 1) throw new ForbiddenException('Insufficient permissions to enroll a device');
      const inserted = await client.query(
        `insert into devices (tenant_id, employee_external_id, employee_id, credential_hash, status, enrollment_code_hash)
         select e.tenant_id, e.id::text, e.id, $3, 'pending', $4 from employees e
         where e.tenant_id = $1 and e.id = $2::uuid and e.status = 'active'`,
        [tenantId, employeeId, codeHash, codeHash],
      );
      if (!inserted.rowCount) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND' });
    });

    return { code, expiresAt };
  }

  async completeEnrollment(
    user: AccessTokenPayload,
    tenantSlug: string,
    enrollmentCode: string,
    deviceInfo: DeviceInfo,
  ): Promise<EnrollmentResult> {
    const tenantId = user.tenantId;
    const codeHash = createHash('sha256').update(enrollmentCode).digest();
    const deviceToken = randomBytes(48).toString('base64url');
    const credentialHash = createHash('sha256').update(deviceToken).digest();

    return this.database.inScopedTransaction({tenantId,userId:user.sub}, async (client) => {
      // The administrative assignment code and a current employee access JWT
      // are both required. Never consume a valid code presented by a different
      // user, even another owner/admin in the same tenant. Lock the selected
      // device and live identity rows until enrollment commits.
      const assigned = await client.query<{id:string}>(`
        SELECT d.id FROM devices d
        JOIN employees e ON e.tenant_id=d.tenant_id AND e.id=d.employee_id
        JOIN memberships m ON m.tenant_id=e.tenant_id AND m.user_id=e.user_id
        JOIN users u ON u.id=e.user_id
        JOIN tenants t ON t.id=d.tenant_id
        WHERE d.tenant_id=$1 AND t.slug=lower(trim($2)) AND t.status IN ('setup','trial','active')
          AND d.enrollment_code_hash=$3 AND d.status='pending' AND d.created_at > now()-interval '30 minutes'
          AND e.user_id=$4 AND e.status='active' AND u.status='active'
          AND m.id=$5 AND m.role=$6 AND m.status='active'
        FOR UPDATE OF d FOR SHARE OF e,m,u,t`,
        [tenantId,tenantSlug,codeHash,user.sub,user.membershipId,user.role]);
      if (assigned.rowCount !== 1) {
        throw new UnauthorizedException({ code: 'INVALID_ENROLLMENT_CODE', message: 'Invalid or expired enrollment code.' });
      }
      const result = await client.query<{ id: string }>(
        `update devices
         set status = 'healthy',
             credential_hash = $2,
             device_model = $3,
             manufacturer = $4,
             android_version = $5,
             app_version = $6,
             app_build_number = $7,
             sim_count = $8,
             enrolled_at = now(),
             enrollment_code_hash = null,
             last_seen_at = now(),
             updated_at = now()
         where tenant_id = $1
           and enrollment_code_hash = $9
           and id = $10
           and status = 'pending'
           and created_at > now() - interval '30 minutes'
         returning id`,
        [
          tenantId,
          credentialHash,
          deviceInfo.deviceModel,
          deviceInfo.manufacturer,
          deviceInfo.androidVersion,
          deviceInfo.appVersion,
          deviceInfo.appBuildNumber,
          deviceInfo.simCount,
          codeHash,
          assigned.rows[0].id,
        ],
      );
      if (result.rowCount !== 1) {
        throw new UnauthorizedException({ code: 'INVALID_ENROLLMENT_CODE', message: 'Invalid or expired enrollment code.' });
      }

      const deviceId = result.rows[0].id;

      await client.query(
        `insert into device_sync_cursors (tenant_id, device_id)
         values ($1, $2)
         on conflict (tenant_id, device_id) do nothing`,
        [tenantId, deviceId],
      );

      return {
        tenantId,
        deviceId,
        deviceToken,
        enrolledAt: new Date().toISOString(),
      };
    });
  }

  async list(tenantId: string, limit = 50, offset = 0) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const countResult = await client.query<{ total: number }>(
        `select count(*)::int as total from devices where tenant_id = $1 and status != 'pending'`,
        [tenantId],
      );
      const dataResult = await client.query(
        `select d.id, d.employee_external_id, d.status, d.device_model, d.manufacturer,
                d.android_version, d.app_version, d.sim_count, d.last_seen_at, d.enrolled_at,
                d.battery_level, d.battery_optimization_disabled
         from devices d
         where d.tenant_id = $1 and d.status != 'pending'
         order by d.last_seen_at desc nulls last
         limit $2 offset $3`,
        [tenantId, limit, offset],
      );
      return { total: countResult.rows[0].total, limit, offset, data: dataResult.rows };
    });
  }

  async revoke(tenantId: string, deviceId: string) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const result = await client.query(
        `update devices set status = 'revoked', updated_at = now()
         where tenant_id = $1 and id = $2 and status not in ('revoked', 'replaced')
         returning id`,
        [tenantId, deviceId],
      );
      if (result.rowCount === 0) throw new NotFoundException({ code: 'DEVICE_NOT_FOUND' });
      return { deviceId, status: 'revoked' };
    });
  }

  async heartbeat(tenantId: string, deviceId: string, batteryLevel?: number, batteryOptDisabled?: boolean) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      await client.query(
        `update devices
         set last_seen_at = now(),
             battery_level = coalesce($3, battery_level),
             battery_optimization_disabled = coalesce($4, battery_optimization_disabled),
             updated_at = now()
         where tenant_id = $1 and id = $2`,
        [tenantId, deviceId, batteryLevel ?? null, batteryOptDisabled ?? null],
      );
    });
  }
}
