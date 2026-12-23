import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type CallTranscription, type TranscriptWord, type TranscriptionStatus } from '../api';
import { canManageTranscriptions, displayDate, displayDuration, reasonLabel, TRANSCRIPTION_LANGUAGES, TRANSCRIPTION_STATUS } from './transcription-display';
import { TranscriptRevisionPanel } from './TranscriptRevisionPanel';

type Props = { callId: string; jobId?: string; occurredAt?: string; employeeName?: string | null; remoteNumberLast4?: string | null; durationSeconds?: number; onClose: () => void; onQueued?: () => void };

export function TranscriptionBadge({ status }: { status: TranscriptionStatus }) {
  const info = TRANSCRIPTION_STATUS[status] || { label: 'Unknown status', tone: 'muted' };
  return <span className="stt-badge" data-tone={info.tone}>{info.label}</span>;
}

function segments(words: TranscriptWord[] | null | undefined) {
  if (!Array.isArray(words)) return [];
  const valid = words.filter(w => typeof w?.word === 'string' && w.word.trim() && Number.isFinite(w.start) && Number.isFinite(w.end) && w.start >= 0 && w.end >= w.start);
  const lines: { start: number; end: number; text: string }[] = [];
  for (let i = 0; i < valid.length; i += 12) {
    const group = valid.slice(i, i + 12);
    lines.push({ start: group[0].start, end: group[group.length - 1].end, text: group.map(w => w.word).join(' ') });
  }
  return lines;
}

