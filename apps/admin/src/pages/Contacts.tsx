import { useEffect, useState, FormEvent } from 'react';
import { api } from '../api';
import { Pagination } from '../components/Pagination';

const PAGE_SIZE = 25;

export function Contacts() {
  const [contacts, setContacts] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ displayName: '', phoneE164: '', company: '' });

  const load = async () => {
    try {
      const r = await api.getContacts(search || undefined, PAGE_SIZE, offset);
      setContacts(r.data || r);
      setTotal(r.total ?? (Array.isArray(r) ? r.length : 0));
    } catch (e: any) { setError(e.message); }
  };
  useEffect(() => { load(); }, [offset, search]);

  function onSearchChange(v: string) {
    setSearch(v);
    setOffset(0);
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createContact(form);
      setForm({ displayName: '', phoneE164: '', company: '' });
      setShowForm(false);
      setOffset(0);
      load();
    } catch (err: any) { setError(err.message); }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <h2 style={{ fontSize: 22, fontWeight: 600 }}>Contacts</h2>
        <div style={{ display: 'flex', gap: 12 }}>
          <input placeholder="Search contacts..." value={search} onChange={e => onSearchChange(e.target.value)}
            style={{ width: 240 }} />
          <button onClick={() => setShowForm(!showForm)} style={{ background: 'var(--accent)', color: '#000', fontWeight: 600 }}>
            {showForm ? 'Cancel' : '+ Add Contact'}
          </button>
        </div>
      </div>
      {error && <p style={{ color: 'var(--danger)', marginBottom: 12 }}>{error}</p>}
      {showForm && (
        <form onSubmit={handleCreate} style={{
          display: 'flex', gap: 12, marginBottom: 20, background: 'var(--bg-card)',
          padding: 20, borderRadius: 'var(--radius)', border: '1px solid var(--border)',
        }}>
          <input placeholder="Name" required value={form.displayName} onChange={e => setForm({ ...form, displayName: e.target.value })} style={{ flex: 1 }} />
          <input placeholder="Phone (+92...)" required value={form.phoneE164} onChange={e => setForm({ ...form, phoneE164: e.target.value })} style={{ flex: 1 }} />
          <input placeholder="Company (optional)" value={form.company} onChange={e => setForm({ ...form, company: e.target.value })} style={{ flex: 1 }} />
          <button type="submit" style={{ background: 'var(--success)', color: '#000', fontWeight: 600 }}>Create</button>
        </form>
      )}
      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'hidden' }}>
        <table>
          <thead><tr><th>Name</th><th>Phone</th><th>Company</th><th>Added</th></tr></thead>
          <tbody>
            {contacts.map((c: any) => (
              <tr key={c.id}>
                <td style={{ fontWeight: 500 }}>{c.displayName}</td>
                <td style={{ fontFamily: 'monospace', color: 'var(--text-muted)' }}>••••{c.phoneLast4 || '—'}</td>
                <td>{c.company || '—'}</td>
                <td style={{ color: 'var(--text-muted)' }}>{c.createdAt ? new Date(c.createdAt).toLocaleDateString() : '—'}</td>
              </tr>
            ))}
            {contacts.length === 0 && !error && (
              <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 40 }}>No contacts yet</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination total={total} limit={PAGE_SIZE} offset={offset} onPageChange={setOffset} />
    </div>
  );
}
