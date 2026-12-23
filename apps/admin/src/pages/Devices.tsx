import { useEffect, useState } from 'react';
import { api } from '../api';
import { Pagination } from '../components/Pagination';
import { Link } from 'react-router-dom';

const PAGE_SIZE = 25;

export function Devices() {
  const [devices, setDevices] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState('');
  const canManage = ['owner', 'admin'].includes(localStorage.getItem('user_role') || '');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    api.getDevices(PAGE_SIZE, offset).then(r => {
      setDevices(r.data || r);
      setTotal(r.total ?? (Array.isArray(r) ? r.length : 0));
    }).catch(e => setError(e.message));
  };
  useEffect(() => {
    setConfirmId(null);
    load();
  }, [offset]);

  async function revoke(id: string) {
    if (!canManage || busy || confirmId !== id) return;
    setError(''); setBusy(true);
    try {
      await api.revokeDevice(id);
      setConfirmId(null); load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <div>
      <h2 style={{ fontSize: 22, fontWeight: 600, marginBottom: 20 }}>Devices</h2>
      {canManage && <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 16, marginBottom: 16 }}>
        <h3 style={{ fontSize: 16, marginBottom: 8 }}>Connect an authorized Android phone</h3>
        <p style={{ color: 'var(--text-muted)', marginBottom: 12 }}>Generate an employee-specific, one-time code, then sign in on that employee's phone and complete the in-app consent and pairing steps.</p>
        <Link to="/employees" style={{ color: 'var(--accent)', fontWeight: 600 }}>Go to Employees to generate a code</Link>
      </div>}
      {error && <p style={{ color: 'var(--danger)', marginBottom: 12 }}>{error}</p>}
      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'hidden' }}>
        <table>
          <thead><tr><th>Device</th><th>Employee</th><th>OS</th><th>Last Seen</th><th>Status</th>{canManage && <th>Access</th>}</tr></thead>
          <tbody>
            {devices.map((d: any) => {
              const lastSeen = d.last_seen_at || d.lastSeenAt ? new Date(d.last_seen_at || d.lastSeenAt) : null;
              const active = d.status === 'healthy' || d.status === 'warning';
              const isOnline = active && lastSeen && (Date.now() - lastSeen.getTime()) < 300_000;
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
                  {canManage && <td>{active && (confirmId === d.id ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <span style={{ color: 'var(--text-muted)', width: '100%' }}>Block future uploads? Existing records stay.</span>
                    <button disabled={busy} onClick={() => revoke(d.id)} style={{ color: 'var(--danger)' }}>Confirm revoke</button>
                    <button disabled={busy} onClick={() => setConfirmId(null)}>Cancel</button>
                  </div> : <button disabled={busy} onClick={() => setConfirmId(d.id)}>Revoke device</button>)}</td>}
                </tr>
              );
            })}
            {devices.length === 0 && !error && (
              <tr><td colSpan={canManage ? 6 : 5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 40 }}>No devices registered</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination total={total} limit={PAGE_SIZE} offset={offset} onPageChange={setOffset} />
    </div>
  );
}
