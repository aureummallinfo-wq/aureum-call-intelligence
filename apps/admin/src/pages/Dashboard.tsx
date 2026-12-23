import { useEffect, useState } from 'react';
import { api } from '../api';

function StatCard({ label, value, color }: { label: string; value: string | number; color?: string }) {
  return (
    <div style={{
      background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)',
      padding: 24, flex: '1 1 200px',
    }}>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>{label}</div>
      <div style={{ fontSize: 32, fontWeight: 700, color: color || 'var(--text)' }}>{value}</div>
    </div>
  );
}

export function Dashboard() {
  const [stats, setStats] = useState<any>(null);
  const [range, setRange] = useState('7d');
  const [error, setError] = useState('');

  useEffect(() => {
    api.getAnalytics(range).then(setStats).catch(e => setError(e.message));
  }, [range]);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28 }}>
        <h2 style={{ fontSize: 22, fontWeight: 600 }}>Dashboard</h2>
        <select value={range} onChange={e => setRange(e.target.value)} style={{ width: 140 }}>
          <option value="1d">Today</option>
          <option value="7d">Last 7 days</option>
          <option value="30d">Last 30 days</option>
          <option value="90d">Last 90 days</option>
        </select>
      </div>

      {error && <p style={{ color: 'var(--danger)' }}>{error}</p>}

      {stats ? (
        <>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 28 }}>
            <StatCard label="Total Calls" value={stats.totalCalls ?? 0} color="var(--accent)" />
            <StatCard label="Answered" value={stats.answered ?? 0} color="var(--success)" />
            <StatCard label="Missed" value={stats.missed ?? 0} color="var(--danger)" />
            <StatCard label="Avg Duration" value={stats.avgDuration ? `${Math.round(stats.avgDuration)}s` : '—'} />
          </div>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 28 }}>
            <StatCard label="Recordings" value={stats.recordings ?? 0} color="var(--info)" />
            <StatCard label="Active Employees" value={stats.activeEmployees ?? 0} />
            <StatCard label="Devices Online" value={stats.devicesOnline ?? 0} />
            <StatCard label="Webhooks Sent" value={stats.webhooksSent ?? 0} />
          </div>

          {stats.topEmployees?.length > 0 && (
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 24 }}>
              <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16 }}>Top Employees by Call Volume</h3>
              <table>
                <thead><tr><th>Employee</th><th>Calls</th><th>Answered</th><th>Avg Duration</th></tr></thead>
                <tbody>
                  {stats.topEmployees.map((e: any) => (
                    <tr key={e.id}>
                      <td>{e.displayName || e.email}</td>
                      <td>{e.totalCalls}</td>
                      <td>{e.answered}</td>
                      <td>{e.avgDuration ? `${Math.round(e.avgDuration)}s` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : !error && (
        <p style={{ color: 'var(--text-muted)' }}>Loading...</p>
      )}
    </div>
  );
}
