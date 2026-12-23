import { useEffect, useState, FormEvent } from 'react';
import { api } from '../api';

export function Teams() {
  const canManage = ['owner', 'admin'].includes(api.getUserRole() ?? '');
  const [teams, setTeams] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');

  const load = () => api.getTeams().then(r => setTeams(r.data || r)).catch(e => setError(e.message));
  useEffect(() => { load(); }, []);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createTeam({ name });
      setName('');
      setShowForm(false);
      load();
    } catch (err: any) { setError(err.message); }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <h2 style={{ fontSize: 22, fontWeight: 600 }}>Teams</h2>
        {canManage && <button onClick={() => setShowForm(!showForm)} style={{ background: 'var(--accent)', color: '#000', fontWeight: 600 }}>
          {showForm ? 'Cancel' : '+ New Team'}
        </button>}
      </div>
      {error && <p style={{ color: 'var(--danger)', marginBottom: 12 }}>{error}</p>}
      {canManage && showForm && (
        <form onSubmit={handleCreate} style={{
          display: 'flex', gap: 12, marginBottom: 20, background: 'var(--bg-card)',
          padding: 20, borderRadius: 'var(--radius)', border: '1px solid var(--border)',
        }}>
          <input placeholder="Team name" required value={name} onChange={e => setName(e.target.value)} style={{ flex: 1 }} />
          <button type="submit" style={{ background: 'var(--success)', color: '#000', fontWeight: 600 }}>Create</button>
        </form>
      )}
      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'hidden' }}>
        <table>
          <thead><tr><th>Team</th><th>Members</th><th>Created</th></tr></thead>
          <tbody>
            {teams.map((t: any) => (
              <tr key={t.id}>
                <td style={{ fontWeight: 500 }}>{t.name}</td>
                <td>{t.memberCount ?? t.members?.length ?? '—'}</td>
                <td style={{ color: 'var(--text-muted)' }}>{t.createdAt ? new Date(t.createdAt).toLocaleDateString() : '—'}</td>
              </tr>
            ))}
            {teams.length === 0 && !error && (
              <tr><td colSpan={3} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 40 }}>No teams yet</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