export function CallTranscriptPanel({ callId, jobId, occurredAt, employeeName, remoteNumberLast4, durationSeconds, onClose, onQueued }: Props) {
  const [data, setData] = useState<CallTranscription | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState<'queue' | 'retry' | null>(null);
  const [recordingRequested, setRecordingRequested] = useState(false);
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
  const [recordingLoading, setRecordingLoading] = useState(false);
  const [recordingError, setRecordingError] = useState('');
  const [time, setTime] = useState(0);
  const [segmentPage, setSegmentPage] = useState(0);
  const audio = useRef<HTMLAudioElement>(null);
  const pendingSeek = useRef<number | null>(null);
  const mounted = useRef(true);
  const canManage = canManageTranscriptions(api.getUserRole());

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    setLoading(true);
    setError('');
    async function load() {
      try {
        const result = await api.getCallTranscription(callId, controller.signal, jobId);
        if (controller.signal.aborted) return;
        setData(result);
        setLoading(false);
        if (result.job && ['queued', 'processing', 'retryable_failure'].includes(result.job.status)) {
          timer = setTimeout(load, 5000);
        }
      } catch {
        if (controller.signal.aborted) return;
        setData(null);
        setLoading(false);
        setError('Call details could not be verified. The call may be unavailable or outside your access scope.');
      }
    }
    void load();
    return () => { controller.abort(); if (timer) clearTimeout(timer); };
  }, [callId, jobId, refresh]);

  useEffect(() => {
    setRecordingUrl(null);
    setRecordingLoading(false);
    if (!recordingRequested || !data?.hasRecording) return;
    setRecordingError('');
    const controller = new AbortController();
    let url: string | null = null;
    setRecordingLoading(true);
    api.getCallRecordingBlob(callId, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      if (!blob.size) throw new Error('Empty recording');
      url = URL.createObjectURL(blob);
      setRecordingUrl(url);
    }).catch(() => {
      if (!controller.signal.aborted) { setRecordingError('Recording is unavailable or access was denied.'); setRecordingRequested(false); }
    }).finally(() => { if (!controller.signal.aborted) setRecordingLoading(false); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [callId, recordingRequested, data?.hasRecording]);

  function seek(target: number) {
    pendingSeek.current = target;
    if (audio.current && recordingUrl && audio.current.readyState >= 1) {
      audio.current.currentTime = Number.isFinite(audio.current.duration) ? Math.min(target, audio.current.duration) : target;
      pendingSeek.current = null;
    } else {
      setRecordingRequested(true);
    }
    setTime(target);
  }

  async function queue() {
    if (!canManage || !data?.eligible || busy) return;
    if (!window.confirm('Queue this authorized recording for Cartesia? The entire available recording will be processed against your quota and may be billed by the provider.')) return;
    setBusy('queue');
    setNotice('');
    setActionError('');
    try {
      await api.queueCallTranscription(callId);
      if (mounted.current) { setNotice('Request accepted. Refreshing the recorded job status.'); setRefresh(i => i + 1); onQueued?.(); }
    } catch {
      if (mounted.current) { setActionError('The request could not be confirmed. Check status before attempting another request.'); setRefresh(i => i + 1); }
    } finally { if (mounted.current) setBusy(null); }
  }

  async function retry() {
    if (!canManage || !data?.job?.canRetry || busy) return;
    if (!window.confirm('Request a new transcription revision? The original transcript and recording will be preserved. The additional full-audio request may consume allowance and incur a new provider charge.')) return;
    setBusy('retry'); setNotice(''); setActionError('');
    try {
      await api.retryTranscriptionJob(data.job.id);
      if (mounted.current) { setNotice('New revision request accepted. Open the latest job in the transcription list to follow its status.'); setRefresh(i => i + 1); onQueued?.(); }
    } catch {
      if (mounted.current) { setActionError('A new revision could not be confirmed. Review current job status before retrying.'); setRefresh(i => i + 1); }
    } finally { if (mounted.current) setBusy(null); }
  }

  const job = data?.job;
  const lines = useMemo(() => segments(job?.words), [job?.words]);
  useEffect(() => { setSegmentPage(0); }, [job?.id]);
  const pageSize = 100;
  const pageCount = Math.max(1, Math.ceil(lines.length / pageSize));
  const segmentOffset = Math.min(segmentPage, pageCount - 1) * pageSize;
  const activeIndex = lines.findIndex(line => time >= line.start && time <= line.end);
  return (
    <section className="stt-card stt-workspace" aria-label="Call recording and transcript" aria-busy={loading || !!busy}>
      <div className="stt-header">
        <div><h3>Call recording & transcript</h3><p className="stt-muted">{displayDate(occurredAt)} PKT{employeeName ? ` · ${employeeName}` : ''}{remoteNumberLast4 ? ` · ••••${remoteNumberLast4}` : ''}{durationSeconds !== undefined ? ` · ${displayDuration(durationSeconds)}` : ''}</p></div>
        <div className="stt-actions"><button className="stt-button" onClick={() => setRefresh(i => i + 1)} disabled={loading || !!busy}>Refresh</button><button className="stt-button" aria-label="Close call detail" onClick={onClose}>Close</button></div>
      </div>
      {error && <div className="stt-alert" data-tone="danger" role="alert">{error}</div>}
      {actionError && <div className="stt-alert" data-tone="danger" role="alert">{actionError}</div>}
      {notice && <div className="stt-alert" data-tone="success" role="status">{notice}</div>}
      {loading && !data && <p className="stt-muted" role="status">Loading call details…</p>}
      {data && <>
        <div className="stt-divider" style={{ marginTop: 0 }}>
          <h4 style={{ marginBottom: 8 }}>Original recording</h4>
          {data.hasRecording ? <>
            {recordingUrl ? <audio controls ref={audio} src={recordingUrl} preload="metadata" onTimeUpdate={event => setTime(event.currentTarget.currentTime)} onLoadedMetadata={event => {
              if (pendingSeek.current === null) return;
              const target = pendingSeek.current;
              event.currentTarget.currentTime = Number.isFinite(event.currentTarget.duration) ? Math.min(target, event.currentTarget.duration) : target;
              pendingSeek.current = null;
            }} onError={() => setRecordingError('This recording could not be played by your browser.')} /> : <button disabled={recordingLoading} className="stt-button" onClick={() => setRecordingRequested(true)}>{recordingLoading ? 'Loading authorized recording…' : 'Load recording'}</button>}
            {recordingError && <p className="stt-alert" data-tone="warning" role="alert" style={{ marginTop: 8 }}>{recordingError}</p>}
          </> : <p className="stt-muted">No accessible recording for this call.</p>}
        </div>
        <div className="stt-divider" style={{ marginTop: 0 }}>
          <div className="stt-header"><h4>Speech-to-text</h4>{job ? <TranscriptionBadge status={job.status} /> : <span className="stt-badge">{data.eligible ? 'Eligible' : 'Not queued'}</span>}</div>
          <p className="stt-muted" style={{ marginTop: 6 }}>{job ? `${TRANSCRIPTION_LANGUAGES[job.language] || job.language} · ${job.model}${job.revision !== undefined ? ` · Revision ${job.revision}` : ''} · Updated ${displayDate(job.updatedAt)} PKT` : 'No transcription has been requested for this call.'}</p>
          {!data.featureEnabled && <p className="stt-alert" data-tone="warning" style={{ marginTop: 10 }}>New transcription requests are disabled at deployment level. Existing transcript access is unaffected.</p>}
          {reasonLabel(job?.reason || data.reason) && <p className="stt-alert" style={{ marginTop: 10 }}>{reasonLabel(job?.reason || data.reason)}</p>}
          {job && ['queued', 'processing', 'retryable_failure'].includes(job.status) && <p className="stt-muted" style={{ marginTop: 10 }} role="status">Checking for status changes automatically.</p>}
          {job?.text && <>
            <TranscriptRevisionPanel key={job.id} callId={callId} job={job} canManage={canManage} parentBusy={!!busy || loading} onSaved={() => { setRefresh(i => i + 1); onQueued?.(); }} />
            {lines.length > 0 && <><h4 style={{ marginTop: 16, marginBottom: 6 }}>Timestamped segments</h4><p className="stt-muted" style={{ marginBottom: 8 }}>{data.hasRecording ? 'Select a segment to seek in the original recording.' : 'Audio playback is unavailable.'} Timings are provided by the transcription provider.</p><div className="stt-segments">{lines.slice(segmentOffset, segmentOffset + pageSize).map((line, index) => <button key={`${line.start}-${segmentOffset + index}`} className="stt-segment" onClick={() => seek(line.start)} disabled={!data.hasRecording} aria-current={activeIndex === segmentOffset + index ? 'true' : undefined} aria-label={`Seek to ${displayDuration(line.start)}`}><time>{displayDuration(line.start)}</time><span lang={job.language} dir="auto">{line.text}</span></button>)}</div>{pageCount > 1 && <div className="stt-actions" style={{ marginTop: 8 }}><button className="stt-button" disabled={segmentOffset === 0} onClick={() => setSegmentPage(p => Math.max(0, p - 1))}>Previous segments</button><span className="stt-muted">Page {Math.floor(segmentOffset / pageSize) + 1} of {pageCount}</span><button className="stt-button" disabled={segmentOffset + pageSize >= lines.length} onClick={() => setSegmentPage(p => Math.min(pageCount - 1, p + 1))}>Next segments</button></div>}</>}
            <p className="stt-muted" style={{ marginTop: 10 }}>Automated text may contain errors. Verify important details against the original recording.</p>
          </>}
          {canManage && data.eligible && !jobId && <div className="stt-actions" style={{ marginTop: 12 }}><button className="stt-button-primary" onClick={queue} disabled={!!busy || loading}>{busy === 'queue' ? 'Requesting…' : job ? 'Request new version' : 'Request transcription'}</button></div>}
          {canManage && job?.canRetry && <div className="stt-actions" style={{ marginTop: 12 }}><button className="stt-button" onClick={retry} disabled={!!busy || loading}>{busy === 'retry' ? 'Requesting revision…' : job.status === 'completed' ? 'Re-transcribe (new revision)' : 'Retry (new revision)'}</button><span className="stt-muted">Prior versions remain in job history.</span></div>}
          {canManage && !data.eligible && !job && <Link className="stt-button" style={{ marginTop: 12 }} to="/settings#speech-to-text">Review transcription settings</Link>}
        </div>
      </>}
    </section>
  );
}
