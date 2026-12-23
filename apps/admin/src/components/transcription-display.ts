import type { TranscriptionLanguage, TranscriptionStatus } from '../api';

export const TRANSCRIPTION_LANGUAGES: Record<TranscriptionLanguage, string> = {
  ur: 'Urdu', en: 'English', pa: 'Punjabi',
};

export const TRANSCRIPTION_STATUS: Record<TranscriptionStatus, { label: string; tone: string }> = {
  queued: { label: 'Queued', tone: 'info' },
  processing: { label: 'Processing', tone: 'info' },
  completed: { label: 'Completed', tone: 'success' },
  retryable_failure: { label: 'Awaiting safe retry', tone: 'warning' },
  permanent_failure: { label: 'Failed', tone: 'danger' },
  needs_review: { label: 'Needs review', tone: 'warning' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
  skipped: { label: 'Skipped', tone: 'muted' },
  disabled: { label: 'Disabled', tone: 'muted' },
  quota_exceeded: { label: 'Quota exceeded', tone: 'warning' },
};

const REASONS: Record<string, string> = {
  feature_disabled: 'Transcription is currently disabled for this deployment.',
  transcription_disabled: 'Transcription is currently disabled for this deployment.',
  disabled: 'Transcription is disabled.',
  settings_missing: 'An administrator must configure transcription first.',
  not_configured: 'An administrator must configure transcription first.',
  workspace_disabled: 'Manual transcription is disabled for this workspace.',
  not_enabled: 'Manual transcription is disabled for this workspace.',
  manual_disabled: 'Manual transcription is disabled for this workspace.',
  automatic_disabled: 'Automatic transcription is disabled for this workspace.',
  unverified: 'A verified Cartesia connection is required.',
  key_unverified: 'A verified Cartesia connection is required.',
  credential_unverified: 'A verified Cartesia connection is required.',
  not_verified: 'A verified Cartesia connection is required.',
  consent_required: 'Recording processing authorization is required.',
  not_connected: 'Only completed, connected calls qualify.',
  not_completed: 'Only completed, connected calls qualify.',
  not_completed_connected: 'Only completed, connected calls qualify.',
  not_eligible: 'This call does not meet transcription requirements.',
  below_threshold: 'Call duration must be strictly longer than the configured threshold.',
  duration_below_threshold: 'Call duration must be strictly longer than the configured threshold.',
  duration_threshold: 'Call duration must be strictly longer than the configured threshold.',
  duration_not_above_threshold: 'Call duration must be strictly longer than the configured threshold.',
  no_recording: 'A successfully stored recording is required.',
  recording_missing: 'A successfully stored recording is required.',
  invalid_recording: 'The original recording could not be validated.',
  recording_integrity_failed: 'The original recording failed its integrity check.',
  probe_unavailable: 'Audio validation is temporarily unavailable. The worker will retry only when safe.',
  quota_exceeded: 'The monthly transcription allowance is exhausted.',
  quota_required: 'A positive monthly allowance is required.',
  already_requested: 'A transcription already exists for this configuration.',
  version_view: 'Viewing a retained transcription revision.',
  manual_admin_only: 'Only an authorized workspace administrator can request transcription.',
  provider_authentication: 'Provider authentication failed. Review the Cartesia connection.',
  provider_auth_failed: 'Provider authentication failed. Review the Cartesia connection.',
  provider_auth: 'Provider authentication failed. Review the Cartesia connection.',
  rate_limited: 'Provider capacity is limited. The worker will retry only when safe.',
  provider_rate_limited: 'Provider capacity is limited. The worker will retry only when safe.',
  uncertain_outcome: 'Request outcome or billing is uncertain. Review before requesting another version.',
  provider_outcome_unknown: 'Request outcome or billing is uncertain. Review before requesting another version.',
  provider_unavailable_or_uncertain: 'The provider request outcome is uncertain. Review before requesting another version.',
  dispatch_uncertain: 'The provider request outcome or billing is uncertain. Review is required.',
  provider_invalid_response: 'The provider returned an invalid result. Review is required.',
  provider_empty_transcript: 'The provider returned an empty transcript. Review is required.',
  provider_rejected_audio: 'The provider rejected the audio format or request.',
  worker_lease_expired: 'The processing lease expired. The worker will retry only when safe.',
  configuration_changed: 'The transcription configuration changed before processing.',
  settings_changed: 'The transcription configuration changed before processing.',
  incomplete_recording: 'The recording appears incomplete; this is not a full call transcript.',
};

export function reasonLabel(reason: string | null | undefined): string | null {
  if (!reason) return null;
  // Only reveal stable machine reason codes, not provider diagnostics or request contents.
  return REASONS[reason] || 'Additional review may be required. Check the status or contact an administrator.';
}

export function displayDuration(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '—';
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = String(whole % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`;
}

export function displayDate(iso: string | null | undefined): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '—';
  return new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Karachi' }).format(new Date(iso));
}

export function displayMinutes(seconds: number): string {
  return new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 }).format(Math.max(0, Number(seconds) || 0) / 60);
}

export function canManageTranscriptions(role: string | null): boolean {
  return role === 'owner' || role === 'admin';
}

export function canViewTranscriptions(role: string | null): boolean {
  return canManageTranscriptions(role) || role === 'agent' || role === 'manager';
}
