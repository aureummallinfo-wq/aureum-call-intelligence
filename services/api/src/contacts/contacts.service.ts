import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { DatabaseService } from '../database/database.service';
import { PhoneProtectionService } from '../security/phone-protection.service';

export interface CreateContactDto {
  displayName: string;
  phoneE164: string;
  company?: string;
  tags?: string[];
  notes?: string;
}

@Injectable()
export class ContactsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly phones: PhoneProtectionService,
  ) {}

  async create(tenantId: string, dto: CreateContactDto) {
    const phone = this.phones.protect(tenantId, dto.phoneE164);
    const id = randomUUID();
    const result = await this.database.tenantQuery(tenantId,
      `INSERT INTO contacts (id, tenant_id, display_name, phone_hash, phone_last4, company, tags, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (tenant_id, phone_hash) DO UPDATE SET
         display_name = EXCLUDED.display_name,
         company = EXCLUDED.company,
         tags = EXCLUDED.tags,
         notes = EXCLUDED.notes,
         updated_at = now() RETURNING id`,
      [id, tenantId, dto.displayName, phone.matchingHash, phone.lastFour, dto.company ?? null, dto.tags ?? [], dto.notes ?? null],
    );
    return { id: result.rows[0].id, displayName: dto.displayName, phoneLast4: phone.lastFour, company: dto.company };
  }

  async findAll(tenantId: string, search?: string, limit = 50, offset = 0) {
    const hasSearch = !!(search && search.trim());
    const whereClause = hasSearch
      ? `WHERE tenant_id = $1 AND display_name ILIKE $2`
      : `WHERE tenant_id = $1`;
    const params = hasSearch ? [tenantId, `%${search!.trim()}%`] : [tenantId];

    const countResult = await this.database.tenantQuery(tenantId,
      `SELECT count(*)::int AS total FROM contacts ${whereClause}`,
      params,
    );
    const dataResult = await this.database.tenantQuery(tenantId,
      `SELECT id, display_name AS "displayName", phone_last4 AS "phoneLast4", company, tags, created_at AS "createdAt"
       FROM contacts ${whereClause}
       ORDER BY display_name
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    );
    return { total: countResult.rows[0].total, limit, offset, data: dataResult.rows };
  }

  async findById(tenantId: string, id: string) {
    const result = await this.database.tenantQuery(tenantId,
      `SELECT id, display_name AS "displayName", phone_last4 AS "phoneLast4", company, tags, notes, created_at AS "createdAt"
       FROM contacts WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id],
    );
    if (result.rowCount === 0) throw new NotFoundException('Contact not found');
    return result.rows[0];
  }

  async update(tenantId: string, id: string, dto: Partial<CreateContactDto>) {
    const sets: string[] = ['updated_at = now()'];
    const params: any[] = [tenantId, id];
    let idx = 3;
    if (dto.displayName) { sets.push(`display_name = $${idx++}`); params.push(dto.displayName); }
    if (dto.company !== undefined) { sets.push(`company = $${idx++}`); params.push(dto.company); }
    if (dto.tags) { sets.push(`tags = $${idx++}`); params.push(dto.tags); }
    if (dto.notes !== undefined) { sets.push(`notes = $${idx++}`); params.push(dto.notes); }

    const result = await this.database.tenantQuery(tenantId,
      `UPDATE contacts SET ${sets.join(', ')} WHERE tenant_id = $1 AND id = $2 RETURNING id`,
      params,
    );
    if (result.rowCount === 0) throw new NotFoundException('Contact not found');
    return this.findById(tenantId, id);
  }

  async delete(tenantId: string, id: string) {
    const result = await this.database.tenantQuery(tenantId,
      `DELETE FROM contacts WHERE tenant_id = $1 AND id = $2 RETURNING id`,
      [tenantId, id],
    );
    if (result.rowCount === 0) throw new NotFoundException('Contact not found');
  }

  async lookupByPhoneHash(tenantId: string, phoneHash: Buffer) {
    const result = await this.database.tenantQuery(tenantId,
      `SELECT id, display_name AS "displayName", phone_last4 AS "phoneLast4", company
       FROM contacts WHERE tenant_id = $1 AND phone_hash = $2`,
      [tenantId, phoneHash],
    );
    return result.rows[0] ?? null;
  }
}
