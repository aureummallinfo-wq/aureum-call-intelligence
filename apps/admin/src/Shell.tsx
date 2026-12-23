import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { clearTokens } from './api';

type NavItem = { to: string; label: string; icon: string; roles?: string[] };

const nav: NavItem[] = [
  // Dedicated transcript management is scoped server-side to the authorized staff role.
  { to: '/', label: 'Dashboard', icon: '📊' },
  { to: '/calls', label: 'Calls', icon: '📞' },
  { to: '/employees', label: 'Employees', icon: '👥', roles: ['owner', 'admin', 'manager'] },
  { to: '/teams', label: 'Teams', icon: '🏢', roles: ['owner', 'admin', 'manager'] },
  { to: '/contacts', label: 'Contacts', icon: '📇' },
  { to: '/devices', label: 'Devices', icon: '📱', roles: ['owner', 'admin'] },
  { to: '/team-analytics', label: 'Team Analytics', icon: '📈', roles: ['owner', 'admin', 'manager'] },
  { to: '/reports', label: 'Reports', icon: '📋', roles: ['owner', 'admin', 'manager'] },
  { to: '/webhooks', label: 'Webhooks', icon: '🔗', roles: ['owner', 'admin'] },
  { to: '/api-keys', label: 'API Keys', icon: '🔑', roles: ['owner', 'admin'] },
  { to: '/billing', label: 'Billing', icon: '💳', roles: ['owner', 'admin'] },
  { to: '/tenants', label: 'Tenants', icon: '🏗️', roles: ['owner'] },
  { to: '/settings', label: 'Settings', icon: '⚙️' },
];

function getRole(): string {
  return localStorage.getItem('user_role') || 'agent';
}

export function Shell() {
  const navigate = useNavigate();
  const role = getRole();
  const visibleNav = nav.filter(n => !n.roles || n.roles.includes(role));

  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      <aside style={{
        width: 240, flexShrink: 0, background: 'var(--bg-card)', borderRight: '1px solid var(--border)',
        display: 'flex', flexDirection: 'column', padding: '24px 0',
      }}>
        <div style={{ padding: '0 20px 24px', borderBottom: '1px solid var(--border)' }}>
          <h1 style={{ fontSize: 18, fontWeight: 700, color: 'var(--accent)' }}>✦ Aureum</h1>
          <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>Call Intelligence</p>
          <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2, textTransform: 'capitalize' }}>{role}</p>
        </div>
        <nav style={{ flex: 1, padding: '12px 8px', display: 'flex', flexDirection: 'column', gap: 2 }}>
          {visibleNav.map(n => (
            <div key={n.to}>
            <NavLink to={n.to} end={n.to === '/' || n.to === '/calls'} style={({ isActive }) => ({
              display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px',
              borderRadius: 'var(--radius-sm)', fontSize: 14, fontWeight: 500,
              color: isActive ? 'var(--accent)' : 'var(--text-muted)',
              background: isActive ? 'var(--accent-dim)' : 'transparent',
            })}>
              <span>{n.icon}</span> {n.label}
            </NavLink>
            {n.to === '/calls' && ['owner', 'admin', 'manager', 'agent'].includes(role) && (
              <NavLink to="/calls/transcriptions" end style={({ isActive }) => ({
                display: 'block', marginLeft: 27, padding: '8px 12px', borderLeft: '1px solid var(--border)',
                borderRadius: '0 var(--radius-sm) var(--radius-sm) 0', fontSize: 13, fontWeight: 500,
                color: isActive ? 'var(--accent)' : 'var(--text-muted)', background: isActive ? 'var(--accent-dim)' : 'transparent',
              })}>Transcriptions</NavLink>
            )}
            </div>
          ))}
        </nav>
        <div style={{ padding: '12px 8px' }}>
          <button onClick={() => { clearTokens(); localStorage.removeItem('user_role'); navigate('/login'); }} style={{
            width: '100%', background: 'transparent', color: 'var(--danger)', border: '1px solid var(--border)',
          }}>Logout</button>
        </div>
      </aside>
      <main style={{ flex: 1, minWidth: 0, padding: 32, overflowY: 'auto', maxHeight: '100vh' }}>
        <Outlet />
      </main>
    </div>
  );
}
