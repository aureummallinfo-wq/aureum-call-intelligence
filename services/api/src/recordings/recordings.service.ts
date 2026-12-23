import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { DatabaseService } from '../database/database.service';
import type { AccessTokenPayload } from '../auth/jwt.service';
import type { StorageBackend } from './s3-storage.service';

export interface RecordingMeta {
  id: string;
  callEventId: string;
  tenantId: string;
  filePath: string;
  mimeType: string;
  sizeBytes: number;
  durationMs: number | null;
  sha256: string;
  createdAt: Date;
}

@Injectable()
export class RecordingsService {
  private readonly storageRoot: string;

  constructor(
    private readonly database: DatabaseService,
    @Optional() @Inject('STORAGE_BACKEND') private readonly storage?: StorageBackend,
  ) {
    this.storageRoot = process.env.RECORDING_STORAGE_PATH || '/data/recordings';
    fs.mkdirSync(this.storageRoot, { recursive: true, mode: 0o700 });
  }

  /** Revalidate live membership, then scope audio to the owner/admin, team
   * manager, or agent who owns the enrolled device. No role may cross tenants. */
  async assertRecordingAccess(user: AccessTokenPayload, id: string, kind: 'call' | 'recording'): Promise<void> {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw new NotFoundException('Recording not found');
    const result = await this.database.tenantQuery(user.tenantId, `
      SELECT 1 FROM call_events c
      JOIN memberships m ON m.tenant_id=c.tenant_id AND m.user_id=$2 AND m.id=$3 AND m.status='active'
      JOIN users u ON u.id=m.user_id AND u.status='active'
      JOIN tenants te ON te.id=m.tenant_id AND te.status IN ('setup','trial','active','past_due')
      LEFT JOIN devices d ON d.tenant_id=c.tenant_id AND d.id=c.device_id
      LEFT JOIN employees e ON e.tenant_id=c.tenant_id AND e.id=d.employee_id
      LEFT JOIN teams t ON t.tenant_id=c.tenant_id AND t.id=e.team_id
      ${kind === 'recording' ? 'JOIN call_recordings r ON r.tenant_id=c.tenant_id AND r.call_event_id=c.id' : ''}
      WHERE c.tenant_id=$1 AND ${kind === 'recording' ? 'r.id' : 'c.id'}=$4
        AND m.role=$5 AND (m.role IN ('owner','admin')
          OR (m.role='agent' AND e.user_id=m.user_id AND e.status='active')
          OR (m.role='manager' AND t.manager_user_id=m.user_id AND e.status='active'))
      LIMIT 1`, [user.tenantId,user.sub,user.membershipId,id,user.role]);
    if (result.rowCount !== 1) throw new NotFoundException('Recording not found');
  }

  async getSignedUrl(tenantId: string, callEventId: string, expiresIn = 3600): Promise<string | null> {
    if (process.env.STORAGE_BACKEND !== 's3' || !this.storage) return null;
    const result = await this.database.tenantQuery(tenantId,
      `SELECT file_path FROM call_recordings WHERE tenant_id = $1 AND call_event_id = $2`,
      [tenantId, callEventId],
    );
    if (result.rowCount === 0) return null;
    return this.storage.getSignedUrl((result.rows[0] as { file_path: string }).file_path, expiresIn);
  }

