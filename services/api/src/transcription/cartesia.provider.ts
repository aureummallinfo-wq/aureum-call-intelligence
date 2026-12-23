import { Injectable } from '@nestjs/common';
import { validCredential } from './credential-crypto';

// Prerecorded batch STT, pinned to Cartesia's documented API version. The
// provider host is not configurable by tenants. Never send credentials to redirects.
const STT_URL = 'https://api.cartesia.ai/stt';
const API_VERSION = '2024-06-10';
export const MAX_RECORDING_BYTES = 50 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const TRANSCRIBE_TIMEOUT = 180_000;

export type FailureKind = 'retryable' | 'permanent' | 'unknown' | 'auth';
export class TranscriptionFailure extends Error {
  constructor(readonly reason: string, readonly kind: FailureKind) {
    super(reason);
    this.name = 'TranscriptionFailure';
  }
}

export interface AudioPayload {
  file: Buffer;
  mimeType: string;
  extension: string;
  actualSeconds: number;
  incomplete: boolean;
}

export interface TranscriptResult {
  text: string;
  words: { word: string; start: number; end: number }[];
  providerRequestId?: string;
  incomplete?: boolean;
}

@Injectable()
export class CartesiaProvider {
  async testConnection(apiKey: string): Promise<void> {
    // Test only non-sensitive generated PCM silence. This makes a minimal real
    // batch STT request and may consume provider credits; no customer audio.
    const file = syntheticWave();
    await this.request(apiKey, { file, mimeType: 'audio/wav', extension: 'wav', actualSeconds: 1, incomplete: false },
      'en', 'ink-whisper', true);
  }

  async transcribe(apiKey: string, audio: AudioPayload, language: string, model: string): Promise<TranscriptResult> {
    if (process.env.TRANSCRIPTION_WORKER_ENABLED !== 'true') {
      throw new TranscriptionFailure('feature_disabled', 'permanent');
    }
    return this.request(apiKey, audio, language, model, false);
  }

  private async request(apiKey: string, audio: AudioPayload, language: string, model: string, synthetic: boolean): Promise<TranscriptResult> {
    if (process.env.TRANSCRIPTION_ENABLED !== 'true') throw new TranscriptionFailure('feature_disabled', 'permanent');
    if (!validCredential(apiKey)) throw new TranscriptionFailure('provider_auth', 'auth');
    if (model !== 'ink-whisper' || !['ur', 'en', 'pa'].includes(language) ||
        audio.file.length < 1 || audio.file.length > MAX_RECORDING_BYTES ||
        !['audio/mp4', 'audio/ogg', 'audio/wav'].includes(audio.mimeType) ||
        !['m4a', 'ogg', 'wav'].includes(audio.extension) ||
        !Number.isSafeInteger(audio.actualSeconds) || audio.actualSeconds < 1 || audio.actualSeconds > 86400) {
      throw new TranscriptionFailure('invalid_recording', 'permanent');
    }
    const body = new FormData();
    // A copy here is deliberate: the upload payload exactly matches the bytes
    // previously hashed and probed, even if the source recording expires.
    body.append('file', new Blob([new Uint8Array(audio.file)], { type: audio.mimeType }), `recording.${audio.extension}`);
    body.append('model', model);
    body.append('language', language);
    body.append('timestamp_granularities[]', 'word');
    let response: Response;
    try {
      response = await fetch(STT_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Cartesia-Version': API_VERSION },
        body, signal: AbortSignal.timeout(synthetic ? 30_000 : TRANSCRIBE_TIMEOUT), redirect: 'error',
      });
    } catch {
      // It may have reached the provider. Never retry an ambiguous request.
      throw new TranscriptionFailure('provider_unavailable_or_uncertain', 'unknown');
    }
    if (!response.ok) {
      // Never echo provider error bodies or arbitrary headers: they may contain sensitive data.
      void response.body?.cancel().catch(() => undefined);
      if (response.status === 401 || response.status === 403) throw new TranscriptionFailure('provider_auth', 'auth');
      if (response.status === 429) throw new TranscriptionFailure('provider_rate_limited', 'retryable');
      if ([400, 402, 404, 405, 413, 415, 422].includes(response.status)) {
        throw new TranscriptionFailure('provider_rejected_audio', 'permanent');
      }
      throw new TranscriptionFailure('provider_unavailable_or_uncertain', 'unknown');
    }
    try {
      const parsed = JSON.parse(await readBoundedBody(response)) as unknown;
      return validateResponse(parsed, audio.actualSeconds, audio.incomplete, synthetic);
    } catch (error) {
      if (error instanceof TranscriptionFailure) throw error;
      throw new TranscriptionFailure('provider_invalid_response', 'unknown');
    }
  }
}

async function readBoundedBody(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new TranscriptionFailure('provider_invalid_response', 'unknown');
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_RESPONSE_BYTES) throw new TranscriptionFailure('provider_invalid_response', 'unknown');
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function validateResponse(value: unknown, audioSeconds: number, incomplete: boolean, synthetic: boolean): TranscriptResult {
  if (!value || typeof value !== 'object') throw new TranscriptionFailure('provider_invalid_response', 'unknown');
  const v = value as Record<string, unknown>;
  if (v.type !== 'transcript' || typeof v.text !== 'string' || v.text.length > 2_000_000) {
    throw new TranscriptionFailure('provider_invalid_response', 'unknown');
  }
  if (!synthetic && v.text.trim().length === 0) throw new TranscriptionFailure('provider_empty_transcript', 'unknown');
  const words: TranscriptResult['words'] = [];
  if (v.words !== undefined && v.words !== null) {
    if (!Array.isArray(v.words) || v.words.length > 200_000) throw new TranscriptionFailure('provider_invalid_response', 'unknown');
    for (const raw of v.words) {
      if (!raw || typeof raw !== 'object') throw new TranscriptionFailure('provider_invalid_response', 'unknown');
      const w = raw as Record<string, unknown>;
      if (typeof w.word !== 'string' || !w.word || w.word.length > 1000 ||
          typeof w.start !== 'number' || !Number.isFinite(w.start) || w.start < 0 ||
          typeof w.end !== 'number' || !Number.isFinite(w.end) || w.end < w.start || w.end > audioSeconds + 2) {
        throw new TranscriptionFailure('provider_invalid_response', 'unknown');
      }
      words.push({ word: w.word, start: w.start, end: w.end });
    }
  }
  if (v.duration !== undefined && v.duration !== null && (typeof v.duration !== 'number' ||
      !Number.isFinite(v.duration) || v.duration <= 0 || Math.ceil(v.duration) > audioSeconds)) {
    // Never mark a response as safely accounted for if provider-measured
    // duration exceeds the reservation. Reconciliation of uncertain usage is
    // required; do not retry or invent a provider charge.
    throw new TranscriptionFailure('provider_invalid_response', 'unknown');
  }
  const providerIncomplete = typeof v.duration === 'number' && v.duration < audioSeconds - Math.max(2, audioSeconds * .05);
  const providerRequestId = typeof v.request_id === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(v.request_id) ? v.request_id : undefined;
  return { text: v.text, words, providerRequestId, incomplete: incomplete || providerIncomplete };
}

function syntheticWave(): Buffer {
  const sampleRate = 16000;
  const samples = sampleRate;
  const data = Buffer.alloc(44 + samples * 2);
  data.write('RIFF', 0); data.writeUInt32LE(data.length - 8, 4); data.write('WAVE', 8);
  data.write('fmt ', 12); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(sampleRate, 24); data.writeUInt32LE(sampleRate * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
  data.write('data', 36); data.writeUInt32LE(samples * 2, 40);
  return data;
}
