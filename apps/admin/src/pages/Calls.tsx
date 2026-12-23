import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { CallTranscriptPanel } from '../components/CallTranscriptPanel';
import { canViewTranscriptions, displayDate, displayDuration } from '../components/transcription-display';

const resultColor: Record<string, string> = {
  answered: 'var(--success)',
  connected: 'var(--success)',
  missed: 'var(--danger)',
  rejected: 'var(--warning)',
  voicemail: 'var(--info)',
};

const PAGE_SIZE = 50;

export function Calls() {
  const [calls, setCalls] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<any>(null);
  const role = api.getUserRole();
  const canView = canViewTranscriptions(role);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  useEffect(() => {
    let current = true;
    setSelected(null);
    setLoading(true);
    setError('');
    api.getCalls(page, PAGE_SIZE)
      .then(r => { if (current) { setCalls(r.data || r.rows || r); setTotal(r.total ?? 0); } })
      .catch(() => { if (current) { setError('Unable to load authorized call records.'); setCalls([]); setTotal(0); } })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [page]);

  const handleExport = () => {
    api.exportCallsCsv()
      .then(blob => {
        const link = document.createElement('a');
        link.download = 'calls-export.csv';
        const url = URL.createObjectURL(blob);
        link.href = url;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      })
      .catch(() => setError('Unable to export call records.'));
  };

  return (
    <div className="stt-workspace">
      <div className="stt-header">
        <h2>Call Log</h2>
        <div className="stt-actions">
          {canView && <Link className="stt-button" to="/calls/transcriptions">Transcriptions</Link>}
          {['owner', 'admin', 'manager'].includes(role || '') && <button onClick={handleExport} className="stt-button-primary">Export CSV</button>}
        </div>
      </div>
      {error && <p className="stt-alert" data-tone="danger" role="alert">{error}</p>}

      {selected && canView && <CallTranscriptPanel key={selected.id} callId={selected.id} occurredAt={selected.occurredAt} employeeName={selected.employeeName} remoteNumberLast4={selected.remoteNumberLast4} durationSeconds={selected.durationSeconds} onClose={() => setSelected(null)} />}

      <div className="stt-table" aria-busy={loading}>
        <table>
          <thead>
            <tr>
              <th>Date (PKT)</th>
              <th>Direction</th>
              <th>Number</th>
              <th>Employee</th>
              <th>Result</th>
              <th>Duration</th>
              <th>Recording &amp; transcript</th>
            </tr>
          </thead>
          <tbody>
            {!loading && calls.map((c: any) => (
              <tr key={c.id}>
                <td>{displayDate(c.occurredAt)}</td>
                <td><span style={{
                  display: 'inline-block', padding: '2px 8px', borderRadius: 4, fontSize: 12, fontWeight: 600,
                  background: ['inbound', 'incoming'].includes(c.direction) ? 'rgba(93,202,165,0.15)' : 'rgba(133,183,235,0.15)',
                  color: ['inbound', 'incoming'].includes(c.direction) ? 'var(--success)' : 'var(--info)',
                }}>{['inbound', 'incoming'].includes(c.direction) ? 'Incoming' : c.direction === 'outgoing' || c.direction === 'outbound' ? 'Outgoing' : 'Unknown'}</span></td>
                <td style={{ fontFamily: 'monospace' }}>{c.remoteNumberLast4 ? '••••' + c.remoteNumberLast4 : '—'}</td>
                <td>{c.employeeName || c.employeeId || '—'}</td>
                <td><span style={{ color: resultColor[c.result] || 'var(--text-muted)' }}>{c.result || '—'}</span></td>
                <td>{displayDuration(c.durationSeconds)}</td>
                <td>{canView ? <button className="stt-button" onClick={() => setSelected(selected?.id === c.id ? null : c)}>{c.hasRecording ? 'View recording' : 'View details'}</button> : '—'}</td>
              </tr>
            ))}
            {(loading || calls.length === 0) && (
              <tr><td colSpan={7} className="stt-empty" role="status">{loading ? 'Loading calls…' : error ? 'Call records unavailable' : 'No calls found'}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="stt-header" style={{ justifyContent: 'center', alignItems: 'center' }}>
        <button onClick={() => setPage(1)} disabled={page === 1 || loading}
          className="stt-button">First</button>
        <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1 || loading}
          className="stt-button">Previous</button>
        <span className="stt-muted">
          Page {page} of {totalPages} ({total} calls)
        </span>
        <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages || loading}
          className="stt-button">Next</button>
        <button onClick={() => setPage(totalPages)} disabled={page >= totalPages || loading}
          className="stt-button">Last</button>
      </div>
    </div>
  );
}
