import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DatabaseModule } from '../database/database.module';
import { DatabaseService } from '../database/database.service';
import { CartesiaProvider } from '../transcription/cartesia.provider';
import { TranscriptionService } from '../transcription/transcription.service';
import { startWorker, workerEnabled } from '../transcription/transcription-worker';

// Deliberately exclude HTTP controllers, JWT/auth, mobile ingest, and recording
// storage writers from the read-only worker process and its environment.
@Module({ imports: [DatabaseModule], providers: [CartesiaProvider, TranscriptionService] })
class TranscriptionWorkerModule {}

async function main(): Promise<void> {
  if (!workerEnabled()) {
    console.log('[transcription-worker] Disabled; no DB, Redis or provider connection opened');
    return;
  }
  const app = await NestFactory.createApplicationContext(TranscriptionWorkerModule, { logger: false, abortOnError: false });
  try {
    const closeWorker = await startWorker(app.get(DatabaseService), app.get(TranscriptionService), app.get(CartesiaProvider));
    console.log('[transcription-worker] Reconciliation started; concurrency 1');
    let closing = false;
    const shutdown = async () => {
      if (closing) return;
      closing = true;
      try { await closeWorker(); } finally { await app.close(); }
    };
    process.once('SIGTERM', () => void shutdown().catch(() => { process.exitCode = 1; }));
    process.once('SIGINT', () => void shutdown().catch(() => { process.exitCode = 1; }));
  } catch (error) {
    await app.close().catch(() => undefined);
    throw error;
  }
}

main().catch(() => {
  // Provider responses, SQL errors and credentials never enter console logs.
  console.error('[transcription-worker] Startup failed');
  process.exitCode = 1;
});
