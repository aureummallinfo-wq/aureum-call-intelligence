import { useEffect, useState, FormEvent } from 'react';
import { api } from '../api';
import { Pagination } from '../components/Pagination';
import { Link } from 'react-router-dom';

const PAGE_SIZE = 25;

export function Employees() {
  const [employees, setEmployees] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ email: '', displayName: '', role: 'agent' });
  const canManage = ['owner', 'admin'].includes(localStorage.getItem('user_role') || '');
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState<{email: string; tempPassword: string} | null>(null);
  const [revealPassword, setRevealPassword] = useState(false);
  const [pairing, setPairing] = useState<{employee: string; code: string; expiresAt: string} | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!pairing) return;
    const remaining = Math.max(0, Date.parse(pairing.expiresAt) - Date.now());
    const timer = window.setTimeout(() => { setPairing(null); setNotice('Pairing code expired. Generate a new code if needed.'); }, remaining);
    return () => window.clearTimeout(timer);
  }, [pairing]);

  const load = async () => {
    try {
      const r = await api.getEmployees(PAGE_SIZE, offset);
      setEmployees(r.data || r);
      setTotal(r.total ?? (Array.isArray(r) ? r.length : 0));
    } catch (e: any) { setError(e.message); }
  };
  useEffect(() => { load(); }, [offset]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!canManage || busy) return;
    setBusy(true); setError(''); setNotice(''); setInvite(null); setRevealPassword(false);
    try {
      const result = await api.createEmployee(form);
      if (typeof result.tempPassword === 'string' && result.tempPassword) {
        setInvite({ email: result.email || form.email, tempPassword: result.tempPassword });
      } else {
        setNotice('Employee added. They can use their existing account credentials.');
      }
      setForm({ email: '', displayName: '', role: 'agent' });
      setShowForm(false);
      setOffset(0);
      load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function createPairing(employee: any) {
    if (!canManage || busy || employee.status !== 'active') return;
    setBusy(true); setError(''); setNotice(''); setPairing(null);
    try {
      const result = await api.createEnrollmentCode(employee.id);
      if (!result.code || !Number.isFinite(Date.parse(result.expiresAt))) throw new Error('Invalid pairing response.');
      setPairing({ employee: employee.display_name || employee.email, ...result });
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <h2 style={{ fontSize: 22, fontWeight: 600 }}>Employees</h2>
        {canManage && <button onClick={() => setShowForm(!showForm)} style={{ background: 'var(--accent)', color: '#000', fontWeight: 600 }}>
          {showForm ? 'Cancel' : '+ Add Employee'}
        </button>}
      </div>

      {error && <p style={{ color: 'var(--danger)', marginBottom: 12 }}>{error}</p>}
      {notice && <p role="status" style={{ color: 'var(--text-muted)', marginBottom: 12 }}>{notice}</p>}

      {canManage && invite && <section style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 20, marginBottom: 20 }} aria-label="New employee credentials">
        <h3>Employee invited</h3>
        <p style={{ color: 'var(--text-muted)', margin: '8px 0' }}>{invite.email} — transfer this temporary password securely to this employee. It will not appear again after dismissal.</p>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input aria-label="Temporary password" type={revealPassword ? 'text' : 'password'} value={invite.tempPassword} readOnly autoComplete="off" />
          <button onClick={() => setRevealPassword(value => !value)}>{revealPassword ? 'Hide' : 'Show'} password</button>
          <button onClick={() => { setInvite(null); setRevealPassword(false); }}>Dismiss</button>
        </div>
      </section>}

      {canManage && pairing && <section style={{ background: 'var(--bg-card)', border: '1px solid var(--accent)', borderRadius: 'var(--radius)', padding: 20, marginBottom: 20 }} aria-label="One-time device pairing code">
        <h3>Pair {pairing.employee}</h3>
        <p style={{ color: 'var(--text-muted)', margin: '8px 0' }}>Use on an authorized Android phone signed in as this employee. The one-use code expires at {new Date(pairing.expiresAt).toLocaleTimeString()}.</p>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <code style={{ fontSize: 20, letterSpacing: 2, color: 'var(--accent)' }}>{pairing.code}</code>
          <button onClick={() => setPairing(null)}>Dismiss</button>
          <Link to="/devices" style={{ color: 'var(--accent)' }}>View paired devices</Link>
        </div>
        <p style={{ color: 'var(--text-muted)', marginTop: 10 }}>Pairing enables call metadata sync only after local consent; audio processing requires separate authorization and supported recording hardware.</p>
      </section>}

      {canManage && showForm && (
        <form onSubmit={handleCreate} style={{
          display: 'flex', gap: 12, marginBottom: 20, background: 'var(--bg-card)',
          padding: 20, borderRadius: 'var(--radius)', border: '1px solid var(--border)',
        }}>
          <input placeholder="Email" type="email" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} style={{ flex: 1 }} />
          <input placeholder="Display Name" required value={form.displayName} onChange={e => setForm({ ...form, displayName: e.target.value })} style={{ flex: 1 }} />
          <select value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}>
            <option value="agent">Agent</option>
            <option value="manager">Manager</option>
            {localStorage.getItem('user_role') === 'owner' && <option value="admin">Admin</option>}
          </select>
          <button type="submit" disabled={busy} style={{ background: 'var(--success)', color: '#000', fontWeight: 600 }}>Create</button>
        </form>
      )}

      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'hidden' }}>
        <table>
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th>{canManage && <th>Device setup</th>}</tr></thead>
          <tbody>
            {employees.map((emp: any) => (
              <tr key={emp.id}>
                <td style={{ fontWeight: 500 }}>{emp.display_name || emp.displayName || '—'}</td>
                <td style={{ color: 'var(--text-muted)' }}>{emp.email}</td>
                <td><span style={{
                  padding: '2px 8px', borderRadius: 4, fontSize: 12, fontWeight: 600,
                  background: emp.role === 'admin' ? 'var(--accent-dim)' : emp.role === 'manager' ? 'rgba(133,183,235,0.15)' : 'rgba(93,202,165,0.15)',
                  color: emp.role === 'admin' ? 'var(--accent)' : emp.role === 'manager' ? 'var(--info)' : 'var(--success)',
                }}>{emp.role || 'agent'}</span></td>
                <td style={{ color: emp.status === 'active' ? 'var(--success)' : 'var(--text-muted)' }}>
                  {emp.status || 'active'}
                </td>
                {canManage && <td><button disabled={busy || emp.status !== 'active'} onClick={() => createPairing(emp)}>Generate pairing code</button></td>}
              </tr>
            ))}
            {employees.length === 0 && !error && (
              <tr><td colSpan={canManage ? 5 : 4} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 40 }}>No employees yet</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination total={total} limit={PAGE_SIZE} offset={offset} onPageChange={setOffset} />
    </div>
  );
}
