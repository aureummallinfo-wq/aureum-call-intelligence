import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';

export interface PlanLimits {
  maxEmployees: number;
  maxDevices: number;
  maxCallsPerMonth: number;
  recordingStorageGb: number;
  retentionDays: number;
  maxApiKeys: number;
}

// Use 002 as the authority for seat/device/API-key limits and pricing. Preserve
// the earlier product's call/storage/retention limits absent from that schema.
const PLAN_EXTRA_LIMITS: Record<string, Pick<PlanLimits, 'maxCallsPerMonth' | 'recordingStorageGb' | 'retentionDays'>> = {
  free: { maxCallsPerMonth: 500, recordingStorageGb: 1, retentionDays: 30 },
  starter: { maxCallsPerMonth: 5000, recordingStorageGb: 10, retentionDays: 90 },
  professional: { maxCallsPerMonth: 25000, recordingStorageGb: 50, retentionDays: 180 },
  enterprise: { maxCallsPerMonth: -1, recordingStorageGb: 500, retentionDays: 365 },
};
const FREE_LIMITS: PlanLimits = {
  maxEmployees: 3, maxDevices: 3, maxApiKeys: 0, ...PLAN_EXTRA_LIMITS.free,
};

interface PlanRow {
  name: string;
  displayName: string;
  priceMonthlyCents: number;
  currency: string;
  maxEmployees: number;
  maxDevices: number;
  maxApiKeys: number;
  featureFlags: Record<string, boolean>;
  sortOrder: number;
}

const PLAN_COLUMNS = `p.name, p.display_name AS "displayName",
  p.price_monthly_cents AS "priceMonthlyCents", p.currency,
  p.max_employees AS "maxEmployees", p.max_devices AS "maxDevices", p.max_api_keys AS "maxApiKeys",
  p.features AS "featureFlags",
  CASE p.name WHEN 'free' THEN 1 WHEN 'starter' THEN 2 WHEN 'professional' THEN 3
       WHEN 'enterprise' THEN 4 ELSE 5 END AS "sortOrder"`;

function projectPlan(row: PlanRow) {
  const limits: PlanLimits = {
    maxEmployees: row.maxEmployees, maxDevices: row.maxDevices, maxApiKeys: row.maxApiKeys,
    ...(PLAN_EXTRA_LIMITS[row.name] ?? PLAN_EXTRA_LIMITS.free),
  };
  return {
    name: row.name, displayName: row.displayName, currency: row.currency,
    priceMonthlyCents: row.priceMonthlyCents,
    priceMonthly: row.priceMonthlyCents / 100,
    priceYearly: null, // Annual price is not stored; Stripe supplies actual yearly prices.
    limits,
    features: Object.entries(row.featureFlags ?? {}).filter(([, enabled]) => enabled === true).map(([name]) => name),
    featureFlags: row.featureFlags ?? {},
    sortOrder: row.sortOrder,
  };
}

@Injectable()
export class BillingService {
  constructor(private readonly database: DatabaseService) {}

  async getPlans() {
    const result = await this.database.query(
      `SELECT p.id, ${PLAN_COLUMNS} FROM plans p WHERE p.status = 'active'
       ORDER BY "sortOrder", p.name`,
    );
    return result.rows.map(row => ({ id: row.id, ...projectPlan(row as PlanRow) }));
  }

  async getSubscription(tenantId: string) {
    return this.database.inTenantTransaction(tenantId, async client => {
      const result = await client.query(
        `SELECT s.id, s.status, s.billing_cycle AS "billingCycle",
                s.current_period_start AS "periodStart", s.current_period_end AS "periodEnd",
                s.trial_ends_at AS "trialEndsAt", s.cancelled_at AS "cancelledAt",
                s.created_at AS "createdAt", ${PLAN_COLUMNS}
         FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.tenant_id = $1`,
        [tenantId],
      );
      const row = result.rows[0];
      if (!row) return null;
      const plan = projectPlan(row as PlanRow);
      return {
        id: row.id, status: row.status, billingCycle: row.billingCycle,
        periodStart: row.periodStart, periodEnd: row.periodEnd,
        trialEndsAt: row.trialEndsAt, cancelledAt: row.cancelledAt, createdAt: row.createdAt,
        planName: plan.name, planDisplayName: plan.displayName,
        limits: plan.limits, features: plan.features, featureFlags: plan.featureFlags,
        priceMonthly: plan.priceMonthly, priceMonthlyCents: plan.priceMonthlyCents, currency: plan.currency,
      };
    });
  }

