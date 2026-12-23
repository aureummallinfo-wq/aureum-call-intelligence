import { useEffect, useState, FormEvent } from 'react';
import { api } from '../api';

const AVAILABLE_SCOPES = ['calls:read', 'calls:write', 'contacts:read', 'contacts:write', 'recordings:read', 'webhooks:manage', 'analytics:read'];

export function ApiKeys() {
  const [keys, setKeys] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['calls:read']);
  const [newKey, setNewKey] = useState<string | null>(null);

  const load = () => api.listApiKeys().then(r => setKeys(r.data || r)).catch(e => setError(e.message));
  useEffect(() => { load(); }, []);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (scopes.length === 0) { setError('Select at least one scope'); return; }
    try {
      const result = await api.createApiKey({ name, scopes });
      setNewKey(result.key);
      setName(''); setScopes(['calls:read']); setShowForm(false);
      load();
    } catch (err: any) { setError(err.message); }
  }

  async function handleRevoke(id: string) {
    if (!confirm('Revoke this API key? This cannot be undone.')) return;
    try { await api.revokeApiKey(id); load(); } catch (err: any) { setError(err.message); }
  }

  function toggleScope(scope: string) {
    setScopes(prev => prev.includes(scope) ? prev.filter(s => s !== scope) : [...prev, scope]);
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <h2 style={{ fontSize: 22, fontWeight: 600 }}>API Keys</h2>
        <button onClick={() => { setShowForm(!showForm); setNewKey(null); }} style={{ background: 'var(--accent)', color: '#000', fontWeight: 600 }}>
          {showForm ? 'Cancel' : '+ New API Key'}
        </button>
      </div>

      {error && <p style={{ color: 'var(--danger)', marginBottom: 12 }}>{error}</p>}

      {newKey && (
        <div style={{
          background: 'var(--bg-card)', border: '2px solid var(--success)', borderRadius: 'var(--radius)',
          padding: 20, marginBottom: 20,
        }}>
          <div style={{ fontWeight: 600, color: 'var(--success)', marginBottom: 8 }}>API Key Created</div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 8 }}>
            Copy this key now — it will not be shown again.
          </div>
          <code style={{
            display: 'block', padding: 12, background: 'var(--bg)', borderRadius: 4,
            fontFamily: 'monospace', fontSize: 13, wordBreak: 'break-all', userSelect: 'all',
          }}>{newKey}</code>
        </div>
      )}

      {showForm && (
        <form onSubmit={handleCreate} style={{
          display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 20, background: 'var(--bg-card)',
          padding: 20, borderRadius: 'var(--radius)', border: '1px solid var(--border)',
        }}>
          <input placeholder="Key name (e.g. CRM Integration)" required value={name} onChange={e => setName(e.target.value)} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Scopes</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {AVAILABLE_SCOPES.map(scope => (
                <label key={scope} style={{
                  display: 'flex', alignItems: 'center', gap: 4, padding: '4px 10px',
                  borderRadius: 4, border: '1px solid var(--border)', cursor: 'pointer', fontSize: 13,
                  background: scopes.includes(scope) ? 'var(--accent)' : 'transparent',
                  color: scopes.includes(scope) ? '#000' : 'var(--text)',
                }}>
                  <input type="checkbox" checked={scopes.includes(scope)} onChange={() => toggleScope(scope)}
                    style={{ display: 'none' }} />
                  {scope}
                </label>
              ))}
            </div>
          </div>
          <button type="submit" style={{ background: 'var(--success)', color: '#000', fontWeight: 600, alignSelf: 'flex-start' }}>
            Create Key
          </button>
        </form>
      )}

      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'hidden' }}>
        <table>
          <thead><tr><th>Name</th><th>Prefix</th><th>Scopes</th><th>Status</th><th>Last Used</th><th></th></tr></thead>
          <tbody>
            {keys.map((k: any) => (
              <tr key={k.id}>
                <td style={{ fontWeight: 600 }}>{k.name}</td>
                <td style={{ fontFamily: 'monospace', fontSize: 13 }}>{k.key_prefix}...</td>
                <td style={{ fontSize: 12 }}>
                  {(Array.isArray(k.scopes) ? k.scopes : JSON.parse(k.scopes || '[]')).join(', ')}
                </td>
                <td style={{ color: k.status === 'active' ? 'var(--success)' : 'var(--danger)' }}>
                  {k.status}
                </td>
                <td style={{ fontSize: 13 }}>{k.last_used_at ? new Date(k.last_used_at).toLocaleDateString() : 'Never'}</td>
                <td>
                  {k.status === 'active' && (
                    <button onClick={() => handleRevoke(k.id)} style={{
                      background: 'transparent', color: 'var(--danger)', fontSize: 12, padding: '4px 8px', border: '1px solid var(--border)',
                    }}>Revoke</button>
                  )}
                </td>
              </tr>
            ))}
            {keys.length === 0 && !error && (
              <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 40 }}>No API keys created</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
