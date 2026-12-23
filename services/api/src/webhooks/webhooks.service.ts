import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHmac, randomUUID, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';

interface WebhookPayload {
  eventType: string;
  data: Record<string, unknown>;
}

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);
  private processing = false;
  constructor(private readonly database: DatabaseService) {}

  async createEndpoint(tenantId: string, url: string, events: string[], description?: string) {
    publicHttpsUrl(url);
    const secret = randomBytes(32).toString('hex');
    return this.database.inTenantTransaction(tenantId, async (client) => {
      const integrationId = randomUUID();
      await client.query(
        `INSERT INTO integrations (id, tenant_id, type, name) VALUES ($1,$2,'generic_webhook',$3)`,
        [integrationId, tenantId, 'webhook-' + integrationId],
      );
      const result = await client.query(
        `INSERT INTO webhook_endpoints (tenant_id, integration_id, url, event_types, secret_hash, description, status)
         VALUES ($1,$2,$3,$4,$5,$6,'active') RETURNING id`,
        [tenantId, integrationId, url, events, Buffer.from(secret, 'hex'), description ?? null],
      );
      return { endpointId: result.rows[0].id, secret };
    });
  }

  async listEndpoints(tenantId: string) {
    return this.database.tenantQuery(tenantId,
      `SELECT id, url, event_types AS events, status, description, created_at, updated_at
         FROM webhook_endpoints WHERE tenant_id=$1 AND status <> 'removed' ORDER BY created_at`, [tenantId])
      .then(result => result.rows);
  }

  async deleteEndpoint(tenantId: string, endpointId: string) {
    return this.database.inTenantTransaction(tenantId, async client => {
      // Preserve delivery history; stop future sends atomically.
      const result = await client.query(
        `UPDATE webhook_endpoints SET status='removed', updated_at=now()
           WHERE tenant_id=$1 AND id=$2 AND status <> 'removed' RETURNING integration_id`, [tenantId, endpointId]);
      if (!result.rowCount) throw new NotFoundException({ code: 'ENDPOINT_NOT_FOUND' });
      await client.query(`UPDATE integrations SET status='removed',updated_at=now() WHERE tenant_id=$1 AND id=$2`,
        [tenantId, result.rows[0].integration_id]);
      return { deleted: true };
    });
  }

  async listDeliveries(tenantId: string, endpointId: string, limit: number, offset: number) {
    return this.database.inTenantTransaction(tenantId, async client => {
      const endpoint = await client.query('SELECT id FROM webhook_endpoints WHERE tenant_id=$1 AND id=$2 AND status <> $3',
        [tenantId, endpointId, 'removed']);
      if (!endpoint.rowCount) throw new NotFoundException({ code: 'ENDPOINT_NOT_FOUND' });
      const count = await client.query(
        'SELECT count(*)::int AS total FROM webhook_deliveries WHERE tenant_id=$1 AND endpoint_id=$2', [tenantId, endpointId]);
      const data = await client.query(
        `SELECT id,event_type,status,attempt_count AS attempt,last_response_code AS response_status,
                created_at,delivered_at,next_attempt_at AS next_retry_at FROM webhook_deliveries
         WHERE tenant_id=$1 AND endpoint_id=$2 ORDER BY created_at DESC LIMIT $3 OFFSET $4`,
        [tenantId, endpointId, limit, offset]);
      return { total: count.rows[0].total, deliveries: data.rows };
    });
  }

  async retryDelivery(tenantId: string, endpointId: string, deliveryId: string) {
    const result = await this.database.tenantQuery(tenantId,
      `UPDATE webhook_deliveries SET status='pending',attempt_count=0,next_attempt_at=now()
       WHERE tenant_id=$1 AND endpoint_id=$2 AND id=$3 AND status IN ('failed','dead_letter')
       AND EXISTS (SELECT 1 FROM webhook_endpoints WHERE tenant_id=$1 AND id=$2 AND status='active') RETURNING id`,
      [tenantId, endpointId, deliveryId]);
    if (!result.rowCount) throw new NotFoundException({ code: 'DELIVERY_NOT_FOUND_OR_NOT_FAILED' });
    return { retried: true };
  }

  async enqueueDelivery(tenantId: string, payload: WebhookPayload, client?: PoolClient): Promise<void> {
    if (!client) return this.database.inTenantTransaction(tenantId, tx => this.enqueueDelivery(tenantId, payload, tx));
    const endpoints = await client.query<{ id: string; secret_hash: Buffer }>(
      `SELECT id,secret_hash FROM webhook_endpoints
       WHERE tenant_id=$1 AND status='active' AND event_types @> ARRAY[$2]::text[]`, [tenantId, payload.eventType]);
    const eventId = randomUUID();
    for (const ep of endpoints.rows) {
      const id = randomUUID();
      const body = JSON.stringify({ id, type: payload.eventType, data: payload.data, timestamp: new Date().toISOString() });
      const signature = createHmac('sha256', ep.secret_hash).update(body).digest('hex');
      await client.query(
        `INSERT INTO webhook_deliveries (id,tenant_id,endpoint_id,event_type,event_id,payload,hmac_signature,status)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,'pending')`,
        [id, tenantId, ep.id, payload.eventType, eventId, JSON.stringify(body), signature]);
    }
  }

  async processDeliveries() {
    if (this.processing) return;
    this.processing = true;
    try {
      for (const tenantId of await this.database.workerTenantIds()) {
        // Short transactions claim one delivery at a time; no network I/O while holding a row lock.
        for (let i = 0; i < 10; i++) {
          const delivery = await this.database.inTenantTransaction(tenantId, async client => {
            const rows = await client.query(
              `SELECT wd.id,wd.event_type,wd.payload,wd.attempt_count,wd.hmac_signature,we.url
               FROM webhook_deliveries wd JOIN webhook_endpoints we ON we.id=wd.endpoint_id AND we.tenant_id=wd.tenant_id
               WHERE wd.tenant_id=$1 AND we.status='active' AND wd.status IN ('pending','failed','delivering')
                 AND wd.next_attempt_at <= now() ORDER BY wd.created_at LIMIT 1 FOR UPDATE OF wd SKIP LOCKED`, [tenantId]);
            const d = rows.rows[0];
            if (d) await client.query(
              `UPDATE webhook_deliveries SET status='delivering',next_attempt_at=now()+interval '2 minutes'
               WHERE tenant_id=$1 AND id=$2`, [tenantId,d.id]);
            return d;
          });
          if (!delivery) break;
          let status = 0;
          try {
            const body = typeof delivery.payload === 'string' ? delivery.payload : JSON.stringify(delivery.payload);
            status = await sendPublicHttps(delivery.url, {
              'Content-Type': 'application/json',
              'X-Aureum-Signature': 'sha256=' + delivery.hmac_signature,
              'X-Aureum-Event': delivery.event_type,
              'X-Aureum-Delivery': delivery.id,
            }, body);
          } catch (error) {
            this.logger.warn('Webhook delivery failed: ' + delivery.id);
          }
          const attempt = delivery.attempt_count + 1;
          if (status >= 200 && status < 300) {
            await this.database.tenantQuery(tenantId,
              `UPDATE webhook_deliveries SET status='delivered',attempt_count=$3,last_response_code=$4,delivered_at=now()
               WHERE tenant_id=$1 AND id=$2`,[tenantId,delivery.id,attempt,status]);
          } else {
            await this.database.tenantQuery(tenantId,
              `UPDATE webhook_deliveries SET status=$3,attempt_count=$4,last_response_code=$5,
                 next_attempt_at=now()+interval '1 second' * $6 WHERE tenant_id=$1 AND id=$2`,
              [tenantId,delivery.id,attempt>=8?'dead_letter':'failed',attempt,status||null,Math.min(300,Math.pow(2,attempt)*5)]);
          }
        }
      }
    } finally { this.processing = false; }
  }
}