  async createSubscription(tenantId: string, planName: string, billingCycle: 'monthly' | 'yearly' = 'monthly') {
    if (billingCycle !== 'monthly' && billingCycle !== 'yearly') throw new BadRequestException('Invalid billing cycle');
    if (planName.toLowerCase() !== 'free') throw new ForbiddenException('Use payment checkout for paid plans');
    await this.database.inTenantTransaction(tenantId, async client => {
      const plan = await client.query(
        `SELECT id FROM plans WHERE lower(name) = lower($1) AND status = 'active'`, [planName],
      );
      if (!plan.rowCount) throw new NotFoundException('Plan not found');
      const result = await client.query(
        `INSERT INTO subscriptions (tenant_id, plan_id, billing_cycle, status, current_period_end)
         VALUES ($1, $2, $3, 'active', now() + CASE WHEN $3 = 'yearly' THEN interval '1 year' ELSE interval '1 month' END)
         ON CONFLICT (tenant_id) DO UPDATE SET
           plan_id = EXCLUDED.plan_id, billing_cycle = EXCLUDED.billing_cycle,
           current_period_start = now(), current_period_end = EXCLUDED.current_period_end,
           status = 'active', cancelled_at = NULL, updated_at = now()
         WHERE subscriptions.stripe_subscription_id IS NULL
           AND (subscriptions.plan_id = EXCLUDED.plan_id OR subscriptions.status IN ('cancelled', 'expired'))
         RETURNING id`,
        [tenantId, plan.rows[0].id, billingCycle],
      );
      if (!result.rowCount) throw new ForbiddenException('Manage your existing subscription before changing plans');
    });
    return this.getSubscription(tenantId);
  }

  async cancelSubscription(tenantId: string) {
    return this.database.inTenantTransaction(tenantId, async client => {
      const current = await client.query(
        `SELECT stripe_subscription_id FROM subscriptions WHERE tenant_id = $1 AND status IN ('active', 'trialing') FOR UPDATE`, [tenantId],
      );
      if (!current.rowCount) throw new NotFoundException('No active subscription');
      if (current.rows[0].stripe_subscription_id) throw new ForbiddenException('Cancel your payment subscription through the payment portal');
      await client.query(
        `UPDATE subscriptions SET status = 'cancelled', cancelled_at = now(), updated_at = now() WHERE tenant_id = $1`, [tenantId],
      );
    });
  }

  async getLimits(tenantId: string): Promise<PlanLimits> {
    const sub = await this.getSubscription(tenantId);
    if (!sub || !['active', 'trialing'].includes(sub.status) || new Date(sub.periodEnd) <= new Date()) return { ...FREE_LIMITS };
    return sub.limits;
  }

  async checkLimit(tenantId: string, metric: string): Promise<{ allowed: boolean; current: number; limit: number }> {
    const limits = await this.getLimits(tenantId);
    const counts: Record<string, { max: number; sql: string }> = {
      employees: { max: limits.maxEmployees, sql: `SELECT count(*)::int AS c FROM employees WHERE tenant_id = $1 AND status <> 'offboarded'` },
      devices: { max: limits.maxDevices, sql: `SELECT count(*)::int AS c FROM devices WHERE tenant_id = $1 AND status NOT IN ('revoked', 'replaced')` },
      calls: { max: limits.maxCallsPerMonth, sql: `SELECT count(*)::int AS c FROM call_events WHERE tenant_id = $1 AND occurred_at >= date_trunc('month', now())` },
      api_keys: { max: limits.maxApiKeys, sql: `SELECT count(*)::int AS c FROM api_keys WHERE tenant_id = $1` },
    };
    const selected = counts[metric];
    if (!selected) throw new BadRequestException('Unknown plan limit metric');
    const current = await this.database.inTenantTransaction(tenantId, async client => {
      const result = await client.query(selected.sql, [tenantId]);
      return result.rows[0]?.c ?? 0;
    });
    return { allowed: selected.max === -1 || current < selected.max, current, limit: selected.max };
  }

  async enforceLimit(tenantId: string, metric: string) {
    const check = await this.checkLimit(tenantId, metric);
    if (!check.allowed) {
      throw new ForbiddenException({
        code: 'PLAN_LIMIT_EXCEEDED',
        message: `You have reached your plan's ${metric} limit (${check.limit}). Upgrade your plan to continue.`,
        metric,
        current: check.current,
        limit: check.limit,
      });
    }
  }

  async recordUsage(tenantId: string, metric: string, quantity = 1) {
    if (!Number.isSafeInteger(quantity) || quantity < 1) throw new BadRequestException('Invalid usage quantity');
    await this.database.inTenantTransaction(tenantId, async client => {
      await client.query(
        `INSERT INTO usage_ledger (tenant_id, feature, quantity, period_start, period_end)
         VALUES ($1, $2, $3, date_trunc('month', now()), date_trunc('month', now()) + interval '1 month')`,
        [tenantId, metric, quantity],
      );
    });
  }

  async getUsage(tenantId: string) {
    return this.database.inTenantTransaction(tenantId, async client => {
      const result = await client.query(
        `SELECT feature AS metric, sum(quantity)::int AS total FROM usage_ledger
         WHERE tenant_id = $1 AND period_start = date_trunc('month', now()) GROUP BY feature`, [tenantId],
      );
      return Object.fromEntries(result.rows.map(row => [row.metric, row.total]));
    });
  }
}
