import { decryptCredential, encryptCredential } from '../src/transcription/credential-crypto';
import { CartesiaProvider, AudioPayload } from '../src/transcription/cartesia.provider';
import { readVerifiedAudio, parseProbe } from '../src/transcription/verified-audio';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path = require('node:path');

// Deliberately non-provider test values; never contact a real service in QA.
const fakeKey = 'unit-test-placeholder-secret';
const keyNames = ['ENCRYPTION_MASTER_KEY', 'TRANSCRIPTION_ENABLED', 'TRANSCRIPTION_WORKER_ENABLED', 'STORAGE_BACKEND', 'RECORDING_STORAGE_PATH'] as const;
const previous = Object.fromEntries(keyNames.map(name => [name, process.env[name]]));

beforeEach(() => {
  process.env.ENCRYPTION_MASTER_KEY = '01'.repeat(32);
  process.env.TRANSCRIPTION_ENABLED = 'true';
  process.env.TRANSCRIPTION_WORKER_ENABLED = 'true';
  process.env.STORAGE_BACKEND = 'local';
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const name of keyNames) {
    if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name];
  }
});

describe('tenant-scoped credential envelope', () => {
  it('round trips, randomizes ciphertext and rejects other tenant/version/tampering', () => {
    const tenantId = randomUUID();
    const version = randomUUID();
    const encrypted = encryptCredential(tenantId, version, fakeKey);
    expect(encrypted).not.toContain(fakeKey);
    expect(encrypted).not.toBe(encryptCredential(tenantId, version, fakeKey));
    expect(decryptCredential(tenantId, version, encrypted)).toBe(fakeKey);
    expect(() => decryptCredential(randomUUID(), version, encrypted)).toThrow('Unable to decrypt');
    expect(() => decryptCredential(tenantId, randomUUID(), encrypted)).toThrow('Unable to decrypt');
    const segments = encrypted.split('.');
    segments[3] = (segments[3][0] === 'A' ? 'B' : 'A') + segments[3].slice(1);
    expect(() => decryptCredential(tenantId, version, segments.join('.'))).toThrow('Unable to decrypt');
    process.env.ENCRYPTION_MASTER_KEY = '02'.repeat(32);
    expect(() => decryptCredential(tenantId, version, encrypted)).toThrow('Unable to decrypt');
  });

  it('refuses invalid crypto configuration and header injection', () => {
    expect(() => encryptCredential('t', 'v', fakeKey + '\r\n')).toThrow('Invalid transcription credential');
    process.env.ENCRYPTION_MASTER_KEY = 'invalid';
    expect(() => encryptCredential('t', 'v', fakeKey)).toThrow('not configured');
  });
});

