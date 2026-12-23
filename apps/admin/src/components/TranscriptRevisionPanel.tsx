import { useEffect, useId, useRef, useState } from 'react';
import { api, type TranscriptCorrection, type TranscriptCorrectionMetadata, type TranscriptJob } from '../api';
import { displayDate } from './transcription-display';

const MAX_LENGTH = 20000;
const MAX_VERSIONS = 100;
type Draft = { text: string; expectedVersion: number; requestId: string };
type Props = { callId: string; job: TranscriptJob; canManage: boolean; parentBusy: boolean; onSaved: () => void };

/** Each manual correction is an overlay. Provider word timings are deliberately
 * kept outside this editor so corrected text never masquerades as timed STT. */
export function TranscriptRevisionPanel({ callId, job, canManage, parentBusy, onSaved }: Props) {
  const editorId = useId();
  const [selection, setSelection] = useState<'latest' | 'original' | TranscriptCorrection>('latest');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<'save' | 'copy' | 'download' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [history, setHistory] = useState<TranscriptCorrectionMetadata[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [historyError, setHistoryError] = useState('');
  const [historyReload, setHistoryReload] = useState(0);
  const [selectedLoading, setSelectedLoading] = useState(false);
  const currentRead = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const version = job.correctionVersion ?? 0;
  const originalText = job.originalText ?? job.text ?? '';
  const shownText = selection === 'latest' ? job.text ?? '' : selection === 'original' ? originalText : selection.text;
  const shownVersion = selection === 'latest' ? version : selection === 'original' ? 0 : selection.version;
  const shownCorrectionId = selection === 'latest' ? job.correctionId : selection === 'original' ? null : selection.id;
  const shownAt = selection === 'latest' ? job.correctedAt : selection === 'original' ? null : selection.createdAt;
  const length = draft ? [...draft.text].length : 0;
  const stale = !!draft && draft.expectedVersion !== version;
  const complete = job.status === 'completed';

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; currentRead.current?.abort(); };
  }, []);

  useEffect(() => {
    if (!historyOpen || !complete) return;
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError('');
    api.listTranscriptCorrections(callId, job.id, offset, controller.signal).then(result => {
      if (!controller.signal.aborted) { setHistory(result.data); setHistoryTotal(result.total); }
    }).catch(() => {
      if (!controller.signal.aborted) { setHistory([]); setHistoryError('Correction history is unavailable.'); }
    }).finally(() => { if (!controller.signal.aborted) setHistoryLoading(false); });
    return () => controller.abort();
  }, [callId, job.id, version, offset, historyOpen, historyReload, complete]);

  function selectLocal(value: 'latest' | 'original') {
    currentRead.current?.abort();
    setSelectedLoading(false);
    setSelection(value); setError(''); setNotice('');
  }

  async function openCorrection(correction: TranscriptCorrectionMetadata) {
    currentRead.current?.abort();
    const controller = new AbortController(); currentRead.current = controller;
    setSelectedLoading(true); setHistoryError(''); setError(''); setNotice('');
    try {
      const row = await api.getTranscriptCorrection(callId, job.id, correction.id, controller.signal);
      if (!controller.signal.aborted) setSelection(row);
    } catch { if (!controller.signal.aborted) setHistoryError('The selected correction could not be verified.'); }
    finally { if (!controller.signal.aborted) setSelectedLoading(false); }
  }

  async function save() {
    if (!draft || !canManage || !complete || busy || parentBusy || stale || !draft.text.trim() || length > MAX_LENGTH || version >= MAX_VERSIONS || draft.text === job.text) return;
    if (!window.confirm('Save this human-corrected transcript as a new revision? The provider original and all earlier revisions will remain intact. No audio will be sent and no transcription quota will be consumed.')) return;
    setBusy('save'); setError(''); setNotice('');
    try {
      await api.correctTranscript(callId, { jobId: job.id, ...draft });
      if (alive.current) {
        setDraft(null); selectLocal('latest'); setOffset(0); setHistoryReload(i => i + 1);
        setNotice('Manual correction saved. The original provider transcript remains unchanged.'); onSaved();
      }
    } catch {
      if (alive.current) setError('Save could not be confirmed. Refresh the call to review the latest revision before editing again, or retry the exact same request. Your draft is still available.');
    } finally { if (alive.current) setBusy(null); }
  }

  async function exportText(action: 'copy' | 'download') {
    if (busy || parentBusy || !canManage || !complete || selectedLoading || !shownText) return;
    setBusy(action); setNotice(''); setError('');
    try {
      // Export the exact displayed version, even if someone corrects it again
      // between opening the panel and clicking Download.
      const result = await api.exportCallTranscript(callId, job.id, shownCorrectionId ? {correctionId:shownCorrectionId} : {source:'original'});
      if (!alive.current) return;
      if (typeof result.text !== 'string' || !result.text.trim()) throw new Error('No transcript');
      if (action === 'copy') await navigator.clipboard.writeText(result.text);
      else {
        const url = URL.createObjectURL(new Blob([result.text], { type: 'text/plain;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url; link.download = `transcript-${callId}-${shownVersion ? `correction-${shownVersion}` : 'original'}.txt`; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      if (alive.current) setNotice(action === 'copy' ? 'Transcript copied.' : 'Transcript download requested.');
    } catch { if (alive.current) setError('Unable to export the selected transcript version.'); }
    finally { if (alive.current) setBusy(null); }
  }

  return <section aria-label="Transcript revisions" aria-busy={!!busy || selectedLoading} style={{marginTop:16}}>
    <div className="stt-header" style={{marginBottom:10}}>
      <div><h4>{shownVersion ? `Corrected transcript · Version ${shownVersion}` : 'Provider transcript'}</h4>{shownAt && <p className="stt-muted">Corrected {displayDate(shownAt)} PKT</p>}</div>
      {canManage && complete && <div className="stt-actions">
        <button type="button" className="stt-button" disabled={!!busy || parentBusy || selectedLoading} onClick={() => exportText('copy')}>{busy === 'copy' ? 'Copying…' : 'Copy text'}</button>
        <button type="button" className="stt-button" disabled={!!busy || parentBusy || selectedLoading} onClick={() => exportText('download')}>{busy === 'download' ? 'Preparing…' : 'Download TXT'}</button>
      </div>}
    </div>
    {error && <p className="stt-alert" data-tone="danger" role="alert">{error}</p>}
    {notice && <p className="stt-alert" data-tone="success" role="status">{notice}</p>}
    {complete && version > 0 && <div className="stt-actions" style={{marginBottom:10}}>
      <button type="button" className="stt-button" aria-pressed={selection === 'latest'} disabled={!!busy || !!draft} onClick={() => selectLocal('latest')}>Latest correction</button>
      <button type="button" className="stt-button" aria-pressed={selection === 'original'} disabled={!!busy || !!draft} onClick={() => selectLocal('original')}>Provider original</button>
      <button type="button" className="stt-button" aria-expanded={historyOpen} onClick={() => setHistoryOpen(v => !v)}>{historyOpen ? 'Hide history' : `Correction history (${version})`}</button>
    </div>}
    <article className="stt-transcript" lang={job.language} dir={job.language === 'ur' || job.language === 'pa' ? 'rtl' : 'auto'}>{shownText}</article>
    {shownVersion > 0 && <p className="stt-muted" style={{marginTop:8}}>Manually edited text. Timestamped segments below remain linked to the original provider transcript rather than the corrected wording.</p>}
    {historyOpen && complete && <div className="stt-divider">
      <div className="stt-header"><h4>Correction history</h4><button type="button" className="stt-button" disabled={historyLoading} onClick={() => setHistoryReload(i => i+1)}>Refresh history</button></div>
      {historyError && <p className="stt-alert" data-tone="danger" role="alert">{historyError}</p>}
      {historyLoading ? <p className="stt-muted" role="status">Loading corrections…</p> : history.length ? <div className="stt-segments" style={{marginTop:10}}>{history.map(item => <button key={item.id} type="button" className="stt-segment" aria-current={shownCorrectionId === item.id ? 'true' : undefined} disabled={!!busy || !!draft} onClick={() => openCorrection(item)}><time>Version {item.version}</time><span>{displayDate(item.createdAt)} PKT{item.correctedByName ? ` · ${item.correctedByName}` : ''}</span>{shownCorrectionId === item.id && <span>Viewing</span>}</button>)}</div> : !historyError && <p className="stt-muted">No manual corrections yet.</p>}
      {selectedLoading && <p role="status" className="stt-muted">Loading selected revision…</p>}
      {historyTotal > 10 && <div className="stt-actions" style={{marginTop:8}}><button type="button" className="stt-button" disabled={offset===0 || historyLoading} onClick={() => setOffset(i => Math.max(0,i-10))}>Previous</button><span className="stt-muted">{offset+1}–{Math.min(offset+10,historyTotal)} of {historyTotal}</span><button type="button" className="stt-button" disabled={offset+10>=historyTotal || historyLoading} onClick={() => setOffset(i => i+10)}>Next</button></div>}
    </div>}
    {canManage && complete && <div style={{marginTop:12}}>
      {draft ? <div className="stt-field">
        <label htmlFor={editorId}>Correct the latest transcript</label>
        <textarea id={editorId} className="stt-correction-editor" rows={8} lang={job.language} dir={job.language === 'ur' || job.language === 'pa' ? 'rtl' : 'auto'} value={draft.text} disabled={!!busy} onChange={event => setDraft(previous => previous && ({...previous,text:event.target.value,requestId:crypto.randomUUID()}))} />
        <span className="stt-muted">{length.toLocaleString()} / {MAX_LENGTH.toLocaleString()} characters. Saving creates a new version, not a provider request.</span>
        {stale && <p className="stt-alert" data-tone="warning" role="alert">Latest revision changed. Cancel this draft and start from the updated text; your changes have not overwritten any revision.</p>}
        <div className="stt-actions"><button type="button" className="stt-button-primary" disabled={!!busy || parentBusy || stale || !draft.text.trim() || length>MAX_LENGTH || draft.text===job.text} onClick={save}>{busy === 'save' ? 'Saving…' : 'Save new correction'}</button><button type="button" className="stt-button" disabled={!!busy} onClick={() => {if (draft.text===job.text||window.confirm('Discard this unsaved correction draft?')) setDraft(null);}}>Cancel</button></div>
      </div> : <><button type="button" className="stt-button" disabled={!!busy || parentBusy || version>=MAX_VERSIONS || [...(job.text??'')].length>MAX_LENGTH} onClick={() => {selectLocal('latest');setDraft({text:job.text??'',expectedVersion:version,requestId:crypto.randomUUID()});}}>Correct latest transcript</button>{version>=MAX_VERSIONS && <p className="stt-muted">This job has reached the 100-correction history limit.</p>}{[...(job.text??'')].length>MAX_LENGTH && <p className="stt-muted">This transcript exceeds the 20,000-character correction editor limit. The full original text remains available.</p>}</>}
    </div>}
  </section>;
}
