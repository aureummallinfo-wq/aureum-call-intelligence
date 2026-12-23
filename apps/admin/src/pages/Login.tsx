import { useState, FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, setTokens } from '../api';
const saveRole = (r: string) => localStorage.setItem('user_role', r);

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.login(email, password);
      const tenantId = res.tenant?.id || res.membership?.tenantId || res.tenantId || res.user?.tenantId;
      if (!tenantId || !res.accessToken || !res.refreshToken) throw new Error('Login response is incomplete');
      setTokens(res.accessToken, res.refreshToken, tenantId);
      saveRole(res.membership?.role || res.user?.role || res.role || 'agent');
      navigate('/');
    } catch (err: any) {
      setError(err.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--bg)',
    }}>
      <form onSubmit={handleSubmit} style={{
        width: 400, background: 'var(--bg-card)', borderRadius: 'var(--radius)',
        padding: 40, border: '1px solid var(--border)',
      }}>
        <h1 style={{ fontSize: 24, fontWeight: 700, color: 'var(--accent)', marginBottom: 4 }}>✦ Aureum</h1>
        <p style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 28 }}>Admin Dashboard</p>

        {error && <div style={{
          padding: '10px 14px', borderRadius: 'var(--radius-sm)', marginBottom: 16,
          background: 'rgba(226,75,74,0.1)', color: 'var(--danger)', fontSize: 13,
        }}>{error}</div>}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <input type="email" placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} required style={{ width: '100%' }} />
          <input type="password" placeholder="Password" value={password} onChange={e => setPassword(e.target.value)} required style={{ width: '100%' }} />
          <button type="submit" disabled={loading} style={{
            width: '100%', padding: '12px', background: 'var(--accent)', color: '#000',
            fontWeight: 600, fontSize: 15, opacity: loading ? 0.6 : 1,
          }}>
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </div>
      </form>
    </div>
  );
}
