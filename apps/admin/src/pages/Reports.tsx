import { useEffect, useState } from 'react';
import { api } from '../api';

function formatDuration(seconds: number): string {
  if (!seconds) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function printReport() {
  window.print();
}

export function Reports() {
  const [employees, setEmployees] = useState<any[]>([]);
  const [selectedEmployee, setSelectedEmployee] = useState('');
  const [report, setReport] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date(); d.setDate(d.getDate() - 30); return d.toISOString().slice(0, 10);
  });
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().slice(0, 10));

  useEffect(() => { api.getEmployees().then(r => setEmployees(r.data || r)).catch(() => {}); }, []);

  async function loadReport() {
    if (!selectedEmployee) return;
    setLoading(true); setError('');
    try {
      const data = await api.getEmployeeReport(selectedEmployee, dateFrom, dateTo);
      setReport(data);
    } catch (e: any) { setError(e.message); }
    setLoading(false);
  }

  useEffect(() => { if (selectedEmployee) loadReport(); }, [selectedEmployee, dateFrom, dateTo]);

  const totals = report?.totals;
  const connectRate = totals && totals.total_calls > 0
    ? Math.round((totals.connected_calls / totals.total_calls) * 100) : 0;

  return (
    <div id="report-content">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <h2 style={{ fontSize: 22, fontWeight: 600 }}>Performance Reports</h2>
        {report && (
          <button onClick={printReport} style={{ background: 'var(--accent)', color: '#000', fontWeight: 600 }}>
            Print / Save PDF
          </button>
        )}
      </div>

      <div style={{ display: 'flex', gap: 12, marginBottom: 24, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={selectedEmployee} onChange={e => setSelectedEmployee(e.target.value)} style={{ width: 240 }}>
          <option value="">Select an employee...</option>
          {employees.map((emp: any) => (
            <option key={emp.id} value={emp.id}>{emp.displayName || emp.display_name || emp.email}</option>
          ))}
        </select>
        <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} />
        <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} />
      </div>

      {error && <p style={{ color: 'var(--danger)' }}>{error}</p>}
      {loading && <p style={{ color: 'var(--text-muted)' }}>Loading...</p>}

      {report && !loading && (
        <>
          {/* Header */}
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 24, marginBottom: 24 }}>
            <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>{report.employee?.display_name}</h3>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              {report.employee?.email} &middot; Role: {report.employee?.role} &middot; {dateFrom} to {dateTo}
            </div>
          </div>

          {/* Summary cards */}
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 24 }}>
            {[
              { label: 'Total Calls', val: totals?.total_calls ?? 0, color: 'var(--accent)' },
              { label: 'Connected', val: totals?.connected_calls ?? 0, color: 'var(--success)' },
              { label: 'Missed', val: totals?.missed_calls ?? 0, color: 'var(--danger)' },
              { label: 'Connect Rate', val: `${connectRate}%`, color: connectRate >= 60 ? 'var(--success)' : connectRate >= 40 ? 'var(--accent)' : 'var(--danger)' },
              { label: 'Avg Duration', val: formatDuration(totals?.avg_duration_seconds ?? 0) },
              { label: 'Unique Contacts', val: totals?.unique_customers ?? 0, color: 'var(--info)' },
            ].map(s => (
              <div key={s.label} style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 20, flex: '1 1 140px' }}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 6 }}>{s.label}</div>
                <div style={{ fontSize: 26, fontWeight: 700, color: s.color || 'var(--text)' }}>{s.val}</div>
              </div>
            ))}
          </div>

          {/* Direction breakdown */}
          <div style={{ display: 'flex', gap: 16, marginBottom: 24, flexWrap: 'wrap' }}>
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 20, flex: '1 1 200px' }}>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 8 }}>Incoming</div>
              <div style={{ fontSize: 24, fontWeight: 700 }}>{totals?.incoming_calls ?? 0}</div>
            </div>
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 20, flex: '1 1 200px' }}>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 8 }}>Outgoing</div>
              <div style={{ fontSize: 24, fontWeight: 700 }}>{totals?.outgoing_calls ?? 0}</div>
            </div>
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 20, flex: '1 1 200px' }}>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 8 }}>Total Talk Time</div>
              <div style={{ fontSize: 24, fontWeight: 700 }}>{formatDuration(Number(totals?.total_duration_seconds ?? 0))}</div>
            </div>
          </div>

          {/* Disposition breakdown */}
          {report.dispositionBreakdown?.length > 0 && (
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 24, marginBottom: 24 }}>
              <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16 }}>Call Dispositions</h3>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                {report.dispositionBreakdown.map((d: any) => (
                  <div key={d.disposition} style={{ padding: '8px 16px', borderRadius: 'var(--radius)', border: '1px solid var(--border)', fontSize: 13 }}>
                    <span style={{ textTransform: 'capitalize' }}>{d.disposition.replace(/_/g, ' ')}</span>
                    <strong style={{ marginLeft: 8 }}>{d.count}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Daily table */}
          {report.dailyMetrics?.length > 0 && (
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 24 }}>
              <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16 }}>Daily Breakdown</h3>
              <table>
                <thead>
                  <tr><th>Date</th><th>Total</th><th>Connected</th><th>Missed</th><th>In</th><th>Out</th><th>Avg Duration</th><th>Contacts</th></tr>
                </thead>
                <tbody>
                  {report.dailyMetrics.map((d: any) => (
                    <tr key={d.date}>
                      <td>{d.date}</td>
                      <td>{d.total_calls}</td>
                      <td style={{ color: 'var(--success)' }}>{d.connected_calls}</td>
                      <td style={{ color: 'var(--danger)' }}>{d.missed_calls}</td>
                      <td>{d.incoming_calls}</td>
                      <td>{d.outgoing_calls}</td>
                      <td>{formatDuration(d.avg_duration_seconds)}</td>
                      <td>{d.unique_customers}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
