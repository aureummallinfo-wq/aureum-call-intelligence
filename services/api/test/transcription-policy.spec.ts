import { budgetAllows, callEligibility, featureEnabled, isNewAutomaticCandidate, RecordingCandidate, workerEnabled } from '../src/transcription/transcription-policy';

function candidate(overrides: Partial<RecordingCandidate> = {}): RecordingCandidate {
  return {
    id: 'call', duration_seconds: 181, result: 'connected', ended_at: '2026-01-01T00:05:00Z',
    has_recording: true, recording_id: 'recording', file_path: 'tenant/file.m4a', sha256: 'a'.repeat(64),
    size_bytes: '2000', mime_type: 'audio/mp4', created_at: '2026-01-01T00:01:00Z', recording_created_at: '2026-01-01T00:02:00Z', ...overrides,
  };
}

describe('transcription eligibility and quota policy', () => {
  it.each([[179,'duration_not_above_threshold'],[180,'duration_not_above_threshold'],[181,null],[300,null]])('duration %s', (duration, reason) => {
    expect(callEligibility(candidate({ duration_seconds: duration as number }), 180)).toBe(reason);
  });
  it.each(['unanswered','missed','rejected'])('rejects %s independent of duration', result => {
    expect(callEligibility(candidate({duration_seconds:300,result}),180)).toBe('not_completed_connected');
  });
  it('rejects incomplete calls and absent or malformed recording metadata', () => {
    expect(callEligibility(candidate({ended_at:null}),180)).toBe('not_completed_connected');
    expect(callEligibility(candidate({has_recording:false}),180)).toBe('recording_missing');
    expect(callEligibility(candidate({sha256:'invalid'}),180)).toBe('invalid_recording');
    expect(callEligibility(candidate({size_bytes:0}),180)).toBe('invalid_recording');
    expect(callEligibility(candidate({size_bytes:50*1024*1024+1}),180)).toBe('invalid_recording');
    expect(callEligibility(candidate({mime_type:'application/octet-stream'}),180)).toBe('invalid_recording');
  });
  it('never backfills recordings or calls persisted before the automatic opt-in', () => {
    const since='2026-01-01T00:00:00Z';
    expect(isNewAutomaticCandidate(candidate(),since)).toBe(true);
    expect(isNewAutomaticCandidate(candidate({created_at:'2025-12-31T23:59:59Z'}),since)).toBe(false);
    expect(isNewAutomaticCandidate(candidate({recording_created_at:'2025-12-31T23:59:59Z'}),since)).toBe(false);
    expect(isNewAutomaticCandidate(candidate(),null)).toBe(false);
  });
  it('uses verified audio seconds and includes outstanding reservations in hard cap', () => {
    expect(budgetAllows(300,100,20,180)).toBe(true);
    expect(budgetAllows(300,100,20,181)).toBe(false);
    expect(budgetAllows(0,0,0,1)).toBe(false);
    expect(budgetAllows(300,0,0,0)).toBe(false);
    expect(budgetAllows(300,0,0,1.5)).toBe(false);
    expect(budgetAllows(300,0,-1,1)).toBe(false);
  });
  it('fails closed unless both explicit flags are true for worker', () => {
    const saved={feature:process.env.TRANSCRIPTION_ENABLED,worker:process.env.TRANSCRIPTION_WORKER_ENABLED};
    try {
      delete process.env.TRANSCRIPTION_ENABLED; delete process.env.TRANSCRIPTION_WORKER_ENABLED;
      expect(featureEnabled()).toBe(false); expect(workerEnabled()).toBe(false);
      process.env.TRANSCRIPTION_WORKER_ENABLED='true'; expect(workerEnabled()).toBe(false);
      process.env.TRANSCRIPTION_ENABLED='true'; expect(featureEnabled()).toBe(true); expect(workerEnabled()).toBe(true);
    } finally {
      if(saved.feature===undefined)delete process.env.TRANSCRIPTION_ENABLED;else process.env.TRANSCRIPTION_ENABLED=saved.feature;
      if(saved.worker===undefined)delete process.env.TRANSCRIPTION_WORKER_ENABLED;else process.env.TRANSCRIPTION_WORKER_ENABLED=saved.worker;
    }
  });
});
