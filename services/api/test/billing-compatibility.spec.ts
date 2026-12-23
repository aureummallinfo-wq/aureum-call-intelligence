import { ForbiddenException, BadRequestException } from '@nestjs/common';
import { Pool } from 'pg';
import { BillingService } from '../src/billing/billing.service';
import { BillingController } from '../src/billing/billing.controller';
import { PaymentsService } from '../src/payments/payments.service';
import { DatabaseService } from '../src/database/database.service';
import { EmailService } from '../src/email/email.service';
import { seedFirstTenant } from '../src/scripts/seed-first-tenant';

const tenantId = '00000000-0000-4000-8000-000000000001';
const userId = '00000000-0000-4000-8000-000000000002';
const plan = {
  id: 'plan-id', name: 'starter', displayName: 'Starter', priceMonthlyCents: 500000, currency: 'PKR',
  maxEmployees: 10, maxDevices: 10, maxApiKeys: 2, featureFlags: { webhooks: false, api_access: true }, sortOrder: 2,
};
const result = (rows: any[]) => ({ rows, rowCount: rows.length });

function makeDb() {
  const client = { query: jest.fn(), release: jest.fn() };
  const database = {
    query: jest.fn(),
    inTenantTransaction: jest.fn((_tenantId: string, work: (c: any) => unknown) => work(client)),
  };
  return { client, database, service: new BillingService(database as unknown as DatabaseService) };
}

describe('Billing schema and tenant boundary', () => {
  it('projects authoritative cents, numeric limits and enabled feature list', async () => {
    const { service, database } = makeDb();
    database.query.mockResolvedValue(result([plan]));
    const [row] = await service.getPlans();
    expect(row).toMatchObject({ priceMonthlyCents: 500000, priceMonthly: 5000, priceYearly: null, features: ['api_access'], limits: { maxEmployees: 10, maxDevices: 10, maxApiKeys: 2 } });
    expect(database.query.mock.calls[0][0]).toContain("p.status = 'active'");
    expect(database.query.mock.calls[0][0]).not.toMatch(/\bis_active\b|\bprice_yearly\b/);
  });

  it('uses JWT tenant on subscription endpoints, and tenant-scoped SQL', async () => {
    const { service, client, database } = makeDb();
    client.query.mockResolvedValue(result([{ ...plan, status: 'active', billingCycle: 'monthly', periodEnd: new Date(2099, 1, 1) }]));
    const controller = new BillingController(service);
    expect(await controller.getSubscription({ sub: userId, tenantId, role: 'owner', membershipId: 'm' })).toMatchObject({ planName: 'starter', billingCycle: 'monthly' });
    expect(database.inTenantTransaction).toHaveBeenCalledWith(tenantId, expect.any(Function));
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('s.tenant_id = $1'), [tenantId]);
  });

  it('denies direct paid activation and a zero API key limit', async () => {
    const { service, client, database } = makeDb();
    await expect(service.createSubscription(tenantId, 'enterprise')).rejects.toBeInstanceOf(ForbiddenException);
    expect(database.inTenantTransaction).not.toHaveBeenCalled();
    client.query.mockResolvedValueOnce(result([])).mockResolvedValueOnce(result([{ c: 0 }]));
    await expect(service.checkLimit(tenantId, 'api_keys')).resolves.toEqual({ allowed: false, current: 0, limit: 0 });
  });

  it('uses the real usage_ledger feature column', async () => {
    const { service, client } = makeDb();
    client.query.mockResolvedValueOnce(result([])).mockResolvedValueOnce(result([{ metric: 'calls', total: 5 }]));
    await service.recordUsage(tenantId, 'calls', 5);
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('(tenant_id, feature, quantity'), [tenantId, 'calls', 5]);
    expect(await service.getUsage(tenantId)).toEqual({ calls: 5 });
  });
});

