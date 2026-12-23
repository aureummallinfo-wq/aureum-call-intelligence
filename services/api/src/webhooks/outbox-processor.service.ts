import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { RecordingsService } from '../recordings/recordings.service';
import { WebhooksService } from './webhooks.service';

@Injectable()
export class OutboxProcessorService {
  private readonly logger = new Logger(OutboxProcessorService.name);
  private processing = false;
  constructor(
    private readonly database: DatabaseService,
    private readonly recordings: RecordingsService,
    private readonly webhooks: WebhooksService,
  ) {}

  async processOutbox(): Promise<number> {
    if (this.processing) return 0;
    this.processing = true;
    let processed = 0;
    try {
      const baseUrl = process.env.API_BASE_URL || 'http://localhost:3000';
      for (const tenantId of await this.database.workerTenantIds()) {
        processed += await this.database.inTenantTransaction(tenantId, async client => {
          const pending = await client.query(
            `SELECT id,event_type,payload FROM integration_outbox
             WHERE tenant_id=$1 AND status IN ('pending','retry_scheduled') AND next_attempt_at<=now()
             ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED`, [tenantId]);
          let count = 0;
          for (const row of pending.rows) {
            await client.query('SAVEPOINT delivery');
            try {
              const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
              if (row.event_type === 'call.accepted' && payload.hasRecording) {
                // URLs are authenticated, tenant-scoped streams; no credential in payload.
                const recording = await client.query('SELECT id FROM call_recordings WHERE tenant_id=$1 AND call_event_id=$2',
                  [tenantId,payload.callId]);
                payload.recordingUrl = recording.rows[0] ? baseUrl + '/v1/recordings/' + recording.rows[0].id + '/stream' : null;
              }
              await this.webhooks.enqueueDelivery(tenantId, { eventType: row.event_type, data: payload }, client);
              await client.query(
                `UPDATE integration_outbox SET status='delivered',delivered_at=now()
                 WHERE tenant_id=$1 AND id=$2`, [tenantId,row.id]);
              count++;
            } catch (err) {
              await client.query('ROLLBACK TO SAVEPOINT delivery');
              await client.query(
                `UPDATE integration_outbox SET attempt_count=attempt_count+1,
                  status=CASE WHEN attempt_count>=7 THEN 'dead_letter' ELSE 'retry_scheduled' END,
                  last_error_code='ENQUEUE_FAILED',next_attempt_at=now()+interval '1 minute'
                  WHERE tenant_id=$1 AND id=$2`, [tenantId,row.id]);
              this.logger.warn('Failed to enqueue outbox entry '+row.id);
            }
            await client.query('RELEASE SAVEPOINT delivery');
          }
          return count;
        });
      }
      return processed;
    } finally { this.processing = false; }
  }
}
