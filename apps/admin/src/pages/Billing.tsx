import { useEffect, useState } from 'react';
import { api } from '../api';

interface Plan {
  name: string;
  displayName: string;
  priceMonthly: number;
  currency: string;
  limits: Record<string, number>;
  features: string[];
}
interface Subscription {
  planName: string;
  planDisplayName: string;
  status: string;
  billingCycle: string;
  createdAt: string;
}

export function Billing() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [sub, setSub] = useState<Subscription | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    Promise.all([
      api.getPlans(),
      api.getSubscription(),
    ]).then(([p, s]) => {
      setPlans(Array.isArray(p) ? p : []);
      setSub(s);
    }).catch(() => setError(true)).finally(() => setLoading(false));
  }, []);

  if (loading) return <div style={{ padding: 32 }}>Loading billing...</div>;
  if (error) return <div role="alert" style={{ padding: 32 }}>Billing information is temporarily unavailable. Refresh the page to try again.</div>;

  return (
    <div style={{ padding: 32, maxWidth: 900 }}>
      <h1 style={{ fontSize: 24, fontWeight: 600, marginBottom: 8 }}>Billing</h1>

      {sub && (
        <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 12, padding: 20, marginBottom: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <span style={{ fontSize: 18, fontWeight: 600 }}>{sub.planDisplayName}</span>
              <span style={{ marginLeft: 8, padding: '2px 8px', background: '#22c55e', color: '#fff', borderRadius: 6, fontSize: 12 }}>{sub.status}</span>
            </div>
          </div>
          <div style={{ marginTop: 12, fontSize: 13, color: '#666' }}>
            Billing cycle: {sub.billingCycle} - Since {new Date(sub.createdAt).toLocaleDateString()}
          </div>
        </div>
      )}

      <h2 style={{ fontSize: 16, fontWeight: 500, marginBottom: 12 }}>Available plans</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16 }}>
        {plans.map(plan => (
          <div key={plan.name} style={{
            border: sub?.planName === plan.name ? '2px solid #D4AF37' : '1px solid #e5e7eb',
            borderRadius: 12, padding: 20, background: '#fff',
          }}>
            <div style={{ fontSize: 18, fontWeight: 600 }}>{plan.displayName}</div>
            <div style={{ fontSize: 24, fontWeight: 700, margin: '8px 0' }}>
              {plan.name === 'enterprise' && plan.priceMonthly === 0 ? 'Custom pricing' : <>{plan.currency} {plan.priceMonthly.toLocaleString()}<span style={{ fontSize: 13, fontWeight: 400, color: '#888' }}>/mo</span></>}
            </div>
            <ul style={{ fontSize: 13, color: '#555', paddingLeft: 16, marginBottom: 16 }}>
              <li style={{ marginBottom: 4 }}>{plan.limits.maxEmployees === -1 ? 'Unlimited' : plan.limits.maxEmployees} employees</li>
              <li style={{ marginBottom: 4 }}>{plan.limits.maxDevices === -1 ? 'Unlimited' : plan.limits.maxDevices} devices</li>
              {plan.features.map(f => <li key={f} style={{ marginBottom: 4 }}>{f.replace(/_/g, ' ')}</li>)}
            </ul>
            {sub?.planName === plan.name && (
              <div style={{ textAlign: 'center', color: '#22c55e', fontWeight: 500, fontSize: 13 }}>Current plan</div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default Billing;
