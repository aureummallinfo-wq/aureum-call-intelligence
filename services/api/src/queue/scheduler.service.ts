import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';
import { OutboxProcessorService } from '../webhooks/outbox-processor.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { RecordingsService } from '../recordings/recordings.service';

@Injectable()
export class SchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SchedulerService.name);
  private outboxTimer?: ReturnType<typeof setInterval>;
  private deliveryTimer?: ReturnType<typeof setInterval>;
  private cleanupTimer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly outbox: OutboxProcessorService,
    private readonly webhooks: WebhooksService,
    private readonly database: DatabaseService,
    private readonly recordings: RecordingsService,
  ) {}

  onModuleInit() {
    this.outboxTimer = setInterval(() => this.runOutbox(), 10_000);
    this.deliveryTimer = setInterval(() => this.runDelivery(), 5_000);
    this.cleanupTimer = setInterval(() => this.runRecordingCleanup(), 3600_000);
    this.logger.log('Outbox (10s), delivery (5s), opt-in recording cleanup (1h) scheduled');
  }

  onModuleDestroy() {
    if (this.outboxTimer) clearInterval(this.outboxTimer);
    if (this.deliveryTimer) clearInterval(this.deliveryTimer);
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }

  private async runOutbox() {
    try {
      const count = await this.outbox.processOutbox();
      if (count > 0) this.logger.log(`Processed ${count} outbox entries`);
    } catch (err: any) {
      this.logger.error(`Outbox error: ${err.message}`);
    }
  }

  private async runDelivery() {
    try {
      await this.webhooks.processDeliveries();
    } catch (err: any) {
      this.logger.error(`Delivery error: ${err.message}`);
    }
  }

  private async runRecordingCleanup() {
    // Retention is destructive and must be deliberately enabled after the
    // recording, transcript, backup and legal-hold policies are approved.
    if (process.env.RECORDING_RETENTION_ENABLED !== 'true') return;
    const configured = process.env.RECORDING_RETENTION_DAYS ?? '';
    const retentionDays = Number(configured);
    if (!/^\d+$/.test(configured) || !Number.isSafeInteger(retentionDays) || retentionDays < 1 || retentionDays > 36500) {
      this.logger.warn('Recording cleanup disabled: invalid retention duration');
      return;
    }
    try {
      for (const tenantId of await this.database.workerTenantIds()) {
      const deleted = await this.database.inTenantTransaction(tenantId, async client => {
      const result = await client.query(
        `DELETE FROM call_recordings
          WHERE tenant_id=$1 AND created_at < now() - make_interval(days => $2)
          RETURNING id, file_path`,
        [tenantId, retentionDays],
      );
      if (result.rowCount) {
        await client.query(
          `UPDATE call_events SET has_recording = FALSE
            WHERE tenant_id=$1 AND id IN (
              SELECT ce.id FROM call_events ce
              LEFT JOIN call_recordings cr ON cr.call_event_id = ce.id AND cr.tenant_id=ce.tenant_id
              WHERE ce.tenant_id=$1 AND ce.has_recording = TRUE AND cr.id IS NULL
            )`,
          [tenantId],
        );
      }
      return result.rows as Array<{ id: string; file_path: string }>;
      });
      for (const row of deleted) {
        await this.recordings.deleteFile(row.file_path).catch(() => this.logger.warn('Unable to remove expired recording file'));
      }
      if (deleted.length > 0) {
        this.logger.log(`Recording cleanup: removed ${deleted.length} recordings older than ${retentionDays} days`);
      }
      }
    } catch (err: any) {
      this.logger.error(`Recording cleanup error: ${err.message}`);
    }
  }
}