describe('safe batch STT adapter', () => {
  const provider = new CartesiaProvider();
  const audio: AudioPayload = { file: Buffer.from('unit-test sample bytes'), mimeType: 'audio/mp4', extension: 'm4a', actualSeconds: 181, incomplete: false };
  const response = (text = 'Fixture transcript') => new Response(JSON.stringify({
    type: 'transcript', text, duration: 181, words: [{ word: 'Fixture', start: 0.1, end: 0.5 }], request_id: 'request-test',
  }), { status: 200 });

  it('does not dispatch while feature or worker is disabled', async () => {
    const fetch = jest.spyOn(global, 'fetch');
    process.env.TRANSCRIPTION_ENABLED = 'false';
    await expect(provider.testConnection(fakeKey)).rejects.toMatchObject({ reason: 'feature_disabled' });
    await expect(provider.transcribe(fakeKey, audio, 'ur', 'ink-whisper')).rejects.toMatchObject({ reason: 'feature_disabled' });
    process.env.TRANSCRIPTION_ENABLED = 'true';
    process.env.TRANSCRIPTION_WORKER_ENABLED = 'false';
    await expect(provider.transcribe(fakeKey, audio, 'ur', 'ink-whisper')).rejects.toMatchObject({ reason: 'feature_disabled' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uploads exactly the complete fixture, using the pinned endpoint and no redirect', async () => {
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValueOnce(response());
    const result = await provider.transcribe(fakeKey, audio, 'pa', 'ink-whisper');
    expect(result).toEqual({ text: 'Fixture transcript', words: [{ word: 'Fixture', start: .1, end: .5 }], providerRequestId: 'request-test', incomplete: false });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.cartesia.ai/stt');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${fakeKey}`, 'Cartesia-Version': '2024-06-10' } });
    const body = init!.body as FormData;
    expect(body.get('model')).toBe('ink-whisper');
    expect(body.get('language')).toBe('pa');
    expect(body.get('timestamp_granularities[]')).toBe('word');
    expect(Buffer.from(await (body.get('file') as File).arrayBuffer())).toEqual(audio.file);
  });

  it('connection test uploads one second of generated local silence, not any call', async () => {
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ type: 'transcript', text: '', duration: 1 }), { status: 200 }));
    await expect(provider.testConnection(fakeKey)).resolves.toBeUndefined();
    const form = fetch.mock.calls[0][1]!.body as FormData;
    const wav = Buffer.from(await (form.get('file') as File).arrayBuffer());
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.length).toBe(32044);
    expect(wav.subarray(44).every(byte => byte === 0)).toBe(true);
  });

  it.each([[401, 'auth'], [403, 'auth'], [429, 'retryable'], [400, 'permanent'], [415, 'permanent'], [500, 'unknown'], [503, 'unknown']])(
    'classifies HTTP status %s as %s without exposing response content', async (status, kind) => {
      const fetch = jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('sensitive unexpected provider text', { status: Number(status) }));
      await expect(provider.transcribe(fakeKey, audio, 'en', 'ink-whisper')).rejects.toMatchObject({ kind });
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('treats network failures, invalid success and empty text as uncertain, never immediately retries', async () => {
    const fetch = jest.spyOn(global, 'fetch').mockRejectedValueOnce(new Error('untrusted network details'))
      .mockResolvedValueOnce(new Response('{broken', { status: 200 }))
      .mockResolvedValueOnce(response(''));
    await expect(provider.transcribe(fakeKey, audio, 'en', 'ink-whisper')).rejects.toMatchObject({ kind: 'unknown', reason: 'provider_unavailable_or_uncertain' });
    await expect(provider.transcribe(fakeKey, audio, 'en', 'ink-whisper')).rejects.toMatchObject({ kind: 'unknown', reason: 'provider_invalid_response' });
    await expect(provider.transcribe(fakeKey, audio, 'en', 'ink-whisper')).rejects.toMatchObject({ kind: 'unknown', reason: 'provider_empty_transcript' });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('holds uncertain usage when provider duration exceeds reservation or timings are invalid', async () => {
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ type: 'transcript', text: 'fixture', duration: 181.1 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ type: 'transcript', text: 'fixture', duration: 181, words: [{ word: 'fixture', start: 8, end: 7 }] }), { status: 200 }));
    await expect(provider.transcribe(fakeKey, audio, 'en', 'ink-whisper')).rejects.toMatchObject({ reason: 'provider_invalid_response', kind: 'unknown' });
    await expect(provider.transcribe(fakeKey, audio, 'en', 'ink-whisper')).rejects.toMatchObject({ reason: 'provider_invalid_response', kind: 'unknown' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('recording verification', () => {
  it('rejects invalid, multi-track and out-of-range probe metadata', () => {
    expect(parseProbe({ format: { duration: '181.1' }, streams: [{ codec_type: 'audio', duration: '180.7' }] })).toBe(181.1);
    expect(() => parseProbe({ format: { duration: '600' }, streams: [{ codec_type: 'video' }] })).toThrow('invalid_recording');
    expect(() => parseProbe({ format: { duration: '600' }, streams: [{ codec_type: 'audio' }, { codec_type: 'audio' }] })).toThrow('invalid_recording');
    expect(() => parseProbe({ format: { duration: '100000' }, streams: [{ codec_type: 'audio' }] })).toThrow('invalid_recording');
  });

  it('rejects cross-tenant paths, traversals, missing recordings and invalid digests before probing', async () => {
    const tenantId = randomUUID();
    const root = await mkdtemp(path.join(tmpdir(), 'aureum-stt-test-'));
    const tenantDirectory = path.join(root, tenantId);
    const fileName = randomUUID() + '.m4a';
    const file = path.join(tenantDirectory, fileName);
    const sample = Buffer.from('invalid audio fixture');
    const source = { tenantId, storagePath: `${tenantId}/${fileName}`, mimeType: 'audio/mp4', fileSha256: '0'.repeat(64), sizeBytes: sample.length, durationSeconds: 181 };
    process.env.RECORDING_STORAGE_PATH = root;
    try {
      await mkdir(tenantDirectory);
      await expect(readVerifiedAudio({ ...source, storagePath: `${randomUUID()}/${fileName}` })).rejects.toMatchObject({ reason: 'invalid_recording' });
      await expect(readVerifiedAudio({ ...source, storagePath: `${tenantId}/../${fileName}` })).rejects.toMatchObject({ reason: 'invalid_recording' });
      await expect(readVerifiedAudio(source)).rejects.toMatchObject({ reason: 'recording_missing' });
      await writeFile(file, sample, { flag: 'wx' });
      await expect(readVerifiedAudio(source)).rejects.toMatchObject({ reason: 'recording_integrity_failed' });
    } finally {
      await unlink(file).catch(() => undefined);
      await rmdir(tenantDirectory).catch(() => undefined);
      await rmdir(root);
    }
  });

  // Real decoder integration is explicitly gated so the default Jest suite can
  // run on hosts without ffmpeg. Set TRANSCRIPTION_MEDIA_QA=true on the QA host.
  const decoderTest = process.env.TRANSCRIPTION_MEDIA_QA === 'true' ? it : it.skip;
  decoderTest('probes and fully decodes generated M4A, preserves all source bytes, marks incomplete recording', async () => {
    const tenantId = randomUUID();
    const root = await mkdtemp(path.join(tmpdir(), 'aureum-stt-media-'));
    const tenantDirectory = path.join(root, tenantId);
    const fileName = randomUUID() + '.m4a';
    const file = path.join(tenantDirectory, fileName);
    process.env.RECORDING_STORAGE_PATH = root;
    try {
      await mkdir(tenantDirectory);
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=1', '-c:a', 'aac', '-n', file], { windowsHide: true, timeout: 20_000 });
      const sample = await readFile(file);
      const source = { tenantId, storagePath: `${tenantId}/${fileName}`, mimeType: 'audio/mp4', fileSha256: createHash('sha256').update(sample).digest('hex'), sizeBytes: sample.length, durationSeconds: 300 };
      const payload = await readVerifiedAudio(source);
      expect(payload.actualSeconds).toBeGreaterThanOrEqual(1);
      expect(payload.actualSeconds).toBeLessThanOrEqual(2);
      expect(payload.incomplete).toBe(true);
      expect(payload.file).toEqual(sample);
      expect(await readFile(file)).toEqual(sample);
    } finally {
      await unlink(file).catch(() => undefined);
      await rmdir(tenantDirectory).catch(() => undefined);
      await rmdir(root);
    }
  }, 30_000);
});
