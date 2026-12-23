import { TranscriptionWorkerProcessor } from '../src/transcription/transcription-worker';
import { TranscriptionFailure } from '../src/transcription/cartesia.provider';

const flags = ['TRANSCRIPTION_ENABLED', 'TRANSCRIPTION_WORKER_ENABLED'] as const;
const previous = Object.fromEntries(flags.map(flag => [flag, process.env[flag]]));
beforeEach(() => { for (const flag of flags) process.env[flag] = 'true'; });
afterEach(() => {
  for (const flag of flags) {
    if (previous[flag] === undefined) delete process.env[flag]; else process.env[flag] = previous[flag];
  }
});

function harness() {
  const database = { workerTenantIds: jest.fn().mockResolvedValue(['tenant-a']) };
  const core = {
    reconcile: jest.fn().mockResolvedValue(undefined),
    claim: jest.fn(async (tenantId: string, workerId: string) => ({ id: 'job-a', tenantId, workerId,
      callId: 'call-a', recordingId: 'recording-a', storagePath: 'fixture', fileSha256: 'a'.repeat(64),
      mimeType: 'audio/mp4', sizeBytes: 12, durationSeconds: 300, language: 'ur' as const, model: 'ink-whisper' as const })),
    authorizeDispatch: jest.fn().mockResolvedValue({ apiKey: 'unit-test-placeholder-secret' }),
    finish: jest.fn().mockResolvedValue(undefined),
    fail: jest.fn().mockResolvedValue(undefined),
  };
  const provider = { transcribe: jest.fn().mockResolvedValue({ text: 'Synthetic fixture transcript', words: [] }) };
  const audio = { file: Buffer.from('fixture bytes'), mimeType: 'audio/mp4', extension: 'm4a', actualSeconds: 250, incomplete: true };
  const readAudio = jest.fn().mockResolvedValue(audio);
  const processor = new TranscriptionWorkerProcessor(database, core, provider, readAudio);
  return { database, core, provider, audio, readAudio, processor };
}

describe('worker dispatch gate', () => {
  it('does not even query tenant ids with worker flag off', async () => {
    const { processor, database, provider } = harness();
    process.env.TRANSCRIPTION_WORKER_ENABLED = 'false';
    await processor.tick();
    expect(database.workerTenantIds).not.toHaveBeenCalled();
    expect(provider.transcribe).not.toHaveBeenCalled();
  });

  it('verifies bytes then reserves actual duration, never dispatching denied claims', async () => {
    const { core, provider, readAudio, processor } = harness();
    core.authorizeDispatch.mockResolvedValueOnce(null);
    await processor.tick();
    expect(readAudio).toHaveBeenCalledTimes(1);
    expect(core.authorizeDispatch).toHaveBeenCalledWith('tenant-a', 'job-a', expect.any(String), 250);
    expect(provider.transcribe).not.toHaveBeenCalled();
    expect(core.finish).not.toHaveBeenCalled();
  });

  it('persists only an authorized successful result and clears local audio buffer', async () => {
    const { core, provider, audio, processor } = harness();
    await processor.tick();
    expect(provider.transcribe).toHaveBeenCalledWith('unit-test-placeholder-secret', audio, 'ur', 'ink-whisper');
    expect(core.finish).toHaveBeenCalledWith('tenant-a', 'job-a', expect.any(String), { text: 'Synthetic fixture transcript', words: [] });
    expect(audio.file.every(byte => byte === 0)).toBe(true);
    expect(core.fail).not.toHaveBeenCalled();
  });

  it('rejects invalid audio before any dispatch and never calls provider', async () => {
    const { core, provider, readAudio, processor } = harness();
    readAudio.mockRejectedValueOnce(new TranscriptionFailure('recording_integrity_failed', 'permanent'));
    await processor.tick();
    expect(core.authorizeDispatch).not.toHaveBeenCalled();
    expect(provider.transcribe).not.toHaveBeenCalled();
    expect(core.fail).toHaveBeenCalledWith('tenant-a', 'job-a', expect.any(String), { reason: 'recording_integrity_failed', kind: 'permanent' });
  });

  it('never repeats an uncertain provider or persistence outcome', async () => {
    const { core, provider, processor } = harness();
    core.finish.mockRejectedValueOnce(new Error('untrusted db details'));
    await processor.tick();
    expect(provider.transcribe).toHaveBeenCalledTimes(1);
    expect(core.fail).toHaveBeenCalledWith('tenant-a', 'job-a', expect.any(String), { reason: 'dispatch_uncertain', kind: 'unknown' });
  });

  it('rotates tenant scopes when there is continuous work', async () => {
    const { core, database, processor } = harness();
    database.workerTenantIds.mockResolvedValue(['tenant-b', 'tenant-a']);
    await processor.tick();
    await processor.tick();
    expect(core.claim.mock.calls.map(call => call[0])).toEqual(['tenant-a', 'tenant-b']);
  });
});
