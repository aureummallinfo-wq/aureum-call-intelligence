import { useEffect, useState } from 'react';
import { api } from '../api';
import { Pagination } from '../components/Pagination';

const PAGE_SIZE = 25;

export function Devices() {
  const [devices, setDevices] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getDevices(PAGE_SIZE, offset).then(r => {
      setDevices(r.data || r);
      setTotal(r.total ?? (Array.isArray(r) ? r.length : 0));
    }).catch(e => setError(e.message));
  }, [offset]);

  return (
    <div>
      <h2 style={{ fontSize: 22, fontWeight: 600, marginBottom: 20 }}>Devices</h2>
      {error && <p style={{ color: 'var(--danger)', marginBottom: 12 }}>{error}</p>}
      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'hidden' }}>
        <table>
          <thead><tr><th>Device</th><th>Employee</th><th>OS</th><th>Last Seen</th><th>Status</th></tr></thead>
          <tbody>
            {devices.map((d: any) => {
              const lastSeen = d.last_seen_at || d.lastSeenAt ? new Date(d.last_seen_at || d.lastSeenAt) : null;
              const isOnline = lastSeen && (Date.now() - lastSeen.getTime()) < 300_000;
              return (
                <tr key={d.id}>
                  <td style={{ fontWeight: 500 }}>{d.device_model || d.model || d.id?.slice(0, 8) || '—'}</td>
                  <td>{d.employee_external_id || d.employeeId || '—'}</td>
                  <td style={{ color: 'var(--text-muted)' }}>{d.android_version || d.osVersion || '—'}</td>
                  <td style={{ color: 'var(--text-muted)' }}>{lastSeen ? lastSeen.toLocaleString() : '—'}</td>
                  <td><span style={{
                    display: 'inline-block', width: 8, height: 8, borderRadius: '50%',
                    background: isOnline ? 'var(--success)' : 'var(--text-muted)', marginRight: 6,
                  }} />{isOnline ? 'Online' : d.status || 'Offline'}</td>
                </tr>
              );
            })}
            {devices.length === 0 && !error && (
              <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 40 }}>No devices registered</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination total={total} limit={PAGE_SIZE} offset={offset} onPageChange={setOffset} />
    </div>
  );
}
