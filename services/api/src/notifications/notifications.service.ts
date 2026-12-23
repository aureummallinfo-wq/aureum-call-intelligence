import { Injectable, Logger } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';

interface PushPayload {
  title: string;
  body: string;
  data?: Record<string, string>;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly fcmServerKey = process.env.FCM_SERVER_KEY || '';

  constructor(private readonly database: DatabaseService) {}

  async registerToken(tenantId: string, userId: string, deviceId: string, fcmToken: string) {
    await this.database.tenantQuery(tenantId,
      `INSERT INTO push_tokens (tenant_id, user_id, device_id, fcm_token, updated_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (tenant_id, device_id) DO UPDATE SET
         fcm_token = EXCLUDED.fcm_token,
         user_id = EXCLUDED.user_id,
         updated_at = now()`,
      [tenantId, userId, deviceId, fcmToken],
    );
  }

  async unregisterToken(tenantId: string, userId: string, deviceId: string) {
    await this.database.tenantQuery(tenantId,
      `DELETE FROM push_tokens WHERE tenant_id = $1 AND device_id = $2 AND user_id=$3`,
      [tenantId, deviceId, userId],
    );
  }

  async sendToUser(tenantId: string, userId: string, payload: PushPayload) {
    const result = await this.database.tenantQuery(tenantId,
      `SELECT fcm_token FROM push_tokens WHERE tenant_id = $1 AND user_id = $2`,
      [tenantId, userId],
    );
    const tokens = result.rows.map((r: any) => r.fcm_token as string);
    if (tokens.length === 0) return;
    await this.sendToTokens(tenantId, tokens, payload);
  }

  async sendToTenant(tenantId: string, payload: PushPayload) {
    const result = await this.database.tenantQuery(tenantId,
      `SELECT fcm_token FROM push_tokens WHERE tenant_id = $1`,
      [tenantId],
    );
    const tokens = result.rows.map((r: any) => r.fcm_token as string);
    if (tokens.length === 0) return;
    await this.sendToTokens(tenantId, tokens, payload);
  }

  async notifyNewCall(tenantId: string, callData: { direction: string; remoteNumberLast4: string; result: string }) {
    const title = callData.direction === 'incoming' ? 'Incoming call' : 'Outgoing call';
    const body = `${callData.result} — ...${callData.remoteNumberLast4}`;
    await this.sendToTenant(tenantId, {
      title,
      body,
      data: { type: 'call.new', direction: callData.direction, last4: callData.remoteNumberLast4 },
    });
  }

  private async sendToTokens(tenantId: string, tokens: string[], payload: PushPayload) {
    if (!this.fcmServerKey) {
      this.logger.warn('FCM_SERVER_KEY not set, skipping push notification');
      return;
    }

    // Use FCM HTTP v1 API via legacy endpoint for simplicity
    // Production should use google-auth-library + v1 API
    for (const token of tokens) {
      try {
        const response = await fetch('https://fcm.googleapis.com/fcm/send', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `key=${this.fcmServerKey}`,
          },
          body: JSON.stringify({
            to: token,
            notification: { title: payload.title, body: payload.body },
            data: payload.data ?? {},
            priority: 'high',
          }),
          signal: AbortSignal.timeout(10_000),
        });

        if (!response.ok) {
          const text = await response.text();
          this.logger.warn(`FCM send failed for token ${token.slice(0, 8)}…: ${response.status} ${text}`);
          if (response.status === 404 || response.status === 410) {
            await this.database.tenantQuery(tenantId, `DELETE FROM push_tokens WHERE tenant_id = $1 AND fcm_token = $2`, [tenantId, token]);
          }
        }
      } catch (err: any) {
        this.logger.error(`FCM send error: ${err.message}`);
      }
    }
  }
}
