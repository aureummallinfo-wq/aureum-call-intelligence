export const LANGUAGES = ['ur', 'en', 'pa'] as const;
export type Language = typeof LANGUAGES[number];
export const JOB_STATUSES = ['queued', 'processing', 'completed', 'retryable_failure', 'permanent_failure', 'needs_review', 'cancelled', 'skipped', 'disabled', 'quota_exceeded'] as const;
export type JobStatus = typeof JOB_STATUSES[number];

export const MAX_ATTEMPTS = 3;
export const LEASE_SECONDS = 420;

export interface RecordingCandidate {
  id: string;
  duration_seconds: number;
  result: string;
  ended_at: Date | string | null;
  has_recording: boolean;
  recording_id: string | null;
  file_path: string | null;
  sha256: string | null;
  size_bytes: string | number | null;
  mime_type: string | null;
  created_at: Date | string;
  recording_created_at: Date | string | null;
}

export function callEligibility(candidate: RecordingCandidate, threshold: number): string | null {
  if (candidate.result !== 'connected' || !candidate.ended_at) return 'not_completed_connected';
  if (!Number.isInteger(candidate.duration_seconds) || candidate.duration_seconds <= threshold || candidate.duration_seconds > 86400) return 'duration_not_above_threshold';
  if (!candidate.has_recording || !candidate.recording_id || !candidate.file_path) return 'recording_missing';
  const size = Number(candidate.size_bytes);
  if (!Number.isSafeInteger(size) || size <= 0 || size > 50 * 1024 * 1024 || !candidate.sha256 || !/^[a-f0-9]{64}$/.test(candidate.sha256)) return 'invalid_recording';
  if (!['audio/mp4', 'audio/ogg'].includes(candidate.mime_type ?? '')) return 'invalid_recording';
  return null;
}

export function isNewAutomaticCandidate(candidate: RecordingCandidate, since: Date | string | null): boolean {
  if (!since || !candidate.recording_created_at) return false;
  const cutoff = new Date(since).getTime();
  return Number.isFinite(cutoff) && new Date(candidate.created_at).getTime() >= cutoff &&
    new Date(candidate.recording_created_at).getTime() >= cutoff;
}

export function budgetAllows(limit: number, used: number, reserved: number, actualSeconds: number): boolean {
  return Number.isSafeInteger(actualSeconds) && actualSeconds > 0 && actualSeconds <= 86400 &&
    [limit, used, reserved].every(n => Number.isSafeInteger(n) && n >= 0) && used + reserved + actualSeconds <= limit;
}

export function featureEnabled(): boolean { return process.env.TRANSCRIPTION_ENABLED === 'true'; }
export function workerEnabled(): boolean { return featureEnabled() && process.env.TRANSCRIPTION_WORKER_ENABLED === 'true'; }
