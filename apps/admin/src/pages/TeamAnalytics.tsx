import { useEffect, useState } from 'react';
import { api } from '../api';

function formatDuration(seconds: number): string {
  if (!seconds) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export function TeamAnalytics() {
  const [teams, setTeams] = useState<any[]>([]);
  const [selectedTeam, setSelectedTeam] = useState('');
  const [report, setReport] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date(); d.setDate(d.getDate() - 30); return d.toISOString().slice(0, 10);
  });
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().slice(0, 10));

  useEffect(() => { api.getTeams().then(r => setTeams(r.data || r)).catch(() => {}); }, []);

  async function loadReport(teamId: string) {
    if (!teamId) return;
    setLoading(true); setError('');
    try {
      const data = await api.getTeamDrilldown(teamId, dateFrom, dateTo);
      setReport(data);
    } catch (e: any) { setError(e.message); }
    setLoading(false);
  }

  useEffect(() => { if (selectedTeam) loadReport(selectedTeam); }, [selectedTeam, dateFrom, dateTo]);

  const statusColor: Record<string, string> = {
    interested: 'var(--success)', not_interested: 'var(--danger)', callback: 'var(--accent)',
    no_answer: 'var(--text-muted)', sale_closed: '#10b981', follow_up: 'var(--info)',
  };

  return (
    <div>
      <h2 style={{ fontSize: 22, fontWeight: 600, marginBottom: 20 }}>Team Analytics</h2>

      <div style={{ display: 'flex', gap: 12, marginBottom: 24, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={selectedTeam} onChange={e => setSelectedTeam(e.target.value)} style={{ width: 220 }}>
          <option value="">Select a team...</option>
          {teams.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} />
        <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} />
      </div>

      {error && <p style={{ color: 'var(--danger)' }}>{error}</p>}
      {loading && <p style={{ color: 'var(--text-muted)' }}>Loading...</p>}

      {report && !loading && (
        <>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 24 }}>
            {[
              { label: 'Members', val: report.team?.member_count ?? 0 },
              { label: 'Total Calls', val: report.members?.reduce((a: number, m: any) => a + m.total_calls, 0) ?? 0, color: 'var(--accent)' },
              { label: 'Connected', val: report.members?.reduce((a: number, m: any) => a + m.connected_calls, 0) ?? 0, color: 'var(--success)' },
              { label: 'Missed', val: report.members?.reduce((a: number, m: any) => a + m.missed_calls, 0) ?? 0, color: 'var(--danger)' },
            ].map(s => (
              <div key={s.label} style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 20, flex: '1 1 160px' }}>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 6 }}>{s.label}</div>
                <div style={{ fontSize: 28, fontWeight: 700, color: s.color || 'var(--text)' }}>{s.val}</div>
              </div>
            ))}
          </div>

          {/* Member breakdown */}
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 24, marginBottom: 24 }}>
            <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16 }}>Member Performance</h3>
            <table>
              <thead>
                <tr><th>Employee</th><th>Total</th><th>Connected</th><th>Missed</th><th>Avg Duration</th><th>Unique Contacts</th></tr>
              </thead>
              <tbody>
                {report.members?.map((m: any) => (
                  <tr key={m.employee_id}>
                    <td>{m.display_name || m.email}</td>
                    <td>{m.total_calls}</td>
                    <td style={{ color: 'var(--success)' }}>{m.connected_calls}</td>
                    <td style={{ color: 'var(--danger)' }}>{m.missed_calls}</td>
                    <td>{formatDuration(m.avg_duration_seconds)}</td>
                    <td>{m.unique_customers}</td>
                  </tr>
                ))}
                {(!report.members || report.members.length === 0) && (
                  <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 40 }}>No data for this period</td></tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Disposition breakdown */}
          {report.dispositionBreakdown?.length > 0 && (
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 24, marginBottom: 24 }}>
              <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16 }}>Disposition Breakdown</h3>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                {report.dispositionBreakdown.map((d: any) => (
                  <div key={d.disposition} style={{ padding: '8px 16px', borderRadius: 'var(--radius)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: statusColor[d.disposition] || 'var(--text-muted)' }} />
                    <span style={{ textTransform: 'capitalize' }}>{d.disposition.replace(/_/g, ' ')}</span>
                    <strong>{d.count}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Daily trend */}
          {report.dailyTrend?.length > 0 && (
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 24 }}>
              <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16 }}>Daily Trend</h3>
              <table>
                <thead><tr><th>Date</th><th>Total</th><th>Connected</th><th>Missed</th><th>Talk Time</th></tr></thead>
                <tbody>
                  {report.dailyTrend.map((d: any) => (
                    <tr key={d.date}>
                      <td>{d.date}</td>
                      <td>{d.total_calls}</td>
                      <td style={{ color: 'var(--success)' }}>{d.connected_calls}</td>
                      <td style={{ color: 'var(--danger)' }}>{d.missed_calls}</td>
                      <td>{formatDuration(d.total_duration_seconds)}</td>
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
