import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, type TranscriptionFilters, type TranscriptionLanguage, type TranscriptionList, type TranscriptionRow, type TranscriptionSettings } from '../api';
import { CallTranscriptPanel, TranscriptionBadge } from '../components/CallTranscriptPanel';
import { canManageTranscriptions, canViewTranscriptions, displayDate, displayDuration, displayMinutes, TRANSCRIPTION_LANGUAGES, TRANSCRIPTION_STATUS } from '../components/transcription-display';

type DraftFilter = { search: string; status: string; language: '' | TranscriptionLanguage; from: string; to: string; employeeId: string; teamId: string; min: string; max: string };
const EMPTY: DraftFilter = { search: '', status: '', language: '', from: '', to: '', employeeId: '', teamId: '', min: '', max: '' };
const LIMIT = 25;

export function Transcriptions() {
  const role = api.getUserRole();
  const permitted = canViewTranscriptions(role);
  const canManage = canManageTranscriptions(role);
  const [draft, setDraft] = useState<DraftFilter>(EMPTY);
  const [filters, setFilters] = useState<TranscriptionFilters>({ limit: LIMIT, offset: 0 });
  const [result, setResult] = useState<TranscriptionList | null>(null);
  const [settings, setSettings] = useState<TranscriptionSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filterError, setFilterError] = useState('');
  const [selected, setSelected] = useState<TranscriptionRow | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!permitted) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    setLoading(true);
    setError('');
    async function load() {
      try {
        const response = await api.listTranscriptions(filters, controller.signal);
        if (controller.signal.aborted) return;
        setResult(response);
        setLoading(false);
        if (response.summary.queued > 0 || response.summary.processing > 0 || response.data.some(row => row.status === 'retryable_failure')) {
          timer = setTimeout(load, 10000);
        }
      } catch {
        if (controller.signal.aborted) return;
        setResult(null);
        setSelected(null);
        setLoading(false);
        setError('Unable to verify accessible transcriptions. Check your session or refresh.');
      }
    }
    void load();
    return () => { controller.abort(); if (timer) clearTimeout(timer); };
  }, [filters, refresh, permitted]);

  useEffect(() => {
    if (!canManage) { setSettings(null); return; }
    let current = true;
    api.getTranscriptionSettings().then(response => { if (current) setSettings(response); }).catch(() => { if (current) setSettings(null); });
    return () => { current = false; };
  }, [canManage, refresh]);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const min = draft.min ? Number(draft.min) : undefined;
    const max = draft.max ? Number(draft.max) : undefined;
    if ((draft.from && draft.to && draft.from > draft.to) ||
        (min !== undefined && (!Number.isSafeInteger(min) || min < 0 || min > 86400)) ||
        (max !== undefined && (!Number.isSafeInteger(max) || max < 0 || max > 86400)) ||
        (min !== undefined && max !== undefined && min > max)) {
      setFilterError('Select a valid date and duration range.');
      return;
    }
    const from = draft.from ? new Date(`${draft.from}T00:00:00+05:00`).toISOString() : undefined;
    const to = draft.to ? new Date(`${draft.to}T23:59:59.999+05:00`).toISOString() : undefined;
    setFilterError('');
    setSelected(null);
    setFilters({ limit: LIMIT, offset: 0, search: draft.search.trim() || undefined, status: draft.status || undefined, language: draft.language || undefined, employeeId: draft.employeeId || undefined, teamId: draft.teamId || undefined, from, to, minDurationSeconds: min, maxDurationSeconds: max });
  }

  if (!permitted) return <div className="stt-card"><h2>Transcriptions</h2><p className="stt-muted">Your current role cannot access call transcriptions.</p></div>;

  const total = result?.total ?? 0;
  const summary = result?.summary;
  const metrics = [
    { name: 'Matching jobs', value: result?.total },
    { name: 'Queued', value: summary?.queued },
    { name: 'Processing', value: summary?.processing },
    { name: 'Completed', value: summary?.completed },
    { name: 'Failed / review', value: summary?.failed },
    { name: 'Skipped', value: summary?.skipped },
  ];

  return (
    <div className="stt-workspace">
      <div className="stt-header">
        <div><h2>Call transcriptions</h2><p className="stt-muted">Search authorized recordings and their speech-to-text processing status.</p></div>
        <div className="stt-actions"><Link className="stt-button" to="/calls">Call log</Link>{canManage && <Link className="stt-button" to="/settings#speech-to-text">AI settings</Link>}<button className="stt-button-primary" disabled={loading} onClick={() => setRefresh(i => i + 1)}>Refresh</button></div>
      </div>
      {settings?.featureEnabled === false && <p className="stt-alert" data-tone="warning">New transcription dispatch is disabled for this deployment.</p>}
      <div className="stt-metrics" aria-label="Matching job summary" aria-busy={loading}>
        {metrics.map(metric => <div className="stt-metric" key={metric.name}><span>{metric.name}</span><strong>{loading || metric.value === undefined ? '—' : metric.value.toLocaleString()}</strong></div>)}
      </div>
      {settings && <div className="stt-card stt-header" style={{ alignItems: 'center' }}>
        <div><h3>Monthly transcription usage</h3><p className="stt-muted">{displayMinutes(settings.usedSeconds)} minutes consumed · {displayMinutes(settings.reservedSeconds)} reserved · {displayMinutes(settings.monthlyLimitSeconds)} limit</p></div>
        <span className="stt-badge" data-tone={settings.automaticEnabled ? 'success' : settings.enabled ? 'info' : 'muted'}>{settings.automaticEnabled ? 'Automatic enabled' : settings.enabled ? 'Manual pilot' : 'Disabled'}</span>
      </div>}
      <form className="stt-card" onSubmit={applyFilters}>
        <div className="stt-header" style={{ marginBottom: 14 }}><h3>Filters</h3><span className="stt-muted">Date range in Pakistan Standard Time</span></div>
        <div className="stt-grid">
          <div className="stt-field"><label htmlFor="stt-search">Search transcript</label><input id="stt-search" type="search" placeholder="Find words or phrases" value={draft.search} maxLength={200} onChange={e => setDraft({ ...draft, search: e.target.value })} /></div>
          <div className="stt-field"><label htmlFor="stt-status">Status</label><select id="stt-status" value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value })}><option value="">All statuses</option>{Object.entries(TRANSCRIPTION_STATUS).map(([value, info]) => <option value={value} key={value}>{info.label}</option>)}</select></div>
          <div className="stt-field"><label htmlFor="stt-filter-language">Language</label><select id="stt-filter-language" value={draft.language} onChange={e => setDraft({ ...draft, language: e.target.value as DraftFilter['language'] })}><option value="">All languages</option>{Object.entries(TRANSCRIPTION_LANGUAGES).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></div>
          <div className="stt-field"><label htmlFor="stt-filter-team">Team</label><select id="stt-filter-team" value={draft.teamId} onChange={e => setDraft({ ...draft, teamId: e.target.value })}><option value="">All accessible teams</option>{(result?.teamOptions || []).map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select></div>
          <div className="stt-field"><label htmlFor="stt-filter-employee">Employee</label><select id="stt-filter-employee" value={draft.employeeId} onChange={e => setDraft({ ...draft, employeeId: e.target.value })}><option value="">All accessible employees</option>{(result?.employeeOptions || []).map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select></div>
          <div className="stt-field"><label htmlFor="stt-from">From date</label><input id="stt-from" type="date" value={draft.from} max={draft.to || undefined} onChange={e => setDraft({ ...draft, from: e.target.value })} /></div>
          <div className="stt-field"><label htmlFor="stt-to">To date</label><input id="stt-to" type="date" value={draft.to} min={draft.from || undefined} onChange={e => setDraft({ ...draft, to: e.target.value })} /></div>
          <div className="stt-field"><label htmlFor="stt-min">Min. call duration (seconds)</label><input id="stt-min" type="number" min={0} max={86400} step={1} value={draft.min} onChange={e => setDraft({ ...draft, min: e.target.value })} /></div>
          <div className="stt-field"><label htmlFor="stt-max">Max. call duration (seconds)</label><input id="stt-max" type="number" min={0} max={86400} step={1} value={draft.max} onChange={e => setDraft({ ...draft, max: e.target.value })} /></div>
        </div>
        {filterError && <p className="stt-alert" data-tone="danger" role="alert" style={{ marginTop: 10 }}>{filterError}</p>}
        <div className="stt-actions" style={{ marginTop: 14 }}><button className="stt-button-primary" type="submit">Apply filters</button><button className="stt-button" type="button" onClick={() => { setDraft(EMPTY); setFilters({ limit: LIMIT, offset: 0 }); setSelected(null); setFilterError(''); }}>Clear filters</button></div>
      </form>
      {selected && <CallTranscriptPanel key={selected.id} jobId={selected.id} callId={selected.callId} occurredAt={selected.callOccurredAt} employeeName={selected.employeeName} remoteNumberLast4={selected.remoteNumberLast4} durationSeconds={selected.durationSeconds} onClose={() => setSelected(null)} onQueued={() => setRefresh(i => i + 1)} />}
      {error && <p className="stt-alert" data-tone="danger" role="alert">{error}</p>}
      <div className="stt-header" style={{ alignItems: 'center' }}><h3>Transcription jobs</h3><span className="stt-muted">{loading ? 'Loading…' : `${total.toLocaleString()} results`}</span></div>
      <div className="stt-table" aria-busy={loading}>
        <table>
          <thead><tr><th>Call date (PKT)</th><th>Employee</th><th>Contact</th><th>Duration</th><th>Language</th><th>Revision</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            {!loading && result?.data.map(row => <tr key={row.id}><td>{displayDate(row.callOccurredAt || row.createdAt)}</td><td>{row.employeeName || '—'}</td><td>{row.remoteNumberLast4 ? `••••${row.remoteNumberLast4}` : '—'}</td><td>{displayDuration(row.durationSeconds)}</td><td>{TRANSCRIPTION_LANGUAGES[row.language] || row.language}</td><td>{row.revision ?? '—'}<p className="stt-muted">{displayDate(row.createdAt)} PKT</p></td><td><TranscriptionBadge status={row.status} /></td><td><button type="button" className="stt-button" onClick={() => setSelected(row)}>View revision</button></td></tr>)}
            {(loading || !result?.data.length) && <tr><td className="stt-empty" colSpan={8} role="status">{loading ? 'Loading authorized jobs…' : error ? 'Results unavailable' : 'No matching jobs. Open the call log to review an eligible recording.'}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="stt-header" style={{ alignItems: 'center' }}><p className="stt-muted">{total ? `${filters.offset + 1}–${Math.min(filters.offset + LIMIT, total)} of ${total}` : 'No results'}</p><div className="stt-actions"><button className="stt-button" disabled={loading || filters.offset === 0} onClick={() => { setSelected(null); setFilters(f => ({ ...f, offset: Math.max(0, f.offset - LIMIT) })); }}>Previous</button><button className="stt-button" disabled={loading || filters.offset + LIMIT >= total} onClick={() => { setSelected(null); setFilters(f => ({ ...f, offset: f.offset + LIMIT })); }}>Next</button></div></div>
    </div>
  );
}