function publicHttpsUrl(raw: string): URL {
  let url: URL;
  try { url = new URL(raw); }
  catch { throw new BadRequestException('A public HTTPS webhook URL is required'); }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') ||
      isIP(url.hostname) || url.hostname.startsWith('[') || !url.hostname.includes('.') ||
      /(^|\.)(localhost|local|internal|lan|home|test|invalid|onion)$/i.test(url.hostname)) {
    throw new BadRequestException('A public HTTPS webhook URL is required');
  }
  return url;
}

// Pin a validated public IPv4 address for the TLS request. Never follow redirects,
// and never permit DNS rebinding or outbound connections to private/link-local ports.
async function sendPublicHttps(raw: string, headers: Record<string,string>, body: string): Promise<number> {
  const url = publicHttpsUrl(raw);
  const addresses = await lookup(url.hostname, { family: 4, all: true });
  if (!addresses.length || addresses.some(({address}) => !publicIpv4(address))) throw new Error('Non-public webhook destination');
  return new Promise((resolve,reject) => {
    const req = request(url, {
      method: 'POST', headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
      agent: false, family: 4,
      lookup: (_host, _opts, callback) => callback(null,addresses[0].address,4),
      timeout: 10_000, signal: AbortSignal.timeout(10_000),
    }, res => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on('timeout', () => req.destroy(new Error('Webhook timeout')));
    req.on('error',reject);
    req.end(body);
  });
}
function publicIpv4(address: string): boolean {
  const [a,b,c] = address.split('.').map(Number);
  return isIP(address) === 4 && a > 0 && a < 224 && a !== 10 && a !== 127 &&
    !(a===100 && b>=64 && b<=127) && !(a===169 && b===254) && !(a===172 && b>=16 && b<=31) &&
    !(a===192 && (b===168 || b===0 || (b===88 && c===99))) &&
    !(a===198 && (b===18 || b===19 || (b===51 && c===100))) && !(a===203 && b===0 && c===113);
}
