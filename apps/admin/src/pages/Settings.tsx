import { useEffect, useState } from 'react';
import { api } from '../api';
import { TranscriptionSettingsPanel } from '../components/TranscriptionSettingsPanel';
import { canManageTranscriptions } from '../components/transcription-display';

export function Settings() {
  const [apiKeys, setApiKeys] = useState<any[]>([]);
  const [dispositions, setDispositions] = useState<any[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getApiKeys().then(r => setApiKeys(r.data || r)).catch(() => {});
    api.getDispositions().then(r => setDispositions(r.data || r)).catch(() => {});
  }, []);

  return (
    <div>
      <h2 style={{ fontSize: 22, fontWeight: 600, marginBottom: 24 }}>Settings</h2>
      {error && <p style={{ color: 'var(--danger)', marginBottom: 12 }}>{error}</p>}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
        {canManageTranscriptions(api.getUserRole()) && <TranscriptionSettingsPanel />}
        <section style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 24 }}>
          <h3 style={{ fontSize: 16, fontWeight: 600, marginBottom: 16 }}>API Keys</h3>
          {apiKeys.length > 0 ? (
            <table>
              <thead><tr><th>Name</th><th>Key Prefix</th><th>Created</th></tr></thead>
              <tbody>
                {apiKeys.map((k: any) => (
                  <tr key={k.id}>
                    <td>{k.name || '—'}</td>
                    <td style={{ fontFamily: 'monospace' }}>{k.keyPrefix || k.key?.substring(0, 12) + '...' || '—'}</td>
                    <td style={{ color: 'var(--text-muted)' }}>{k.createdAt ? new Date(k.createdAt).toLocaleDateString() : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p style={{ color: 'var(--text-muted)', fontSize: 14 }}>No API keys created</p>
          )}
        </section>

        <section style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 24 }}>
          <h3 style={{ fontSize: 16, fontWeight: 600, marginBottom: 16 }}>Dispositions</h3>
          {dispositions.length > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {dispositions.map((d: any) => (
                <span key={d.id} style={{
                  padding: '6px 12px', borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg)', border: '1px solid var(--border)', fontSize: 13,
                }}>{d.label || d.name}</span>
              ))}
            </div>
          ) : (
            <p style={{ color: 'var(--text-muted)', fontSize: 14 }}>No dispositions configured</p>
          )}
        </section>

        <section style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 24 }}>
          <h3 style={{ fontSize: 16, fontWeight: 600, marginBottom: 12 }}>Account</h3>
          <p style={{ color: 'var(--text-muted)', fontSize: 14 }}>
            Tenant ID: <code style={{ color: 'var(--accent)' }}>{localStorage.getItem('tenant_id') || '—'}</code>
          </p>
        </section>
      </div>
    </div>
  );
}
