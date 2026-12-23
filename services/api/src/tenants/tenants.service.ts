import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { DatabaseService } from '../database/database.service';

@Injectable()
export class TenantsService {
  constructor(private readonly database: DatabaseService) {}

  async create(name: string, slug: string, ownerUserId: string) {
    const tenantId = randomUUID();
    return this.database.inScopedTransaction({ tenantId, userId: ownerUserId }, async (client) => {
      await client.query(
        `insert into tenants (id, slug, name, status)
         values ($1, lower(trim($2)), $3, 'trial')`,
        [tenantId, slug, name],
      ).catch((err) => {
        if (err.code === '23505') throw new ConflictException({ code: 'SLUG_TAKEN', message: 'Workspace slug already exists.' });
        throw err;
      });

      await client.query(
        `insert into memberships (tenant_id, user_id, role, status)
         values ($1, $2, 'owner', 'active')`,
        [tenantId, ownerUserId],
      );

      await client.query(
        `insert into employees (tenant_id, user_id, status)
         values ($1, $2, 'active')`,
        [tenantId, ownerUserId],
      );

      await client.query(
        `insert into tenant_settings (tenant_id) values ($1)`,
        [tenantId],
      );

      return { tenantId, slug };
    });
  }

  async list(tenantId: string) {
    const result = await this.database.tenantQuery(tenantId,
      `SELECT id, slug, name, status, created_at FROM tenants WHERE id=$1 ORDER BY created_at DESC`, [tenantId],
    );
    return result.rows;
  }

  async updateSettings(tenantId: string, settings: Record<string, any>) {
    const allowedKeys = ['timezone', 'phone_country_code', 'default_number_prefix', 'auto_create_leads',
      'recording_enabled', 'recording_consent_mode', 'data_retention_days', 'webhook_retry_max',
      'consent_jurisdiction', 'consent_version'];
    const updates: string[] = [];
    const values: any[] = [tenantId];
    let idx = 2;
    for (const key of allowedKeys) {
      if (key in settings) {
        updates.push(`${key} = $${idx}`);
        values.push(settings[key]);
        idx++;
      }
    }
    if (updates.length === 0) return this.getSettings(tenantId);
    await this.database.inTenantTransaction(tenantId, async (client) => {
      await client.query(
        `UPDATE tenant_settings SET ${updates.join(', ')}, updated_at = now() WHERE tenant_id = $1`,
        values,
      );
    });
    return this.getSettings(tenantId);
  }

  async findBySlug(tenantId: string, slug: string) {
    const result = await this.database.tenantQuery(tenantId,
      `select id, slug, name, status from tenants where id = $1 and slug = lower(trim($2))`,
      [tenantId, slug],
    );
    if (result.rowCount === 0) throw new NotFoundException({ code: 'TENANT_NOT_FOUND' });
    return result.rows[0];
  }

  async getSettings(tenantId: string) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const result = await client.query(
        `select * from tenant_settings where tenant_id = $1`,
        [tenantId],
      );
      return result.rows[0] ?? null;
    });
  }

  async requestDeletion(tenantId: string, ownerUserId: string, reason?: string) {
    const scheduledFor = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    await this.database.tenantQuery(tenantId,
      `update tenants
       set status = 'deleting', deletion_scheduled_for = $2, deletion_reason = $3,
           deletion_requested_by = $4, deletion_requested_at = now()
       where id = $1`,
      [tenantId, scheduledFor, reason ?? null, ownerUserId],
    );
    return {
      scheduled: true,
      scheduledFor,
      message: 'Tenant deletion requested for review after a 30-day grace period. Contact support to cancel.',
    };
  }

  async cancelDeletion(tenantId: string) {
    const result = await this.database.tenantQuery(tenantId,
      `update tenants
       set status = 'active', deletion_scheduled_for = null, deletion_reason = null,
           deletion_requested_by = null, deletion_requested_at = null
       where id = $1 and status = 'deleting'
       returning id`,
      [tenantId],
    );
    if (result.rowCount === 0) {
      throw new NotFoundException({ code: 'NOT_PENDING_DELETION' });
    }
    return { cancelled: true };
  }

  async exportData(tenantId: string) {
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const [tenant, settings, employees, devices, calls, contacts] = await Promise.all([
        client.query(`select * from tenants where id = $1`, [tenantId]),
        client.query(`select * from tenant_settings where tenant_id = $1`, [tenantId]),
        client.query(`select e.*, u.email, u.display_name from employees e join users u on u.id = e.user_id where e.tenant_id = $1`, [tenantId]),
        client.query(`select id, employee_external_id, status, platform, app_version, os_build, last_seen_at, created_at, updated_at from devices where tenant_id = $1`, [tenantId]),
        client.query(`select id, direction, result, duration_seconds, occurred_at, remote_number_last4 from call_events where tenant_id = $1 order by occurred_at desc limit 10000`, [tenantId]),
        client.query(`select id, display_name, phone_last4, company, tags, created_at from contacts where tenant_id = $1`, [tenantId]),
      ]);
      return {
        exportedAt: new Date().toISOString(),
        tenant: tenant.rows[0],
        settings: settings.rows[0],
        employees: employees.rows,
        devices: devices.rows,
        calls: calls.rows,
        contacts: contacts.rows,
      };
    });
  }
}
