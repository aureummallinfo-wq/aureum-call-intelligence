import { randomUUID } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import { DatabaseService } from '../database/database.service';
import { verifyRuntimeRole } from '../database/runtime-role';
import { AudioPayload, CartesiaProvider, TranscriptionFailure } from './cartesia.provider';
import { TranscriptionService } from './transcription.service';
import { readVerifiedAudio } from './verified-audio';

const queueName = 'aureum-transcription-reconcile';
const schedulerId = 'transcription-reconciliation-v1';
type Claim = NonNullable<Awaited<ReturnType<TranscriptionService['claim']>>>;
type Core = Pick<TranscriptionService, 'claim' | 'reconcile' | 'authorizeDispatch' | 'finish' | 'fail'>;

export function workerEnabled(): boolean {
  return process.env.TRANSCRIPTION_ENABLED === 'true' && process.env.TRANSCRIPTION_WORKER_ENABLED === 'true';
}

// SQL is authoritative, not job payloads or the Redis scheduler. The Redis
// repeat job carries no customer identifiers, credentials, audio or transcript.
export class TranscriptionWorkerProcessor {
  private cursor = 0;
  private readonly workerId = randomUUID();
  constructor(
    private readonly database: Pick<DatabaseService, 'workerTenantIds'>,
    private readonly transcription: Core,
    private readonly provider: Pick<CartesiaProvider, 'transcribe'>,
    private readonly readAudio: typeof readVerifiedAudio = readVerifiedAudio,
  ) {}

  async tick(): Promise<void> {
    if (!workerEnabled()) return;
    const tenantIds = (await this.database.workerTenantIds()).sort();
    if (!tenantIds.length) return;
    const start = this.cursor % tenantIds.length;
    // Reconcile and attempt each scope; one claimed job per tick and round-robin
    // selection ensures a large tenant cannot monopolize the worker.
    for (let i = 0; i < tenantIds.length; i++) {
      if (!workerEnabled()) return;
      const idx = (start + i) % tenantIds.length;
      const tenantId = tenantIds[idx];
      let claim: Claim | null;
      try {
        await this.transcription.reconcile(tenantId);
        claim = await this.transcription.claim(tenantId, this.workerId);
      } catch {
        console.warn('[transcription-worker] Reconciliation unavailable for a tenant');
        continue;
      }
      if (claim) {
        this.cursor = (idx + 1) % tenantIds.length;
        await this.process(claim);
        return;
      }
    }
    this.cursor = (start + 1) % tenantIds.length;
  }

  private async process(job: Claim): Promise<void> {
    const fail = async (failure: TranscriptionFailure) => {
      await this.transcription.fail(job.tenantId, job.id, job.workerId, { reason: failure.reason, kind: failure.kind });
    };
    let audio: AudioPayload;
    try {
      audio = await this.readAudio(job);
    } catch (err) {
      await fail(err instanceof TranscriptionFailure ? err : new TranscriptionFailure('invalid_recording', 'permanent'));
      return;
    }
    try {
      if (!workerEnabled()) {
        await fail(new TranscriptionFailure('feature_disabled', 'permanent'));
        return;
      }
      // Atomically check claim/authorization, the actual recording duration and
      // quota before the provider receives any audio. A rejected dispatch is not
      // a provider failure and must not issue a network request.
      let authorization: Awaited<ReturnType<Core['authorizeDispatch']>>;
      try {
        authorization = await this.transcription.authorizeDispatch(job.tenantId, job.id, job.workerId, audio.actualSeconds);
      } catch {
        await fail(new TranscriptionFailure('dispatch_uncertain', 'unknown'));
        return;
      }
      if (!authorization) return;
      try {
        const result = await this.provider.transcribe(authorization.apiKey, audio, job.language, job.model);
        await this.transcription.finish(job.tenantId, job.id, job.workerId, result);
      } catch (err) {
        // An unknown exception includes a DB write failure after a successful
        // upload; the result may already have been billed. Never retry it blindly.
        await fail(err instanceof TranscriptionFailure ? err : new TranscriptionFailure('dispatch_uncertain', 'unknown'));
      }
    } finally {
      audio.file.fill(0);
    }
  }
}

function redisConnection(url: string | undefined) {
  if (!url) throw new Error('REDIS_URL must be configured');
  try {
    const parsed = new URL(url);
    if (!['redis:', 'rediss:'].includes(parsed.protocol) || !parsed.hostname || parsed.search || parsed.hash ||
        !/^(?:\/\d{1,2}|\/)?$/.test(parsed.pathname)) throw new Error('Invalid URL');
    const db = Number(parsed.pathname.slice(1) || 0);
    const port = Number(parsed.port || 6379);
    if (!Number.isSafeInteger(db) || db < 0 || db > 15 || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid URL');
    const tls = parsed.protocol === 'rediss:' ? { rejectUnauthorized: true } : undefined;
    return { host: parsed.hostname.replace(/^\[|\]$/g, ''), port, db,
      username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
      password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
      tls, connectTimeout: 10_000 };
  } catch {
    throw new Error('Invalid REDIS_URL configuration');
  }
}

export async function startWorker(database: DatabaseService, core: TranscriptionService, provider: CartesiaProvider): Promise<() => Promise<void>> {
  if (!workerEnabled()) throw new Error('Transcription worker disabled');
  const client = await database.getClient();
  try {
    await verifyRuntimeRole(client);
  } finally {
    client.release();
  }
  const connection = redisConnection(process.env.REDIS_URL);
  const queue = new Queue(queueName, { connection: { ...connection, maxRetriesPerRequest: 1 } });
  queue.on('error', () => console.error('[transcription-worker] Queue unavailable'));
  let worker: Worker | undefined;
  try {
    // Global cap remains effective if a second worker is accidentally launched.
    await queue.setGlobalConcurrency(1);
    await queue.upsertJobScheduler(schedulerId, { every: 10_000 }, {
      name: 'reconcile', data: {}, opts: { attempts: 1, removeOnComplete: { count: 2 }, removeOnFail: { count: 5 } },
    });
    const processor = new TranscriptionWorkerProcessor(database, core, provider);
    worker = new Worker(queueName, async () => {
      try { await processor.tick(); } catch { throw new Error('reconciliation_failed'); }
    }, {
      connection: { ...connection, maxRetriesPerRequest: null }, concurrency: 1, autorun: false,
    });
    worker.on('error', () => console.error('[transcription-worker] Worker unavailable'));
    worker.on('failed', () => console.error('[transcription-worker] Processing tick failed; durable DB state retained'));
    // Do not let a PostgreSQL or provider error become BullMQ job return data/logs.
    const running = worker;
    void worker.run().catch(() => {
      console.error('[transcription-worker] Worker stopped unexpectedly');
      process.exitCode = 1;
      void running.close().then(() => queue.close()).catch(() => undefined).finally(() => process.exit(1));
    });
    return async () => {
      try { await running.close(); } finally { await queue.close(); }
    };
  } catch {
    if (worker) await worker.close().catch(() => undefined);
    await queue.close().catch(() => undefined);
    throw new Error('Unable to start transcription worker');
  }
}
