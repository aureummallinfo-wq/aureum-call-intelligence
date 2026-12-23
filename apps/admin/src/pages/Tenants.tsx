import { useEffect, useState } from 'react';
import { api } from '../api';

interface Tenant { id: string; name: string; slug: string; created_at: string; status: string }

export function Tenants() {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.getTenants().then(data => {
      setTenants(Array.isArray(data) ? data : data?.rows || []);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, []);

  if (loading) return <div style={{ padding: 32 }}>Loading tenants...</div>;

  return (
    <div style={{ padding: 32, maxWidth: 900 }}>
      <h1 style={{ fontSize: 24, fontWeight: 600, marginBottom: 24 }}>Tenants</h1>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
        <thead>
          <tr style={{ borderBottom: '2px solid #e5e7eb', textAlign: 'left' }}>
            <th style={{ padding: '8px 12px' }}>Name</th>
            <th style={{ padding: '8px 12px' }}>Slug</th>
            <th style={{ padding: '8px 12px' }}>Status</th>
            <th style={{ padding: '8px 12px' }}>Created</th>
          </tr>
        </thead>
        <tbody>
          {tenants.map(t => (
            <tr key={t.id} style={{ borderBottom: '1px solid #f0f0f0' }}>
              <td style={{ padding: '10px 12px', fontWeight: 500 }}>{t.name}</td>
              <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontSize: 12, color: '#888' }}>{t.slug}</td>
              <td style={{ padding: '10px 12px' }}>
                <span style={{
                  padding: '2px 8px', borderRadius: 6, fontSize: 12, fontWeight: 500,
                  background: t.status === 'active' ? '#dcfce7' : '#fef2f2',
                  color: t.status === 'active' ? '#16a34a' : '#dc2626',
                }}>{t.status || 'active'}</span>
              </td>
              <td style={{ padding: '10px 12px', color: '#888' }}>{new Date(t.created_at).toLocaleDateString()}</td>
            </tr>
          ))}
          {tenants.length === 0 && (
            <tr><td colSpan={4} style={{ padding: 24, textAlign: 'center', color: '#888' }}>No tenants found</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export default Tenants;