  async storeRecording(
    tenantId: string,
    callEventId: string,
    fileBuffer: Buffer,
    mimeType: string,
  ): Promise<RecordingMeta> {
    if (!fileBuffer.length || !['audio/mp4', 'audio/ogg'].includes(mimeType)) {
      throw new BadRequestException('Invalid recording type or empty recording');
    }
    const sha256 = createHash('sha256').update(fileBuffer).digest('hex');
    return this.database.inTenantTransaction(tenantId, async (client) => {
      // Serialize recording creation/repair on the canonical call row. A retry
      // may repair an interrupted upload but must never replace existing audio.
      const call = await client.query('SELECT id FROM call_events WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [tenantId, callEventId]);
      if (call.rowCount !== 1) throw new NotFoundException('Call not found');
      const existing = await client.query<{
        id: string; file_path: string; mime_type: string; size_bytes: string | number;
        duration_ms: number | null; sha256: string; created_at: Date;
      }>('SELECT id,file_path,mime_type,size_bytes,duration_ms,sha256,created_at FROM call_recordings WHERE tenant_id=$1 AND call_event_id=$2 FOR UPDATE', [tenantId, callEventId]);
      const row = existing.rows[0];
      if (row) {
        if (row.sha256 !== sha256 || Number(row.size_bytes) !== fileBuffer.length || row.mime_type !== mimeType) {
          throw new ConflictException('A different recording is already stored for this call');
        }
        const originalPath = this.safeLocalPath(row.file_path);
        try {
          const stat = await fs.promises.lstat(originalPath);
          if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== fileBuffer.length ||
              !this.isWithinStorage(await fs.promises.realpath(originalPath)) ||
              !(await this.fileMatches(originalPath, sha256))) {
            throw new ConflictException('Original recording is not intact; review required');
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          // Only missing exact original may be repaired; exclusive creation
          // also prevents a symlink or another process winning this race.
          await this.writeNewFile(originalPath, fileBuffer);
        }
        return { id: row.id, callEventId, tenantId, filePath: row.file_path, mimeType: row.mime_type,
          sizeBytes: Number(row.size_bytes), durationMs: row.duration_ms, sha256: row.sha256, createdAt: row.created_at };
      }
      const id = randomUUID();
      const ext = mimeType === 'audio/mp4' ? 'm4a' : 'ogg';
      const relativePath = `${tenantId}/${id}.${ext}`;
      const filePath = this.safeLocalPath(relativePath);
      await this.writeNewFile(filePath, fileBuffer);
      await client.query(
        `INSERT INTO call_recordings (id, tenant_id, call_event_id, file_path, mime_type, size_bytes, sha256, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
        [id, tenantId, callEventId, relativePath, mimeType, fileBuffer.length, sha256],
      );
      return { id, callEventId, tenantId, filePath: relativePath, mimeType,
        sizeBytes: fileBuffer.length, durationMs: null, sha256, createdAt: new Date() };
    });
  }

  private async fileMatches(filePath: string, expected: string): Promise<boolean> {
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
    return hash.digest('hex') === expected;
  }

  private isWithinStorage(fullPath: string): boolean {
    const root = fs.realpathSync(this.storageRoot);
    // path.relative handles Windows case-insensitive drive/path comparison.
    const relative = path.relative(root, fullPath);
    return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
  }

  private async writeNewFile(filePath: string, buffer: Buffer): Promise<void> {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
    if (!this.isWithinStorage(await fs.promises.realpath(path.dirname(filePath)))) throw new ConflictException('Unsafe recording storage path');
    const handle = await fs.promises.open(filePath, 'wx', 0o600);
    try {
      await handle.writeFile(buffer);
      await handle.sync();
    } catch (error) {
      // Remove only the partial file created by this exclusively opened handle.
      await handle.close().catch(() => undefined);
      await fs.promises.unlink(filePath).catch(() => undefined);
      throw error;
    }
    await handle.close();
  }

  async getRecordingForCall(
    tenantId: string,
    callEventId: string,
  ): Promise<{ filePath: string; mimeType: string; sizeBytes: number } | null> {
    const result = await this.database.tenantQuery(tenantId,
      `SELECT file_path, mime_type, size_bytes FROM call_recordings
       WHERE tenant_id = $1 AND call_event_id = $2`,
      [tenantId, callEventId],
    );
    if (result.rowCount === 0) return null;
    const row = result.rows[0] as { file_path: string; mime_type: string; size_bytes: number };
    return {
      filePath: this.safeLocalPath(row.file_path),
      mimeType: row.mime_type,
      sizeBytes: row.size_bytes,
    };
  }

  async getRecordingUrl(tenantId: string, callEventId: string, baseUrl: string): Promise<string | null> {
    const result = await this.database.tenantQuery(tenantId,
      `SELECT id FROM call_recordings WHERE tenant_id = $1 AND call_event_id = $2`,
      [tenantId, callEventId],
    );
    if (result.rowCount === 0) return null;
    return `${baseUrl}/v1/recordings/${(result.rows[0] as { id: string }).id}/stream`;
  }

  async deleteFile(relativePath: string): Promise<void> {
    const fullPath = this.safeLocalPath(relativePath);
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  }

  async streamRecording(recordingId: string, tenantId: string): Promise<{
    stream: fs.ReadStream;
    mimeType: string;
    sizeBytes: number;
  }> {
    const result = await this.database.tenantQuery(tenantId,
      `SELECT file_path, mime_type, size_bytes, tenant_id FROM call_recordings WHERE tenant_id=$1 AND id=$2`,
      [tenantId, recordingId],
    );
    const row = result.rows[0] as { file_path: string; mime_type: string; size_bytes: number; tenant_id: string } | undefined;
    if (!row || row.tenant_id !== tenantId) {
      throw new NotFoundException('Recording not found');
    }
    const fullPath = this.safeLocalPath(row.file_path);
    if (!fs.existsSync(fullPath) || !this.isWithinStorage(fs.realpathSync(fullPath)) || !fs.lstatSync(fullPath).isFile()) {
      throw new NotFoundException('Recording file missing');
    }
    return {
      stream: fs.createReadStream(fullPath),
      mimeType: row.mime_type,
      sizeBytes: Number(row.size_bytes),
    };
  }

  private safeLocalPath(relativePath: string): string {
    const root = path.resolve(this.storageRoot);
    const resolved = path.resolve(root, relativePath);
    const relative = path.relative(root, resolved);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new NotFoundException('Recording file missing');
    return resolved;
  }
}
