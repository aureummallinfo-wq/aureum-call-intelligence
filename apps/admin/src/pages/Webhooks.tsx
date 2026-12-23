import { useEffect, useState, FormEvent } from 'react';
import { api } from '../api';

export function Webhooks() {
  const [webhooks, setWebhooks] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ url: '', events: 'call.accepted', description: '' });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<any[]>([]);
  const [deliveriesTotal, setDeliveriesTotal] = useState(0);

  const load = () => api.getWebhooks().then(r => setWebhooks(r.data || r)).catch(e => setError(e.message));
  useEffect(() => { load(); }, []);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createWebhook({
        url: form.url,
        events: form.events.split(',').map(s => s.trim()),
        description: form.description || undefined,
      });
      setForm({ url: '', events: 'call.accepted', description: '' });
      setShowForm(false);
      load();
    } catch (err: any) { setError(err.message); }
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this webhook?')) return;
    try { await api.deleteWebhook(id); load(); } catch (err: any) { setError(err.message); }
  }

  async function toggleDeliveries(endpointId: string) {
    if (expandedId === endpointId) { setExpandedId(null); return; }
    setExpandedId(endpointId);
    try {
      const data = await api.getWebhookDeliveries(endpointId);
      setDeliveries(data.deliveries || []);
      setDeliveriesTotal(data.total || 0);
    } catch (err: any) { setError(err.message); }
  }

  async function handleRetry(endpointId: string, deliveryId: string) {
    try {
      await api.retryWebhookDelivery(endpointId, deliveryId);
      const data = await api.getWebhookDeliveries(endpointId);
      setDeliveries(data.deliveries || []);
    } catch (err: any) { setError(err.message); }
  }

  const statusBadge = (status: string) => {
    const colors: Record<string, string> = {
      delivered: 'var(--success)', pending: 'var(--accent)', retrying: 'var(--warning, #f59e0b)', failed: 'var(--danger)',
    };
    return <span style={{ color: colors[status] || 'var(--text-muted)', fontWeight: 600, fontSize: 12, textTransform: 'uppercase' }}>{status}</span>;
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <h2 style={{ fontSize: 22, fontWeight: 600 }}>Webhooks</h2>
        <button onClick={() => setShowForm(!showForm)} style={{ background: 'var(--accent)', color: '#000', fontWeight: 600 }}>
          {showForm ? 'Cancel' : '+ New Webhook'}
        </button>
      </div>
      {error && <p style={{ color: 'var(--danger)', marginBottom: 12 }}>{error}</p>}
      {showForm && (
        <form onSubmit={handleCreate} style={{
          display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 20, background: 'var(--bg-card)',
          padding: 20, borderRadius: 'var(--radius)', border: '1px solid var(--border)',
        }}>
          <input placeholder="Webhook URL (https://...)" type="url" required value={form.url} onChange={e => setForm({ ...form, url: e.target.value })} />
          <input placeholder="Events (comma-separated)" value={form.events} onChange={e => setForm({ ...form, events: e.target.value })} />
          <input placeholder="Description (optional)" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
          <button type="submit" style={{ background: 'var(--success)', color: '#000', fontWeight: 600, alignSelf: 'flex-start' }}>Create Webhook</button>
        </form>
      )}
      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'hidden' }}>
        <table>
          <thead><tr><th>URL</th><th>Events</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {webhooks.map((w: any) => (
              <>
                <tr key={w.id}>
                  <td style={{ fontFamily: 'monospace', fontSize: 13 }}>{w.url}</td>
                  <td>{Array.isArray(w.events) ? w.events.join(', ') : w.events || '—'}</td>
                  <td style={{ color: w.status === 'active' ? 'var(--success)' : 'var(--text-muted)' }}>
                    {w.status || 'active'}
                  </td>
                  <td style={{ display: 'flex', gap: 8 }}>
                    <button onClick={() => toggleDeliveries(w.id)} style={{
                      background: 'transparent', color: 'var(--accent)', fontSize: 12, padding: '4px 8px', border: '1px solid var(--border)',
                    }}>{expandedId === w.id ? 'Hide' : 'Deliveries'}</button>
                    <button onClick={() => handleDelete(w.id)} style={{
                      background: 'transparent', color: 'var(--danger)', fontSize: 12, padding: '4px 8px', border: '1px solid var(--border)',
                    }}>Delete</button>
                  </td>
                </tr>
                {expandedId === w.id && (
                  <tr key={`${w.id}-deliveries`}>
                    <td colSpan={4} style={{ padding: 0 }}>
                      <div style={{ padding: 16, background: 'var(--bg)', borderTop: '1px solid var(--border)' }}>
                        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
                          Delivery History ({deliveriesTotal} total)
                        </div>
                        <table style={{ fontSize: 13 }}>
                          <thead><tr><th>Event</th><th>Status</th><th>Attempts</th><th>Response</th><th>Created</th><th></th></tr></thead>
                          <tbody>
                            {deliveries.map((d: any) => (
                              <tr key={d.id}>
                                <td>{d.event_type}</td>
                                <td>{statusBadge(d.status)}</td>
                                <td>{d.attempt}</td>
                                <td>{d.response_status || '—'}</td>
                                <td>{new Date(d.created_at).toLocaleString()}</td>
                                <td>
                                  {d.status === 'failed' && (
                                    <button onClick={() => handleRetry(w.id, d.id)} style={{
                                      background: 'var(--accent)', color: '#000', fontSize: 11, padding: '2px 8px', border: 'none', borderRadius: 4, cursor: 'pointer',
                                    }}>Retry</button>
                                  )}
                                </td>
                              </tr>
                            ))}
                            {deliveries.length === 0 && (
                              <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 20 }}>No deliveries yet</td></tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </td>
                  </tr>
                )}
              </>
            ))}
            {webhooks.length === 0 && !error && (
              <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 40 }}>No webhooks configured</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
