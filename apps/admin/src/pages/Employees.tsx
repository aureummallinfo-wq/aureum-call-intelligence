import { useEffect, useState, FormEvent } from 'react';
import { api } from '../api';
import { Pagination } from '../components/Pagination';

const PAGE_SIZE = 25;

export function Employees() {
  const [employees, setEmployees] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ email: '', displayName: '', role: 'agent' });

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
    try {
      await api.createEmployee(form);
      setForm({ email: '', displayName: '', role: 'agent' });
      setShowForm(false);
      setOffset(0);
      load();
    } catch (err: any) { setError(err.message); }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <h2 style={{ fontSize: 22, fontWeight: 600 }}>Employees</h2>
        <button onClick={() => setShowForm(!showForm)} style={{ background: 'var(--accent)', color: '#000', fontWeight: 600 }}>
          {showForm ? 'Cancel' : '+ Add Employee'}
        </button>
      </div>

      {error && <p style={{ color: 'var(--danger)', marginBottom: 12 }}>{error}</p>}

      {showForm && (
        <form onSubmit={handleCreate} style={{
          display: 'flex', gap: 12, marginBottom: 20, background: 'var(--bg-card)',
          padding: 20, borderRadius: 'var(--radius)', border: '1px solid var(--border)',
        }}>
          <input placeholder="Email" type="email" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} style={{ flex: 1 }} />
          <input placeholder="Display Name" required value={form.displayName} onChange={e => setForm({ ...form, displayName: e.target.value })} style={{ flex: 1 }} />
          <select value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}>
            <option value="agent">Agent</option>
            <option value="manager">Manager</option>
            <option value="admin">Admin</option>
          </select>
          <button type="submit" style={{ background: 'var(--success)', color: '#000', fontWeight: 600 }}>Create</button>
        </form>
      )}

      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'hidden' }}>
        <table>
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th></tr></thead>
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
              </tr>
            ))}
            {employees.length === 0 && !error && (
              <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 40 }}>No employees yet</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination total={total} limit={PAGE_SIZE} offset={offset} onPageChange={setOffset} />
    </div>
  );
}