describe('Payment compatibility', () => {
  let oldSecret: string | undefined;
  let oldPrice: string | undefined;
  beforeEach(() => {
    oldSecret = process.env.STRIPE_WEBHOOK_SECRET;
    oldPrice = process.env.STRIPE_PRICE_STARTER_MONTHLY;
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_dummy_unittest';
    process.env.STRIPE_PRICE_STARTER_MONTHLY = 'price_dummy_unittest';
  });
  afterEach(() => {
    if (oldSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = oldSecret;
    if (oldPrice === undefined) delete process.env.STRIPE_PRICE_STARTER_MONTHLY;
    else process.env.STRIPE_PRICE_STARTER_MONTHLY = oldPrice;
  });

  function fixture() {
    const { database, client } = makeDb();
    const email = { sendBillingReceipt: jest.fn().mockResolvedValue(undefined) };
    const payments = new PaymentsService(database as unknown as DatabaseService, email as unknown as EmailService);
    const stripe = { checkout: { sessions: { create: jest.fn().mockResolvedValue({ id: 'cs_mock', url: 'https://checkout.example' }) } }, webhooks: { constructEvent: jest.fn() } };
    (payments as any).stripe = stripe;
    return { payments, stripe, client, database, email };
  }

  it('resolves lower-case plan and verified membership email for checkout', async () => {
    const { payments, stripe, client } = fixture();
    client.query.mockResolvedValueOnce(result([{ id: 'plan-id', name: 'starter' }])).mockResolvedValueOnce(result([{ email: 'owner@example.test' }])).mockResolvedValueOnce(result([]));
    await payments.createCheckoutSession({ tenantId, userId, planName: 'Starter', billingCycle: 'monthly', successUrl: 'https://example.test/success', cancelUrl: 'https://example.test/cancel' });
    expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(expect.objectContaining({ customer_email: 'owner@example.test', line_items: [{ price: 'price_dummy_unittest', quantity: 1 }] }));
    expect(client.query.mock.calls[0][0]).not.toContain(' limits ');
  });

  it('rejects invalid webhook signatures before tenant writes', async () => {
    const { payments, stripe, database } = fixture();
    stripe.webhooks.constructEvent.mockImplementation(() => { throw new Error('bad signature'); });
    await expect(payments.handleWebhook(Buffer.from('{}'), 'invalid')).rejects.toBeInstanceOf(BadRequestException);
    expect(database.inTenantTransaction).not.toHaveBeenCalled();
  });

  it('activates only a paid checkout, using plan_id and current_period_end', async () => {
    const { payments, stripe, client, database } = fixture();
    const session = { metadata: { tenantId, planName: 'starter', billingCycle: 'monthly' }, mode: 'subscription', payment_status: 'unpaid', subscription: 'sub_test', customer: 'cus_test' };
    stripe.webhooks.constructEvent.mockReturnValue({ type: 'checkout.session.completed', data: { object: session } });
    await payments.handleWebhook(Buffer.from('{}'), 'test');
    expect(database.inTenantTransaction).not.toHaveBeenCalled();
    session.payment_status = 'paid';
    client.query.mockResolvedValueOnce(result([{ id: 'plan-id' }])).mockResolvedValueOnce(result([]));
    await payments.handleWebhook(Buffer.from('{}'), 'test');
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('plan_id, billing_cycle'), [tenantId, 'plan-id', 'monthly', 'sub_test', 'cus_test']);
    expect(client.query.mock.calls[1][0]).toContain('current_period_end');
  });

  it('cancellation resolves tenant by verified subscription ID and uses valid cancelled status', async () => {
    const { payments, stripe, database, client } = fixture();
    stripe.webhooks.constructEvent.mockReturnValue({ type: 'customer.subscription.deleted', data: { object: { id: 'sub_test' } } });
    database.query.mockResolvedValue(result([{ tenant_id: tenantId }]));
    await payments.handleWebhook(Buffer.from('{}'), 'test');
    expect(database.query).toHaveBeenCalledWith(expect.stringContaining('billing_stripe_tenant($1)'), ['sub_test']);
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining("status = 'cancelled'"), [tenantId, 'sub_test']);
  });
});

describe('Idempotent first-tenant provisioning', () => {
  const options = { email: 'OWNER@example.test ', password: 'not-a-production-secret', tenantName: 'Test Workspace', displayName: 'Owner', planName: 'enterprise' };
  function fixture() {
    const client = { query: jest.fn(), release: jest.fn() };
    const pool = { connect: jest.fn().mockResolvedValue(client) } as unknown as Pool;
    return { client, pool };
  }

  it('creates verified owner, workspace settings and the requested active subscription atomically', async () => {
    const { client, pool } = fixture();
    client.query.mockImplementation((sql: string) => {
      if (sql.includes('SELECT id FROM plans')) return result([{ id: 'plan-id' }]);
      if (sql.includes('SELECT id FROM users')) return result([]);
      if (sql.includes('INSERT INTO users')) return result([{ id: userId }]);
      return result([]);
    });
    const created = await seedFirstTenant(pool, options);
    expect(created).toMatchObject({ created: true, userId });
    const userInsert = client.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO users'))!;
    expect(userInsert[0]).toContain('email_verified_at, email_verified');
    expect(userInsert[0]).toContain('now(), true');
    expect(userInsert[1][0]).toBe('owner@example.test');
    expect(userInsert[1][1]).not.toBe(options.password);
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO subscriptions'), [created.tenantId, 'plan-id']);
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO tenant_settings'), [created.tenantId]);
    expect(client.query).toHaveBeenLastCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalled();
  });

  it('skips conflicting credentials only after confirming the exact tenant/plan', async () => {
    const { client, pool } = fixture();
    client.query.mockImplementation((sql: string) => {
      if (sql.includes('SELECT id FROM plans')) return result([{ id: 'plan-id' }]);
      if (sql.includes('SELECT id FROM users')) return result([{ id: userId }]);
      if (sql.includes('FROM tenants t JOIN memberships')) return result([{ id: tenantId }]);
      return result([]);
    });
    expect(await seedFirstTenant(pool, options)).toEqual({ created: false, tenantId, userId });
    expect(client.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO tenants'))).toBe(false);
    expect(client.query.mock.calls.some(([sql]) => sql.includes('password_hash'))).toBe(false);
  });

  it('rolls back if the plan is missing without inserting user data', async () => {
    const { client, pool } = fixture();
    client.query.mockResolvedValue(result([]));
    await expect(seedFirstTenant(pool, options)).rejects.toThrow('Requested plan');
    expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(client.query.mock.calls.some(([sql]) => sql.includes('INSERT'))).toBe(false);
  });
});
