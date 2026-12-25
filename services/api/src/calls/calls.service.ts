import {
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { PoolClient } from 'pg';

import { DatabaseService } from '../database/database.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { RecordingsService } from '../recordings/recordings.service';
import { PhoneProtectionService } from '../security/phone-protection.service';
import { CALL_ACCESS_SCOPE } from '../security/call-access-scope';
import { TranscriptionService } from '../transcription/transcription.service';
import type { AccessTokenPayload } from '../auth/jwt.service';
import {
  CallEventDto,
  RemoteNumberState,
} from './dto/batch-call-ingestion.dto';

interface IngestionContext {
  tenantId: string;
  deviceId: string;
  deviceToken: string;
  batchKey: string;
  correlationId: string;
  events: CallEventDto[];
  recordings?: Map<string, Buffer>;
}

export interface CallIngestionAck {
  eventId: string;
  callId: string;
  status: 'accepted' | 'duplicate';
  /** True only when this request supplied audio and storage verified/persisted it. */
  recordingStored: boolean;
}

export interface IngestionResponse {
  correlationId: string;
  received: number;
  acknowledgements: CallIngestionAck[];
}

@Injectable()
export class CallsService {
  private readonly logger = new Logger(CallsService.name);
  constructor(
    private readonly database: DatabaseService,
    private readonly phones: PhoneProtectionService,
    private readonly recordingsService: RecordingsService,
    private readonly realtime: RealtimeGateway,
    private readonly notifications: NotificationsService,
    private readonly transcriptions: TranscriptionService,
  ) {}

  async findCalls(user: AccessTokenPayload, page = 1, limit = 50) {
    const tenantId = user.tenantId;
    const safePage = Number.isSafeInteger(page) ? Math.min(Math.max(page, 1), 1000000) : 1;
    const safeLimit = Number.isSafeInteger(limit) ? Math.min(Math.max(limit, 1), 100) : 50;
    const offset = (safePage - 1) * safeLimit;
    const params = [tenantId, user.sub, user.membershipId, user.role];
    const countResult = await this.database.tenantQuery(tenantId,
      `SELECT count(*)::int AS total FROM call_events ce WHERE ce.tenant_id = $1 AND ${CALL_ACCESS_SCOPE}`,
      params,
    );
    const total = countResult.rows[0]?.total ?? 0;
    const result = await this.database.tenantQuery(tenantId,
      `SELECT id, device_id AS "deviceId", client_event_id AS "clientEventId",
              occurred_at AS "occurredAt", ended_at AS "endedAt",
              duration_seconds AS "durationSeconds", direction, result,
              remote_number_last4 AS "remoteNumberLast4",
              has_recording AS "hasRecording", created_at AS "createdAt"
         FROM call_events ce
        WHERE ce.tenant_id = $1 AND ${CALL_ACCESS_SCOPE}
        ORDER BY occurred_at DESC
        LIMIT $5 OFFSET $6`,
      [...params, safeLimit, offset],
    );
    return { data: result.rows, total, page: safePage, limit: safeLimit };
  }

  async exportCalls(user: AccessTokenPayload, from?: string, to?: string) {
    const tenantId = user.tenantId;
    const conditions = ['ce.tenant_id = $1', CALL_ACCESS_SCOPE];
    const params: any[] = [tenantId, user.sub, user.membershipId, user.role];
    let idx = 5;
    if (from) { conditions.push(`occurred_at >= $${idx++}::timestamptz`); params.push(from); }
    if (to) { conditions.push(`occurred_at <= $${idx++}::timestamptz`); params.push(to); }
    const result = await this.database.tenantQuery(tenantId,
      `SELECT id, device_id AS "deviceId", occurred_at AS "occurredAt",
              duration_seconds AS "durationSeconds", direction, result,
              remote_number_last4 AS "remoteNumberLast4", has_recording AS "hasRecording"
         FROM call_events ce WHERE ${conditions.join(' AND ')}
         ORDER BY occurred_at DESC LIMIT 10000`,
      params,
    );
    return result.rows;
  }

  async findByClientEvent(user: AccessTokenPayload, eventId: string) {
    const result = await this.database.tenantQuery(user.tenantId,
      `SELECT ce.id FROM call_events ce WHERE ce.tenant_id=$1 AND ${CALL_ACCESS_SCOPE}
       AND ce.client_event_id=$5`,
      [user.tenantId, user.sub, user.membershipId, user.role, eventId]);
    return result.rows[0] ?? null;
  }

  async findById(user: AccessTokenPayload, callId: string) {
    const tenantId = user.tenantId;
    const result = await this.database.tenantQuery(tenantId,
      `SELECT ce.id, ce.device_id AS "deviceId", ce.client_event_id AS "clientEventId",
              ce.occurred_at AS "occurredAt", ce.ended_at AS "endedAt",
              ce.duration_seconds AS "durationSeconds", ce.direction, ce.result,
              ce.remote_number_last4 AS "remoteNumberLast4",
              ce.has_recording AS "hasRecording", ce.correlation_id AS "correlationId",
              cr.id AS "recordingId"
         FROM call_events ce
         LEFT JOIN call_recordings cr ON cr.call_event_id = ce.id AND cr.tenant_id = ce.tenant_id
        WHERE ce.tenant_id = $1 AND ${CALL_ACCESS_SCOPE} AND ce.id = $5`,
      [tenantId, user.sub, user.membershipId, user.role, callId],
    );
    return result.rows[0] ?? null;
  }

  async authorizeDevice(tenantId: string, deviceId: string, deviceToken: string, correlationId: string) {
    return this.database.inTenantTransaction(tenantId, client =>
      this.assertDevice(client, { tenantId, deviceId, deviceToken, correlationId, batchKey: '', events: [] }));
  }

  async ingestBatch(context: IngestionContext): Promise<IngestionResponse> {
    const acknowledgements = await this.database.inTenantTransaction(
      context.tenantId,
      async (client) => {
        await this.assertDevice(client, context);
        const results: CallIngestionAck[] = [];
        for (const event of context.events) {
          results.push(await this.ingestEvent(client, context, event));
        }
        await client.query(
          `update devices
             set last_seen_at = now(), updated_at = now()
           where tenant_id = $1 and id = $2`,
          [context.tenantId, context.deviceId],
        );
        return results;
      },
    );

    // Both newly accepted and verified duplicate events may supply audio.
    // A duplicate upload can repair a recording that failed after the event
    // transaction committed. RecordingsService never overwrites existing audio.
    if (context.recordings && context.recordings.size > 0) {
      for (const ack of acknowledgements) {
        const recordingBuffer = context.recordings.get(`recording_${ack.eventId}`);
        if (!recordingBuffer) continue;
        await this.recordingsService.storeRecording(
          context.tenantId,
          ack.callId,
          recordingBuffer,
          'audio/mp4',
        );
        await this.database.tenantQuery(context.tenantId,
          `UPDATE call_events SET has_recording = TRUE WHERE id = $1 AND tenant_id = $2`,
          [ack.callId, context.tenantId],
        );
        // Transcription is optional; durable reconciliation handles transient
        // enqueue errors. The call/recording itself remains successful.
        if (process.env.TRANSCRIPTION_ENABLED === 'true') {
          await this.transcriptions.enqueueAutomatic(context.tenantId, ack.callId).catch(() => {
            this.logger.warn('Transcription enqueue deferred for reconciliation');
          });
        }
        // Update outbox entry so webhook includes recordingUrl
        await this.database.tenantQuery(context.tenantId,
          `UPDATE integration_outbox
           SET payload = jsonb_set(payload::jsonb, '{hasRecording}', 'true')
           WHERE tenant_id = $1 AND aggregate_id = $2 AND event_type = 'call.accepted'`,
          [context.tenantId, ack.callId],
        );
        ack.recordingStored = true;
      }
    }

    const accepted = acknowledgements.filter(a => a.status === 'accepted');
    if (accepted.length > 0) {
      this.realtime.emitCallIngested(context.tenantId, {
        count: accepted.length,
        correlationId: context.correlationId,
      });
      this.notifications.notifyNewCall(context.tenantId, {
        direction: context.events[0].direction,
        remoteNumberLast4: context.events[0].remoteNumberE164?.slice(-4) ?? '****',
        result: context.events[0].result,
      }).catch(() => {});
    }

    return {
      correlationId: context.correlationId,
      received: context.events.length,
      acknowledgements,
    };
  }

  private async assertDevice(
    client: PoolClient,
    context: IngestionContext,
  ): Promise<void> {
    const result = await client.query<{ id: string }>(
      `select id
         from devices
        where tenant_id = $1
          and id = $2
          and status in ('healthy', 'warning')
          and credential_hash = digest($3, 'sha256')`,
      [context.tenantId, context.deviceId, context.deviceToken],
    );
    if (result.rowCount !== 1) {
      throw new UnauthorizedException({
        code: 'DEVICE_NOT_AUTHORIZED',
        message: 'The device is not enrolled or its credential was revoked.',
        correlationId: context.correlationId,
      });
    }
  }

  private async ingestEvent(
    client: PoolClient,
    context: IngestionContext,
    event: CallEventDto,
  ): Promise<CallIngestionAck> {
    const phone = event.remoteNumberState === RemoteNumberState.Present
      ? this.phones.protect(context.tenantId, event.remoteNumberE164!)
      : null;
    const fingerprint = eventFingerprint(event);
    const callId = randomUUID();
    const inserted = await client.query<{ id: string }>(
      `insert into call_events (
         id, tenant_id, device_id, client_event_id, source_call_id,
         occurred_at, ended_at, duration_seconds, direction, result,
         remote_number_state, remote_number_ciphertext, remote_number_hash, remote_number_last4,
         phone_account_ref, sim_evidence, event_fingerprint, correlation_id
       ) values (
         $1, $2, $3, $4, $5,
         $6, $7, $8, $9, $10,
         $11, $12, $13, $14, $15, $16::jsonb, $17, $18
       )
       on conflict (tenant_id, client_event_id) do nothing
       returning id`,
      [
        callId,
        context.tenantId,
        context.deviceId,
        event.eventId,
        event.sourceCallId,
        event.occurredAt,
        event.endedAt ?? null,
        event.durationSeconds,
        event.direction,
        event.result,
        event.remoteNumberState,
        phone?.ciphertext ?? null,
        phone?.matchingHash ?? null,
        phone?.lastFour ?? null,
        event.phoneAccountRef ?? null,
        JSON.stringify(event.simEvidence ?? {}),
        fingerprint,
        context.correlationId,
      ],
    );

    if (inserted.rowCount === 0) {
      const existing = await client.query<{
        id: string;
        device_id: string;
        event_fingerprint: Buffer;
      }>(
        `select id, device_id, event_fingerprint from call_events
          where tenant_id = $1 and client_event_id = $2`,
        [context.tenantId, event.eventId],
      );
      const original = existing.rows[0];
      const sameFingerprint = original.event_fingerprint.length === fingerprint.length &&
        timingSafeEqual(original.event_fingerprint, fingerprint);
      if (original.device_id !== context.deviceId || !sameFingerprint) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'The event ID was already used for different call data.',
          correlationId: context.correlationId,
        });
      }
      return {
        eventId: event.eventId,
        callId: original.id,
        status: 'duplicate',
        recordingStored: false,
      };
    }

    await client.query(
      `insert into ingestion_dedup (
         tenant_id, event_id, batch_key, call_event_id
       ) values ($1, $2, $3, $4)
       on conflict (tenant_id, event_id) do nothing`,
      [context.tenantId, event.eventId, context.batchKey, callId],
    );
    await client.query(
      `insert into integration_outbox (
         tenant_id, event_type, aggregate_id, payload
       ) values ($1, 'call.accepted', $2, $3::jsonb)
       on conflict (tenant_id, event_type, aggregate_id) do nothing`,
      [
        context.tenantId,
        callId,
        JSON.stringify({
          callId,
          eventId: event.eventId,
          deviceId: context.deviceId,
          correlationId: context.correlationId,
          direction: event.direction,
          result: event.result,
          remoteNumberLast4: phone?.lastFour ?? null,
          occurredAt: event.occurredAt,
          endedAt: event.endedAt ?? null,
          durationSeconds: event.durationSeconds,
          // The device declaration is not proof of stored audio. Set this
          // only when the matching recording has actually been persisted.
          hasRecording: false,
          recordingUrl: null,
        }),
      ],
    );

    return { eventId: event.eventId, callId, status: 'accepted', recordingStored: false };
  }
}


function eventFingerprint(event: CallEventDto): Buffer {
  return createHash('sha256')
    .update(JSON.stringify({
      sourceCallId: event.sourceCallId,
      occurredAt: event.occurredAt,
      endedAt: event.endedAt ?? null,
      durationSeconds: event.durationSeconds,
      direction: event.direction,
      result: event.result,
      remoteNumberState: event.remoteNumberState,
      remoteNumberE164: event.remoteNumberE164 ?? null,
      phoneAccountRef: event.phoneAccountRef ?? null,
      simEvidence: stableObject(event.simEvidence ?? {}),
    }))
    .digest();
}

function stableObject(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableObject);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, stableObject(child)]),
    );
  }
  return value;
}
